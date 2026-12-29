import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rmdir,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {compareOpenAIStatement} from '../server/teaching/ai-statement.ts';
import {migrate} from '../server/teaching/db.ts';
import {databaseCheckpoint,verifyCheckpoint} from '../server/teaching/recovery.ts';
import {providerMeter} from '../server/teaching/studio-cost.ts';
import {teachingDatabase} from './teaching-postgres.mjs';

const issuer='school-a',project='proj_school_a',day='2025-06-09',model='gpt-5.4-mini-2026-03-17';
const row={model,requests:1,input:369,cached:0,output:40};
const bill={issuer,project,day,provider:'openai',complete:true,exclusive:true,currency:'USD',
 spendNanoUSD:'456750',usage:[row]};

test('require a complete, exclusive, uniquely scoped statement before consulting the ledger',async()=>{
 for(const change of [{issuer:'school-b'},{project:'proj_b'},{day:'2025-06-10'},{currency:'EUR'},
  {exclusive:false},{complete:false},{provider:'other'},{spendNanoUSD:null},{spendNanoUSD:1.1},
  {spendNanoUSD:'-1'},{usage:[]},{usage:[row,row]},{usage:[row,{...row,model:'gpt-5.4-mini'}]},
  {usage:[{...row,cached:370}]},{usage:[{...row,model:'unknown'}]},{usage:[{...row,model:'gpt-5.4-mini'}]}]){
  await assert.rejects(compareOpenAIStatement(null,issuer,project,day,{...bill,...change}),
   error=>!(error instanceof TypeError));
 }
 const today=new Date().toISOString().slice(0,10);
 await assert.rejects(compareOpenAIStatement(null,issuer,project,today,{...bill,day:today}),/closed UTC day/);
});

