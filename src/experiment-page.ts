import {studentExperimentOrder,studentExperimentPriority} from './experiment-workflow.ts';
import {directoryState} from './directory-state.ts';
import {promisifyRequest} from 'idb-keyval';
import type {Store,User,Classroom,Course} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {experimentAssignmentsFor,experimentRunsFor,canFinalizeExperiment,officialExperimentStatus,type ExperimentTemplate,type ExperimentRun,type ExperimentAssignment} from './experiments.ts';
import type {SelfExperimentRun} from './self-experiments.ts';
import {activityKey,activityRow,activityChanges,activityChange} from './activity-records.ts';
import {accountChanges} from './account-records.ts';
import {directoryEntry,dirKey} from './directory-index.ts';
import {historyContext,commitActivity} from './local-persistence.ts';
import {useTable,StoreConflict} from './history-storage.ts';
import {patchFor,type Cell} from './learning-database.ts';
import {readWallets} from './points-accounts.ts';
import {indexedNames} from './directory-statistics.ts';
import {localDay,experimentSubmissionIssue} from './course-lifecycle.ts';
import {scope,actorScope,courseScope,jobScope,projectScope,readTotals,expRange,tableCount,type ExperimentLane,type Job,type IndexedTaskData,type Task} from './experiment-projection.ts';
import {expGet,indexSlice,rangeSlice,queryPage,scanIndex,pageIndex,taskRecords,jobRecords,previewTask} from './experiment-query.ts';
import {experimentScope,experimentContext,type ExperimentContext} from './experiment-context.ts';

