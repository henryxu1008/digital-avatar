import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {clearLegacyOfficialExperiments,saveExperimentTemplate,assignExperiment,studentExperimentAction,reviewExperiment,finalizeExperimentReview,experimentRewardIssue,experimentRewardReceipt,experimentScheduleIssue,experimentDeadlineIssue,updateExperimentDeadline,experimentReviewRewardIssue} from '../src/experiments.ts';


function reviewAndFinalize(s,teacher,admin,id,passed,feedback){const initial=reviewExperiment(s,teacher,id,passed,feedback);return passed?finalizeExperimentReview(initial,admin,id,true,'平台通过'):initial}

function fixture(){
 let s=clearLegacyOfficialExperiments(seedStore());
 const teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),admin=activeUser(s,'A001');
 s=saveExperimentTemplate(s,teacher,{courseId:1,title:'奖励实验',references:'教材',guide:'完成操作',acceptance:'提交结果',enabled:true,rewardPoints:12.5});
 const template=s.experimentTemplates.find(t=>t.title==='奖励实验');
 s=assignExperiment(s,teacher,1,template.id,'2099-01-31');
 const assignment=s.experimentAssignments[0],run=s.experimentRuns.find(r=>r.studentId===student.id);
 s=studentExperimentAction(s,student,run.id,'start');
 s=studentExperimentAction(s,student,run.id,'submit','实验结果');
 return {s,teacher,student,admin,template,assignment,run};
}

test('submissions accept text or attachments and preserve previous attempts',()=>{
 const {s,teacher,student,run}=fixture();
 const returned=reviewExperiment(s,teacher,run.id,false,'请补充附件');
 assert.equal(studentExperimentAction(returned,student,run.id,'submit',''),returned);
 const attachment={id:'test-file',name:'报告.pdf',size:1024,type:'application/pdf'};
 assert.equal(studentExperimentAction(returned,student,run.id,'submit','',[{...attachment,size:6*1024*1024}]),returned);
 const submitted=studentExperimentAction(returned,student,run.id,'submit','',[attachment]);
 const record=submitted.experimentRuns.find(r=>r.id===run.id);
 assert.equal(record.status,'待验收');assert.equal(record.result,'');
 assert.deepEqual(record.attachments,[attachment]);assert.deepEqual(record.submissions.at(-1).attachments,[attachment]);
 assert.equal(record.submissions[0].result,'实验结果');
});
test('reward is snapshotted and paid once from the publishing teacher on acceptance',()=>{
 const {s,teacher,student,template,assignment,run}=fixture();
 assert.equal(assignment.rewardPoints,12.5);
 const changed=saveExperimentTemplate(s,teacher,{...template,rewardPoints:99});
 assert.equal(changed.experimentAssignments[0].rewardPoints,12.5);
 const returned=reviewExperiment(changed,teacher,run.id,false,'请补充');
 assert.equal(returned.personal[student.id].points,s.personal[student.id].points);
 const resubmitted=studentExperimentAction(returned,student,run.id,'submit','补充结果');
 const initial=reviewExperiment(resubmitted,teacher,run.id,true,'通过');
 assert.equal(initial.experimentRuns.find(r=>r.id===run.id).status,'待平台终验');
 assert.equal(initial.personal[student.id].points,s.personal[student.id].points);
 const accepted=finalizeExperimentReview(initial,activeUser(s,'A001'),run.id,true,'平台通过');
 assert.equal(accepted.experimentRuns.find(r=>r.id===run.id).status,'已验收');
 assert.equal(accepted.personal[student.id].points,s.personal[student.id].points+12.5);
 assert.equal(accepted.personal[teacher.id].points,s.personal[teacher.id].points-12.5);
 assert.equal(accepted.personal[student.id].ledger.filter(l=>l.grantId==='exp-reward:'+run.id).length,1);
 assert.match(accepted.personal[student.id].ledger.find(l=>l.grantId==='exp-reward:'+run.id).reason,/实验验收奖励/);
 assert.equal(experimentRewardReceipt(accepted,run).amount,12.5);
 assert.equal(experimentRewardReceipt(returned,run),undefined);
 assert.equal(reviewExperiment(accepted,teacher,run.id,true,'重复确认'),accepted);
});
test('legacy course limits are ignored and insufficient balance blocks rewards',()=>{
 const {s,teacher,admin,assignment,run}=fixture();
 const limited={...s,courseGrantBudgets:[{courseId:1,monthlyLimit:0,updatedAt:new Date().toISOString()}]};
 assert.equal(experimentRewardIssue(limited,assignment),undefined);
 assert.equal(reviewAndFinalize(limited,teacher,admin,run.id,true,'通过').experimentRuns.find(r=>r.id===run.id).status,'已验收');
 const empty={...s,personal:{...s.personal,[teacher.id]:{...s.personal[teacher.id],points:0,ledger:[]}}};
 assert.match(experimentRewardIssue(empty,assignment),/积分不足/);
 const initial=reviewExperiment(empty,teacher,run.id,true,'通过');
 assert.equal(finalizeExperimentReview(initial,admin,run.id,true,'通过'),initial);
 assert.equal(assignExperiment(empty,teacher,1,assignment.templateId,'2099-02-01'),empty);
});
test('invalid reward values are rejected',()=>{
 const {s,teacher,template}=fixture();
 for(const rewardPoints of [-1,Infinity,NaN,1000001,0.00001])
  assert.equal(saveExperimentTemplate(s,teacher,{...template,rewardPoints}),s);
});

