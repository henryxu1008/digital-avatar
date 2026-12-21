import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {submitCourseQARequest,withdrawCourseQARequest,teacherCourseQARequests,ownCourseQARequest,handleCourseQARequests} from '../src/course-qa-requests.ts';

function setup(){
 let s=legacySeedStore();
 s.courses=s.courses.map(c=>[1,2].includes(c.id)?{...c,courseGroupId:'shared',teacherIds:undefined}:c);
 s.classes=s.classes.map(c=>c.id==='C02'?{...c,teacherIds:['T001','T002']}:c);
 const add=(id,courseId)=>{const c=s.courses.find(c=>c.id===courseId);s.personal[id].courseChats=[{courseId,time:123,q:'私密原问题',a:'私密回答',sources:[c.materials[0]],mode:'课堂答疑'}]};
 add('S001',1);add('S002',2);
 return {s,a:activeUser(s,'S001'),b:activeUser(s,'S002'),t:activeUser(s,'T001'),other:activeUser(s,'T002')};
}
test('only explicit student submissions are aggregated and private chats remain private',()=>{
 let {s,a,b,t,other}=setup();
 assert.deepEqual(teacherCourseQARequests(s,t,1,true),[]);
 assert.equal(submitCourseQARequest(s,t,1,123,'问题'),s);
 assert.equal(submitCourseQARequest(s,a,2,123,'问题'),s);
 s=submitCourseQARequest(s,a,1,123,'公共产品是什么？');
 s=submitCourseQARequest(s,b,2,123,'公共产品是什么');
 assert.equal(submitCourseQARequest(s,a,1,123,'重复'),s);
 assert.equal(teacherCourseQARequests(s,t,1).length,1);
 const groups=teacherCourseQARequests(s,t,1,true);
 assert.equal(groups[0].count,2);assert.equal(groups[0].classCount,2);
 assert.ok(!JSON.stringify(groups).includes('私密'));
 assert.equal(teacherCourseQARequests(s,other,2,true)[0].count,1);
 assert.equal(ownCourseQARequest(s,b,1,123),undefined);
 const id=ownCourseQARequest(s,a,1,123).id;
 assert.equal(withdrawCourseQARequest(s,b,id),s);
 assert.equal(handleCourseQARequests(s,other,2,groups[0].ids),s);
 s=handleCourseQARequests(s,t,1,groups[0].ids);
 assert.deepEqual(teacherCourseQARequests(s,t,1,true),[]);
 assert.ok(ownCourseQARequest(s,a,1,123).handledAt);
});
test('students can withdraw their own pending questions',()=>{
 let {s,a,t}=setup();s=submitCourseQARequest(s,a,1,123,'问题');
 const id=ownCourseQARequest(s,a,1,123).id;s=withdrawCourseQARequest(s,a,id);
 assert.deepEqual(teacherCourseQARequests(s,t,1),[]);
});
