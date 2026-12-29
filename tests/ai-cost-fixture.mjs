import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {migrate} from '../server/teaching/db.ts';
import {setLimit,aiBudgets} from '../server/teaching/ai-limits.ts';
import {reconcileSettlements} from '../server/teaching/ai-settlements.ts';
import {aiReport} from '../server/teaching/studio-report.ts';
import {env,token,request} from './managed-skill-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';

const model='gpt-5.4-mini-2026-03-17';
const endpoint='https://api.openai.com/v1/chat/completions';
const cap=50000000; // USD 0.05 in nanoUSD, independent of the UTC-day policy.
const question=JSON.stringify({question:'请仅依据资料用一句话回答，验证误差持续上升时应采取什么措施？',
 sources:[{id:'D1',text:'训练过程中，若验证误差持续上升，应采用早停，避免过拟合。'}]});
const count=n=>Number.isSafeInteger(n)&&n>=0;

// Independent check against the pinned standard text price, not TokenLens.
// https://developers.openai.com/api/docs/models/gpt-5.4-mini
export function estimateFromUsage(data){
 const u=data.usage,input=u.prompt_tokens,output=u.completion_tokens;
 const cached=u.prompt_tokens_details?.cached_tokens,reasoning=u.completion_tokens_details?.reasoning_tokens;
 assert.equal(data.model,model);
 assert.equal(data.service_tier,'default');
 assert.ok([input,output,cached,reasoning].every(count)&&input>0&&output>0&&cached<=input&&reasoning<=output);
 assert.equal(input+output,u.total_tokens);
 return {input,output,cached,reasoning,estimatedNanoUSD:(input-cached)*750+cached*75+output*4500};
}

// The transport supplied by the live runner is called once at most, even on
// timeout, a second gateway instance, a continuation or an unexpected retry.
export function singleDispatch(send){
 let used=false;
 return async (url,options,preflight)=>{
  if(used)throw Error('Second supplier dispatch refused');
  assert.equal(url,endpoint);
  assert.equal(options.method,'POST');
  assert.equal(options.redirect,'error');
  const bytes=Buffer.byteLength(options.body),body=JSON.parse(options.body);
  assert.deepEqual(Object.keys(body).sort(),['max_completion_tokens','messages','model','service_tier','stream']);
  assert.equal(body.model,model);
  assert.equal(body.service_tier,'default');
  assert.equal(body.stream,false);
  assert.equal(body.messages.length,2);
  assert.equal(body.messages[0].role,'system');
  assert.equal(typeof body.messages[0].content,'string');
  assert.deepEqual(body.messages[1],{role:'user',content:question});
  const max=body.max_completion_tokens,reserve=(bytes+1024)*750+max*4500;
  assert.ok(count(max)&&max>0&&max<=4096&&reserve<=cap&&bytes<=8192);
  used=true;
  await preflight({bytes,max,reserve,model,cap,callId:options.headers['X-Client-Request-Id'],
   holdUnits:20*(Buffer.byteLength(body.messages.map(m=>m.content).join(''))+256)+40*max});
  return send(endpoint,options);
 };
}

