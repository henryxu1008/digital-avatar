import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {createCreditCode,toggleCreditCode,setCreditCodeEnabled,codeUses,reconciliationRows,reviewReconciliation,campusDateTime} from '../src/credit-governance.ts';
import {redeemWalletCode,studentWallet} from '../src/student-wallet.ts';
test('managed credit codes enforce expiry, limits, permissions and idempotency',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),student=activeUser(s,'S001'),other=activeUser(s,'S002'),limited=activeUser(s,'A002');
 const input={code:'CAMPUS-25',amount:25,kind:'赠送',limit:1,expiresAt:new Date(Date.now()+86400000).toISOString()};
 assert.equal(createCreditCode(s,student,input),s);assert.equal(createCreditCode(s,limited,input),s);
 s=createCreditCode(s,admin,input);assert.equal(createCreditCode(s,admin,input),s);
 const before=s.personal[student.id].points;s=redeemWalletCode(s,student,input.code);
 assert.equal(studentWallet(s,student).balance,before+25);assert.equal(codeUses(s,input.code),1);
 assert.equal(redeemWalletCode(s,student,input.code),s);assert.equal(redeemWalletCode(s,other,input.code),s);
 s=toggleCreditCode(s,admin,input.code);assert.equal(redeemWalletCode(s,other,input.code),s);
});
test('reconciliation records review without mutating balances or historical ledger',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 s={...s,personal:{...s.personal,[student.id]:{...s.personal[student.id],points:101}}};
 assert.equal(reconciliationRows(s,student).length,0);
 const row=reconciliationRows(s,admin).find(r=>r.ownerId===student.id);assert.equal(row.difference,1);
 const ledger=s.personal[student.id].ledger;s=reviewReconciliation(s,admin,student.id,'已转人工核查');
 assert.equal(s.personal[student.id].points,101);assert.equal(s.personal[student.id].ledger,ledger);
 assert.equal(reconciliationRows(s,admin).find(r=>r.ownerId===student.id).review.reason,'已转人工核查');
 assert.equal(reviewReconciliation(s,admin,student.id,'重复'),s);
});

test('retired demo codes cannot be listed, toggled or redeemed',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 assert.equal(redeemWalletCode(s,student,'DEMO-STUDY-20'),s);
 assert.equal(toggleCreditCode(s,admin,'DEMO-STUDY-20'),s);
 s=createCreditCode(s,admin,{code:'CAMPUS-NEW',amount:5,kind:'赠送',limit:2,expiresAt:new Date(Date.now()+86400000).toISOString()});
 assert.equal(redeemWalletCode(s,student,'DEMO-STUDY-20'),s);
 assert.equal(s.creditCodes.some(c=>c.code.startsWith('DEMO-')),false);
});

test('expiry input uses Beijing time independent of browser timezone',()=>{
 assert.equal(campusDateTime('2027-01-01T00:00').toISOString(),'2026-12-31T16:00:00.000Z');
 assert.equal(campusDateTime('2027-02-30T12:00'),undefined);
 assert.equal(campusDateTime(''),undefined);
});

test('code status updates reject stale confirmations and expired reactivation',()=>{
 let s=seedStore();const admin=activeUser(s,'A001');
 s=createCreditCode(s,admin,{code:'CAMPUS-STATE',amount:5,kind:'赠送',limit:2,expiresAt:new Date(Date.now()+86400000).toISOString()});
 const stopped=setCreditCodeEnabled(s,admin,'CAMPUS-STATE',false,true);
 assert.notEqual(stopped,s);
 assert.equal(setCreditCodeEnabled(stopped,admin,'CAMPUS-STATE',false,true),stopped);
 assert.equal(setCreditCodeEnabled(stopped,admin,'CAMPUS-STATE',true,true),stopped);
 const expired={...stopped,creditCodes:stopped.creditCodes.map(c=>c.code==='CAMPUS-STATE'?{...c,expiresAt:'2000-01-01T00:00:00Z'}:c)};
 assert.equal(setCreditCodeEnabled(expired,admin,'CAMPUS-STATE',true,false),expired);
});
