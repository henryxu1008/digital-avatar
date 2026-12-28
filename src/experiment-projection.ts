import {studentExperimentOrder} from './experiment-workflow.ts';
import {promisifyRequest} from 'idb-keyval';
import type {Cell} from './learning-database.ts';
import type {Course,Classroom,Ledger} from './identity.ts';
import type {ExperimentAssignment as Assignment,ExperimentRun as Run} from './experiments.ts';
import {directoryEntry,directoryPage,dirKey} from './directory-index.ts';
import {classTeacherIds} from './class-teachers.ts';
import {StoreConflict,type Entry} from './history-storage.ts';
import {practiceCourses,practiceGroupKey,yearOf,countPractice,type PracticeCounts} from './practice-statistics-data.ts';
import {activityRow} from './activity-records.ts';

export type ExperimentLane='experimentAssignments'|'experimentRuns'|'experimentTemplates'|'selfExperimentRuns';
type Part=number|string;
export const expRange=(prefix:IDBValidKey[])=>IDBKeyRange.bound(prefix,[...prefix,[]],false,true);
export const scope=(...key:Part[])=>JSON.stringify(key);
export const actorScope=(id:string,course?:Part)=>course===undefined?scope('actor',id):scope('actor',id,course);
export const groupScope=(key:string)=>scope('group',key);
export const yearScope=(year:string)=>scope('year',year);
export const courseScope=(course:number)=>scope('course',course);
export const jobScope=(id:string)=>scope('job',id);
export const projectScope=(id:string)=>scope('project',id);
export const independentKey='__independent';
export type Job={job:Assignment;rank:number;audience:string[];groups:string[]};
export type Task={
 id:string;assignmentId:string;studentId:string;courseId?:number;rank:number;status:Run['status'];
 started:boolean;submitted:boolean;attachments:boolean;questions:number;unanswered:boolean;locked:boolean;
};
export type Totals=PracticeCounts&{total:number;states:Partial<Record<Run['status'],number>>;inbox:number};
export function emptyExperimentTotals():Totals{return {...countPractice([],[]),total:0,states:{},inbox:0}}
export const readTotals=async(t:IDBObjectStore,s:string,group:string):Promise<Totals>=>
 (await promisifyRequest<Totals|undefined>(t.get([s,15,'counts',group])))??emptyExperimentTotals();
export function experimentCourseUsed(table:IDBObjectStore,space:string,id:number){
 return promisifyRequest(table.getKey(expRange([space,15,'course',id]))).then(key=>key!==undefined);
}
type Person={assigned:number;started:number;accepted:number};
type Delta={cell:Cell;old?:Cell};
type Address={classId:string;group:string;year:string;teachers:string[];linked:boolean;students:Set<string>};
const active=(r:Task)=>['待开始','进行中','需补充'].includes(r.status);
function task(row:Run,rank:number):Task{
 return {id:row.id,assignmentId:row.assignmentId,studentId:row.studentId,courseId:row.courseId,rank,status:row.status,
  started:row.status!=='待开始'||!!row.startedAt||!!row.submittedAt,
  submitted:!!row.submittedAt||['待验收','待平台终验','需补充','已验收'].includes(row.status),
  attachments:!!row.evidence?.length||!!row.submissions?.some(s=>!!s.evidence?.length),questions:row.questions?.length??0,
  unanswered:!!row.questions?.some(q=>!q.answer),locked:row.status!=='待开始'||!!(row.startedAt||row.submittedAt||row.questions?.length||row.submissions?.length||row.evidence?.length||row.reviews?.length)};
}
const jobInfo=({id,teacherId,courseId,courseIds,templateId,title,dueDate,demo,platformRewards,rewardPoints,teacherRewardPoints}:Assignment)=>
 ({id,teacherId,courseId,courseIds,templateId,title,dueDate,demo,platformRewards,rewardPoints,teacherRewardPoints} as Assignment);

