import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser} from '../src/identity.ts';
import {previewClassImport,requestClassImport,classImportsFor,reviewClassImport} from '../src/class-import.ts';
test('class import validates identity, duplicate rows and approval scope',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001'),other=activeUser(s,'T002'),admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 s={...s,users:[...s.users,{...student,id:'S099',phone:'19900009999',name:'新学生'}]};
 const input='学号\nS099\nS099\nS001\nmissing\nS002';
 const rows=previewClassImport(s,teacher,'C01',input);
 assert.deepEqual(rows.map(r=>r.error),['','名单内重复','已在班级','身份不存在、已停用或超出可导入范围','身份不存在、已停用或超出可导入范围']);
 assert.equal(requestClassImport(s,other,'C01',input),s);
 s=requestClassImport(s,teacher,'C01',input);const request=classImportsFor(s,teacher,'C01')[0];
 assert.deepEqual(request.studentIds,['S099']);assert.equal(requestClassImport(s,teacher,'C01','S099'),s);
 assert.equal(reviewClassImport(s,teacher,request.id,true,'同意'),s);
 s=reviewClassImport(s,admin,request.id,true,'核对通过');
 assert.ok(s.classes.find(c=>c.id==='C01').studentIds.includes('S099'));
 assert.equal(classImportsFor(s,teacher,'C01')[0].status,'已通过');
 assert.equal(reviewClassImport(s,admin,request.id,true,'重复'),s);
});
