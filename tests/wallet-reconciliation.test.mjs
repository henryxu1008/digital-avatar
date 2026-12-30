import assert from 'node:assert/strict';
import test from 'node:test';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {migrate} from '../server/teaching/db.ts';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';

test('full shadow report and independent snapshots never recover or post, freeze only changed histories',async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const issuer='test-school',env={SKILL_SESSION_ISSUER:issuer};
 const db=await teachingTestWallet(t);
 const redis=cmd=>{
  assert.ok(['SCAN','SSCAN','LLEN','MGET','LRANGE'].includes(cmd[0]),cmd[0]);
  return db(cmd);
 };
 const row={id:'initialize:T1',accountId:'T1',actor:'A1',kind:'initialize',units:15200,time:new Date().toISOString()};
 await db(['SET','wallet:units:T1',row.units]);
 await db(['LPUSH','account:ledger:T1',JSON.stringify(row)]);
 await db(['SET','wallet:units:T2',1]);
 const openingUnits={T2:1};
 const check=record=>reconcileWallet({env,pool,redis,openingUnits,record});
 const preview=await check(false);
 assert.deepEqual(preview.issues,[]);
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_audits')).rowCount,0);
 const snapshot=await check(true);
 assert.equal(snapshot.ok,true);
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_shadow_entries')).rowCount,1);
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_heads')).rowCount,2);
 await db(['LSET','account:ledger:T1',0,JSON.stringify({...row,actor:'A2'})]);
 const changed=await check(true);
 assert.deepEqual(changed.blockedAccounts,['T1']);
 assert.ok(changed.issues.some(i=>i.code==='history_changed'));
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_shadow_entries WHERE actor=$1',['A1'])).rowCount,1);
 assert.equal(await db(['GET','wallet:units:T1']),'15200');
});
