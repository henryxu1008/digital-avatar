import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {GenericContainer,Wait} from 'testcontainers';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {studioPlanInput} from '../shared/studio-batch.mjs';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {studioReport,studioCalls} from '../server/teaching/studio-report.ts';

// Each run has an empty, throwaway database, queue, wallet and history.
// There is deliberately no default fetch or ambient model credential.
export async function reviewFixture(t,{fetcher,credential,course,sources,documentSchema=false}){
 assert.equal(typeof fetcher,'function');
 assert.ok(credential&&course&&sources.length);
 const servers=[];
 let cache,loseReply=false;
 async function stopServers(){
  for(const server of servers)if(server.listening){
   const closed=once(server,'close');server.close();server.closeAllConnections();
   await closed;await server.teachingClosed;
  }
 }
 // Node runs these hooks in registration order. Drain workers before
 // the database fixture tears down its container.
 t.after(async()=>{
  try{await stopServers()}finally{await cache?.stop()}
 });
 const {env,pool,courseId,authorization,request:teachingRequest}=await teachingTestServer(t,{browser:false});
 const roster=teachingSnapshot(2),target=roster.courses[0];
 Object.assign(target,{name:course,materials:sources.map(s=>s.material),questions:[],faqs:[],
  resources:sources.map((s,i)=>({id:'s'+i,version:1,enabled:true,title:s.material,content:s.text}))});
 await replaceRoster(pool,roster);
 await migrateStudio(pool);
 cache=await new GenericContainer('redis:7-alpine')
  .withWaitStrategy(Wait.forLogMessage('Ready to accept connections')).start();
 async function redis(command){
  const {output,exitCode}=await cache.exec(['redis-cli','--json',...command.map(String)]);
  assert.equal(exitCode,0);
  const parsed=JSON.parse(output);
  if(loseReply&&command[0]==='EVAL'&&command[1].includes('-- skill-settle')){
   loseReply=false;throw Error('Lost settlement acknowledgment');
  }
  return parsed;
 }
 Object.assign(env,{STUDIO_BATCH_ENABLED:'true',STUDIO_BATCH_SCHEMA_MODEL_IDS:'9',
  ...(documentSchema?{STUDIO_DOCUMENT_SCHEMA_MODEL_IDS:'9'}:{}),
  STUDIO_BATCH_REVIEW_MODEL_IDS:'9',SKILL_CONFIG_ENCRYPTION_KEY:randomUUID()});
 const gateway=createSkillGateway({env,redis,fetcher});
 const config={kind:'cloud-compatible',model:'gpt-5.4-mini-2026-03-17',endpoint:'https://api.openai.com/v1',
  inputRate:'0.1',outputRate:'0.2'};
 const configured=await gateway({method:'POST',headers:{authorization:authorization('A001',{role:'管理端',permissions:['models:manage']})},
  body:{action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:credential}});
 assert.equal(configured.status,200,'Could not prepare test model');
 for(const user of ['S001','S002'])await redis(['SET','wallet:units:'+user,1000000]);
 // A peer uses the same databases but its own worker and event listener.
 async function start(handle){
  const server=createProductionServer({env,gateway:handle,redis});
  servers.push(server);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  return (task,{op='read',user='S001',attempt,headers,fields,signal}={})=>{
   // A fresh device starts with only its authenticated account and course.
   const identity=op==='list'||op==='previous'?{}:op==='restore'?{id:task.id}:
    {id:task.id,digest:createHash('sha256').update(studioPlanInput(task)).digest('hex')};
   return fetch(origin+'/api/skill-gateway',{method:'POST',signal,
    headers:{authorization:authorization(user),'Content-Type':'application/json',...headers},
    body:JSON.stringify({action:'course-ai-studio-batch',ownerId:user,courseId,
     op,attempt,...identity,...(op==='submit'?{plan:task}:{}),...fields})});
  };
 }
 const post=await start(gateway);
 const peer=()=>start(createSkillGateway({env,redis,fetcher}));
 const plan=(overrides={})=>({id:randomUUID(),modelId:9,revision:1,courseId,kind:'自测题',count:1,
  goal:'',avoidQuestion:'',sources,...overrides});
 async function request(task,op='read',user='S001',attempt){
  const res=await post(task,{op,user,attempt});
  const value=await res.json();
  assert.equal(res.status,200,'Studio gateway returned '+res.status);
  return value;
 }
 async function run(task,user='S001',attempt){
  let view=await request(task,attempt?'resume':'submit',user,attempt);
  const timeout=Date.now()+240000;
  while(view.state!=='failed'&&view.state!=='completed'){
   if(Date.now()>timeout)throw Error('Queued item timed out');
   await delay(180);view=await request(task,'read',user);
  }
  return view;
 }
 const issuer=env.SKILL_SESSION_ISSUER;
 return {plan,run,request,post,peer,stopServers,redis,pool,courseId,issuer,teachingRequest,drop:()=>{loseReply=true},
  report:async(byBatch=false)=>(await studioReport(pool,issuer,{byBatch})).rows,
  details:async key=>(await studioCalls(pool,issuer,key)).rows};
}
