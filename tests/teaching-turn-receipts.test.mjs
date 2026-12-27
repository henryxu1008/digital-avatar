import assert from 'node:assert/strict';
import test from 'node:test';
import {activeUser,recordCourseChat,seedStore,visibleCourseChats} from '../src/identity.ts';
import {teacherAIStudyInsightPrompt} from '../src/teacher-ai-study-insight.ts';
import * as teaching from '../src/teaching-intelligence.ts';

function fixture(){
 const store=seedStore(),teacher=activeUser(store,'T001'),course=store.courses.find(c=>c.id===1),model=store.models[0];
 Object.assign(model,{enabled:true,name:'test-model',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{[course.id]:model.id}};
 const input={id:'manual-request-1',courseId:course.id,mode:'学情分析',studyInsightKind:'manual',
  question:'最近 7 天活跃 6 人，有哪些课堂练习建议？',hits:[],modelId:model.id,modelFingerprint:JSON.stringify(model),
  result:{text:'{"answer":"先分组练习","sources":[]}',inputTokens:100,outputTokens:50,model:'test-model'}};
 const read=s=>visibleCourseChats(s,teacher,course.id,{includeStudyInsight:true});
 const summary=teacherAIStudyInsightPrompt(store,teacher,course).prompt;
 return {store,teacher,course,input,read,summary};
}

test('批阅允许完整 12000 字，其他教学场景及学生作业辅导仍限 2000 字',()=>{
 const {store,teacher,course,input}=fixture();
 const material=Object.keys(course.materialAssets)[0];
 const hit={material,assetId:course.materialAssets[material].id,label:'第一章',excerpt:'资料原文'};
 for(const mode of ['批阅','备课','出题','答疑','学情分析']){
  const question='题'.repeat((mode==='批阅'?12000:2000)-2)+'尾标';
  const turn={...input,mode,question,hits:mode==='学情分析'?[]:[hit],studyInsightKind:mode==='学情分析'?'manual':undefined};
  const next=teaching.commitTeachingTurn(store,teacher,turn);
  assert.ok(next!==store,mode);
  assert.equal(visibleCourseChats(next,teacher,course.id,{includeStudyInsight:true}).at(-1).q,question);
  assert.equal(teaching.isTeachingTurnCommitted(next,teacher,turn),true);
  assert.ok(teaching.commitTeachingTurn(store,teacher,{...turn,question:question+'超'})===store);
 }
 const local={courseId:course.id,mode:'作业辅导',q:'题'.repeat(12000),sources:[material],documentHit:hit};
 assert.ok(recordCourseChat(store,teacher,local)!==store);
 assert.ok(recordCourseChat(store,teacher,{...local,q:local.q+'超'})===store);
 assert.ok(recordCourseChat(store,activeUser(store,'S001'),local)===store);
});

test('手工学情提问在结算和重新加载后可见，其他课程对话和学生看不到',()=>{
 const {store,teacher,input,read}=fixture();
 const next=JSON.parse(JSON.stringify(teaching.commitTeachingTurn(store,teacher,input)));
 assert.equal(next.personal[teacher.id].points,store.personal[teacher.id].points-0.2);
 const chat=read(next).find(m=>m.q===input.question);
 assert.equal(chat?.a,'先分组练习');
 assert.equal(chat.teachingRequestId,input.id);
 assert.equal(chat.studyInsightKind,'manual');
 assert.equal(visibleCourseChats(next,teacher,input.courseId).includes(chat),false);
 assert.equal(visibleCourseChats(next,activeUser(next,'S001'),input.courseId,{includeStudyInsight:true}).includes(chat),false);
 assert.equal(read({...next,courses:next.courses.map(c=>c.id===input.courseId?{...c,teacherIds:[]}:c)}).includes(chat),false);
});

test('学情回显必须匹配用量编号、类型和结算字段，不能把未绑定记录当作手工提问',()=>{
 const {store,teacher,input,read,summary,course}=fixture();
 const next=teaching.commitTeachingTurn(store,teacher,input);
 const chat=next.personal[teacher.id].courseChats.at(-1),usage=next.teachingUsage[0];
 const display=(message,receipt)=>read({...next,teachingUsage:[receipt],
  personal:{...next.personal,[teacher.id]:{...next.personal[teacher.id],courseChats:[message]}}}).length;
 assert.equal(display(chat,usage),1);
 for(const patch of [{id:'other'},{userId:'other'},{courseId:99},{mode:'答疑'},{studyInsightKind:'summary'},{points:0},{inputTokens:0}]){
  assert.equal(display(chat,{...usage,...patch}),0);
 }
 for(const patch of [{teachingRequestId:undefined},{studyInsightKind:undefined},{q:summary},{sources:[course.materials[0]]},{a:'不同回答'}]){
  assert.equal(display({...chat,...patch},usage),0);
 }
 const oldChat={...chat,teachingRequestId:undefined,studyInsightKind:undefined};
 const oldUsage={...usage,mode:undefined,studyInsightKind:undefined};
 assert.equal(display(oldChat,oldUsage),0);
 assert.equal(display({...oldChat,q:summary},oldUsage),1);
 assert.equal(display({...oldChat,q:summary},usage),0);
 assert.equal(display({...oldChat,q:summary},{...oldUsage,points:0}),0);
});

test('手工和自动学情记录不能混用，包含资料或旧版摘要的请求在扣分前拦截',()=>{
 const {store,teacher,input,course,summary}=fixture();
 const material=Object.keys(course.materialAssets)[0];
 const hit={material,assetId:course.materialAssets[material].id,label:'第一章',excerpt:'教学资料'};
 for(const patch of [{studyInsightKind:'summary'},{question:summary},{hits:[hit]},
  {question:'请基于以下匿名汇总数据，分析本课程学情并给教师可执行的教学建议。\n\n匿名课程学情数据：{}'},
  {mode:'备课',hits:[hit]},{qaRequest:{question:'测试',requestIds:['x']}}]){
  assert.equal(teaching.commitTeachingTurn(store,teacher,{...input,...patch}),store);
 }
});

test('平台回执需匹配实际费率与最低结算额，未提供平台计费的本地结果沿用本地费率',()=>{
 const {store,teacher,input,read}=fixture();
 const model=store.models.find(m=>m.id===input.modelId);
 model.pointRates={inputRate:'0.0001',outputRate:'0.0001'};
 input.modelFingerprint=JSON.stringify(model);
 const settle=points=>teaching.commitTeachingTurn(store,teacher,{...input,result:{...input.result,points}});
 for(const points of [0,0.1,-1,NaN])assert.equal(settle(points),store);
 const charged=settle(0.0001);
 assert.equal(charged.personal[teacher.id].points,store.personal[teacher.id].points-0.0001);
 assert.equal(charged.teachingUsage[0].points,0.0001);
 assert.equal(read(charged).at(-1).modelUsage.points,0.0001);
 const local=settle(undefined);
 assert.equal(local.teachingUsage[0].points,0);
});

test('服务端已扣费且余额先于回答同步，恢复回执只写一次对话与用量，零余额也能恢复',()=>{
 const {store,teacher,input,read}=fixture();
 const paid={...input,result:{...input.result,points:0.2}};
 const remote={remoteAccountCredits:true};
 for(const balance of [999.8,0]){
  const ledger=[{id:2,amount:-0.2,reason:'账户余额同步（本地记录校准）'},{id:1,amount:balance+0.2,reason:'赠送'}];
  const account={...store.personal[teacher.id],points:balance,ledger};
  const synced={...store,personal:{...store.personal,[teacher.id]:account}};
  const next=teaching.commitTeachingTurn(synced,teacher,paid,remote);
  assert.equal(next.personal[teacher.id].points,balance);
  assert.equal(next.personal[teacher.id].ledger,ledger);
  assert.equal(read(next).at(-1)?.a,'先分组练习');
  assert.equal(next.teachingUsage.length,1);
  assert.equal(next.teachingUsage[0].points,0.2);
  assert.equal(teaching.isTeachingTurnCommitted(next,teacher,paid),true);
  assert.equal(teaching.commitTeachingTurn(next,teacher,paid,remote),next);
  if(!balance)assert.equal(teaching.commitTeachingTurn(synced,teacher,paid),synced);
 }
});

test('服务端钱包模式下缺失或不匹配的金额不作为已结算回执',()=>{
 const {store,teacher,input}=fixture();
 for(const points of [undefined,null,NaN,-0.2,0,0.3,'0.2']){
  const next=teaching.commitTeachingTurn(store,teacher,{...input,result:{...input.result,points}},{remoteAccountCredits:true});
  assert.equal(next===store,true);
 }
});

test('请求编号精确匹配已提交的教学对话，重复提交不扣分，普通教学请求也可确认',()=>{
 const {store,teacher,input,course,summary}=fixture();
 const material=Object.keys(course.materialAssets)[0];
 const hit={material,assetId:course.materialAssets[material].id,label:'第一章',excerpt:'教学资料'};
 const requests=[input,{...input,id:'summary-request-2',studyInsightKind:'summary',question:summary},
  {...input,id:'prep-request-3',mode:'备课',studyInsightKind:undefined,hits:[hit],question:'请梳理教学重点。'}];
 let next=store;
 for(const request of requests){
  assert.equal(teaching.isTeachingTurnCommitted(next,teacher,request),false);
  next=teaching.commitTeachingTurn(next,teacher,request);
  assert.equal(teaching.commitTeachingTurn(next,teacher,request),next);
 }
 for(const request of requests){
  assert.equal(teaching.isTeachingTurnCommitted(next,teacher,request),true);
  for(const patch of [{id:'other'},{question:'不同问题'},{courseId:99},{modelId:99},{mode:'答疑'},{studyInsightKind:'wrong'}]){
   assert.equal(teaching.isTeachingTurnCommitted(next,teacher,{...request,...patch}),false);
  }
  assert.equal(teaching.isTeachingTurnCommitted({...next,teachingUsage:[]},teacher,request),false);
 }
 assert.equal(next.teachingUsage.length,requests.length);
 assert.equal(next.personal[teacher.id].points,store.personal[teacher.id].points-0.6);
});
