import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,saveClass,saveOrganization} from '../src/identity.ts';
import {classRosterAccess,rosterCandidates,saveClassRoster,classDeletionIssue,removeClass} from '../src/class-roster.ts';
import {reviewClassImport} from '../src/class-import.ts';

test('teachers manage only assigned class rosters within their organization subtree',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 s=saveOrganization(s,admin,{id:'O-CHILD123',name:'下级组织',parentId:'O01'});
 s={...s,users:[...s.users,{...student,id:'S-CHILD123',phone:'19900009998',orgId:'O-CHILD123'},{...student,id:'S-OTHER123',phone:'19900009997',orgId:'O02'}]};
 assert.ok(classRosterAccess(s,teacher,'C01'));assert.equal(classRosterAccess(s,teacher,'C02'),undefined);
 assert.ok(rosterCandidates(s,teacher,'C01').some(u=>u.id==='S-CHILD123'));
 assert.equal(saveClassRoster(s,teacher,'C02',['S001']),s);
 assert.equal(saveClassRoster(s,teacher,'C01',['S-OTHER123']),s);
 assert.equal(saveClassRoster(s,student,'C01',[]),s);
 s=saveClassRoster(s,teacher,'C01',['S001','S-CHILD123']);
 assert.ok(s.classes.find(c=>c.id==='C01').studentIds.includes('S-CHILD123'));
 s=saveClassRoster(s,teacher,'C01',[]);assert.equal(s.classes.find(c=>c.id==='C01').studentIds.length,0);
 assert.match(s.audits[0].action,/维护班级学生/);
});

test('class deletion preserves all associations and historical records',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 assert.equal(removeClass(s,admin,'C01'),s);
 const empty={id:'C-EMPTY123',name:'空班级',orgId:'O01',teacherId:'',studentIds:[]};
 s=saveClass(s,admin,empty);
 assert.equal(classDeletionIssue(s,empty.id),undefined);
 for(const linked of [
  {...s,classes:s.classes.map(c=>c.id===empty.id?{...c,teacherId:'T001'}:c)},
  {...s,classes:s.classes.map(c=>c.id===empty.id?{...c,studentIds:['S001']}:c)},
  {...s,courses:[...s.courses,{...s.courses[0],id:999,classId:empty.id}]},
  {...s,notices:[...s.notices,{id:999,classId:empty.id,authorId:'T001',message:'通知'}]},
  {...s,studentGroups:[{id:'g',classId:empty.id,name:'组',studentIds:[],createdBy:'T001',updatedAt:''}]},
  {...s,classImports:[{id:'i',classId:empty.id,requesterId:'T001',studentIds:['S001'],createdAt:'',status:'待审批'}]}
 ]){assert.ok(classDeletionIssue(linked,empty.id));assert.equal(removeClass(linked,admin,empty.id),linked)}
 assert.equal(removeClass(s,teacher,empty.id),s);
 const removed=removeClass(s,admin,empty.id);assert.ok(!removed.classes.some(c=>c.id===empty.id));assert.match(removed.audits[0].action,/删除班级/);
});

test('existing disabled students can be retained, and removed students cannot be restored by a pending import',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 s={...s,users:s.users.map(u=>u.id==='S001'?{...u,status:'停用'}:u)};
 assert.ok(rosterCandidates(s,teacher,'C01').some(u=>u.id==='S001'));
 s={...s,users:s.users.map(u=>u.id==='S001'?{...u,status:'启用'}:u),
  classImports:[{id:'pending',classId:'C01',requesterId:'T001',studentIds:['S001'],createdAt:'',status:'待审批'}]};
 s=saveClassRoster(s,teacher,'C01',[]);
 assert.equal(s.classImports[0].status,'已拒绝');
 assert.equal(reviewClassImport(s,admin,'pending',true,'通过'),s);
});
