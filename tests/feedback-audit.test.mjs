import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {submitFeedback,feedbackFor,respondFeedback} from '../src/feedback-cases.ts';
import {saveAgentFeedback,ownAgentFeedback,allAgentFeedback,resolveAgentFeedback} from '../src/agent-feedback.ts';
import {directoryFor} from '../src/agent-directory.ts';
import {auditRecords,filterAudit} from '../src/audit-records.ts';
import {navigation,teacherWorkspace,getPage,getGroup} from '../src/navigation.ts';

test('teacher has teaching modules and a separate accessible personal workspace',()=>{
 assert.equal(navigation['教师端'].length,7);
 assert.ok(teacherWorkspace().some(g=>g.title==='我的资源'));
 assert.ok(getPage('教师端','知识库'));assert.equal(getGroup('教师端','知识库').title,'我的资源');
 assert.equal(navigation['学生端'].length,10);assert.ok(getPage('管理端','用户管理'));
});
test('feedback is private, deduplicated and handled only by full administrators',()=>{
 let s=seedStore();const a=activeUser(s,'S001'),b=activeUser(s,'S002'),t=activeUser(s,'T001'),admin=activeUser(s,'A001'),limited=activeUser(s,'A002');
 const input={id:'case-1',kind:'申诉',subject:'作品审核',content:'请复核审核结果'};
 s=submitFeedback(s,a,input);assert.equal(feedbackFor(s,a).length,1);assert.equal(feedbackFor(s,b).length,0);assert.equal(feedbackFor(s,t).length,0);assert.equal(feedbackFor(s,limited).length,0);
 assert.equal(submitFeedback(s,a,input),s);assert.equal(respondFeedback(s,limited,input.id,'已答复','无权限'),s);
 s=respondFeedback(s,admin,input.id,'已答复','已核查');assert.equal(feedbackFor(s,a)[0].reply,'已核查');assert.equal(respondFeedback(s,admin,input.id,'已答复','重复'),s);
 assert.equal(auditRecords(s,a).length,0);assert.ok(filterAudit(s,admin,'申诉','','').length);
});
test('agent ratings require directory access and admin resolution',()=>{
 let s=seedStore();const a=activeUser(s,'S001'),b=activeUser(s,'S002'),admin=activeUser(s,'A001'),limited=activeUser(s,'A002');
 const agent=directoryFor(s,a,[])[0];assert.ok(agent);
 assert.equal(saveAgentFeedback(s,a,[],'missing',5,''),s);assert.equal(saveAgentFeedback(s,a,[],agent.id,6,''),s);
 s=saveAgentFeedback(s,a,[],agent.id,4,'有帮助');const row=ownAgentFeedback(s,a)[0];assert.ok(row);assert.equal(ownAgentFeedback(s,b).length,0);assert.equal(allAgentFeedback(s,limited).length,0);
 assert.equal(resolveAgentFeedback(s,limited,row.id,'无权'),s);s=resolveAgentFeedback(s,admin,row.id,'已记录');assert.equal(ownAgentFeedback(s,a)[0].status,'已处理');
 s=saveAgentFeedback(s,a,[],agent.id,5,'更新');assert.equal(ownAgentFeedback(s,a).length,1);assert.equal(ownAgentFeedback(s,a)[0].status,'待处理');
});
