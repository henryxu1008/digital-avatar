import {promisifyRequest as get} from 'idb-keyval';
import {activeUser,classesFor,courseIds,organizationParent,type Classroom,type Org,type Store,type User} from './identity.ts';
import {canPublishCourseWork} from './course-lifecycle.ts';
import {experimentContext} from './experiment-context.ts';
import {historyContext} from './local-persistence.ts';
import {StoreConflict,useTable} from './history-storage.ts';
import {directoryEntry,dirKey} from './directory-index.ts';
import type {Cell} from './learning-database.ts';
import {batches} from './index-pages.ts';
import {pointsRange} from './points-projection.ts';
import {readHistoryPage} from './history-page.ts';
import {candidateKey,type Candidate,type CandidateClass} from './experiment-candidate-index.ts';

type Options={courseId?:number;group?:string;classIds?:string[];page?:number;size?:number;query?:string;selected?:string[];only?:boolean};
type Student=Pick<User,'id'|'name'|'studentNumber'|'profilePhoto'>&{courseId?:number};
export type CandidateGroup={id:string;label:string;courseId?:number;count:number};
type Member=Omit<Candidate,'classes'>&{classes?:string[]};
function check(ok:unknown):asserts ok{if(!ok)throw new StoreConflict()}

async function access(base:Store,actor:User,table:IDBObjectStore,space:string,guard:()=>void){
 const key=(...args:IDBValidKey[])=>candidateKey(space,...args);
 const range=(...args:IDBValidKey[])=>pointsRange(key(...args));
 const person=(id:string)=>get<Candidate|undefined>(table.get(key('person',id)));
 const group=(id:string)=>get<CandidateClass|undefined>(table.get(key('class',id)));
 const orgs=new Map(base.orgs.map(o=>[o.id,o]));
 const teachers=new Map(classesFor(base,actor).map(c=>[c.id,c]));
 const allowed=new Set(courseIds(base,actor));
 const courses=base.courses.filter(c=>allowed.has(c.id)&&canPublishCourseWork(c));
 function classes(courseId:number){
  const anchor=courses.find(c=>c.id===courseId);check(anchor);
  return new Map(courses.filter(c=>anchor.courseGroupId?c.courseGroupId===anchor.courseGroupId:c.id===courseId)
   .map(c=>[c.classId,c.id]));
 }
 const ancestry=new Map<string,boolean>();
 async function inOrg(start:string){
  let id:string|undefined=start;
  const visited=new Set<string>();
  while(id&&!visited.has(id)){
   if(id===actor.orgId)return true;
   visited.add(id);
   let org=orgs.get(id);
   if(!org){
    const cell=await get<Cell|undefined>(table.get([space,dirKey('orgs',id)]));
    if(!cell)break;
    org=directoryEntry(cell).row as Org;
    orgs.set(id,org);
   }
   id=organizationParent(base,org);
  }
  return false;
 }
 async function eligible(row:Member){
  if(row.classes?.some(id=>teachers.has(id)))return true;
  if(!ancestry.has(row.orgId))ancestry.set(row.orgId,await inOrg(row.orgId));
  if(ancestry.get(row.orgId))return true;
  if(!row.classes)return (await person(row.id))?.classes.some(id=>teachers.has(id))??false;
  return false;
 }
 function scope(options:Options){
  const {courseId,group,classIds}=options;
  const grouped=courseId===undefined?undefined:classes(courseId);
  const permit=grouped&&new Map([...grouped].filter(([id,c])=>group?id===group:classIds?classIds.includes(id):c===courseId));
  const selected=permit?new Set(permit.keys()):group?new Set([group]):classIds?new Set(classIds):undefined;
  const single=selected?.size===1?[...selected][0]:undefined;
  const index=single?range('members',single):range('students');
  function matches(row:Member){
   if(!selected||single)return true;
   return row.classes?.length?row.classes.some(id=>selected.has(id)):selected.has('__other__');
  }
  const course=(row:Member)=>permit&&(single?permit.get(single):[...permit].find(([id])=>row.classes?.includes(id))?.[1]);
  return {index,course,matches,empty:selected?.size===0,direct:!!single&&teachers.has(single)};
 }
 return {table,space,guard,range,teachers,orgs,person,group,classes,eligible,scope};
}
type Reader=Awaited<ReturnType<typeof access>>;
function read<T>(store:Store,user:User,signal:AbortSignal|undefined,run:(ctx:Reader)=>Promise<T>){
 const state=experimentContext(store),base=state?.base??store;
 const ctx=historyContext(base),actor=activeUser(base,user.id);
 check(ctx&&ctx.actor===user.id&&actor?.role==='教师端'&&(!state||state.sequence===ctx.sequence));
 const guard=()=>{signal?.throwIfAborted();ctx.check()};
 guard();
 return useTable('readonly',async table=>{
  check((await get(table.get([ctx.space])))?.sequence===ctx.sequence);
  const result=await run(await access(base,actor,table,ctx.space,guard));
  guard();
  return result;
 });
}

