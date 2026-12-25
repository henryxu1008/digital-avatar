import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,saveClass,saveOrganization} from '../src/identity.ts';
import {classRosterAccess,rosterCandidates,previewRosterImport,saveClassRoster,classDeletionIssue,removeClass,matchesRosterSearch} from '../src/class-roster.ts';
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
 assert.ok(classRosterAccess(s,admin,'C01'));
 const limited={...admin,id:'A-LIMITED',access:'受限管理'};
 const restricted={...s,users:[...s.users,limited]};
 assert.equal(classRosterAccess(restricted,limited,'C01'),undefined);
 assert.equal(saveClassRoster(restricted,limited,'C01',[]),restricted);
 assert.ok(rosterCandidates(s,admin,'C01').some(u=>u.id==='S-OTHER123'));
 const crossOrg=saveClassRoster(s,admin,'C01',['S001','S-OTHER123']);
 assert.ok(crossOrg.classes.find(c=>c.id==='C01').studentIds.includes('S-OTHER123'));
 assert.equal(saveClassRoster(s,{...student,id:'S001'},'C01',[]),s);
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
  {...s,classes:s.classes.map(c=>c.id===empty.id?{...c,teacherId:'T001',teacherIds:['T001']}:c)},
  {...s,classes:s.classes.map(c=>c.id===empty.id?{...c,studentIds:['S001']}:c)},
  {...s,courses:[...s.courses,{...s.courses[0],id:999,classId:empty.id}]},
  {...s,notices:[...s.notices,{id:999,classId:empty.id,authorId:'T001',message:'通知'}]},
  {...s,studentGroups:[{id:'g',classId:empty.id,name:'组',studentIds:[],createdBy:'T001',updatedAt:''}]},
  {...s,classImports:[{id:'i',classId:empty.id,requesterId:'T001',studentIds:['S001'],createdAt:'',status:'待审批'}]}
 ]){assert.ok(classDeletionIssue(linked,empty.id));assert.equal(removeClass(linked,admin,empty.id),linked)}
 assert.equal(removeClass(s,teacher,empty.id),s);
 const removed=removeClass(s,admin,empty.id);assert.ok(!removed.classes.some(c=>c.id===empty.id));assert.match(removed.audits[0].action,/删除班级/);
});

test('unlinked course snapshots do not prevent deleting an otherwise empty class',()=>{
 const base=seedStore(),admin=activeUser(base,'A001'),id='C-ORPHAN';
 const cls={id,name:'未关联班级',orgId:'O01',teacherId:'',studentIds:[]};
 const old={...base.courses[0],id:99999,classId:id,courseGroupId:undefined};
 const s={...base,classes:[...base.classes,cls],courses:[...base.courses,old]};
 assert.equal(classDeletionIssue(s,id),undefined);
 const removed=removeClass(s,admin,id);
 assert.ok(!removed.classes.some(c=>c.id===id));assert.ok(!removed.courses.some(c=>c.id===old.id));
 assert.deepEqual(removed.archivedCourses.find(c=>c.id===old.id),old);
 const referenced={...s,works:[...s.works,{...s.works[0],id:99999,courseId:old.id}]};
 assert.match(classDeletionIssue(referenced,id),/作业与测验/);
 assert.equal(removeClass(referenced,admin,id),referenced);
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

test('bulk roster preview validates scope, duplicates and existing students',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001'),admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 s={...s,users:[...s.users,{...student,id:'S-NEW',phone:'19900009998',orgId:'O01'},{...student,id:'S-OUT',phone:'19900009997',orgId:'O02'}]};
 assert.equal(previewRosterImport(s,admin,'C01','S-NEW')[0].studentId,'S-NEW');
 assert.deepEqual(previewRosterImport(s,teacher,'C02','S-NEW'),[]);
 const rows=previewRosterImport(s,teacher,'C01','账号\nS-NEW\n19900009998\nS001\nS-OUT\nmissing');
 assert.equal(rows.length,5);
 assert.equal(rows[0].studentId,'S-NEW');assert.equal(rows[0].error,'');
 assert.equal(rows[1].error,'名单内重复');assert.equal(rows[2].error,'已在班级');
 assert.ok(rows[3].error);assert.ok(rows[4].error);
 assert.deepEqual(previewRosterImport(s,teacher,'C01','x'.repeat(100001)),[]);
});

test('teacher enrollment resolves matching legacy requests',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 s={...s,users:[...s.users,{...student,id:'S-NEW',phone:'19900009998',orgId:'O01'}],
  classImports:[{id:'pending',classId:'C01',requesterId:'T001',studentIds:['S-NEW'],createdAt:'',status:'待审批'}]};
 s=saveClassRoster(s,teacher,'C01',['S001','S-NEW']);
 assert.equal(s.classImports[0].status,'已通过');assert.equal(s.classImports[0].reviewerId,'T001');
});

test('CSV roster accepts quoted headers and fields and reports malformed rows',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001');
 const rows=previewRosterImport(s,teacher,'C01','\uFEFF"学生学号",备注\r\n"S001",已有\r\n"S001\r\n"S001"错误\r\n');
 assert.equal(rows.length,3);assert.equal(rows[0].error,'已在班级');
 assert.match(rows[1].error,/引号/);assert.match(rows[2].error,/引号/);
});

test('roster search matches student numbers independently and respects organization scope',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const numbered={...student,studentNumber:'2026010511'};
 const updated={...s,users:s.users.map(u=>u.id===student.id?numbered:u)};
 assert.ok(matchesRosterSearch(numbered,'２０２６０１０５１１'));
 assert.ok(matchesRosterSearch(numbered,' 2026 010511 '));
 assert.ok(matchesRosterSearch(numbered,'s001'));
 assert.ok(rosterCandidates(updated,teacher,'C01').some(u=>matchesRosterSearch(u,'2026010511')));
 assert.equal(rosterCandidates(updated,teacher,'C02').length,0);
});

test('bulk preview recognizes normalized numbers and students already selected but unsaved',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const extra={...student,id:'S-EXTRA',studentNumber:'2026010511',phone:'19900009998'};
 const data={...s,users:[...s.users,extra]};
 const rows=previewRosterImport(data,teacher,'C01','２０２６０１０５１１\n2026010511',[extra.id]);
 assert.equal(rows[0].studentId,extra.id);assert.equal(rows[0].error,'已在待保存名单');
 assert.equal(rows[1].error,'名单内重复');
});
