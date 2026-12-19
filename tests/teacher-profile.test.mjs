import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,saveUser} from '../src/identity.ts';
import {saveTeacherProfile} from '../src/teacher-profile.ts';

test('teachers edit their own employee number without changing account or authorization',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const next=saveTeacherProfile(s,teacher,{name:'教师新名',employeeNumber:' e-100 '},teacher);
 const updated=activeUser(next,teacher.id);
 assert.equal(updated.employeeNumber,'E-100');assert.equal(updated.name,'教师新名');
 assert.equal(updated.phone,teacher.phone);assert.equal(updated.orgId,teacher.orgId);assert.deepEqual(next.classes,s.classes);
 assert.equal(saveTeacherProfile(next,teacher,{name:'旧修改'},teacher),next);
 assert.equal(saveTeacherProfile(next,student,{name:'修改'}),next);
});

test('employee numbers are validated for self service and administrator edits',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),admin=activeUser(s,'A001');
 const next=saveTeacherProfile(s,teacher,{name:teacher.name,employeeNumber:'E-100'});
 const other={...teacher,id:'T-OTHER',phone:'19900009999',employeeNumber:'e-100'};
 assert.equal(saveUser(next,admin,other),next);
 assert.equal(saveTeacherProfile(next,teacher,{name:teacher.name,employeeNumber:'bad number'}),next);
 assert.notEqual(saveUser(next,admin,{...other,employeeNumber:'E-101'}),next);
});
