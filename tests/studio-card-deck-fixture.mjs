import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';
import {zipSync,strToU8} from 'fflate';
import {createProductionServer} from '../server/production.mjs';
import {createSkillGateway,reserveScript} from '../server/skill-gateway.mjs';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {studioPlanInput} from '../shared/studio-batch.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingTestWallet} from './teaching-model-fixture.mjs';

export const hash=value=>createHash('sha256').update(value).digest('hex');
export const material='卡片原件.docx',text='训练误差与验证误差用于模型评估。独立测试集用于最终检验泛化。过拟合需要监控验证误差。准确率是分类评估指标。';
export const kinds=['知识信息图','知识卡片与学习笔记'];
export function fixtureCards(source){
 return {cards:['训练验证','独立检验','过拟合','准确率'].map((heading,i)=>({heading,text:'原件知识点 '+(i+1),source:source.id,evidence:source.text.slice(0,12)}))};
}
export async function cardDeckFixture(t,{origin,produce=input=>fixtureCards(input.sources[0])}={}){
 let app,gateway;
 t.after(async()=>{if(app?.listening){const closed=once(app,'close');app.close();await closed;await app.teachingClosed}await gateway?.close()});
 const teaching=await teachingTestServer(t,{browser:false});
 const {pool,courseId,env,authorization,request}=teaching;
 if(origin)env.PLATFORM_ORIGIN=origin;
 env.STUDIO_BATCH_ENABLED='true';env.SKILL_ALLOWED_ORIGIN=env.PLATFORM_ORIGIN;
 await migrateStudio(pool);
 const realRedis=await teachingTestWallet(t);
 const hooks={afterHold:null,beforeRouteRead:null,infer:null,dropSettlement:false};
 const redis=async command=>{
  if(command[0]==='MGET'&&String(command[2]).startsWith('platform-models:v1:'))await hooks.beforeRouteRead?.();
  const r=await realRedis(command);
  if(command[0]==='EVAL'&&command[1]===reserveScript&&Number(r)===1)await hooks.afterHold?.();
  if(hooks.dropSettlement&&command[0]==='EVAL'&&String(command[1]).includes('-- skill-settle')){
   hooks.dropSettlement=false;throw Error('fixture lost settlement acknowledgement');
  }
  return r;
 };
 const issuer=hash(env.SKILL_SESSION_ISSUER),catalogKey='platform-models:v1:'+issuer,wallet='wallet:units:S001';
 const config={model:'fixture',modelId:9,revision:1,enabled:true,inputRate:'1',outputRate:'2'};
 const connection={kind:'local-compatible',endpoint:'http://127.0.0.1:9999/v1'};
 const catalog={ids:[9],revision:1,configs:[config],
  editor:[{id:9,provider:'学校',name:config.model,enabled:true,connection,pointRates:{inputRate:'1',outputRate:'2'}}],
  routing:{defaultModelId:9,scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false,courseModels:{[courseId]:9}}};
 await redis(['SET',catalogKey,JSON.stringify(catalog)]);
 await redis(['SET','course-ai:config:9',JSON.stringify({...config,...connection,managedIssuer:issuer})]);
 await redis(['SET',wallet,1000000]);
 const teacher={iss:env.SKILL_SESSION_ISSUER,sub:'T001',role:'教师端',courseIds:[courseId]};
 const bytes=Buffer.from(zipSync({'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+text+'</w:t></w:r></w:p></w:body></w:document>')}));
 const {fileId}=await beginResourceFile(pool,teacher,randomUUID(),{name:material,purpose:'knowledge',size:bytes.length,sha256:hash(bytes)});
 await putResourcePart(pool,teacher,fileId,0,hash(bytes),bytes);
 await completeResourceFile(pool,teacher,fileId);
 const edition='teacher-'+randomUUID(),content={kind:'material',name:material,book:'',chapter:'',fileId,text};
 async function revise(expected,remove=false){
  const {data}=await request('T001','/me?workspace=upstream');
  const {rosterVersion,bankVersion}=data.courses.find(c=>c.id===courseId);
  const r=await request('T001','/courses/'+courseId+'/editions',{body:{id:edition,expected,remove,targets:[{courseId,rosterVersion,bankVersion}],content}});
  assert.equal(r.status,200,JSON.stringify(r.data));return r.data;
 }
 await revise(0);
 const calls=[];
 gateway=createSkillGateway({env,redis,teachingPool:async()=>pool,fetcher:async(url,options)=>{
  assert.equal(url,connection.endpoint+'/chat/completions');
  const input=JSON.parse(JSON.parse(options.body).messages.at(-1).content);
  calls.push(input);
  await hooks.infer?.(input);
  return Response.json({choices:[{message:{content:JSON.stringify(produce(input))},finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:50}});
 }});
 app=createProductionServer({env,redis,gateway});
 app.listen(0,'127.0.0.1');await once(app,'listening');
 const base='http://127.0.0.1:'+app.address().port;
 async function send(body,user='S001'){
  const res=await fetch(base+'/api/skill-gateway',{method:'POST',headers:{authorization:authorization(user),'content-type':'application/json'},body:JSON.stringify(body)});
  return {status:res.status,data:await res.json()};
 }
 const make=(kind=kinds[0],overrides={})=>({id:randomUUID(),courseId,modelId:9,revision:1,kind,count:1,goal:'',avoidQuestion:'',
  sources:[{id:'D1',material,section:'片段1',text}],sourceRefs:[{material,edition,revision:1,fileId}],deckMode:'课后复习',...overrides});
 const op=(plan,operation='submit',extra={})=>({action:'course-ai-studio-batch',op:operation,ownerId:'S001',id:plan.id,courseId,
  ...(operation==='restore'?{}:{digest:hash(studioPlanInput(plan))}),...(operation==='submit'?{plan,context:{batchId:plan.id,mode:plan.deckMode,difficulty:'基础'}}:{}),...extra});
 async function wait(plan,state='completed'){
  for(let i=0;i<150;i++){
   const r=await send(op(plan,'read'));
   if(r.status!==200)assert.fail(JSON.stringify(r));
   if(r.data.state===state)return r.data;
   if(r.data.state==='failed')assert.fail(JSON.stringify(r));
   await new Promise(r=>setTimeout(r,150));
  }assert.fail('batch did not reach '+state);
 }
 return {...teaching,env,redis,base,wallet,catalog,catalogKey,make,op,wait,send,revise,hooks,calls,edition,fileId,config};
}
