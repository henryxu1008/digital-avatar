import test from 'node:test';
import {courseLease} from './course-lease-fixture.mjs';
import {studioRequest} from '../shared/studio-batch.mjs';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {createSkillGateway,parseSkillGatewayBody} from '../server/skill-gateway.mjs';
import {experimentReviewSystem,parseExperimentQuestion,parseExperimentAdvice} from '../shared/experiment-review.mjs';

const env={SKILL_SESSION_SECRET:'test-session-secret',SKILL_SESSION_ISSUER:'test-issuer',
 SKILL_SESSION_AUDIENCE:'skill',SKILL_CONFIG_ENCRYPTION_KEY:'test-encryption-secret',SKILL_ALLOWED_ORIGIN:'https://app.example'};
function token(role,sub,permissions=[],courseIds=[]){
 const head=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url');
 const payload=Buffer.from(JSON.stringify({iss:env.SKILL_SESSION_ISSUER,aud:env.SKILL_SESSION_AUDIENCE,
  exp:Math.floor(Date.now()/1000)+300,role,sub,permissions,courseIds})).toString('base64url');
 return head+'.'+payload+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(head+'.'+payload).digest('base64url');
}
function memory(){
 const data=new Map(),lists=new Map();
 const db=async ([op,...a])=>{
  if(op==='GET')return data.get(a[0])??null;
  if(op==='MGET')return a.map(key=>data.get(key)??null);
  if(op==='SET'){if(a.includes('NX')&&data.has(a[0]))return null;data.set(a[0],String(a[1]));return 'OK'}
  if(op==='DEL')return Number(data.delete(a[0]));
  if(op==='INCR'){const n=Number(data.get(a[0])||0)+1;data.set(a[0],String(n));return n}
  if(op==='EXPIRE')return 1;
  if(op==='LPUSH'){const list=lists.get(a[0])||[];list.unshift(a[1]);lists.set(a[0],list);return list.length}
  if(op==='LLEN')return (lists.get(a[0])||[]).length;
  if(op==='LRANGE')return (lists.get(a[0])||[]).slice(a[1],a[2]+1);
  if(op==='EVAL'){
   const [script,count,...args]=a;
   const leased=courseLease(data,script,args);
   if(leased!==undefined)return leased;
   if(script.includes('-- skill-configure')){
    const [key,history,revision,value,audit]=args,current=JSON.parse(data.get(key)||'null');
    if((current?.revision||0)!==revision)return 0;
    data.set(key,value);await db(['LPUSH',history,audit]);return 1;
   }
   if(script.includes('-- skill-recover')){
    const [wallet,hold,now]=args,h=JSON.parse(data.get(hold)||'null');
    if(h&&h.expires<=now){data.set(wallet,String(Number(data.get(wallet)||0)+h.units));data.delete(hold)}
    return Number(data.get(wallet)||0);
   }
   if(script.includes('-- skill-reserve')){
    const [wallet,hold,now,units,value]=args,h=JSON.parse(data.get(hold)||'null');
    if(h&&h.expires>now)return -1;
    if(h){data.set(wallet,String(Number(data.get(wallet)||0)+h.units));data.delete(hold)}
    const balance=Number(data.get(wallet)||0);if(balance<units)return 0;
    data.set(wallet,String(balance-units));data.set(hold,value);return 1;
   }
   if(script.includes('-- skill-release')){
    const [wallet,hold,id]=args,h=JSON.parse(data.get(hold)||'null');
    if(h&&h.id===id){data.set(wallet,String(Number(data.get(wallet)||0)+h.units));data.delete(hold)}return 1;
   }
   if(script.includes('-- skill-free-record')){
    const [receipt,all,personal,result,entry]=args;
    if(data.has(receipt))return data.get(receipt);
    data.set(receipt,result);await db(['LPUSH',all,entry]);await db(['LPUSH',personal,entry]);return result;
   }
   assert.ok(script.includes('-- skill-settle'));assert.equal(count,5);
   const [wallet,receipt,all,personal,hold,units,result,entry,id]=args;
   if(data.has(receipt))return [2,data.get(receipt)];
   const h=JSON.parse(data.get(hold)||'null'),balance=Number(data.get(wallet)||0);
   if(!h||h.id!==id||balance+h.units<units)return [0,String(balance)];
   data.set(wallet,String(balance+h.units-units));data.delete(hold);data.set(receipt,result);
   await db(['LPUSH',all,entry]);await db(['LPUSH',personal,entry]);return [1,String(balance-units)];
  }
  throw Error(op);
 };
 return {db,data};
}
const config={kind:'cloud-compatible',endpoint:'https://model.example/v1',model:'example-model',
 inputRate:'2',outputRate:'4',policy:{enabled:true,roles:['教师端','学生端'],
  instructions:'生成技能草稿',examples:[]}};
function request(role,sub,body,permissions=[]){
 return {method:body?'POST':'GET',headers:{authorization:'Bearer '+token(role,sub,permissions)},
  body:body?.action==='generate'?{revision:1,...body}:body?.action==='configure'?{revision:0,...body}:body};
}

test('provider chat uses the saved Alibaba workspace and distinguishes timeouts',async()=>{
 const {db}=memory();let timeout=false;
 const handle=createSkillGateway({env,redis:db,fetcher:async(url)=>{
  assert.equal(url,'https://workspace123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions');
  if(timeout)throw new DOMException('timed out','TimeoutError');
  return Response.json({choices:[{message:{content:'OK'}}],usage:{prompt_tokens:3,completion_tokens:1}});
 }});
 const send=body=>handle(request('管理端','A001',{owner:'A001',provider:'阿里云百炼（北京）',...body},['models:manage']));
 assert.equal((await send({action:'provider-save',apiKey:'test-secret',workspace:'workspace123'})).status,200);
 const chat={action:'provider-chat',model:'qwen3.5-plus',system:'system',input:'test'};
 assert.equal((await send(chat)).body.text,'OK');timeout=true;
 assert.match((await send(chat)).body.error,/超时/);
});

