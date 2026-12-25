import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser,publishNotice,withdrawNotice,scopedState} from '../src/identity.ts';

test('notice withdrawal preserves audit and removes student access',()=>{
 const s=legacySeedStore(),teacher=activeUser(s,'T001'),other=activeUser(s,'T002'),student=activeUser(s,'S001');
 const published=publishNotice(s,teacher,['C01'],'课堂标题','课堂安排');
 const id=published.notices[0].id;
 assert.notEqual(published,s);
 assert.equal(withdrawNotice(published,other,id),published);
 assert.equal(withdrawNotice(published,student,id),published);
 const withdrawn=withdrawNotice(published,teacher,id);
 assert.ok(withdrawn.notices[0].withdrawnAt);
 assert.ok(!scopedState(withdrawn,student).notices.includes('课堂安排'));
 assert.equal(withdrawn.audits[0].action,'撤回班级通知');
 assert.equal(withdrawNotice(withdrawn,teacher,id),withdrawn);
});

test('empty classes and inactive or impersonated teachers cannot publish',()=>{
 const s=legacySeedStore(),teacher=activeUser(s,'T001'),student=activeUser(s,'S001');
 const empty={...s,classes:s.classes.map(c=>c.id==='C01'?{...c,studentIds:[]}:c)};
 assert.equal(publishNotice(empty,teacher,'C01','标题','通知'),empty);
 assert.equal(publishNotice(s,{...student,role:'教师端'},'C01','标题','通知'),s);
 const disabled={...s,users:s.users.map(u=>u.id===teacher.id?{...u,status:'停用'}:u)};
 assert.equal(publishNotice(disabled,teacher,'C01','标题','通知'),disabled);
 assert.equal(publishNotice(s,teacher,'C01','  ','通知'),s);
 assert.equal(publishNotice(s,teacher,'C01','长'.repeat(81),'通知'),s);
 assert.equal(publishNotice(s,teacher,'C01','标题','  '),s);
});
