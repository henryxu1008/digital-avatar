import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createVoiceConfigStore} from '../server/voice-config.mjs';
import {createAvatarVoiceService} from '../server/avatar-voice.mjs';

test('admin voice configuration is encrypted, revisioned and shared with student catalog',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'voice-config-')),env={VOICE_DB:join(dir,'voice.sqlite'),
  PLATFORM_ORIGIN:'https://school.example',SKILL_SESSION_SECRET:'session-secret',SKILL_SESSION_ISSUER:'issuer',
  SKILL_SESSION_AUDIENCE:'audience',SKILL_CONFIG_ENCRYPTION_KEY:'a-long-encryption-key'};
 const request=(role,permissions=[])=>{const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const head=encode({alg:'HS256'}),body=encode({iss:'issuer',aud:'audience',sub:'A001',role,permissions,exp:Math.floor(Date.now()/1000)+300});
  return {method:'POST',headers:{origin:env.PLATFORM_ORIGIN,authorization:'Bearer '+head+'.'+body+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(head+'.'+body).digest('base64url')}}};
 const store=createVoiceConfigStore(env),voice=createAvatarVoiceService({env,configStore:store,fetcher:async(url,options)=>{
  assert.equal(url,'https://voice.example/voices');assert.equal(options.headers.Authorization,'Bearer secret-provider-key');
  return Response.json({voices:[{providerId:'provider1',name:'教学音色',description:'清晰'}]});
 }});
 const config={provider:'gateway',endpoint:'https://voice.example',enabled:true,cloneEnabled:false,clonePoints:'2',previewPoints:'0.1',
  presets:[{id:'teaching',providerId:'provider1',name:'教学音色',description:'清晰',enabled:true}]};
 try{
  assert.throws(()=>store.authorize(request('学生端',['voice:manage'])),e=>e.status===403);
  assert.throws(()=>store.authorize(request('管理端')),e=>e.status===403);
  const actor=store.authorize(request('管理端',['voice:manage']));
  const saved=store.save(actor,{config,key:'secret-provider-key',revision:0});
  assert.equal(saved.hasKey,true);assert.equal(saved.secret,undefined);assert.equal(saved.revision,1);
  assert(!readFileSync(env.VOICE_DB).includes(Buffer.from('secret-provider-key')));
  assert.throws(()=>store.save(actor,{config,key:'',revision:0}),e=>e.status===409);
  assert.throws(()=>store.save(actor,{config:{...config,endpoint:'https://other.example'},key:'',revision:1}),e=>e.status===409);
  assert.throws(()=>store.save(actor,{config:{...config,endpoint:'https://other.example',presets:[]},key:'',revision:1}),e=>e.status===400);
  assert.throws(()=>store.save(actor,{config:{...config,presets:[{...config.presets[0],providerId:'other'}]},key:'',revision:1}),e=>e.status===409);
  assert.throws(()=>store.save(actor,{config:{...config,presets:[...config.presets,{...config.presets[0],id:'second'}]},key:'',revision:1}),e=>e.status===400);
  const catalog=await voice.handle({...request('学生端'),method:'GET'});
  assert.equal(catalog.presets[0].name,'教学音色');assert.equal(catalog.presets[0].providerId,undefined);assert.equal(catalog.cloneEnabled,false);
  assert.equal((await voice.availablePresets()).voices[0].providerId,'provider1');
  await voice.handle(request('学生端'),{action:'select',avatarId:1,kind:'preset',id:'teaching'});
  store.save(actor,{config:{...config,presets:[{...config.presets[0],enabled:false}],cloneEnabled:true},key:'',revision:1});
  assert.equal((await voice.handle(request('学生端'),{action:'list',avatarId:1})).selectionUnavailable,true);
  await voice.handle(request('学生端'),{action:'select',avatarId:1,kind:'default'});
  assert.equal((await voice.handle(request('学生端'),{action:'list',avatarId:1})).selected,null);
  store.save(actor,{config:{...config,enabled:false},key:'',revision:2});
  assert.equal((await voice.handle({...request('教师端'),method:'GET'})).enabled,false);
  await assert.rejects(voice.handle(request('学生端'),{action:'select',avatarId:1,kind:'preset',id:'teaching'}),e=>e.status===403);
  assert.equal(store.history().length,3);
  const db=new DatabaseSync(env.VOICE_DB);
  try{db.prepare('INSERT INTO voices(id,owner,avatar,provider,name,created) VALUES(?,?,?,?,?,?)').run('private1','S001',1,'providerVoice','私人声音',new Date().toISOString())}finally{db.close()}
  assert.equal(store.privateCount(),1);
  assert.throws(()=>store.save(actor,{config:{...config,presets:[]},key:'rotated-key',revision:3}),e=>e.status===409);
  assert.throws(()=>store.save(actor,{config:{...config,endpoint:'https://other.example',presets:[]},key:'other-key',revision:3,confirmKeyRotation:true}),e=>e.status===409);
  assert.equal(store.save(actor,{config,key:'rotated-key',revision:3,confirmKeyRotation:true}).revision,4);
 }finally{voice.close();store.close();rmSync(dir,{recursive:true,force:true})}
});