test('compare UTC Usage and Spend against all priced dispatches without settling a wallet or writing to the ledger',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await pool.query("SET TIME ZONE 'America/New_York'");
 const compare=changes=>compareOpenAIStatement(pool,issuer,project,day,{...bill,...changes});
 const missing=await compare();
 assert.ok(missing.issues.includes('no-ledger'));
 assert.equal(missing.estimatedNanoUSD,null);
 async function add({iss=issuer,at=day+'T00:00:00Z',until=at,requested=model,
  phase='generation',observation={},historical=false}={}){
  const scope={iss,sub:'S001',courseId:1,batchKey:'b'.repeat(64),step:1,channel:'course',kind:'course'};
  const meter=providerMeter(pool,scope,randomUUID(),1);
  await meter.start({provider:'openai',model:requested,phase,payloadBytes:1600,maxOutputTokens:128});
  if(observation)await meter.observe({outcome:'received',model,tier:'default',input:369,output:40,cached:0,...observation});
  await pool.query(`UPDATE teaching.studio_provider_calls SET started_at=$2,responded_at=$3,
   lease_until=$2::timestamptz+interval '2 minutes',
   price_version=CASE WHEN $4 THEN 'old' ELSE price_version END WHERE call_id=$1`,
   [meter.callId,at,observation?until:null,historical]);
 }
 await add({iss:'school-b'});
 await add({at:'2025-06-08T23:59:59Z'});
 await add({at:'2025-06-10T00:00:00Z'});
 await add({requested:'gpt-5.4-mini'});
 const checkpoint=await databaseCheckpoint(pool);
 const good=await compare();
 assert.equal(good.totalsMatch,true);
 assert.equal(good.paymentVerified,false);
 assert.equal(good.sourceVerified,false);
 assert.equal(good.projectBindingVerified,false);
 assert.equal(good.deltaNanoUSD,'0');
 assert.equal(good.estimatedNanoUSD,'456750');
 for(const [field,value] of [['input',370],['output',39],['cached',1],['requests',2]]){
  const mismatch=await compare({usage:[{...row,[field]:value}]});
  assert.equal(mismatch.totalsMatch,false);
  assert.deepEqual(mismatch.issues,['usage']);
  assert.deepEqual(mismatch.models[0].differences,[field]);
  assert.deepEqual(mismatch.models[0].delta,{[field]:String(value-row[field])});
 }
 assert.ok((await compare({usage:[{...row,model:'gpt-5.4-2026-03-05'}]})).issues.includes('model-coverage'));
 const dir=await mkdtemp(join(tmpdir(),'statement-')),file=join(dir,'daily.json');
 t.after(async()=>{await unlink(file);await rmdir(dir)});
 const reader=new URL(connectionString);
 reader.username='statement_reader';
 reader.password=randomUUID();
 await pool.query(`CREATE ROLE statement_reader LOGIN PASSWORD '${reader.password}';
  GRANT USAGE ON SCHEMA teaching TO statement_reader;
  GRANT SELECT ON teaching.studio_provider_calls TO statement_reader`);
 // A read-only report cannot change business data or grants. Take its
 // baseline after provisioning the reporting account, and prove that the
 // previous checkpoint detected precisely that access change.
 const authorized=await databaseCheckpoint(pool);
 assert.notEqual(authorized.access,checkpoint.access);
 assert.deepEqual(authorized,{...checkpoint,access:authorized.access});
 await assert.rejects(verifyCheckpoint(pool,checkpoint),/checkpoint mismatch/);
 const cli=(...extra)=>promisify(execFile)(process.execPath,
  ['--experimental-strip-types','server/teaching/manage.ts','ai-report','--statement',file,'--project',project,'--utc-day',day,...extra],
  {env:{...process.env,TEACHING_DATABASE_URL:reader.href,SKILL_SESSION_ISSUER:issuer}});
 await writeFile(file,JSON.stringify(bill));
 const {stdout}=await cli();
 assert.deepEqual(JSON.parse(stdout),good);
 assert.doesNotMatch(stdout,/school-a|proj_school_a|S001/);
 await assert.rejects(cli('--budgets'),/AI report failed/);
 await writeFile(file,JSON.stringify({...bill,spendNanoUSD:'456749'}));
 await assert.rejects(cli(),e=>e.code===2&&JSON.parse(e.stdout).deltaNanoUSD==='-1');
 await writeFile(file,JSON.stringify({...bill,project:'private-other-project'}));
 await assert.rejects(cli(),e=>e.code===1&&!e.stderr.includes('private-other-project'));
 await verifyCheckpoint(pool,authorized);

 await add({phase:'repair',at:day+'T23:59:59.999Z',observation:{input:100,cached:20,output:50}});
 const stale=await compare();
 assert.deepEqual(stale.issues,['usage','spend']);
 assert.equal(stale.deltaNanoUSD,'-286500');
 const combined={usage:[{model,requests:2,input:469,cached:20,output:90}],spendNanoUSD:'743250'};
 assert.equal((await compare(combined)).totalsMatch,true);
 const held=async options=>{
  await add(options);
  const result=await compare(combined);
  assert.equal(result.totalsMatch,false);
  assert.deepEqual(result.models,[]);
  assert.equal(result.estimatedNanoUSD,null);
  assert.equal(result.deltaNanoUSD,null);
  assert.deepEqual(result.issues,['incomplete-ledger']);
  await pool.query("DELETE FROM teaching.studio_provider_calls WHERE iss=$1 AND started_at=$2",[issuer,options.at]);
  assert.equal((await compare(combined)).totalsMatch,true);
 };
 await held({at:day+'T08:00:00Z',observation:null});
 await held({at:day+'T08:01:00Z',observation:{tier:'flex'}});
 await held({at:day+'T08:02:00Z',historical:true});
 await held({at:day+'T08:03:00Z',until:day+'T08:02:59Z'});
 await held({at:'2025-06-08T23:59:57Z',observation:null});
 await held({at:day+'T23:59:58Z',until:'2025-06-10T00:00:00Z'});
 await held({at:'2025-06-08T23:59:58Z',until:day+'T00:00:01Z'});
});
