import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,recordCourseChat} from '../src/identity.ts';
import {saveSafetyRule,removeSafetyRule,contentBlocked,safetyRulesFor} from '../src/content-safety.ts';
test('safety rules enforce scoped input and output without charging rejected requests',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),student=activeUser(s,'S001'),limited=activeUser(s,'A002');
 const rule={term:'测试拦截词',scope:'对话输入',enabled:true};
 assert.equal(saveSafetyRule(s,student,rule),s);assert.equal(saveSafetyRule(s,limited,rule),s);
 s=saveSafetyRule(s,admin,rule);assert.equal(safetyRulesFor(s,student).length,0);
 assert.equal(contentBlocked(s,'测试拦截词','社区评论'),false);
 const course=s.courses.find(c=>c.id===1),input={courseId:1,q:'测试拦截词',mode:'课堂答疑',sources:[course.materials[0]]};
 assert.equal(recordCourseChat(s,student,input),s);
 const id=s.safetyRules[0].id;s=saveSafetyRule(s,admin,{...rule,id,enabled:false});
 assert.notEqual(recordCourseChat(s,student,input),s);
 s=saveSafetyRule(s,admin,{term:'场景学习指引',scope:'对话输出',enabled:true});
 assert.equal(recordCourseChat(s,student,{...input,q:'正常问题'}),s);
 assert.equal(removeSafetyRule(s,student,id),s);
 s=removeSafetyRule(s,admin,id);assert.equal(s.safetyRules.length,1);
});
