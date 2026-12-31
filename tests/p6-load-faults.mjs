import assert from 'node:assert/strict';
import {request} from 'node:http';
import {setTimeout as wait} from 'node:timers/promises';
import {command,startWeb,until,verifyTurn} from './p6-load-market.mjs';
import {stages} from './p6-load-stages.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';

function invoke(actorId,ref){
 return command(actorId,{action:'invoke',...ref,text:'课堂演练'});
}

function assertSources(model,start,members){
 if(!members)return;
 const names=members.map(worker=>worker.node);
 for(const node of model.calls.slice(start))assert.ok(names.includes(node),'Dispatch outside current worker group');
}

async function measureTurn(pair,turn,onSubmitted){
 const start=performance.now();
 const receipt=await pair[0].market(turn.actorId,turn);
 const submitMs=performance.now()-start;
 if(onSubmitted)await onSubmitted();
 const timing=await verifyTurn(pair,turn,receipt);
 return {id:receipt.taskId,submitMs,...timing};
}

export async function modelWaves({nodes,model,buyers,ref,timed,pool,workers}){
 const waves=[];
 for(const concurrent of [1,4,8]){
  model.reset();
  const start=model.calls.length,measured=[];
  const turns=buyers.map((id,index)=>({index,turn:invoke(id,ref)}));
  await timed('model','invoke-replay-resume',concurrent,turns,async({index,turn})=>{
   const pair=index%2?[...nodes].reverse():nodes;
   measured.push(await measureTurn(pair,turn));
  });
  assert.equal(model.calls.length-start,buyers.length);
  assertSources(model,start,workers?.members);
  const wave={concurrent,turns:buyers.length,peakStreams:model.peak,workers:workers?.topology(),
   stages:await stages(pool,measured,model.streamMs.slice(start))};
  console.log('P6_MODEL '+JSON.stringify(wave));
  waves.push(wave);
 }
 return waves;
}

// Hold the first SSE frame until every stream is open. In split mode the
// same two Web processes serve all stages, including scale-in to one slot.
export async function streamWaves({t,nodes,context,model,buyers,ref,timed,workers}){
 const waves=[];
 for(const expected of workers?[1,4,8,1]:[4,8]){
  if(workers)await workers.scale(expected===1?1:2,expected===1?1:expected/2);
  else while(nodes.length<expected){
   const node=await startWeb(t,'W'+(nodes.length+1),context);
   nodes.push(node);
   assert.equal((await node.request('S001','/me')).status,200);
  }
  model.reset();
  const gate=model.pause(expected),start=model.calls.length;
  const turns=buyers.slice(0,expected).map(id=>invoke(id,ref));
  const topology=workers?.topology(),members=workers?.members.slice();
  const drainInFlight=!!workers&&expected===8;
  try{
   await timed(workers?'split':'multi-web','overlap',expected,turns,async turn=>{
    const i=turns.indexOf(turn)%nodes.length;
    const pair=[nodes[i],nodes[(i+1)%nodes.length]];
    await measureTurn(pair,turn,async()=>{
     await Promise.race([gate.started,wait(30000,undefined,{ref:false}).then(()=>assert.fail('missing model stream'))]);
     if(turn===turns[0]){
      // Wait for both processes to stop claiming new work *before*
      // releasing the model. Every existing paid turn must still finish.
      if(drainInFlight)await workers.drain(gate.resume);
      else gate.resume();
     }
    });
   });
  }finally{gate.resume()}
  assert.equal(model.peak,expected);
  assert.equal(model.calls.length-start,expected);
  assertSources(model,start,members);
  const sources=model.calls.slice(start);
  assert.equal(new Set(sources).size,members?.length??expected);
  if(members)for(const member of members)assert.equal(sources.filter(n=>n===member.node).length,topology.concurrency);
  waves.push({processes:nodes.length,workers:topology,turns:expected,peakStreams:model.peak,drainInFlight});
 }
 return waves;
}

// Keep eight upstream streams in flight across a separate 500-user read
// workload. The artificial stream hold is excluded from model timings.
export async function mixedLoad({nodes,model,buyers,ref,workers},readCampus){
 const turns=buyers.map(id=>invoke(id,ref)),start=model.calls.length;
 assert.equal(turns.length,8);
 model.reset();
 const gate=model.pause(turns.length);
 let receipts,online;
 try{
  receipts=await Promise.all(turns.map((turn,i)=>nodes[i%2].market(turn.actorId,turn)));
  await Promise.race([gate.started,wait(30000,undefined,{ref:false}).then(()=>assert.fail('missing mixed streams'))]);
  online=await readCampus();
 }finally{gate.resume()}
 await Promise.all(turns.map((turn,i)=>verifyTurn(nodes,turn,receipts[i])));
 assert.equal(model.peak,8);
 assert.equal(model.calls.length-start,8);
 assertSources(model,start,workers.members);
 return {turns:8,heldStreams:model.peak,online};
}

