import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture,admin,alice,teacher,env,token} from './memory-fixture.mjs';
import {createProductionServer} from '../server/production.mjs';
const prefs={auto:true,read:true,disabled:[]};
const message='讲解一下导数';
function memory(t,{persistent,beforeFetch}={}){
 const dir=persistent&&mkdtempSync(join(tmpdir(),'memory-'));
 const f=fixture(dir?join(dir,'db.sqlite'):':memory:',beforeFetch);
 t.after(async()=>{
  await f.close();
  if(dir)rmSync(dir,{recursive:true,force:true});
 });
 return f;
}
test('a stale settings editor cannot restore withdrawn memory consent or policy after reconnect',async t=>{
 const f=memory(t,{persistent:true});
 for(const [actor,op] of [[alice,'prefs'],[admin,'policy']]){
  const current=async()=>(await f.request(actor,'state')).body[op];
  const initial=await current();
  const update={...initial,read:!initial.read};
  assert.equal((await f.request(actor,op,update)).status,200);
  await f.restart();
  assert.equal((await f.request(actor,op,update)).status,200);
  assert.equal((await current()).version,initial.version+1);
  const active=await current();
  assert.equal((await f.request(actor,op,{...active,read:initial.read})).status,200);
  assert.equal((await f.request(actor,op,{...active,auto:!active.auto})).status,409);
  assert.equal((await current()).read,initial.read);
 }
});
test('authenticated persistent memory: filtered cosine, ranking, extraction, no cross-owner or temporary recall',async t=>{
 const f=memory(t,{persistent:true}),req=f.request;
 await f.configure();
 assert.equal((await req(alice,'state',{owner:'T001'})).status,403);
 assert.equal((await req({...alice,permissions:[]},'state')).status,403);
 assert.equal((await req(alice,'configure',f.routes)).status,403);
 assert.equal((await req(alice,'save',{scope:'personal',content:'我的密码'})).status,400);
 const personal={scope:'personal',content:'数学先举例'};
 for(const item of [personal,{scope:'personal',content:'英语先举例'},{scope:'avatar',space:'avatar:5',content:'只讨论定义'},
  {scope:'session',space:'session:1',content:'分步讲解'},{scope:'course',space:'course:2',content:'微积分'},
  {scope:'relation',space:'relation:5',content:'请多练习'}]){
  assert.equal((await req(alice,'save',item)).status,200);
 }
 assert.equal((await req(alice,'save',personal)).status,409);
 assert.equal((await req(alice,'chat',{message})).body.refs.length,0);
 await req(alice,'prefs',prefs);
 const previous=f.handle;
 await f.restart();
 assert.equal((await previous({method:'POST',headers:{},body:{action:'memory'}})).status,503);
 assert.equal((await req(alice,'state')).body.rows.length,6);
 const chat=(await req(alice,'chat',{message,model:'forged'})).body;
 assert.equal(chat.refs.length,1);assert.equal(chat.answer,'根据偏好先举例');
 assert.equal(chat.suggestion.scope,'personal');
 assert.equal((await req(alice,'chat',{message,avatar:'avatar:5'})).body.refs.length,2);
 assert.ok(f.calls.some(x=>x.model==='rank-model'));
 await req(teacher,'prefs',prefs);
 assert.equal((await req(teacher,'chat',{message})).body.refs.length,0);
 assert.equal((await req(teacher,'delete',{id:chat.refs[0].id,version:1})).status,409);
 const n=f.calls.length;
 const tmp=(await req(alice,'chat',{message,temporary:true})).body;
 assert.deepEqual(tmp.refs,[]);assert.equal(tmp.suggestion,null);
 assert.deepEqual(f.calls.slice(n).map(x=>x.model),['chat-model']);
 await req(admin,'',{action:'provider-clear',provider:'OpenAI'});
 assert.equal((await req(alice,'chat',{message})).status,409);
});
test('shutdown drains a request entering the lazy import and never reopens a closed gateway',async t=>{
 const f=memory(t,{persistent:true});
 const state=f.request(alice,'state');
 const closed=f.close();
 assert.equal((await state).status,200);
 await closed;
 assert.equal((await f.request(alice,'state')).status,503);
});

test('shutdown waits for the last model call, declines new work and keeps the committed write after restart',{timeout:10000},async t=>{
 const entered=Promise.withResolvers(),release=Promise.withResolvers();
 const otherEntered=Promise.withResolvers(),otherRelease=Promise.withResolvers();
 const content='重启后仍记得这个例子';
 const f=memory(t,{persistent:true,async beforeFetch(data){
  if(data.input===content){entered.resolve();return release.promise}
  if(data.input==='对照请求'){otherEntered.resolve();await otherRelease.promise;throw Error('fixture model unavailable')}
 }});
 await f.configure();
 const save=f.request(alice,'save',{scope:'personal',content});
 const other=f.request(teacher,'save',{scope:'personal',content:'对照请求'});
 let done=false,drain;
 try{
  await Promise.all([entered.promise,otherEntered.promise]);
  const closing=f.close();
  assert.equal(f.close(),closing);
  drain=closing.then(()=>{done=true});
  assert.equal((await f.request(teacher,'state')).status,503);
  otherRelease.resolve();
  assert.equal((await other).status,502);
  assert.equal(done,false);
 }finally{otherRelease.resolve();release.resolve()}
 assert.equal((await save).status,200);
 await drain;
 assert.equal(done,true);
 await f.restart();
 assert.deepEqual((await f.request(alice,'state')).body.rows.map(r=>r.content),[content]);
 assert.deepEqual((await f.request(teacher,'state')).body.rows,[]);
});

