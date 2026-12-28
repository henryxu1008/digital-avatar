import {promisifyRequest} from 'idb-keyval';
import type {User,Store} from './identity.ts';
import {directoryEntry,dirKey} from './directory-index.ts';
import {experimentContext} from './experiment-context.ts';
import {experimentRosterIssue,updateExperimentRoster} from './experiments.ts';
import {historyContext} from './local-persistence.ts';
import {scheduleConflict} from './experiment-page.ts';
import {jobScope,tableCount,type Task} from './experiment-projection.ts';
import {indexSlice,previewTask,queryPage,scanIndex,taskRecords} from './experiment-query.ts';
import {experimentSelection,readExperimentCandidates} from './experiment-candidates.ts';
import {useTable,StoreConflict} from './history-storage.ts';
import type {Cell} from './learning-database.ts';

const size=32;
type Row=Pick<User,'id'|'name'|'studentNumber'|'profilePhoto'>&{member:boolean;locked:boolean;courseId?:number};
type RosterPage={count:number;index:number;size:number;rows:Row[];removable:number};
function check(ok:unknown):asserts ok{if(!ok)throw new StoreConflict()}

function source(store:Store,user:User,id:string){
 const state=experimentContext(store),assignment=store.experimentAssignments?.find(a=>a.id===id);
 check(state?.roster===id&&assignment?.teacherId===user.id);
 const ctx=historyContext(state.base);
 check(ctx&&ctx.actor===user.id&&state.sequence===ctx.sequence);
 ctx.check();
 return {ctx,assignment};
}
async function inspect<T>(store:Store,user:User,id:string,visit:(table:IDBObjectStore,space:string)=>Promise<T>){
 const {ctx}=source(store,user,id);
 const result=await useTable('readonly',async t=>{
  const head=await promisifyRequest<{sequence:number}>(t.get([ctx.space]));
  check(head?.sequence===ctx.sequence);
  return visit(t,ctx.space);
 });
 ctx.check();
 return result;
}

async function members(t:IDBObjectStore,space:string,id:string,students:string[]){
 const ids=await Promise.all(students.map(s=>indexSlice<string>(t,space,['member',id,s],0,2)));
 const rows=await taskRecords(t,space,ids.flat());
 const result=new Map<string,Task>();
 for(const row of rows){
  // Historical imports can contain several attempts for the same student.
  // Never remove a single attempt as if it represented the entire member.
  result.set(row.studentId,result.has(row.studentId)?{...row,locked:true}:row);
 }
 return result;
}
async function people(t:IDBObjectStore,space:string,rows:Task[]){
 return Promise.all(rows.map(async r=>{
  const entry=await promisifyRequest<Cell|undefined>(t.get([space,dirKey('users',r.studentId)]));
  return entry?directoryEntry(entry).row as User:undefined;
 }));
}
export async function readExperimentRoster(store:Store,user:User,id:string,page:number,query:string,only:boolean,signal?:AbortSignal):Promise<RosterPage>{
 const {assignment}=source(store,user,id);
 const candidates=only?undefined:await readExperimentCandidates(store,user,
  {courseId:assignment.courseId,classIds:assignment.classIds,page,query,size},signal);
 return inspect(store,user,id,async(t,space)=>{
  signal?.throwIfAborted();
  const removable=await tableCount(t,space,['removable',id]);
  if(candidates){
   const existing=await members(t,space,id,candidates.rows.map(u=>u.id));
   return {...candidates,removable,rows:candidates.rows.map(u=>({
    ...u,member:existing.has(u.id),locked:!!existing.get(u.id)?.locked
   }))};
  }
  const q=query.trim().toLowerCase();
  const result=await queryPage<string>(t,space,['rows',jobScope(id)],page,size,q?async ids=>{
   signal?.throwIfAborted();
   const tasks=await taskRecords(t,space,ids),users=await people(t,space,tasks);
   return users.map((u,i)=>[tasks[i].studentId,u?.name,u?.studentNumber,u?.phone].join(' ').toLowerCase().includes(q));
  }:undefined);
  const tasks=await taskRecords(t,space,result.entries);
  const users=await people(t,space,tasks);
  return {count:result.count,index:result.index,size,removable,rows:tasks.map(({studentId,locked},i)=>{
   const u=users[i];
   return {id:studentId,member:true,locked,name:u?.name??studentId,studentNumber:u?.studentNumber,profilePhoto:u?.profilePhoto};
  })};
 });
}

// Explicit bulk removal reads only the unlocked IDs. Opening, paging and
// changing an individual student never enumerates the other participants.
export function removableStudents(store:Store,user:User,id:string){
 return inspect(store,user,id,async(t,space)=>{
  const result=new Set<string>();
  await scanIndex<string>(t,space,['removable',id],async keys=>{
   for(const row of await taskRecords(t,space,keys))result.add(row.studentId);
  });
  return result;
 });
}

// Re-read the touched rows and their authorization in the original revision.
// saveExperimentPage binds this same revision, the changed tasks and wallet.
export async function editExperimentRoster(store:Store,user:User,id:string,added:string[],removed:string[],signal=new AbortController().signal){
 const {assignment}=source(store,user,id);
 const students=[...added,...removed];
 check(students.length&&new Set(students).size===students.length);
 const runs=await inspect(store,user,id,async(t,space)=>{
  const runs=[];
  for(let i=0;i<students.length;i+=size){
   signal.throwIfAborted();
   const chunk=students.slice(i,i+size),rows=await members(t,space,id,chunk);
   for(const [j,student] of chunk.entries()){
    const row=rows.get(student);
    if(i+j<added.length)check(!row);
    else{
     check(row&&!row.locked);
     runs.push(previewTask(row));
    }
   }
  }
  return runs;
 });
 const selection=added.length?await experimentSelection(store,user,added,signal):store;
 const before={...selection,experimentRuns:runs};
 const issue=experimentRosterIssue(before,user,id,added);
 if(issue)throw Error(issue);
 const next=updateExperimentRoster(before,user,id,added);
 check(next!==before);
 const conflicts=await scheduleConflict(experimentContext(store)!.base,user,{
  templateId:assignment.templateId,date:assignment.dueDate,
  members:(next.experimentRuns??[]).map(r=>({id:r.studentId,courseId:r.courseId}))
 },signal);
 if(conflicts)throw Error('部分学生已有相同项目和截止日期的安排。');
 return {before,next};
}
