import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';
import {tokenUsageUnits} from '../shared/token-points.mjs';
import {distribution,postgresStages} from './p6-load-stages.mjs';
import {command} from './p6-load-market.mjs';
import {overlap} from './p6-multi-wire.mjs';

export const pollMs=400; // src/task-stream.ts
async function turn([a,b],actor,ref,marker){
 const body=command(actor,{action:'invoke',...ref,text:'用一句中文解释什么是水。题号 '+marker+'。'});
 const started=performance.now();
 const [receipt,retry]=await Promise.all([a.market(actor,body),b.market(actor,body)]);
 assert.deepEqual(retry,receipt);
 const {taskId}=receipt,accepted=performance.now();
 let after=0,answer='',firstVisibleMs,priorToCompletion=false,reader=b;
 for(;;){
  assert.ok(performance.now()-started<210000,'Task timeout');
  const task=await reader.market(actor,{action:'task',taskId,after});
  const elapsed=performance.now()-started;
  assert.equal(task.taskId,taskId);
  assert.equal(task.lastSeq,after+task.events.length);
  for(const event of task.events){
   assert.equal(event.seq,++after);
   if(event.kind==='delta'){
    answer+=event.text;
    if(firstVisibleMs===undefined&&answer.trim()){
     firstVisibleMs=elapsed;
     priorToCompletion=task.status!=='completed';
     // A new reader resumes at the exact cursor returned by the first Web.
     reader=a;
    }
   }
  }
  if(task.status==='completed'){
   assert.ok(firstVisibleMs>0&&task.answer?.trim());
   assert.equal(answer.trim(),task.answer.trim());
   assert.deepEqual(await b.market(actor,body),receipt);
   return {actor,taskId,marker,firstVisibleMs,priorToCompletion,completeMs:elapsed,
    submitMs:accepted-started,units:Math.round(task.points*10000)};
  }
  assert.ok(['queued','running'].includes(task.status),'Unexpected task status '+task.status);
  await wait(pollMs);
 }
}

export async function audit({pool,env,redis,buyers},turns){
 const {rows}=await pool.query(`SELECT m.task_id AS id,m.buyer_id AS buyer,a.charged_units::int AS units,
   a.author_units::int AS author,a.platform_units::int AS platform
  FROM teaching.market_calls m JOIN teaching.conversation_tasks t ON t.id=m.task_id
  JOIN teaching.market_accruals a USING(task_id)
  JOIN teaching.conversation_messages r ON r.task_id=m.task_id AND r.role='assistant'
  WHERE t.status='completed'`);
 assert.equal(rows.length,turns.length);
 const charges=new Map(turns.map(t=>[t.taskId,t]));
 assert.equal(charges.size,turns.length);
 let total=0,author=0,platform=0;
 for(const row of rows){
  const record=charges.get(row.id);
  assert.equal(row.buyer,record.actor);
  assert.equal(row.units,record.units);
  assert.equal(row.author+row.platform,row.units);
  total+=row.units;author+=row.author;platform+=row.platform;
 }
 const ids=new Set();
 for(const buyer of buyers){
  const entries=await redis(['LRANGE','skill:usage:'+buyer,0,-1]);
  let sum=0;
  for(const item of entries){
   const {marketTaskId:id,units,inputTokens,outputTokens}=JSON.parse(item);
   assert.ok(!ids.has(id),'Duplicate debit');
   const t=charges.get(id);
   assert.deepEqual([buyer,units,inputTokens,outputTokens],[t.actor,t.units,t.wire.input,t.wire.output]);
   sum+=units;ids.add(id);
  }
  assert.equal(Number(await redis(['GET','wallet:units:'+buyer])),5000000-sum);
  assert.equal(await redis(['GET','skill:hold:'+buyer]),null);
 }
 assert.equal(ids.size,turns.length);
 const [ai]=(await pool.query(`SELECT count(*)::int AS calls,count(*) FILTER(WHERE state='confirmed')::int AS confirmed,
  sum(units)::int AS charged FROM teaching.ai_settlements`)).rows;
 assert.deepEqual(ai,{calls:turns.length,confirmed:turns.length,charged:total});
 assert.deepEqual((await reconcileWallet({pool,env,redis})).issues,[]);
 return {invocations:turns.length,replays:2*turns.length,charges:ids.size,accruals:rows.length,
  chargedUnits:total,authorUnits:author,platformUnits:platform,ai,walletIssues:0};
}

