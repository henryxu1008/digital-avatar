import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import http from 'node:http';
import {existsSync} from 'node:fs';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {GenericContainer,Wait} from 'testcontainers';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {createAvatarVoiceService} from '../server/avatar-voice.mjs';
import {initializePilotDatabase,verifyPilotDatabase} from '../server/pilot-isolation.mjs';
import {teachingHttp} from '../server/teaching/http.ts';
import {schoolActor} from '../server/school-request.mjs';
import {schoolLogin} from '../server/school-login.mjs';
import {createVoiceConfigStore} from '../server/voice-config.mjs';
import {voicePostgres} from '../server/voice-postgres.mjs';
import {closeShared} from '../server/shared-state.mjs';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {web} from './deployment-fixture.mjs';
import {pilotRuntime} from './pilot-runtime.mjs';

// Original upstream routes, real school sessions, PostgreSQL, Redis and local
// HTTP audio provider. No microphone, enrolled human voice, external model or
// external authentication service is contacted.
test('campus owner can recover and download a private clip after a lost response without another dispatch',{timeout:180000},async t=>{
 const {pool,connectionString}=await teachingDatabase(t);await migrate(pool);
 const roster=teachingSnapshot(),iss=roster.iss;
 for(const a of roster.accounts)if(['S001','S002'].includes(a.id)){a.oidcSubject=a.id;a.oidcPermissions=['memory:use']}
 const container=await new GenericContainer('redis:7-alpine').withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 t.after(async()=>{await container.stop().catch(()=>{})});
 const redis=async arr=>{const {exitCode,output}=await container.exec(['redis-cli','--json',...arr.map(String)]);assert.equal(exitCode,0);return JSON.parse(output)};
 const wav=Buffer.alloc(44+3200);
 wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(3200,40);
 let calls=0;
 const provider=http.createServer(async(req,res)=>{if(req.method==='DELETE'){res.writeHead(204);return res.end()}assert.equal(req.url,'/speech');
  let raw='';for await(const part of req)raw+=part;assert.equal(JSON.parse(raw).voiceId,'isolated-voice');
  calls++;res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({mime:'audio/wav',audioBase64:wav.toString('base64')}))});
 const bind=async server=>{server.listen(0,'127.0.0.1');await once(server,'listening');return 'http://127.0.0.1:'+server.address().port};
 const providerUrl=await bind(provider);t.after(()=>provider.listening?new Promise(r=>provider.close(r)):undefined);
 const env={...web,TEACHING_DATABASE_URL:connectionString,PLATFORM_SHARED_STATE:'postgres',SKILL_SESSION_ISSUER:iss,
  PILOT_ISOLATION:'true',PILOT_SCHOOL_ID:'test-school',PILOT_BINDING_KEY:randomUUID(),
  SCHOOL_OIDC_ISSUER:'https://issuer.invalid/realm',SCHOOL_OIDC_CLIENT_ID:'fixture-school',SCHOOL_OIDC_CLIENT_SECRET:randomUUID(),
  TEACHING_CONVERSATION_DISPATCH:'false',STUDIO_BATCH_ENABLED:'false',SKILL_EXECUTION_URL:undefined};
 await initializePilotDatabase(env,pool);
 await replaceRoster(pool,roster);
 const cookies={};
 for(const sub of ['S001','S002'])cookies[sub]='__Host-school-session='+(await createSchoolSession(pool,iss,sub,600)).sessionId;
 env.TEACHING_DATABASE_URL=await pilotRuntime(pool,connectionString);
 const configs=createVoiceConfigStore(env);t.after(()=>closeShared(env));
 const administrator={sub:'test-administrator',iss,permissions:['voice:manage']};
 const policy={provider:'gateway',endpoint:providerUrl,cloneEnabled:true,enabled:true,clonePoints:'0',previewPoints:'0.1',presets:[]};
 await configs.save(administrator,{revision:0,config:policy,key:'local-fixture-only'});
 await voicePostgres(env).add(1,'my-test-voice','S001',0,'isolated-voice','测试专属音色',new Date().toISOString());await redis(['SET','wallet:units:S001','100000']);
 const teaching=teachingHttp(env.TEACHING_DATABASE_URL,env.PLATFORM_ORIGIN,()=>schoolActor(env),undefined,undefined,c=>verifyPilotDatabase(env,c));
 const runtime=async()=>teaching.accountingPool();
 const svc=createAvatarVoiceService({env,redis,teachingPool:runtime,configStore:configs}),login=schoolLogin(env,redis,runtime);
 const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body))};
 const server=http.createServer(async(req,res)=>{
  try{
   const u=new URL(req.url,env.PLATFORM_ORIGIN);
   await login.handle(req,res,u,json,async()=>{
    if(u.pathname.startsWith('/api/teaching/'))return teaching.handle(req,res);
    if(u.pathname==='/api/avatar-voice'){let body='';for await(const chunk of req)body+=chunk;
     return json(res,200,await svc.handle(req,body?JSON.parse(body):undefined))}
    return json(res,404,{error:'No such fixture route'});
   });
  }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.message});else res.destroy()}
 }),api=await bind(server);t.after(async()=>{if(server.listening)await new Promise(r=>server.close(r));await login.close();await svc.close();await teaching.close()});
 const site=await createServer({cacheDir:'node_modules/.vite-school-private-voice',logLevel:'error',server:{host:'127.0.0.1',port:0,hmr:false}});
 await site.listen();t.after(()=>site.close());const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const b=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const requests=[],pages=[];let dropped=false;
 async function open(sub,width){
  const page=await b.newPage({viewport:{width,height:844},serviceWorkers:'block'});pages.push(page);page.setDefaultTimeout(22000);
  await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
   if(req.isNavigationRequest()){const reply=await route.fetch(),html=await reply.text();return route.fulfill({response:reply,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')})}
   const path=u.pathname;if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(!['/api/school/session','/api/avatar-voice'].includes(path)&&!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{error:'Isolated test'}});
   const headers=req.headers(),body=req.postDataBuffer()??undefined;
   const r=await fetch(api+path+u.search,{method:req.method(),body,headers:{origin:env.PLATFORM_ORIGIN,cookie:cookies[sub],
    ...Object.fromEntries(Object.entries(headers).filter(([k])=>['x-school-session','x-teaching-actor','x-teaching-format','content-type','idempotency-key'].includes(k)))}}).catch(()=>null);
   if(!r)return route.abort();
   const bytes=Buffer.from(await r.arrayBuffer());
   if(path==='/api/avatar-voice'){
    const op=body&&JSON.parse(body);
    requests.push([sub,op?.action||'catalog',r.status,op?.requestId]);
    if(op?.action==='library-preview'&&r.ok&&!dropped){dropped=true;return route.abort()}
   }
   return route.fulfill({status:r.status,body:bytes,contentType:r.headers.get('content-type')||'application/json'});
  });
  await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('我的声音库'),{waitUntil:'domcontentloaded'});return page;
 }
 const btn=(p,name)=>p.getByRole('button',{name,exact:true});
 try{
  const pc=await open('S001',1280);await btn(pc,'试听').click();
  await pc.getByRole('checkbox',{name:/将本次试听仅为本人保留/}).check();
  const generate=pc.getByRole('button',{name:/生成试听/});await generate.click();
  await pc.getByRole('alert').filter({hasText:'无法连接声音服务'}).waitFor();await generate.click();
  await pc.locator('audio').waitFor();
  const paid=requests.filter(x=>x[1]==='library-preview');assert.equal(paid.length,2);assert.equal(paid[0][3],paid[1][3]);
  assert.equal(calls,1);
  const mobile=await open('S001',390);await btn(mobile,'试听').click();await btn(mobile,'取回上次保存的试听').click();
  await mobile.getByText('已取回上次保存的试听，未重新生成或扣费。').waitFor();
  const audio=mobile.locator('audio');
  assert.equal(await audio.evaluate(async el=>{const r=await fetch(el.src);return (await r.arrayBuffer()).byteLength}),wav.length);
  const download=mobile.waitForEvent('download');await mobile.getByRole('link',{name:'下载本次试听'}).click();assert.equal((await download).suggestedFilename(),'private-preview.wav');
  const peer=await open('S002',390);await peer.getByText('还没有私人音色',{exact:true}).waitFor();
  assert.equal(await redis(['GET','wallet:units:S001']),'99000');assert.equal(calls,1);
  await btn(pc,'关闭').last().click();
  pc.once('dialog',d=>d.accept());await btn(pc,'删除').click();await pc.getByText('还没有私人音色',{exact:true}).waitFor();
  await btn(mobile,'取回上次保存的试听').click();await mobile.getByRole('alert').filter({hasText:'无权查看'}).waitFor();
  assert.equal(calls,1);
  // Simulated browser engines never start a real microphone. Admission only
  // allows the local recognizer and may insert text, never auto-send it.
  await pc.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习驾驶仓'));
  const mic=btn(pc,'语音输入').first();await mic.waitFor();
  await pc.evaluate(()=>{window.SpeechRecognition=class{start(){throw Error('remote recognizer invoked')}}});
  await mic.click();await pc.getByText(/此浏览器没有可用的设备端语音识别/).waitFor();
  await pc.evaluate(()=>{window.SpeechRecognition=class{processLocally=false;start(){if(!this.processLocally)throw Error('cloud');queueMicrotask(()=>{this.onresult({results:[[{transcript:'设备端草稿'}]]});this.onend()})}}});
  pc.once('dialog',d=>d.accept());await mic.click();
  await pc.getByText('已转为文字，请检查后发送。',{exact:true}).waitFor();assert.equal(await pc.getByLabel('会话消息').inputValue(),'设备端草稿');
 }catch(e){t.diagnostic(JSON.stringify({requests,calls,last:await Promise.all(pages.map(async p=>(await p.locator('body').innerText()).slice(-700)))}));throw e}
 finally{await Promise.all(pages.map(p=>p.unrouteAll({behavior:'wait'})));await b.close();await site.close();await new Promise(r=>server.close(r));
  configs.close();await closeShared(env);await new Promise(r=>provider.close(r))}
});
