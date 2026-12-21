import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seed} from './legacy-demo-store.ts';
import {activeUser,grantPoints} from '../src/identity.ts';
import {teacherGrantRecords} from '../src/teacher-course-credit-records.ts';

test('teacher records identify the course and expose only that teacher’s own grants',()=>{
 let s=seed();const teacher=activeUser(s,'T001'),other=activeUser(s,'T002');
 s=grantPoints(s,teacher,'C01',2.125,1,'teacher-one',['S001']);
 const rows=teacherGrantRecords(s,teacher);
 assert.equal(rows.length,1);assert.equal(rows[0].courseId,1);assert.equal(rows[0].classId,'C01');
 assert.deepEqual(rows[0].recipients.map(r=>[r.id,r.amount]),[['S001',2.125]]);
 assert.equal(teacherGrantRecords(s,other).some(r=>r.id==='teacher-one'),false);
 assert.deepEqual(teacherGrantRecords(s,activeUser(s,'S001')),[]);
 assert.equal(grantPoints(s,teacher,'C01',1.00001,1,'precision',['S001']),s);
 assert.equal(grantPoints(s,teacher,'C01',1,1,'teacher-one',['S001']),s);
});
test('historical grants remain readable when course metadata is absent',()=>{
 let s=seed();const teacher=activeUser(s,'T001');
 s=grantPoints(s,teacher,'C01',1,1,'legacy',['S001']);
 const p=s.personal.T001;
 s={...s,personal:{...s.personal,T001:{...p,ledger:p.ledger.map(l=>l.allocationId==='legacy'?{...l,grantCourseId:undefined}:l)}}};
 const row=teacherGrantRecords(s,teacher).find(r=>r.id==='legacy');
 assert.ok(row.courseName);assert.equal(row.recipients[0].id,'S001');
});
