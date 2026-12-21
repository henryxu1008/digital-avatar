import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,saveClass,classesFor,courseIds,scopedState,saveCourseTeachers} from '../src/identity.ts';
import {classTeacherIds,classHasTeacher} from '../src/class-teachers.ts';
import {classRosterAccess,classDeletionIssue} from '../src/class-roster.ts';
import {directoryRows,directoryClasses} from '../src/user-directory.ts';
import {resolveModelRoute} from '../src/model-routing.ts';

test('multiple assigned teachers share class access without a primary teacher',()=>{
 const base=seedStore(),first=activeUser(base,'T001'),admin=activeUser(base,'A001');
 const second={...first,id:'T-SECOND',name:'教师乙',phone:'19900009998'};
 const store={...base,users:[...base.users,second]};
 const cls=store.classes.find(c=>c.id==='C01');
 const next=saveClass(store,admin,{...cls,teacherIds:[first.id,second.id,first.id]});
 assert.notEqual(next,store);
 const saved=next.classes.find(c=>c.id===cls.id);
 assert.deepEqual(classTeacherIds(saved),[first.id,second.id]);
 assert.equal(saved.teacherId,'');
 for(const teacher of [first,second]){
  assert.ok(classesFor(next,teacher).some(c=>c.id===cls.id));
  assert.equal(courseIds(next,teacher).includes(1),teacher.id===first.id);
  assert.equal(scopedState(next,teacher).courses.some(c=>c.id===1),teacher.id===first.id);
  assert.ok(classRosterAccess(next,teacher,cls.id));
  if(teacher.id===first.id)assert.notEqual(resolveModelRoute(next,teacher,'通用对话',1).error,'无课程权限');
  else assert.equal(resolveModelRoute(next,teacher,'通用对话',1).error,'无课程权限');
  const row=directoryRows(next).find(r=>r.id===teacher.id);
  assert.ok(directoryClasses(next,row).some(c=>c.id===cls.id));
 }
 const assigned=saveCourseTeachers(next,admin,1,[first.id,second.id]);
 assert.ok(courseIds(assigned,second).includes(1));
 assert.ok(classDeletionIssue(next,cls.id));
 const removed=saveClass(next,admin,{...saved,teacherIds:[second.id]});
 assert.equal(classRosterAccess(removed,first,cls.id),undefined);
 assert.ok(classRosterAccess(removed,second,cls.id));
 assert.equal(classesFor(removed,first).some(c=>c.id===cls.id),false);
 assert.equal(saveClass(next,admin,{...saved,teacherIds:['missing']}),next);
 assert.equal(classHasTeacher(cls,first.id),true);
});
