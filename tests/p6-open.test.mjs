// Two Web processes, two consumers, no shared filesystem. Every durable read
// goes through PostgreSQL / Redis, apart from the explicitly read-only import.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {request} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as wait} from 'node:timers/promises';
import {teachingDatabase} from './teaching-postgres.mjs';
import {loadRedis} from './p6-load-redis.mjs';
import {experimentSnapshot} from './teaching-test-server.mjs';
import {modelServer,startWeb,workerGroup,publish,command,until} from './p6-load-market.mjs';
import {audit} from './p6-load-faults.mjs';
import {migrate,inTransaction} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {projection,head} from '../server/teaching/market-publication.ts';
import {createPublicationCopies} from '../server/publication-copies.mjs';
import {createMarketGateway} from '../server/market-gateway.mjs';
import {importMarketOpen} from '../server/market-open-postgres.mjs';
import {digest} from '../server/teaching/digest.ts';
import {initializeShared} from '../server/shared-import.mjs';
import {closeShared} from '../server/shared-state.mjs';

const buyer='S001';
const grantCommand=ref=>command(buyer,{action:'open-grant',...ref,name:'课堂应用',limit:1,consent:true});
const invoke=(requestId=randomUUID())=>({requestId,text:'课堂练习',version:1});
function api(web,ref,value){
 const path=`http://127.0.0.1:${web.port}/api/v1/`,product=path+'products/'+ref.id;
 const authorization='Bearer '+value;
 async function call(url,payload,headers={authorization}){
  const response=await fetch(url,{method:payload?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(30000),
   headers:{...headers,'content-type':'application/json'},body:payload&&JSON.stringify(payload)});
  return {code:response.status,...await response.json()};
 }
 return {
  submit:payload=>call(product+'/chat',payload),
  read:(id,cursor='')=>call(product+'/tasks/'+id+cursor),
  usage:()=>call(path+'usage'),
  hook:(grant,{requestId,...data})=>{
   const time=Date.now(),secret=createHash('sha256').update(value).digest('hex');
   const signature=createHmac('sha256',secret).update(time+'.'+requestId+'.'+JSON.stringify(data)).digest('hex');
   return call(path+'inbound/'+grant.ref,data,{'X-Timestamp':String(time),'X-Event-ID':requestId,'X-Signature':signature});
  },
  disconnect:payload=>new Promise((resolve,reject)=>{
   const req=request(product+'/chat',{method:'POST',headers:{authorization,'content-type':'application/json'},
    signal:AbortSignal.timeout(30000)},res=>{res.destroy();resolve(res.statusCode)});
   req.once('error',reject);
   req.end(JSON.stringify(payload));
  })
 };
}

