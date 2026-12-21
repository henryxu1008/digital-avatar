import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,grantPoints} from '../src/identity.ts';
import {campusMonth,courseGrantUsage} from '../src/course-grant-budget.ts';
test('legacy course limits do not restrict teacher grants; balance and duplicate protection remain',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001');
 s={...s,courseGrantBudgets:[{courseId:1,monthlyLimit:0,updatedAt:new Date().toISOString()}]};
 const before=s.personal[teacher.id].points;
 s=grantPoints(s,teacher,'C01',10,1,'first');
 assert.equal(courseGrantUsage(s,1).used,20);assert.equal(s.personal[teacher.id].points,before-20);
 assert.equal(grantPoints(s,teacher,'C01',10,1,'first'),s);
 const next=grantPoints(s,teacher,'C01',1,1,'second');assert.notEqual(next,s);
 assert.equal(courseGrantUsage(next,1).used,22);
 assert.equal(grantPoints(next,teacher,'C01',1000000,1,'unfunded'),next);
});

test('monthly reporting uses the campus month boundary',()=>{
 let s=seedStore();const before=Date.parse('2026-12-31T15:59:59Z'),after=Date.parse('2026-12-31T16:00:00Z');
 s={...s,personal:{...s.personal,S001:{...s.personal.S001,ledger:[{id:before,amount:10,reason:'发放',courseId:1,grantId:'dec'},{id:after,amount:7,reason:'发放',courseId:1,grantId:'jan'}]}}};
 assert.equal(campusMonth(new Date(before)),'2026-12');assert.equal(campusMonth(new Date(after)),'2027-01');
 assert.equal(courseGrantUsage(s,1,new Date(before)).used,10);assert.equal(courseGrantUsage(s,1,new Date(after)).used,7);
});

test('course and request ID are required to retain course authorization and idempotency',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001');
 assert.equal(grantPoints(s,teacher,'C01',1,undefined,'missing-course'),s);
 assert.equal(grantPoints(s,teacher,'C01',1,1,undefined),s);
 assert.equal(grantPoints(s,teacher,'C01',1,1,'   '),s);
});
test('reporting uses the actual grant time even if a unique ledger ID crosses midnight',()=>{
 const s=seedStore(),before=Date.parse('2026-12-31T15:59:59Z'),after=Date.parse('2026-12-31T16:00:00Z');
 const next={...s,personal:{...s.personal,S001:{...s.personal.S001,ledger:[
  {id:after,grantTime:new Date(before).toISOString(),amount:9,reason:'发放',courseId:1,grantId:'dec'},
  {id:after+1,grantTime:new Date(after).toISOString(),amount:4,reason:'发放',courseId:1,grantId:'jan'}
 ]}}};
 assert.equal(courseGrantUsage(next,1,new Date(before)).used,9);
 assert.equal(courseGrantUsage(next,1,new Date(after)).used,4);
});
