import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,addCourse} from '../src/identity.ts';
import {resetCourseTestData,hasCourseTestData,courseResetSummary} from '../src/course-test-reset.ts';

test('course reset requires full administrator and exact confirmation',()=>{
 const s=seedStore(),admin=s.users.find(u=>u.id==='A001'),teacher=s.users.find(u=>u.id==='T001');
 assert.equal(resetCourseTestData(s,teacher,'重置课程'),s);
 assert.equal(resetCourseTestData(s,admin,'确认'),s);
});

test('course reset preserves accounts, organizations, classes and financial records',()=>{
 const s=seedStore(),admin=s.users.find(u=>u.id==='A001'),teacher=s.users.find(u=>u.id==='T001');
 const p=s.personal.S001;
 p.learningNotes=[{id:'personal',title:'个人笔记',content:'保留'},{id:'course',courseId:1}];
 p.courseChats=[{courseId:1}];
 const next=resetCourseTestData(s,admin,'重置课程');
 assert.equal(next.courses.length,0);
 assert.equal(next.works.length,0);
 assert.equal(next.personal.S001.courseChats.length,0);
 assert.deepEqual(next.personal.S001.learningNotes.map(n=>n.id),['personal']);
 for(const key of ['users','orgs','classes'])assert.deepEqual(next[key],s[key]);
 assert.deepEqual(next.personal.S001.ledger,p.ledger);
 assert.equal(next.personal.S001.points,p.points);
 assert.equal(hasCourseTestData(next),false);
 assert.equal(courseResetSummary(next).courses,0);
 assert.equal(resetCourseTestData(next,admin,'重置课程'),next);
 const created=addCourse(next,teacher,'C01','新课程');
 assert.ok(created.courses[0].id>Math.max(...s.courses.map(c=>c.id)));
});
