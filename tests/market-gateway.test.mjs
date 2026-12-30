import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {createPublicationCopies} from '../server/publication-copies.mjs';
import {manageSchoolGrant,grantSnapshot} from '../src/gateway-school.ts';
import {createMarketGateway} from '../server/market-gateway.mjs';
import {createGateway} from '../server/open-platform-gateway.mjs';
import {createServiceSharing} from '../server/service-sharing.mjs';
import {marketBalance} from '../server/market-balance.mjs';
import {balanceSnapshotScript} from '../server/wallet-scripts.mjs';
import {walletClient} from '../server/wallet-transactions.mjs';

const actor={iss:'issuer',sub:'S001',role:'学生端',courseIds:[]};
const original={id:'personal-'+randomUUID(),name:'课程答疑',description:'限本课程',audience:'public',digest:'reviewed',
 version:1,revision:2,active:true,allowOpen:true,inputRate:'1',outputRate:'2',prompt:'private-instruction'};
const withdrawn={...original,revision:3,active:false};
const replacement={...original,version:2,revision:5,digest:'reviewed-again'};
const denied=status=>error=>error.status===status;
const application=()=>({action:'open-grant',requestId:randomUUID(),id:original.id,version:1,actorId:actor.sub,
 consent:true,name:'教学应用',limit:2});
test('market balance uses the P4 atomic snapshot without releasing a hold or accepting a supplied account',async()=>{
 const guest={iss:actor.iss,sub:'visitor-'+randomUUID(),role:'访客端',accountId:actor.sub};
 const keys=['wallet:units:'+guest.sub,'skill:hold:'+guest.sub];
 const wallet=walletClient({issuer:actor.iss,pool:{},redis:async command=>{
  assert.deepEqual(command,['MGET',...keys]);
  return ['12345',JSON.stringify({units:200,expires:1})];
 }});
 assert.deepEqual(await marketBalance(wallet,guest),{points:1.2345,held:true});
 assert.deepEqual(await marketBalance(async command=>{
  assert.deepEqual(command,['EVAL',balanceSnapshotScript,2,...keys,0]);
  return [0,0];
 },guest),{points:0,held:false});
 for(const malformed of [null,[null,0],[-1,0],[2,5],[Number.MAX_SAFE_INTEGER+1,0]])
  await assert.rejects(marketBalance(async()=>malformed,guest),denied(503));
 await assert.rejects(marketBalance(wallet,actor),denied(403));
 await assert.rejects(marketBalance(wallet,{...guest,sub:'visitor:legacy'}),denied(403));
});
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'market-open-')),cleanup=[];
 t.after(async()=>{
  for(const close of cleanup.reverse())await close();
  rmSync(dir,{recursive:true,force:true});
 });
 return {cleanup,MARKET_ENABLED:'true',SKILL_SESSION_ISSUER:actor.iss,SERVICE_SHARING_DB:join(dir,'sharing.sqlite')};
}

