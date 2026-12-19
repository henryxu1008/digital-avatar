import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,addCourse} from '../src/identity.ts';
import {courseDeletionIssue,deleteCourse} from '../src/course-deletion.ts';

test('only the assigned teacher can delete an unused course, retaining its snapshot and id',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 const next=addCourse(s,teacher,'C01','待删除课程'),course=next.courses.find(c=>c.name==='待删除课程');
 assert.ok(course);assert.equal(deleteCourse(next,admin,course.id),next);assert.equal(deleteCourse(next,student,course.id),next);
 assert.equal(courseDeletionIssue(next,teacher,course.id),undefined);
 const removed=deleteCourse(next,teacher,course.id);
 assert.ok(!removed.courses.some(c=>c.id===course.id));assert.deepEqual(removed.archivedCourses.at(-1),course);
 assert.match(removed.audits[0].action,/删除课程/);
 const created=addCourse(removed,teacher,'C01','新课程');assert.ok(created.courses.at(-1).id>course.id);
});

test('teaching records and product references prevent deleting a course',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001');
 const next=addCourse(s,teacher,'C01','有关联的课程'),id=next.courses.at(-1).id;
 for(const linked of [
  {...next,works:[...next.works,{...next.works[0],courseId:id}]},
  {...next,courseQA:[{id:'qa',courseId:id}]},
  {...next,personal:{...next.personal,[teacher.id]:{...next.personal[teacher.id],trainingProducts:[{policy:{freeCourseIds:[id]}}]}}}
 ]){
  assert.ok(courseDeletionIssue(linked,teacher,id));assert.equal(deleteCourse(linked,teacher,id),linked);
 }
});
