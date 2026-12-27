import assert from 'node:assert/strict';
import test from 'node:test';
import {activeUser,seedStore} from '../src/identity.ts';
import {assignExperiment,finalizeExperimentReview,reviewExperiment,saveExperimentTemplate,studentExperimentAction} from '../src/experiments.ts';
import {experimentAdviceFor,experimentReviewRef,maskStudentDetails} from '../src/experiment-review.ts';
import {commitTeachingTurn,isTeachingTurnCommitted} from '../src/teaching-intelligence.ts';

function fixture(){
 let store=seedStore();
 const teacher=activeUser(store,'T001'),student=activeUser(store,'S001'),admin=activeUser(store,'A001');
 const model=store.models[0];
 Object.assign(model,{enabled:true,name:'test-model',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},pointRates:{inputRate:'1',outputRate:'2'}});
 // Both courses have the same teacher and model. A mismatched course must
 // fail even when ordinary course authorization and model routing succeed.
 store.modelRouting={scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{1:model.id,3:model.id}};
 const acceptance='列明分块数量并提供来源页码。',submission='共分为 8 块，来自第二章。';
 store=saveExperimentTemplate(store,teacher,{courseId:1,title:'文档分块',references:'教材',guide:'记录分块结果',acceptance,enabled:true,rewardPoints:5});
 const template=store.experimentTemplates.find(t=>t.title==='文档分块');
 store=assignExperiment(store,teacher,1,template.id,'2099-12-31',[student.id]);
 const id=store.experimentRuns[0].id;
 store=studentExperimentAction(store,student,id,'start');
 store=studentExperimentAction(store,student,id,'submit','姓名已省略。'+submission,[{id:'file-1',name:'报告.pdf',size:256,type:'application/pdf'}]);
 const run=store.experimentRuns.find(r=>r.id===id);
 assert.equal(run.status,'待验收');
 const advice={checks:[
  {criterion:'分块数量',status:'supported',evidence:'共分为 8 块',note:'正文给出了分块数量。'},
  {criterion:'来源页码',status:'verify',evidence:'',note:'请核对附件中的页码。'}
 ],feedback:'请在正文中注明页码。'};
 const input={id:'review-request-1',courseId:1,mode:'实验验收',experiment:experimentReviewRef(run),
  question:JSON.stringify({acceptance,submission,attachmentCount:1}),hits:[],modelId:model.id,modelFingerprint:JSON.stringify(model),
  result:{text:JSON.stringify(advice),inputTokens:100,outputTokens:50,model:model.name}};
 return {store,teacher,student,admin,run,input,advice};
}

test('实验建议仅保存给教师，重载后可回读，重复回执不再扣费或修改实验',()=>{
 const {store,teacher,student,admin,run,input,advice}=fixture();
 assert.deepEqual(input.experiment,{runId:run.id,assignmentId:run.assignmentId,studentId:student.id,submittedAt:run.submittedAt,submissionCount:1});
 assert.equal(isTeachingTurnCommitted(store,teacher,input),false);
 const saved=commitTeachingTurn(store,teacher,input);
 assert.equal(saved.personal[teacher.id].points,store.personal[teacher.id].points-0.2);
 assert.equal(saved.teachingUsage.length,1);
 assert.equal(saved.teachingUsage[0].id,input.id);
 assert.equal(saved.teachingUsage[0].points,0.2);
 assert.deepEqual(saved.personal[teacher.id].courseChats||[],store.personal[teacher.id].courseChats||[]);
 assert.deepEqual(saved.personal[student.id],store.personal[student.id]);
 assert.deepEqual(saved.experimentRuns,store.experimentRuns);
 const reloaded=JSON.parse(JSON.stringify(saved));
 const item=experimentAdviceFor(reloaded,teacher,run.id);
 assert.deepEqual(item?.advice,advice);
 assert.equal(item.question,input.question);
 assert.equal(item.requestId,input.id);
 assert.deepEqual(item.experiment,input.experiment);
 assert.equal(isTeachingTurnCommitted(reloaded,teacher,input),true);
 assert.equal(commitTeachingTurn(reloaded,teacher,input),reloaded);
 for(const user of [admin,student])assert.equal(experimentAdviceFor(reloaded,user,run.id),undefined);
 for(const patch of [{id:'另一次请求'},{question:'不同正文'},{modelId:99},{courseId:3},{experiment:{...input.experiment,submissionCount:2}}]){
  assert.equal(isTeachingTurnCommitted(reloaded,teacher,{...input,...patch}),false);
 }
 const withoutUsage={...reloaded,teachingUsage:[]};
 assert.equal(isTeachingTurnCommitted(withoutUsage,teacher,input),false);
 assert.equal(experimentAdviceFor(withoutUsage,teacher,run.id),undefined);
});

