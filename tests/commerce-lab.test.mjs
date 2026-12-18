import test from 'node:test';
import assert from 'node:assert/strict';
import {createCommerceLab,placeLabOrder,confirmLabOrder,finishLabOrder,reconcileLab} from '../src/commerce-lab.ts';

test('isolated commerce ledger records delivery and refund exactly once',()=>{
 let s=createCommerceLab();
 s=placeLabOrder(s,'success',12345);s=confirmLabOrder(s,'success');s=finishLabOrder(s,'success',true);
 s=placeLabOrder(s,'failure',50000);s=confirmLabOrder(s,'failure');s=finishLabOrder(s,'failure',false);
 const events=s.events, balance=s.balance, income=s.income;
 s=placeLabOrder(s,'failure',50000);s=finishLabOrder(s,'failure',false);s=finishLabOrder(s,'success',false);
 assert.deepEqual(s.events,events);assert.equal(s.balance,balance);assert.equal(s.income,income);
 assert.equal(balance,1000000-12345);assert.equal(income,12345);assert.equal(s.checks.length,3);assert.equal(reconcileLab(s),true);
 assert.equal(reconcileLab({...s,balance:s.balance+1}),false);
});
test('invalid, conflicting and insufficient orders cannot debit',()=>{
 const initial=createCommerceLab();assert.equal(placeLabOrder(initial,'../bad',1),initial);
 assert.equal(placeLabOrder(initial,'ok',0),initial);
 const s=placeLabOrder(initial,'large',1000001);
 assert.equal(placeLabOrder(s,'large',2),s);assert.equal(confirmLabOrder(s,'large'),s);
 assert.equal(finishLabOrder(s,'large',true),s);assert.equal(reconcileLab(s),true);
});