export type ExperimentFilter={
 view:'runs'|'jobs'|'templates'|'catalog'|'self'|'reviews'|'project'|'detail'|'inbox'|'pending';
 page?:number;size?:number;offset?:number;query?:string;status?:string;course?:number|'-';courseIds?:number[];runId?:string;selfId?:string;
 jobId?:string;projectId?:string;roster?:boolean;templateId?:string;progressPage?:number;progressStatus?:string;progressQuery?:string;
};
function check(condition:unknown):asserts condition{if(!condition)throw new StoreConflict()}
type Request=NonNullable<ReturnType<typeof historyContext>>;
async function validate(t:IDBObjectStore,ctx:Request){
 ctx.check();
 check((await promisifyRequest<{sequence:number}|undefined>(t.get([ctx.space])))?.sequence===ctx.sequence);
}
function byId<T extends {id:string|number}>(rows:T[]){return new Map(rows.map(r=>[r.id,r]))}
// Older workspaces have rank and status indexes only. Add the student's
// missing order keys from compact metadata without loading any result bodies.
async function ensureStudentOrder(ctx:Request,owner:string,ensure:()=>void){
 const {space}=ctx;
 const key=['studentOrder',owner];
 const complete=await useTable('readonly',async table=>{
  await validate(table,ctx);
  return (await readTotals(table,space,owner)).total===await tableCount(table,space,key);
 });
 if(complete)return;
 await useTable('readwrite',async table=>{
  await validate(table,ctx);
  table.delete(expRange([space,15,...key]));
  await scanIndex<string>(table,space,['rows',owner],async ids=>{
   ensure();
   await Promise.all(ids.map(async id=>{
    const row=await expGet<IndexedTaskData>(table,space,'run',id);
    check(row&&row.task.id===id&&row.readers.includes(owner));
    table.put(id,[space,15,...key,...studentExperimentOrder(row.task,row.dueDate)]);
   }));
  });
  ensure();
 });
}
export async function readExperimentPage(base:Store,user:User,options:ExperimentFilter,signal?:AbortSignal){
 const ctx=historyContext(base);
 check(ctx&&ctx.actor===user.id);
 const {space,sequence}=ctx;
 const current=activeUser(base,user.id);check(current);
 const actor=current;
 const admin=actor.role==='管理端',teacher=actor.role==='教师端',student=actor.role==='学生端';
 const {view,status,course,page=0}=options;
 // This selection narrows a teacher's existing indexed audience and never grants a new reader.
 const selectedCourses=options.courseIds&&teacher&&['runs','jobs','templates'].includes(view)?
  new Set(courseIds(base,actor).filter(id=>options.courseIds!.includes(id))):undefined;
 const inClass=(id:number|undefined)=>!selectedCourses||id!==undefined&&selectedCourses.has(id);
 const size=Math.min(32,Math.max(1,options.size??20));
 const owner=actorScope(user.id,course),q=options.query?.trim().toLowerCase()??'';
 const match=(...fields:(string|undefined)[])=>fields.some(text=>text?.toLowerCase().includes(q));
 const stats=admin&&canManageAdminPage(base,actor,'实训统计');
 const ensure=()=>{signal?.throwIfAborted();ctx.check()};
 const studentRuns=student&&view==='runs';
 if(studentRuns)await ensureStudentOrder(ctx,owner,ensure);
 const data=await useTable('readonly',async table=>{
  await validate(table,ctx);
  const state:ExperimentContext={base,sequence,cells:new Map(),totals:new Map(),visible:new Set(),claims:new Map(),locked:new Set(),full:new Set(),courseTotals:new Map()};
  const assigned=new Map<string,ExperimentAssignment>(),templates=new Map<string,ExperimentTemplate>();
  const tasks=new Map<string,ExperimentRun>(),selves=new Map<string,SelfExperimentRun>();
  const users=byId(base.users),classes=byId(base.classes),courses=byId(base.courses);
  const people=new Set<string>(),payees=new Set<string>(),enrolment=new Set<number>();
  const project=view==='project'?options.projectId:undefined;
  if(view==='project')check(stats&&project);
  if(view==='reviews')check(canFinalizeExperiment(base,actor));
  if(['runs','jobs','self','catalog','pending','inbox'].includes(view))check(!admin);
  if(options.roster)check(teacher&&options.jobId);
  const selected=project?projectScope(project):owner;
  const pendingByCourse=new Map<number,number>();
  const totals=await readTotals(table,space,selected);
  const summary=async(id:string)=>state.totals.set(id,await readTotals(table,space,jobScope(id)));
  async function cell(key:string){
   const found=state.cells.get(key)??await promisifyRequest<Cell|undefined>(table.get([space,key]));
   if(found){check(found.key===key);state.cells.set(key,found)}
   return found;
  }
  async function detail<L extends ExperimentLane>(lane:L,id:string){
   const key=activityKey(lane,id),entry=await cell(key);
   check(entry);state.full.add(key);
   return activityRow<L>(entry).row;
  }
  function keepJob(job:ExperimentAssignment){
   assigned.set(job.id,job);
   if(job.teacherId)people.add(job.teacherId);
  }
  async function selectTasks(rows:Task[],roster=false){
   const jobs=await jobRecords(table,space,rows.map(r=>r.assignmentId));
   for(const {job} of jobs.values())keepJob(job);
   for(const r of rows){
    tasks.set(r.id,previewTask(r));people.add(r.studentId);
    if(r.locked)state.locked.add(r.id);
    if(!roster)state.visible.add(r.id);
   }
  }
  let count=0,index=0,progressCount=0,progressPage=0;
  const classJobCounts=new Map<string,{total:number;accepted:number}>();
  const paid=new Set<string>();
  const paidCount=(kind:string)=>project?tableCount(table,space,['paid',project,kind]):0;
  const courseName=(id?:number)=>id===undefined?'未关联课程':courses.get(id)?.name;
  const overdue=async(target:string)=>promisifyRequest(table.count(IDBKeyRange.bound([space,15,'open',target],[space,15,'open',target,localDay()],true,true)));
  let late=await overdue(selected);
  if(selectedCourses&&(view==='runs'||view==='jobs')){
   // One run has exactly one course. Count compact per-course indexes, not just the visible page.
   totals.states={};totals.total=0;late=0;
   await Promise.all([...selectedCourses].map(async id=>{
    const scope=actorScope(actor.id,id),[part,due]=await Promise.all([readTotals(table,space,scope),overdue(scope)]);
    totals.total+=part.total;late+=due;
    for(const [key,n] of Object.entries(part.states)){const status=key as Task['status'];totals.states[status]=(totals.states[status]??0)+(n??0)}
   }));
  }
  const labels:Record<string,number>={};
  if(view==='pending'){
   check(student);
   let skip=Math.max(0,options.offset??0);
   const ids:string[]=[];
   // An ended course or expired deadline must not displace a current task.
   for(const course of base.courses){
    if(experimentSubmissionIssue(course))continue;
    const key=[space,15,'open',actorScope(user.id,course.id)];
    const range=IDBKeyRange.bound([...key,localDay()],[...key,[]],false,true);
    const n=await promisifyRequest(table.count(range));
    pendingByCourse.set(course.id,n);count+=n;
    if(skip<n&&ids.length<size)ids.push(...await rangeSlice<string>(table,range,skip,size-ids.length));
    skip=Math.max(0,skip-n);
   }
   await selectTasks(await taskRecords(table,space,ids));
  }
  if(view==='inbox'){
   check(teacher);
   count=totals.inbox;
   const ids=await indexSlice<string>(table,space,['inbox',selected],Math.max(0,options.offset??0),size);
   await selectTasks(await taskRecords(table,space,ids));
  }
  if(view==='runs'||view==='project'){
   const byState=status&&status!=='全部'&&status!=='已逾期';
   const path=studentRuns?['studentOrder',selected,...(byState?[studentExperimentPriority(status!)]:[])]:
    status==='已逾期'?['open',selected]:
    status&&status!=='全部'?['status',selected,status]:['rows',selected];
   const found=await queryPage<string>(table,space,path,page,size,!(selectedCourses||q||status==='已逾期')?undefined:async ids=>{
    ensure();
    const rows=await taskRecords(table,space,ids),jobs=await jobRecords(table,space,rows.map(r=>r.assignmentId));
    const names=teacher?await indexedNames(table,space,'users',new Set(rows.map(r=>r.studentId))):new Map<string,string>();
    return rows.map(r=>{
     const j=jobs.get(r.assignmentId)!.job;
     return inClass(r.courseId)&&(status!=='已逾期'||['待开始','进行中','需补充'].includes(r.status)&&j.dueDate<localDay())&&(!q||match(j.title,j.templateId,r.studentId,names.get(r.studentId),courseName(r.courseId)));
    });
   });
   count=found.count;index=found.index;
   const rows=await taskRecords(table,space,found.entries);
   await selectTasks(rows);
   if(student)await Promise.all([...assigned.keys()].map(async id=>keepJob(await detail('experimentAssignments',id))));
   if(project){
    const receipts=async(kind:string,ids:Iterable<string>)=>Promise.all([...ids].map(async id=>{
     if(await expGet(table,space,'paid',project,kind,id))paid.add(kind+':'+id);
    }));
    await Promise.all([receipts('student',tasks.keys()),receipts('teacher',assigned.keys())]);
    for(const a of assigned.values())if(a.courseId!==undefined)enrolment.add(a.courseId);
   }
  }
  if(view==='jobs'){
   check(teacher);
   const found=await queryPage<string>(table,space,['jobs',owner],page,size,!selectedCourses&&!q&&(!status||status==='全部')?undefined:async ids=>{
    ensure();
    const jobs=await jobRecords(table,space,ids);
    return Promise.all(ids.map(async id=>{
     const a=jobs.get(id)!.job;
     if(selectedCourses&&!(a.courseIds?.length?a.courseIds:a.courseId===undefined?[]:[a.courseId]).some(inClass))return false;
     if(q&&!match(a.title,a.templateId,courseName(a.courseId)))return false;
     if(!status||status==='全部')return true;
     if(selectedCourses){
      const path=status==='已逾期'?['open',jobScope(id)]:['status',jobScope(id),status];
      if(status==='已逾期'&&a.dueDate>=localDay())return false;
      let found=false;
      await scanIndex<string>(table,space,path,async ids=>{ensure();if(!found)found=(await taskRecords(table,space,ids)).some(r=>inClass(r.courseId))});
      return found;
     }
     if(status==='已逾期')return (await overdue(jobScope(id)))>0;
     return !!(await readTotals(table,space,jobScope(id))).states[status as Task['status']];
    }));
   });
   count=found.count;index=found.index;
   for(const a of await Promise.all(found.entries.map(id=>detail('experimentAssignments',id)))){
    keepJob(a);state.visible.add(a.id);
    if(selectedCourses&&a.courseIds?.some(id=>!inClass(id))){
     // A multi-class assignment appears once. Count only the displayed classes' compact run rows.
     const counts={total:0,accepted:0};
     await scanIndex<string>(table,space,['rows',jobScope(a.id)],async ids=>{
      ensure();for(const r of await taskRecords(table,space,ids))if(inClass(r.courseId)){counts.total++;if(r.status==='已验收')counts.accepted++}
     });
     classJobCounts.set(a.id,counts);
    }
   }
  }
  async function self(id:string){
   const full=id===options.selfId;
   const record=full?await detail('selfExperimentRuns',id):await expGet<SelfExperimentRun>(table,space,'self',id);
   check(record);
   check((!admin&&record.studentId===actor.id)||(canFinalizeExperiment(base,actor)&&record.status==='待平台终验'));
   selves.set(record.id,record);people.add(record.studentId);
   if(admin&&full)payees.add(record.studentId);
  }
  if(view==='self'||view==='reviews'){
   const found=await queryPage<string>(table,space,view==='self'?['own',user.id]:['selfReviews'],page,size,!q?undefined:async ids=>{
    ensure();
    const rows=await Promise.all(ids.map(id=>promisifyRequest<Cell>(table.get([space,activityKey('selfExperimentRuns',id)]))));
    return rows.map(c=>{const t=activityRow<'selfExperimentRuns'>(c).row;return match(t.title,t.references)});
   });
   count=found.count;index=found.index;
   for(const id of found.entries){state.visible.add(id);await self(id)}
  }
  if(options.selfId&&!selves.has(options.selfId))await self(options.selfId);
  if(view==='templates'||view==='catalog'){
   if(admin)check(canManageAdminPage(base,actor,'官方实验项目'));
   const sources=selectedCourses?[]:['*'];
   if(teacher&&view==='templates')sources.push(scope('owner',actor.id),...courseIds(base,actor).filter(c=>inClass(c)&&(course===undefined||c===course)).map(courseScope));
   const tail:string[]=[],ids:string[]=[];
   if(!q&&!selectedCourses){
    if(admin){
     const phases=['草稿','已发布','已下架','已归档'];
     await Promise.all(phases.map(async phase=>{labels[phase]=await tableCount(table,space,['templateStatus',phase])}));
     if(status&&status!=='全部'){
      const found=await queryPage<string>(table,space,['templateStatus',status],page,size);
      count=found.count;ids.push(...found.entries);
     }else{
      const found=await queryPage<ExperimentTemplate>(table,space,['templates','*'],page,size);
      count=found.count;ids.push(...found.entries.map(t=>t.id));
     }
    }else{
     const paths=view==='catalog'?[['openTemplates']]:sources.map(source=>['teacherTemplates',source]);
     const sizes=await Promise.all(paths.map(path=>tableCount(table,space,path)));
     count=sizes.reduce((a,b)=>a+b,0);
     let skip=pageIndex(page,count,size)*size;
     for(let i=0;i<paths.length&&ids.length<size;i++){
      if(skip<sizes[i])ids.push(...await indexSlice<string>(table,space,paths[i],skip,size-ids.length));
      skip=Math.max(0,skip-sizes[i]);
     }
    }
   }else for(const origin of sources)await scanIndex<ExperimentTemplate>(table,space,['templates',origin],async items=>{
    ensure();
    const possible=items.filter(t=>admin||!t.archived&&(view==='catalog'?!!t.enabled&&!t.teacherOnly:
     teacher&&origin!=='*'||teacher&&t.teacherOnly&&t.enabled));
    for(const t of possible){
     if(!inClass(t.courseId))continue;
     if(q&&!match(t.id,t.title)){
      const row=await promisifyRequest<Cell>(table.get([space,activityKey('experimentTemplates',t.id)]));
      if(!match(activityRow<'experimentTemplates'>(row).row.references))continue;
     }
     const phase=officialExperimentStatus(t);
     labels[phase]=(labels[phase]??0)+1;
     if(admin&&status&&status!=='全部'&&phase!==status)continue;
     if(count%size===0)tail.length=0;
     tail.push(t.id);if(Math.floor(count/size)===page)ids.push(t.id);
     count++;
    }
   });
   index=pageIndex(page,count,size);
   for(const id of ids.length?ids:tail)state.visible.add(id);
   for(const t of await Promise.all([...state.visible].map(id=>detail('experimentTemplates',id))))templates.set(t.id,t);
  }
  if(options.templateId&&!templates.has(options.templateId)){
   const t=await detail('experimentTemplates',options.templateId);
   check(admin?canManageAdminPage(base,actor,'官方实验项目')&&!t.ownerId&&t.courseId===undefined:
    (!t.archived&&(!t.ownerId&&t.courseId===undefined?t.enabled&&(!t.teacherOnly||teacher):teacher&&(t.ownerId===actor.id||t.courseId!==undefined&&courseIds(base,actor).includes(t.courseId)))));
   templates.set(t.id,t);
  }
  for(const t of templates.values()){
   const [used,claimed,open,own]=await Promise.all([
    tableCount(table,space,['claim',t.id]),
    promisifyRequest<string|undefined>(table.get(expRange([space,15,'claim',t.id,actor.id]))),
    tableCount(table,space,['claimed',t.id]),
    promisifyRequest<string|undefined>(table.get(expRange([space,15,'claimed',t.id,actor.id])))
   ]);
   state.claims.set(t.id,{used,claimed:!!claimed,open});
   if(own&&!admin&&!selves.has(own))await self(own);
   if(claimed&&teacher){
    const job=await expGet<Job>(table,space,'job',claimed);
    if(job?.audience.includes(actor.id))keepJob(await detail('experimentAssignments',claimed));
   }
  }
  if(options.jobId&&teacher){
   const id=options.jobId,j=await expGet<Job>(table,space,'job',id);
   check(j&&j.audience.includes(user.id));
   keepJob(await detail('experimentAssignments',id));
   const path=['rows',jobScope(id)];
   if(options.roster){
    check(j.job.teacherId===user.id);
    // A compact roster may use the existing single-page reducer. Larger
    // assignments and partial directories load only the edited members.
    if(!directoryState(base)?.partial&&await tableCount(table,space,path)<=64){
     await selectTasks(await taskRecords(table,space,await indexSlice(table,space,path,0,64)),true);
    }else state.roster=id;
   }else{
    const query=options.progressQuery?.trim().toLowerCase(),filter=options.progressStatus;
    const result=await queryPage<string>(table,space,path,options.progressPage??0,20,query||filter?async ids=>{
     ensure();
     const group=await taskRecords(table,space,ids);
     const names=await indexedNames(table,space,'users',new Set(group.map(t=>t.studentId)));
     return group.map(t=>(!filter||filter===t.status)&&(!query||(names.get(t.studentId)??t.studentId).toLowerCase().includes(query)));
    }:undefined);
    progressCount=result.count;progressPage=result.index;
    await selectTasks(await taskRecords(table,space,result.entries),true);
   }
  }
  if(options.runId){
   const id=options.runId;
   const record=await expGet<IndexedTaskData>(table,space,'run',id);
   check(record&&(stats||!admin&&record.readers.includes(actorScope(user.id))));
   const r=await detail('experimentRuns',id),a=await detail('experimentAssignments',r.assignmentId);
   const validated={...base,experimentAssignments:[a],experimentRuns:[r]};
   check(experimentRunsFor(validated,actor).length===1);
   tasks.set(id,r);keepJob(a);people.add(r.studentId);
   if(admin&&canFinalizeExperiment(base,actor)&&r.status==='待平台终验'){
    payees.add(r.studentId);payees.add(a.teacherId);
    for(const course of [a.courseId,r.courseId])if(course!==undefined)enrolment.add(course);
   }
  }
  if(teacher&&view!=='inbox'||admin)await Promise.all([...assigned.keys()].map(summary));
  if(!admin&&(teacher||student)&&!['pending','inbox'].includes(view)&&(view!=='detail'||options.runId||options.jobId))payees.add(actor.id);
  for(const id of enrolment){
   const entry=await cell(dirKey('courses',id));if(!entry)continue;
   const c=directoryEntry(entry).row as Course;courses.set(id,c);
   const cls=await cell(dirKey('classes',c.classId));
   if(cls)classes.set(c.classId,directoryEntry(cls).row as Classroom);
  }
  const missing=[...people].filter(id=>!users.has(id)&&!payees.has(id));
  for(let i=0;i<missing.length;i+=32){
   ensure();
   await Promise.all(missing.slice(i,i+32).map(async id=>{
    const c=await cell(dirKey('users',id));
    if(c)users.set(id,directoryEntry(c).row as User);
   }));
  }
  const input={...base,users:[...users.values()],classes:[...classes.values()],courses:[...courses.values()]};
  const wallet=await readWallets(table,space,input,payees);
  for(const [k,v] of wallet.cells)state.cells.set(k,v);
  const store={...wallet.view,[experimentScope]:state,experimentAssignments:[...assigned.values()],experimentRuns:[...tasks.values()],
   experimentTemplates:[...templates.values()],selfExperimentRuns:[...selves.values()]};
  const selfReviewCount=admin&&canFinalizeExperiment(base,actor)?await tableCount(table,space,['selfReviews']):0;
  const paidStudents=await paidCount('student'),paidTeachers=await paidCount('teacher');
  const selfView=view==='catalog'||view==='self';
  const catalogCount=selfView?await tableCount(table,space,['openTemplates']):0;
  const ownCount=selfView?await tableCount(table,space,['own',actor.id]):0;
  return {store,count,index,size,totals,late,progressCount,progressPage,labels,state,selfReviewCount,classJobCounts,
   catalogCount,ownCount,paidStudents,paidTeachers,paid,pendingByCourse};
 });
 ensure();return data;
}

