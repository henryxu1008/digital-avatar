import assert from 'node:assert/strict';
import test from 'node:test';
import {readTeachingView,teachingPath} from '../src/remote-teaching/routes.ts';

const courses=[{id:7,phase:'进行中'},{id:82,phase:'进行中'}];
const student={role:'学生端',courses},teacher={role:'教师端',courses},admin={role:'管理端',courses};
const studentTabs=['list','questions','quiz','history','resources','study','interventions','experiments'];
const teacherTabs=['list','questions','study','alerts','interventions','experiments','batch'];
test('teaching URL round trips are bounded by the verified roster and role',()=>{
 for(const [me,tabs] of [[student,studentTabs],[teacher,teacherTabs],[admin,['experiments']]]){
  for(const page of new Set([...studentTabs,...teacherTabs])){
   const path=teachingPath({courseId:82,page});
   const actual=readTeachingView(me,path+'/');
   assert.deepEqual(actual,{courseId:82,page:tabs.includes(page)?page:tabs[0]});
  }
 }
 assert.equal(teachingPath({courseId:82,page:174}),'/teaching/courses/82/assignments');
 assert.deepEqual(readTeachingView({role:'教师端',courses:[{id:7,phase:'已结束'}]},'/teaching/courses/7/new-assignment'),
  {courseId:7,page:'list'});
});

test('an invalid bookmark cannot transfer its selected tab to another course',()=>{
 const home={courseId:7,page:'list'};
 for(const path of [null,'/','/teaching','/teaching/courses/404/quiz','/teaching/courses/082/quiz',
  '/teaching/courses/82/quiz/other','/teaching/courses/82/../alerts','/teaching/courses/1e1/quiz']){
  assert.deepEqual(readTeachingView(student,path),home);
 }
 assert.deepEqual(readTeachingView(teacher,'/teaching/courses/82'),{courseId:82,page:'list'});
 assert.equal(teachingPath(readTeachingView({...student,courses:[]},'/teaching/courses/82/quiz')),'/teaching');
});