test('publication projections are monotone, independently verified, and never expose old content after a tombstone',async t=>{
 const env=fixture(t),copies=createPublicationCopies(env),second=createPublicationCopies(env);
 env.cleanup.push(()=>{copies.close();second.close()});
 assert.equal(createServiceSharing({...env,SERVICE_SHARING_ENCRYPTION_KEY:'x'.repeat(32),PLATFORM_ORIGIN:'https://example.org',
  SKILL_SESSION_AUDIENCE:'web',SKILL_SESSION_SECRET:'secret'}).configured(),false);
 assert.throws(()=>createGateway({env,adminToken:randomUUID(),dataFile:join(tmpdir(),'unused.json')}),/统一市场/);
 await Promise.all(['share','open'].map(target=>copies.deliver(target,original)));
 const rolledBack=createServiceSharing({...env,MARKET_ENABLED:'false',SERVICE_SHARING_ENCRYPTION_KEY:'x'.repeat(32),
  PLATFORM_ORIGIN:'https://example.org',SKILL_SESSION_AUDIENCE:'web',SKILL_SESSION_SECRET:'secret'});
 try{assert.throws(()=>rolledBack.publicItem('service:S001:study'),denied(410))}finally{rolledBack.close()}
 await second.deliver('share',original);
 assert.ok(await second.verify('open',original));
 assert.equal(await second.verify('open',{...original,digest:'different'}),false);
 await assert.rejects(second.deliver('open',{...original,name:'不同内容'}),denied(409));
 const db=new DatabaseSync(env.SERVICE_SHARING_DB);
 env.cleanup.push(()=>db.close());
 const snapshots=()=>JSON.stringify(db.prepare('SELECT projection FROM market_publication_copies').all());
 assert.ok(!snapshots().includes(original.prompt));
 await copies.deliver('share',withdrawn); // external consumer disconnected
 assert.equal(await second.verify('open',withdrawn),false);
 copies.close();
 await second.deliver('open',withdrawn);
 assert.ok(!snapshots().includes(original.description));
 for(const target of ['open','share']){
  await assert.rejects(copies.deliver(target,original),denied(409));
  await assert.rejects(copies.deliver(target,{...original,revision:4}),denied(409));
  assert.ok(await copies.verify(target,withdrawn));
  await copies.deliver(target,{...replacement,audience:'course'});
  await assert.rejects(second.deliver(target,withdrawn),denied(409));
 }
 assert.ok(!snapshots().includes(original.description));
 assert.equal(copies.acceptsOpen(original.id,1),false);
 assert.equal(copies.acceptsOpen(original.id,2),false);
});

