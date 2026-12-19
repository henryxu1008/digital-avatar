import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,saveOrganization} from '../src/identity.ts';
import {saveStudentProfile} from '../src/student-profile.ts';
import {saveTeacherProfile} from '../src/teacher-profile.ts';
import {selectableProfileOrganizations} from '../src/profile-organizations.ts';
import {organizationPath} from '../src/organization-tree.ts';

test('profiles use the live organization tree and preserve class assignments',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),student=activeUser(s,'S001'),teacher=activeUser(s,'T001');
 const next=saveOrganization(s,admin,{id:'O-CHILD123',name:'财政系',parentId:'O01'});
 assert.ok(selectableProfileOrganizations(next).includes('O-CHILD123'));
 const changed=saveStudentProfile(next,student,{name:student.name,orgId:'O-CHILD123'},student);
 assert.equal(activeUser(changed,student.id).orgId,'O-CHILD123');
 assert.equal(organizationPath(changed,'O-CHILD123'),'湖北经济学院 / 教学组织甲 / 财政系');
 assert.deepEqual(changed.classes,s.classes);
 assert.equal(saveStudentProfile(changed,student,{name:'旧修改',orgId:'O01'},student),changed);
 const taught=saveTeacherProfile(changed,teacher,{name:teacher.name,orgId:'O02'},teacher);
 assert.equal(activeUser(taught,teacher.id).orgId,'O02');
 assert.deepEqual(taught.classes,s.classes);
});

test('unknown, disabled and orphan organizations cannot be selected',()=>{
 const s=seedStore(),student=activeUser(s,'S001'),teacher=activeUser(s,'T001');
 const invalid={...s,orgs:[...s.orgs,{id:'O-OFF',name:'停用',parentId:'O00',status:'停用'},{id:'O-UNDER',name:'下级',parentId:'O-OFF'},{id:'O-LOST',name:'孤立',parentId:'missing'},{id:'O-CYCLE1',name:'循环甲',parentId:'O-CYCLE2'},{id:'O-CYCLE2',name:'循环乙',parentId:'O-CYCLE1'}]};
 for(const id of ['missing','O-OFF','O-UNDER','O-LOST','O-CYCLE1','O-CYCLE2','']){
  assert.ok(!selectableProfileOrganizations(invalid).includes(id));
  assert.equal(saveStudentProfile(invalid,student,{name:student.name,orgId:id}),invalid);
  assert.equal(saveTeacherProfile(invalid,teacher,{name:teacher.name,orgId:id}),invalid);
 }
});
