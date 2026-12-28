import test from 'node:test';
import assert from 'node:assert/strict';
import {countMember,emptyStatistics} from '../src/directory-statistics-store.ts';
import {buildPracticeGroups,countPractice,practiceGroupKey} from '../src/practice-statistics-data.ts';

test('administrator links count disabled accounts and move atomically on reassignment',()=>{
 const s=emptyStatistics(4);
 const full={role:'管理端',access:'完整管理',status:'启用'};
 const users=[full,{...full,access:'受限管理'},{...full,status:'停用',adminRoleId:'R1'},
  {role:'教师端',status:'启用',adminRoleId:'R1'},{role:'学生端',status:'停用'}];
 for(const u of users)countMember(s,u,1);
 assert.deepEqual(Object.fromEntries(s.roles),{'builtin-full':1,'builtin-limited':1,R1:1});
 countMember(s,users[2],-1);
 countMember(s,{...users[2],adminRoleId:'R2',status:'启用'},1);
 assert.deepEqual(Object.fromEntries(s.roles),{'builtin-full':1,'builtin-limited':1,R2:1});
 const {users:total,teachers,admins,students,enabled}=s.totals;
 assert.deepEqual({total,teachers,admins,students,enabled},{total:5,teachers:1,admins:3,students:1,enabled:4});
});
test('course groups include empty groups and count multi-class assignments and submissions once',()=>{
 const courses=['2025-26','2025—26','2026–27','2025–26'].map((academicYear,i)=>({
  id:i+1,name:'基础',academicYear,courseGroupId:i===3?undefined:'shared',classId:'c'+i,
 }));
 const assignments=[{id:'both',courseIds:[1,2]},{id:'solo',courseId:2},{id:'demo',demo:true,courseId:2},{id:'free'}];
 const run=(assignmentId,studentId,courseId)=>({assignmentId,studentId,courseId,status:'已验收',questions:['?']});
 const runs=[run('both','S1',1),run('both','S2',2),run('solo','S1',2),run('solo','S1',2),run('demo','S3',2),run('free','S2')];
 const groups=buildPracticeGroups(courses,[],assignments,runs);
 assert.equal(groups.length,4);
 const group=groups.find(g=>g.key===practiceGroupKey(courses[0]));
 assert.deepEqual(group.classes.map(c=>c.counts.participants),[1,2]);
 assert.equal(group.counts.assignments,2);
 assert.equal(group.counts.participants,2);
 assert.equal(group.counts.accepted,3);
 assert.equal(group.counts.twice,1);
 assert.equal(group.counts.questions,3);
 assert.equal(groups.filter(g=>g.counts.assignments===0).length,2);
 assert.equal(countPractice(groups.flatMap(g=>g.assignments),groups.flatMap(g=>g.records)).twice,2);
});
