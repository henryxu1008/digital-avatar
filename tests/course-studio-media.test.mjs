import test from 'node:test';
import {courseLease} from './course-lease-fixture.mjs';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createSkillGateway} from '../server/skill-gateway.mjs';
import {parseStudioCards,studioSystem} from '../shared/studio-format.mjs';
import {startBailianMedia,pollBailianMedia} from '../server/bailian-media.mjs';
import {validTeachingOutput} from '../shared/teaching-format.mjs';

test('teaching output rejects invalid citations and quiz answers',()=>{
 const answer={answer:'公共产品具有非排他性。',sources:[1]};
 assert.equal(validTeachingOutput(JSON.stringify(answer),1),true);
 assert.equal(validTeachingOutput(JSON.stringify({...answer,sources:[2]}),1),false);
 assert.equal(validTeachingOutput(JSON.stringify({...answer,quizzes:[{point:'概念',question:'特点？',options:['甲','乙'],correct:3,explanation:'解析',source:1}]}),1),false);
});

const sources=[{id:'D1',material:'教材',section:'第一章',text:'公共产品具有非排他性和非竞争性。'}];
const cards=Array.from({length:4},(_,i)=>({heading:'知识点'+i,text:'解释'+i,source:'D1',evidence:sources[0].text}));
test('learning cards require unique headings and verbatim source evidence',()=>{
 assert.equal(parseStudioCards(JSON.stringify({cards}),sources).length,4);
 assert.equal(parseStudioCards(JSON.stringify({cards:cards.map(c=>({...c,evidence:'编造的内容'}))}),sources),undefined);
 assert.equal(parseStudioCards(JSON.stringify({cards:cards.map(c=>({...c,heading:'重复'}))}),sources),undefined);
 assert.match(studioSystem('课件PPT'),/课件/);
});
test('Bailian video creates an asynchronous task and validates the result download',async()=>{
 const calls=[],mp4=Buffer.from([0,0,0,20,102,116,121,112,109,112,52,50]);
 const fetcher=async(url,opts)=>{
  calls.push([url,opts]);
  if(url.endsWith('/video-synthesis'))return Response.json({output:{task_id:'task-123'}});
  if(url.endsWith('/tasks/task-123'))return Response.json({output:{task_status:'SUCCEEDED',video_url:'https://result.oss-cn-beijing.aliyuncs.com/a.mp4'},usage:{output_video_duration:5}});
  return new Response(mp4);
 };
 const common={workspace:'workspace123',region:'cn-beijing',credential:'secret',fetcher};
 const started=await startBailianMedia({...common,model:'wan2.7-t2v',task:'video-generation',prompt:'课堂示意动画',units:5});
 assert.equal(started.taskId,'task-123');assert.equal(calls[0][1].headers['X-DashScope-Async'],'enable');
 assert.equal(JSON.parse(calls[0][1].body).parameters.duration,5);
 const result=await pollBailianMedia({...common,taskId:started.taskId,units:5});
 assert.equal(result.units,5);assert.equal(result.media.mime,'video/mp4');assert.equal(calls[2][1].headers,undefined);
 await assert.rejects(pollBailianMedia({...common,taskId:'task-123',units:5,fetcher:async()=>Response.json({output:{task_status:'SUCCEEDED',video_url:'https://evil.example/a.mp4'},usage:{duration:5}})}));
});
async function studioGateway(){
 const env={PLATFORM_ORIGIN:'https://school.example',SKILL_ALLOWED_ORIGIN:'https://school.example',SKILL_SESSION_SECRET:'session',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud',SKILL_CONFIG_ENCRYPTION_KEY:'encryption'};
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const req=(sub,role,body,permissions=[])=>{const h=enc({alg:'HS256'}),p=enc({iss:'issuer',aud:'aud',sub,role,permissions,courseIds:[1],exp:Math.floor(Date.now()/1000)+300});
  return {method:'POST',headers:{origin:env.PLATFORM_ORIGIN,authorization:'Bearer '+h+'.'+p+'.'+createHmac('sha256','session').update(h+'.'+p).digest('base64url')},body}};
 const db=new Map([['wallet:units:S001',1000000]]);
 const redis=async cmd=>{
  const [op,k,v]=cmd;if(op==='GET')return db.get(k)??null;
  if(op==='MGET')return cmd.slice(1).map(key=>db.get(key)??null);
  if(op==='SET'){if(cmd.includes('NX')&&db.has(k))return null;db.set(k,v);return 'OK'}
  if(op==='DEL'){db.delete(k);return 1}
  if(op==='INCR'){const n=Number(db.get(k)||0)+1;db.set(k,n);return n}
  if(op==='EXPIRE')return 1;
  if(op==='EVAL'){
   const keys=cmd.slice(3,3+Number(v)),args=cmd.slice(3+Number(v));
   const leased=courseLease(db,k,cmd.slice(3));
   if(leased!==undefined)return leased;
   if(k.includes('skill-configure')){db.set(keys[0],args[1]);return 1}
   if(k.includes('skill-reserve')){const [w,h]=keys;if(Number(db.get(w)||0)<args[1])return 0;db.set(w,Number(db.get(w))-args[1]);db.set(h,args[2]);return 1}
   if(k.includes('skill-release')){const [w,h]=keys,hold=JSON.parse(db.get(h)||'null');if(hold?.id===args[0]){db.set(w,Number(db.get(w))+hold.units);db.delete(h)}return 1}
   if(k.includes('skill-settle')){const [w,r,,,h]=keys,hold=JSON.parse(db.get(h));db.set(w,Number(db.get(w))+hold.units-args[0]);db.delete(h);db.set(r,args[1]);return [1,'0']}
  }
  throw Error('Unexpected Redis command '+op);
 };
 const calls=[];
 let output;
 const fetcher=async(url,options)=>{
  calls.push(JSON.parse(options.body).messages);
  return Response.json({choices:[{message:{content:JSON.stringify(output)}}],usage:{prompt_tokens:100,completion_tokens:50}});
 };
 const gateway=createSkillGateway({env,redis,fetcher});
 const config={kind:'cloud-compatible',endpoint:'https://model.example/v1',model:'test-model',inputRate:'2',outputRate:'4'};
 assert.equal((await gateway(req('A001','管理端',{action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'secret'},['models:manage']))).status,200);
 const send=(id,input,reply)=>{
  output=reply;
  return gateway(req('S001','学生端',{action:'course-ai-studio',modelId:9,revision:1,courseId:1,id,input:JSON.stringify(input)}));
 };
 return {send,calls,balance:()=>Number(db.get('wallet:units:S001'))};
}
test('studio gateway validates output before charging and replays a receipt',async()=>{
 const {send,calls,balance}=await studioGateway();
 const input={question:'生成闪卡',kind:'记忆闪卡',cardCount:4,sources},id='studio-test-12345678';
 assert.equal((await send(id,input,{cards:[]})).status,502);assert.equal(balance(),1000000);
 assert.equal((await send(id,input,{cards})).status,200);assert.equal(balance(),996000);
 assert.equal((await send(id,input)).status,200);assert.equal(calls.length,2);
 assert.equal((await send('studio-teacher-12345678',{question:'生成教案',kind:'教案提纲',sources})).status,400);
});

test('Studio v2 validates the map, reuses its outline for slides and settles each request once',async()=>{
 const {send,calls,balance}=await studioGateway();
 const mapId='studio-outline-map-01',pptId='studio-outline-ppt-01';
 const map={question:'生成思维导图',kind:'思维导图',outlineVersion:2,goal:'认识公共产品',difficulty:'进阶',mode:'课堂答疑',
  sources:[{...sources[0],text:'本学期课程共计 64 学时。'+sources[0].text}]};
 const ppt={...map,question:'生成课件PPT',kind:'课件PPT'};
 const outline=['课程概览','公共产品','非排他性','非竞争性'].map((heading,i)=>({
  id:'K'+(i+1),parent:[null,'K1','K2','K2'][i],heading,text:i?sources[0].text:'本学期课程共计 64 学时。',
  source:'D1',evidence:map.sources[0].text
 }));
 const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
 const slides=nodes.map(({topic,heading,text},i)=>({topic,heading,type:['objective','concept','example','summary'][i],bullets:[text]}));
 const legacy={cards:cards.map((card,i)=>({...card,parent:i?0:null}))};
 for(const input of [map,ppt])assert.ok(parseStudioCards(JSON.stringify(legacy),input.sources,input.kind));
 for(const input of [{...map,outlineVersion:3},{...ppt,outline,outlineVersion:undefined},{...ppt,outline,sources}]){
  assert.equal((await send(mapId,input)).status,400);
 }
 assert.equal(calls.length,0);assert.equal(balance(),1000000);
 for(const reply of [legacy,{outline,nodes:[{...nodes[0],text:'本学期课程共计 640 学时。'},...nodes.slice(1)]}]){
  assert.equal((await send(mapId,map,reply)).status,502);
  assert.equal(balance(),1000000);
 }
 const first=await send(mapId,map,{outline,nodes});
 assert.equal(first.status,200);assert.equal(balance(),996000);
 assert.deepEqual(JSON.parse(first.body.text),{outline,nodes});
 assert.match(calls.at(-1)[0].content,/"nodes"/);
 assert.deepEqual((await send(mapId,map)).body,first.body);
 assert.equal(calls.length,3);assert.equal(balance(),996000);
 const reuse={...ppt,outline:JSON.parse(first.body.text).outline};
 for(const reply of [legacy,{outline,slides},{slides:slides.slice(1)}]){
  assert.equal((await send(pptId,reuse,reply)).status,502);
  assert.equal(balance(),996000);
 }
 const deck=await send(pptId,reuse,{slides});
 assert.equal(deck.status,200);assert.equal(balance(),992000);
 assert.deepEqual(JSON.parse(deck.body.text),{slides});
 assert.match(calls.at(-1)[0].content,/"slides"/);
 assert.deepEqual(JSON.parse(calls.at(-1).at(-1).content),reuse);
 assert.deepEqual((await send(pptId,reuse)).body,deck.body);
 assert.equal((await send(pptId,ppt)).status,409);
 assert.equal(calls.length,7);assert.equal(balance(),992000);
 const standalone=await send('studio-outline-ppt-02',ppt,{outline,slides});
 assert.equal(standalone.status,200);
 const fromSlides={...map,outline:JSON.parse(standalone.body.text).outline};
 assert.equal((await send('studio-outline-map-02',fromSlides,{nodes})).status,200);
 assert.equal(calls.length,9);assert.equal(balance(),984000);
});

test('published Bailian image charges once and denies students',async()=>{
 const env={PLATFORM_ORIGIN:'https://school.example',SKILL_ALLOWED_ORIGIN:'https://school.example',SKILL_SESSION_SECRET:'session',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud',SKILL_CONFIG_ENCRYPTION_KEY:'encryption'};
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const request=(sub,role,body,permissions=[])=>{const h=enc({alg:'HS256'}),p=enc({iss:'issuer',aud:'aud',sub,role,permissions,exp:Math.floor(Date.now()/1000)+300});
  return {method:'POST',headers:{origin:env.PLATFORM_ORIGIN,authorization:'Bearer '+h+'.'+p+'.'+createHmac('sha256','session').update(h+'.'+p).digest('base64url')},body}};
 const db=new Map([['wallet:units:T001',1000000]]);
 const redis=async cmd=>{
  const [op,k,v]=cmd;
  if(op==='GET')return db.get(k)??null;
  if(op==='MGET')return cmd.slice(1).map(key=>db.get(key)??null);
  if(op==='SET'){if(cmd.includes('NX')&&db.has(k))return null;db.set(k,v);return 'OK'}
  if(op==='DEL'){db.delete(k);return 1}
  if(op==='EVAL'){
   const keys=cmd.slice(3,3+Number(v)),args=cmd.slice(3+Number(v));
   const lease=courseLease(db,k,[...keys,...args]);if(lease!==undefined)return lease;
   if(k.includes('skill-reserve')){const [w,h]=keys;if(Number(db.get(w)||0)<args[1])return 0;db.set(w,Number(db.get(w))-args[1]);db.set(h,args[2]);return 1}
   if(k.includes('skill-release')){const [w,h]=keys,hold=JSON.parse(db.get(h)||'null');if(hold?.id===args[0]){db.set(w,Number(db.get(w))+hold.units);db.delete(h)}return 1}
   if(k.includes('skill-settle')){const [w,r,,,h]=keys,hold=JSON.parse(db.get(h));db.set(w,Number(db.get(w))+hold.units-args[0]);db.delete(h);db.set(r,args[1]);return [1,'0']}
  }
  throw Error('Unexpected Redis command '+op);
 };
 let calls=0;
 const fetcher=async()=>{calls++;return Response.json({data:[{b64_json:Buffer.from([137,80,78,71,1]).toString('base64')}]})};
 const gateway=createSkillGateway({env,redis,fetcher}),provider='阿里云百炼（北京）';
 const admin=body=>gateway(request('A001','管理端',body,['models:manage']));
 assert.equal((await admin({action:'provider-save',owner:'A001',provider,apiKey:'secret',workspace:'workspace123'})).status,200);
 assert.equal((await admin({action:'platform-bailian-media-sync',models:[{id:1,provider,name:'qwen-image-2.1-turbo',task:'image-generation',rate:'2'}]})).status,200);
 const body={action:'managed-bailian-media',operation:'start',modelId:1,task:'image-generation',prompt:'课程配图',units:1,id:'00000000-0000-4000-8000-000000000001'};
 assert.equal((await gateway(request('S001','学生端',body))).status,403);
 const req=request('T001','教师端',body),response=await gateway(req);
 assert.equal(response.status,200);assert.equal(response.body.points,2);assert.equal(db.get('wallet:units:T001'),980000);
 assert.equal((await gateway(req)).status,200);assert.equal(calls,1);assert.equal(db.get('wallet:units:T001'),980000);
});