export async function wave(ctx,concurrency,complete,minSamples=20){
 const {workers,buyers,nodes,ref,pool}=ctx;
 const batches=Math.ceil(minSamples/concurrency),turns=[],peaks=[];
 for(let i=0;i<batches;i++){
  const results=await Promise.allSettled(buyers.slice(0,concurrency).map((actor,k)=>{
   const marker='P6M'+String(complete.length+turns.length+k+1).padStart(4,'0');
   return turn(k%2?[nodes[1],nodes[0]]:nodes,actor,ref,marker);
  }));
  const wires=(await Promise.all(workers.members.map(w=>w.reply('samples')))).flatMap(s=>s.samples);
  console.log('P6_MULTI_BATCH '+JSON.stringify({concurrency,batch:i+1,dispatches:wires.length,
   peakStreams:overlap(wires.filter(w=>w.first&&w.done)),completed:results.filter(s=>s.status==='fulfilled').length,
   wireErrors:wires.filter(w=>w.failed).length,
   firstContentMs:wires.map(w=>w.first?Math.round(w.first-w.start):null),
   wireCompleteMs:wires.map(w=>w.done?Math.round(w.done-w.start):null)}));
  for(const r of results)if(r.status==='rejected')throw r.reason;
  assert.equal(wires.length,concurrency);
  const peak=overlap(wires);
  peaks.push(peak);
  for(const {value:t} of results){
   const wire=wires.find(w=>w.marker===t.marker);
   assert.ok(wire&&!wire.failed&&wire.first<=wire.answer&&wire.answer<=wire.done);
   assert.equal(tokenUsageUnits({inputRate:'2',outputRate:'4'},wire.input,wire.output),t.units);
   turns.push({...t,wire});
  }
 }
 complete.push(...turns);
 const series=fn=>distribution(turns.map(fn));
 const firstContent=series(t=>t.wire.first-t.wire.start),firstAnswer=series(t=>t.wire.answer-t.wire.start);
 const provider=series(t=>t.wire.done-t.wire.start),firstVisible=series(t=>t.firstVisibleMs);
 const visibleBeforeComplete=turns.filter(t=>t.priorToCompletion).length;
 const result={concurrency,batches,samples:turns.length,peakStreamsPerBatch:peaks,visibleBeforeComplete,
  inputTokens:turns.reduce((n,t)=>n+t.wire.input,0),outputTokens:turns.reduce((n,t)=>n+t.wire.output,0),
  providerFirstContent:firstContent,providerFirstAnswer:firstAnswer,providerComplete:provider,
  cachedInputTokens:turns.every(t=>t.wire.cached!==undefined)?turns.reduce((n,t)=>n+t.wire.cached,0):null,
  serverTimings:turns.every(t=>t.wire.prefillMs!==undefined)?
   {prefill:series(t=>t.wire.prefillMs),decode:series(t=>t.wire.decodeMs)}:null,
  clientSubmit:series(t=>t.submitMs),clientFirstAnswer:firstVisible,clientComplete:series(t=>t.completeMs),
  postgres:await postgresStages(pool,turns.map(t=>t.taskId)),
  limits:{firstTokenMs:3000,providerP95Ms:2000},sampleSufficient:turns.length>=20,
  firstTokenBreaches:turns.filter(t=>t.firstVisibleMs>3000||t.wire.first-t.wire.start>3000).length,
  worstFirstAnswerMs:Math.ceil(Math.max(...turns.map(t=>t.firstVisibleMs))),
  fullConcurrency:peaks.some(n=>n===concurrency),withinLocalP95:provider.p95Ms<=2000};
 console.log('P6_MULTI_WAVE '+JSON.stringify(result));
 return result;
}
