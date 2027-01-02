import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {randomUUID,createHash} from 'node:crypto';
import {GenericContainer,Wait} from 'testcontainers';
import {setTimeout as delay} from 'node:timers/promises';
import {web} from './deployment-fixture.mjs';
import {env as fixtureEnv,request as modelRequest} from './managed-skill-fixture.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {pilotRuntime} from './pilot-runtime.mjs';
import {initializePilotDatabase,verifyPilotDatabase} from '../server/pilot-isolation.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {teachingHttp} from '../server/teaching/http.ts';
import {schoolLogin} from '../server/school-login.mjs';
import {schoolActor} from '../server/school-request.mjs';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {beginResourceFile,completeResourceFile,putResourcePart} from '../server/teaching/resource-uploads.ts';
import {executeResource} from '../server/teaching/resource-write.ts';

import {png} from './vision-images-fixture.mjs';
export {png};
export const answer='已收到本轮原始图片。';
const modelName='gpt-5.4-mini-2026-03-17';
export async function schoolVisionFixture(t,{allProviders=false,imageGeneration}={}){
 const {pool,connectionString}=await teachingDatabase(t);await migrate(pool);
 const roster={...teachingSnapshot(),iss:fixtureEnv.SKILL_SESSION_ISSUER},iss=roster.iss;
 const env={...web,...fixtureEnv,TEACHING_DATABASE_URL:connectionString,PILOT_ISOLATION:'true',
  PILOT_SCHOOL_ID:'vision-test',PILOT_BINDING_KEY:randomUUID(),SCHOOL_OIDC_ISSUER:'https://id.invalid/realm',
  SCHOOL_OIDC_CLIENT_ID:'test-school',SCHOOL_OIDC_CLIENT_SECRET:randomUUID()};
 if(imageGeneration)env.SKILL_ALLOWED_ORIGIN=env.PLATFORM_ORIGIN;
 await initializePilotDatabase(env,pool);
 for(const account of roster.accounts)if(['S001','S002','T001'].includes(account.id)){
  account.oidcSubject=account.id;account.oidcPermissions=['memory:use'];
 }
 if(imageGeneration)roster.accounts.push({id:'A001',name:'目录测试管理员',role:'管理端',enabled:true,oidcSubject:'A001',oidcPermissions:['models:manage']});
 await replaceRoster(pool,roster);
 const redisHost=await new GenericContainer('redis:7-alpine').withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 async function rawRedis(cmd){const result=await redisHost.exec(['redis-cli','--json',...cmd.map(String)]);
  assert.equal(result.exitCode,0);return JSON.parse(result.output);}
 let runtime,teaching,server,login;
 const state={calls:0,payloads:[],enabled:true,during:undefined,drop:false,expected:png,expectedMime:'image/png',beforeSettle:undefined};
 async function redis(cmd){
  if(imageGeneration&&cmd[0]==='GET'&&cmd[1].startsWith('platform-models:v1:')&&state.beforeImageCatalogRead){
   const check=state.beforeImageCatalogRead;delete state.beforeImageCatalogRead;await check();
  }
  if(cmd[0]==='EVAL'&&(cmd.includes('vision-route-v1')||cmd.includes('school-image-route-v1'))&&state.beforeSettle){
   const mutate=state.beforeSettle;state.beforeSettle=undefined;await mutate(rawRedis);
  }
  return rawRedis(cmd);
 }
 // Deliberately no live provider: HTTP adapters still must send the exact registered
 // protocol with the original PNG bytes, provider credential, and measured usage.
 const provider=async (url,opts)=>{
  if(imageGeneration)return imageGeneration.provide(url,opts,state);
  const endpoint=String(url),headers=new Headers(opts.headers),payload=JSON.parse(opts.body);
  const text=JSON.stringify({answer,insufficient:false,basis:'general',citations:[]});
  const localData=state.expected.toString('base64');
  if(endpoint==='https://api.anthropic.com/v1/messages'){
   assert.equal(headers.get('x-api-key'),'local-anthropic');assert.equal(headers.get('anthropic-version'),'2023-06-01');
   const last=payload.messages.at(-1);assert.equal(last.role,'user');
   assert.deepEqual(last.content[1],{type:'image',source:{type:'base64',media_type:state.expectedMime,data:localData}});
   const data=JSON.parse(last.content[0].text);assert.ok(!('visionInput' in data));assert.deepEqual(data.sources,[]);
   state.payloads.push(data);state.calls++;
   return Response.json({model:payload.model,content:[{type:'text',text}],stop_reason:'end_turn',usage:{input_tokens:1000,output_tokens:500}});
  }
  if(endpoint==='https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'){
   assert.equal(headers.get('x-goog-api-key'),'local-gemini');const last=payload.contents.at(-1);assert.equal(last.role,'user');
   assert.deepEqual(last.parts[1],{inlineData:{mimeType:state.expectedMime,data:localData}});
   const data=JSON.parse(last.parts[0].text);assert.ok(!('visionInput' in data));assert.deepEqual(data.sources,[]);
   state.payloads.push(data);state.calls++;
   return Response.json({candidates:[{content:{parts:[{text}]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:1000,candidatesTokenCount:500}});
  }
  assert.equal(endpoint,'https://api.openai.com/v1/chat/completions');
  assert.equal(headers.get('authorization'),'Bearer local-fixture');
  const last=payload.messages.at(-1);
  if(Array.isArray(last.content)){
   assert.equal(last.role,'user');assert.equal(last.content.length,2);
   assert.deepEqual(last.content[1],{type:'image_url',image_url:{url:'data:'+state.expectedMime+';base64,'+state.expected.toString('base64')}});
   const data=JSON.parse(last.content[0].text);
   assert.ok(!('visionInput' in data));assert.deepEqual(data.sources,[]);
   state.payloads.push(data);
  }else state.payloads.push(JSON.parse(last.content));
  state.calls++;
  await state.during?.();
  const frame=data=>'data: '+JSON.stringify({id:'chatcmpl-vision-fixture',model:modelName,...data})+'\n\n';
  return new Response([frame({choices:[{index:0,delta:{content:text},finish_reason:null}]}),
   frame({choices:[{index:0,delta:{},finish_reason:'stop'}]}),frame({choices:[],usage:{prompt_tokens:1000,completion_tokens:500,total_tokens:1500}}),
   'data: [DONE]\n\n'].join(''),{headers:{'Content-Type':'text/event-stream'}});
 };
 const gateway=createSkillGateway({env:imageGeneration?env:{...fixtureEnv,TEACHING_DATABASE_URL:connectionString},teachingPool:()=>runtime,redis,fetcher:provider});
 const close=async()=>{if(server)await new Promise(resolve=>server.close(resolve));if(login)await login.close();
  if(teaching)await teaching.close();await gateway.close();await redisHost.stop()};
 try{
  if(!imageGeneration){
  const admin=body=>gateway(modelRequest('管理端','A001',body,['models:manage']));
  assert.equal((await admin({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'local-fixture'})).status,200);
  const models=[{id:17,provider:'OpenAI',name:modelName,inputRate:'2',outputRate:'4'},{id:18,provider:'OpenAI',name:modelName,inputRate:'2',outputRate:'4'}];
  if(allProviders){
   assert.equal((await admin({action:'provider-save',owner:'A001',provider:'Anthropic',apiKey:'local-anthropic'})).status,200);
   assert.equal((await admin({action:'provider-save',owner:'A001',provider:'Google Gemini',apiKey:'local-gemini'})).status,200);
   models.push({id:19,provider:'Anthropic',name:'claude-sonnet-4-6',inputRate:'2',outputRate:'4'},
    {id:20,provider:'Google Gemini',name:'gemini-2.5-flash',inputRate:'2',outputRate:'4'});
  }
  const editor=models.map(m=>({id:m.id,provider:m.provider,name:m.name,enabled:true,inputs:m.id!==18?['text','image']:['text'],
   outputs:['text'],tasks:['chat'],pointRates:{inputRate:m.inputRate,outputRate:m.outputRate}}));
  assert.equal((await admin({action:'platform-model-sync',models,editor})).status,200);
  }
  for(const id of ['S001','S002','T001'])await redis(['SET','wallet:units:'+id,500000]);
  const cfg={issuer:iss,interactionRealm:JSON.stringify([iss,env.SKILL_SESSION_AUDIENCE]),enabled:true,
   allowed:async()=>state.enabled,gateway:{...gateway.conversation,async invoke(...args){
    const result=await gateway.conversation.invoke(...args);
    if(state.drop){state.drop=false;throw Error('lost delivery after original settlement')}
    return result;
   }}};
  teaching=teachingHttp(await pilotRuntime(pool,connectionString),env.PLATFORM_ORIGIN,()=>schoolActor(env),
   undefined,undefined,c=>verifyPilotDatabase(env,c),cfg);
  runtime=teaching.accountingPool();
  const sessions=Object.fromEntries(await Promise.all(['S001','S002','T001','S001b',...(imageGeneration?['A001']:[])].map(async id=>[id,
   await createSchoolSession(runtime,iss,id==='S001b'?'S001':id,600)])));
  login=schoolLogin(env,()=>assert.fail('Unexpected external OIDC'),async()=>runtime);
  const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))};
  server=http.createServer(async(req,res)=>{
   try{const url=new URL(req.url,env.PLATFORM_ORIGIN);await login.handle(req,res,url,json,async()=>{
    if(imageGeneration&&url.pathname==='/api/skill-gateway'){
     const chunks=[];for await(const c of req)chunks.push(c);
     const result=await gateway({method:req.method,headers:req.headers,body:JSON.parse(Buffer.concat(chunks))});
     return json(res,result.status,result.body);
    }
    if(url.pathname.startsWith('/api/teaching/'))return teaching.handle(req,res);
    return json(res,503,{error:'No external fixture API'});
   })}catch(e){if(!res.headersSent)json(res,e.status??500,{error:e.message});else res.destroy()}
  }).listen(0,'127.0.0.1');
  await once(server,'listening');const origin='http://127.0.0.1:'+server.address().port;
  const credentials=id=>({cookie:'__Host-school-session='+sessions[id].sessionId});
  const headers=id=>({...credentials(id),'x-school-session':createHash('sha256').update('school-page:'+sessions[id].sessionId).digest('base64url'),
   'x-teaching-actor':encodeURIComponent(JSON.stringify([iss,sessions[id].actor.sub,sessions[id].actor.role])),'x-teaching-format':'2',origin:env.PLATFORM_ORIGIN});
  async function call(id,path,expected=200,body,key=randomUUID()){
   const response=await fetch(origin+'/api/teaching/v1'+path,{method:body===undefined?'GET':'POST',headers:{...headers(id),
    ...(body===undefined?{}:{'content-type':'application/json','idempotency-key':key})},body:body===undefined?undefined:JSON.stringify(body)});
   const bytes=Buffer.from(await response.arrayBuffer());
   assert.equal(response.status,expected,path+' '+bytes.toString().slice(0,450));
   return response.headers.get('content-type')?.includes('application/json')?JSON.parse(bytes):bytes;
  }
  async function asset(id,name='observation.png',bytes=png){
   const a=sessions[id].actor,sha256=createHash('sha256').update(bytes).digest('hex');
   const {fileId}=await beginResourceFile(runtime,a,randomUUID(),{name,purpose:'workspace',sha256,size:bytes.length});
   await putResourcePart(runtime,a,fileId,0,sha256,bytes);await completeResourceFile(runtime,a,fileId);
   const {resourceId,revision}=await executeResource(runtime,a,randomUUID(),{kind:'resource',body:{
    kind:'workspace',title:name,text:'',fileId,indexed:false,published:false,links:[],expectedRevision:0}});
   return {resourceId,revision};
  }
  const awaitStatus=async(id,taskId,wanted=['completed','failed','revoked'])=>{
   for(let i=0;i<160;i++){const info=await call(id,'/conversation-tasks/'+taskId);
    if(wanted.includes(info.status))return info;await delay(150)}
   assert.fail('Timed out waiting on task '+taskId);
  };
  async function gatewayCall(id,body,status=200){
   const r=await fetch(origin+'/api/skill-gateway',{method:'POST',headers:{...headers(id),'content-type':'application/json'},body:JSON.stringify(body)});
   const value=await r.json();assert.equal(r.status,status,JSON.stringify(value));return value;
  }
  if(imageGeneration)await imageGeneration.publish(gatewayCall);
  return {api:{pool,env},gatewayCall,sub:'S001',origin,credentials,call,asset,awaitStatus,state,redis,teaching,runtime,close,
   async funds(id){return Number(await redis(['GET','wallet:units:'+id]))}};
 }catch(e){await close();throw e}
}
