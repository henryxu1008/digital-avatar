import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {receiptSchema} from '../shared/teaching-api.ts';
import {actorKey,destination,matchesReceipt,recoverAttempt,TeachingError,verifyScope} from '../src/remote-teaching/client.ts';

const assignmentId=randomUUID(),otherAssignmentId=randomUUID(),itemId=randomUUID();
const courseId=7,workId=12;
const context={courseId,assignmentId,workId};
const committedAt='2026-12-26T11:00:00.000Z';

// Both the initial POST and a recovered GET must pass the wire contract and
// match the original journal entry before the client can clear a draft.
function verifier(command,targets,scope=context){
 const attempt={id:randomUUID(),stamp:randomUUID(),original:{},command};
 const receipt={requestId:attempt.id,kind:command.kind,committedAt,targets};
 function accepts(patch){
  const result=receiptSchema.safeParse({...receipt,...patch});
  return result.success&&matchesReceipt(result.data,attempt,scope);
 }
 assert.equal(accepts({}),true,'original receipt');
 assert.equal(accepts({requestId:randomUUID()}),false,'another request');
 assert.equal(accepts({kind:command.kind==='submit'?'grade':'submit'}),false,'another operation');
 assert.equal(accepts({committedAt:'invalid'}),false,'malformed receipt');
 assert.equal(accepts({targets:[]}),false,'empty targets');
 return candidates=>accepts({targets:candidates});
}

test('batch recovery requires one distinct new assignment per selected class',()=>{
 const first={courseId,assignmentId,revision:1};
 const second={courseId:8,assignmentId:otherAssignmentId,revision:1};
 const command={kind:'batch',body:{
  title:'作业',questions:[{question:'简答',max:100}],
  targets:[first,second].map(({courseId})=>({courseId,rosterVersion:4,bankVersion:2})),
 }};
 const accepts=verifier(command,[first,second],{courseId});
 assert.equal(accepts([second,first]),true,'target order is immaterial');
 assert.equal(accepts([first]),false,'missing class');
 assert.equal(accepts([first,{...second,courseId}]),false,'duplicate class');
 assert.equal(accepts([first,{...second,courseId:9}]),false,'wrong class');
 assert.equal(accepts([first,{...second,assignmentId}]),false,'same assignment in two classes');
 assert.equal(accepts([{...first,revision:0,workId},second]),false,'work masquerading as a batch');
 for(const patch of [{revision:0},{revision:99},{workId},{assignmentId:undefined},{learningId:'q1'},{version:1}]){
  assert.equal(accepts([{...first,...patch},second]),false,JSON.stringify(patch));
 }
});

test('a recovered publication must confirm the exact withheld answers, including unchanged old requests',()=>{
 const target={courseId,assignmentId,workId,revision:4};
 const unchanged={kind:'publish',workId,body:{expectedRevision:3}};
 const narrowed={...unchanged,body:{...unchanged.body,withdrawAnswers:[itemId]}};
 const held={...target,withdrawAnswers:[itemId]};
 assert.equal(verifier(unchanged,[target])([held]),false);
 const accepts=verifier(narrowed,[held]);
 assert.equal(accepts([target]),false);
 for(const withdrawAnswers of [[],[randomUUID()],[itemId,itemId],[itemId,randomUUID()]]){
  assert.equal(accepts([{...target,withdrawAnswers}]),false);
 }
});