async function legacy(t,pool,env,ref){
 const issuer=env.SKILL_SESSION_ISSUER,dir=await mkdtemp(join(tmpdir(),'p6-open-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const local={...env,PLATFORM_SHARED_STATE:'local',SERVICE_SHARING_DB:join(dir,'legacy.sqlite')};
 const p=projection((await pool.query(head+' WHERE p.iss=$1 AND p.id=$2',[issuer,ref.id])).rows[0]);
 const copies=createPublicationCopies(local);
 const gateway=createMarketGateway({env:local,copies,market:async()=>({item:p})});
 const actor={iss:issuer,sub:buyer,role:'学生端'},payload=invoke();
 let grant,value;
 try{
  for(const target of ['share','open'])await copies.deliver(target,p);
  ({grant,value}=await gateway.manage(actor,grantCommand(ref)));
 }finally{gateway.close();copies.close()}
 // A legacy SQLite reservation may have survived an interrupted handoff
 // without a task id. Its business key must remain usable at full quota.
 const source=new DatabaseSync(local.SERVICE_SHARING_DB);
 try{
  source.prepare(`INSERT INTO market_open_events
   (issuer,buyer,request_id,ref,fingerprint,market_request,created_at) VALUES(?,?,?,?,?,?,?)`)
   .run(issuer,buyer,payload.requestId,grant.ref,digest([grant.ref,{text:payload.text}]),payload.requestId,Date.now());
 }finally{source.close()}
 const db=new DatabaseSync(local.SERVICE_SHARING_DB,{readOnly:true});
 t.after(()=>db.close());
 const restore=()=>inTransaction(pool,c=>importMarketOpen(c,db,issuer));
 const expected={grants:1,events:1,copies:2};
 assert.deepEqual(await restore(),expected);
 assert.deepEqual(await restore(),expected);
 const foreign={...env,SKILL_SESSION_ISSUER:'https://other.invalid'};
 const other=createPublicationCopies(foreign);
 t.after(()=>closeShared(foreign));
 assert.equal(await other.acceptsOpen(ref.id,ref.version),false);
 await other.deliver('open',p);
 await other.deliver('open',{...p,revision:p.revision+1,active:false});
 await assert.rejects(other.deliver('open',p),e=>e.status===409);
 assert.equal(await other.acceptsOpen(ref.id,ref.version),false);
 return {grant,value,payload,restore};
}

test('shared open API survives Web replacement, serializes quota and revoke, reconciles a crashed consumer', {timeout:720000},async testContext=>{
 const cleanup=[],t={after:close=>cleanup.unshift(close)};
 testContext.after(async()=>{
  const errors=[];
  for(const close of cleanup)try{await close()}catch(error){errors.push(error)}
  if(errors.length)throw new AggregateError(errors,'Shared open teardown failed');
 });
 const [{pool,connectionString},{env:store,redis}]=await Promise.all([teachingDatabase(t),loadRedis(t)]);
 await migrate(pool);
 const roster=experimentSnapshot(),ids=await replaceRoster(pool,roster);
 await initializeShared(pool,roster.iss);
 const origin='https://shared.invalid';
 const env={...store,SKILL_SESSION_ISSUER:roster.iss,TEACHING_DATABASE_URL:connectionString,
  MARKET_ENABLED:'true',PLATFORM_ORIGIN:origin,SKILL_ALLOWED_ORIGIN:origin,PLATFORM_SHARED_STATE:'postgres',
  TEACHING_CONVERSATION_MODE:'external',TEACHING_WEB_POOL_MAX:'1',SERVICE_SHARING_ENCRYPTION_KEY:randomUUID(),
  SKILL_SESSION_SECRET:randomUUID(),SKILL_SESSION_AUDIENCE:'p6',SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()};
 const model=await modelServer(t);
 const [courseId,otherCourseId]=roster.courses.map(c=>ids.get(c.externalId));
 const context={model,env,courseId,otherCourseId,isolatedHosts:process.argv.includes('--hosts')};
 const [a,b]=await Promise.all(['A','B'].map(n=>startWeb(t,n,context)));
 const workers=workerGroup(t,context);
 const ref=await publish([a,b],[buyer],{allowOpen:true});
 const old=await legacy(t,pool,env,ref);
 const first=api(a,ref,old.value);
 assert.equal((await first.usage()).count,1);
 assert.equal(await first.disconnect(old.payload),200);
 await a.stop();
 const c=await startWeb(t,'C',context),nodes=[b,c];
 const [second,third]=nodes.map(web=>api(web,ref,old.value));
 const [retry,hook]=await Promise.all([second.submit(old.payload),third.hook(old.grant,old.payload)]);
 assert.equal(retry.code,200);assert.equal(hook.code,200);
 assert.equal(hook.duplicate,true);assert.equal(retry.taskId,hook.taskId);
 assert.equal((await third.submit({...old.payload,text:'不同的内容'})).code,409);
 assert.equal((await second.submit(invoke())).code,429);
 assert.equal(model.calls.length,0);
 await assert.rejects(old.restore(),/migration conflicts/);
 await workers.scale(2,1);
 const complete=async(api,id)=>{
  const done=await until(()=>api.read(id),x=>x.status==='completed'||x.code!==200);
  assert.equal(done.code,200);assert.equal(done.status,'completed');assert.equal(done.points,4);
  return done;
 };
 const done=await complete(second,retry.taskId);
 assert.equal(model.calls.length,1);
 const seq=done.events.at(-1).seq;
 const [last]=await Promise.all([third.read(retry.taskId,'?after='+seq),second.read(retry.taskId,'?after=0')]);
 assert.equal(last.code,200);
 assert.deepEqual((await second.read(retry.taskId)).events,[]);
 const apply=grantCommand(ref);
 const grants=await Promise.all(nodes.map(web=>web.market(buyer,apply)));
 assert.equal(grants.filter(g=>g.value).length,1);
 assert.deepEqual(grants[0].grant,grants[1].grant);
 const {value,grant}=grants.find(g=>g.value);
 const pair=nodes.map(web=>api(web,ref,value));
 const race=await Promise.all(pair.map(api=>api.submit(invoke())));
 assert.deepEqual(race.map(r=>r.code).sort(),[200,429]);
 await complete(pair[0],race.find(r=>r.code===200).taskId);
 assert.equal((await pair[1].usage()).count,1);
 assert.equal(model.calls.length,2);
 assert.equal((await pool.query('SELECT count(*)::int n FROM teaching.conversation_tasks')).rows[0].n,2);
 assert.equal((await second.read(race.find(r=>r.code===200).taskId)).code,404);

 const begin=async()=>{
  const fresh=await b.market(buyer,grantCommand(ref)),payload=invoke(),apiB=api(b,ref,fresh.value);
  const gate=model.pause();
  try{
   const receipt=await apiB.submit(payload);
   assert.equal(receipt.code,200);
   await Promise.race([gate.started,wait(30000,null,{ref:false}).then(()=>assert.fail('stream not opened'))]);
   return {gate,receipt,payload,apiB,apiC:api(c,ref,fresh.value),ref:fresh.grant.ref};
  }catch(error){gate.resume();throw error}
 };
 const state=async id=>(await pool.query('SELECT status FROM teaching.conversation_tasks WHERE id=$1',[id])).rows[0].status;
 const withdraw=await begin();
 try{
  await c.market(buyer,command(buyer,{action:'open-revoke',ref:withdraw.ref}));
  assert.equal((await withdraw.apiB.read(withdraw.receipt.taskId)).code,401);
  assert.equal((await withdraw.apiC.submit(withdraw.payload)).code,401);
 }finally{withdraw.gate.resume()}
 await until(()=>state(withdraw.receipt.taskId),s=>s==='revoked');
 assert.equal(await redis(['LLEN','skill:usage:'+buyer]),2);

 const crash=await begin(),index=workers.members.findIndex(w=>w.node===model.calls.at(-1));
 assert.ok(index>=0);
 const failed=workers.members[index],armed=await failed.armCrash();
 crash.gate.resume();
 try{
  assert.deepEqual(await armed.posted,{posted:true});
  assert.equal(await redis(['LLEN','skill:usage:'+buyer]),3);
 }finally{armed.drop()}
 assert.equal((await failed.exit)[0],86);
 await workers.replace(index);
 // Advance only the expired consumer's lease. Never change its original
 // request, dispatched_at marker, debit proof or acknowledgement result.
 const id=crash.receipt.taskId;
 assert.equal((await pool.query(`UPDATE teaching.conversation_tasks SET lease_until=now()
  WHERE id=$1 AND status='running' AND dispatched_at IS NOT NULL`,[id])).rowCount,1);
 const resumed=await crash.apiC.submit(crash.payload);
 assert.equal(resumed.taskId,id);
 await complete(crash.apiB,id);
 assert.equal(model.calls.length,4);
 const accounting=await audit({pool,model,env,redis,buyers:[buyer]},3,1);
 const events=(await pool.query('SELECT * FROM teaching.market_open_events WHERE issuer=$1',[roster.iss])).rows;
 assert.equal(events.length,4);
 assert.equal(new Set(events.map(e=>e.task)).size,4);
 assert.ok(!JSON.stringify(events).includes(old.payload.text));
 assert.equal((await pool.query('SELECT signing FROM teaching.market_open_grants WHERE issuer=$1 AND ref=$2',[roster.iss,withdraw.ref])).rows[0].signing,null);
 assert.equal((await pair[1].usage()).limit,grant.limit);

 // A products reviewer must not inherit grant administration. Reconcile by
 // the original payer's request id, then race the same revoke on two hosts.
 const list={action:'open-admin-list',actorId:'A001'};
 await b.market('A001',list,403);
 const admin=async(web,action,expected=200,permissions=['open:manage'])=>{
  const response=await fetch('http://127.0.0.1:'+web.port+'/api/market',{method:'POST',
   headers:{authorization:web.client.authorization('A001',{permissions}),origin,'content-type':'application/json'},
   body:JSON.stringify({action,actorId:'A001',ref:grant.ref})});
  const result=await response.json();
  assert.equal(response.status,expected,result.error);
  return result;
 };
 const receipt={action:'open-receipt',actorId:buyer,requestId:grant.requestId};
 assert.equal((await c.market(buyer,receipt)).grant.ref,grant.ref);
 const view=await admin(b,'open-admin-list');
 const activity=await admin(c,'open-admin-evidence');
 assert.equal(activity.summary.total,4);assert.equal(activity.events.length,4);
 assert.equal(activity.finance,false);assert.ok(activity.events.every(row=>!Object.hasOwn(row,'points')));
 assert.equal(new Set(activity.events.map(row=>row.task)).size,4);
 const withLedger=await admin(b,'open-admin-evidence',200,['open:manage','credits:manage']);
 assert.equal(withLedger.finance,true);
 if(process.argv.includes('--open-browser')){
  const row=withLedger.events.find(e=>e.points>0);
  await (await import('./open-receipts-browser-flow.mjs')).verifyOpenReceipts(c,env,row.ref,row.trace);
 }
 assert.ok(withLedger.events.filter(row=>row.points>0).length===3);
 assert.equal(withLedger.events.find(row=>row.task===withdraw.receipt.taskId).points,null);
 await admin(b,'open-admin-evidence',403,['credits:manage']);
 assert.doesNotMatch(JSON.stringify(activity),/fingerprint|key_hash|signing|conversationId|buyer|fee|messages/);
 assert.ok(view.grants.some(g=>g.ref===grant.ref&&g.buyer===buyer&&g.used===1));
 assert.doesNotMatch(JSON.stringify(view),/key_hash|signing|"value"/);
 await Promise.all(nodes.map(web=>admin(web,'open-admin-revoke')));
 assert.ok((await admin(c,'open-admin-usage')).grant.revoked);
 assert.ok((await b.market(buyer,receipt)).grant.revoked);
 assert.equal((await pair[0].usage()).code,401);
 assert.equal((await pool.query(`SELECT 1 FROM teaching.market_events WHERE iss=$1 AND target_id=$2
  AND action='open-admin-revoke' AND actor='A001'`,[roster.iss,'open:'+grant.ref])).rowCount,1);
 assert.equal(await redis(['LLEN','skill:usage:'+buyer]),3);
 testContext.diagnostic(JSON.stringify({webProcesses:3,openEvents:events.length,accounting}));
});
