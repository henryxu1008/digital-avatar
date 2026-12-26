import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {
 clearTeachingRequest,pendingTeachingRequest,reserveTeachingRequest,sameAttempt,
 teachingInput,teachingReceiptQuery,teachingRequestKey
} from '../src/teaching-turn-recovery.ts';

function fixture(){
 const entries=new Map();
 const storage={getItem:key=>entries.get(key)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
 const request={id:crypto.randomUUID(),userId:'T001',courseId:1,modelId:9,modelFingerprint:'fixture-model',
  mode:'答疑',question:'原问题',prompt:'为教师起草答复：原问题',qaRequest:{question:'原问题',requestIds:['qa-1']},
  hits:[{material:'教材',assetId:'v1',label:'第一章',excerpt:'测试原文'}]};
 const read=()=>pendingTeachingRequest(storage,request.userId,request.courseId);
 reserveTeachingRequest(storage,request,3,null,1000);
 return {request,storage,read};
}

test('lookup sends only receipt metadata bound to the exact gateway request, including the QA instruction',async()=>{
 const {request,storage,read}=fixture();
 assert.equal(pendingTeachingRequest(storage,'T002',1),null);
 assert.equal(pendingTeachingRequest(storage,'T001',2),null);
 const input=teachingInput(request);
 assert.equal(JSON.parse(input).question,request.prompt);
 const expected=createHash('sha256').update(JSON.stringify(['course-ai-teaching',9,3,1,input])).digest('hex');
 assert.deepEqual(await teachingReceiptQuery(read()),{id:request.id,courseId:1,modelId:9,revision:3,digest:expected});
});

test('retry retains the billing ID but invalidates all previous observations, including another tab',()=>{
 const {request,storage,read}=fixture(),first=read();
 assert.throws(()=>reserveTeachingRequest(storage,request,3,null,1010));
 reserveTeachingRequest(storage,request,3,first,1010);
 const second=read();
 assert.equal(second.startedAt,first.startedAt);assert.equal(second.id,first.id);
 assert.equal(sameAttempt(second,first),false);
 assert.throws(()=>reserveTeachingRequest(storage,request,3,first,1020));
 assert.throws(()=>reserveTeachingRequest(storage,request,3,second,first.startedAt+86400000),/回执保留时间/);
 assert.throws(()=>reserveTeachingRequest(storage,request,3,second,999));
 clearTeachingRequest(storage,request);
 const fresh={...request,id:crypto.randomUUID()};
 reserveTeachingRequest(storage,fresh,3,null);
 clearTeachingRequest(storage,request);
 assert.equal(read().id,fresh.id);
});

test('changed versions, drafts and sources cannot reuse an earlier receipt or overwrite the pending turn',()=>{
 const {request,storage,read}=fixture(),pending=read();
 for(const change of [{modelId:5},{modelFingerprint:'new'},{mode:'备课'},{prompt:'另一个问题'},
  {hits:[{...request.hits[0],assetId:'v2'}]},{qaRequest:{...request.qaRequest,requestIds:['qa-2']}}]){
  assert.throws(()=>reserveTeachingRequest(storage,{...request,...change},3,pending,1010));
 }
 assert.throws(()=>reserveTeachingRequest(storage,request,4,pending,1010));
 assert.deepEqual(read(),pending);
 storage.setItem(teachingRequestKey('T001',1),'{broken');
 assert.throws(()=>reserveTeachingRequest(storage,request,3,null),/记录损坏/);
});

test('experiment retries stay bound to the original submission even for identical text',()=>{
 const {request,storage,read}=fixture();
 clearTeachingRequest(storage,request);
 const prompt=JSON.stringify({acceptance:'给出数量',submission:'共 8 个',attachmentCount:0});
 const experiment={runId:'one',assignmentId:'a1',studentId:'S001',submittedAt:'2026-12-17T00:00:00Z',submissionCount:1};
 const review={...request,qaRequest:undefined,mode:'实验验收',experiment,question:prompt,prompt,hits:[]};
 reserveTeachingRequest(storage,review,3,null,1000);
 const pending=read();
 for(const change of [{runId:'two'},{studentId:'S002'},{submissionCount:2}]){
  assert.throws(()=>reserveTeachingRequest(storage,{...review,experiment:{...experiment,...change}},3,pending,1010));
  assert.deepEqual(read(),pending);
 }
 reserveTeachingRequest(storage,review,3,pending,1010);
 assert.equal(read().id,pending.id);
 assert.equal(read().attempt,2);
});
