import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {GenericContainer,Wait} from 'testcontainers';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';

export async function teachingTestWallet(t){
 const container=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(()=>container.stop());
 return async function redis(command){
  const {output,exitCode}=await container.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  return JSON.parse(output);
 };
}

// Share the school's test issuer, PostgreSQL and HTTP cookie across the UI
// and real gateway. Only the provider transport is supplied by the caller.
export async function teachingModelFixture(t,{actor,model='fixture',endpoint='http://127.0.0.1:9999/v1',managed=false,fetcher}){
 let server,browser,gateway;
 t.after(async()=>{
  await browser?.close();
  if(server?.listening){server.close();await server.teachingClosed}
  await gateway?.close();
 });
 const service=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 const {env,origin}=service;
 const redis=await teachingTestWallet(t);
 const config={model,revision:1,enabled:true,inputRate:'2',outputRate:'4'};
 if(!managed){
  const managedIssuer=createHash('sha256').update(env.SKILL_SESSION_ISSUER).digest('hex');
  await redis(['SET','platform-models:v1:'+managedIssuer,JSON.stringify({ids:[9]})]);
  await redis(['SET','course-ai:config:9',JSON.stringify({...config,managedIssuer,kind:'local-compatible',endpoint})]);
 }
 await redis(['SET','wallet:units:'+actor,1000000]);
 gateway=createSkillGateway({env:{...env,SKILL_ALLOWED_ORIGIN:origin,SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()},redis,fetcher});
 server=createProductionServer({env,redis,gateway});
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/api/skill-gateway';
 const browserEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  !/(?:API_KEY|REVIEW_OPENAI_ENV)$/i.test(key)));
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL,env:browserEnv});
 return {...service,redis,gateway,browser,url,config};
}
