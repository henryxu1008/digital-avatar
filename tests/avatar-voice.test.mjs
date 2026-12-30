import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
import {createAvatarVoiceService} from '../server/avatar-voice.mjs';

const env={PLATFORM_ORIGIN:'https://platform.example.edu',SKILL_SESSION_SECRET:'test-secret',
 SKILL_SESSION_ISSUER:'test',SKILL_SESSION_AUDIENCE:'platform',VOICE_PROVIDER:'gateway',
 VOICE_GATEWAY_URL:'https://voice.example.edu',VOICE_GATEWAY_KEY:'server-key',VOICE_DB:':memory:',
 VOICE_PRESETS_JSON:JSON.stringify([{id:'teacher',name:'教学音色',description:'自然',providerId:'voice1'}]),
 VOICE_CLONE_POINTS:'2',VOICE_PREVIEW_POINTS:'0.1'};
function request(sub='S001',role='学生端',permissions=[]){
 const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const head=encode({alg:'HS256'}),body=encode({iss:'test',aud:'platform',sub,role,permissions,exp:Math.floor(Date.now()/1000)+300});
 const token=head+'.'+body+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(head+'.'+body).digest('base64url');
 return {method:'POST',headers:{origin:env.PLATFORM_ORIGIN,authorization:'Bearer '+token}};
}
function setup(){
 const values=new Map([['wallet:units:S001',100000],['wallet:units:T001',100000]]),calls=[];
 const redis=async command=>{
  const [op,a,b,c,...rest]=command;
  if(op==='GET')return values.get(a)??null;
  if(op==='SET'){if(command.includes('NX')&&values.has(a))return null;values.set(a,b);return 'OK'}
  if(op==='DEL'){values.delete(a);return 1}
  if(op==='INCR'){const n=Number(values.get(a)||0)+1;values.set(a,n);return n}
  if(op==='EXPIRE')return 1;
  if(op==='EVAL'){
   const script=a,keys=command.slice(3,3+Number(b)),args=command.slice(3+Number(b));
   if(script.includes('skill-free-record')){const previous=values.get(keys[0]);if(previous)return previous;values.set(keys[0],args[0]);values.set(keys[1],args[1]);values.set(keys[2],args[1]);return args[0]}
   if(script.includes("return tonumber(redis.call('GET',KEYS[1])"))return Number(values.get(keys[0])||0);
   if(script.includes('skill-reserve')){
    const [wallet,hold]=keys;if(values.has(hold))return -1;
    const units=Number(args[1]);if(Number(values.get(wallet)||0)<units)return 0;
    values.set(wallet,Number(values.get(wallet))-units);values.set(hold,args[2]);return 1;
   }
   if(script.includes('skill-release')){
    const [wallet,hold]=keys,raw=values.get(hold);
    if(raw&&JSON.parse(raw).id===args[0]){values.set(wallet,Number(values.get(wallet))+JSON.parse(raw).units);values.delete(hold)}return 1;
   }
   if(script.includes('skill-settle')){
    const [wallet,receipt,,,hold]=keys,raw=values.get(hold);if(!raw)return [0,'0'];
    const held=JSON.parse(raw);if(held.id!==args[3])return [0,'0'];
    values.set(wallet,Number(values.get(wallet))+held.units-Number(args[0]));values.delete(hold);values.set(receipt,args[1]);return [1,'0'];
   }
  }
  throw Error('Unexpected Redis command '+op);
 };
 const fetcher=async(url,options)=>{
  calls.push({url,options});
  if(options.method==='DELETE')return new Response(null,{status:204});
  const body=JSON.parse(options.body);
  if(url.endsWith('/voices/clone'))return Response.json({voiceId:'clone123'});
  if(url.endsWith('/speech'))return Response.json({mime:'audio/wav',audioBase64:Buffer.from('RIFF0000WAVE').toString('base64')});
  throw Error('Unexpected upstream '+body);
 };
 return {service:createAvatarVoiceService({env,redis,fetcher}),values,calls};
}
const wav=Buffer.from('RIFF0000WAVE').toString('base64');
const clone={action:'clone',avatarId:101,name:'我的声音',consent:true,mime:'audio/wav',audioBase64:wav,requestId:'00000000-0000-4000-8000-000000000001'};

