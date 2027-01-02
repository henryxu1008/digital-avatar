import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {synthesizeQwen,qwenSpeechEndpoint} from '../server/qwen-speech.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';

function wav(){
 const b=Buffer.alloc(46);b.write('RIFF');b.writeUInt32LE(38,4);b.write('WAVEfmt ',8);
 b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(24000,24);
 b.writeUInt32LE(48000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(2,40);return b;
}
test('Qwen native request uses workspace and validates returned usage and audio URL',async()=>{
 const calls=[],fetcher=async(url,opts)=>{
  calls.push([url,opts]);
  if(calls.length===1)return Response.json({output:{finish_reason:'stop',audio:{url:'http://audio.oss-cn-beijing.aliyuncs.com/test.wav?signature=test'}},usage:{input_tokens:12,output_tokens:30}});
  return new Response(wav());
 };
 const r=await synthesizeQwen({workspace:'workspace123',region:'cn-beijing',credential:'secret',model:'qwen-audio-3.1-tts-flash',voice:'longanhuan_v3.1',text:'你好',fetcher});
 assert.equal(calls[0][0],qwenSpeechEndpoint('workspace123','cn-beijing'));
 assert.equal(calls[0][1].headers.Authorization,'Bearer secret');
 assert.deepEqual(JSON.parse(calls[0][1].body).input,{text:'你好',voice:'longanhuan_v3.1',format:'wav',sample_rate:24000});
 assert.equal(calls[1][1].headers,undefined);
 assert.equal(calls[1][0],'https://audio.oss-cn-beijing.aliyuncs.com/test.wav?signature=test');
 assert.equal(r.inputTokens,12);assert.equal(r.outputTokens,30);assert.equal(r.mime,'audio/wav');
 await assert.rejects(synthesizeQwen({workspace:'bad/host',region:'cn-beijing',credential:'secret',model:'qwen-audio-3.1-tts-flash',voice:'alloy',text:'你好',fetcher}));
 await assert.rejects(synthesizeQwen({workspace:'workspace123',region:'cn-beijing',credential:'secret',model:'qwen-audio-3.1-tts-flash',voice:'alloy',text:'你好',
  fetcher:async()=>Response.json({output:{finish_reason:'stop',audio:{url:'https://evil.example/audio'}},usage:{input_tokens:1,output_tokens:1}})}));
});

test('Qwen reports actionable provider errors without exposing credentials',async()=>{
 await assert.rejects(synthesizeQwen({workspace:'workspace123',region:'cn-beijing',credential:'secret',
  model:'qwen-audio-3.1-tts-flash',voice:'longanhuan_v3.1',text:'你好',
  fetcher:async()=>Response.json({code:'InvalidApiKey',request_id:'req-123',message:'secret'},{status:401})}),
  e=>e.message.includes('HTTP 401')&&e.message.includes('InvalidApiKey')&&!e.message.includes('secret'));
});

test('published Qwen speech charges actual input and output tokens on the server',async()=>{
 const env={PLATFORM_ORIGIN:'https://school.example',SKILL_ALLOWED_ORIGIN:'https://school.example',
  SKILL_SESSION_SECRET:'session-secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'audience',SKILL_CONFIG_ENCRYPTION_KEY:'encryption-key'};
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 function request(sub,role,permissions=[]){
  const h=enc({alg:'HS256'}),p=enc({iss:'issuer',aud:'audience',sub,role,permissions,exp:Math.floor(Date.now()/1000)+300});
  return {method:'POST',headers:{origin:env.PLATFORM_ORIGIN,authorization:'Bearer '+h+'.'+p+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(h+'.'+p).digest('base64url')}};
 }
 const values=new Map([['wallet:units:S001',1000000]]);
 const redis=async cmd=>{
  const [op,k,v]=cmd;
  if(op==='GET')return values.get(k)??null;
  if(op==='SET'){if(cmd.includes('NX')&&values.has(k))return null;values.set(k,v);return 'OK'}
  if(op==='DEL'){values.delete(k);return 1}
  if(op==='EVAL'){
   const keys=cmd.slice(3,3+Number(v)),args=cmd.slice(3+Number(v));
   if(k.includes('-- upstream-catalog-v1')){
    if(keys.some((key,i)=>(values.get(key)??'')!==args[i]))return 0;
    keys.forEach((key,i)=>{if(args[keys.length+i])values.set(key,args[keys.length+i])});
    return 1;
   }
   if(k.includes('voice-token-reserve')){const [wallet,hold]=keys;
    const units=Math.min(Number(values.get(wallet)||0),Number(args[1]));if(units<=0)return 0;
    values.set(wallet,Number(values.get(wallet))-units);values.set(hold,JSON.stringify({...JSON.parse(args[2]),units}));return 1}
   if(k.includes('skill-reserve')){const [wallet,hold]=keys;if(Number(values.get(wallet)||0)<Number(args[1]))return 0;
    values.set(wallet,Number(values.get(wallet))-Number(args[1]));values.set(hold,args[2]);return 1}
   if(k.includes('skill-settle')){const [wallet,receipt,,,hold]=keys,held=JSON.parse(values.get(hold));
    values.set(wallet,Number(values.get(wallet))+held.units-Number(args[0]));values.delete(hold);values.set(receipt,args[1]);return [1,'0']}
  }
  throw Error('Unexpected command '+op);
 };
 const fetcher=async url=>String(url).includes('/SpeechSynthesizer')?
  Response.json({output:{finish_reason:'stop',audio:{url:'https://audio.oss-cn-beijing.aliyuncs.com/test.wav'}},usage:{input_tokens:12,output_tokens:30}}):new Response(wav());
 const gateway=createSkillGateway({env,redis,fetcher}),admin=request('A001','管理端',['models:manage']);
 const provider='阿里云百炼（北京）',name='qwen-audio-3.1-tts-flash';
 assert.equal((await gateway({...admin,body:{action:'provider-save',owner:'A001',provider,apiKey:'secret',workspace:'workspace123'}})).status,200);
 assert.equal((await gateway({...admin,body:{action:'platform-speech-sync',models:[{id:1,provider,name,protocol:'qwen-audio-tts',
  voice:'longanhuan_v3.1',inputRate:'0.1',outputRate:'0.2'}]}})).status,200);
 const req={...request('S001','学生端'),body:{action:'managed-qwen-speech',modelId:1,text:'你好',id:'00000000-0000-4000-8000-000000000001'}};
 const response=await gateway(req);
 assert.equal(response.status,200);assert.equal(response.body.points,0.0072);
 assert.equal(values.get('wallet:units:S001'),999928);
 assert.equal((await gateway(req)).body.points,0.0072);assert.equal(values.get('wallet:units:S001'),999928);
 values.set('wallet:units:S001',100);
 const low=await gateway({...req,body:{...req.body,id:'00000000-0000-4000-8000-000000000002'}});
 assert.equal(low.status,200);assert.equal(values.get('wallet:units:S001'),28);
});
