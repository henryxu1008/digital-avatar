import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {receiptSchema} from '../shared/teaching-api.ts';
import {matchesReceipt} from '../src/remote-teaching/client.ts';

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
 for(const patch of [{revision:0},{revision:99},{workId}]){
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
   {courseId:8},{assignmentId:otherAssignmentId},{revision:revision-1},{revision:revision+1},
   ...(deadline?[{workId}]:[{workId:workId+1},{workId:undefined}]),
  ];
  for(const patch of mismatches){
   assert.equal(accepts([{...target,...patch}]),false,'mismatch in '+Object.keys(patch).join(','));
  }
 });
}
