import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,saveCourseQA,visibleCourseChats} from '../src/identity.ts';
import {homeworkQuestionContext,studentAICandidates,studentAIMessages,parseStudentAIResult,commitStudentAIAnswer,commitCourseAvatarPreviewUsage} from '../src/student-ai-qa.ts';
import {linkCourseAvatar} from '../src/course-avatar-link.ts';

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
test('replaying a settled student answer or teacher avatar preview does not debit a refreshed account again',()=>{
 const {s,student,teacher,input}=setup();
 const remote={remoteAccountCredits:true},receipt={...input,result:{...input.result,points:2}};
 const zero={...s,personal:{...s.personal,S001:{...s.personal.S001,points:0}}};
 const answer=commitStudentAIAnswer(zero,student,receipt,remote);
 assert.notEqual(answer,zero);
 assert.equal(answer.personal.S001.points,0);
 assert.equal(answer.personal.S001.ledger,zero.personal.S001.ledger);
 assert.equal(answer.tokenUsage[0].points,2);
 assert.equal(commitStudentAIAnswer(answer,student,receipt,remote),answer);
 assert.equal(commitStudentAIAnswer(s,student,input,remote),s);
 assert.equal(commitStudentAIAnswer(s,student,{...input,result:{...input.result,points:3}},remote),s);
 const linked=linkCourseAvatar({...s,personal:{...s.personal,T001:{...s.personal.T001,avatars:[{id:10,name:'课程分身'}]}}},teacher,1,10);
 const preview={...receipt,ownerId:teacher.id,avatarId:10};
 const recorded=commitCourseAvatarPreviewUsage(linked,teacher,preview,remote);
 assert.notEqual(recorded,linked);
 assert.equal(recorded.personal,linked.personal);
 assert.equal(recorded.teachingUsage[0].points,2);
 assert.equal(commitCourseAvatarPreviewUsage(recorded,teacher,preview,remote),recorded);
 assert.equal(commitCourseAvatarPreviewUsage(linked,teacher,{...preview,result:input.result},remote),linked);
 const local=commitCourseAvatarPreviewUsage(linked,teacher,{...preview,result:input.result});
 assert.equal(local.personal.T001.points,linked.personal.T001.points-2);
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

test('homework tutoring without course material requires the current student work and rechecks it on readback',()=>{
 const {s,student,input}=setup();
 const work={...s.works[0],id:8080,courseId:1,studentId:student.id,status:'待提交'};
 const state={...s,works:[work]};
 const turn={...input,mode:'作业辅导',homeworkWorkId:work.id,sources:[],candidates:[],
  result:{...input.result,text:JSON.stringify({answer:'先列出已知条件。',basis:'general',insufficient:false,citations:[]})}};
 assert.equal(commitStudentAIAnswer(state,student,{...turn,homeworkItemId:'not-present'}),state);
 const next=commitStudentAIAnswer(state,student,turn);
 assert.notEqual(next,state);
 assert.equal(visibleCourseChats(next,student,1).at(-1).homeworkWorkId,work.id);
 assert.equal(commitStudentAIAnswer(state,student,{...turn,homeworkWorkId:undefined,allowEmptySources:true}),state);
 for(const patch of [{studentId:'S002'},{courseId:2},{status:'已撤回'}]){
  const changed={...state,works:[{...work,...patch}]};
  assert.equal(commitStudentAIAnswer(changed,student,turn),changed);
  assert.equal(visibleCourseChats({...next,works:changed.works},student,1).some(m=>m.homeworkWorkId===work.id),false);
 }
});

test('a tutor gets one public question face and a readable answer, with no other item, key or grading notes',()=>{
 const {s,student,input}=setup();
 const work={...s.works[0],id:8100,courseId:1,studentId:student.id,status:'待提交',items:[
  {id:'first',type:'材料分析题',question:'第一题',max:50,materialText:'阅读原文',referenceAnswer:'PRIVATE_KEY',comment:'PRIVATE_COMMENT'},
  {id:'second',type:'连线题',question:'第二题',max:50,matchingLeft:['甲','乙'],matchingRight:['一','二'],explanation:'PRIVATE_EXPLANATION'}
 ]};
 assert.equal(homeworkQuestionContext(work,0).materialText,'阅读原文');
 assert.equal(homeworkQuestionContext(work,20),undefined);
 const context=homeworkQuestionContext(work,1,JSON.stringify(['二','一']));
 assert.match(context.studentAnswer,/甲 → 二.*乙 → 一/);
 const prompt=studentAIMessages('请提示','作业辅导',[],undefined,'示例',[],[],undefined,[],[],undefined,context)[1].content;
 assert.match(prompt,/第二题/);assert.doesNotMatch(prompt,/第一题|阅读原文|PRIVATE_/);
 const state={...s,works:[work]};
 const next=commitStudentAIAnswer(state,student,{...input,mode:'作业辅导',homeworkWorkId:work.id,homeworkItemId:'second',sources:[],candidates:[],
  result:{...input.result,text:JSON.stringify({answer:'先核对配对。',basis:'general',insufficient:false,citations:[]})}});
 assert.equal(visibleCourseChats(next,student,1).at(-1).homeworkItemId,'second');
 const changed={...next,works:[{...work,items:work.items.slice(0,1)}]};
 assert.equal(visibleCourseChats(changed,student,1).some(turn=>turn.homeworkWorkId===work.id),false);
});
