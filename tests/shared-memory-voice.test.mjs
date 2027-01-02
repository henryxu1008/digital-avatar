import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializePilotDatabase} from '../server/pilot-isolation.mjs';
import {web} from './deployment-fixture.mjs';
import {pilotRuntime} from './pilot-runtime.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {migrate} from '../server/teaching/db.ts';
import {sharedPool,closeShared,sharedState} from '../server/shared-state.mjs';
import {openMemory} from '../server/memory-service.mjs';
import {voicePostgres} from '../server/voice-postgres.mjs';
import {createVoiceConfigStore} from '../server/voice-config.mjs';
import {createAvatarVoiceService} from '../server/avatar-voice.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {admin,alice,teacher,env,token} from './memory-fixture.mjs';

test('independent gateways share governed memories, consent and private voice choices without adopting local databases',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await initializePilotDatabase({...web,PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'campus',SKILL_SESSION_ISSUER:env.SKILL_SESSION_ISSUER,
  PILOT_BINDING_KEY:randomUUID(),SKILL_SESSION_SECRET:randomUUID(),SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},pool);
 const a={...env,PLATFORM_ORIGIN:'https://app.example',PLATFORM_SHARED_STATE:'postgres',TEACHING_DATABASE_URL:await pilotRuntime(pool,connectionString)};
 const b={...a},other={...a,SKILL_SESSION_AUDIENCE:'another'};
 const nodes=[a,b,other];
 try{
  for(const key of ['MEMORY_DB','VOICE_DB'])assert.throws(()=>sharedState({...a,[key]:'legacy.sqlite'}));
  const [first,second,isolated]=nodes.map(node=>openMemory(undefined,node.SKILL_SESSION_ISSUER,node.SKILL_SESSION_AUDIENCE,sharedPool(node)));
  const ref=model=>({provider:'OpenAI',model});
  const routes={chat:ref('chat-model'),extract:ref('extract-model'),vector:ref('vector-model')};
  let revoke;
  async function infer(route,action){
   if(action==='vector')return [1,0];
   if(action==='extract')return '{"content":"","scope":"personal"}';
   if(revoke){const stop=revoke;revoke=undefined;await stop()}
   return '已完成';
  }
  const send=(memory,user,op,body={})=>memory({...user,exp:Math.floor(Date.now()/1000)+180},
   {owner:user.sub,role:user.role,op,...body},infer,true);
  const state=(node,user=alice)=>send(node,user,'state');
  await send(first,admin,'configure',{...routes,revision:0});
  const consent={auto:false,read:true,disabled:[],version:0};
  await assert.rejects(send(second,alice,'prefs',{...consent,version:undefined}),e=>e.status===409);
  await send(first,alice,'prefs',consent);
  const {id}=await send(first,alice,'save',{scope:'personal',content:'数学先举例'});
  assert.equal((await state(second)).rows[0].id,id);
  assert.equal((await state(isolated)).rows.length,0);
  assert.equal((await state(second,teacher)).rows.length,0);
  const gateway=createSkillGateway({env:b,redis:async()=>null,fetcher:()=>assert.fail('no live calls')});
  try{
   const result=await gateway({method:'POST',headers:{authorization:'Bearer '+token(alice.role,alice.sub,alice.permissions)},
    body:{action:'memory',role:alice.role,owner:alice.sub,op:'state'}});
   assert.equal(result.status,200);
   assert.equal(result.body.rows[0].id,id);
  }finally{await gateway.close()}
  const concurrent=await Promise.allSettled([first,second].map((node,i)=>send(node,alice,'save',
   {scope:'personal',content:'例子'+i,id,version:1})));
  assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(concurrent.find(x=>x.status==='rejected').reason.status,409);
  await send(first,admin,'request',{id,reason:'教学复核'});
  const grant=(await state(second)).grants[0].id;
  await send(second,alice,'grant',{id:grant,state:'approved'});
  assert.ok((await send(first,admin,'grant',{id:grant,state:'view'})).content);
  await send(second,alice,'grant',{id:grant,state:'revoked'});
  await assert.rejects(send(first,admin,'grant',{id:grant,state:'view'}),e=>e.status===403);
  assert.equal((await send(first,alice,'chat',{message:'请讲解思路'})).refs.length,1);
  revoke=()=>send(second,alice,'prefs',{...consent,version:1,read:false});
  await assert.rejects(send(first,alice,'chat',{message:'请讲解思路'}),e=>e.status===409);
  await assert.rejects(send(first,alice,'prefs',{...consent,auto:true,version:1}),e=>e.status===409);
  await send(first,admin,'request',{id,reason:'再次申请'});
  const approved=(await state(second)).grants[0].id;
  await send(second,alice,'grant',{id:approved,state:'approved'});
  await send(first,alice,'toggle',{id,version:2});
  await assert.rejects(send(second,admin,'grant',{id:approved,state:'view'}),e=>e.status===403);
  await assert.rejects(send(second,admin,'request',{id,reason:'停用后'}),e=>e.status===404);
  await send(second,alice,'delete',{id,version:3});
  assert.equal((await state(first)).rows.length,0);
  const [ca,cb,cc]=nodes.map(createVoiceConfigStore);
  const config={provider:'gateway',endpoint:'https://voice.example',enabled:true,cloneEnabled:true,clonePoints:'2',
   previewPoints:'0.1',presets:[{id:'teaching',providerId:'voice1',name:'教学音色',description:'清晰',enabled:true}]};
  const saved=await Promise.allSettled([ca,cb].map(c=>c.save(admin,{config,key:'fixture-only',revision:0})));
  assert.equal(saved.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(saved.find(x=>x.status==='rejected').reason.status,409);
  assert.equal((await cb.history()).length,1);
  assert.equal((await ca.read()).revision,1);
  assert.equal(await cc.read(),null);
  const makeVoice=env=>createAvatarVoiceService({env,fetcher:async(url,options)=>{
   assert.equal(options.method,'DELETE');return Response.json({});
  }});
  const va=makeVoice(a),vb=makeVoice(b);
  try{
   const call=(node,actor,body)=>node.handle({method:'POST',headers:{origin:a.PLATFORM_ORIGIN,
    authorization:'Bearer '+token(actor.role,actor.sub,actor.permissions)}},body);
   const read=node=>call(node,alice,{action:'list',avatarId:8});
   await voicePostgres(a).add(1,'clone1',alice.sub,0,'opaque','个人声音',new Date().toISOString());
   const catalog=await va.handle({method:'GET',headers:{authorization:'Bearer '+token(alice.role,alice.sub,alice.permissions)}});
   assert.equal(catalog.privatePreviewRecovery,false); // No configured Redis wallet/cache.
   const lookup={action:'library-last-preview',id:'clone1'};
   assert.deepEqual(await call(vb,alice,lookup),{preview:null});
   await assert.rejects(call(vb,teacher,lookup),{status:404});
   await assert.rejects(call(vb,alice,{action:'library-preview',id:'clone1',text:'仅用于测试',recoverAudio:true,requestId:randomUUID()}),
    {status:503,message:'账户积分服务尚未配置。'});
   await call(vb,alice,{action:'select',avatarId:8,kind:'clone',id:'clone1'});
   assert.equal((await read(va)).selected.id,'clone1');
   assert.deepEqual((await call(vb,teacher,{action:'library'})).clones,[]);
   const rename=(node,name)=>call(node,alice,{action:'library-rename',id:'clone1',expectedName:'个人声音',name});
   const names=['设备一','设备二'];
   const races=await Promise.allSettled([rename(va,names[0]),rename(vb,names[1])]);
   assert.equal(races.filter(r=>r.status==='fulfilled').length,1);
   assert.equal(races.find(r=>r.status==='rejected').reason.status,409);
   const winningName=names[races.findIndex(r=>r.status==='fulfilled')];
   await rename(vb,winningName);
   assert.equal((await read(va)).clones[0].name,winningName);
   await assert.rejects(call(vb,alice,{action:'library-rename',id:'clone1',name:'旧设备'}),e=>e.status===409);
   assert.deepEqual(await call(vb,alice,{action:'library-delete',id:'clone1'}),{deleted:true});
   await assert.rejects(call(va,alice,lookup),{status:404});
   assert.equal((await read(va)).selected,null);
   assert.equal(await cb.privateCount(),0);
   await assert.rejects(call(va,alice,{action:'select',avatarId:8,kind:'clone',id:'clone1'}),e=>e.status===404);
  }finally{await va.close();await vb.close()}
 }finally{await Promise.all(nodes.map(closeShared))}
});
