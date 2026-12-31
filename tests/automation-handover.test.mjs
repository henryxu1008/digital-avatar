import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {automationId,checkAutomationHandover} from '../server/automation-handover.mjs';

test('P4 automatic grant handover is read-only and requires every operator proof exactly once',async()=>{
 const id=automationId('auto:monthly:2026-12:学生端:S1');
 const actor='admin:old',key='account:grant:'+actor+':'+id;
 const entry={actor,business_id:id,account_id:'S1',delta_units:'123'};
 const proof=createHash('sha256').update(JSON.stringify([actor,'grant',['S1'],123,'自动积分'])).digest('hex');
 const redis=async ([command,cursor])=>{
  if(command==='SCAN')return cursor==='0'?['1',[]]:['0',[key,key]];
  assert.equal(command,'MGET');
  return [proof,proof];
 };
 assert.ok(await checkAutomationHandover(redis,[entry]));
 for(const entries of [[],[entry,{...entry,actor:'admin:new'}],[{...entry,delta_units:'124'}],
  [{...entry,account_id:'S2'}],[{...entry,actor:'admin:new'}]])
  assert.equal(await checkAutomationHandover(redis,entries),false);
 assert.equal(await checkAutomationHandover(async()=>['0',[]],[entry]),false);
});
