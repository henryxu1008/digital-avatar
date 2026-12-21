import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {activeUser,grantPoints} from '../src/identity.ts';
import {campusMonth,courseGrantUsage,saveCourseGrantBudget} from '../src/course-grant-budget.ts';
test('monthly course grant budget limits whole batches and preserves past ledgers',()=>{
 let s=seedStore();const admin=activeUser(s,'A001'),teacher=activeUser(s,'T001');
 assert.equal(saveCourseGrantBudget(s,teacher,1,20),s);
 s=saveCourseGrantBudget(s,admin,1,20);
 assert.equal(grantPoints(s,teacher,'C01',11,1,'over-budget'),s);
 s=grantPoints(s,teacher,'C01',10,1,'within-budget');
 assert.equal(courseGrantUsage(s,1).used,20);assert.equal(courseGrantUsage(s,1).remaining,0);
 assert.equal(grantPoints(s,teacher,'C01',1,1,'second'),s);
 assert.equal(saveCourseGrantBudget(s,admin,1,19),s);
 assert.equal(courseGrantUsage(s,1,new Date('2030-01-01T00:00:00Z')).used,0);
});

test('course budgets reset at the campus month boundary',()=>{
 let s=seedStore();const before=Date.parse('2026-12-31T15:59:59Z'),after=Date.parse('2026-12-31T16:00:00Z');
 s={...s,personal:{...s.personal,S001:{...s.personal.S001,ledger:[{id:before,amount:10,reason:'发放',courseId:1,grantId:'dec'},{id:after,amount:7,reason:'发放',courseId:1,grantId:'jan'}]}}};
 assert.equal(campusMonth(new Date(before)),'2026-12');assert.equal(campusMonth(new Date(after)),'2027-01');
 assert.equal(courseGrantUsage(s,1,new Date(before)).used,10);assert.equal(courseGrantUsage(s,1,new Date(after)).used,7);
});

test('course and request ID are required so class-only grants cannot bypass budgets',()=>{
 const s=seedStore(),teacher=activeUser(s,'T001');
 assert.equal(grantPoints(s,teacher,'C01',1,undefined,'missing-course'),s);
 assert.equal(grantPoints(s,teacher,'C01',1,1,undefined),s);
 assert.equal(grantPoints(s,teacher,'C01',1,1,'   '),s);
});
test('budget uses the actual grant time even if a unique ledger ID crosses midnight',()=>{
 const s=seedStore(),before=Date.parse('2026-12-31T15:59:59Z'),after=Date.parse('2026-12-31T16:00:00Z');
 const next={...s,personal:{...s.personal,S001:{...s.personal.S001,ledger:[
  {id:after,grantTime:new Date(before).toISOString(),amount:9,reason:'发放',courseId:1,grantId:'dec'},
  {id:after+1,grantTime:new Date(after).toISOString(),amount:4,reason:'发放',courseId:1,grantId:'jan'}
 ]}}};
 assert.equal(courseGrantUsage(next,1,new Date(before)).used,9);
 assert.equal(courseGrantUsage(next,1,new Date(after)).used,4);
});
