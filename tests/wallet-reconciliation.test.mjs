import assert from 'node:assert/strict';
import test from 'node:test';
import {Pool} from 'pg';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';
import {migrate} from '../server/teaching/db.ts';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';

test('full shadow report and independent snapshots never recover or post, freeze only changed histories',async t=>{
 let audit;
 t.after(()=>audit?.end());
 const {pool,connectionString}=await teachingDatabase(t);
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
 // Start with the P4 role. The same restricted connection must be able to
 // preview and record without web grants or access to conversation content.
 await pool.query(`CREATE ROLE wallet_auditor NOLOGIN;
  GRANT USAGE ON SCHEMA teaching TO wallet_auditor;
  GRANT SELECT ON teaching.courses,teaching.wallet_heads,teaching.wallet_entries,
   teaching.wallet_intents,teaching.wallet_confirmations TO wallet_auditor`);
 audit=new Pool({connectionString,options:'-c role=wallet_auditor',max:1});
 const check=record=>reconcileWallet({env,pool:audit,redis,openingUnits,record});
 const denied=e=>e.code==='42501';
 await assert.rejects(check(false),denied);
 await pool.query(`
  GRANT SELECT(iss,attempt,task_id,owner_id,author_units,charged_units,platform_units,commission_units)
   ON teaching.market_accruals TO wallet_auditor;
  GRANT SELECT(iss,task_id,product_id,version,buyer_id) ON teaching.market_calls TO wallet_auditor;
  GRANT SELECT(iss,id,owner_id) ON teaching.market_products TO wallet_auditor;
  GRANT SELECT(iss,product_id,version,spec) ON teaching.market_versions TO wallet_auditor;
  GRANT SELECT(iss,id,author_id,status,points) ON teaching.conversation_tasks TO wallet_auditor;
  GRANT SELECT(iss,id,owner_id,product_id,version,line_count,units) ON teaching.market_settlements TO wallet_auditor;
  GRANT SELECT(iss,batch,approved) ON teaching.market_settlement_decisions TO wallet_auditor;
  GRANT SELECT(iss,batch,charge) ON teaching.market_settlement_claims TO wallet_auditor;
  GRANT SELECT(iss,batch,attempt) ON teaching.market_settlement_payments TO wallet_auditor`);
 await assert.rejects(audit.query('SELECT * FROM teaching.market_settlement_lines'),denied);
 await assert.rejects(audit.query('SELECT * FROM teaching.conversation_tasks'),denied);
 const preview=await check(false);
 assert.deepEqual(preview.issues,[]);
 assert.equal((await pool.query('SELECT * FROM teaching.wallet_audits')).rowCount,0);
 await assert.rejects(check(true),denied);
 await pool.query(`GRANT SELECT,INSERT ON teaching.wallet_audits,teaching.wallet_shadow_entries TO wallet_auditor;
  GRANT INSERT ON teaching.wallet_heads TO wallet_auditor`);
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