// Compute only the changes to a trusted selected view. It must never replace
// the session's mounted project. Ledger deltas, receipts, new artifacts,
// audit entries and the experimental state transition form one patch.
export async function saveExperimentPage(before:Store,next:Store){
 const state=experimentContext(before);
 check(state&&experimentContext(next)===state&&before!==next);
 const {base,sequence,cells}=state,ctx=historyContext(base);
 check(ctx&&ctx.sequence===sequence&&ctx.actor);
 const {space}=ctx;
 const patch=await useTable('readonly',async table=>{
  await validate(table,ctx);
  const missing=async(key:string)=>{
   if(cells.has(key))return;
   const c=await promisifyRequest<Cell|undefined>(table.get([space,key]));
   if(c)cells.set(key,c);
  };
  // A roster can remove only an untouched record. Bind its exact tag.
  if(before.experimentRuns!==next.experimentRuns){
   const current=byId(next.experimentRuns??[]);
   for(const r of before.experimentRuns??[]){
    if(current.get(r.id)===r)continue;
    const key=activityKey('experimentRuns',r.id);
    if(!state.full.has(key)){
     check(!current.has(r.id)&&!state.locked.has(r.id));
     await missing(key);
    }
   }
  }
  // Activity list pages include summaries with no source cell. For runs,
  // compute only the rows that actually change. A roster appends members,
  // while a new assignment prepends tasks. Unchanged summaries cannot be
  // passed to a general-purpose array differ as if they were source rows.
  const runEdits=[];
  if(before.experimentRuns!==next.experimentRuns){
   const prior=byId(before.experimentRuns??[]),current=byId(next.experimentRuns??[]);
   const clock=Date.now()*1000;
   let ordinal=0;
   for(const row of next.experimentRuns??[]){
    const previous=prior.get(row.id);
    if(previous===row)continue;
    const cell=cells.get(activityKey('experimentRuns',row.id));
    check(!!cell===!!previous);
    const rank=cell?activityRow(cell).rank:(state.visible.has(row.assignmentId)||state.totals.has(row.assignmentId)?clock:-clock)+ordinal++;
    runEdits.push(activityChange('experimentRuns',row,rank));
   }
   for(const id of prior.keys())if(!current.has(id))runEdits.push({key:activityKey('experimentRuns',String(id))});
  }
  const updated={...next,experimentRuns:before.experimentRuns,experimentTemplates:before.experimentTemplates,
   experimentAssignments:before.experimentAssignments,selfExperimentRuns:before.selfExperimentRuns};
  for(const [id,p] of Object.entries(next.personal))if(before.personal[id]!==p){
   await missing(dirKey('personal',id));
   await missing('catalog:'+JSON.stringify([id]));
  }
  const original={...before},changed={...next,experimentRuns:before.experimentRuns};
  if(before.selfExperimentRuns!==next.selfExperimentRuns){
   const own=byId(before.selfExperimentRuns??[]),latest=byId(next.selfExperimentRuns??[]);
   original.selfExperimentRuns=(before.selfExperimentRuns??[]).filter(row=>latest.get(row.id)!==row);
   changed.selfExperimentRuns=(next.selfExperimentRuns??[]).filter(row=>own.get(row.id)!==row);
   for(const r of original.selfExperimentRuns)check(state.full.has(activityKey('selfExperimentRuns',r.id)));
  }
  const items=[...runEdits,...activityChanges(original,changed,cells),...accountChanges(before,updated,cells)];
  check(items.some(v=>v.key.startsWith('act-')));
  for(let i=0;i<items.length;i+=32){
   await Promise.all(items.slice(i,i+32).map(async item=>{
    if(item.key.startsWith('act-'))return;
    await missing(item.key);
   }));
  }
  return {...patchFor(items,cells),sequence};
 });
 ctx.check();
 await commitActivity(base,patch);
}