const commands=[
 {kind:'submit',workId,body:{expectedRevision:1,answers:{[itemId]:'作答'}}},
 {kind:'grade',workId,body:{expectedRevision:2,grades:{[itemId]:{awarded:100,comment:'',releaseAnswer:true}},comment:''}},
 {kind:'publish',workId,body:{expectedRevision:3}},
 {kind:'deadline',assignmentId,body:{expectedRevision:4,dueAt:'2027-01-30T00:00:00Z'}},
];
for(const command of commands){
 test(command.kind+' recovery requires exactly the expected target and next revision',()=>{
  const revision=command.body.expectedRevision+1;
  const deadline=command.kind==='deadline';
  const target={courseId,assignmentId,revision,...(deadline?{}:{workId})};
  const accepts=verifier(command,[target]);
  assert.equal(accepts([target,target]),false,'extra target');
  const mismatches=[
   {courseId:8},{assignmentId:otherAssignmentId},{assignmentId:undefined},{revision:revision-1},{revision:revision+1},{learningId:'q1'},{version:1},
   ...(deadline?[{workId}]:[{workId:workId+1},{workId:undefined}]),
  ];
  for(const patch of mismatches){
   assert.equal(accepts([{...target,...patch}]),false,'mismatch in '+Object.keys(patch).join(','));
  }
  const requestId=randomUUID();
  const wrong=deadline?{assignmentId:otherAssignmentId}:{workId:workId+1};
  assert.equal(matchesReceipt({requestId,kind:command.kind,targets:[target]},
   {id:requestId,command},{...context,...wrong}),false,'wrong draft target');
 });
}

for(const command of commands){
 test(command.kind+' recovery separates a concurrent receipt from a superseded draft without resending',async t=>{
  const student=command.kind==='submit',deadline=command.kind==='deadline';
  const actor={school:'school',role:student?'学生端':'教师端',userId:student?'S001':'T001'};
  const requestId=randomUUID(),attempt={id:requestId,command};
  const revision=command.body.expectedRevision,version=deadline?'assignmentRevision':'revision';
  const status={submit:'待提交',grade:'待批阅',publish:'待发布',deadline:'待提交'}[command.kind];
  const work={id:workId,assignmentId,courseId,studentId:'S001',studentName:'学生甲',title:'作业',status,
   items:[],assignmentRevision:1,revision:1,[version]:revision};
  const receipt={requestId,kind:command.kind,committedAt,
   targets:[{courseId,assignmentId,revision:revision+1,...(deadline?{}:{workId})}]};
  const events=[];
  let final=404,scopeStatus=200;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
   assert.equal(options.method,'GET');
   assert.equal(options.headers['X-Teaching-Actor'],actorKey(actor));
   if(url.endsWith('/works/'+workId)){
    events.push('work');
    if(events.length>2&&scopeStatus!==200)return Response.json({},{status:scopeStatus});
    return Response.json(work);
   }
   assert.ok(url.endsWith('/receipts/'+requestId));
   events.push('receipt');
   const code=events.length===1?404:final;
   return Response.json(code===200?receipt:{},{status:code});
  });
  const recover=()=>{events.length=0;return recoverAttempt(actor,attempt,context)};
  assert.equal(await recover(),undefined);
  assert.deepEqual(events,['receipt','work']);
  work[version]++;
  assert.equal(await recover(),'stale');
  assert.deepEqual(events,['receipt','work','receipt','work']);
  for(scopeStatus of [401,403,404,503]){
   await assert.rejects(recover(),e=>e instanceof TeachingError&&e.status===scopeStatus);
   assert.deepEqual(events,['receipt','work','receipt','work']);
  }
  scopeStatus=200;
  final=200;
  assert.deepEqual(await recover(),receipt);
  final=503;
  await assert.rejects(recover(),e=>e instanceof TeachingError&&e.status===503);
  if(student)work.studentId='S002';
  else work.assignmentId=otherAssignmentId;
  await assert.rejects(recover(),e=>e instanceof TeachingError&&e.status===404);
  assert.deepEqual(events,['receipt','work']);
 });
}

