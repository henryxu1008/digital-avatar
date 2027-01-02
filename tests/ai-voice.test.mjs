import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {GenericContainer,Wait} from 'testcontainers';
import {createAvatarVoiceService} from '../server/avatar-voice.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {createVoiceConfigStore} from '../server/voice-config.mjs';
import {voicePostgres} from '../server/voice-postgres.mjs';
import {accountKey,setLimit} from '../server/teaching/ai-limits.ts';
import {migrate} from '../server/teaching/db.ts';
import {env,request} from './managed-skill-fixture.mjs';
import {closeShared} from '../server/shared-state.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';

test('published speech and avatar voices share a model quota across separate wallet receipts',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>container.stop());
 async function redis(command){
  const {exitCode,output}=await container.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  return JSON.parse(output);
 }
 const provider='阿里云百炼（北京）',name='qwen-audio-3.1-tts-flash',iss=env.SKILL_SESSION_ISSUER;
 const calls=[],wallet='wallet:units:S001';let disconnected=false;
 await redis(['SET',wallet,1000000]);
 const fetcher=async(url,options)=>{
  if(url.endsWith('/customization')){
   const {action}=JSON.parse(options.body).input;
   calls.push(action);
   return Response.json({output:action==='create_voice'?{voice_id:name+'-private'}:{status:'OK'}});
  }
  if(url.endsWith('/SpeechSynthesizer')){
   calls.push('speech');
   if(disconnected)throw new TypeError('Controlled provider disconnected after receiving the request');
   return Response.json({output:{finish_reason:'stop',audio:{url:'https://audio.oss-cn-beijing.aliyuncs.com/test.wav'}},
    usage:{input_tokens:12,output_tokens:30}});
  }
  assert.equal(url,'https://audio.oss-cn-beijing.aliyuncs.com/test.wav');
  return new Response(Buffer.from('RIFF0000WAVE'));
 };
 const options={redis,fetcher,teachingPool:async()=>pool,
  env:{...env,PLATFORM_ORIGIN:env.SKILL_ALLOWED_ORIGIN,PLATFORM_SHARED_STATE:'postgres',TEACHING_DATABASE_URL:connectionString}};
 // A directly configured shared-PG gateway has no voice_config revision.
 // Its effective endpoint and credential still bind recovered audio.
 const directEnv={...options.env,VOICE_ENABLED:'true',VOICE_CLONE_ENABLED:'true',
  VOICE_GATEWAY_URL:'http://127.0.0.1:51809',VOICE_GATEWAY_KEY:'direct-fixture-only',
  VOICE_PREVIEW_POINTS:'0.1',VOICE_CLONE_POINTS:'0'};
 let directCalls=0,directDeletes=0,cleanupDown=false;
 const directRedis=async command=>{
  if(cleanupDown&&command[0]==='DEL'&&command[1].startsWith('voice:private-preview:'))throw Error('Controlled expiry-store outage');
  return redis(command);
 };
 const directOptions={...options,env:directEnv,redis:directRedis,fetcher:async(url,init)=>{
  if(init.method==='DELETE'){directDeletes++;return Response.json({})}
  directCalls++;return Response.json({mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64')});
 }};
 const direct=createAvatarVoiceService(directOptions),rotatedEnv={...directEnv,VOICE_GATEWAY_KEY:'rotated-fixture-only'},
  replacedEnv={...directEnv,VOICE_GATEWAY_URL:'http://127.0.0.1:51810'};
 const peerEnv={...directEnv},peer=createAvatarVoiceService({...directOptions,env:peerEnv});
 const rotated=createAvatarVoiceService({...directOptions,env:rotatedEnv}),
  replaced=createAvatarVoiceService({...directOptions,env:replacedEnv});
 t.after(async()=>{for(const [svc,environment] of [[direct,directEnv],[peer,peerEnv],[rotated,rotatedEnv],[replaced,replacedEnv]]){await svc.close();await closeShared(environment)}});
 const owner=request('学生端','S002',{}),directId=randomUUID(),directLookup={action:'library-last-preview',id:directId};
 await voicePostgres(directEnv).add(0,directId,'S002',0,'direct-provider','直连音色',new Date().toISOString());
 assert.equal(await voicePostgres(directEnv).read(),undefined);
 await redis(['SET','wallet:units:S002',100000]);
 const directBody={action:'library-preview',recoverAudio:true,id:directId,requestId:randomUUID(),text:'直连测试'};
 assert.equal((await direct.handle({...owner,method:'GET'})).privatePreviewRecovery,true);
 await direct.handle(owner,directBody);
 assert.ok((await direct.handle(owner,directLookup)).preview);
 assert.ok((await peer.handle(owner,directLookup)).preview);
 assert.equal((await rotated.handle(owner,directLookup)).preview,null);
 assert.equal((await replaced.handle(owner,directLookup)).preview,null);
 await assert.rejects(rotated.handle(owner,directBody),{status:409});
 assert.equal(directCalls,1);assert.equal(await redis(['GET','wallet:units:S002']),'99000');
 // The owner can withdraw a voice even if the optional Redis cache cannot
 // be removed. Prove the encrypted bytes still exist, and the authorization
 // row makes them unreadable again after the cache is reachable.
 const directSlots=await redis(['KEYS','voice:private-preview:*']);assert.equal(directSlots.length,1);
 const remembered=await redis(['GET',directSlots[0]]);assert.ok(remembered);
 cleanupDown=true;
 assert.deepEqual(await direct.handle(owner,{action:'library-delete',id:directId}),{deleted:true});
 assert.equal(directDeletes,1);
 cleanupDown=false;
 assert.equal(await redis(['GET',directSlots[0]]),remembered);
 await assert.rejects(peer.handle(owner,directLookup),{status:404});
 await assert.rejects(peer.handle(owner,directBody),{status:400});
 assert.equal(directCalls,1);assert.equal(await redis(['GET','wallet:units:S002']),'99000');
 await redis(['DEL',directSlots[0]]);
 const gateway=createSkillGateway(options),configs=createVoiceConfigStore(options.env);
 const voices=createAvatarVoiceService({...options,configStore:configs}),other=createAvatarVoiceService(options);
 t.after(async()=>{await voices.close();await other.close();configs.close();await gateway.close();await closeShared(options.env)});
 const admin=body=>request('管理端','A001',body,['models:manage','voice:manage']);
 const actor=configs.authorize(admin({})),student=request('学生端','S001',{});
 assert.equal((await gateway(admin({action:'provider-save',owner:actor.sub,provider,apiKey:'fake-key',workspace:'workspace123'}))).status,200);
 const preset={id:'preset',name:'示范',providerId:'longanhuan_v3.1',description:'',enabled:true};
 const publication={id:1,provider,name,protocol:'qwen-audio-tts',voice:preset.providerId,inputRate:'0.1',outputRate:'0.2'};
 const publish=async models=>assert.equal((await gateway(admin({action:'platform-speech-sync',models}))).status,200);
 await publish([publication]);
 const config={provider:'model',modelRef:{id:1,provider,name},enabled:true,cloneEnabled:true,
  clonePoints:'0',previewPoints:'0',presets:[preset]};
 await configs.save(actor,{revision:0,config});
 const wav=Buffer.alloc(44+160000);
 wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
 wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
 wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
 const clone={action:'library-clone',requestId:randomUUID(),name:'私有音色',consent:true,
  mime:'audio/wav',audioBase64:wav.toString('base64')};
 const limit=dailyCalls=>setLimit(pool,iss,{scope:'model',subject:name,dailyCalls});
 await limit(0);
 await assert.rejects(voices.handle(student,{...clone,consent:false}),{status:400});
 await assert.rejects(voices.handle(student,clone),{status:429});
 await assert.rejects(voices.testPreset(preset.id,actor),{status:429});
 await assert.rejects(voices.testDraft(actor,{config,id:preset.id}),{status:429});
 assert.deepEqual(calls,[]);
 await limit(1);
 const created=await voices.handle(student,clone);
 assert.deepEqual(await voices.handle(student,clone),created);
 assert.deepEqual(calls,['create_voice','query_voice']);
 const speech=request('学生端','S001',{action:'managed-qwen-speech',modelId:1,id:randomUUID(),text:'合成测试'});
 assert.equal((await gateway(speech)).status,429);
 const body={action:'library-preview',recoverAudio:true,id:created.id,modelId:42,requestId:randomUUID(),text:'朗读测试'};
 await assert.rejects(voices.handle(request('学生端','S002',{}),body),{status:400});
 await assert.rejects(voices.handle(student,body),{status:429});
 assert.equal(await redis(['GET',wallet]),'1000000');
 await limit(3);
 assert.equal((await gateway(speech)).status,200);
 const original=await voices.handle(student,body);assert.equal(original.points,0.0072);
 const again=await other.handle(student,body);
 assert.equal(again.requestId,body.requestId);assert.equal(again.audioBase64,original.audioBase64);
 const lookup={action:'library-last-preview',id:created.id};
 assert.deepEqual((await other.handle(student,lookup)).preview,again);
 await assert.rejects(other.handle(request('学生端','S002',{}),lookup),{status:404});
 await assert.rejects(other.handle(student,{...body,text:'换稿'}),{status:409});
 assert.deepEqual(calls,['create_voice','query_voice','speech','speech']);
 const [slot]=await redis(['KEYS','voice:private-preview:*']);assert.ok(slot);
 const ttl=await redis(['TTL',slot]);assert.ok(ttl>0&&ttl<=600);
 assert.doesNotMatch(await redis(['GET',slot]),/audioBase64|朗读测试|UklG/);
 // The original wallet receipt and permanent ledger do not carry the media.
 const receiptKey='voice:receipt:S001:'+body.requestId;
 assert.doesNotMatch(await redis(['GET',receiptKey]),/audioBase64|朗读测试|UklG/);
 const receipt=await redis(['GET',receiptKey]);
 await redis(['DEL',receiptKey]);
 await assert.rejects(other.handle(student,body),{status:409});
 await redis(['SET',receiptKey,receipt,'EX',86400]);
 await assert.rejects(voices.handle(student,{...body,requestId:randomUUID()}),{status:429});
 // An unchanged publication is harmless. Independently withdrawing the
 // model invalidates the original binding even after exact re-publication.
 await publish([publication]);
 assert.deepEqual((await other.handle(student,lookup)).preview,again);
 await publish([]);
 assert.equal((await configs.read()).revision,1);
 assert.equal((await other.handle(student,lookup)).preview,null);
 await assert.rejects(other.handle(student,body),{status:409});
 await publish([publication]);
 assert.equal((await other.handle(student,lookup)).preview,null);
 assert.equal(await redis(['GET',wallet]),'999856');
 // A supplier may have received the request before the connection fails.
 // No wallet receipt exists; the existing PostgreSQL dispatch prevents
 // retransmission across service instances or when opt-in is turned off.
 await limit(4);disconnected=true;
 const uncertain={...body,requestId:randomUUID()};
 await assert.rejects(voices.handle(student,uncertain),{status:409,message:'原私人试听调用记录待核对，请勿重复发起。'});
 disconnected=false;
 await assert.rejects(other.handle(student,uncertain),{status:409,message:'原私人试听调用记录待核对，请勿重复发起。'});
 await assert.rejects(other.handle(student,{...uncertain,recoverAudio:false}),{status:409,message:'原私人试听调用记录待核对，请勿重复发起。'});
 // All of these otherwise eligible actions share the same original voice
 // receipt namespace. They cannot change the original private intent.
 const avatarPreview={action:'preview',avatarId:91,kind:'clone',id:created.id,text:body.text};
 await voices.handle(student,{action:'select',avatarId:91,kind:'clone',id:created.id});
 for(const changed of [avatarPreview,{action:'official-preview',id:preset.id,text:body.text},clone]){
  await assert.rejects(other.handle(student,{...changed,requestId:uncertain.requestId}),{status:409,message:'原私人试听调用记录待核对，请勿重复发起。'});
 }
 await assert.rejects(other.handle(request('管理端','S001',{},['products:manage']),{
  action:'review-preview',ownerId:'S001',avatarId:91,text:body.text,requestId:uncertain.requestId
 }),{status:409,message:'原私人试听调用记录待核对，请勿重复发起。'});
 assert.equal(await redis(['GET','voice:receipt:S001:'+uncertain.requestId]),null);
 assert.deepEqual(calls,['create_voice','query_voice','speech','speech','speech']);
 assert.equal(await redis(['GET',wallet]),'999856');
 await limit(5);
 const latest={...body,requestId:randomUUID()};
 await voices.handle(student,latest);assert.ok((await other.handle(student,lookup)).preview);
 const credential=()=>gateway(admin({action:'provider-save',owner:actor.sub,provider,apiKey:'fake-key',workspace:'workspace123'}));
 assert.equal((await gateway(admin({action:'provider-clear',owner:actor.sub,provider}))).status,200);
 assert.equal((await other.handle(student,lookup)).preview,null);
 assert.equal((await credential()).status,200);
 assert.equal((await other.handle(student,lookup)).preview,null);
 assert.equal((await configs.read()).revision,1);
 // A genuinely new ordinary avatar preview still uses the unchanged
 // provider/price/receipt path, not the private recovery slot.
 await limit(6);
 const ordinary={...avatarPreview,requestId:randomUUID()};
 assert.equal((await voices.handle(student,ordinary)).points,0.0072);
 assert.equal(await redis(['GET',wallet]),'999712');
 // Changing a voice configuration must stop replay of a clip made under the
 // old model/policy, even for the same account and identical request.
 await configs.save(actor,{revision:1,config:{...config,enabled:false,cloneEnabled:false}});
 assert.equal((await other.handle(student,lookup)).preview,null);
 assert.deepEqual(await voices.handle(student,{action:'library-delete',id:created.id}),{deleted:true});
 assert.equal(await redis(['GET',slot]),null);
 await assert.rejects(other.handle(student,lookup),{status:404});
 assert.deepEqual(calls,['create_voice','query_voice','speech','speech','speech','speech','speech','delete_voice']);
 assert.equal(await redis(['GET',wallet]),'999712');
 assert.equal(await redis(['GET','skill:hold:S001']),null);
 const {rows}=await pool.query(`SELECT c.*,s.state,s.units FROM teaching.studio_provider_calls c
  LEFT JOIN teaching.ai_settlements s USING(iss,invocation_id) WHERE c.account_key=$1 ORDER BY c.started_at`,[accountKey(iss,'S001')]);
 assert.deepEqual(rows.map(r=>[r.channel,r.input_tokens,r.output_tokens,r.units]),[
  ['voice',null,null,'0'],['speech','12','30','72'],['voice','12','30','72'],['voice',null,null,null],['voice','12','30','72'],['voice','12','30','72']]);
 assert.deepEqual(rows.map(r=>r.private_voice_preview),[false,false,true,true,true,false]);
 assert.ok(rows.every(r=>r.account_key===accountKey(iss,'S001')&&r.model===name&&r.model_id==='1'&&r.provider==='bailian'));
 assert.equal(rows[3].outcome,'network');assert.equal(rows[3].receipt_confirmed,false);
 assert.ok(rows.filter((_,i)=>i!==3).every(r=>r.receipt_confirmed&&r.state==='confirmed'));
 assert.doesNotMatch(JSON.stringify(rows),/私有音色|朗读测试|合成测试|fake-key|S001|audioBase64|-private/);
});
