import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,campusTestUser,saveUser,registerStudent} from '../src/identity.ts';
import {makeAccountCredential,saveOwnAccountCredential,verifyAccountCredential} from '../src/account-credentials.ts';
import {saveImportedUsers} from '../src/user-batch.ts';
import {changeOwnPhone} from '../src/account-phone.ts';

test('demo imports create individually usable credentials and reject a mismatched batch atomically',async()=>{
 const store=seedStore(),admin=store.users.find(u=>u.role==='管理端');
 const entries=['18800000001','18800000002'].map((phone,i)=>({name:'测试用户'+i,phone,line:i+2,issue:''}));
 const credentials=await Promise.all(entries.map(()=>makeAccountCredential('local-test-password')));
 assert.notEqual(credentials[0].salt,credentials[1].salt);
 assert.equal(saveImportedUsers(store,admin,'学生端',admin.orgId,entries,[],credentials.slice(1)),store);
 const result=saveImportedUsers(store,admin,'学生端',admin.orgId,entries,[],credentials);
 for(const entry of entries){
  const user=result.users.find(u=>u.phone===entry.phone);
  assert.ok(user);
  assert.equal(await verifyAccountCredential(result.accountCredentials[user.id],'local-test-password'),true);
 }
});
test('campus users cannot change identity, credentials or phones through browser-local reducers',async()=>{
 const local=seedStore(),school={...local,school:{subject:'test'}},student=school.users.find(u=>u.role==='学生端'),admin=school.users.find(u=>u.role==='管理端');
 const credential=await makeAccountCredential('local-test-password');
 assert.equal(campusTestUser(school,'学生端','S001','Student@2026'),undefined);
 assert.equal(saveOwnAccountCredential(school,student,credential),school);
 assert.equal(changeOwnPhone(school,student,student.phone,'18800000019'),school);
 assert.equal(registerStudent(school,'18800000019'),school);
 assert.equal(saveUser(school,admin,{...student,name:'不应写入'}),school);
 assert.equal(saveImportedUsers(school,admin,'学生端',admin.orgId,[{name:'不应导入',phone:'18800000019',line:2,issue:''}],[],[credential]),school);
});