test('服务端已结算的实验建议恢复时不再扣教师钱包，金额不符不能确认',()=>{
 const {store,teacher,run,input,advice}=fixture();
 const options={remoteAccountCredits:true};
 const paid={...input,result:{...input.result,points:0.2}};
 for(const points of [undefined,0,0.1,0.3]){
  const wrong={...input,result:{...input.result,points}};
  assert.ok(commitTeachingTurn(store,teacher,wrong,options)===store);
 }
 const saved=commitTeachingTurn(store,teacher,paid,options);
 assert.equal(saved.personal[teacher.id].points,store.personal[teacher.id].points);
 assert.deepEqual(saved.personal[teacher.id].ledger,store.personal[teacher.id].ledger);
 assert.equal(saved.teachingUsage.length,1);
 assert.deepEqual(experimentAdviceFor(saved,teacher,run.id)?.advice,advice);
 assert.equal(isTeachingTurnCommitted(saved,teacher,paid),true);
 assert.equal(commitTeachingTurn(saved,teacher,paid,options),saved);
});

test('实验建议写入和读取均复核教师角色、课程授权和学生在班状态',()=>{
 const {store,teacher,student,admin,run,input}=fixture();
 for(const actor of [student,admin])assert.ok(commitTeachingTurn(store,actor,input)===store);
 const saved=commitTeachingTurn(store,teacher,input);
 const classId=store.courses.find(c=>c.id===input.courseId).classId;
 for(const revoke of [
  s=>({...s,courses:s.courses.map(c=>c.id===input.courseId?{...c,teacherIds:[]}:c)}),
  s=>({...s,classes:s.classes.map(c=>c.id===classId?{...c,studentIds:[]}:c)}),
  s=>({...s,users:s.users.map(u=>u.id===teacher.id?{...u,status:'停用'}:u)})
 ]){
  const changed=revoke(store);
  assert.ok(commitTeachingTurn(changed,teacher,input)===changed);
  assert.equal(experimentAdviceFor(revoke(saved),teacher,run.id),undefined);
 }
});

test('验收请求绑定课程、学生、本次提交、安排标准及附件数量，禁止混入课程资料',()=>{
 const {store,teacher,input}=fixture();
 const question=JSON.parse(input.question);
 const course=store.courses.find(c=>c.id===input.courseId),material=Object.keys(course.materialAssets)[0];
 const hit={material,assetId:course.materialAssets[material].id,label:'第一章',excerpt:'课程资料'};
 for(const patch of [
  {courseId:3},{experiment:undefined},{hits:[hit]},{studyInsightKind:'manual'},{qaRequest:{question:'其他问题',requestIds:['other']}},
  ...[{runId:'other'},{assignmentId:'other'},{studentId:'S999'},{submittedAt:'2020-01-01T00:00:00.000Z'},{submissionCount:2}]
   .map(change=>({experiment:{...input.experiment,...change}})),
  ...[{acceptance:'其他标准'},{attachmentCount:0},{submission:' '},{studentId:'S001'}]
   .map(change=>({question:JSON.stringify({...question,...change})}))
 ]){
  assert.ok(commitTeachingTurn(store,teacher,{...input,...patch})===store,JSON.stringify(patch));
 }
});

test('建议只能逐字引用教师确认的正文，不能用标准或已删除的原文作为依据',()=>{
 const {store,teacher,input,advice}=fixture();
 const check=advice.checks[0];
 for(const invalid of [
  ...['','列明分块数量','姓名已省略','共分为 9 块'].map(evidence=>({...advice,checks:[{...check,evidence}]})),
  {...advice,checks:[{...check,status:'passed'}]},
  {...advice,passed:true},{...advice,feedback:'字'.repeat(2001)}
 ]){
  const request={...input,result:{...input.result,text:JSON.stringify(invalid)}};
  assert.ok(commitTeachingTurn(store,teacher,request)===store);
 }
});

