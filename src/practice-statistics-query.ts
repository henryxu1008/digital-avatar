import {promisifyRequest} from 'idb-keyval';
import type {Store,User} from './identity.ts';
import {experimentAssignmentsFor,experimentRunsFor,type ExperimentAssignment,type ExperimentRun} from './experiments.ts';
import {statisticsContext,indexedNames} from './directory-statistics.ts';
import {statisticsRange,withStatistics,type GroupSummary,type CourseMember} from './directory-statistics-store.ts';
import {countPractice,practiceCourses} from './practice-statistics-data.ts';

export type View='overview'|'details'|'resources'|'reviews';
type Choices={view:View;year:string;groupKey:string;query:string;status:string;page:number;classPage:number};
type Address={year:string;key:string;classId:string};
const independent:GroupSummary={year:'',name:'未关联课程',key:'__independent',classes:0,courses:0};
export const practicePageSize=20;
const size=practicePageSize;
async function readPage<T>(table:IDBObjectStore,keys:IDBValidKey[],page:number){
 const range=statisticsRange(keys);
 const request=table.openCursor(range,'prev');
 let cursor=await promisifyRequest(request);
 if(cursor&&page){
  cursor.advance(page*size);
  cursor=await promisifyRequest(request);
 }
 const rows:T[]=[];
 while(cursor){
  rows.push(cursor.value);
  if(rows.length>=size)break;
  cursor.continue();
  cursor=await promisifyRequest(request);
 }
 return rows;
}
function collect<K,T>(map:Map<K,T[]>,key:K,row:T){
 const list=map.get(key)??[];
 list.push(row);
 map.set(key,list);
}
const safePage=(page:number,total:number)=>Math.min(page,Math.max(0,Math.ceil(total/size)-1));

