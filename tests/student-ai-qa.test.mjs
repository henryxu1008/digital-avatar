import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,saveCourseQA} from '../src/identity.ts';
import {studentAICandidates,studentAIMessages,parseStudentAIResult,commitStudentAIAnswer} from '../src/student-ai-qa.ts';

function setup(){
 let s=legacySeedStore();
 const model={id:99,provider:'本地',name:'test-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://127.0.0.1:4249/v1'},pointRates:{inputRate:'1',outputRate:'2'}};
 s={...s,models:[model],modelRouting:{scenes:{},courseModels:{1:99},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false}};
 const teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 s=saveCourseQA(s,teacher,1,{scope:'course',question:'什么是智能体？',answer:'智能体依据目标执行任务。',tags:['概念'],enabled:true});
 const course=s.courses.find(c=>c.id===1),material=course.materials[0];
 const hit={material,assetId:course.materialAssets[material].id,label:'第一章',excerpt:'智能体可以感知环境并采取行动。'};
 const candidates=studentAICandidates(s,student,1,'智能体的含义是什么',[hit]);
 const result={model:'test-model',inputTokens:1000,outputTokens:500,text:JSON.stringify({answer:'智能体依据目标执行任务。',citations:['Q1','D1'],insufficient:false})};
 const input={id:'test-request-12345678',courseId:1,question:'智能体的含义是什么',mode:'课堂答疑',sources:[material],candidates,modelId:99,modelFingerprint:JSON.stringify(model),result};
 return {s,student,teacher,input,hit};
}
test('authorized candidates, grounded prompt, actual token billing and idempotency',()=>{
 const {s,student,teacher,input,hit}=setup();
 assert.deepEqual(studentAICandidates(s,activeUser(s,'S002'),1,'问题',[hit]),[]);
 assert.deepEqual(studentAICandidates(s,teacher,1,'问题',[hit]),[]);
 assert.equal(input.candidates.length,2);
 assert.ok(studentAIMessages(input.question,input.mode,input.candidates)[1].content.includes('智能体'));
 const next=commitStudentAIAnswer(s,student,input);
 assert.notEqual(next,s);
 assert.equal(next.personal.S001.points,s.personal.S001.points-2);
 assert.equal(next.personal.S001.ledger[0].amount,-2);
 assert.equal(next.tokenUsage[0].account,'个人');
 assert.equal(next.tokenUsage[0].userId,'S001');
 assert.deepEqual(next.personal.T001,s.personal.T001);
 assert.equal(next.personal.S001.courseChats.at(-1).aiSources.length,2);
 assert.equal(next.tokenUsage[0].inputTokens,1000);
 assert.equal(commitStudentAIAnswer(next,student,input),next);
});
test('invalid citations, changed source, insufficient balance and invalid usage are rejected',()=>{
 const {s,student,input}=setup();
 assert.equal(parseStudentAIResult(JSON.stringify({answer:'编造',citations:['X'],insufficient:false}),input.candidates),undefined);
 const revoked={...s,courseQA:s.courseQA.map(q=>({...q,enabled:false}))};
 assert.equal(commitStudentAIAnswer(revoked,student,input),revoked);
 const poor={...s,personal:{...s.personal,S001:{...s.personal.S001,points:0}}};
 assert.equal(commitStudentAIAnswer(poor,student,input),poor);
 assert.equal(commitStudentAIAnswer(s,student,{...input,result:{...input.result,inputTokens:NaN}}),s);
 assert.equal(commitStudentAIAnswer(s,student,{...input,modelFingerprint:'changed'}),s);
});

test('course knowledge can supplement sources and unrelated requests are refused',()=>{
 const {input}=setup();
 const parse=(basis,answer,citations=[])=>parseStudentAIResult(JSON.stringify({answer,citations,insufficient:false,basis}),input.candidates);
 assert.match(parse('general','公共部门通过提供公共品参与经济活动。').answer,/学科知识补充/);
 assert.match(parse('mixed','结合教材解释。',['Q1']).answer,/课程资料与学科知识综合/);
 assert.match(parse('out','无关内容').answer,/只能协助当前课程/);
 assert.equal(parse('mixed','无来源'),undefined);
 assert.equal(parse('general','假引用',['BAD']),undefined);
 assert.ok(studentAIMessages('问题','课堂答疑',[],undefined,'公共经济学')[1].content.includes('公共经济学'));
});
