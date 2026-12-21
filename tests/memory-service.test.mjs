import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture,admin,alice,teacher} from './memory-fixture.mjs';
const prefs={auto:true,read:true,disabled:[]};
const message='讲解一下导数';
test('authenticated persistent memory: filtered cosine, ranking, extraction, no cross-owner or temporary recall',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'memory-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const f=fixture(join(dir,'db.sqlite')),req=f.request;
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
 f.restart();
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
test('governance hides bodies until approval and invalidates access on edit or revocation',async()=>{
 const f=fixture(),req=f.request;await f.configure();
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

test('model revisions isolate indexes and failed publication preserves the active route',async()=>{
 const f=fixture(),req=f.request;await f.configure();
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

test('session, course and relationship scopes require exact match; turning recall off takes effect immediately',async()=>{
 const f=fixture(),req=f.request;await f.configure();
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