// Expand the Web tier while the worker group stays unchanged. Stop both
// original Web nodes during inference and resume from the surviving node.
export async function webHandoff({t,nodes,context,model,buyers,ref,workers}){
 const members=workers.members.slice();
 assert.equal(nodes.length,2);
 assert.equal(members.length,1);
 const survivor=await startWeb(t,'W3',context);
 nodes.push(survivor);
 assert.equal((await survivor.request('S001','/me')).status,200);
 model.reset();
 const turn=invoke(buyers[0],ref),start=model.calls.length,gate=model.pause();
 let receipt;
 try{
  receipt=await nodes[0].market(turn.actorId,turn);
  await Promise.race([gate.started,wait(30000,undefined,{ref:false}).then(()=>assert.fail('missing Web handoff stream'))]);
  assert.deepEqual(await nodes[1].market(turn.actorId,turn),receipt);
  await Promise.all(nodes.splice(0,2).map(n=>n.stop()));
  assert.deepEqual(await survivor.market(turn.actorId,turn),receipt);
 }finally{gate.resume()}
 assert.equal(nodes.length,1);
 await verifyTurn([survivor,survivor],turn,receipt);
 assert.equal(workers.members[0],members[0]);
 assert.deepEqual(model.calls.slice(start),[members[0].node]);
 return {webs:[2,3,1],workerRestarts:0,turns:1,peakStreams:model.peak};
}

// Lose the first response before its body reaches the application. Both
// devices must converge from only the requestId saved before submitting.
async function disconnect({nodes,ref,model,env,pool,workers}){
 const before=model.calls.length,turn=invoke('S001',ref);
 const [a,b]=nodes;
 const topology=workers?.topology();
 if(workers)await workers.scale(0,0);
 await new Promise((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port:a.port,method:'POST',path:'/api/market',
   signal:AbortSignal.timeout(30000),headers:{authorization:a.client.authorization(turn.actorId),
    origin:env.PLATFORM_ORIGIN,'content-type':'application/json'}},res=>{
   res.destroy();
   resolve(res.statusCode);
  });
  req.once('error',reject);
  req.end(JSON.stringify(turn));
 }).then(status=>assert.equal(status,200));
 const receipts=await Promise.all([a,b,a,b].map(web=>web.market(turn.actorId,turn)));
 for(const receipt of receipts)assert.deepEqual(receipt,receipts[0]);
 await b.market(turn.actorId,{...turn,text:'已改变的请求'},409);
 if(workers){
  // No consumer is running. A Web-only topology can accept and replay
  // the same task, but it cannot claim a lease or debit the buyer.
  const {rows}=await pool.query(`SELECT status,lease,dispatched_at FROM teaching.conversation_tasks
   WHERE id=$1`,[receipts[0].taskId]);
  assert.deepEqual(rows,[{status:'queued',lease:null,dispatched_at:null}]);
  assert.equal(model.calls.length,before);
  await workers.scale(topology.processes,topology.concurrency);
 }
 await verifyTurn(nodes,turn,receipts[0]);
 assert.equal(model.calls.length-before,1);
 assertSources(model,before,workers?.members);
}

async function interrupted({nodes,model,ref,pool},id,inject){
 const turn=invoke(id,ref);
 const gate=model.pause();
 let receipt;
 try{
  receipt=await nodes[0].market(id,turn);
  await Promise.race([gate.started,wait(30000,undefined,{ref:false}).then(()=>assert.fail('model stream never opened'))]);
  const {rows:[task]}=await pool.query('SELECT status FROM teaching.conversation_tasks WHERE id=$1',[receipt.taskId]);
  assert.equal(task.status,'running');
  await inject(receipt);
 }finally{gate.resume()}
 return {turn,receipt};
}

