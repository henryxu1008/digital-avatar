import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,campusTestUser} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {pruneRetiredDemoAccounts} from '../src/demo-account-cleanup.ts';
import {verifyVisitorCredential} from '../src/visitor-auth.ts';
import {directoryRows} from '../src/user-directory.ts';

test('only the four requested demo accounts remain, with working credentials',async()=>{
 const s=seedStore();
 assert.deepEqual(directoryRows(s).map(r=>r.id).sort(),['A001','S001','T001','V001']);
 for(const [role,id,password] of [['学生端','S001','Student@2026'],['教师端','T001','Teacher@2026'],['管理端','A001','Admin@2026']]){
  assert.equal(campusTestUser(s,role,id,password)?.id,id);
 }
 assert.equal(campusTestUser(legacySeedStore(),'学生端','S002','Student@2026'),undefined);
 assert.equal(await verifyVisitorCredential(s.visitorAccounts[0].credential,'Visitor@2026'),true);
 assert.equal(await verifyVisitorCredential(s.visitorAccounts[0].credential,'wrong'),false);
});
test('legacy cleanup is idempotent and preserves custom accounts and shared resources',()=>{
 const old=legacySeedStore();
 old.users.push({...old.users[0],id:'S-CUSTOM',name:'自建账号'});
 old.personal['S-CUSTOM']={...old.personal.S001};
 old.visitorAccounts=[{id:'V002',name:'访客小周',points:20,ledger:[]},{id:'V-CUSTOM',name:'自建访客',points:3,ledger:[]}];
 const cleaned=pruneRetiredDemoAccounts(old);
 assert.ok(cleaned.users.some(u=>u.id==='S-CUSTOM'));
 assert.ok(cleaned.visitorAccounts.some(v=>v.id==='V-CUSTOM'));
 assert.ok(!cleaned.users.some(u=>['A002','T002','S002','S003'].includes(u.id)));
 assert.ok(!cleaned.visitorAccounts.some(v=>v.id==='V002'));
 assert.equal(cleaned.personal.S002,undefined);
 assert.ok(cleaned.classes.every(c=>c.teacherId!=='T002'&&!c.studentIds.some(id=>['S002','S003'].includes(id))));
 assert.equal(cleaned.courses.length,old.courses.length);
 assert.deepEqual(pruneRetiredDemoAccounts(cleaned),cleaned);
});