test('insufficient voice balance reports available and estimated reservation without calling the provider',async()=>{
 const {service,values,calls}=setup();values.set('wallet:units:S001',500);
 try{
  await assert.rejects(service.handle(request(),{action:'official-preview',id:'teacher',text:'你好',
   requestId:'00000000-0000-4000-8000-000000000020'}),e=>e.status===402&&/服务端当前可用 0\.0500 积分/.test(e.message));
  assert.equal(values.get('wallet:units:S001'),500);assert.equal(calls.length,0);
 }finally{service.close()}
});

test('official speech uses enabled platform presets and charges the requesting account',async()=>{
 const {service,values,calls}=setup();
 const body={action:'official-preview',id:'teacher',text:'你好',requestId:'00000000-0000-4000-8000-000000000010'};
 try{
  const result=await service.handle(request(),body);
  assert.equal(result.mime,'audio/wav');
  assert.equal(values.get('wallet:units:S001'),99000);
  assert.equal(JSON.parse(calls[0].options.body).voiceId,'voice1');
  await assert.rejects(service.handle(request(),{...body,id:'private-id',requestId:'00000000-0000-4000-8000-000000000011'}),e=>e.status===400);
  assert.equal(values.get('wallet:units:S001'),99000);
 }finally{service.close()}
});

test('voice cloning, selection, preview and deletion are isolated and charged once',async()=>{
 const {service,values,calls}=setup();
 try{
  const catalog=await service.handle({...request(),method:'GET'});assert.equal(catalog.presets[0].name,'教学音色');
  await assert.rejects(service.handle(request(),{...clone,consent:false}),e=>e.status===400);
  const voice=await service.handle(request(),clone);assert.equal(voice.points,2);
  assert.equal((await service.handle(request(),clone)).id,voice.id);assert.equal(calls.length,1);
  assert.equal(values.get('wallet:units:S001'),80000);
  await assert.rejects(service.handle(request('T001','教师端'),{action:'select',avatarId:101,kind:'clone',id:voice.id}),e=>e.status===404);
  await service.handle(request(),{action:'select',avatarId:102,kind:'clone',id:voice.id});
  assert.equal((await service.handle(request(),{action:'library'})).clones[0].id,voice.id);
  assert.equal((await service.handle(request('T001','教师端'),{action:'library'})).clones.length,0);
  await assert.rejects(service.handle(request('T001','教师端'),{action:'library-delete',id:voice.id}),e=>e.status===404);
  const rename={action:'library-rename',id:voice.id,expectedName:voice.name,name:'更新后的声音'};
  await service.handle(request(),rename);
  await service.handle(request(),rename);
  await assert.rejects(service.handle(request(),{...rename,name:'过期修改'}),e=>e.status===409);
  assert.equal((await service.handle(request(),{action:'library'})).clones[0].name,'更新后的声音');
  await service.handle(request(),{action:'select',avatarId:101,kind:'clone',id:voice.id});
  const list=await service.handle(request(),{action:'list',avatarId:101});assert.equal(list.selected.id,voice.id);
  const preview=await service.handle(request(),{action:'preview',avatarId:101,kind:'clone',id:voice.id,text:'你好',requestId:'00000000-0000-4000-8000-000000000002'});
  assert.equal(preview.mime,'audio/wav');assert.equal(values.get('wallet:units:S001'),79000);
  await service.handle(request(),{action:'library-delete',id:voice.id});
  const afterDelete=calls.length;
  await assert.rejects(service.handle(request(),clone),e=>e.status===404);
  assert.equal(calls.length,afterDelete);
  assert.equal(values.get('wallet:units:S001'),79000);
  assert.equal((await service.handle(request(),{action:'list',avatarId:101})).selected,null);
  assert.equal((await service.handle(request(),{action:'list',avatarId:102})).selected,null);
 }finally{service.close()}
});

