import assert from 'node:assert/strict';
import {request} from 'node:http';
import {setTimeout as wait} from 'node:timers/promises';
import {command,startWeb,until,verifyTurn} from './p6-load-market.mjs';
import {replaceRoster} from '../server/teaching/roster.ts';
import {reconcileWallet} from '../server/wallet-reconciliation.mjs';

function invoke(actorId,ref){
 return command(actorId,{action:'invoke',...ref,text:'课堂演练'});
}

export async function modelWaves({nodes,model,buyers,ref,timed}){
 const waves=[];
 for(const concurrent of [1,4,8]){
  model.reset();
  const start=model.calls.length;
  const turns=buyers.map((id,index)=>({index,turn:invoke(id,ref)}));
  await timed('model','invoke-replay-resume',concurrent,turns,async({index,turn})=>{
   const pair=index%2?[...nodes].reverse():nodes;
   const result=await pair[0].market(turn.actorId,turn);
   await verifyTurn(pair,turn,result);
  });
  assert.equal(model.calls.length-start,buyers.length);
  const wave={concurrent,turns:buyers.length,peakStreams:model.peak};
  console.log('P6_MODEL '+JSON.stringify(wave));
  waves.push(wave);
 }
 return waves;
}

// A worker drains one conversation at a time. For a separate overlap proof,
// route one request per production process. Hold the first SSE frame until
// every stream is open. This sample does not estimate dual-node throughput.
export async function streamWaves({t,nodes,context,model,buyers,ref,timed}){
 const waves=[];
 for(const expected of [4,8]){
  while(nodes.length<expected){
   const node=await startWeb(t,'W'+(nodes.length+1),context);
   nodes.push(node);
   assert.equal((await node.request('S001','/me')).status,200);
  }
  model.reset();
  const gate=model.pause(expected),start=model.calls.length;
  const turns=buyers.slice(0,expected).map(id=>invoke(id,ref));
  await timed('multi-web','overlap',expected,turns,async turn=>{
   const i=turns.indexOf(turn);
   const pair=[nodes[i],nodes[(i+1)%nodes.length]];
   const receipt=await pair[0].market(turn.actorId,turn);
   try{
    await Promise.race([gate.started,wait(30000,undefined,{ref:false}).then(()=>assert.fail('missing model stream'))]);
   }finally{if(i===0)gate.resume()}
   await verifyTurn(pair,turn,receipt);
  });
  assert.equal(model.peak,expected);
  assert.equal(model.calls.length-start,expected);
  assert.equal(new Set(model.calls.slice(start)).size,expected);
  waves.push({processes:nodes.length,turns:expected,peakStreams:model.peak});
 }
 return waves;
}

// Lose the first response before its body reaches the application. Both
// devices must converge from only the requestId saved before submitting.
async function disconnect({nodes,ref,model,env}){
 const before=model.calls.length,turn=invoke('S001',ref);
 const [a,b]=nodes;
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
 await verifyTurn(nodes,turn,receipts[0]);
 assert.equal(model.calls.length-before,1);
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

async function crashAndRecover({t,context,nodes,model,ref,pool,redis}){
 const before=model.calls.length;
 const amount=async()=>Number(await redis(['GET','wallet:units:S001']));
 const opening=await amount();
 let index;
 const {turn,receipt}=await interrupted({nodes,model,ref,pool},'S001',async()=>{
  index=nodes.findIndex(web=>web.node===model.calls.at(-1));
  assert.ok(index>=0);
  await nodes[index].reply('crash');
 });
 const [code]=await Promise.race([nodes[index].exit,wait(30000,undefined,{ref:false}).then(()=>assert.fail('crash missed'))]);
 assert.equal(code,86);
 assert.equal(opening-await amount(),40000);
 const pending=async()=>(await pool.query(`SELECT count(*)::int n FROM teaching.wallet_intents i
   LEFT JOIN teaching.wallet_confirmations c USING(iss,attempt)
   WHERE c.attempt IS NULL AND i.kind='charge'`)).rows[0].n;
 assert.equal(await pending(),1);
 const survivor=nodes[1-index];
 nodes[index]=await startWeb(t,nodes[index].node,context);
 await until(pending,n=>n===0);
 // Advance only the dead consumer's four-minute lease, never its outcome,
 // journal or dispatch flag. Recovery reads the original wallet proof.
 const {rowCount}=await pool.query(`UPDATE teaching.conversation_tasks SET lease_until=now()
  WHERE id=$1 AND status='running' AND dispatched_at IS NOT NULL`,[receipt.taskId]);
 assert.equal(rowCount,1);
 assert.deepEqual(await survivor.market('S001',turn),receipt);
 await verifyTurn([nodes[index],survivor],turn,receipt);
 assert.equal(model.calls.length-before,1);
 assert.equal(opening-await amount(),40000);
 return {exitCode:code,unconfirmedAfterCrash:1,unconfirmedAfterRestart:0,advancedLease:true};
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
 return {droppedResponseRetries:4,failure,accountRevoked:true,productWithdrawn:true};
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
