import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createSkillGateway,resolveVoiceModelRate} from '../server/skill-gateway.mjs';
import {createVoiceConfigStore} from '../server/voice-config.mjs';
import {createAvatarVoiceService} from '../server/avatar-voice.mjs';

test('managed speech reuses the server provider key without exposing it',async()=>{
 const env={PLATFORM_ORIGIN:'https://school.example',SKILL_ALLOWED_ORIGIN:'https://school.example',
  SKILL_SESSION_SECRET:'session-secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'audience',
  SKILL_CONFIG_ENCRYPTION_KEY:'encryption-key',VOICE_DB:':memory:'};
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const head=encode({alg:'HS256'}),body=encode({iss:'issuer',aud:'audience',sub:'A001',role:'管理端',
  permissions:['models:manage','voice:manage'],exp:Math.floor(Date.now()/1000)+300});
 const req={method:'POST',headers:{origin:env.PLATFORM_ORIGIN,authorization:'Bearer '+head+'.'+body+'.'+
  createHmac('sha256',env.SKILL_SESSION_SECRET).update(head+'.'+body).digest('base64url')}};
 let pausePublication;
 const values=new Map([['wallet:units:S001',100000]]),redis=async cmd=>{
  const [op,k,v]=cmd;
  if(op==='GET')return values.get(k)??null;
  if(op==='SET'){if(cmd.includes('NX')&&values.has(k))return null;values.set(k,v);return 'OK'}
  if(op==='DEL'){values.delete(k);return 1}
  if(op==='INCR'){const n=Number(values.get(k)||0)+1;values.set(k,n);return n}
  if(op==='EXPIRE')return 1;
  if(op==='EVAL'){
   const keys=cmd.slice(3,3+Number(v)),args=cmd.slice(3+Number(v));
   if(k.includes('-- upstream-catalog-v1')){
    if(pausePublication){const pause=pausePublication;pausePublication=undefined;await pause()}
    if(keys.some((key,i)=>(values.get(key)??'')!==args[i]))return 0;
    keys.forEach((key,i)=>{if(args[keys.length+i])values.set(key,args[keys.length+i])});
    return 1;
   }
   if(k.includes('skill-reserve')){const [wallet,hold]=keys;if(Number(values.get(wallet)||0)<Number(args[1]))return 0;
    values.set(wallet,Number(values.get(wallet))-Number(args[1]));values.set(hold,args[2]);return 1}
   if(k.includes('skill-settle')){const [wallet,receipt,,,hold]=keys,held=JSON.parse(values.get(hold));
    values.set(wallet,Number(values.get(wallet))+held.units-Number(args[0]));values.delete(hold);values.set(receipt,args[1]);return [1,'0']}
  }
  throw Error('Unexpected ledger command '+op);
 };
 const gateway=createSkillGateway({env,redis});
 const saved=await gateway({...req,body:{action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'private-key'}});
 assert.equal(saved.status,200);
 const store=createVoiceConfigStore(env),voice=createAvatarVoiceService({env,redis,configStore:store,fetcher:async(url,options)=>{
  assert.equal(url,'https://api.openai.com/v1/audio/speech');
  assert.equal(options.headers.Authorization,'Bearer private-key');
  assert.equal(JSON.parse(options.body).model,'tts-1');assert.equal(JSON.parse(options.body).voice,'alloy');
  const wav=Buffer.alloc(44+19200);wav.write('RIFF',0);wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);
  wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(19200,40);
  return new Response(wav);
 }});
 try{
  const speech={id:1,provider:'OpenAI',name:'tts-1',rate:'0.1'};
  const published=await gateway({...req,body:{action:'platform-speech-sync',models:[speech]}});
  assert.equal(published.status,200);
  const ref={id:1,provider:'OpenAI',name:'tts-1',owner:'A001',issuer:'issuer'};
  assert.equal(await resolveVoiceModelRate(ref,env,redis),0.1);
  const actor=store.authorize(req),config={provider:'model',endpoint:'',modelRef:{id:1,provider:'OpenAI',name:'tts-1'},
   enabled:true,cloneEnabled:false,clonePoints:'0',previewPoints:'0',
   presets:[{id:'alloy',providerId:'alloy',name:'自然音色',description:'',enabled:true}]};
  await voice.validateModel(actor,{config});
  assert.equal((await voice.testDraft(actor,{config,id:'alloy'})).mime,'audio/wav');
  assert.equal((await voice.testDraft(actor,{config:{...config,presets:[{...config.presets[0],name:''}]},id:'alloy'})).mime,'audio/wav');
  assert.equal(store.read(),null);
  await assert.rejects(voice.testDraft({...actor,permissions:['voice:manage']},{config,id:'alloy'}),e=>e.status===403);
  const result=store.save(actor,{config,revision:0});
  assert.equal(result.modelOwner,undefined);assert.equal(result.secret,undefined);
  assert.equal((await voice.testPreset('alloy')).mime,'audio/wav');
  const studentBody=encode({iss:'issuer',aud:'audience',sub:'S001',role:'学生端',exp:Math.floor(Date.now()/1000)+300});
  const student={method:'POST',headers:{origin:env.PLATFORM_ORIGIN,authorization:'Bearer '+head+'.'+studentBody+'.'+
   createHmac('sha256',env.SKILL_SESSION_SECRET).update(head+'.'+studentBody).digest('base64url')}};
  const preview=await voice.handle(student,{action:'preview',avatarId:1,kind:'preset',id:'alloy',text:'你好',
   requestId:'00000000-0000-4000-8000-000000000001'});
  assert.equal(preview.seconds,2);assert.equal(preview.points,0.2);assert.equal(values.get('wallet:units:S001'),98000);
  await gateway({...req,body:{action:'platform-speech-sync',models:[{...speech,rate:'0.2'}]}});
  assert.equal(await resolveVoiceModelRate(ref,env,redis),0.2);
  let resume,notify;
  const reached=new Promise(r=>{notify=r});
  pausePublication=()=>new Promise(r=>{resume=r;notify()});
  const stale=gateway({...req,body:{action:'platform-speech-sync',models:[{...speech,rate:'0.2'}]}});
  await reached;
  assert.equal((await gateway({...req,body:{action:'platform-speech-sync',models:[]}})).status,200);
  resume();
  assert.equal((await stale).status,409);
  await assert.rejects(resolveVoiceModelRate(ref,env,redis),e=>e.status===409);
  await assert.rejects(voice.availablePresets(),e=>e.status===409);
  await assert.rejects(voice.validateModel({...actor,permissions:['voice:manage']},{config}),e=>e.status===403);
  assert.throws(()=>store.save(actor,{config:{...config,cloneEnabled:true},revision:1}),e=>e.status===400);
  values.clear();
  await assert.rejects(voice.testPreset('alloy'),e=>e.status===409);
 }finally{voice.close();store.close()}
});
