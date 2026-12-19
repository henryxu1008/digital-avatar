import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,saveUser,registerStudent} from '../src/identity.ts';
import {saveStudentProfile,sameStudentProfile} from '../src/student-profile.ts';
import {previewRosterImport} from '../src/class-roster.ts';
import {previewClassImport} from '../src/class-import.ts';

test('student profile edits preserve identity and enforce unique student numbers',()=>{
 const s=seedStore(),student=activeUser(s,'S001'),admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 const next=saveStudentProfile(s,student,{name:'学生新名',studentNumber:' 20260001 ',admissionYear:2026,major:'经济学'});
 const updated=activeUser(next,student.id);
 assert.equal(updated.studentNumber,'20260001');assert.equal(updated.name,'学生新名');
 assert.equal(updated.orgId,student.orgId);assert.equal(updated.phone,student.phone);assert.equal(updated.role,student.role);
 assert.deepEqual(next.classes,s.classes);
 assert.equal(saveStudentProfile(next,teacher,{name:'修改'}),next);
 assert.equal(saveStudentProfile(next,student,{name:'学生',studentNumber:'bad number'}),next);
 assert.equal(saveStudentProfile(next,student,{name:'学生',admissionYear:1900}),next);
 const other={...student,id:'S-OTHER',phone:'19900009999',studentNumber:'20260001'};
 assert.equal(saveUser(next,admin,other),next);
 assert.equal(previewRosterImport(next,teacher,'C01','20260001')[0].error,'已在班级');
});

test('stale profile edits cannot overwrite newer changes',()=>{
 const s=seedStore(),student=activeUser(s,'S001');
 const next=saveStudentProfile(s,student,{name:'Updated',studentNumber:'20260001'});
 assert.equal(sameStudentProfile(activeUser(next,student.id),student),false);
 assert.equal(saveStudentProfile(next,student,{name:'Stale'},student),next);
 assert.equal(activeUser(next,student.id).name,'Updated');
});

test('student number imports reject ambiguous identifiers',()=>{
 const s=seedStore(),student=activeUser(s,'S001'),teacher=activeUser(s,'T001');
 const other={...student,id:'S-OTHER',phone:'19900009999',studentNumber:'S001'};
 const legacy={...s,users:[...s.users,other]};
 assert.match(previewRosterImport(legacy,teacher,'C01','S001')[0].error,/歧义/);
 assert.match(previewClassImport(legacy,teacher,'C01','S001')[0].error,/歧义/);
 const withOther={...s,users:[...s.users,{...other,studentNumber:undefined}]};
 assert.equal(saveStudentProfile(withOther,student,{name:'Updated',studentNumber:'S-OTHER'}),withOther);
});

test('new accounts and phone changes cannot collide with existing student numbers',()=>{
 const s=seedStore(),student=activeUser(s,'S001'),admin=activeUser(s,'A001');
 const next=saveStudentProfile(s,student,{name:student.name,studentNumber:'19900008888'});
 assert.notEqual(next,s);
 assert.equal(registerStudent(next,'19900008888'),next);
 assert.equal(saveUser(next,admin,{...student,id:'S-NEW',phone:'19900008888',studentNumber:undefined}),next);
 const other={...student,id:'S-OTHER',phone:'19900009999',studentNumber:undefined};
 const withOther=saveUser(next,admin,other);
 assert.notEqual(withOther,next);
 assert.equal(saveUser(withOther,admin,{...other,phone:'19900008888'}),withOther);
});
