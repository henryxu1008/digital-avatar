import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {capacityTarget,meetsDuration,runCapacity} from './pilot-capacity-run.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';

test('capacity CLI keeps the original workload and rejects invalid targets before setup',async()=>{
 const {students,teachers,levels,rounds,p95Ms}=capacityTarget([]);
 assert.deepEqual([students,teachers,levels,rounds,p95Ms],[96,8,[1,8,16,32],1,null]);
 let opened=false;
 for(const argv of [['--url=http://example.invalid'],['--database=existing'],['--students=0'],
  ['--students=257'],['--students=2','--teachers=3'],['--students=3','--levels=4'],
  ['--levels=4,4'],['--levels=8,4'],['--levels=65'],['--rounds=1','--rounds=2'],
  ['--rounds=1.5'],['--p95-ms=0'],['--min-duration-seconds=301']]){
  await assert.rejects(runCapacity(()=>{opened=true},argv));
 }
 assert.equal(opened,false);
});

test('both the duration and complete round count are lower bounds',()=>{
 const target=capacityTarget(['--rounds=3','--min-duration-seconds=60']);
 assert.equal(meetsDuration(target,{rounds:2,measuredMs:61_000}),false);
 assert.equal(meetsDuration(target,{rounds:3,measuredMs:59_999.999}),false);
 assert.equal(meetsDuration(target,{rounds:4,measuredMs:60_000}),true);
});

test('capacity gate rejects a slow group, failed request or inconsistent result in an isolated class',async t=>{
 const service=await teachingTestServer(t,{browser:false});
 const args=['--students=2','--teachers=1','--levels=2'];
 const reports=[];
 t.mock.method(console,'log',line=>{
  if(typeof line==='string'&&line.startsWith('PILOT_REPORT '))reports.push(JSON.parse(line.slice('PILOT_REPORT '.length)));
 });
 const sample=await runCapacity(service,args);
 assert.equal(sample.status,'measured');
 const accepted=await runCapacity(service,[...args,'--rounds=2','--p95-ms=60000']);
 assert.equal(accepted.status,'passed');
 const {rounds,requests,errors,verifiedGrades,receipts,events}=accepted.observed;
 assert.deepEqual([rounds,requests,errors,verifiedGrades,receipts,events],[2,36,0,4,12,12]);
 for(const fault of ['slow','unavailable','mismatch']){
  const request=async(actor,path,options)=>{
   if(fault==='slow'&&path.endsWith('/grades'))await delay(10);
   if(fault==='unavailable'&&path.endsWith('/submissions'))return {status:503};
   const result=await service.request(actor,path,options);
   if(fault==='mismatch'&&result.data.status==='已发布')result.data.score+=1;
   return result;
  };
  await assert.rejects(runCapacity({...service,request},[...args,'--p95-ms='+(fault==='slow'?1:60000)]));
  const report=reports.at(-1);
  assert.equal(report.status,'failed');
  if(fault==='slow')assert.ok(report.observed.p95Breaches>0&&report.observed.verifiedGrades===2);
  if(fault==='unavailable')assert.equal(report.failedPhase.operation,'submit');
  if(fault==='mismatch')assert.equal(report.observed.inconsistencies,2);
 }
});
