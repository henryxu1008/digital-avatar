import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,grantPoints} from '../src/identity.ts';
import {studentWallet,redeemWalletCode,walletBreakdown} from '../src/student-wallet.ts';
import {walletAllocation,spendablePoints,sharedDebitParts} from '../src/wallet-allocation.ts';
import {recordCourseChat} from '../src/identity.ts';

test('student wallet categorizes credits and consumes in defined order',()=>{
 const rows=[{id:1,amount:10,reason:'gift'},{id:2,amount:20,reason:'subscription',walletKind:'订阅'},{id:3,amount:30,reason:'recharge',walletKind:'充值'},{id:4,amount:-15,reason:'use'}];
 assert.deepEqual(walletBreakdown(rows),{'赠送':0,'订阅':15,'充值':30});
});
test('course allocations remain restricted and wallet categories follow actual allocation',()=>{
 const rows=[{id:1,amount:10,reason:'shared',walletKind:'订阅'},{id:2,amount:20,reason:'grant',courseId:1,grantId:'g'},{id:3,amount:-6,reason:'shared use'},{id:4,amount:-4,reason:'course use',courseId:1}];
 const a=walletAllocation(rows);
 assert.equal(a.shared,4);assert.equal(a.courses.get(1),16);
 assert.deepEqual(a.balances,{'赠送':16,'订阅':4,'充值':0});
 assert.equal(spendablePoints(rows,2),4);assert.equal(spendablePoints(rows,1),20);
});
test('refund restores the original shared wallet categories',()=>{
 const rows=[{id:1,amount:5,reason:'gift'},{id:2,amount:10,reason:'subscription',walletKind:'订阅'}];
 const parts=sharedDebitParts(rows,8);assert.deepEqual(parts,{'赠送':5,'订阅':3});
 assert.equal(sharedDebitParts(rows,16),undefined);
 const restored=walletAllocation([...rows,{id:3,amount:-8,reason:'order',walletParts:parts},{id:4,amount:8,reason:'refund',walletParts:parts}]);
 assert.deepEqual(restored.balances,{'赠送':5,'订阅':10,'充值':0});
});

test('course usage shows only the dedicated portion when shared credits cover the rest',()=>{
 const rows=[{id:1,amount:10,reason:'shared'},{id:2,amount:5,reason:'grant',courseId:1,grantId:'g'},{id:3,amount:-8,reason:'course service',courseId:1}];
 const a=walletAllocation(rows);assert.equal(a.courseUsed.get(1),5);assert.equal(a.courses.get(1),0);assert.equal(a.shared,7);
 let s=seedStore();const u=activeUser(s,'S001');s={...s,personal:{...s.personal,[u.id]:{...s.personal[u.id],points:7,ledger:rows}}};
 assert.equal(studentWallet(s,u).courses.find(c=>c.id===1).used,5);
});
test('local course study never consumes another course allocation',()=>{
 let s=seedStore();const a=activeUser(s,'S001'),t=activeUser(s,'T001');
 s=grantPoints(s,t,'C01',20,1,'restricted-grant');
 const p=s.personal[a.id];s={...s,personal:{...s.personal,[a.id]:{...p,points:20,ledger:[{id:Date.now()+1,amount:-100,reason:'shared use'},...p.ledger]}}};
 // Use an explicit chronological ledger for the existing shared balance and grant.
 s={...s,personal:{...s.personal,[a.id]:{...s.personal[a.id],ledger:[{id:3,amount:20,reason:'grant',courseId:1,grantId:'g'},{id:2,amount:-100,reason:'shared use'},{id:1,amount:100,reason:'initial'}]}}};
 const c=s.courses.find(c=>c.id===3),input={courseId:3,q:'问题',mode:'课堂答疑',sources:[c.materials[0]]};
 const local=recordCourseChat(s,a,input);
 assert.notEqual(local,s);assert.deepEqual(local.personal[a.id].ledger,s.personal[a.id].ledger);
 assert.equal(spendablePoints(s.personal[a.id].ledger,3),0);
 const c1=s.courses.find(c=>c.id===1);
 assert.notEqual(recordCourseChat(s,a,{...input,courseId:1,sources:[c1.materials[0]]}),s);
});
test('redemption is scoped, idempotent and reflected in course records',()=>{
 let s=seedStore();const a=activeUser(s,'S001'),b=activeUser(s,'S002'),t=activeUser(s,'T001');
 const before=studentWallet(s,a);s=redeemWalletCode(s,a,' demo-month-50 ');
 assert.equal(studentWallet(s,a).balance,before.balance+50);
 assert.equal(studentWallet(s,a).balances['订阅'],50);
 assert.equal(redeemWalletCode(s,a,'DEMO-MONTH-50'),s);
 const teacherBefore=studentWallet(s,t).balance;assert.equal(teacherBefore,1000);const teacherWallet=redeemWalletCode(s,t,'DEMO-STUDY-20');assert.equal(studentWallet(teacherWallet,t).balance,teacherBefore+20);assert.equal(redeemWalletCode(teacherWallet,t,'DEMO-STUDY-20'),teacherWallet);
 assert.equal(studentWallet(s,b).balance,100);
 assert.equal(redeemWalletCode(s,a,'invalid'),s);
 s=grantPoints(s,t,'C01',12,1,'test-grant');
 const course=studentWallet(s,a).courses.find(c=>c.id===1);
 assert.equal(course.granted,12);
});
