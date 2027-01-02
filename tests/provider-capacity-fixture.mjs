import http from 'node:http';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createSkillGateway,parseSkillGatewayBody} from '../server/skill-gateway.mjs';
import {serveSkillGateway} from '../server/chat-stream.mjs';
import {acquireCapacityScript} from '../server/provider-capacity.mjs';
import {env,token} from './managed-skill-fixture.mjs';

// Two independent HTTP gateways; only the synthetic provider is substituted.
// The Redis variant uses the same unmodified commands as production.
export async function checkProviderCapacity(t,db){
 const started=Promise.withResolvers(),finish=Promise.withResolvers(),queue=Promise.withResolvers();
 const calls=[],requestDb=async cmd=>{
  const r=await db(cmd);if(cmd[1]===acquireCapacityScript&&r[0]===0)queue.resolve();return r;
 };
 const make=()=>createSkillGateway({env,redis:requestDb,fetcher:async(url,options)=>{
  if(!String(url).includes('openai.com'))throw Error('unexpected test transport');
  calls.push(url);if(calls.length===1){started.resolve();await finish.promise}
  options.signal.throwIfAborted();
  return Response.json({choices:[{message:{content:'本地夹具回答'}}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}});
 }});
 const a=make(),b=make(),server=http.createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  await serveSkillGateway(req.url==='/peer'?b:a,{method:req.method,headers:req.headers,body:parseSkillGatewayBody(Buffer.concat(chunks))},res);
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{finish.resolve();server.closeAllConnections();await new Promise(r=>server.close(r));await a.close();await b.close()});
 const post=async(path,role,sub,permissions,body,stream=false)=>{
  const r=await fetch('http://127.0.0.1:'+server.address().port+path,{method:'POST',headers:{accept:stream?'text/event-stream':'application/json','content-type':'application/json',origin:env.SKILL_ALLOWED_ORIGIN,authorization:'Bearer '+token(role,sub,permissions)},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  return [r.status,await r.json()];
 };
 const admin=(body,path='/')=>post(path,'管理端','A001',['models:manage'],body);
 const settings=(operation='read',revision=0)=>({action:'provider-concurrency-config',operation,revision,maxConcurrency:1,queueTimeoutMs:1000});
 assert.equal((await post('/','学生端','S1',[],settings()))[0],403);
 assert.equal((await post('/','管理端','A1',['ops:read'],settings('save')))[0],403);
 assert.equal((await admin(settings('save')))[0],200);
 assert.equal((await admin(settings('save'),'/peer'))[0],409);
 assert.equal((await admin(settings(),'/peer'))[1].settings.maxConcurrency,1);
 const models=[{id:17,provider:'OpenAI',name:'fake-example',inputRate:'2',outputRate:'4'}];
 assert.equal((await admin({action:'provider-save',provider:'OpenAI',owner:'A001',apiKey:'test-fixture'}))[0],200);
 assert.equal((await admin({action:'platform-model-sync',models}))[0],200);
 const chat=id=>({action:'general-ai-chat',modelId:17,revision:1,id,messages:[{role:'user',content:'test'}]});
 const send=(sub,body,path='/')=>post(path,'学生端',sub,[],body);
 for(const id of ['S1','S2','S3'])await db(['SET','wallet:units:'+id,'1000000']);
 const firstBody=chat(randomUUID()),first=send('S1',firstBody);
 await started.promise;
 const second=send('S2',chat(randomUUID()),'/peer');
 await queue.promise;
 assert.equal((await second)[0],429);
 assert.equal(calls.length,1);assert.equal(await db(['GET','wallet:units:S2']),'1000000');
 // S1 is still using the only slot. Stop S4 through the other HTTP node:
 // Redis, not the waiting node's local AbortController, owns this cancellation.
 await db(['SET','wallet:units:S4','1000000']);
 const fourthBody=chat(randomUUID()),waiting=post('/peer','学生端','S4',[],fourthBody,true);
 for(let i=0;i<150&&!await db(['GET','skill:hold:S4']);i++)await new Promise(r=>setTimeout(r,10));
 assert.ok(await db(['GET','skill:hold:S4']));
 assert.equal((await send('S4',{...fourthBody,action:'chat-stream-control',chatAction:fourthBody.action,streamControl:'cancel'}))[0],200);
 const [cancelStatus,cancelError]=await waiting;
 assert.equal(cancelStatus,409);assert.match(JSON.stringify(cancelError),/已停止/);
 assert.equal(await db(['GET','wallet:units:S4']),'1000000');assert.equal(await db(['GET','skill:hold:S4']),null);
 assert.equal(calls.length,1);
 const third=send('S3',chat(randomUUID()),'/peer');
 // Wait for the second gateway's wallet reservation, not a blind sleep.
 for(let i=0;i<150&&!await db(['GET','skill:hold:S3']);i++)await new Promise(r=>setTimeout(r,20));
 assert.ok(await db(['GET','skill:hold:S3']));
 assert.equal((await admin({action:'platform-model-sync',models:[]}))[0],200);
 finish.resolve();
 assert.equal((await first)[0],409);assert.equal((await third)[0],409);
 assert.equal(calls.length,1);
 for(const id of ['S1','S2','S3']){
  assert.equal(await db(['GET','wallet:units:'+id]),'1000000');assert.equal(await db(['GET','skill:hold:'+id]),null);
 }
 assert.equal((await admin({action:'platform-model-sync',models}))[0],200);
 const v=(await admin({action:'platform-model-catalog'}))[1].models[0];
 const published=await admin({action:'course-ai-status',modelId:17});
 const restored={...chat(randomUUID()),revision:published[1].config.revision};
 assert.ok(v);assert.equal((await send('S1',restored))[0],200);
 assert.equal((await send('S1',restored,'/peer'))[0],200);
 assert.equal(calls.length,2);
 assert.equal(await db(['GET','wallet:units:S1']),'999600');
}