async function crashAndRecover({t,context,nodes,model,ref,pool,redis,workers}){
 const before=model.calls.length;
 const amount=async()=>Number(await redis(['GET','wallet:units:S001']));
 const opening=await amount();
 const sources=workers?.members??nodes;
 let index,armed;
 const {turn,receipt}=await interrupted({nodes,model,ref,pool},'S001',async()=>{
  index=sources.findIndex(web=>web.node===model.calls.at(-1));
  assert.ok(index>=0);
  armed=await sources[index].armCrash();
 });
 const pending=async()=>(await pool.query(`SELECT count(*)::int n FROM teaching.wallet_intents i
   LEFT JOIN teaching.wallet_confirmations c USING(iss,attempt)
   WHERE c.attempt IS NULL AND i.kind='charge'`)).rows[0].n;
 assert.deepEqual(await armed.posted,{posted:true});
 try{
  assert.equal(opening-await amount(),40000);
  assert.equal(await pending(),1);
 }finally{armed.drop()}
 const [code]=await Promise.race([sources[index].exit,wait(30000,undefined,{ref:false}).then(()=>assert.fail('crash missed'))]);
 assert.equal(code,86);
 const began=performance.now(),afterCrash=await pending();
 assert.ok(afterCrash===0||afterCrash===1);
 if(workers)await workers.replace(index);
 else nodes[index]=await startWeb(t,nodes[index].node,context);
 await until(pending,n=>n===0);
 const walletRecoveryMs=Math.round(performance.now()-began);
 // Advance only the dead consumer's four-minute lease, never its outcome,
 // journal or dispatch flag. Recovery reads the original wallet proof.
 const {rowCount}=await pool.query(`UPDATE teaching.conversation_tasks SET lease_until=now()
  WHERE id=$1 AND status='running' AND dispatched_at IS NOT NULL`,[receipt.taskId]);
 assert.equal(rowCount,1);
 const survivor=workers?1:1-index;
 assert.deepEqual(await nodes[survivor].market('S001',turn),receipt);
 await verifyTurn([nodes[1-survivor],nodes[survivor]],turn,receipt);
 assert.equal(model.calls.length-before,1);
 assert.equal(opening-await amount(),40000);
 return {exitCode:code,role:workers?'worker':'web',unconfirmedAtDebit:1,
  unconfirmedAfterCrash:afterCrash,unconfirmedAfterRestart:0,walletRecoveryMs,advancedLease:true};
}

async function revoke({nodes,model,ref,pool,redis,roster},withdraw){
 const id=withdraw?'S001':'S002';
 const balance=()=>redis(['GET','wallet:units:'+id]);
 const opening=await balance(),before=model.calls.length;
 const {receipt}=await interrupted({nodes,model,ref,pool},id,async receipt=>{
  if(withdraw){
   await nodes[1].market('T001',command('T001',{action:'withdraw',...ref,expectedRevision:2}));
  }else{
   roster.revision++;
   roster.accounts.find(a=>a.id===id).enabled=false;
   await replaceRoster(pool,roster);
  }
  for(const web of nodes){
   await web.market(id,{action:'task',taskId:receipt.taskId},404);
   await web.market(id,invoke(id,ref),404);
  }
 });
 await until(async()=>(await pool.query('SELECT status FROM teaching.conversation_tasks WHERE id=$1',
  [receipt.taskId])).rows[0].status,status=>status==='revoked');
 assert.equal(await balance(),opening);
 assert.equal(model.calls.length-before,1);
}

export async function faults(options){
 await disconnect(options);
 const failure=await crashAndRecover(options);
 await revoke(options,false);
 await revoke(options,true);
 return {droppedResponseRetries:4,queuedWithoutWorker:options.workers?true:undefined,failure,accountRevoked:true,productWithdrawn:true};
}

export async function audit({pool,model,env,redis,buyers},completed,revoked){
 const {rows:[facts]}=await pool.query(`SELECT count(*)::int calls,
  count(*) FILTER (WHERE t.status='completed')::int completed,
  count(*) FILTER (WHERE t.status='revoked')::int revoked,
  count(a.task_id)::int accruals,count(m.task_id)::int answers,
  sum(a.charged_units)::int charged,sum(a.author_units)::int author,sum(a.platform_units)::int platform
  FROM teaching.market_calls k JOIN teaching.conversation_tasks t ON k.task_id=t.id
  LEFT JOIN teaching.market_accruals a USING(task_id)
  LEFT JOIN teaching.conversation_messages m ON m.task_id=t.id AND m.role='assistant'`);
 assert.deepEqual(facts,{calls:completed+revoked,completed,revoked,accruals:completed,answers:completed,
  charged:completed*40000,author:completed*32000,platform:completed*8000});
 assert.equal(model.calls.length,completed+revoked);
 let charges=0;
 for(const buyer of buyers){
  const n=await redis(['LLEN','skill:usage:'+buyer]);
  assert.equal(await redis(['GET','wallet:units:'+buyer]),String(5000000-40000*n));
  assert.equal(await redis(['GET','skill:hold:'+buyer]),null);
  charges+=n;
 }
 assert.equal(charges,completed);
 // AI accounting has a separate proof reconciler. Its 30s grace period
 // and periodic sweep still apply after a wallet journal has recovered.
 const cutoff=Date.now()+120000;
 let ai;
 do{
  ai=(await pool.query(`SELECT count(*) FILTER(WHERE state='confirmed')::int confirmed,
   count(*) FILTER(WHERE state='pending')::int pending,count(*) FILTER(WHERE state='mismatch')::int mismatch,
   sum(units) FILTER(WHERE state='confirmed')::int charged FROM teaching.ai_settlements`)).rows[0];
  if(!ai.pending)break;
  await wait(1000);
 }while(Date.now()<cutoff);
 assert.deepEqual(ai,{confirmed:completed,pending:0,mismatch:0,charged:facts.charged});
 const {issues}=await reconcileWallet({pool,env,redis});
 assert.deepEqual(issues,[]);
 return {...facts,charges,modelCalls:model.calls.length,issues:issues.length,ai};
}