const learningCommands=[
 ['questions',{kind:'ask',courseId,body:{questionId:itemId,question:'训练集应该多大？'}}],
 ['replies',{kind:'reply',courseId,body:{questionId:itemId,answer:'请查看课件。',expectedRevision:1}}],
 ['quiz-attempts',{kind:'quiz',courseId,body:{questionId:'q1',version:4,selected:0,expectedRevision:2}}],
 ['resource-progress',{kind:'progress',courseId,body:{resourceId:'r1',version:5,percent:80,expectedRevision:3}}],
];
const interventionId=randomUUID();
const interventionCommands=[
 ['',{kind:'intervene',courseId,body:{interventionId,rosterVersion:3,wholeClass:true,kind:'复习资料',message:'阅读第一章'}}],
 ['/receive',{kind:'receive',courseId,body:{itemId,expectedRevision:1}}],
 ['/study',{kind:'learn',courseId,body:{itemId,expectedRevision:2}}],
 ['/retest',{kind:'retest',courseId,body:{itemId,expectedRevision:3,selected:0,expectedAttemptRevision:21}}],
 ['/feedback',{kind:'feedback',courseId,body:{itemId,expectedRevision:4,feedback:'已明白'}}],
];
for(const [path,command] of interventionCommands){
 test(command.kind+' receipt confirms the intervention or its recipient, never an unrelated quiz or assignment',()=>{
  assert.equal(destination(command),'/courses/'+courseId+'/interventions'+path);
  const revision=(command.body.expectedRevision??0)+1;
  const learningId=command.kind==='intervene'?interventionId:itemId;
  const target={courseId,learningId,revision};
  const accepts=verifier(command,[target],{courseId});
  assert.equal(accepts([target,target]),false);
  for(const patch of [
   {courseId:8},{learningId:learningId===itemId?interventionId:itemId},{learningId:undefined},
   {revision:revision-1},{revision:revision+1},{revision:22},{assignmentId},{workId},{version:1},
  ])assert.equal(accepts([{...target,...patch}]),false,JSON.stringify(patch));
  const requestId=randomUUID();
  assert.equal(matchesReceipt({requestId,kind:command.kind,targets:[target]},
   {id:requestId,command:{...command,courseId:8}},{courseId}),false,'wrong journal course');
 });
}

test('a missing intervention receipt requires a fresh check of the recipient and the parent item',async t=>{
 const teacher={school:'school',role:'教师端',userId:'T001'};
 const student={school:'school',role:'学生端',userId:'S001'};
 const item={id:itemId,interventionId,courseId,studentId:student.userId,studentName:'学生甲',revision:5,
  teacherId:teacher.userId,teacherName:'教师甲',kind:'复习资料',message:'阅读第一章',createdAt:committedAt,wholeClass:true};
 const data={courseId,page:1,pageSize:20,total:0,items:[],students:[{id:student.userId,name:item.studentName}],
  resources:[],quizzes:[],effect:{sent:0,received:0,learned:0,assignedRetests:0,retested:0,
   feedbackCount:0,comparable:0,beforeCorrect:0,afterCorrect:0,improved:0}};
 const requests=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  requests.push({url,method:options.method,actor:options.headers['X-Teaching-Actor']});
  return Response.json(url.endsWith('/'+itemId)?item:data);
 });
 const command=interventionCommands[0][1];
 const follow={...command,body:{...command.body,wholeClass:undefined,studentId:'S001',parentId:itemId}};
 const check=(actor,command)=>verifyScope(actor,{command},{courseId});
 const denied=error=>error instanceof TeachingError&&error.status===404;
 await check(teacher,follow);
 assert.equal(requests.length,2);
 assert.ok(requests.every(r=>r.method==='GET'&&r.actor===actorKey(teacher)));
 assert.ok(requests[0].url.includes('/interventions?'));
 assert.ok(requests[1].url.endsWith('/interventions/'+itemId));
 data.students=[];
 await assert.rejects(check(teacher,follow),denied);
 await assert.rejects(check(teacher,{...follow,body:{...follow.body,parentId:undefined}}),denied);
 data.students=[{id:'S001',name:item.studentName}];
 for(const [,step] of interventionCommands.slice(1))await check(student,step);
 assert.equal(requests.at(-1).actor,actorKey(student));
 item.studentId='S002';
 await assert.rejects(check(teacher,follow),denied);
 for(const [,step] of interventionCommands.slice(1))await assert.rejects(check(student,step),denied);
});
for(const [path,command] of learningCommands){
 test(command.kind+' recovery binds its course, learning object, content version and next revision',()=>{
  assert.equal(destination(command),'/courses/'+courseId+'/'+path);
  const {questionId,resourceId,version,expectedRevision=0}=command.body;
  const revision=expectedRevision+1;
  const target={courseId,learningId:questionId??resourceId,revision,...(version?{version}:{})};
  const accepts=verifier(command,[target],{courseId});
  assert.equal(accepts([target,target]),false);
  for(const patch of [
   {courseId:8},{learningId:'other'},{learningId:undefined},{revision:revision-1},{revision:revision+1},
   {assignmentId},{workId},{version:1},...(version?[{version:undefined}]:[]),
  ])assert.equal(accepts([{...target,...patch}]),false,JSON.stringify(patch));
  const requestId=randomUUID();
  assert.equal(matchesReceipt({requestId,kind:command.kind,targets:[target]},
   {id:requestId,command:{...command,courseId:8}},{courseId}),false,'cross-course journal');
 });
}

