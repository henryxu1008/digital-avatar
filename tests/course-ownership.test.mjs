import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,addCourse,saveClass,courseIds} from '../src/identity.ts';
import {archiveUnassignedDemoCourse} from '../src/course-ownership.ts';

test('only pristine unreferenced unassigned built-in courses are archived',()=>{
 const s=seedStore(),example=s.courses.find(c=>c.id===2);
 const next=archiveUnassignedDemoCourse(s,example);
 assert.ok(!next.courses.some(c=>c.id===2));assert.deepEqual(next.archivedDemoCourses,[example]);
 assert.equal(archiveUnassignedDemoCourse(next,example),next);
 const edited={...s,courses:s.courses.map(c=>c.id===2?{...c,welcome:'自定义内容'}:c)};
 assert.equal(archiveUnassignedDemoCourse(edited,example),edited);
 const referenced={...s,works:[...s.works,{...s.works[0],id:999,courseId:2}]};
 assert.equal(archiveUnassignedDemoCourse(referenced,example),referenced);
 const assigned={...s,classes:s.classes.map(c=>c.id==='C02'?{...c,teacherId:'T001',teacherIds:['T001']}:c)};
 assert.equal(archiveUnassignedDemoCourse(assigned,example),assigned);
});

test('new courses require an assigned teacher and record the creator without reusing archived ids',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 let next=archiveUnassignedDemoCourse(s,s.courses.find(c=>c.id===2));
 assert.equal(addCourse(next,teacher,'C02','新课程'),next);
 next=saveClass(next,admin,{...next.classes.find(c=>c.id==='C02'),teacherId:teacher.id,teacherIds:[teacher.id]});
 next=addCourse(next,teacher,'C02','智能体工程实践');
 const created=next.courses.find(c=>c.classId==='C02');
 assert.equal(created.createdBy,teacher.id);assert.notEqual(created.id,2);assert.ok(courseIds(next,teacher).includes(created.id));
});