export async function verifyCost(t,send,record=()=>{},pilot){
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const config={...env,...pilot,TEACHING_DATABASE_URL:connectionString};
 if(pilot){
  const {initializePilotDatabase}=await import('../server/pilot-isolation.mjs');
  await initializePilotDatabase(config,pool);
 }
 const db=await teachingTestWallet(t);
 const iss=env.SKILL_SESSION_ISSUER,sub='S001',wallet='wallet:units:'+sub;
 const initial=1000000;
 let attempts=0,settles=0,provider,dispatch,transportFailure;
 const guarded=singleDispatch(send);
 const budgets=async()=> (await aiBudgets(pool,iss)).rows;
 const balance=async()=>Number(await db(['GET',wallet]));
 const decision=async()=> (await pool.query('SELECT invocation_id,state,units FROM teaching.ai_settlements')).rows;
 const calls=async()=> (await pool.query('SELECT * FROM teaching.studio_provider_calls')).rows;
 const redis=async command=>{
  const result=await db(command);
  if(command[0]==='EVAL'&&command[1].includes('-- skill-settle')&&++settles===1)
   throw Error('Simulated disconnect after Redis commit');
  return result;
 };
 const make=()=>createSkillGateway({env:config,redis,teachingPool:()=>pool,
  fetcher:async(url,options)=>{
   attempts++;
   try{
    const start=Date.now();
    const res=await guarded(url,options,async info=>{
     const [row]=await calls();
     assert.equal(row.call_id,info.callId);
     assert.equal(row.outcome,'dispatched');
     assert.equal(Number(row.reserve_nano_usd),info.reserve);
     assert.equal(await balance(),initial-info.holdUnits);
     assert.equal(JSON.parse(await db(['GET','skill:hold:'+sub])).units,info.holdUnits);
     const active=await budgets();
     assert.equal(active.length,3);
     for(const r of active){
      assert.equal(r.active,1);
      assert.equal(Number(r.reserved_nano_usd),info.reserve);
      assert.equal(Number(r.remaining_nano_usd),cap-info.reserve);
     }
     dispatch=info;
     record({stage:'reserved',...info,balanceUnits:initial-info.holdUnits,matchedRules:active.map(r=>r.scope)});
    });
    const data=await res.clone().json().catch(()=>null);
    record({stage:'response',status:res.status,elapsedMs:Date.now()-start,requestId:res.headers.get('x-request-id'),
     model:data?.model,tier:data?.service_tier,input:data?.usage?.prompt_tokens,output:data?.usage?.completion_tokens,
     total:data?.usage?.total_tokens,cached:data?.usage?.prompt_tokens_details?.cached_tokens,
     reasoning:data?.usage?.completion_tokens_details?.reasoning_tokens});
    assert.equal(res.status,200);
    provider=estimateFromUsage(data);
    assert.ok(provider.estimatedNanoUSD<=dispatch.reserve);
    return res;
   }catch(error){transportFailure=error;throw error}
  }});
 const a=make(),b=make();
 t.after(()=>Promise.all([a.close(),b.close()]));
 // Exercise the real managed catalog with a disposable placeholder. No API
 // credential reaches a container, account configuration, report or fixture.
 const admin=body=>a(request('管理端','A001',body,['models:manage','skills:manage']));
 assert.equal((await admin({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:randomUUID()})).status,200);
 const models=[{id:9,provider:'OpenAI',name:model,inputRate:'2',outputRate:'4'}];
 assert.equal((await admin({action:'platform-model-sync',models})).body.count,1);
 await db(['SET',wallet,initial]);
 const id=randomUUID();
 const ask=(gateway,key=id)=>gateway({method:'POST',headers:{authorization:'Bearer '+token('学生端',sub,[],[1])},
  body:{action:'course-ai-chat',id:key,courseId:1,modelId:9,revision:1,input:question}});
 const school={scope:'school',subject:'*'};
 await setLimit(pool,iss,{...school,dailyNanoUSD:0});
 assert.equal((await ask(a,randomUUID())).status,429);
 assert.equal(attempts,0);
 assert.equal(await balance(),initial);
 for(const target of [school,{scope:'course',subject:'1'},{scope:'account',subject:sub}])
  await setLimit(pool,iss,{...target,dailyNanoUSD:cap,concurrency:1,dailyCalls:3});
 const lost=await ask(a);
 if(transportFailure)throw transportFailure;
 assert.ok(lost.status>=400&&provider&&dispatch,'Expected a committed debit with the reply lost');
 const {input,output,cached,reasoning,estimatedNanoUSD}=provider;
 const units=20*input+40*output;
 const [pending]=await decision();
 assert.equal(pending.state,'pending');
 assert.equal(Number(pending.units),units);
 assert.equal(await balance(),initial-units);
 assert.equal(await db(['GET','skill:hold:'+sub]),null);
 const proofTTL=await db(['TTL','ai:proof:'+pending.invocation_id]);
 assert.ok(proofTTL>0&&proofTTL<=604800);
 record({stage:'lost',invocationId:pending.invocation_id,state:pending.state,units,balanceUnits:initial-units,proofTTL});
 // Age only this disposable intent. Use the actual reconciliation code with
 // read-only proof lookup, no retry of the charge or inference.
 await pool.query("UPDATE teaching.ai_settlements SET updated_at=now()-interval '1 minute' WHERE invocation_id=$1",[pending.invocation_id]);
 await reconcileSettlements(pool,iss,db);
 assert.deepEqual(await decision(),[{...pending,state:'confirmed'}]);
 const replay=await ask(b);
 assert.equal(replay.status,200);
 assert.equal(replay.body.inputTokens,input);
 assert.equal(replay.body.outputTokens,output);
 assert.equal(replay.body.points,units/10000);
 for(const key of ['skill:usage','skill:usage:'+sub]){
  const entries=await db(['LRANGE',key,0,-1]);
  assert.equal(entries.length,1);
  const entry=JSON.parse(entries[0]);
  assert.deepEqual([entry.aiInvocation,entry.inputTokens,entry.outputTokens,entry.units],[pending.invocation_id,input,output,units]);
 }
 const ledger=await calls();
 assert.equal(ledger.length,1);
 const [row]=ledger;
 assert.equal(row.invocation_id,pending.invocation_id);
 assert.equal(row.receipt_confirmed,true);
 assert.equal(row.pricing,'estimated');
 assert.equal(row.price_version,model+'/standard-text-v1');
 assert.deepEqual([row.input_tokens,row.output_tokens,row.cached_tokens,row.reasoning_tokens,row.cost_nano_usd],
  [input,output,cached,reasoning,estimatedNanoUSD].map(String));
 const report=await aiReport(pool,iss);
 assert.equal(report.rows.length,1);
 assert.equal(Number(report.rows[0].confirmed_units),units);
 assert.equal(Math.round(Number(report.rows[0].estimated_usd)*1e9),estimatedNanoUSD);
 const after=await budgets();
 for(const r of after){
  assert.equal(r.active,0);
  assert.equal(r.reserved_nano_usd,'0');
  assert.equal(Number(r.estimated_nano_usd),estimatedNanoUSD);
  assert.equal(Number(r.remaining_nano_usd),cap-estimatedNanoUSD);
 }
 // One nanoUSD below the threshold for another identical reservation.
 await setLimit(pool,iss,{...school,dailyNanoUSD:dispatch.reserve+estimatedNanoUSD-1});
 assert.equal((await ask(b,randomUUID())).status,429);
 assert.equal(await balance(),initial-units);
 assert.equal(attempts,1);
 assert.equal(settles,1);
 assert.equal((await calls()).length,1);
 record({stage:'confirmed',...provider,priceVersion:row.price_version,units,points:units/10000,attempts,settles,
  beforeUnits:initial,afterUnits:initial-units,returnedUnits:dispatch.holdUnits-units,
  releasedNanoUSD:dispatch.reserve-estimatedNanoUSD,remainingNanoUSD:cap-estimatedNanoUSD,
  decision:'confirmed',replayStatus:replay.status,blockedBeforeAndAfter:2,invoiceNanoUSD:null});
 return {pool,connectionString};
}
