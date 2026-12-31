import {promisifyRequest} from 'idb-keyval';
import type {Store,User} from './identity.ts';
import {statisticsContext,indexedNames} from './directory-statistics.ts';
import {statisticsRange,withStatistics,type GroupSummary,type CourseMember} from './directory-statistics-store.ts';
import {courseScope,groupScope,yearScope,readTotals,emptyExperimentTotals,tableCount,independentKey,type Task} from './experiment-projection.ts';
import {queryPage,scanIndex,pageIndex,taskRecords,previewTask,jobRecords} from './experiment-query.ts';

export type View='overview'|'details'|'resources'|'reviews';
type Choices={view:View;year:string;groupKey:string;query:string;status:string;page:number;classPage:number};
type Address={year:string;key:string;classId:string};
const independent:GroupSummary={year:'',name:'未关联课程',key:independentKey,classes:0,courses:0};
export const practicePageSize=20;
const size=practicePageSize;
async function readPage<T>(table:IDBObjectStore,keys:IDBValidKey[],page:number){
 const request=table.openCursor(statisticsRange(keys),'prev');
 let cursor=await promisifyRequest(request);
 if(cursor&&page){cursor.advance(page*size);cursor=await promisifyRequest(request)}
 const rows:T[]=[];
 while(cursor){
  rows.push(cursor.value);
  if(rows.length>=size)break;
  cursor.continue();cursor=await promisifyRequest(request);
 }
 return rows;
}