// Directory reads scale with the requested page and the courses referenced
// by real experiments. The experiment arrays still belong to the shared root.
// Deduplicate across classes before counting, never add per-class headcounts.
export async function readPracticePage(store:Store,user:User,filter:Choices,signal?:AbortSignal){
 const ctx=statisticsContext(store,user,signal,'实训统计');
 const {view,groupKey,year,status}=filter;
 const q=filter.query.trim().toLocaleLowerCase();
 const match=(v:string)=>v.toLocaleLowerCase().includes(q);
 const {space}=ctx;
 const assignments=experimentAssignmentsFor(store,user).filter(a=>!a.demo);
 const runs=experimentRunsFor(store,user);
 const reviews=runs.filter(r=>r.status==='待平台终验');
 return withStatistics(ctx,async(table,state)=>{
  const address=new Map<number|undefined,Address>();
  address.set(undefined,{key:independent.key,classId:'',year:''});
  const ids=[...new Set(assignments.flatMap(practiceCourses))];
  for(let i=0;i<ids.length;i+=64){
   ctx.check();
   await Promise.all(ids.slice(i,i+64).map(async id=>{
    if(id===undefined)return;
    const ref=await promisifyRequest<Address|undefined>(table.get([space,12,'course',id]));
    if(ref)address.set(id,ref);
   }));
  }
  const byId=new Map(assignments.map(a=>[a.id,a]));
  const groupJobs=new Map<string,ExperimentAssignment[]>(),groupRuns=new Map<string,ExperimentRun[]>();
  const names=new Map<string,string>();
  for(const a of assignments){
   const keys=new Set(practiceCourses(a).map(id=>address.get(id)?.key));
   for(const key of keys)if(key)collect(groupJobs,key,a);
  }
  for(const run of runs){
   const a=byId.get(run.assignmentId),ref=address.get(run.courseId);
   if(a&&ref&&practiceCourses(a).includes(run.courseId))collect(groupRuns,ref.key,run);
  }
  const years=[...state.years.keys()].sort((a,b)=>b.localeCompare(a));
  const normalized=year==='__unknown'?'':year;
  const hasIndependent=!year&&groupJobs.has(independent.key);
  const hasYear=(key:string)=>!year||key!==independent.key&&JSON.parse(key)[0]===normalized;
  const within=(key:string)=>hasYear(key)&&(!groupKey||groupKey===key);
  const jobs:ExperimentAssignment[]=[],records:ExperimentRun[]=[];
  for(const [key,list] of groupJobs)if(within(key)){
   for(const job of list)jobs.push(job);
   for(const run of groupRuns.get(key)??[])records.push(run);
  }
  const totals=countPractice(jobs,records);
  const prefix:IDBValidKey[]=[space,12,'group'];
  if(year)prefix.push(normalized);
  const summary=async(key:string)=>{
   if(key===independent.key)return independent;
   return promisifyRequest<GroupSummary|undefined>(table.get([space,12,'group',JSON.parse(key)[0],key]));
  };
  const selected=groupKey&&within(groupKey)&&(groupKey!==independent.key||hasIndependent)?await summary(groupKey):undefined;
  const teacherIds=new Set<string>();
  if(view==='overview'&&q)for(const a of jobs)teacherIds.add(a.teacherId);
  if(teacherIds.size)for(const [id,name] of await indexedNames(table,space,'users',teacherIds))names.set(id,name);
  async function matches(g:GroupSummary){
   if(match(g.name)||match(g.year)||groupJobs.get(g.key)?.some(a=>match(a.title)||match(names.get(a.teacherId)??a.teacherId)))return true;
   for(let page=0;page*size<g.courses;page++){
    ctx.check();
    const classIds=g.courses===1&&g.firstClass?[g.firstClass]:(await readPage<CourseMember>(table,[space,12,'member',g.key],page)).map(row=>row.classId);
    const labels=await indexedNames(table,space,'classes',new Set(classIds));
    if(classIds.some(id=>match(labels.get(id)??id)))return true;
   }
   return false;
  }
  const includeIndependent=hasIndependent&&view!=='resources';
  const groupsCount=year?(state.years.get(normalized)??0):state.totals.courseGroups;
  let count=groupsCount+Number(includeIndependent),overview:GroupSummary[]=[];
  if(groupKey){
   if(selected&&(selected.key!==independent.key||includeIndependent)&&(!q||view!=='overview'||await matches(selected)))overview=[selected];
   count=overview.length;
  }else if(q&&view==='overview'){
   // Arbitrary substring search scans only compact summaries and names.
   // Keep one result page, not an array of all matching groups.
   const upper=[...prefix,[]];
   let after:IDBValidKey=prefix;
   count=0;
   const accept=(g:GroupSummary)=>{
    if(Math.floor(count/size)===filter.page)overview.push(g);
    count++;
   };
   for(;;){
    ctx.check();
    const chunk:GroupSummary[]=await promisifyRequest<GroupSummary[]>(table.getAll(IDBKeyRange.bound(after,upper,true,true),64));
    const matched=await Promise.all(chunk.map(matches));
    chunk.forEach((row,i)=>{if(matched[i])accept(row)});
    if(chunk.length<64)break;
    const last=chunk.at(-1)!;
    after=[space,12,'group',last.year,last.key];
   }
   if(includeIndependent&&await matches(independent))accept(independent);
  }else{
   const offset=view==='overview'||view==='resources'?safePage(filter.page,count):0;
   overview=await readPage<GroupSummary>(table,prefix,offset);
   if(includeIndependent&&Math.floor(groupsCount/size)===offset)overview.push(independent);
  }
  const groups=overview.map(g=>({...g,counts:countPractice(groupJobs.get(g.key)??[],groupRuns.get(g.key)??[])}));
  const classPage=safePage(filter.classPage,selected?.courses??0);
  const classRows=view==='details'&&selected?await readPage<CourseMember>(table,[space,12,'member',selected.key],classPage):[];
  async function resolve(rows:ExperimentRun[],display:boolean){
   const titles=new Map<number|undefined,string>();
   const users=new Set<string>(),classes=new Set(display?classRows.map(c=>c.classId):[]),groups=new Set<string>();
   for(const run of rows){
    users.add(run.studentId);
    const job=byId.get(run.assignmentId);
    if(display&&job)users.add(job.teacherId);
    const ref=address.get(run.courseId);
    if(ref){classes.add(ref.classId);groups.add(ref.key)}
   }
   const [people,labels]=await Promise.all([indexedNames(table,space,'users',users),indexedNames(table,space,'classes',classes)]);
   const summaries=new Map<string,string>();
   const keys=[...groups];
   for(let i=0;i<keys.length;i+=64)await Promise.all(keys.slice(i,i+64).map(async key=>{
    const g=await summary(key);
    if(g)summaries.set(key,g.name);
   }));
   for(const {courseId} of rows){
    const ref=address.get(courseId);
    if(ref&&summaries.has(ref.key))titles.set(courseId,summaries.get(ref.key)!);
   }
   const userName=(id:string)=>people.get(id)??id;
   const className=(id:number|undefined)=>{
    const key=address.get(id)?.classId;
    return key?labels.get(key)??key:'—';
   };
   return {userName,className,titles,labels};
  }
  let matching:ExperimentRun[]=[];
  if(view==='details'){
   const scoped=records.filter(r=>!status||r.status===status);
   if(!q)matching=scoped;
   else for(let i=0;i<scoped.length;i+=64){
    // Resolve only a bounded name window even when a query matches every student.
    ctx.check();
    const chunk=scoped.slice(i,i+64);
    const {userName,className,titles}=await resolve(chunk,false);
    for(const r of chunk){
     const fields=[userName(r.studentId),r.studentId,byId.get(r.assignmentId)?.title,titles.get(r.courseId),className(r.courseId)];
     if(fields.some(t=>t&&match(t)))matching.push(r);
    }
   }
   count=matching.length;
  }
  if(view==='reviews'){matching=reviews;count=reviews.length}
  const page=safePage(filter.page,count),pageRows=matching.slice(page*size,(page+1)*size);
  const {userName,className,titles,labels}=await resolve(pageRows,true);
  const breakdown=classRows.map(c=>({id:c.id,name:labels.get(c.classId)??c.classId,
   counts:countPractice(jobs.filter(a=>practiceCourses(a).includes(c.id)),records.filter(r=>r.courseId===c.id))}));
  return {years,groups,selected,count,totals,breakdown,classPage,pageRows,userName,className,titles};
 });
}