test('service reviewers preview only the selected voice without charging the author',async()=>{
 const {service,values,calls}=setup();
 const reviewer=request('A001','管理端',['products:manage']);
 try{
  const voice=await service.handle(request(),clone);
  await service.handle(request(),{action:'select',avatarId:101,kind:'clone',id:voice.id});
  const query={action:'review-selection',ownerId:'S001',avatarId:101};
  await assert.rejects(service.handle(request('A002','管理端'),query),e=>e.status===403);
  await assert.rejects(service.handle(request('T001','教师端'),query),e=>e.status===403);
  assert.deepEqual(await service.handle(reviewer,query),{available:true,name:'我的声音'});
  assert.equal((await service.handle(reviewer,{...query,avatarId:102})).available,false);
  const result=await service.handle(reviewer,{...query,action:'review-preview',text:'你好',requestId:'00000000-0000-4000-8000-000000000030'});
  assert.equal(result.mime,'audio/wav');assert.equal(values.get('wallet:units:S001'),80000);
  assert.equal(values.has('wallet:units:A001'),false);
  assert.equal(JSON.parse(calls.at(-1).options.body).voiceId,'clone123');
  assert.equal(JSON.parse(values.get('voice:usage')).account,'平台');
 }finally{service.close()}
});
test('voice service fails closed for missing auth, invalid audio and foreign origins',async()=>{
 const {service,values}=setup();
 try{
  await assert.rejects(service.handle({method:'GET',headers:{} }),e=>e.status===401);
  const foreign=request();foreign.headers.origin='https://other.example';
  await assert.rejects(service.handle(foreign,clone),e=>e.status===403);
  await assert.rejects(service.handle(request('A001','管理端'),clone),e=>e.status===403);
  await assert.rejects(service.handle(request(),{...clone,audioBase64:Buffer.from('not audio').toString('base64')}),e=>e.status===400);
  assert.equal(values.get('wallet:units:S001'),100000);
 }finally{service.close()}
});

test('account library creation can be reused without transferring ownership',async()=>{
 const {service,values}=setup();
 try{
  const voice=await service.handle(request('T001','教师端'),{...clone,action:'library-clone'});
  assert.equal(values.get('wallet:units:T001'),80000);
  await service.handle(request('T001','教师端'),{action:'select',avatarId:201,kind:'clone',id:voice.id});
  await service.handle(request('T001','教师端'),{action:'select',avatarId:202,kind:'clone',id:voice.id});
  await service.handle(request('T001','教师端'),{action:'select',avatarId:201,kind:'default'});
  assert.equal((await service.handle(request('T001','教师端'),{action:'library'})).clones.length,1);
  const preview=await service.handle(request('T001','教师端'),{action:'library-preview',id:voice.id,text:'试听',requestId:'00000000-0000-4000-8000-000000000002'});
  assert.equal(preview.mime,'audio/wav');
  await service.handle(request('T001','教师端'),{action:'library-delete',id:voice.id});
  assert.equal((await service.handle(request('T001','教师端'),{action:'list',avatarId:202})).selected,null);
 }finally{service.close()}
});

test('visitors can play only the voice attached to a published service',async()=>{
 const {service,values,calls}=setup();
 const key='platform-services:v1:'+createHash('sha256').update('test').digest('hex');
 values.set(key,JSON.stringify([{id:'service-1',version:'version-1',voicePresetId:'teacher'}]));
 values.set('wallet:units:visitor:V001',100000);
 const req=request('visitor:V001','访客端');
 const body={action:'official-preview',id:'teacher',serviceId:'service-1',serviceVersion:'version-1',
  text:'你好',requestId:'00000000-0000-4000-8000-000000000030'};
 try{
  await assert.rejects(service.handle(req,{...body,id:'other'}),e=>e.status===403);
  await assert.rejects(service.handle(req,{...body,serviceVersion:'old'}),e=>e.status===403);
  await assert.rejects(service.handle(req,{action:'library'}),e=>e.status===401);
  assert.equal(calls.length,0);
  const result=await service.handle(req,body);
  assert.equal(result.mime,'audio/wav');assert.equal(values.get('wallet:units:visitor:V001'),99000);
 }finally{service.close()}
});
