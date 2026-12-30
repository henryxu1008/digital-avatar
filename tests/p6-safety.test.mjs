import assert from 'node:assert/strict';
import test from 'node:test';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {request} from 'node:http';
import {createProductionServer} from '../server/production.mjs';
import {join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {env as base,token} from './managed-skill-fixture.mjs';
import {inTransaction,migrate,snapshot} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession,endSchoolSession} from '../server/teaching/school-sessions.ts';
import {closeShared,sharedPool} from '../server/shared-state.mjs';
import {serverSafety,readSafetyArchive,importSafetyArchive,enforceServerSafety,verifyContentAdmin} from '../server/content-safety.mjs';
import {publicationPolicy} from '../server/conversation-runtime.mjs';
import {readOpenAIStream} from '../server/openai-stream.mjs';

const iss=base.SKILL_SESSION_ISSUER;
const actor={iss,role:'管理端',sub:'A001',permissions:['safety:manage']};
const rule=(term,scope='公开发布')=>({id:'rule',term,scope,level:'高',enabled:true,updatedAt:new Date().toISOString()});
const signed=()=>({method:'POST',headers:{origin:base.SKILL_ALLOWED_ORIGIN,authorization:'Bearer '+token(actor.role,actor.sub,actor.permissions)}});
function wire(){
 const frame=value=>'data: '+JSON.stringify(value)+'\n\n';
 const content=content=>frame({choices:[{delta:{content}}]});
 return new Response(content('已展示')+content('隐')+content('藏')+frame({choices:[{delta:{},finish_reason:'stop'}]})+
  frame({choices:[],usage:{prompt_tokens:10,completion_tokens:5}})+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
}

test('P6 independent service pools share committed safety history, revisions, revocation and stream filters',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const roster={...teachingSnapshot(),iss};
 const admin={id:actor.sub,name:'审核员',role:actor.role,enabled:true,oidcSubject:'moderator',
  oidcPermissions:['content:review','safety:manage']};
 roster.accounts.push(admin);
 await replaceRoster(pool,roster);
 const host=()=>({...base,PLATFORM_SHARED_STATE:'postgres',PLATFORM_ORIGIN:base.SKILL_ALLOWED_ORIGIN,TEACHING_DATABASE_URL:connectionString});
 const web=host(),worker=host(),a=serverSafety(web),b=serverSafety(worker);
 const dir=await mkdtemp(join(tmpdir(),'p6-safety-'));
 const legacy={CONTENT_SAFETY_DB:join(dir,'local.sqlite')},old=serverSafety(legacy);
 const importAll=versions=>inTransaction(pool,c=>importSafetyArchive(c,iss,versions));
 const instances=[];
 async function start(){
  const node=createProductionServer({env:host()});
  node.listen(0,'127.0.0.1');await once(node,'listening');
  instances.push(node);
  return 'http://127.0.0.1:'+node.address().port+'/api/content-safety';
 }
 const headers={...signed().headers,'content-type':'application/json'};
 const api=(url,body)=>fetch(url,{method:body?'POST':'GET',headers,body:body&&JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 let closed=false;
 try{
  assert.notEqual(sharedPool(web),sharedPool(worker));
  assert.equal((await a.authorize(signed())).sub,actor.sub);
  await assert.rejects(enforceServerSafety(web,'没有初始策略','对话输出'),{status:503});
  const first=old.read();
  const migrated=old.save(actor,{expectedVersion:1,policies:first.policies,rules:[rule('原规则')]});
  const legacyPolicy=await publicationPolicy(legacy)();
  old.close();closed=true;
  const source=readSafetyArchive(legacy.CONTENT_SAFETY_DB);
  await assert.rejects(importAll([first,{...migrated,version:4}]),{status:409});
  assert.deepEqual(await importAll(source),{versions:2,version:2});
  assert.deepEqual(await importAll(source),{versions:2,version:2});
  await rm(legacy.CONTENT_SAFETY_DB);
  const active=publicationPolicy(worker);
  assert.equal((await snapshot(pool,c=>active(c))).fingerprint,legacyPolicy.fingerprint);
  assert.equal((await active())('原规则'),true);
  assert.deepEqual(await b.read(),migrated);
  await assert.rejects(pool.query('DELETE FROM teaching.safety_versions WHERE iss=$1',[iss]));
  const other=host();other.SKILL_SESSION_ISSUER=iss+'-other';
  try{await assert.rejects(serverSafety(other).read(),{status:503})}finally{await closeShared(other)}
  const update=term=>({expectedVersion:2,policies:first.policies,rules:[rule(term)]});
  const concurrent=await Promise.allSettled([a.save(actor,update('甲规则')),b.save(actor,update('乙规则'))]);
  assert.deepEqual(concurrent.map(x=>x.status==='rejected'?x.reason.status:200).sort(),[200,409]);
  const current=await a.read(),term=current.rules[0].term;
  assert.equal(current.version,3);
  assert.ok((await active())(term));
  assert.equal((await active())('原规则'),false);
  assert.deepEqual((await b.state()).versions.map(v=>v.version),[3,2,1]);
  assert.deepEqual(await b.readVersion(2),migrated);
  await assert.rejects(importAll(source),{status:409});
  const restore={action:'恢复至版本 1',expectedVersion:3,rules:[],policies:first.policies};
  await assert.rejects(a.save(actor,{...restore,rules:current.rules}),{status:409});
  // A payment using this version must finish before its policy can change.
  const reader=await pool.connect();
  let pending;
  try{
   await reader.query('BEGIN');
   assert.ok((await active(reader))(term));
   pending=a.save(actor,restore);
   pending.catch(()=>{});
   let blocked=false;
   for(let i=0;i<100&&!blocked;i++){
    blocked=(await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
      AND wait_event_type='Lock' AND query LIKE 'SELECT pg_advisory_xact_lock(%'`)).rowCount>0;
    if(!blocked)await wait(25);
   }
   assert.equal(blocked,true);
   assert.equal((await b.read()).version,3);
  }finally{await reader.query('ROLLBACK');reader.release()}
  assert.equal((await pending).version,4);
  assert.equal(await active(),undefined);
  const seen=[];
  await assert.rejects(readOpenAIStream(wire(),{env:worker,onDelta:async delta=>{
   seen.push(delta);
   if(seen.length===1)await a.save(actor,{expectedVersion:4,policies:first.policies,rules:[rule('隐藏','对话输出')]});
  }}),{status:422});
  assert.deepEqual(seen,['已展示']);
  // A stale process cannot continue on its previous snapshot during an outage.
  await pool.query('ALTER TABLE teaching.safety_versions RENAME TO safety_unavailable');
  try{
   await assert.rejects(active(),{status:503});
   await assert.rejects(b.blocked('正常','公开发布'),{status:503});
   await assert.rejects(readOpenAIStream(wire(),{env:worker,onDelta:()=>assert.fail()}),{status:503});
  }finally{await pool.query('ALTER TABLE teaching.safety_unavailable RENAME TO safety_versions')}
  await closeShared(worker);
  assert.equal((await b.read()).version,5);
  assert.equal((await b.history()).length,5);
  assert.equal(await b.blocked('隐藏','对话输出'),true);
  const [x,y]=await Promise.all([start(),start()]);
  const live=await (await api(x)).json();
  assert.equal(live.current.version,5);
  assert.equal(live.versions[0].version,5);
  assert.deepEqual((await (await api(y+'?version=2')).json()).snapshot,migrated);
  const retry={...restore,expectedVersion:5};
  // After POST commits, the client loses the body. Never blindly rebase a
  // stale expectedVersion. Re-read the committed revision from another Web.
  await new Promise((resolve,reject)=>{
   const req=request(x,{method:'POST',headers,signal:AbortSignal.timeout(10000)},res=>{
    const status=res.statusCode;res.destroy();
    resolve(status);
   });
   req.on('error',reject);
   req.end(JSON.stringify(retry));
  }).then(status=>assert.equal(status,200));
  assert.equal((await api(y,retry)).status,409);
  const reread=await (await api(y)).json();
  assert.equal(reread.current.version,6);
  assert.equal(reread.current.action,retry.action);
  assert.deepEqual(reread.current.rules,[]);
  assert.deepEqual(reread.versions.map(v=>v.version),[6,5,4,3,2,1]);
  const oidc={...web,SCHOOL_OIDC_ISSUER:'https://school.invalid'};
  const session=await createSchoolSession(pool,iss,'moderator',300);
  await inTransaction(pool,c=>verifyContentAdmin(c,oidc,session.actor,'content:review'));
  await endSchoolSession(pool,iss,session.sessionId);
  await assert.rejects(inTransaction(pool,c=>verifyContentAdmin(c,oidc,session.actor)),{status:401});
  // Recheck after admission, including a still-valid signed token.
  const admitted=await a.authorize(signed());
  admin.oidcPermissions=['content:review'];roster.revision++;
  await replaceRoster(pool,roster);
  await assert.rejects(b.authorize(signed()),{status:403});
  await assert.rejects(a.save(admitted,{...restore,expectedVersion:6}),{status:403});
  assert.equal((await api(x)).status,403);
  assert.equal((await api(y,update('禁用'))).status,403);
  assert.equal((await b.read()).version,6);
 }finally{
  await Promise.all(instances.map(node=>{node.close();return node.teachingClosed}));
  if(!closed)old.close();
  await Promise.all([closeShared(web),closeShared(worker)]);
  await rm(dir,{recursive:true,force:true});
 }
});
