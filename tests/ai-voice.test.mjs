import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {GenericContainer,Wait} from 'testcontainers';
import {createAvatarVoiceService} from '../server/avatar-voice.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {createVoiceConfigStore} from '../server/voice-config.mjs';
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
 const calls=[],wallet='wallet:units:S001';
 await redis(['SET',wallet,1000000]);
 const fetcher=async(url,options)=>{
  if(url.endsWith('/customization')){
   const {action}=JSON.parse(options.body).input;
   calls.push(action);
   return Response.json({output:action==='create_voice'?{voice_id:name+'-private'}:{status:'OK'}});
  }
  if(url.endsWith('/SpeechSynthesizer')){
   calls.push('speech');
   return Response.json({output:{finish_reason:'stop',audio:{url:'https://audio.oss-cn-beijing.aliyuncs.com/test.wav'}},
    usage:{input_tokens:12,output_tokens:30}});
  }
  assert.equal(url,'https://audio.oss-cn-beijing.aliyuncs.com/test.wav');
  return new Response(Buffer.from('RIFF0000WAVE'));
 };
 const options={redis,fetcher,teachingPool:async()=>pool,
  env:{...env,PLATFORM_ORIGIN:env.SKILL_ALLOWED_ORIGIN,PLATFORM_SHARED_STATE:'postgres',TEACHING_DATABASE_URL:connectionString}};
 const gateway=createSkillGateway(options),configs=createVoiceConfigStore(options.env);
 const voices=createAvatarVoiceService({...options,configStore:configs}),other=createAvatarVoiceService(options);
 t.after(async()=>{await voices.close();await other.close();configs.close();await gateway.close();await closeShared(options.env)});
 const admin=body=>request('管理端','A001',body,['models:manage','voice:manage']);
 const actor=configs.authorize(admin({})),student=request('学生端','S001',{});
 assert.equal((await gateway(admin({action:'provider-save',owner:actor.sub,provider,apiKey:'fake-key',workspace:'workspace123'}))).status,200);
 const preset={id:'preset',name:'示范',providerId:'longanhuan_v3.1',description:'',enabled:true};
 assert.equal((await gateway(admin({action:'platform-speech-sync',models:[{id:1,provider,name,
  protocol:'qwen-audio-tts',voice:preset.providerId,inputRate:'0.1',outputRate:'0.2'}]}))).status,200);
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
 // Changing a voice configuration must stop replay of a clip made under the
 // old model/policy, even for the same account and identical request.
 await configs.save(actor,{revision:1,config:{...config,enabled:false,cloneEnabled:false}});
 assert.equal((await other.handle(student,lookup)).preview,null);
 assert.deepEqual(await voices.handle(student,{action:'library-delete',id:created.id}),{deleted:true});
 assert.equal(await redis(['GET',slot]),null);
 await assert.rejects(other.handle(student,lookup),{status:404});
 assert.deepEqual(calls,['create_voice','query_voice','speech','speech','delete_voice']);
 assert.equal(await redis(['GET',wallet]),'999856');
 assert.equal(await redis(['GET','skill:hold:S001']),null);
 const {rows}=await pool.query(`SELECT c.*,s.state,s.units FROM teaching.studio_provider_calls c
  LEFT JOIN teaching.ai_settlements s USING(iss,invocation_id) ORDER BY c.started_at`);
 assert.deepEqual(rows.map(r=>[r.channel,r.input_tokens,r.output_tokens,r.units]),[
  ['voice',null,null,'0'],['speech','12','30','72'],['voice','12','30','72']]);
 assert.ok(rows.every(r=>r.receipt_confirmed&&r.state==='confirmed'&&r.account_key===accountKey(iss,'S001')&&
  r.model===name&&r.model_id==='1'&&r.provider==='bailian'));
 assert.doesNotMatch(JSON.stringify(rows),/私有音色|朗读测试|合成测试|fake-key|S001|audioBase64|-private/);
});