test('预览掩去学生重复出现的姓名、账号、学号和手机号，保留实验数字',()=>{
 const student={id:'S001',name:'学生甲',studentNumber:'20260001',phone:'13000000000'};
 const preview=maskStudentDetails('学生甲 S001 20260001 13000000000，学生甲共分为 8 块。',student);
 for(const value of Object.values(student))assert.equal(preview.includes(value),false);
 assert.match(preview,/共分为 8 块/);
});

test('仅提交附件时拒绝凭空生成的正文和建议，保留人工初验',()=>{
 const {store,teacher,student,run,input}=fixture();
 const evidence=[{id:'previous',title:'上次关联的成果',kind:'笔记',content:'旧提交的分块记录',createdAt:run.submittedAt}];
 run.evidence=evidence;
 run.submissions.at(-1).evidence=evidence;
 const returned=reviewExperiment(store,teacher,run.id,false,'请附报告。');
 const retry=studentExperimentAction(returned,student,run.id,'submit','',run.attachments);
 const current=retry.experimentRuns.find(r=>r.id===run.id);
 assert.deepEqual(current.evidence,[]);
 assert.deepEqual(current.submissions[0].evidence,evidence);
 const request={...input,experiment:experimentReviewRef(current)};
 assert.equal(current.status,'待验收');
 assert.ok(commitTeachingTurn(retry,teacher,request)===retry);
 const reviewed=reviewExperiment(retry,teacher,run.id,true,'已人工核对附件。');
 assert.equal(reviewed.experimentRuns.find(r=>r.id===run.id).status,'待平台终验');
});

test('退回重交后旧建议和迟到的请求不适用，即使提交时间、正文与附件相同',()=>{
 const {store,teacher,student,run,input}=fixture();
 const saved=commitTeachingTurn(store,teacher,input);
 const returned=reviewExperiment(saved,teacher,run.id,false,'请标注来源。');
 assert.equal(experimentAdviceFor(returned,teacher,run.id),undefined);
 assert.equal(returned.personal[teacher.id].experimentAdvice?.length||0,0);
 const retry=studentExperimentAction(returned,student,run.id,'submit',run.result,run.attachments);
 const current=retry.experimentRuns.find(r=>r.id===run.id);
 assert.equal(current.status,'待验收');
 assert.equal(current.submissions.length,2);
 // Two attempts can share a millisecond. Exercise that case deterministically.
 current.submittedAt=run.submittedAt;
 current.submissions.at(-1).submittedAt=run.submittedAt;
 assert.equal(experimentAdviceFor(retry,teacher,run.id),undefined);
 const delayed={...input,id:'late-reply'};
 assert.ok(commitTeachingTurn(retry,teacher,delayed)===retry);
 const fresh={...input,id:'second-submission',experiment:experimentReviewRef(current)};
 const next=commitTeachingTurn(retry,teacher,fresh);
 assert.equal(experimentAdviceFor(next,teacher,run.id)?.requestId,fresh.id);
 assert.equal(next.teachingUsage.length,2);
 assert.equal(next.experimentRuns.find(r=>r.id===run.id).feedback,'请标注来源。');
});

test('教师自行决定初验意见，只有人工平台终验通过才发放实验奖励',()=>{
 const {store,teacher,student,admin,run,input}=fixture();
 const saved=commitTeachingTurn(store,teacher,input);
 const points=store.personal[student.id].points;
 assert.equal(finalizeExperimentReview(saved,admin,run.id,true,'直接终验'),saved);
 const initial=reviewExperiment(saved,teacher,run.id,true,'已人工核对报告中的页码。');
 const reviewed=initial.experimentRuns.find(r=>r.id===run.id);
 assert.equal(reviewed.status,'待平台终验');
 assert.equal(reviewed.feedback,'已人工核对报告中的页码。');
 assert.equal(reviewed.reviews.length,1);
 assert.equal(reviewed.reviews[0].stage,'teacher');
 assert.equal(experimentAdviceFor(initial,teacher,run.id),undefined);
 assert.equal(initial.personal[student.id].points,points);
 assert.equal(initial.personal[teacher.id].points,saved.personal[teacher.id].points);
 const accepted=finalizeExperimentReview(initial,admin,run.id,true,'平台终验通过');
 assert.equal(accepted.experimentRuns.find(r=>r.id===run.id).status,'已验收');
 assert.equal(accepted.personal[student.id].points,points+5);
 assert.equal(accepted.personal[teacher.id].points,saved.personal[teacher.id].points-5);
 assert.equal(finalizeExperimentReview(accepted,admin,run.id,true,'重复终验'),accepted);
});