test('scheduling checks duplicate dates and students without legacy course limits',()=>{
 const {s,teacher,admin,assignment}=fixture();
 assert.match(experimentScheduleIssue(s,teacher,1,assignment.templateId,assignment.dueDate),/已安排/);
 const noStudents={...s,classes:s.classes.map(c=>c.id==='C01'?{...c,studentIds:[]}:c)};
 assert.match(experimentScheduleIssue(noStudents,teacher,1,assignment.templateId,'2099-02-01'),/暂无启用的学生/);
 const twoStudents={...s,users:[...s.users,{...activeUser(s,'S001'),id:'S999'}],classes:s.classes.map(c=>c.id==='C01'?{...c,studentIds:['S001','S999']}:c)};
 const limited={...twoStudents,courseGrantBudgets:[{courseId:1,monthlyLimit:0,updatedAt:new Date().toISOString()}]};
 assert.equal(experimentScheduleIssue(limited,teacher,1,assignment.templateId,'2099-02-01'),undefined);
 const enough=limited;
 assert.equal(experimentScheduleIssue(enough,teacher,1,assignment.templateId,'2099-02-01'),undefined);
});

test('deadline changes reject invalid, unchanged and duplicate dates and retain history',()=>{
 const {s,teacher,student,assignment,template}=fixture();
 // An unfinished student record is required to adjust the deadline.
 const pending={...s,experimentRuns:s.experimentRuns.map(r=>({...r,status:'进行中'}))};
 const second=assignExperiment(pending,teacher,1,template.id,'2099-02-01');
 for(const date of ['', '2099-02-30',assignment.dueDate,'2099-02-01']){
  assert.ok(experimentDeadlineIssue(second,teacher,assignment.id,date));
  assert.equal(updateExperimentDeadline(second,teacher,assignment.id,date),second);
 }
 assert.ok(experimentDeadlineIssue(second,student,assignment.id,'2099-03-01'));
 const changed=updateExperimentDeadline(second,teacher,assignment.id,'2099-03-01');
 assert.equal(changed.experimentAssignments.find(a=>a.id===assignment.id).deadlineHistory.length,1);
});

test('reward review explains inactive students and prevents duplicate receipts',()=>{
 const {s,teacher,student,assignment,run}=fixture();
 const disabled={...s,users:s.users.map(u=>u.id===student.id?{...u,status:'停用'}:u)};
 assert.match(experimentReviewRewardIssue(disabled,assignment,run),/学生已停用/);
 const initial=reviewExperiment(disabled,teacher,run.id,true,'通过');
 assert.equal(finalizeExperimentReview(initial,activeUser(s,'A001'),run.id,true,'通过'),initial);
 const accepted=reviewAndFinalize(s,teacher,activeUser(s,'A001'),run.id,true,'通过');
 assert.match(experimentReviewRewardIssue(accepted,assignment,run),/已有到账/);
});

test('platform return requires a fresh teacher review and never pays before final approval',()=>{
 const {s,teacher,student,admin,run}=fixture();
 const initial=reviewExperiment(s,teacher,run.id,true,'初验通过');
 assert.equal(finalizeExperimentReview(initial,teacher,run.id,true,'无权限'),initial);
 const returned=finalizeExperimentReview(initial,admin,run.id,false,'请补充测试证据');
 assert.equal(returned.experimentRuns.find(r=>r.id===run.id).status,'需补充');
 assert.equal(returned.personal[student.id].points,s.personal[student.id].points);
 const submitted=studentExperimentAction(returned,student,run.id,'submit','补充测试证据');
 assert.equal(finalizeExperimentReview(submitted,admin,run.id,true,'通过'),submitted);
 const reviewed=reviewExperiment(submitted,teacher,run.id,true,'重新初验通过');
 const accepted=finalizeExperimentReview(reviewed,admin,run.id,true,'终验通过');
 assert.equal(accepted.experimentRuns.find(r=>r.id===run.id).status,'已验收');
 assert.equal(accepted.personal[student.id].points,s.personal[student.id].points+12.5);
 assert.equal(finalizeExperimentReview(accepted,admin,run.id,true,'重复'),accepted);
});