// The projection shares the transaction of the activity, wallet, roster and
// directory changes. It stores no submission, answers, evidence or files.
export async function projectExperiments(table:IDBObjectStore,space:string,changes:Delta[],initial:boolean){
 const lanes=(d:Delta)=>d.cell.key.startsWith('act-experiment')||d.cell.key.startsWith('act-selfExperimentRuns:');
 const rows=changes.filter(lanes);
 const changedCourses=new Set<number>();
 const key=(...parts:Part[])=>[space,15,...parts];
 const get=<T>(...parts:Part[])=>promisifyRequest<T|undefined>(table.get(key(...parts)));
 const dir=(name:'courses'|'classes',id:Part)=>promisifyRequest<Cell|undefined>(table.get([space,dirKey(name,id)]));
 if(!initial)for(const {cell,old} of changes){
  if(!old)continue;
  if(cell.key.startsWith('dir-courses:')){
   const a=directoryEntry(old).row as Course,b=cell.value===undefined?undefined:directoryEntry(cell).row as Course;
   if(!b||a.classId!==b.classId||practiceGroupKey(a)!==practiceGroupKey(b)||!!a.teachingCancellation!==!!b.teachingCancellation||
      JSON.stringify(a.teacherIds)!==JSON.stringify(b.teacherIds))changedCourses.add(a.id);
  }
  if(cell.key.startsWith('dir-classes:')){
   const a=directoryEntry(old).row as Classroom,b=cell.value===undefined?undefined:directoryEntry(cell).row as Classroom;
   if(b&&JSON.stringify(classTeacherIds(a))===JSON.stringify(classTeacherIds(b))&&JSON.stringify(a.studentIds)===JSON.stringify(b.studentIds))continue;
   let after:IDBValidKey|undefined;
   do{
    const page:Awaited<ReturnType<typeof directoryPage>>=await directoryPage(table,space,'courses',{by:'classId',value:a.id,after,limit:63});
    for(const c of page.cells)changedCourses.add(Number(directoryEntry(c).id));
    after=page.after;
   }while(after);
  }
 }
 if(!rows.length&&!changedCourses.size)return;

 // A course can change group, academic year or staff. Revisit only the
 // assignments linked to that course, in bounded windows. Previous audience
 // and group keys are stored with the compact index, even after a transfer.
 async function each<T>(prefix:Part[],visit:(batch:T[])=>Promise<void>){
  let after:IDBValidKey=key(...prefix);
  for(;;){
   const range=IDBKeyRange.bound(after,[...key(...prefix),[]],true,true);
   const [batch,keys]=await Promise.all([promisifyRequest<T[]>(table.getAll(range,64)),promisifyRequest(table.getAllKeys(range,64))]);
   if(!batch.length)return;
   await visit(batch);
   if(batch.length<64)return;
   after=keys[keys.length-1];
  }
 }

 const addresses=new Map<number,Promise<Address|undefined>>();
 function address(id:number){
  if(!addresses.has(id))addresses.set(id,(async()=>{
   const item=await dir('courses',id);if(!item)return;
   const c=directoryEntry(item).row as Course;
   const clsRow=await dir('classes',c.classId);
   const cls=clsRow?directoryEntry(clsRow).row as Classroom:undefined;
   const teachers=cls?classTeacherIds(cls):[];
   return {classId:c.classId,year:yearOf(c.academicYear),group:practiceGroupKey(c),
    teachers:c.teachingCancellation?[]:teachers.filter(x=>!c.teacherIds||c.teacherIds.includes(x)),
    linked:!!c.courseGroupId&&!c.teachingCancellation,students:new Set(cls?.studentIds)};
  })());
  return addresses.get(id)!;
 }
 const jobs=new Map<string,Promise<Job|undefined>>();
 function lookup(id:string){
  if(!jobs.has(id))jobs.set(id,get<Job>('job',id));
  return jobs.get(id)!;
 }
 async function describe(job:Assignment,rank:number):Promise<Job>{
  const ids=practiceCourses(job);
  const locations=await Promise.all(ids.map(id=>id===undefined?undefined:address(id)));
  const audience=job.courseId===undefined&&!job.courseIds?.length?[job.teacherId]:
   job.platformRewards||job.courseIds?.length?locations.every(c=>c?.teachers.includes(job.teacherId))?[job.teacherId]:[]:locations[0]?.teachers??[];
  const groups=new Set<string>();
  if(!job.demo){
   for(const [i,id] of ids.entries()){
    const c=locations[i];
    if(id===undefined)groups.add(groupScope(independentKey));
    if(c&&id!==undefined){
     groups.add(courseScope(id));groups.add(groupScope(c.group));groups.add(yearScope(c.year));
    }
   }
   if(groups.size)groups.add('*');
   if(job.templateId)groups.add(projectScope(job.templateId));
  }
  return {job:jobInfo(job),rank,audience,groups:[...groups]};
 }

 // Distinct people and the second acceptance are threshold crossings,
 // never sums of per-class headcounts.
 const counters=new Map<string,Totals>(),people=new Map<string,{group:string;id:string;delta:Person}>();
 function count(group:string){
  if(!counters.has(group))counters.set(group,emptyExperimentTotals());
  return counters.get(group)!;
 }
 function person(group:string,r:Task,n:number){
  const id=scope(group,r.studentId);
  if(!people.has(id))people.set(id,{group,id:r.studentId,delta:{assigned:0,started:0,accepted:0}});
  const {delta}=people.get(id)!;
  delta.assigned+=n;delta.started+=n*Number(r.started);delta.accepted+=n*Number(r.status==='已验收');
 }
 async function flush(){
  await Promise.all([...attempts.values()].map(async({ids,before})=>{
   const [old,next]=await Promise.all([before,representatives(ids)]);
   for(const [group,r] of old)applyTask(group,r,-1);
   for(const [group,r] of next)applyTask(group,r,1);
  }));
  attempts.clear();
  await Promise.all([...people.values()].map(async({group,id,delta})=>{
   if(!delta.assigned&&!delta.started&&!delta.accepted)return;
   const previous=await get<Person>('person',group,id)??{assigned:0,started:0,accepted:0};
   const next={assigned:previous.assigned+delta.assigned,started:previous.started+delta.started,accepted:previous.accepted+delta.accepted};
   if(Object.values(next).some(n=>n<0))throw new StoreConflict();
   const t=count(group);
   t.assigned+=Number(next.assigned>0)-Number(previous.assigned>0);
   t.participants+=Number(next.started>0)-Number(previous.started>0);
   t.twice+=Number(next.accepted>=2)-Number(previous.accepted>=2);
   if(next.assigned)table.put(next,key('person',group,id));else table.delete(key('person',group,id));
  }));
  people.clear();
  await Promise.all([...counters].map(async([group,delta])=>{
   const totals=await readTotals(table,space,group);
   for(const name of Object.keys(delta) as (keyof Totals)[]){
    if(name!=='states'){
     totals[name]+=delta[name];
     if(totals[name]<0)throw new StoreConflict();
    }
   }
   for(const name of Object.keys(delta.states) as Run['status'][]){
    const n=(totals.states[name]??0)+delta.states[name]!;
    if(n<0)throw new StoreConflict();
    if(n)totals.states[name]=n;else delete totals.states[name];
   }
   if(totals.total||totals.assignments)table.put(totals,key('counts',group));
   else table.delete(key('counts',group));
  }));
  counters.clear();
 }
 type IndexedTask=IndexedTaskData;
 const mutate=(n:number,value:unknown,...parts:Part[])=>n>0?table.put(value,key(...parts)):table.delete(key(...parts));
 function jobDelta({rank,job:a,audience,groups}:Job,n:number){
  mutate(n,{rank,job:a,audience,groups},'job',a.id);
  for(const c of practiceCourses(a))if(c!==undefined)mutate(n,a.id,'course',c,'job',a.id);
  if(a.templateId&&!a.demo&&a.teacherId)mutate(n,a.id,'claim',a.templateId,a.teacherId,rank,a.id);
  for(const g of groups){
   count(g).assignments+=n;
   // Compact metadata lets arbitrary substring searches avoid the guide and grading criteria.
   if(g!==scope('project',a.templateId))mutate(n,a.id,'jobs',g,rank,a.id);
  }
  for(const user of audience){
   for(const g of [actorScope(user),...practiceCourses(a).map(id=>actorScope(user,id??'-'))]){
    count(g).assignments+=n;mutate(n,a.id,'jobs',g,rank,a.id);
   }
  }
 }
 // Legacy imports may contain several records for a single task.
 // Keep every source row and review. The first row by original rank wins
 // within each statistics scope, including after edits and removals.
 type Attempt=Pick<IndexedTask,'task'|'statistics'>;
 const attempts=new Map<string,{ids:string[];before:Promise<Map<string,Task>>}>();
 async function representatives(ids:string[]){
  const found=new Map<string,Task>();
  let after:IDBValidKey=key('attempt',...ids);
  for(;;){
   const range=IDBKeyRange.bound(after,[...key('attempt',...ids),[]],true,true);
   const rows=await promisifyRequest<Attempt[]>(table.getAll(range,64));
   for(const row of rows)for(const group of row.statistics)if(!found.has(group))found.set(group,row.task);
   if(rows.length<64)return found;
   const last=rows.at(-1)!.task;after=key('attempt',...ids,last.rank,last.id);
  }
 }
 function taskDelta(row:IndexedTask,n:number){
  const {rank,task:r,readers,statistics,project,duplicate,dueDate}=row;
  const assignment=jobScope(r.assignmentId);
  const inbox=r.status==='待验收'||r.unanswered;
  if(statistics.length){
   const ids=[r.assignmentId,r.studentId],id=scope(...ids);
   if(!attempts.has(id))attempts.set(id,{ids,before:representatives(ids)});
   mutate(n,{task:r,statistics},'attempt',...ids,rank,r.id);
  }
  mutate(n,r.id,'member',r.assignmentId,r.studentId,rank,r.id);
  if(!r.locked)mutate(n,r.id,'removable',r.assignmentId,rank,r.id);
  mutate(n,row,'run',r.id);
  if(r.courseId!==undefined)mutate(n,r.id,'course',r.courseId,'run',r.id);
  if(duplicate)mutate(n,r.id,'scheduled',duplicate,r.id);
  if(r.status==='待平台终验')mutate(n,r.id,'reviews',rank,r.id);
  for(const group of [...readers,assignment,...(project?[project]:[])]){
   applyTask(group,r,n);
   if(readers.includes(group)){
    if(group===actorScope(r.studentId)||group===actorScope(r.studentId,r.courseId??'-'))
     mutate(n,r.id,'studentOrder',group,...studentExperimentOrder(r,dueDate));
    if(inbox)mutate(n,r.id,'inbox',group,rank,r.id);
    if(active(r)&&dueDate)mutate(n,r.id,'open',group,dueDate,rank,r.id);
   }
  }
 }
 function applyTask(group:string,r:Task,n:number){
   const c=count(group),rank=r.rank;
   const inbox=r.status==='待验收'||r.unanswered;
   const pending=r.status==='待验收'||r.status==='待平台终验';
   c.total+=n;c.states[r.status]=(c.states[r.status]??0)+n;
   if(inbox)c.inbox+=n;
   if(r.submitted)c.submitted+=n;
   if(r.status==='已验收')c.accepted+=n;
   if(pending)c.pending+=n;
   if(r.attachments)c.attachments+=n;
   c.questions+=r.questions*n;
   if(group==='*'||/^\["(course|group|year)",/.test(group)){
    person(group,r,n);
    // Course figures are displayed as a breakdown only, never a list.
    if(group.startsWith('["course",'))return;
   }
   mutate(n,r.id,'rows',group,rank,r.id);
   if(group!==jobScope(r.assignmentId))mutate(n,r.id,'status',group,r.status,rank,r.id);
 }
 async function describeRun(r:Task,j:Job):Promise<IndexedTask>{
  const a=j.job;
  const c=r.courseId===undefined?undefined:await address(r.courseId);
  const readers:string[]=[];
  const linked=practiceCourses(a).includes(r.courseId);
  if(linked){
   const actor=(id:string)=>readers.push(actorScope(id),actorScope(id,r.courseId??'-'));
   const independent=r.courseId===undefined;
   if(independent||c?.students.has(r.studentId)){
    if(independent||c?.linked)actor(r.studentId);
    for(const id of j.audience)actor(id);
   }
  }
  const groups=!linked||a.demo?[]:r.courseId===undefined?['*',groupScope(independentKey)]:c?
   ['*',yearScope(c.year),groupScope(c.group),courseScope(r.courseId)]:[];
  const duplicate=a.demo||!a.templateId||!a.dueDate?undefined:scope(r.courseId??a.teacherId,a.templateId,a.dueDate,r.studentId);
  return {task:r,rank:r.rank,readers:[...new Set(readers)],statistics:groups,dueDate:a.dueDate,duplicate,
   project:a.templateId&&!a.demo?projectScope(a.templateId):undefined};
 }
 async function updateJob(old:Job|undefined,next:Job|undefined){
  if(old)jobDelta(old,-1);
  if(next)jobDelta(next,1);
  const id=(old??next)!.job.id;
  jobs.set(id,Promise.resolve(next));
  if(!old||!next||(!changedCourses.size&&old.job.dueDate===next.job.dueDate&&
   JSON.stringify(old.job.courseIds)===JSON.stringify(next.job.courseIds)&&old.job.courseId===next.job.courseId&&
   old.job.templateId===next.job.templateId&&old.job.demo===next.job.demo&&JSON.stringify(old.audience)===JSON.stringify(next.audience)))return;
  await each<string>(['rows',jobScope(id)],async batch=>{
   const records=await Promise.all(batch.map(id=>get<IndexedTask>('run',id)));
   for(const prev of records){
    if(!prev)throw new StoreConflict();
    const fresh=await describeRun(prev.task,next);
    if(fresh.duplicate&&prev.duplicate!==fresh.duplicate&&await tableCount(table,space,['scheduled',fresh.duplicate]))throw new StoreConflict();
    taskDelta(prev,-1);taskDelta(fresh,1);
   }
   await flush();
  });
 }
 for(const id of changedCourses){
  await each<string>(['course',id,'job'],async batch=>{
   for(const jobId of batch){
    const old=await lookup(jobId);
    if(old)await updateJob(old,await describe(old.job,old.rank));
   }
   jobs.clear();
  });
 }
 const assignments=rows.filter(({cell})=>cell.key.startsWith('act-experimentAssignments:'));
 for(const {cell,old} of assignments){
  const before=old?await lookup(activityRow<'experimentAssignments'>(old).row.id):undefined;
  const entry=cell.value===undefined?undefined:activityRow<'experimentAssignments'>(cell);
  if(old&&!before)throw new StoreConflict();
  await updateJob(before,entry&&await describe(entry.row,entry.rank));
 }
 for(const {cell,old} of rows){
  if(cell.key.startsWith('act-experimentTemplates:')){
   for(const [entry,n] of [[old,-1],[cell,1]] as const){
    if(entry?.value===undefined)continue;
    const {row,rank}=activityRow<'experimentTemplates'>(entry);
    const {id,ownerId,courseId,enabled,archived,teacherOnly,lifecycle,title}=row;
    const origin=ownerId?scope('owner',ownerId):courseId!==undefined?courseScope(courseId):'*';
    const meta={id,ownerId,courseId,enabled,archived,teacherOnly,lifecycle,title};
    mutate(n,meta,'templates',origin,rank,id);
    if(origin==='*')mutate(n,id,'templateStatus',archived?'已归档':lifecycle||(enabled?'已发布':'已下架'),rank,id);
    if(!archived&&(origin!=='*'||teacherOnly&&enabled))mutate(n,id,'teacherTemplates',origin,rank,id);
    if(courseId!==undefined)mutate(n,id,'course',courseId,'template',id);
    if(origin==='*'&&!teacherOnly&&enabled&&!archived)mutate(n,id,'openTemplates',rank,id);
   }
  }else if(cell.key.startsWith('act-selfExperimentRuns:')){
   for(const [entry,n] of [[old,-1],[cell,1]] as const){
    if(entry?.value===undefined)continue;
    const {row,rank}=activityRow<'selfExperimentRuns'>(entry);
    const {id,studentId,templateId,status}=row;
    const {title,updatedAt,participantRole}=row;
    mutate(n,{id,studentId,templateId,status,title,updatedAt,participantRole},'self',id);
    mutate(n,id,'own',studentId,rank,id);
    mutate(n,id,'claimed',templateId,studentId,rank,id);
    if(status==='待平台终验')mutate(n,id,'selfReviews',rank,id);
   }
  }
 }
 const tasks=rows.filter(({cell})=>cell.key.startsWith('act-experimentRuns:'));
 for(let i=0;i<tasks.length;i+=64){
  const changed=await Promise.all(tasks.slice(i,i+64).map(async({cell,old})=>{
   const [prev,next]=await Promise.all([
    old?get<IndexedTask>('run',activityRow<'experimentRuns'>(old).row.id):undefined,
    cell.value!==undefined?(async()=>{
     const {row,rank}=activityRow<'experimentRuns'>(cell);
     const j=await lookup(row.assignmentId);
     // Keep orphaned historical rows portable, but do not expose them to an account.
     if(!j){
      if(!initial)throw new StoreConflict();
      return {task:task(row,rank),rank,readers:[],statistics:[]} as IndexedTask;
     }
     return describeRun(task(row,rank),j);
    })():undefined
   ]);
   if(old&&!prev)throw new StoreConflict();
   return {prev,next};
  }));
  for(const {prev} of changed)if(prev)taskDelta(prev,-1);
  for(const {prev,next} of changed)if(next){
   if(!initial&&next.duplicate&&prev?.duplicate!==next.duplicate&&await tableCount(table,space,['scheduled',next.duplicate]))throw new StoreConflict();
   taskDelta(next,1);
  }
  await flush();
  jobs.clear();addresses.clear();
 }
 await flush();
}
export const tableCount=(t:IDBObjectStore,s:string,prefix:Part[])=>promisifyRequest(t.count(expRange([s,15,...prefix])));
export type {IndexedTaskData};
type IndexedTaskData={task:Task;rank:number;readers:string[];statistics:string[];project?:string;dueDate?:string;duplicate?:string};

// Records of successful payouts are authoritative. Completion on its own
// does not imply that a user received points (e.g. a zero-reward template).
async function indexReward(table:IDBObjectStore,space:string,e:Entry,remove:boolean){
 if(e.kind!=='ledger')return;
 const {grantId,amount}=e.data as Ledger;
 if(!grantId||!(amount>0))return;
 const teacher=grantId.startsWith('exp-teacher-reward:');
 if(!teacher&&!grantId.startsWith('exp-reward:'))return;
 const id=grantId.slice(grantId.indexOf(':')+1);
 let jobId=id;
 if(!teacher){
  const run=await promisifyRequest<IndexedTaskData|undefined>(table.get([space,15,'run',id]));
  if(!run||run.task.studentId!==e.owner)return;
  jobId=run.task.assignmentId;
 }
 const current=await promisifyRequest<Job|undefined>(table.get([space,15,'job',jobId]));
 if(!current||current.job.demo||!current.job.templateId||teacher&&current.job.teacherId!==e.owner)return;
 const key=[space,15,'paid',current.job.templateId,teacher?'teacher':'student',id];
 if(remove)table.delete(key);else table.put(true,key);
}
export async function projectExperimentHistory(table:IDBObjectStore,space:string,entries:Entry[],_initial:boolean){
 for(let i=0;i<entries.length;i+=64)await Promise.all(entries.slice(i,i+64).map(e=>indexReward(table,space,e,false)));
}
export async function dropExperimentEntry(table:IDBObjectStore,space:string,e:Entry){
 await indexReward(table,space,e,true);
}