test('alert recovery requires the original decision, student, course, revision and current enrollment',async t=>{
 const studentId='S001',scope={courseId,alertStudent:studentId},alertVersion='c'.repeat(64);
 const body={decisionId:randomUUID(),studentId,rosterVersion:3,expectedRevision:4,alertVersion,action:'review',note:'已核实'};
 const command={kind:'alertDecision',courseId,body};
 assert.equal(destination(command),'/courses/'+courseId+'/alerts/decisions');
 for(const cmd of [command,{kind:'intervene',courseId,body:{studentId,interventionId,alertVersion}}]){
  const requestId=randomUUID();
  const target={courseId,learningId:cmd.kind==='intervene'?interventionId:body.decisionId,revision:cmd.kind==='intervene'?1:5};
  const accepts=verifier(cmd,[target],scope);
  for(const patch of [{learningId:itemId},{revision:6},{courseId:8},{version:1},{workId}]){
   assert.equal(accepts([{...target,...patch}]),false);
  }
  for(const alertStudent of [undefined,'S002']){
   assert.equal(matchesReceipt({requestId,kind:cmd.kind,targets:[target]},{id:requestId,command:cmd},{courseId,alertStudent}),false);
  }
 }
 const teacher={school:'school',role:'教师端',userId:'T001'};
 const report={courseId,rosterVersion:3,asOf:committedAt,timeZone:'Asia/Shanghai',policyVersion:1,
  effect:{sent:0,received:0,learned:0,retested:0,feedbackCount:0,assignedRetests:0,comparable:0,beforeCorrect:0,afterCorrect:0,improved:0},
  population:1,active:0,actionable:1,tracking:0,studentId,history:[],page:1,pageSize:20,total:4,
  items:[{studentId,studentName:'学生',stage:'review',alertVersion,revision:4,
   evidence:{policyVersion:1,signals:[],lastActivityAt:null,overdue:0,repeat:0,retest:0,returns:0}}]};
 let reads=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  reads++;
  assert.ok(url.endsWith('/courses/7/alerts?page=1&studentId=S001'));
  assert.equal(options.method,'GET');
  assert.equal(options.headers['X-Teaching-Actor'],actorKey(teacher));
  return Response.json(report);
 });
 const check=(actor=teacher,context=scope)=>verifyScope(actor,{command},context);
 const missing=e=>e instanceof TeachingError&&e.status===404;
 await check();
 await assert.rejects(check({...teacher,role:'学生端'}),missing);
 await assert.rejects(check(teacher,{...scope,alertStudent:'S002'}),missing);
 assert.equal(reads,1);
 report.items[0].studentId='S002';
 await assert.rejects(check(),missing);
 report.items=[];
 await assert.rejects(check(),missing);
});