// Use HTTP and a real, shared SQLite file. This injected market stands in for
// the transactional PostgreSQL boundary, including a commit with a lost ACK.
async function setup(t,{webhook=false}={}){
 const env=fixture(t),copies=createPublicationCopies(env);
 if(webhook)env.SERVICE_SHARING_ENCRYPTION_KEY=randomUUID();
 await copies.deliver('open',original);
 const calls=new Map(),state={current:original,time:Date.now()};
 async function market(a,b,access){
  assert.equal(a.iss,actor.iss);assert.equal(a.role,actor.role);assert.equal(a.sub,actor.sub);
  if(!state.current.active||state.current.allowOpen!==true||b.version&&b.version!==state.current.version)
   throw Object.assign(Error('offline'),{status:403});
  if(b.action==='detail')return {item:state.current};
  assert.equal(access.channel,'open');assert.ok(await access.check());
  if(b.action==='invoke'){
   assert.equal(b.id,original.id);assert.equal(b.actorId,actor.sub);
   if(!calls.has(b.requestId))calls.set(b.requestId,{taskId:randomUUID(),requestId:b.requestId,ref:access.ref});
   if(state.loseAck){state.loseAck=false;throw Object.assign(Error('interrupted'),{status:503})}
   return calls.get(b.requestId);
  }
  assert.equal(b.action,'task');
  assert.ok([...calls.values()].some(c=>c.taskId===b.taskId&&c.ref===access.ref));
  await state.duringRead?.();
  return {status:'running',events:[{seq:b.after+1,text:'private-answer'}],lastSeq:b.after+1};
 }
 async function device(){
  const gateway=createMarketGateway({env,market,copies,now:()=>state.time});
  const server=createServer(async(req,res)=>{
   try{
    if(!await gateway.handle(req,res,new URL(req.url,'http://localhost'))){res.writeHead(404);res.end('{}')}
   }catch(error){res.writeHead(error.status||500);res.end(JSON.stringify({message:error.message}))}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/';
  const close=async()=>{
   if(server.listening)await new Promise(done=>server.close(done));
   gateway.close();
  };
  env.cleanup.push(close);
  async function call(value,path,data,headers={}){
   const response=await fetch(base+path,{method:data?'POST':'GET',headers:{...headers,...(value?{Authorization:'Bearer '+value}:{})},
    body:data?JSON.stringify(data):undefined});
   return {status:response.status,...await response.json()};
  }
  return {...gateway,close,call,chat:(value,data)=>call(value,'products/'+original.id+'/chat',data),
   manage:(b,a=actor)=>gateway.manage(a,{actorId:a.sub,...b})};
 }
 env.cleanup.push(()=>copies.close());
 return {env,copies,calls,state,device,first:await device(),second:await device()};
}
test('payer consent, one-time secrets, stable grant replay, revocation and expiry across devices',async t=>{
 const {first,second,state,env}=await setup(t),cmd=application();
 await assert.rejects(first.manage({...cmd,consent:false}),denied(400));
 await assert.rejects(first.manage({...cmd,actorId:'S002'}),denied(403));
 await assert.rejects(first.manage(cmd,{...actor,role:'管理端'}),denied(403));
 const results=await Promise.all([first.manage(cmd),second.manage(cmd)]);
 const {grant,value}=results.find(r=>r.value);
 assert.equal(results.filter(r=>r.value).length,1);
 assert.equal(results[0].grant.ref,results[1].grant.ref);
 assert.equal(grant.webhook,0);
 assert.equal((await first.call(null,'inbound/'+grant.ref,{version:1,text:'未开通签名'})).status,403);
 assert.equal((await first.call(value,'usage')).count,0);
 assert.equal((await second.manage({action:'open-list'})).grants.length,1);
 assert.equal((await second.manage({action:'open-list'},{...actor,sub:'S002'})).grants.length,0);
 await assert.rejects(second.manage({...cmd,limit:20}),denied(409));
 const revoke={action:'open-revoke',ref:grant.ref};
 await assert.rejects(second.manage(revoke,{...actor,sub:'S002'}),denied(404));
 await second.manage(revoke);await second.manage(revoke);
 assert.equal((await first.call(value,'usage')).status,401);
 assert.ok((await first.manage(cmd)).grant.revoked);
 const next=await first.manage(application());
 state.time=next.grant.expires;
 assert.equal((await second.call(next.value,'usage')).status,401);
 const db=new DatabaseSync(env.SERVICE_SHARING_DB);
 try{assert.ok(!JSON.stringify(db.prepare('SELECT * FROM market_open_grants').all()).includes(value))}finally{db.close()}
});

test('lost commit, concurrent retries, quota, event checkpoints and versioned delisting across gateway restart',async t=>{
 const {env,first,second,state,calls,copies,device}=await setup(t);
 const {grant,value}=await first.manage({...application(),limit:1});
 const payload={requestId:'offline-1',version:1,text:'private-question'};
 assert.equal((await first.chat(value,{...payload,actorId:'S002'})).status,400);
 assert.equal((await first.chat(value,{...payload,conversationId:randomUUID()})).status,400);
 assert.equal((await first.chat(value,{...payload,version:2})).status,403);
 state.loseAck=true;
 assert.equal((await first.chat(value,payload)).status,503);
 await first.close();
 // Simulate restoring the receiver to the last snapshot after the grant
 // but before the event. The authoritative market has already committed.
 const restored=new DatabaseSync(env.SERVICE_SHARING_DB);
 try{
  assert.equal(restored.prepare('DELETE FROM market_open_events WHERE request_id=?').run(payload.requestId).changes,1);
 }finally{restored.close()}
 const third=await device();
 const [a,b]=await Promise.all([second.chat(value,payload),third.chat(value,payload)]);
 assert.equal(a.status,200);assert.equal(a.taskId,b.taskId);assert.equal(calls.size,1);
 assert.equal((await third.call(value,'usage')).count,1);
 assert.equal((await second.chat(value,{...payload,text:'different'})).status,409);
 assert.equal((await second.chat(value,{...payload,requestId:'other'})).status,429);
 const path='products/'+original.id+'/tasks/'+a.taskId;
 assert.equal((await third.call(value,path)).lastSeq,1);
 assert.equal((await third.call(value,path+'?after=1')).lastSeq,2);
 await third.close();
 assert.equal((await second.call(value,path)).lastSeq,2);
 assert.equal((await second.call(value,path+'?after=3')).status,400);
 const other=await second.manage(application());
 assert.equal((await second.call(other.value,path)).status,404);
 state.current=withdrawn; // PG has withdrawn, open projection not yet delivered
 assert.equal((await second.call(value,'usage')).status,403);
 assert.equal((await second.call(value,path)).status,403);
 assert.equal((await second.chat(value,payload)).status,403);
 await copies.deliver('open',withdrawn);
 await assert.rejects(copies.deliver('open',original),denied(409));
 state.current=replacement;await copies.deliver('open',replacement);
 assert.equal(await second.authorized(grant.ref,original.id,1,actor.sub),false);
 assert.equal((await second.chat(value,payload)).status,403);
 assert.equal(calls.size,1);
 const db=new DatabaseSync(env.SERVICE_SHARING_DB);
 try{
  const events=db.prepare('SELECT * FROM market_open_events').all();
  assert.equal(events.length,1);assert.equal(events[0].acknowledged,1);
  assert.doesNotMatch(JSON.stringify(events),/private-question|private-answer/);
 }finally{db.close()}
});

test('signed inbound and bearer invocation share a receipt, concurrent quota and final revocation fence',async t=>{
 const {first,second,state,calls,env}=await setup(t,{webhook:true});
 const {grant,value}=await first.manage({...application(),limit:1});
 assert.equal(grant.webhook,1);
 const db=new DatabaseSync(env.SERVICE_SHARING_DB);
 env.cleanup.push(()=>db.close());
 const stored=()=>db.prepare('SELECT * FROM market_open_grants WHERE ref=?').get(grant.ref);
 const secretDigest=createHash('sha256').update(value).digest('hex');
 assert.ok(stored().signing);
 assert.ok(!JSON.stringify(stored()).includes(secretDigest));
 assert.ok(!JSON.stringify(stored()).includes(value));
 const payload={version:1,text:'课程问题'},eventId=randomUUID();
 const submit=(time,data=payload)=>{
  const key=createHash('sha256').update(value).digest('hex');
  const signature=createHmac('sha256',key).update(time+'.'+eventId+'.'+JSON.stringify(data)).digest('hex');
  return second.call(null,'inbound/'+grant.ref,data,{'X-Timestamp':String(time),'X-Signature':signature,'X-Event-ID':eventId});
 };
 assert.equal((await submit(state.time-300001)).status,401);
 const originalSecret=env.SERVICE_SHARING_ENCRYPTION_KEY;
 env.SERVICE_SHARING_ENCRYPTION_KEY=randomUUID();
 assert.equal((await submit(state.time)).status,503);
 assert.equal(calls.size,0);
 env.SERVICE_SHARING_ENCRYPTION_KEY=originalSecret;
 const receipt=await submit(state.time);
 assert.equal(receipt.status,200);assert.equal(receipt.receipt.eventId,eventId);
 assert.equal((await submit(state.time)).duplicate,true);
 assert.equal((await submit(state.time,{...payload,text:'新问题'})).status,409);
 const old={requestId:eventId,messages:[{role:'user',content:payload.text}]};
 assert.equal((await first.chat(value,old)).taskId,receipt.taskId);
 assert.equal(calls.size,1);
 state.duringRead=()=>second.manage({action:'open-revoke',ref:grant.ref});
 const deniedRead=await first.call(value,'products/'+original.id+'/tasks/'+receipt.taskId);
 assert.equal(deniedRead.status,403);assert.ok(!deniedRead.events);
 assert.equal(stored().signing,null);
 assert.equal((await submit(state.time)).status,401);
 const next=await first.manage({...application(),limit:1});
 const race=await Promise.all([first,second].map(d=>d.chat(next.value,{...payload,requestId:randomUUID()})));
 assert.deepEqual(race.map(r=>r.status).sort(),[200,429]);
});

test('grant receipt survives lost ACK and delisting, only open administrators can inspect or revoke without minting',async t=>{
 const {first,second,state}=await setup(t,{webhook:true}),cmd=application();
 const admin={...actor,role:'管理端',sub:'A001',permissions:['open:manage']};
 const {grant,value}=await first.manage(cmd);
 const receipt={action:'open-receipt',requestId:cmd.requestId};
 const usage={action:'open-admin-usage',ref:grant.ref},revoke={action:'open-admin-revoke',ref:grant.ref};
 const list={action:'open-admin-list'};
 state.current=withdrawn;
 assert.deepEqual({...((await second.manage(receipt)).grant)},{...grant});
 await assert.rejects(second.manage(receipt,{...actor,sub:'S002'}),denied(404));
 await assert.rejects(second.manage(receipt,{...actor,role:'教师端'}),denied(404));
 await assert.rejects(second.manage({...cmd,actorId:admin.sub},admin),denied(403));
 for(const input of [list,usage,revoke]){
  await assert.rejects(first.manage(input,{...admin,permissions:['products:manage']}),denied(403));
  await assert.rejects(first.manage(input,{...admin,iss:'other'}),denied(403));
  await assert.rejects(first.manage(input,{...actor,permissions:['open:manage']}),denied(403));
  const result=await first.manage(input,admin);
  assert.doesNotMatch(JSON.stringify(result),/key_hash|signing|"value"/);
  assert.ok(!JSON.stringify(result).includes(value));
  if(input===list)assert.equal(result.grants[0].buyer,actor.sub);
  if(input===usage)assert.equal(result.grant.requestId,cmd.requestId);
 }
 await second.manage(revoke,admin);
 assert.ok((await second.manage(receipt)).grant.revoked);
 assert.equal((await first.call(value,'usage')).status,401);
});

test('upstream application controls drop secrets, recover a lost revoke ACK by reading the same grant, and never issue on behalf of a payer',async t=>{
 const {first,second}=await setup(t,{webhook:true}),cmd=application();
 const admin={...actor,role:'管理端',sub:'A001',permissions:['open:manage']};
 const {grant,value}=await first.manage(cmd);
 const selected={...grant,buyer:actor.sub,key_hash:'hidden',value};
 const view=grantSnapshot({grants:[selected]});
 assert.ok(!JSON.stringify(view).includes(value));
 assert.equal(view.applications[0].id,grant.ref);
 assert.equal(view.applications[0].owner,actor.sub);
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,{body})=>{
  assert.equal(url,'/api/market');
  const request=JSON.parse(body);
  calls.push(request);
  const response=await second.manage(request,admin);
  if(request.action==='open-admin-revoke')throw Error('lost acknowledgement');
  return Response.json({grant:{...response.grant,value}});
 });
 const route='/admin/tokens/'+grant.ref+'/revoke';
 await assert.rejects(manageSchoolGrant(admin.sub,'/admin/applications/keys','POST',{ref:grant.ref}));
 await assert.rejects(manageSchoolGrant(admin.sub,route,'POST',{},value));
 const recovered=await manageSchoolGrant(admin.sub,route,'POST');
 assert.deepEqual(recovered.body,{ref:grant.ref,revoked:true});
 const usage=await manageSchoolGrant(admin.sub,'/api/market','POST',{ref:grant.ref,action:'open-grant',consent:true});
 assert.equal(usage.trace,cmd.requestId);
 assert.ok(usage.body.grant.revoked);
 assert.ok(!JSON.stringify(usage).includes(value));
 assert.deepEqual(calls,['open-admin-revoke','open-admin-usage','open-admin-usage'].map(action=>({action,actorId:admin.sub,ref:grant.ref})));
});