export async function readArtifactRuns(store:Store,user:User,ids:string[]){
 const ctx=historyContext(store);
 check(ctx&&ctx.actor===user.id&&activeUser(store,user.id)?.role==='学生端');
 const scope=actorScope(user.id);
 const rows=await useTable('readonly',async t=>{
  await validate(t,ctx);
  return Promise.all(ids.map(async id=>{
   const data=await expGet<IndexedTaskData>(t,ctx.space,'run',id);
   if(!data?.readers.includes(scope)||data.task.studentId!==user.id)return;
   const cell=await promisifyRequest<Cell|undefined>(t.get([ctx.space,activityKey('experimentRuns',id)]));
   check(cell);
   const r=activityRow<'experimentRuns'>(cell).row;
   check(r.id===id&&r.studentId===user.id&&r.submittedAt);
   return r;
  }));
 });
 ctx.check();return rows;
}

export type ScheduleCheck={templateId:string;date:string;members:{id:string;courseId?:number}[];jobId?:string};
export async function scheduleConflict(store:Store,user:User,input:ScheduleCheck,signal:AbortSignal){
 const ctx=historyContext(store);
 check(ctx&&ctx.actor===user.id&&activeUser(store,user.id)?.role==='教师端');
 return useTable('readonly',async t=>{
  await validate(t,ctx);
  const conflicts=async(members:ScheduleCheck['members'])=>{
   signal.throwIfAborted();ctx.check();
   const hits=await Promise.all(members.map(({id,courseId})=>
    tableCount(t,ctx.space,['scheduled',scope(courseId??user.id,input.templateId,input.date,id)])));
   return hits.some(n=>n>0);
  };
  if(input.jobId){
   const job=await expGet<Job>(t,ctx.space,'job',input.jobId);
   check(job?.audience.includes(user.id));
   let hit=false;
   await scanIndex<string>(t,ctx.space,['rows',jobScope(input.jobId)],async rows=>{
    if(hit)return;
    const roster=await taskRecords(t,ctx.space,rows);
    hit=await conflicts(roster.map(r=>({id:r.studentId,courseId:r.courseId})));
   });
   return hit;
  }
  for(let i=0;i<input.members.length;i+=32)if(await conflicts(input.members.slice(i,i+32)))return true;
  return false;
 });
}