test('the HTTP server leaves an externally shared gateway under its owner’s control',async t=>{
 const f=memory(t);
 const server=createProductionServer({env,gateway:f.handle});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{assert.equal((await f.request(alice,'state')).status,200)}
 finally{await server[Symbol.asyncDispose]()}
 assert.equal((await f.request(alice,'state')).status,200);
});

test('production HTTP shutdown and a rejected identity realm both release the SQLite file',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'memory-http-')),file=join(dir,'db.sqlite');
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 for(const [audience,status] of [[env.SKILL_SESSION_AUDIENCE,200],['different-realm',503]]){
  const server=createProductionServer({env:{...env,MEMORY_DB:file,SKILL_SESSION_AUDIENCE:audience},redis:async()=>null});
  try{
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/skill-gateway',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token(alice.role,alice.sub,alice.permissions,audience)},
    body:JSON.stringify({action:'memory',op:'state',role:alice.role,owner:alice.sub})
   });
   const body=await response.json();
   assert.equal(response.status,status);
   if(status===503)assert.match(body.error,/身份域/);
   else assert.equal(body.uid,alice.sub);
  }finally{await server[Symbol.asyncDispose]()}
 }
});

test('governance hides bodies until approval and invalidates access on edit or revocation',async t=>{
 const f=memory(t),req=f.request;await f.configure();
 const {id}=(await req(alice,'save',{scope:'personal',content:'个人教学偏好'})).body;
 assert.ok(!JSON.stringify((await req(admin,'state')).body).includes('个人教学偏好'));
 const ask=async()=>{
  assert.equal((await req(admin,'request',{id,reason:'检查纠错'})).status,200);
  return (await req(alice,'state')).body.grants[0].id;
 };
 const act=(uid,state)=>req(uid,'grant',{id:grant,state});
 let grant=await ask();
 assert.equal((await act(admin,'view')).status,403);
 assert.equal((await act(teacher,'approved')).status,403);
 await act(alice,'approved');
 assert.equal((await act(admin,'view')).body.content,'个人教学偏好');
 assert.equal((await act({...admin,sub:'A002'},'view')).status,403);
 await act(alice,'revoked');
 assert.equal((await act(admin,'view')).status,403);
 grant=await ask();await act(alice,'approved');
 await req(alice,'save',{id,version:1,scope:'personal',content:'新内容'});
 assert.equal((await act(admin,'view')).status,403);
 assert.equal((await req(alice,'delete',{id,version:1})).status,409);
 assert.equal((await req(alice,'delete',{id,version:2})).status,200);
 assert.equal((await req(alice,'state')).body.rows.length,0);
});

test('model revisions isolate indexes and failed publication preserves the active route',async t=>{
 const f=memory(t),req=f.request;await f.configure();
 await req(alice,'prefs',prefs);
 await req(alice,'save',{content:'使用生活案例',scope:'personal'});
 const revision=(await req(admin,'state')).body.revision;
 assert.equal((await req(admin,'configure',{...f.routes,revision,extract:f.routes.chat})).status,502);
 assert.equal((await req(admin,'state')).body.revision,revision);
 assert.equal((await req(admin,'configure',{...f.routes,revision,vector:{...f.routes.vector,model:'next-vector'}})).status,200);
 assert.equal((await req(alice,'state')).body.stale,1);
 assert.equal((await req(alice,'chat',{message})).body.refs.length,0);
 assert.equal((await req(alice,'reindex')).status,200);
 assert.equal((await req(alice,'chat',{message})).body.refs.length,1);
 assert.equal((await req(admin,'disconnect',{revision})).status,409);
 const {policy}=(await req(admin,'state')).body;
 assert.equal((await req(admin,'policy',{...policy,daily:1})).status,200);
 assert.equal((await req(alice,'chat',{message})).status,429);
});

test('session, course and relationship scopes require exact match; turning recall off takes effect immediately',async t=>{
 const f=memory(t),req=f.request;await f.configure();
 await req(alice,'prefs',prefs);
 for(const [scope,space] of [['session','session:1'],['course','course:3'],['relation','relation:avatar:2']]){
  const row=await req(alice,'save',{scope,space,content:'讲解思路'});
  assert.equal(row.status,200);
  assert.equal((await req(alice,'chat',{message,[scope]:space+'other'})).body.refs.length,0);
  assert.equal((await req(alice,'chat',{message,[scope]:space})).body.refs[0].id,row.body.id);
 }
 await req(alice,'prefs',{...prefs,disabled:['avatar:2']});
 assert.equal((await req(alice,'chat',{message,avatar:'avatar:2',relation:'relation:avatar:2'})).body.refs.length,0);
 await req(alice,'prefs',{...prefs,read:false,auto:false});
 const out=await req(alice,'chat',{message,session:'session:1'});
 assert.deepEqual(out.body.refs,[]);assert.equal(out.body.suggestion,null);
});
