import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser} from '../src/identity.ts';
import {openVisitorAccount} from '../src/market-conversations.ts';
import {allocateVisitorPoints} from '../src/visitor-credit-allocation.ts';
import {reconciliationRows,reviewReconciliation} from '../src/credit-governance.ts';

test('visitor allocation is authorized, bounded and idempotent',()=>{
 let s=openVisitorAccount(seedStore(),'V001');const admin=activeUser(s,'A001'),limited=activeUser(s,'A002');
 assert.equal(allocateVisitorPoints(s,limited,'V001',10,'req'),s);
 assert.equal(allocateVisitorPoints(s,admin,'missing',10,'req'),s);
 assert.equal(allocateVisitorPoints(s,admin,'V001',-1,'req'),s);
 assert.equal(allocateVisitorPoints(s,admin,'V001',0.00001,'req'),s);
 s=allocateVisitorPoints(s,admin,'V001',12.3456,'req');
 assert.equal(s.visitorAccounts[0].points,112.3456);assert.equal(s.visitorAccounts[0].ledger[0].orderId,'allocation:req');
 assert.equal(allocateVisitorPoints(s,admin,'V001',12.3456,'req'),s);
});

test('visitor opening balance reconciles and discrepancies can be reviewed by an administrator',()=>{
 let s=openVisitorAccount(seedStore(),'V001');const admin=activeUser(s,'A001'),limited=activeUser(s,'A002');
 assert.equal(reconciliationRows(s,admin).some(r=>r.ownerId==='visitor:V001'),false);
 s={...s,visitorAccounts:s.visitorAccounts.map(v=>({...v,points:v.points+1}))};
 assert.equal(reconciliationRows(s,admin).find(r=>r.ownerId==='visitor:V001').difference,1);
 assert.equal(reviewReconciliation(s,limited,'visitor:V001','核查'),s);
 const reviewed=reviewReconciliation(s,admin,'visitor:V001','核查');
 assert.equal(reconciliationRows(reviewed,admin).find(r=>r.ownerId==='visitor:V001').review.reason,'核查');
});
