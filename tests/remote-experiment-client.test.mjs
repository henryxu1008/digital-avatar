import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {experimentInputs} from '../shared/experiment-api.ts';
import {receiptSchema} from '../shared/teaching-api.ts';
import {actorKey,base,destination,experimentRunPath,experimentsPath,matchesReceipt,TeachingError,verifyScope} from '../src/remote-teaching/client.ts';

const courseId=5,root='/courses/5/experiments';
const templateId=randomUUID(),assignmentId=randomUUID(),runId=randomUUID(),questionId=randomUUID();
const teacher={school:'school',userId:'T001',role:'教师端'};
const admin={school:'school',userId:'A001',role:'管理端'};
const student={school:'school',userId:'S001',role:'学生端'};
const content={title:'对照实验',references:'教材',guide:'记录分组',acceptance:'提交误差表',rewardPoints:0,teacherRewardPoints:0};
const dueAt='2099-01-01T00:00:00Z',createdAt='2026-12-26T11:00:00Z';
const step={runId,expectedRevision:6};
const decision={...step,submissionVersion:2,passed:true,feedback:'已核对误差表。'};
const operations=[
 ['expTemplate','templates',teacher,templateId,{...content,templateId,expectedRevision:0,enabled:true}],
 ['expAssign','assignments',teacher,assignmentId,{assignmentId,templateId,templateVersion:3,rosterVersion:4,dueAt,studentIds:[student.userId]}],
 ['expExtend','extensions',teacher,assignmentId,{assignmentId,expectedRevision:3,dueAt}],
 ['expStart','start',student,runId,{runId,expectedRevision:1}],
 ['expSubmit','submissions',student,runId,{...step,result:'实验结果',attachments:[],evidence:[]}],
 ['expAsk','questions',student,runId,{...step,questionId,question:'如何分组？'}],
 ['expAnswer','answers',teacher,runId,{...step,questionId,answer:'请按班级分组。'}],
 ['expReview','reviews',teacher,runId,decision],
 ['expFinalize','finalizations',admin,runId,decision],
];

test('课程实验的列表分页和详情路径绑定教学班',()=>{
 assert.equal(experimentsPath(courseId),root+'?page=1&pageSize=20');
 assert.equal(experimentsPath(courseId,3),root+'?page=3&pageSize=20');
 assert.equal(experimentRunPath(courseId,runId),root+'/runs/'+runId);
 assert.equal(experimentRunPath(courseId,'a/b'),root+'/runs/a%2Fb');
});

for(const [kind,path,,learningId,body] of operations){
 test(kind+' 的回执只确认原教学班、请求、对象和下一版本',()=>{
  const command={kind,courseId,body:experimentInputs[kind].parse(body)};
  assert.equal(destination(command),root+'/'+path);
  const attempt={id:randomUUID(),command};
  const target={courseId,learningId,revision:(body.expectedRevision??0)+1};
  const receipt={requestId:attempt.id,kind,committedAt:createdAt,targets:[target]};
  const key=learningId===runId?'runId':learningId===assignmentId?'assignmentId':'projectId';
  const context={courseId,experiment:{[key]:learningId}};
  function accepted(patch={},scope=context){
   const parsed=receiptSchema.safeParse({...receipt,...patch});
   return parsed.success&&matchesReceipt(parsed.data,attempt,scope);
  }
  assert.equal(accepted(),true);
  assert.equal(accepted({requestId:randomUUID()}),false);
  assert.equal(accepted({kind:kind==='expReview'?'expFinalize':'expReview'}),false);
  assert.equal(accepted({targets:[target,target]}),false);
  assert.equal(accepted({},{courseId:6}),false);
  assert.equal(accepted({},{courseId,experiment:{[key]:randomUUID()}}),false);
  for(const patch of [
   {learningId:randomUUID()},{learningId:questionId},{courseId:6},{revision:target.revision+1},
   {revision:target.revision-1},{assignmentId},{workId:8},{version:2},
   ...(kind==='expAssign'?[{learningId:templateId}]:[]),
  ])assert.equal(accepted({targets:[{...target,...patch}]}),false,JSON.stringify(patch));
 });
}

