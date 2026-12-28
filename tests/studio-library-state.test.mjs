import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {artifactsFor} from '../src/learning-artifacts.ts';
import {studioTasksFor,deleteStudioTask,startStudioTask,updateStudioProgress} from '../src/studio-tasks.ts';
import {checkStudioRecord,studioHash,restoreStudioRecord} from '../src/studio-library.ts';
import {studioBatchOutput,studioPlanInput,studioRequest,studioDigestInput,studioItem} from '../shared/studio-batch.mjs';

async function setup(){
 const s=legacySeedStore(),user=activeUser(s,'S001'),course=s.courses[0],id=crypto.randomUUID();
 const source={id:'D1',material:course.materials[0],section:'第 1 节',text:'先划分训练集和测试集，训练时只使用训练集。'};
 course.materialAssets={};
 const plan={id,courseId:course.id,modelId:9,revision:1,kind:'记忆闪卡',count:1,goal:'',avoidQuestion:'',sources:[source]};
 const request=studioRequest(plan,[]),text=JSON.stringify({cards:[{
  heading:'训练材料',text:'训练时只使用训练集。',source:'D1',evidence:source.text
 }]});
 const output=studioBatchOutput(plan,[studioItem(JSON.parse(request.input),text)]);
 const createdAt=new Date().toISOString();
 const step={model:'fixture',inputRate:'1',outputRate:'2',inputTokens:10,outputTokens:5,
  points:0.02,text,digest:await studioHash(studioDigestInput(request))};
 const record={id,plan,digest:await studioHash(studioPlanInput(plan)),state:'completed',attempt:1,createdAt,updatedAt:createdAt,
  steps:[step],events:[{type:'completed',step:1,at:Date.now()}],artifact:{id,output,createdAt}};
 return {s,user,course,id,record:await checkStudioRecord(record,id,course.id)};
}

test('restoring an artifact is idempotent, preserves study progress and never changes the ledger',async()=>{
 const {s,user,id,record}=await setup();
 const restored=restoreStudioRecord(s,user,record);
 assert.equal(artifactsFor(restored,user)[0].id,id);
 assert.equal(artifactsFor(restored,user)[0].sourceVersions,undefined);
 const studied=updateStudioProgress(restored,user,id,{mastered:[0]});
 assert.equal(restoreStudioRecord(studied,user,record),studied);
 assert.deepEqual(artifactsFor(studied,user)[0].studyProgress.mastered,[0]);
 const deleted=deleteStudioTask(studied,user,id);
 assert.equal(artifactsFor(deleted,user).length,0);
 const again=restoreStudioRecord(deleted,user,record);
 assert.equal(artifactsFor(again,user)[0].id,id);
 assert.equal(again.personal.S001.ledger,s.personal.S001.ledger);
 assert.equal(again.personal.S001.points,s.personal.S001.points);
 assert.equal(again.tokenUsage,s.tokenUsage);
 assert.equal(studioTasksFor(again,user).length,1);
});

test('a failed task stays read-only until explicitly resumed and cannot replace an active checkpoint',async()=>{
 const {s,user,id,record}=await setup();
 const failed={...record,state:'failed',error:'生成失败',steps:[],artifact:undefined};
 const restored=restoreStudioRecord(s,user,failed);
 const [task]=studioTasksFor(restored,user);
 assert.equal(task.status,'失败');
 assert.equal(task.run.failedAttempt,1);
 assert.equal(task.run.resumeRequested,undefined);
 const started=startStudioTask(restored,user,id);
 assert.equal(studioTasksFor(started,user)[0].run.resumeRequested,true);
 assert.equal(restoreStudioRecord(started,user,failed),started);
 const done=restoreStudioRecord(started,user,record,true);
 assert.equal(studioTasksFor(done,user)[0].status,'已完成');
 assert.equal(restoreStudioRecord(done,user,failed),done);
});

test('checks task identity, course, source eligibility, artifact and the original snapshot before import',async()=>{
 const {s,user,course,id,record}=await setup();
 for(const patch of [{digest:'0'.repeat(64)},{id:crypto.randomUUID()},{steps:[]},
  {plan:{...record.plan,courseId:9999}},{artifact:undefined},{artifact:{...record.artifact,id:'other'}}])
  await assert.rejects(checkStudioRecord({...record,...patch},id,course.id));
 const saved=restoreStudioRecord(s,user,record);
 course.materials=[];
 const blank=restoreStudioRecord(s,user,record);
 assert.equal(artifactsFor(blank,user)[0].id,id);
 assert.equal(restoreStudioRecord(s,{...user,role:'教师端'},record),s);
 assert.deepEqual(artifactsFor(saved,user),[]);
 assert.deepEqual(studioTasksFor(saved,user),[]);
});