export function readExperimentCandidates(store:Store,user:User,options:Options,signal?:AbortSignal){
 return read(store,user,signal,async ctx=>{
  const scope=ctx.scope(options),{index,direct}=scope;
  const selected=new Set(options.selected),query=options.query?.trim().toLowerCase()??'';
  const size=Math.max(1,Math.min(50,options.size??24));
  const total=scope.empty?0:!query&&!options.only&&direct?await get(ctx.table.count(index)):undefined;
  const page=await readHistoryPage<Member>((visit,_signal,offset)=>batches<Member>(ctx.table,index,ctx.guard,async rows=>{
   const allowed=await Promise.all(rows.map(row=>scope.matches(row)&&(!options.only||selected.has(row.id))&&
    (!query||[row.name,row.id,row.studentNumber,row.phone].join(' ').toLowerCase().includes(query))&&(direct||ctx.eligible(row))));
   for(const [i,row] of rows.entries())if(allowed[i]&&visit(row)===false)return false;
  },offset,total===undefined?64:size),1+(options.page??0),total,signal??new AbortController().signal,size);
  const rows=await Promise.all(page.rows.map(async row=>{
   const cell=await get<Cell>(ctx.table.get([ctx.space,dirKey('users',row.id)]));
   const student=directoryEntry(cell).row as User;
   check(student.id===row.id&&student.role==='学生端'&&student.status==='启用');
   const {id,name,studentNumber,profilePhoto}=student;
   return {id,name,studentNumber,profilePhoto,courseId:scope.course(row)} satisfies Student;
  }));
  return {rows,count:page.total,index:page.current-1,size,selected:rows.filter(row=>selected.has(row.id)).length};
 });
}

async function members(ctx:Reader,id:string,student?:(id:string)=>void){
 const {direct,index}=ctx.scope({group:id});
 if(direct&&!student)return get(ctx.table.count(index));
 let count=0;
 await batches<Member>(ctx.table,index,ctx.guard,async rows=>{
  const accepted=direct?undefined:await Promise.all(rows.map(ctx.eligible));
  for(const [i,row] of rows.entries())if(!accepted||accepted[i]){count++;student?.(row.id)}
 },0,64);
 return count;
}
export function experimentClassMembers(store:Store,user:User,courseId:number|undefined,id:string){
 return read(store,user,undefined,async ctx=>{
  if(courseId!==undefined)check(ctx.classes(courseId).has(id));
  const result:string[]=[];
  await members(ctx,id,v=>result.push(v));
  return result;
 });
}
export function experimentGroups(store:Store,user:User,courseId:number|undefined,ids:string[],page:number,signal:AbortSignal){
 return read(store,user,signal,async ctx=>{
  const selected:CandidateGroup[]=[],size=20,chosen=new Set(ids);
  const result=await readHistoryPage<CandidateGroup>(async visit=>{
   async function append(id:string,label:string,c?:number){
    const count=await members(ctx,id);
    if(!count&&!ctx.teachers.has(id))return;
    const row={id,label,count,courseId:c};
    visit(row);if(chosen.has(id))selected.push(row);
   }
   if(courseId!==undefined){
    for(const [id,c] of ctx.classes(courseId))await append(id,ctx.teachers.get(id)!.name,c);
   }else{
    await batches<CandidateClass>(ctx.table,ctx.range('groups'),ctx.guard,async rows=>{
     for(const row of rows)await append(row.id,row.name);
    });
    await append('__other__','其他授权学生');
   }
  },page+1,undefined,signal,size);
  return {rows:result.rows,count:result.total,index:result.current-1,size,selected};
 });
}


// Supply the existing domain validators with the exact authorized students
// and class intersections for this draft. Do not replace the mounted Store
// with this temporary selection, or collect profiles for the unselected rows.
export function experimentSelection(store:Store,user:User,studentIds:string[],signal?:AbortSignal){
 return read(store,user,signal,async ctx=>{
  const users=new Map(store.users.filter(u=>u.role!=='学生端').map(u=>[u.id,u]));
  const classes=new Map<string,Classroom>(store.classes.map(c=>[c.id,{...c,studentIds:[]}]));
  const ids=[...new Set(studentIds)];
  for(let i=0;i<ids.length;i+=64){
   ctx.guard();
   const candidates=await Promise.all(ids.slice(i,i+64).map(ctx.person));
   const allowed=await Promise.all(candidates.map(row=>row&&ctx.eligible(row)));
   for(const [j,row] of candidates.entries()){
    if(!row||!allowed[j])continue;
    const {id,name,orgId,phone,studentNumber}=row;
    users.set(id,{id,name,orgId,phone,studentNumber,access:'普通',role:'学生端',status:'启用'});
    for(const cls of row.classes){
     if(!classes.has(cls)){
      const external=await ctx.group(cls);check(external);
      classes.set(cls,{...external,studentIds:[]});
     }
     classes.get(cls)!.studentIds.push(id);
    }
   }
  }
  return {...store,classes:[...classes.values()],users:[...users.values()],orgs:[...ctx.orgs.values()]};
 });
}
