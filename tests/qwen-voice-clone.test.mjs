import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {createVoiceConfigStore} from '../server/voice-config.mjs';
import {createAvatarVoiceService} from '../server/avatar-voice.mjs';

test('Qwen private voices are available by default and previews use token billing',async()=>{
 const env={PLATFORM_ORIGIN:'https://school.example',SKILL_ALLOWED_ORIGIN:'https://school.example',VOICE_DB:':memory:',
  SKILL_SESSION_SECRET:'session-secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'audience',SKILL_CONFIG_ENCRYPTION_KEY:'encryption-key'};
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 function request(sub,role,permissions=[]){
  const h=enc({alg:'HS256'}),p=enc({iss:'issuer',aud:'audience',sub,role,permissions,exp:Math.floor(Date.now()/1000)+300});
  return {method:'POST',headers:{origin:env.PLATFORM_ORIGIN,authorization:'Bearer '+h+'.'+p+'.'+
   createHmac('sha256',env.SKILL_SESSION_SECRET).update(h+'.'+p).digest('base64url')}};
 }
 const values=new Map([['wallet:units:S001',1000000]]);
 const redis=async cmd=>{
  const [op,k,v]=cmd;
  if(op==='GET')return values.get(k)??null;
  if(op==='SET'){if(cmd.includes('NX')&&values.has(k))return null;values.set(k,v);return 'OK'}
  if(op==='DEL'){values.delete(k);return 1}
  if(op==='INCR'){const n=Number(values.get(k)||0)+1;values.set(k,n);return n}
  if(op==='EXPIRE')return 1;
  if(op==='EVAL'){
   const keys=cmd.slice(3,3+Number(v)),args=cmd.slice(3+Number(v));
   if(k.includes('-- upstream-catalog-v1')){
    if(keys.some((key,i)=>(values.get(key)??'')!==args[i]))return 0;
    keys.forEach((key,i)=>{if(args[keys.length+i])values.set(key,args[keys.length+i])});
    return 1;
   }
   if(k.includes('skill-reserve')||k.includes('voice-token-reserve')){
    const [wallet,hold]=keys,amount=Number(args[1]);
    if(Number(values.get(wallet)||0)<amount)return 0;
    values.set(wallet,Number(values.get(wallet))-amount);values.set(hold,args[2]);return 1;
   }
   if(k.includes('skill-settle')){
    const [wallet,receipt,,,hold]=keys,held=JSON.parse(values.get(hold));
    values.set(wallet,Number(values.get(wallet))+held.units-Number(args[0]));
    values.delete(hold);values.set(receipt,args[1]);return [1,'0'];
   }
  }
  throw Error('Unexpected Redis command '+op);
 };
 const sample=Buffer.alloc(44+24000*2*10);
 sample.write('RIFF');sample.writeUInt32LE(sample.length-8,4);sample.write('WAVEfmt ',8);
 sample.writeUInt32LE(16,16);sample.writeUInt16LE(1,20);sample.writeUInt16LE(1,22);
 sample.writeUInt32LE(24000,24);sample.writeUInt32LE(48000,28);sample.writeUInt16LE(2,32);sample.writeUInt16LE(16,34);
 sample.write('data',36);sample.writeUInt32LE(sample.length-44,40);
 const actions=[],fetcher=async(url,opts)=>{
  if(String(url).endsWith('/customization')){
   const input=JSON.parse(opts.body).input;actions.push(input.action);
   assert.equal(opts.headers.Authorization,'Bearer secret');
   if(input.action==='create_voice'){
    assert.equal(input.target_model,'qwen-audio-3.1-tts-flash');assert.ok(input.audio.startsWith('data:audio/wav;base64,'));
    return Response.json({output:{voice_id:'qwen-audio-3.1-tts-flash-test-123'}});
   }
   return Response.json({output:input.action==='query_voice'?{status:'OK'}:{}});
  }
  if(String(url).endsWith('/SpeechSynthesizer')){
   assert.equal(JSON.parse(opts.body).input.voice,'qwen-audio-3.1-tts-flash-test-123');
   return Response.json({output:{finish_reason:'stop',audio:{url:'https://audio.oss-cn-beijing.aliyuncs.com/test.wav'}},usage:{input_tokens:12,output_tokens:30}});
  }
  return new Response(sample);
 };
 const gateway=createSkillGateway({env,redis,fetcher}),admin=request('A001','管理端',['models:manage','voice:manage']);
 const provider='阿里云百炼（北京）',name='qwen-audio-3.1-tts-flash';
 assert.equal((await gateway({...admin,body:{action:'provider-save',owner:'A001',provider,apiKey:'secret',workspace:'workspace123'}})).status,200);
 assert.equal((await gateway({...admin,body:{action:'platform-speech-sync',models:[{id:1,provider,name,protocol:'qwen-audio-tts',
  voice:'longanhuan_v3.1',inputRate:'0.1',outputRate:'0.2'}]}})).status,200);
 const configs=createVoiceConfigStore(env),voices=createAvatarVoiceService({env,redis,fetcher,configStore:configs});
 try{
  const student=request('S001','学生端'),catalog=await voices.handle({...student,method:'GET'});
  assert.equal(catalog.cloneEnabled,true);assert.equal(catalog.cloneFormat,'wav');
  assert.equal(catalog.enabled,false);assert.equal(configs.read().modelRef.name,name);
  const cloned=await voices.handle(student,{action:'library-clone',name:'教学声音',consent:true,mime:'audio/wav',
   audioBase64:sample.toString('base64'),requestId:'00000000-0000-4000-8000-000000000002'});
  assert.equal(cloned.points,0);assert.deepEqual(actions,['create_voice','query_voice']);
  const preview=await voices.handle(student,{action:'library-preview',id:cloned.id,text:'你好',
   requestId:'00000000-0000-4000-8000-000000000003'});
  assert.equal(preview.points,0.0072);assert.equal(values.get('wallet:units:S001'),999928);
  await assert.rejects(voices.handle(request('S002','学生端'),{action:'library-preview',id:cloned.id,text:'你好',
   requestId:'00000000-0000-4000-8000-000000000004'}));
  await voices.handle(student,{action:'library-delete',id:cloned.id});
  assert.deepEqual(actions,['create_voice','query_voice','delete_voice']);
 }finally{voices.close();configs.close()}
});