// The directory index includes empty groups. Experiment counts are maintained
// separately, so opening an overview never reads a single submission.
export async function readPracticePage(store:Store,user:User,filter:Choices,signal?:AbortSignal){
 const ctx=statisticsContext(store,user,signal,'实训统计');
 const {view,groupKey,year,status}=filter,{space}=ctx;
 const q=filter.query.trim().toLocaleLowerCase();
 const match=(v:string)=>v.toLocaleLowerCase().includes(q);
 return withStatistics(ctx,async(table,state)=>{
  const years=[...state.years.keys()].sort((a,b)=>b.localeCompare(a));
  const normalized=year==='__unknown'?'':year;
  const hasIndependent=!year&&(await readTotals(table,space,groupScope(independent.key))).assignments>0;
  const target=groupKey?groupScope(groupKey):year?yearScope(normalized):'*';
  const totals=await readTotals(table,space,target);
  const prefix:IDBValidKey[]=[space,12,'group'];
  if(year)prefix.push(normalized);
  const summary=async(key:string)=>{
   if(key===independent.key)return independent;
   return promisifyRequest<GroupSummary|undefined>(table.get([space,12,'group',JSON.parse(key)[0],key]));
  };
  const allowed=groupKey===independent.key?hasIndependent:!!groupKey&&(!year||JSON.parse(groupKey)[0]===normalized);
  const selected=allowed?await summary(groupKey):undefined;
  async function matches(g:GroupSummary){
   if(match(g.name)||match(g.year))return true;
   for(let page=0;page*size<g.courses;page++){
    ctx.check();
    const classIds=g.courses===1&&g.firstClass?[g.firstClass]:(await readPage<CourseMember>(table,[space,12,'member',g.key],page)).map(row=>row.classId);
    const labels=await indexedNames(table,space,'classes',new Set(classIds));
    if(classIds.some(id=>match(labels.get(id)??id)))return true;
   }
   let found=false;
   await scanIndex<string>(table,space,['jobs',groupScope(g.key)],async ids=>{
    if(found)return;
    ctx.check();
    const jobs=[...(await jobRecords(table,space,ids)).values()].map(v=>v.job);
    const people=await indexedNames(table,space,'users',new Set(jobs.map(j=>j.teacherId)));
    found=jobs.some(j=>match(j.title)||match(people.get(j.teacherId)??j.teacherId));
   },size);
   if(!found)await scanIndex<string>(table,space,['rows',groupScope(g.key)],async ids=>{
    if(found)return;
    ctx.check();
    const students=new Set((await taskRecords(table,space,ids)).map(r=>r.studentId));
    const people=await indexedNames(table,space,'users',students);
    found=[...students].some(id=>match(id)||match(people.get(id)??id));
   },size);
   return found;
  }
  const includeIndependent=hasIndependent&&view!=='resources';
  const groupsCount=year?(state.years.get(normalized)??0):state.totals.courseGroups;
  let count=groupsCount+Number(includeIndependent),overview:GroupSummary[]=[];
  if(groupKey){
   if(selected&&(selected.key!==independent.key||includeIndependent)&&(!q||(view!=='overview'&&view!=='resources')||await matches(selected)))overview=[selected];
   count=overview.length;
  }else if(q&&(view==='overview'||view==='resources')){
   let after:IDBValidKey=prefix;
   count=0;
   const accept=(g:GroupSummary)=>{
    if(Math.floor(count/size)===filter.page)overview.push(g);
    count++;
   };
   for(;;){
    ctx.check();
    const chunk:GroupSummary[]=await promisifyRequest<GroupSummary[]>(table.getAll(IDBKeyRange.bound(after,[...prefix,[]],true,true),size));
    for(const row of chunk)if(await matches(row))accept(row);
    if(chunk.length<size)break;
    const last=chunk.at(-1)!;
    after=[space,12,'group',last.year,last.key];
   }
   if(includeIndependent&&await matches(independent))accept(independent);
  }else{
   const offset=view==='overview'||view==='resources'?pageIndex(filter.page,count,size):0;
   overview=await readPage<GroupSummary>(table,prefix,offset);
   if(includeIndependent&&Math.floor(groupsCount/size)===offset)overview.push(independent);
  }
  // Empty groups have no activity counters. Probe the bounded slice of
  // allocated keys before fetching counts for populated groups. A sparse
  // search result can span other pages, so fall back beyond the probe.
  const scopes=overview.map(g=>groupScope(g.key)).sort();
  const range=scopes.length?IDBKeyRange.bound([space,15,'counts',scopes[0]],[space,15,'counts',scopes.at(-1)!]):undefined;
  const keys=range?await promisifyRequest<IDBValidKey[]>(table.getAllKeys(range,size)):[];
  const hits=new Set(keys.map(k=>(k as IDBValidKey[])[3] as string));
  const groups=await Promise.all(overview.map(async g=>{
   const id=groupScope(g.key),skip=!hits.has(id)&&(hits.size<size||id<[...hits].at(-1)!);
   return {...g,counts:skip?emptyExperimentTotals():await readTotals(table,space,id)};
  }));
  const classPage=pageIndex(filter.classPage,selected?.courses??0,size);
  const classRows=view==='details'&&selected?await readPage<CourseMember>(table,[space,12,'member',selected.key],classPage):[];
  async function resolve(rows:Task[],display:boolean){
   const address=new Map<number|undefined,Address>();
   address.set(undefined,{key:independent.key,classId:'',year:''});
   const users=new Set<string>(),classes=new Set(display?classRows.map(c=>c.classId):[]);
   const jobs=await jobRecords(table,space,rows.map(r=>r.assignmentId));
   const assignments=[...jobs.values()].map(v=>v.job);
   for(const r of rows)users.add(r.studentId);
   for(const a of assignments)users.add(a.teacherId);
   await Promise.all([...new Set(rows.map(r=>r.courseId))].map(async id=>{
    if(id===undefined)return;
    const ref=await promisifyRequest<Address|undefined>(table.get([space,12,'course',id]));
    if(ref){classes.add(ref.classId);address.set(id,ref)}
   }));
   const [people,labels]=await Promise.all([indexedNames(table,space,'users',users),indexedNames(table,space,'classes',classes)]);
   const titles=new Map<number|undefined,string>();
   await Promise.all([...address].map(async([id,ref])=>{
    const group=await summary(ref.key);if(group)titles.set(id,group.name);
   }));
   const userName=(id:string)=>people.get(id)??id;
   const className=(id:number|undefined)=>{
    const key=address.get(id)?.classId;
    return key?labels.get(key)??key:'—';
   };
   return {userName,className,titles,labels,assignments};
  }
  let shown:Task[]=[];
  if(view==='details'||view==='reviews'){
   const path=view==='reviews'?['reviews']:status?['status',target,status]:['rows',target];
   const filtered=await queryPage<string>(table,space,path,filter.page,size,view==='details'&&q?async ids=>{
    ctx.check();
    const rows=await taskRecords(table,space,ids);
    const {userName,className,titles,assignments}=await resolve(rows,false);
    const teachers=new Map(assignments.map(a=>[a.id,a]));
    return rows.map(r=>{const job=teachers.get(r.assignmentId);return [userName(r.studentId),r.studentId,job?.title,job&&userName(job.teacherId),titles.get(r.courseId),className(r.courseId)].some(t=>!!t&&match(t))});
   }:undefined);
   shown=await taskRecords(table,space,filtered.entries);
   count=filtered.count;
  }
  const reviewCount=await tableCount(table,space,['reviews']);
  const {userName,className,titles,labels,assignments}=await resolve(shown,true);
  const breakdown=await Promise.all(classRows.map(async c=>({id:c.id,name:labels.get(c.classId)??c.classId,
   counts:await readTotals(table,space,courseScope(c.id))})));
  return {years,groups,selected,count,totals,breakdown,classPage,pageRows:shown.map(previewTask),userName,className,titles,assignments,reviewCount};
 });
}
