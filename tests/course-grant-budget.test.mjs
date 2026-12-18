import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,grantPoints} from '../src/identity.ts';
import {courseGrantUsage,saveCourseGrantBudget} from '../src/course-grant-budget.ts';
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
