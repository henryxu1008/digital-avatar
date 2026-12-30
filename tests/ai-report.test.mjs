import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,rmdir,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {migrate} from '../server/teaching/db.ts';
import {aiHealth,aiOpenWork,aiReport,studioCalls,studioReport} from '../server/teaching/studio-report.ts';
import {studioWorkAccess} from '../server/teaching/exit-access.ts';
import {teachingDatabase} from './teaching-postgres.mjs';

const issuer='report-school',other='another-school',batch='b'.repeat(64),account='a'.repeat(64);
const request=id=>createHash('sha256').update(id).digest('hex');

test('AI report counts attempts, reservations and wallet decisions independently',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const cli=(iss,...args)=>promisify(execFile)(process.execPath,
  ['--experimental-strip-types','server/teaching/manage.ts',...args],
  {env:{...process.env,TEACHING_DATABASE_URL:connectionString,SKILL_SESSION_ISSUER:iss}});
 async function attempt({id=randomUUID(),iss=issuer,channel='studio',phase='generation',ordinal=1,
  kind='自测题',model='mini',outcome='validated',pricing='estimated',cost=10000000,reserve=100000000,
  lease=null,age=0,confirmed=false}={}){
  const priced=pricing==='estimated';
  await pool.query(`INSERT INTO teaching.studio_provider_calls (
   call_id,invocation_id,iss,channel,batch_key,account_key,course_id,model_id,revision,kind,step,
   provider,model,phase,ordinal,outcome,pricing,cost_nano_usd,price_version,reserve_nano_usd,
   lease_until,started_at,receipt_confirmed,issues)
   VALUES ($1,$2,$3,$4,$5,$6,42,9,1,$7,1,'openai',$8,$9,$10,$11,$12,$13,$14,$15,
    now()+$16::interval,now()-$17::interval,$18,ARRAY['private-text'])`,
  [randomUUID(),id,iss,channel,batch,account,channel==='studio'?kind:channel,
   model,phase,ordinal,outcome,pricing,priced?cost:null,priced?'test-v1':null,reserve,lease,age+' hours',confirmed]);
  return id;
 }
 async function settle(id,state,iss=issuer){
  await pool.query(`INSERT INTO teaching.ai_settlements (invocation_id,iss,request_key,units,state)
   VALUES ($1,$2,$3,12500,$4)`,[id,iss,request(id),state]);
 }
 const id=await attempt({confirmed:true});
 await attempt({id,phase:'repair',cost:5000000,confirmed:true});
 await attempt({id,phase:'review',model:'judge',cost:9000000,confirmed:true});
 await settle(id,'confirmed');
 // Equal unit amounts from two different invocations must both count.
 const doc={id:await attempt({kind:'课件PPT',outcome:'rejected',confirmed:true}),kind:'课件PPT',phase:'continuation',confirmed:true};
 await attempt({...doc,ordinal:2,cost:6000000});
 await attempt({...doc,ordinal:3,cost:7000000});
 await settle(doc.id,'confirmed');
 await attempt({model:'legacy'});
 const pending=await attempt({channel:'course'});
 await attempt({channel:'course',id:pending,phase:'continuation'});
 await settle(pending,'pending');
 await settle(await attempt({channel:'course'}),'mismatch');
 await settle(await attempt({channel:'media'}),'declined');
 const free=await attempt({channel:'memory'});
 await settle(free,'pending',other);
 const chat={channel:'chat',pricing:'unknown',outcome:'dispatched'};
 await attempt({...chat,lease:'5 minutes',reserve:30000000});
 await attempt({...chat,lease:'-1 minute',reserve:20000000});
 await attempt({...chat,outcome:'network',reserve:5000000});
 await attempt({channel:'chat',pricing:'unpriced',reserve:null});
 await attempt({...chat,age:26});
 await attempt({...chat,age:200});
 await attempt({...chat,iss:other,model:'other-model'});
 await pool.query(`INSERT INTO teaching.ai_denials (iss,reason,created_at)
  VALUES ($1,'limit',now()),($1,'limit',now()-interval '26 hours'),($2,'limit',now())`,[issuer,other]);

 const health={active:1,stale:1,unknown:2,unpriced:1,unconfirmed:3,blocked:1};
 assert.deepEqual(await aiHealth(pool,issuer),health);
 const report=await aiReport(pool,issuer,{days:1});
 assert.deepEqual(report.health24h,health);
 assert.equal(report.blocked,1);
 const row=(channel,model='mini')=>report.rows.find(r=>r.channel===channel&&r.model===model);
 const studio=row('studio');
 assert.deepEqual([studio.attempts,studio.repairs,studio.continuations,studio.failed_attempts],[5,1,2,1]);
 assert.deepEqual([studio.estimated_usd,studio.failed_usd,studio.reserved_usd],['0.038000000','0.010000000',null]);
 assert.deepEqual([studio.confirmed,studio.confirmed_units,studio.confirmed_points],[2,'25000','2.5000']);
 const judge=row('studio','judge');
 assert.deepEqual([judge.reviews,judge.estimated_usd,judge.confirmed,judge.confirmed_units],[1,'0.009000000',0,null]);
 const course=row('course');
 assert.deepEqual([course.attempts,course.pending,course.mismatch,course.unconfirmed,course.confirmed_units],[3,1,1,2,null]);
 assert.equal(row('media').declined,1);
 assert.equal(row('memory').unconfirmed,0);
 const c=row('chat');
 assert.deepEqual([c.attempts,c.active,c.stale,c.unknown_usage,c.unpriced,c.failed_attempts],[4,1,1,3,1,1]);
 assert.deepEqual([c.estimated_usd,c.reserved_usd],[null,'0.055000000']);
 assert.equal((await studioCalls(pool,issuer,batch)).rows.length,7);
 assert.equal((await studioReport(pool,issuer)).rows.reduce((n,r)=>n+r.attempts,0),7);
 const longer=await aiReport(pool,issuer);
 assert.equal(longer.blocked,2);
 assert.deepEqual(longer.health24h,health);
 assert.equal(longer.rows.find(r=>r.channel==='chat').attempts,5);
 await assert.rejects(aiHealth(pool,''),/scope/);
 await assert.rejects(aiReport(pool,' '),/scope/);
 await assert.rejects(aiReport(pool,issuer,{days:366}),/scope/);

 const out=await cli(issuer,'ai-report','--days','1');
 assert.deepEqual(JSON.parse(out.stdout),report);
 await pool.query("UPDATE teaching.studio_provider_calls SET provider_request_id='req_evidence_1' WHERE invocation_id=$1 AND phase='generation'",[pending]);
 const detail=await cli(issuer,'ai-report','--days','1','--exceptions');
 const exceptions=JSON.parse(detail.stdout).rows;
 assert.equal(exceptions.length,8);
 assert.equal(exceptions.filter(r=>r.invocation_id===doc.id).length,1);
 const continuation=exceptions.find(r=>r.invocation_id===doc.id);
 assert.equal(continuation.estimated_usd,'0.023000000');
 assert.equal(continuation.call_ids.length,3);
 assert.ok(!exceptions.some(r=>r.invocation_id===id));
 assert.equal(exceptions.find(r=>r.invocation_id===pending).state,'pending');
 assert.equal(exceptions.find(r=>r.invocation_id===pending).call_ids.length,2);
 const disputed=exceptions.find(r=>r.invocation_id===pending);
 const proofs=(await pool.query('SELECT call_id,provider_request_id FROM teaching.studio_provider_calls WHERE invocation_id=$1',[pending])).rows;
 assert.ok(proofs.some(r=>r.provider_request_id==='req_evidence_1'));
 assert.deepEqual(disputed.provider_request_ids,disputed.call_ids.map(id=>proofs.find(r=>r.call_id===id).provider_request_id));
 assert.ok(!out.stdout.includes('provider_request_ids'));
 assert.ok(!exceptions.some(r=>r.invocation_id===free));
 for(const secret of [account,batch,request(id),'request_key','account_key','private-text','other-model',connectionString])
  assert.ok(!(out.stdout+detail.stdout).includes(secret));
 await assert.rejects(cli('','ai-report'),/SKILL_SESSION_ISSUER/);
 await assert.rejects(cli(issuer,'ai-report','--issuer',other),/AI report failed/);

 await t.test('open work locates only unresolved invocations across all years on a bounded read-only page',async()=>{
  const iss='old-school',old={iss,age:400*24};
  const ids=[];
  for(let i=0;i<50;i++)ids.push(await attempt(old));
  const document={...old,kind:'课件PPT'};
  const mixed=await attempt({...document,outcome:'received'});
  await attempt({...document,id:mixed,phase:'continuation',outcome:'dispatched',lease:'5 minutes'});
  await settle(mixed,'mismatch',iss);
  // An unmatched wallet decision must not borrow details from another school.
  const orphan=await attempt({iss:other});
  await settle(orphan,'pending',iss);
  ids.push(mixed,orphan);
  await settle(await attempt(old),'declined',iss);
  await settle(await attempt({...old,confirmed:true}),'confirmed',iss);
  await attempt({...old,outcome:'rejected'});
  await pool.query("UPDATE teaching.ai_settlements SET created_at=now()-interval '400 days' WHERE iss=$1",[iss]);
  assert.deepEqual((await aiReport(pool,iss,{days:365,exceptions:true})).rows,[]);
  const run=(...args)=>cli(iss,'ai-report','--open-work',...args);
  const page=JSON.parse((await run()).stdout);
  assert.equal(page.rows.length,50);
  assert.equal(page.nextAfter,page.rows.at(-1).invocation_id);
  const last=JSON.parse((await run('--after',page.nextAfter)).stdout);
  assert.equal(last.nextAfter,null);
  const all=[...page.rows,...last.rows];
  assert.deepEqual(all.map(r=>r.invocation_id),ids.sort());
  assert.equal(all.find(r=>r.invocation_id===mixed).studio_batch,batch);
  assert.equal(all.find(r=>r.invocation_id===orphan).call_id,null);
  assert.equal(all.filter(r=>r.unconfirmed&&r.state===null).length,50);
  const health=await aiHealth(pool,iss,true);
  for(const key of ['active','stale','unconfirmed','pending','mismatch'])
   assert.equal(all.reduce((n,r)=>n+Number(r[key]??(r.state===key)),0),health[key]);
  for(const secret of [account,'account_key','request_key','units','private-text',connectionString])
   assert.ok(!JSON.stringify(all).includes(secret));
  for(const args of [['--days','1'],['--exceptions'],['--after','invalid']])
   await assert.rejects(run(...args),/AI report failed/);
  await assert.rejects(cli(iss,'ai-report','--after',page.nextAfter),/AI report failed/);
  const client=await pool.connect();
  try{
   await client.query(`CREATE ROLE open_report; CREATE ROLE open_monitor;
    GRANT USAGE ON SCHEMA teaching TO open_report,open_monitor;
    GRANT SELECT ON teaching.ai_settlements,teaching.studio_provider_calls TO open_report`);
   for(const [table,columns] of Object.entries(studioWorkAccess))
    await client.query('GRANT SELECT ('+columns.join(',')+') ON '+table+' TO open_monitor');
   await client.query('BEGIN READ ONLY; SET LOCAL ROLE open_report');
   assert.deepEqual(JSON.parse(JSON.stringify(await aiOpenWork(client,iss))),page);
   await client.query('SET LOCAL ROLE open_monitor');
   await assert.rejects(aiOpenWork(client,iss),{code:'42501'});
  }finally{
   await client.query('ROLLBACK');
   client.release();
  }
 });

 await t.test('ai-limit reads just one scoped server file and never prints account subjects',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ai-report-'));
  const file=join(dir,'rule.json');
  t.after(async()=>{await unlink(file);await rmdir(dir)});
  const rule={scope:'account',subject:'secret-student'};
  await writeFile(file,JSON.stringify({...rule,dailyCalls:100,concurrency:2}),{mode:0o600});
  await assert.rejects(cli('','ai-limit',file),/SKILL_SESSION_ISSUER/);
  const result=await cli(issuer,'ai-limit',file);
  assert.deepEqual(JSON.parse(result.stdout),{updated:true});
  const {rows}=await pool.query('SELECT iss,subject,daily_calls,concurrency FROM teaching.ai_limits');
  assert.equal(rows.length,1);
  assert.deepEqual([rows[0].iss,rows[0].daily_calls,rows[0].concurrency],[issuer,100,2]);
  assert.notEqual(rows[0].subject,rule.subject);
  await writeFile(file,JSON.stringify({...rule,iss:other,remove:true}));
  await assert.rejects(cli(issuer,'ai-limit',file),/AI limit update failed/);
  await writeFile(file,'{"subject":"secret-student" malformed');
  await assert.rejects(cli(issuer,'ai-limit',file),err=>!err.stderr.includes(rule.subject)&&err.code===1);
  assert.equal((await pool.query('SELECT 1 FROM teaching.ai_limits')).rowCount,1);
  await writeFile(file,JSON.stringify({...rule,remove:true}));
  await cli(issuer,'ai-limit',file);
  assert.equal((await pool.query('SELECT 1 FROM teaching.ai_limits')).rowCount,0);
 });
});