test('platform catalog automatically supplies course and skill models without separate credentials',async()=>{
 const {db,data}=memory();
 const handle=createSkillGateway({env,redis:db});
 const manager=body=>handle(request('管理端','A001',body,['models:manage','skills:manage']));
 const models=[{id:17,provider:'OpenAI',name:'gpt-test',inputRate:'2',outputRate:'4'}];
 assert.equal((await handle(request('学生端','S001',{action:'platform-model-sync',models}))).status,403);
 assert.equal((await manager({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'platform-secret'})).status,200);
 assert.equal((await manager({action:'platform-model-sync',models})).body.count,1);
 const catalog=await manager({action:'platform-model-catalog'});
 assert.equal(catalog.status,200);
 assert.equal(catalog.body.models[0].name,'gpt-test');
 assert.equal(catalog.body.models[0].pointRates.inputRate,'2');
 assert.equal(JSON.stringify(catalog.body).includes('platform-secret'),false);
 assert.equal((await handle(request('学生端','S001',{action:'platform-model-catalog'}))).status,403);
 const course=JSON.parse(data.get('course-ai:config:17')),skill=JSON.parse(data.get('skill:config'));
 assert.equal(course.model,'gpt-test');assert.equal(skill.model,'gpt-test');
 assert.equal(JSON.stringify([course,skill]).includes('platform-secret'),false);
 const student=body=>handle(request('学生端','S001',body));
 const available=await student({action:'course-ai-available'});
 assert.equal(available.body.managed,true);assert.equal(available.body.configs[0].modelId,17);
 // Simulate a catalog index lagging behind its live execution slot.
 const originalSlot=data.get('course-ai:config:17');
 data.set('course-ai:config:17',JSON.stringify({...course,revision:course.revision+1}));
 assert.equal((await student({action:'course-ai-available'})).body.configs[0].revision,course.revision+1);
 const stale=await student({action:'course-ai-quiz',modelId:17,revision:course.revision});
 assert.equal(stale.status,409);assert.match(stale.body.error,/配置版本已变化/);
 data.set('course-ai:config:17',originalSlot);
 assert.equal((await student({action:'quote',request:'整理知识点'})).status,200);
 assert.equal((await manager({action:'course-ai-configure',modelId:17})).status,409);
 assert.equal((await manager({action:'platform-model-sync',models})).status,200);
 assert.equal(JSON.parse(data.get('skill:config')).revision,skill.revision);
 assert.equal((await manager({action:'platform-model-sync',models:[]})).status,200);
 assert.equal((await student({action:'course-ai-status',modelId:17})).body.config,null);
 assert.equal((await student({action:'quote',request:'整理知识点'})).status,403);
 assert.equal((await manager({action:'platform-model-sync',models})).status,200);
 assert.equal(JSON.parse(data.get('skill:config')).policy.enabled,true);
});

