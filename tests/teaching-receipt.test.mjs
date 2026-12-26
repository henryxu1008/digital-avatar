import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {receiptSchema} from '../shared/teaching-api.ts';
import {destination,matchesReceipt} from '../src/remote-teaching/client.ts';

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
 });
}

const learningCommands=[
 ['questions',{kind:'ask',courseId,body:{questionId:itemId,question:'训练集应该多大？'}}],
 ['replies',{kind:'reply',courseId,body:{questionId:itemId,answer:'请查看课件。',expectedRevision:1}}],
 ['quiz-attempts',{kind:'quiz',courseId,body:{questionId:'q1',version:4,selected:0,expectedRevision:2}}],
 ['resource-progress',{kind:'progress',courseId,body:{resourceId:'r1',version:5,percent:80,expectedRevision:3}}],
];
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
