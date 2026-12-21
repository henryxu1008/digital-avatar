import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,teacherCourseQA,saveCourseQA,removeCourseQA,resolvePublishedCourseQA,canManageSharedCourseQA,courseQAReferenced} from '../src/identity.ts';
import {courseRetrievalKey} from '../src/course-assistant-retrieval.ts';

function setup(){
 const s=legacySeedStore();
 s.courses=s.courses.map(c=>[1,2].includes(c.id)?{...c,courseGroupId:'shared',teacherIds:undefined}:c);
 s.classes=s.classes.map(c=>c.id==='C02'?{...c,teacherIds:['T001','T002']}:c);
 return {s,t1:activeUser(s,'T001'),t2:activeUser(s,'T002'),a:activeUser(s,'S001'),b:activeUser(s,'S002')};
}
const input={question:'什么是公共产品？',answer:'具有非排他性和非竞争性的产品。',tags:['概念'],enabled:true};

test('shared course QA reaches linked classes and class overrides take priority',()=>{
 let {s,t1,a,b}=setup();
 assert.equal(canManageSharedCourseQA(s,t1,1),true);
 s=saveCourseQA(s,t1,1,{...input,scope:'course'});
 const shared=teacherCourseQA(s,t1,2)[0];
 assert.ok(shared);
 assert.equal(resolvePublishedCourseQA(s,a,1,input.question)?.qaRef.id,shared.id);
 assert.equal(resolvePublishedCourseQA(s,b,2,input.question)?.qaRef.id,shared.id);
 const before=courseRetrievalKey(s,2,input.question);
 s=saveCourseQA(s,t1,2,{...input,scope:'class',answer:'二班专用答案'});
 assert.equal(resolvePublishedCourseQA(s,b,2,input.question)?.answer,'二班专用答案');
 assert.equal(resolvePublishedCourseQA(s,a,1,input.question)?.answer,input.answer);
 s=saveCourseQA(s,t1,1,{...shared,answer:'共享更新'});
 assert.notEqual(courseRetrievalKey(s,2,input.question),before);
 assert.equal(resolvePublishedCourseQA(s,a,1,input.question)?.answer,'共享更新');
 assert.equal(teacherCourseQA(s,t1,2).find(q=>q.id===shared.id).history[0].answer,input.answer);
});

test('shared writes require all class permissions and cross-class references protect deletion',()=>{
 let {s,t1,t2}=setup();
 s=saveCourseQA(s,t1,1,{...input,scope:'course'});
 const shared=teacherCourseQA(s,t1,1)[0];
 assert.equal(canManageSharedCourseQA(s,t2,2),false);
 assert.equal(saveCourseQA(s,t2,2,{...shared,answer:'越权'}),s);
 assert.equal(removeCourseQA(s,t2,2,shared.id),s);
 s={...s,personal:{...s.personal,S002:{...s.personal.S002,courseChats:[{courseId:2,qaRef:{id:shared.id,version:1,question:input.question}}]}}};
 assert.equal(courseQAReferenced(s,t1,1,shared.id),true);
 assert.equal(removeCourseQA(s,t1,1,shared.id),s);
});

test('legacy class QA remains local and unlinked classes lose shared access',()=>{
 let {s,t1,a,b}=setup();
 s=saveCourseQA(s,t1,1,input);
 assert.equal(resolvePublishedCourseQA(s,b,2,input.question),undefined);
 s=saveCourseQA(s,t1,1,{...input,scope:'course',answer:'共享答案'});
 assert.equal(resolvePublishedCourseQA(s,a,1,input.question)?.answer,input.answer);
 assert.equal(resolvePublishedCourseQA(s,b,2,input.question)?.answer,'共享答案');
 s={...s,courses:s.courses.map(c=>c.id===2?{...c,courseGroupId:undefined}:c)};
 assert.equal(resolvePublishedCourseQA(s,b,2,input.question),undefined);
});