test('course AI uses administrator credentials, signed course access and idempotent token settlement',async()=>{
 const {db,data}=memory();let calls=0,valid=true,basis;
 const handle=createSkillGateway({env,redis:db,fetcher:async(url,options)=>{
  calls++;assert.equal(url,'https://model.example/v1/chat/completions');assert.equal(options.headers.Authorization,'Bearer platform-secret');
  return Response.json({choices:[{message:{content:JSON.stringify({answer:'教师确认的答案',citations:basis?[]:valid?['Q1']:['BAD'],insufficient:false,...(basis?{basis}:{})})}}],
   usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const configuration={action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'platform-secret'};
 assert.equal((await handle(request('学生端','S001',configuration))).status,403);
 const saved=await handle(request('管理端','A001',configuration,['models:manage']));
 assert.equal(saved.status,200);assert.equal(data.get('course-ai:config:9').includes('platform-secret'),false);
 const signed=(ids,body)=>({method:'POST',headers:{authorization:'Bearer '+token('学生端','S001',[],ids)},body});
 const body={action:'course-ai-chat',modelId:9,revision:1,courseId:1,id:'course-request-12345678',input:JSON.stringify({question:'问题',sources:[{id:'Q1'}]})};
 data.set('wallet:units:S001','300000');
 assert.equal((await handle(signed([],body))).status,403);
 const first=await handle(signed([1],body));
 assert.equal(first.status,200);assert.equal(first.body.points,4);
 assert.equal(data.get('wallet:units:S001'),'260000');
 assert.equal((await handle(signed([1],body))).body.points,4);assert.equal(calls,1);
 valid=false;
 const bad=await handle(signed([1],{...body,id:'course-request-12345679'}));
 assert.equal(bad.status,502);assert.equal(data.get('wallet:units:S001'),'260000');
 basis='general';valid=true;
 const supplement=await handle(signed([1],{...body,id:'course-request-12345671',input:JSON.stringify({courseTitle:'公共经济学',question:'公共品的特征是什么？',sources:[]})}));
 assert.equal(supplement.status,200);
 const prior=JSON.parse(data.get('course-ai:config:9'));
 const disabled=await handle(request('管理端','A001',{...configuration,revision:1,enabled:false,config:{...config,model:'changed-model'},apiKey:'changed-key'},['models:manage']));
 assert.equal(disabled.status,200);
 const savedConfig=JSON.parse(data.get('course-ai:config:9'));
 assert.equal(savedConfig.model,prior.model);assert.equal(savedConfig.secret,prior.secret);assert.equal(savedConfig.enabled,false);
 assert.equal((await handle(signed([1],{...body,id:'course-request-12345670'}))).status,409);
});

test('the teaching gateway forwards a complete review and rejects overflowing turns before charging',async()=>{
 const {db,data}=memory(),sent=[];
 const handle=createSkillGateway({env,redis:db,fetcher:async(_url,options)=>{
  sent.push(JSON.parse(JSON.parse(options.body).messages.at(-1).content).question);
  return Response.json({choices:[{message:{content:'{"answer":"批阅建议","sources":[1]}'}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const setup={action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'platform-secret'};
 assert.equal((await handle(request('管理端','A001',setup,['models:manage']))).status,200);
 data.set('wallet:units:T001','10000000');
 let index=0;
 const send=(mode,question,action='course-ai-teaching',role='教师端')=>handle({method:'POST',headers:{authorization:'Bearer '+token(role,'T001',[],[1])},
  body:{action,modelId:9,revision:1,courseId:1,id:'review-length-test-'+(++index),
   input:JSON.stringify({mode,question,sources:[{id:'D1',material:'教材',section:'1',text:'课程资料'}]})}});
 const long='作'.repeat(11999)+'尾',short='提'.repeat(2000);
 assert.equal((await send('批阅',long)).status,200);
 assert.equal((await send('备课',short)).status,200);
 assert.equal((await send('批阅',long+'超')).status,400);
 assert.equal((await send('备课',short+'超')).status,400);
 assert.equal((await send('批阅',long,'course-ai-chat')).status,400);
 assert.equal((await send('批阅',long,'course-ai-teaching','学生端')).status,400);
 assert.deepEqual(sent,[long,short]);
 assert.equal(await db(['LLEN','skill:usage:T001']),2);
 assert.equal(data.has('skill:hold:T001'),false);
});

test('experiment review validates the full question and binds every quote to the submitted text',()=>{
 const input={acceptance:'记录执行结果',submission:'运行成功，返回 10。',attachmentCount:0};
 const question=JSON.stringify(input);
 const check={criterion:input.acceptance,status:'supported',evidence:'返回 10',note:'给出了具体输出。'};
 const advice={checks:[check],feedback:'请补充输入数据。'};
 const parse=(patch={},q=question)=>parseExperimentAdvice(JSON.stringify({...advice,...patch}),q);
 assert.deepEqual(parseExperimentQuestion(question.padEnd(48000)),input);
 assert.equal(parseExperimentQuestion(question.padEnd(48001)),null);
 for(const patch of [{acceptance:' '},{submission:''},{acceptance:'验'.repeat(4001)},{submission:'文'.repeat(16001)},
  {attachmentCount:'1'},{attachmentCount:1.2},{attachmentCount:-1},{attachmentCount:6},{attachments:[]},{studentId:'S001'}])
  assert.equal(parseExperimentQuestion(JSON.stringify({...input,...patch})),null);
 assert.deepEqual(parse(),advice);
 assert.equal(parse({},JSON.stringify({...input,submission:'修订后返回 11。'})),null);
 assert.equal(parseExperimentAdvice('无格式文本',question),null);
 assert.equal(parseExperimentAdvice(JSON.stringify(advice),'{}'),null);
 assert.ok(parse({checks:Array(12).fill(check),feedback:'文'.repeat(2000)}));
 for(const patch of [{checks:[]},{checks:Array(13).fill(check)},{feedback:' '},{feedback:'文'.repeat(2001)},{passed:true}])
  assert.equal(parse(patch),null);
 for(const patch of [{evidence:''},{evidence:' '},{evidence:input.acceptance},{status:'verify',evidence:'虚构数据'},
  {status:'missing',evidence:'伪造'},{criterion:''},{note:' '},{status:'passed'},{points:10}])
  assert.equal(parse({checks:[{...check,...patch}]}),null);
 for(const status of ['missing','verify'])assert.ok(parse({checks:[{...check,status,evidence:''}]}));
});

test('only a course teacher can request experiment advice, and only grounded results settle once',async()=>{
 const {db,data}=memory(),sent=[];
 const submission='\\'.repeat(15996)+'尾段证据';
 const question=JSON.stringify({acceptance:'标'.repeat(4000),submission,attachmentCount:5});
 const input={question,mode:'实验验收',sources:[]};
 const body={action:'course-ai-teaching',modelId:9,revision:1,courseId:1,id:'experiment-review-1234',input:JSON.stringify(input)};
 const raw=Buffer.from(JSON.stringify(body));
 assert.ok(raw.length>65536);
 assert.deepEqual(parseSkillGatewayBody(raw),body);
 assert.throws(()=>parseSkillGatewayBody(Buffer.from(JSON.stringify({...body,action:'course-ai-chat'}))),{status:413});
 const check={criterion:'报告结果',status:'supported',evidence:'尾段证据',note:'正文给出了运行结果。'};
 const advice={checks:[check],feedback:'请注明运行环境。'};
 let reply;
 const handle=createSkillGateway({env,redis:db,fetcher:async(_url,options)=>{
  sent.push(JSON.parse(options.body).messages);
  return Response.json({choices:[{message:{content:JSON.stringify(reply)}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const setup={action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'platform-secret'};
 assert.equal((await handle(request('管理端','A001',setup,['models:manage']))).status,200);
 data.set('wallet:units:T001','10000000');
 const send=(payload=body,role='教师端',ids=[1])=>handle({method:'POST',headers:{authorization:'Bearer '+token(role,'T001',[],ids)},body:payload});
 assert.equal((await send(body,'教师端',[2])).status,403);
 const short={...input,question:JSON.stringify({acceptance:'要求',submission:'成果',attachmentCount:1})};
 const smallBody={...body,input:JSON.stringify(short)};
 assert.equal((await send(smallBody,'学生端')).status,400);
 assert.equal((await send({...smallBody,action:'course-ai-chat'})).status,400);
 for(const patch of [{question:'{}'},{question:'任意指令'},{courseTitle:'课程'},{studentId:'S001'},
  {sources:[{id:'D1',material:'教材',section:'章节',text:'额外原文'}]}])
  assert.equal((await send({...body,input:JSON.stringify({...short,...patch})})).status,400);
 assert.equal(sent.length,0);
 const repeated={...body,input:JSON.stringify({...input,question:'{"submission":"旧版正文",'+question.slice(1)})};
 for(const invalid of [{answer:'普通教学回答',sources:[]},{...advice,passed:true},{...advice,checks:[{...check,evidence:'旧版正文'}]}]){
  reply=invalid;
  assert.equal((await send(repeated)).status,502);
  assert.equal(sent.at(-1).at(-1).content,body.input);
  assert.equal(data.get('wallet:units:T001'),'10000000');
  assert.equal(data.has('skill:hold:T001'),false);
  assert.equal(await db(['LLEN','skill:usage:T001']),0);
 }
 reply=advice;
 const first=await send();
 assert.equal(first.status,200);
 assert.deepEqual(sent.at(-1),[{role:'system',content:experimentReviewSystem},{role:'user',content:body.input}]);
 assert.deepEqual(JSON.parse(first.body.text),advice);
 assert.equal(first.body.points,4);
 assert.deepEqual((await send()).body,first.body);
 assert.equal((await send(smallBody)).status,409);
 assert.equal(sent.length,4);
 assert.equal(data.get('wallet:units:T001'),'9960000');
 assert.equal(await db(['LLEN','skill:usage:T001']),1);
});

test('remote experiment advice and receipt replays require current access to the exact submission',async()=>{
 const {db,data}=memory(),sent=[],checked=[];
 const teacher='T001',teachingActor=encodeURIComponent(JSON.stringify([env.SKILL_SESSION_ISSUER,teacher,'教师端']));
 const experiment={runId:randomUUID(),submissionVersion:2,expectedRevision:7};
 const question={acceptance:'提交日志',submission:'精简后的记录',attachmentCount:1};
 const input=JSON.stringify({question:JSON.stringify(question),mode:'实验验收',sources:[]});
 const body={action:'course-ai-teaching',modelId:9,revision:1,courseId:1,id:randomUUID(),input,experiment,teachingActor};
 const digest=createHash('sha256').update(JSON.stringify([body.action,9,1,1,input])).digest('hex');
 const lookup={action:'course-ai-teaching-receipt',modelId:9,revision:1,courseId:1,id:body.id,digest,experiment,teachingActor};
 const advice={checks:[{criterion:'提交日志',status:'supported',evidence:'记录',note:'提供了摘要。'}],feedback:'请注明运行环境。'};
 const saved={acceptance:question.acceptance,submission:'提交时的正文含个人信息',attachmentCount:1};
 let current=saved,denied=0;
 const read=async(actor,target)=>{
  checked.push({id:actor.sub,target});
  if(denied)throw Object.assign(Error('当前提交不可验收。'),{status:denied});
  return current;
 };
 const started=Promise.withResolvers(),resume=Promise.withResolvers();
 const gateway=createSkillGateway({env:{...env,TEACHING_DATABASE_URL:'test-only'},redis:db,fetcher:async(_url,options)=>{
  sent.push(JSON.parse(options.body).messages);
  started.resolve();
  await resume.promise;
  return Response.json({choices:[{message:{content:JSON.stringify(advice)}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const setup={action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'platform-secret'};
 assert.equal((await gateway(request('管理端','A001',setup,['models:manage']))).status,200);
 data.set('wallet:units:T001','10000000');
 const send=(payload,experimentReview=read)=>gateway({method:'POST',headers:{authorization:'Bearer '+token('教师端',teacher,[],[1])},
  body:payload,experimentReview});
 const unbound={experiment:undefined,teachingActor:undefined};
 assert.equal((await send(body,null)).status,503);
 assert.equal((await send({...body,...unbound})).status,400);
 assert.equal((await send({...body,teachingActor:'different'})).status,403);
 for(const patch of [{runId:'bad'},{expectedRevision:0},{submissionVersion:undefined},{courseId:1}])
  assert.equal((await send({...body,experiment:{...experiment,...patch}})).status,400);
 assert.equal(checked.length,0);
 for(const patch of [{submission:'  '},{acceptance:'新标准'},{attachmentCount:0}]){
  current={...saved,...patch};
  assert.equal((await send(body)).status,409);
 }
 assert.deepEqual(checked[0],{id:teacher,target:{courseId:1,...experiment}});
 current=saved;
 denied=404;
 assert.equal((await send(body)).status,404);
 assert.equal(sent.length,0);
 denied=0;
 const first=send(body);
 assert.equal(await Promise.race([started.promise,first]),undefined);
 assert.deepEqual(sent[0],[{role:'system',content:experimentReviewSystem},{role:'user',content:input}]);
 assert.deepEqual((await send(lookup)).body,{state:'pending'});
 assert.deepEqual((await send({...lookup,...unbound})).body,{state:'unknown'});
 // A teacher returned the work on another device during inference.
 denied=409;
 resume.resolve();
 assert.equal((await first).status,409);
 assert.equal(data.get('wallet:units:T001'),'10000000');
 assert.equal(data.has('skill:hold:T001'),false);
 assert.equal(await db(['LLEN','skill:usage:T001']),0);
 denied=0;
 const settled=await send(body);
 assert.equal(settled.status,200);
 assert.equal(settled.body.digest,digest);
 assert.deepEqual((await send(body)).body,settled.body);
 assert.deepEqual((await send(lookup)).body,{state:'complete',result:settled.body});
 assert.equal((await send(lookup,null)).status,503);
 assert.equal((await send({...lookup,teachingActor:undefined})).status,403);
 assert.deepEqual((await send({...lookup,...unbound})).body,{state:'unknown'});
 // Even two authorized submissions with identical prompts cannot share a receipt.
 for(const patch of [{runId:randomUUID()},{submissionVersion:3},{expectedRevision:8}]){
  const other={...experiment,...patch};
  assert.deepEqual((await send({...lookup,experiment:other})).body,{state:'unknown'});
  assert.equal((await send({...body,experiment:other})).status,409);
 }
 for(denied of [404,409]){
  assert.equal((await send(lookup)).status,denied);
  assert.equal((await send(body)).status,denied);
 }
 assert.equal(await db(['LLEN','skill:usage:T001']),1);
 assert.equal(data.get('wallet:units:T001'),'9960000');
 assert.equal(sent.length,2);
});

test('teaching receipt recovers a dropped reply without a second generation, even after model changes',async()=>{
 const {db,data}=memory();
 let calls=0,start,finish;
 const entered=new Promise(resolve=>start=resolve),response=new Promise(resolve=>finish=resolve);
 const handle=createSkillGateway({env,redis:db,fetcher:async()=>{calls++;start();return response}});
 const send=(body,ids=[1],sub='T001',role='教师端')=>handle({method:'POST',headers:{authorization:'Bearer '+token(role,sub,[],ids)},body});
 const body={action:'course-ai-teaching',modelId:9,revision:1,courseId:1,id:'teaching-recovery-1234',
  input:JSON.stringify({mode:'学情分析',question:'怎样安排复习？',sources:[]})};
 const digest=createHash('sha256').update(JSON.stringify([body.action,body.modelId,body.revision,body.courseId,body.input])).digest('hex');
 const lookup={action:'course-ai-teaching-receipt',modelId:9,revision:1,courseId:1,id:body.id,digest};
 assert.deepEqual((await send(lookup)).body,{state:'unknown'});
 const configure={action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'platform-secret'};
 assert.equal((await handle(request('管理端','A001',configure,['models:manage']))).status,200);
 data.set('wallet:units:T001','300000');
 const first=send(body);
 assert.equal(await Promise.race([entered,first]),undefined);
 assert.deepEqual((await send(lookup)).body,{state:'pending'});
 assert.deepEqual((await send({...lookup,courseId:2},[1,2])).body,{state:'unknown'});
 assert.equal((await send(body)).status,409);
 finish(Response.json({choices:[{message:{content:'{"answer":"复习建议","sources":[]}'}}],usage:{prompt_tokens:1000,completion_tokens:500}}));
 const dropped=await first;
 assert.equal(dropped.status,200);assert.equal(dropped.body.points,4);
 assert.deepEqual((await send(body)).body,dropped.body);
 assert.equal((await send({...body,input:body.input.replace('复习','讨论')})).status,409);
 assert.equal((await handle(request('管理端','A001',{...configure,enabled:false,revision:1},['models:manage']))).status,200);
 const before=new Map(data);
 assert.deepEqual((await send(lookup)).body,{state:'complete',result:dropped.body});
 assert.equal((await send(lookup,[])).status,403);
 assert.equal((await send(lookup,[1],'T001','学生端')).status,403);
 assert.deepEqual((await send(lookup,[1],'T002')).body,{state:'unknown'});
 for(const patch of [{courseId:2},{modelId:8},{revision:2},{digest:'0'.repeat(64)},{id:'teaching-recovery-1235'}]){
  assert.deepEqual((await send({...lookup,...patch},[1,2])).body,{state:'unknown'});
 }
 for(const patch of [{digest:'bad'},{id:'bad'},{revision:0},{modelId:0}]){
  assert.equal((await send({...lookup,...patch})).status,400);
 }
 assert.deepEqual(data,before);
 assert.equal(calls,1);assert.equal(data.get('wallet:units:T001'),'260000');
 assert.equal(data.has('skill:hold:T001'),false);
 assert.equal(await db(['LLEN','skill:usage:T001']),1);
 assert.equal(await db(['LLEN','skill:usage']),1);
 // A record from a different tenant, or a pre-binding receipt, is insufficient.
 const key='course-ai:receipt:T001:'+body.id,receipt=JSON.parse(data.get(key));
 data.set(key,JSON.stringify({...receipt,teachingScope:{...receipt.teachingScope,issuer:'other'}}));
 assert.deepEqual((await send(lookup)).body,{state:'unknown'});
 data.set(key,JSON.stringify(dropped.body));
 assert.deepEqual((await send(lookup)).body,{state:'unknown'});
});

test('an expired teaching worker cannot release the replacement reservation or execution lock',async()=>{
 const {db,data}=memory();
 const slots=[0,1].map(()=>({started:Promise.withResolvers(),reply:Promise.withResolvers()}));
 let calls=0;
 const handle=createSkillGateway({env,redis:db,fetcher:async()=>{
  const slot=slots[calls++];slot.started.resolve();return slot.reply.promise;
 }});
 const configRequest={action:'course-ai-configure',modelId:9,revision:0,enabled:true,config,apiKey:'platform-secret'};
 assert.equal((await handle(request('管理端','A001',configRequest,['models:manage']))).status,200);
 const body={action:'course-ai-teaching',modelId:9,revision:1,courseId:1,id:'teaching-expiry-1234',
  input:JSON.stringify({mode:'学情分析',question:'怎样安排复习？',sources:[]})};
 const send=()=>handle({method:'POST',headers:{authorization:'Bearer '+token('教师端','T001',[],[1])},body});
 data.set('wallet:units:T001','300000');
 const first=send();
 assert.equal(await Promise.race([slots[0].started.promise,first]),undefined);
 const lock='course-ai:lock:T001:'+body.id,hold='skill:hold:T001';
 data.delete(lock);
 data.set(hold,JSON.stringify({...JSON.parse(data.get(hold)),expires:0}));
 const second=send();
 assert.equal(await Promise.race([slots[1].started.promise,second]),undefined);
 const currentLock=data.get(lock),currentHold=data.get(hold);
 slots[0].reply.resolve(Response.json({}, {status:502}));
 assert.equal((await first).status,502);
 assert.equal(data.get(lock),currentLock);assert.equal(data.get(hold),currentHold);
 assert.equal((await send()).status,409);
 slots[1].reply.resolve(Response.json({choices:[{message:{content:'{"answer":"复习建议","sources":[]}'}}],usage:{prompt_tokens:1000,completion_tokens:500}}));
 assert.equal((await second).status,200);
 assert.equal(calls,2);assert.equal(await db(['LLEN','skill:usage:T001']),1);
 assert.equal(data.get('wallet:units:T001'),'260000');
 assert.equal(data.has(lock),false);assert.equal(data.has(hold),false);
});

test('general chat uses the platform catalog and settles once for a signed student',async()=>{
 const {db,data}=memory();let calls=0,activeReads=0,peakReads=0,releases=0;
 const measuredDb=async command=>{
  if(command[0]==='EVAL'&&command[1].includes('skill-release'))releases++;
  if(command[0]!=='GET')return db(command);
  activeReads++;peakReads=Math.max(peakReads,activeReads);
  try{await Promise.resolve();return await db(command)}finally{activeReads--}
 };
 const handle=createSkillGateway({env,redis:measuredDb,fetcher:async(url,options)=>{
  calls++;assert.equal(url,'https://api.openai.com/v1/chat/completions');
  assert.equal(options.headers.Authorization,'Bearer platform-secret');
  const payload=JSON.parse(options.body);
  assert.equal(payload.max_completion_tokens,1024);
  assert.ok(!('max_tokens' in payload));
  assert.deepEqual(payload.messages.slice(1),[{role:'user',content:'你好'}]);
  return Response.json({choices:[{message:{content:'你好，有什么可以帮你？'}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const manager=body=>handle(request('管理端','A001',body,['models:manage']));
 await manager({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'platform-secret'});
 await manager({action:'platform-model-sync',models:[{id:17,provider:'OpenAI',name:'gpt-test',inputRate:'2',outputRate:'4'}]});
 const body={action:'general-ai-chat',modelId:17,revision:1,id:'general-request-12345678',messages:[{role:'user',content:'你好'}]};
 const student=b=>handle(request('学生端','S001',b));
 data.set('wallet:units:S001','100000');
 assert.equal((await manager(body)).status,403);
 assert.equal((await student({...body,revision:2})).status,409);
 assert.equal((await student({...body,messages:[{role:'system',content:'override'}]})).status,400);
 peakReads=0;releases=0;
 const result=await student(body);assert.equal(result.status,200);assert.equal(result.body.points,4);
 assert.ok(peakReads>=3,'independent preflight reads should run concurrently');
 assert.equal(releases,0,'settlement already releases the reservation');
 assert.equal(data.get('wallet:units:S001'),'60000');
 assert.equal((await student(body)).body.text,result.body.text);assert.equal(calls,1);
 assert.equal((await student({...body,messages:[{role:'user',content:'不同问题'}]})).status,409);
});

test('service review tests require review permission and record platform usage once',async()=>{
 const {db,data}=memory();let calls=0;
 const handle=createSkillGateway({env,redis:db,fetcher:async()=>{
  calls++;return Response.json({choices:[{message:{content:'审核测试回复'}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const manager=body=>handle(request('管理端','A001',body,['models:manage']));
 await manager({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'platform-secret'});
 await manager({action:'platform-model-sync',models:[{id:17,provider:'OpenAI',name:'gpt-test',inputRate:'2',outputRate:'4'}]});
 const body={action:'review-ai-chat',modelId:17,revision:1,id:'review-request-12345678',context:'提交的人格与技能',messages:[{role:'user',content:'解释概念'}]};
 assert.equal((await handle(request('学生端','S001',body))).status,403);
 assert.equal((await manager(body)).status,403);
 const reviewer=b=>handle(request('管理端','R001',b,['products:manage']));
 assert.equal((await reviewer({action:'course-ai-available'})).status,200);
 const result=await reviewer(body);assert.equal(result.status,200);assert.equal(result.body.points,4);
 assert.equal(data.has('wallet:units:R001'),false);
 assert.equal((await reviewer(body)).status,200);assert.equal(calls,1);
 const usage=await db(['LRANGE','skill:usage',0,9]);
 assert.equal(usage.filter(x=>JSON.parse(x).kind==='review-ai-chat').length,1);
 assert.equal(JSON.parse(usage[0]).account,'平台');
});

test('avatar test uses managed credentials, applies context and charges once',async()=>{
 const {db,data}=memory();let calls=0;
 const handle=createSkillGateway({env,redis:db,fetcher:async(_url,options)=>{
  calls++;assert.equal(options.headers.Authorization,'Bearer platform-secret');
  const messages=JSON.parse(options.body).messages;
  assert.match(messages[0].content,/回答列出三个要点/);
  return Response.json({choices:[{message:{content:'测试回复'}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const manager=body=>handle(request('管理端','A001',body,['models:manage']));
 await manager({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'platform-secret'});
 await manager({action:'platform-model-sync',models:[{id:17,provider:'OpenAI',name:'gpt-test',inputRate:'2',outputRate:'4'}]});
 data.set('wallet:units:S001','100000');
 const body={action:'avatar-test-chat',modelId:17,revision:1,id:'avatar-request-12345678',context:'回答列出三个要点',messages:[{role:'user',content:'你好'}]};
 const student=b=>handle(request('学生端','S001',b));
 const result=await student(body);assert.equal(result.status,200);assert.equal(result.body.points,4);
 assert.equal(data.get('wallet:units:S001'),'60000');
 assert.equal((await student(body)).status,200);assert.equal(calls,1);
 assert.equal((await student({...body,context:'不同配置'})).status,409);
 assert.equal((await student({...body,id:'avatar-request-12345679',context:'x'.repeat(12001)})).status,400);
});

 test('simple avatar prompts disable DashScope hybrid thinking while complex prompts retain it',async()=>{
  const {db,data}=memory(),bodies=[];
  const handle=createSkillGateway({env,redis:db,fetcher:async(_url,options)=>{
   bodies.push(JSON.parse(options.body));
   return Response.json({choices:[{message:{content:'测试回复'}}],usage:{prompt_tokens:100,completion_tokens:20}});
  }});
  const manager=body=>handle(request('管理端','A001',body,['models:manage']));
  await manager({action:'provider-save',owner:'A001',provider:'阿里云百炼（北京）',apiKey:'platform-secret'});
  await manager({action:'platform-model-sync',models:[{id:17,provider:'阿里云百炼（北京）',name:'qwen3.5-plus',inputRate:'2',outputRate:'4'}]});
  data.set('wallet:units:S001','1000000');
  const student=body=>handle(request('学生端','S001',body));
  const base={action:'avatar-test-chat',modelId:17,revision:1,context:'教学分身'};
  assert.equal((await student({...base,id:'quick-request-12345678',messages:[{role:'user',content:'举一个相关案例'}]})).status,200);
  assert.equal(bodies[0].enable_thinking,false);
  assert.equal((await student({...base,id:'reason-request-12345678',messages:[{role:'user',content:'请证明这个经济学定理'}]})).status,200);
  assert.equal(Object.hasOwn(bodies[1],'enable_thinking'),false);
 });
test('generated files survive and unsafe paths are rejected before settlement',async()=>{
 const {db,data}=memory();let files=[{path:'references/guide.md',content:'参考资料'}];
 const handle=createSkillGateway({env,redis:db,fetcher:async()=>Response.json({
  choices:[{message:{content:JSON.stringify({name:'技能',description:'用途',instruction:'执行',files})}}],
  usage:{prompt_tokens:1000,completion_tokens:500}})});
 await handle(request('管理端','A001',{action:'configure',config,apiKey:'secret-key'},['skills:manage']));
 data.set('wallet:units:S001','100000');
 const result=await handle(request('学生端','S001',{action:'generate',request:'生成参考资料',id:'request-files-12345678'}));
 assert.equal(result.status,200);assert.deepEqual(JSON.parse(result.body.text).files,files);
 const balance=data.get('wallet:units:S001');files=[{path:'../secret',content:'invalid'}];
 const rejected=await handle(request('学生端','S001',{action:'generate',request:'生成资料',id:'request-files-12345679'}));
 assert.equal(rejected.status,502);assert.equal(data.get('wallet:units:S001'),balance);
});

test('central configuration protects keys and charges actual tokens once, with admin exempt',async()=>{
 const {db,data}=memory();let calls=0;
 const handle=createSkillGateway({env,redis:db,fetcher:async(url,options)=>{
  calls++;assert.equal(url,'https://model.example/v1/chat/completions');
  assert.equal(options.headers.Authorization,'Bearer secret-key');
  return Response.json({choices:[{message:{content:JSON.stringify({name:'技能',description:'用途',instruction:'执行'})}}],
   usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const admin=['管理端','A001',['skills:manage','orders:read']];
 assert.equal((await handle(request('学生端','S001',{action:'configure',config,apiKey:'secret-key'}))).status,403);
 const saved=await handle(request(admin[0],admin[1],{action:'configure',config,apiKey:'secret-key'},admin[2]));
 assert.equal(saved.status,200);assert.equal(JSON.stringify(saved.body).includes('secret-key'),false);
 assert.equal(data.get('skill:config').includes('secret-key'),false);
 data.set('wallet:units:S001','100000');
 const body={action:'generate',request:'整理知识点',id:'request-1234567890'};
 const first=await handle(request('学生端','S001',body));
 assert.equal(first.status,200);assert.equal(first.body.points,4);
 assert.equal(data.get('wallet:units:S001'),'60000');
 assert.equal((await handle(request('学生端','S001',body))).body.points,4);assert.equal(calls,1);
 const free=await handle(request(admin[0],admin[1],{...body,id:'request-1234567891'},admin[2]));
 assert.equal(free.body.points,0);assert.equal(calls,2);
 assert.equal((await handle(request('教师端','T001',{...body,id:'request-1234567892'}))).status,402);
 const usage=await handle(request('学生端','S001',{action:'usage'}));assert.equal(usage.body.usage.length,1);
 assert.equal((await handle(request('管理端','A001',{action:'usage'}))).status,403);
});
test('rejects untrusted sessions and invalid model output without charging',async()=>{
 const {db,data}=memory();const handle=createSkillGateway({env,redis:db,fetcher:async()=>Response.json({
  choices:[{message:{content:'invalid'}}],usage:{prompt_tokens:1,completion_tokens:1}})});
 assert.equal((await handle({method:'GET',headers:{authorization:'Bearer invalid'}})).status,401);
 assert.equal((await handle(request('管理端','A001',{action:'configure',config,apiKey:'secret-key'},['skills:manage']))).status,200);
 data.set('wallet:units:S001','100000');
 assert.equal((await handle(request('学生端','S001',{action:'generate',request:'测试',id:'request-1234567890'}))).status,502);
 assert.equal(data.get('wallet:units:S001'),'100000');
});
test('reserves one wallet at a time, recovers receipts and releases failed calls',async()=>{
 const {db,data}=memory();let finish,started;
 const entered=new Promise(r=>started=r),response=new Promise(r=>finish=r);
 const handle=createSkillGateway({env,redis:db,fetcher:async()=>{started();return response}});
 await handle(request('管理端','A001',{action:'configure',config,apiKey:'secret-key'},['skills:manage']));
 data.set('wallet:units:S001','100000');
 const body={action:'generate',request:'整理知识点',id:'request-1234567890'};
 const first=handle(request('学生端','S001',body));await entered;
 const pending=await handle(request('学生端','S001',{action:'receipt',id:body.id}));
 assert.equal(pending.body.state,'pending');
 assert.ok(Number(data.get('wallet:units:S001'))<100000);
 const second=await handle(request('学生端','S001',{...body,id:'request-1234567891'}));
 assert.equal(second.status,423);
 finish(Response.json({choices:[{message:{content:JSON.stringify({name:'技能',description:'用途',instruction:'执行'})}}],
  usage:{prompt_tokens:1000,completion_tokens:500}}));
 assert.equal((await first).status,200);
 const receipt=await handle(request('学生端','S001',{action:'receipt',id:body.id}));
 assert.equal(receipt.body.state,'complete');assert.equal(receipt.body.result.points,4);
 assert.equal(data.get('wallet:units:S001'),'60000');assert.equal(data.has('skill:hold:S001'),false);
 assert.equal((await handle(request('教师端','T001',{action:'receipt',id:body.id}))).body.state,'unknown');
});
test('expired holds are returned and failed calls release reservations',async()=>{
 const {db,data}=memory(),handle=createSkillGateway({env,redis:db,fetcher:async()=>Response.json({}, {status:500})});
 await handle(request('管理端','A001',{action:'configure',config,apiKey:'secret-key'},['skills:manage']));
 data.set('wallet:units:S001','100000');
 const failed=await handle(request('学生端','S001',{action:'generate',request:'测试',id:'request-1234567890'}));
 assert.equal(failed.status,502);assert.equal(data.get('wallet:units:S001'),'100000');
 data.set('skill:hold:S001',JSON.stringify({id:'abandoned',units:5000,expires:1}));
 const status=await handle(request('学生端','S001'));
 assert.equal(status.body.balance,10.5);assert.equal(data.has('skill:hold:S001'),false);
});
test('rejects stale pricing before calling the provider',async()=>{
 const {db,data}=memory();let calls=0;
 const handle=createSkillGateway({env,redis:db,fetcher:async()=>{calls++;throw Error('unexpected')}});
 await handle(request('管理端','A001',{action:'configure',config,apiKey:'secret-key'},['skills:manage']));
 data.set('wallet:units:S001','100000');
 const quote=await handle(request('学生端','S001',{action:'quote',request:'测试'}));
 assert.equal(quote.body.revision,1);
 const stale=await handle(request('学生端','S001',{action:'generate',request:'测试',id:'request-1234567890',revision:0}));
 assert.equal(stale.status,409);assert.equal(calls,0);assert.equal(data.get('wallet:units:S001'),'100000');
});
test('protects administrator changes from stale configuration saves',async()=>{
 const {db}=memory(),handle=createSkillGateway({env,redis:db});
 const save=await handle(request('管理端','A001',{action:'configure',config,apiKey:'secret-key'},['skills:manage']));
 assert.equal(save.body.config.revision,1);
 const stale=await handle(request('管理端','A002',{action:'configure',config,revision:0},['skills:manage']));
 assert.equal(stale.status,409);
 const next=await handle(request('管理端','A002',{action:'configure',config:{...config,inputRate:'3'},revision:1},['skills:manage']));
 assert.equal(next.body.config.revision,2);assert.equal(next.body.config.hasKey,true);
 const history=await handle(request('管理端','A001',{action:'config-history'},['skills:manage']));
 assert.equal(history.body.history.length,2);assert.equal(history.body.history[0].actor,'A002');
 assert.equal(JSON.stringify(history.body).includes('secret-key'),false);
 assert.equal((await handle(request('学生端','S001',{action:'config-history'}))).status,403);
});
test('paginates usage without exposing other accounts and removes optional local keys',async()=>{
 const {db}=memory(),handle=createSkillGateway({env,redis:db});
 for(let i=0;i<19;i++)await db(['LPUSH','skill:usage:S001',JSON.stringify({id:String(i)})]);
 await db(['LPUSH','skill:usage:T001',JSON.stringify({id:'private'})]);
 const page=await handle(request('学生端','S001',{action:'usage',page:2}));
 assert.equal(page.body.total,19);assert.equal(page.body.pages,2);assert.equal(page.body.usage.length,4);
 assert.equal(JSON.stringify(page.body).includes('private'),false);
 assert.equal((await handle(request('学生端','S001',{action:'usage',page:-1}))).status,400);
 const local={...config,kind:'ollama',endpoint:'http://localhost:11434'};
 await handle(request('管理端','A001',{action:'configure',config:local,apiKey:'optional-key'},['skills:manage']));
 const cleared=await handle(request('管理端','A001',{action:'configure',config:local,revision:1,clearKey:true},['skills:manage']));
 assert.equal(cleared.body.config.hasKey,false);
 const refused=await handle(request('管理端','A001',{action:'configure',config,revision:2,clearKey:true},['skills:manage']));
 assert.equal(refused.status,400);
});

test('provider credentials survive restart, stay bound to the account and never enter responses',async()=>{
 const {db,data}=memory(),owner='A001',apiKey='synthetic-test-credential';
 const fetcher=async(url,options)=>{
  assert.equal(options.headers.Authorization,'Bearer '+apiKey);
  assert.equal(options.redirect,'error');
  if(options.method==='POST'){
   assert.equal(String(url),'https://api.openai.com/v1/chat/completions');
   assert.equal(JSON.parse(options.body).model,'demo');
   return Response.json({choices:[{message:{content:'output'}}],usage:{prompt_tokens:12,completion_tokens:8}});
  }
  assert.equal(String(url),'https://api.openai.com/v1/models');
  return Response.json({data:[{id:'demo'}]});
 };
 // Construct a new gateway for every call to exclude in-process credential caching.
 const send=async(action,payload={},sub=owner,permissions=['models:manage'])=>{
  const handle=createSkillGateway({env,db,redis:db,fetcher});
  const r=await handle(request('管理端',sub,{action:'provider-'+action,owner:sub,provider:'OpenAI',...payload},permissions));
  assert.ok(!JSON.stringify(r).includes(apiKey));
  return r;
 };
 assert.equal((await send('save',{apiKey},owner,[])).status,403);
 assert.equal((await send('save',{apiKey,provider:'other'})).status,400);
 assert.equal((await send('save',{apiKey})).status,200);
 assert.ok(!JSON.stringify([...data]).includes(apiKey));
 assert.equal((await send('status')).body.saved[0].name,'OpenAI');
 assert.deepEqual((await send('status',{},'A002')).body.saved,[]);
 assert.equal((await send('status',{owner},'A002')).status,403);
 assert.deepEqual((await send('list',{cursor:'',page:1})).body.catalog.data,[{id:'demo'}]);
 const chat={model:'demo',input:'input',system:'system',endpoint:'https://example.invalid'};
 const response=await send('chat',chat);
 assert.equal(response.body.text,'output');
 assert.equal(response.body.inputTokens,12);
 assert.equal(response.body.outputTokens,8);
 assert.equal((await send('clear')).status,200);
 assert.equal((await send('chat',chat)).status,409);
});

test('published visitor chat uses the published rates and never exposes provider credentials',async()=>{
 const {db,data}=memory();let calls=0;
 const handle=createSkillGateway({env,redis:db,fetcher:async(url,options)=>{
  calls++;assert.equal(options.headers.Authorization,'Bearer platform-secret');
  return Response.json({choices:[{message:{content:'财政学答复'}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const manager=body=>handle(request('管理端','A001',body,['models:manage','products:manage']));
 await manager({action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'platform-secret'});
 await manager({action:'platform-model-sync',models:[{id:17,provider:'OpenAI',name:'gpt-test',inputRate:'2',outputRate:'4'}]});
 const services=[{id:'service-1',version:'version-1',modelId:17,pricingMode:'product',inputRate:'3',outputRate:'6',voicePresetId:'voice-1'}];
 const body={action:'market-ai-chat',modelId:17,revision:1,id:'market-request-12345678',serviceId:'service-1',
  serviceVersion:'version-1',visitorId:'V001',context:'财政学助手',messages:[{role:'user',content:'你好'}]};
 const visitor=b=>handle(request('访客端','visitor:V001',b));
 assert.equal((await visitor({action:'platform-service-sync',services})).status,401);
 assert.equal((await manager({action:'platform-service-sync',services})).status,200);
 assert.equal((await visitor({action:'course-ai-available'})).body.managed,true);
 data.set('wallet:units:visitor:V001','100000');
 assert.equal((await visitor({...body,visitorId:'V002'})).status,403);
 assert.equal((await visitor({...body,serviceVersion:'old'})).status,409);
 const result=await visitor(body);
 assert.equal(result.status,200);assert.equal(result.body.points,6);
 assert.equal(data.get('wallet:units:visitor:V001'),'40000');
 assert.equal(JSON.stringify(result.body).includes('platform-secret'),false);
 assert.equal((await visitor(body)).body.points,6);assert.equal(calls,1);
 const student=b=>handle(request('学生端','S001',b));
 assert.equal((await student({...body,accountId:'T001'})).status,403);
 data.set('wallet:units:S001','100000');
 assert.equal((await student({...body,accountId:'S001',id:'market-student-12345678'})).body.points,6);
 assert.equal(data.get('wallet:units:S001'),'40000');
 await manager({action:'platform-service-sync',services:[]});
 assert.equal((await visitor({...body,id:'market-request-12345679'})).status,409);
});


test('Studio chooses the wire format by the registered endpoint, not the model name',async()=>{
 const actor={role:'学生端',sub:'S001',courseIds:[1],iss:env.SKILL_SESSION_ISSUER};
 for(const [endpoint,official] of [['https://api.openai.com/v1',true],['https://model.example/v1',false]]){
  const {db,data}=memory();
  const calls=[];
  const handle=createSkillGateway({env:{...env,STUDIO_BATCH_SCHEMA_MODEL_IDS:'9'},redis:db,fetcher:async(url,opts)=>{
   calls.push({url,body:JSON.parse(opts.body)});
   const quiz={ref:'D1.1',answer:'测试集',question:'最终评估使用什么数据集？',
    distractors:['训练集','验证集','候选集'],explanation:'测试集独立保留用于最终评估。'};
   return Response.json({choices:[{message:{content:JSON.stringify({questions:[quiz]})}}],usage:{prompt_tokens:500,completion_tokens:100}});
  }});
  const manager=request('管理端','A001',{action:'course-ai-configure',modelId:9,revision:0,enabled:true,
   config:{...config,endpoint,model:'gpt-5.4-mini'},apiKey:'fixture'},['models:manage']);
  assert.equal((await handle(manager)).status,200);
  data.set('wallet:units:S001','2000000');
  const plan={id:randomUUID(),modelId:9,revision:1,courseId:1,kind:'自测题',count:1,goal:'',avoidQuestion:'',
   sources:[{id:'D1',material:'教材.pdf',section:'第1页',text:'测试集独立保留用于最终评估。'}]};
  await handle.studioStep(actor,studioRequest(plan,[]),async()=>{},false,{plan});
  assert.equal(calls.length,1);
  const [{url,body}]=calls;
  assert.equal(url,endpoint+'/chat/completions');
  assert.equal(body[official?'max_completion_tokens':'max_tokens'],2048);
  assert.equal(Object.hasOwn(body,official?'max_tokens':'max_completion_tokens'),false);
  const fields=body.response_format.json_schema.schema.properties.questions.items.properties;
  assert.equal(Boolean(fields.answer.description),official);
  assert.equal(Boolean(fields.question.description),official);
 }
});

test('course quiz requires authorized course, validates questions and settles only valid generations',async()=>{
 const {db,data}=memory();let calls=0,invalid=false;
 const questions=Array.from({length:3},(_,i)=>({question:'知识点 '+i+' 的适用情境是什么？',options:['选项甲','选项乙','选项丙','选项丁'],correct:0,explanation:'依据课程原文的解释。',source:'D1',evidence:'课程原文用于解释知识点。'}));
 const handle=createSkillGateway({env,redis:db,fetcher:async(_url,options)=>{
  calls++;const body=JSON.parse(options.body);assert.equal(body.max_tokens,3072);assert.equal(body.enable_thinking,false);
  assert.ok(!('max_completion_tokens' in body));
  return Response.json({choices:[{message:{content:JSON.stringify({questions:invalid?[questions[0],questions[0],questions[2]]:questions})}}],usage:{prompt_tokens:1000,completion_tokens:500}});
 }});
 const configResult=await handle(request('管理端','A001',{action:'course-ai-configure',modelId:9,revision:0,enabled:true,config:{...config,endpoint:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen3.5-plus'},apiKey:'platform-secret'},['models:manage']));
 assert.equal(configResult.status,200);
 const signed=(ids,body)=>({method:'POST',headers:{authorization:'Bearer '+token('学生端','S001',[],ids)},body});
 const body={action:'course-ai-quiz',modelId:9,revision:1,courseId:1,id:'quiz-request-12345678',input:JSON.stringify({question:'生成课程自测题',count:3,sources:[{id:'D1',material:'教材.pdf',section:'第1页',text:'课程原文用于解释知识点。'}]})};
 data.set('wallet:units:S001','2000000');
 assert.equal((await handle(signed([],body))).status,403);
 assert.equal((await handle(signed([1],{...body,input:JSON.stringify({question:'生成',count:99,sources:[]})}))).status,400);
 assert.equal((await handle(signed([1],body))).status,200);
 const balance=data.get('wallet:units:S001');
 assert.equal((await handle(signed([1],body))).status,200);assert.equal(calls,1);
 invalid=true;
 assert.equal((await handle(signed([1],{...body,id:'quiz-request-12345679'}))).status,502);
 assert.equal(data.get('wallet:units:S001'),balance);
});
