import test from 'node:test';
import assert from 'node:assert/strict';
import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {createDistributionJob,processDistributionBatch,retryDistributionFailures,distributionCounts,scopedDistributionRecipients,recentMatchingDistribution} from '../src/credit-distribution-jobs.ts';

function largeStore(){
 const s=seedStore(),student=s.users.find(u=>u.id==='S001');
 for(let i=0;i<2500;i++)s.users.push({...student,id:'B'+i,name:'学生'+i,studentNumber:'N'+i});
 return s;
}
test('large scope is split, persisted and retried without duplicate credits',()=>{
 const s=largeStore(),admin=activeUser(s,'A001'),ids=scopedDistributionRecipients(s,'学生端',{kind:'all'}).map(r=>r.id);
 assert.ok(ids.length>2500);
 let next=createDistributionJob(s,admin,{id:'large-job',role:'学生端',amount:12.3456,scopeLabel:'全部学生',recipientIds:ids});
 assert.throws(()=>createDistributionJob(next,admin,{id:'large-job',role:'学生端',amount:1,scopeLabel:'全部',recipientIds:ids}));
 next=processDistributionBatch(next,admin,'large-job');
 assert.equal(distributionCounts(next.creditDistributionJobs[0]).success,1000);
 const disabled=ids[1000];
 next={...next,users:next.users.map(u=>u.id===disabled?{...u,status:'停用'}:u)};
 while(distributionCounts(next.creditDistributionJobs[0]).pending)next=processDistributionBatch(next,admin,'large-job');
 assert.equal(distributionCounts(next.creditDistributionJobs[0]).failed,1);
 assert.equal(processDistributionBatch(next,admin,'large-job'),next);
 const before=next.personal[ids[0]].points;
 next={...next,users:next.users.map(u=>u.id===disabled?{...u,status:'启用'}:u)};
 next=retryDistributionFailures(next,admin,'large-job');
 next=processDistributionBatch(next,admin,'large-job');
 assert.equal(distributionCounts(next.creditDistributionJobs[0]).success,ids.length);
 assert.equal(next.personal[ids[0]].points,before);
 assert.equal(next.creditAllocationBatches.length,4);
 assert.equal(new Set(next.creditAllocationBatches.map(b=>b.id)).size,4);
});
test('scope and authorization reject invalid requests',()=>{
 const s=seedStore(),admin=activeUser(s,'A001'),student=activeUser(s,'S001');
 const request={id:'scope-job',role:'学生端',amount:1,scopeLabel:'测试',recipientIds:['S001']};
 assert.throws(()=>createDistributionJob(s,student,request));
 assert.throws(()=>createDistributionJob(s,admin,{...request,recipientIds:['missing']}));
 assert.throws(()=>createDistributionJob(s,admin,{...request,amount:0.00001}));
 assert.deepEqual(scopedDistributionRecipients(s,'访客端',{kind:'org',id:student.orgId}),[]);
 assert.deepEqual(scopedDistributionRecipients(s,'学生端',{kind:'class',id:'missing'}),[]);
 assert.ok(scopedDistributionRecipients(s,'学生端',{kind:'org',id:student.orgId}).some(r=>r.id===student.id));
 const next=createDistributionJob(s,admin,request);
 assert.throws(()=>processDistributionBatch(next,student,'scope-job'));
 assert.throws(()=>retryDistributionFailures(next,student,'scope-job'));
});

test('recent matching distributions detect reordered recipients and changed notes',()=>{
 const s=seedStore(),admin=activeUser(s,'A001');
 const request={id:'repeat-check',role:'学生端',amount:3,scopeLabel:'测试',recipientIds:['S001'],note:'第一次'};
 const next=createDistributionJob(s,admin,request),job=next.creditDistributionJobs[0],time=Date.parse(job.createdAt);
 assert.equal(recentMatchingDistribution(next,{...request,id:'new',note:'第二次'},time)?.id,job.id);
 assert.equal(recentMatchingDistribution(next,{...request,amount:4},time),undefined);
 assert.equal(recentMatchingDistribution(next,request,time+86400001),undefined);
});