function fixture(t){
 const template={...content,id:templateId,enabled:true,official:false,ownerId:teacher.userId,version:3};
 const assignment={...content,courseId,id:assignmentId,teacherId:teacher.userId,templateId,templateVersion:3,
  revision:3,official:false,createdAt,dueAt,wholeClass:false};
 const catalog={courseId,page:1,pageSize:20,total:0,templates:[template],students:[{id:student.userId,name:'学生甲'}],
  assignments:[assignment],items:[],progress:{total:0,started:0,submitted:0,pendingTeacher:0,pendingPlatform:0,returned:0,accepted:0,unanswered:0}};
 const run={courseId,id:runId,assignmentId,studentId:student.userId,studentName:'学生甲',revision:6,submissionVersion:2,
  status:'待验收',unanswered:1,assignment,submissions:[],reviews:[],rewards:[],
  questions:[{id:questionId,question:'如何分组？',askedAt:createdAt}]};
 const reads=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(options.method,'GET');
  reads.push({url,actor:options.headers['X-Teaching-Actor']});
  if(url===base+experimentsPath(courseId))return Response.json(catalog);
  if(url===base+experimentRunPath(courseId,runId))return Response.json(run);
  assert.fail('unexpected read '+url);
 });
 function check(actor,kind,patch={},context={courseId}){
  const body=operations.find(([k])=>kind===k)[4];
  return verifyScope(actor,{command:{kind,courseId,body:{...body,...patch}}},context);
 }
 return {template,assignment,catalog,run,reads,check};
}
const denied=error=>error instanceof TeachingError&&error.status===404;

test('回执未找到时按当前身份读取项目和安排，或直接查对应实验，不自动重发',async t=>{
 const {reads,check}=fixture(t);
 for(const [kind,,actor,id] of operations){
  await check(actor,kind);
  assert.deepEqual(reads.at(-1),{actor:actorKey(actor),url:base+(id===runId?experimentRunPath(courseId,runId):experimentsPath(courseId))});
  await assert.rejects(check(actor,kind,{},{courseId:99}),denied);
  await assert.rejects(check(actor===student?teacher:student,kind),denied);
 }
 assert.equal(reads.length,operations.length);
});

test('项目草稿只能由当前创建者恢复，教师不能编辑官方项目，管理端不能安排实验',async t=>{
 const {template,check}=fixture(t);
 const edit={expectedRevision:3};
 await check(teacher,'expTemplate',edit);
 await check(admin,'expTemplate',{templateId:randomUUID()});
 await assert.rejects(check(admin,'expTemplate',edit),denied);
 await assert.rejects(check(teacher,'expTemplate',{...edit,templateId:randomUUID()}),denied);
 template.official=true;
 template.ownerId=admin.userId;
 await check(admin,'expTemplate',edit);
 await assert.rejects(check(teacher,'expTemplate',edit),denied);
 await assert.rejects(check(admin,'expAssign'),denied);
 await check(teacher,'expAssign');
 template.ownerId='A002';
 await assert.rejects(check(admin,'expTemplate',edit),denied);
});

test('安排重试复核所选学生和项目范围，延期必须由发布教师处理',async t=>{
 const {catalog,template,assignment,check}=fixture(t);
 await check(teacher,'expAssign',{wholeClass:true,studentIds:undefined});
 await assert.rejects(check(teacher,'expAssign',{studentIds:[student.userId,'S002']}),denied);
 template.ownerId='T002';
 await assert.rejects(check(teacher,'expAssign'),denied);
 template.ownerId=teacher.userId;
 catalog.students=[];
 await assert.rejects(check(teacher,'expAssign'),denied);
 assignment.teacherId='T002';
 await assert.rejects(check(teacher,'expExtend'),denied);
 catalog.courseId=6;
 await assert.rejects(check(teacher,'expTemplate'),denied);
});

test('学生不能重试他人提交，教师回复对应原问题，带奖官方实验由原教师初验',async t=>{
 const {run,assignment,check}=fixture(t);
 run.studentId='S002';
 for(const kind of ['expStart','expAsk','expSubmit'])await assert.rejects(check(student,kind),denied);
 await assert.rejects(check(teacher,'expAnswer',{questionId:randomUUID()}),denied);
 assignment.teacherId='T002';
 assignment.official=true;
 await check(teacher,'expReview');
 assignment.rewardPoints=5;
 await assert.rejects(check(teacher,'expReview'),denied);
 await check(teacher,'expAnswer');
 await check(admin,'expFinalize');
 assignment.courseId=6;
 await assert.rejects(check(admin,'expFinalize'),denied);
 assignment.courseId=courseId;
 run.id=randomUUID();
 await assert.rejects(check(teacher,'expAnswer'),denied);
});
