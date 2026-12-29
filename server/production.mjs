import {serveSkillGateway} from './chat-stream.mjs';
import {serviceSharing} from './service-sharing.mjs';
import {communityLearning} from './community-learning.mjs';
import {communityPublications} from './community-publications.mjs';
import {serverSafety} from './content-safety.mjs';
import {matchSafety} from '../src/safety-engine.mjs';
import {createPaymentService} from './payments.mjs';
import {createOperations} from './operations.mjs';
import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {authenticate,createSkillGateway,maxSkillGatewayBytes,parseSkillGatewayBody,redisClient} from './skill-gateway.mjs';
import {handleGrsai} from './grsai-proxy.mjs';
import {createCreditAutomationService} from './credit-automation.mjs';
import {createAvatarVoiceService} from './avatar-voice.mjs';
import {createAccountCredits} from './account-credits.mjs';
import {createVoiceConfigStore} from './voice-config.mjs';
import verification from '../api/verification.mjs';

const root=fileURLToPath(new URL('../dist/',import.meta.url));
// Only client navigation routes share the entry document. Unknown API
// routes, missing chunks and other files must retain their own status.
function appEntry(path){
 return path==='/'||
  /^\/(?:student|teacher|admin)(?:\/[a-z][a-z0-9-]*)?\/?$/.test(path)||
  /^\/login(?:\/(?:student|teacher|admin))?\/?$/.test(path)||
  /^\/visitor(?:\/(?:works|chats|records|account))?\/?$/.test(path)||
  /^\/teaching(?:\/courses\/[1-9]\d*(?:\/[a-z][a-z0-9-]*)?)?\/?$/.test(path)||
  /^\/avatar\/[^/]+\/[1-9]\d*\/?$/.test(path)||
  /^\/service\/(?:[^/.]+|service(?:%3A|:)[^/]+(?:%3A|:)\d+)\/?$/i.test(path);
}
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg',
 '.jpeg':'image/jpeg','.webp':'image/webp','.wasm':'application/wasm','.woff2':'font/woff2','.ico':'image/x-icon','.pdf':'application/pdf'};
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))};
async function body(req,limit=65536){
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size>limit)throw Object.assign(Error('请求过大'),{status:413});chunks.push(chunk)}
 return Buffer.concat(chunks);
}
export function createProductionServer({env=process.env,dist=root,redis,gateway:providedGateway,grsai=handleGrsai,verify=verification.fetch}={}){
 const gateway=providedGateway??createSkillGateway({env,redis,studioDocumentsReady:async()=>
  (await teachingService()).studioDocumentsReady()});
 let execution;
 if(env.SKILL_EXECUTION_URL){
  const u=new URL(env.SKILL_EXECUTION_URL);
  if(u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)
   throw Error('执行服务地址必须为本机 HTTP 根地址');
  execution=u;
 }
 const publicOrigin=env.PLATFORM_ORIGIN?new URL(env.PLATFORM_ORIGIN).origin:'http://127.0.0.1';
 let teaching;
 const teachingWallet=env.TEACHING_DATABASE_URL&&env.SKILL_SESSION_ISSUER&&
  (redis||env.SKILL_REDIS_URL&&env.SKILL_REDIS_TOKEN)?
  {issuer:env.SKILL_SESSION_ISSUER,redis:redis??redisClient(env)}:undefined;
 // Only identical publication rules may reuse catalog verdicts. Never cache
 // account or library grants, or the text being reviewed.
 let libraryPolicy;
 const publicationCheck=env.CONTENT_SAFETY_DB?()=>{
  const snapshot=serverSafety(env).read(),scope='公开发布';
  const rules=snapshot.rules.filter(rule=>rule.enabled&&rule.scope===scope);
  if(!rules.length||!snapshot.policies[scope].enabled)return;
  const key=JSON.stringify([snapshot.policies[scope],rules]);
  if(libraryPolicy?.key!==key){
   const check=text=>matchSafety(rules,snapshot.policies,text,scope).blocked;
   libraryPolicy={key,check:Object.assign(check,{cacheKey:{}})};
  }
  return libraryPolicy.check;
 }:undefined;
 const teachingService=()=>teaching??=import('./teaching/http.ts').then(({teachingHttp})=>
  teachingHttp(env.TEACHING_DATABASE_URL,publicOrigin,request=>authenticate(request,env),teachingWallet,publicationCheck));
 let chat;
 const courseChat=env.TEACHING_DATABASE_URL?async()=>chat??=(await teachingService()).chat(
  env.SKILL_SESSION_ISSUER,redis??redisClient(env)):undefined;
 const experimentReview=env.TEACHING_DATABASE_URL?async(actor,target)=>
  (await teachingService()).experimentReview(actor,target):undefined;
 const assignmentReview=env.TEACHING_DATABASE_URL?async(actor,target)=>
  (await teachingService()).assignmentReview(actor,target):undefined;
 const enableStudio=env.STUDIO_BATCH_ENABLED==='true';
 if(enableStudio&&(!teachingWallet||!gateway.studioStep))throw Error('Studio 后台生成需要教学数据库、平台会话和积分网关。');
 const studio=async()=> (await teachingService()).studio(teachingWallet.issuer,gateway.studioStep,
  Boolean(env.STUDIO_BATCH_REVIEW_MODEL_IDS?.trim()));
 const studioBatch=enableStudio?async(actor,b,watch)=>(await studio()).handle(actor,b,watch):undefined;
 const ops=createOperations(env);
 const voiceConfig=createVoiceConfigStore(env),voices=createAvatarVoiceService({env,configStore:voiceConfig});
 const accountCredits=createAccountCredits({env});
 const automation=createCreditAutomationService({env});
 let payments;const paymentService=()=>payments??=createPaymentService({env});
 const shareLimits=new Map();
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url||'/',publicOrigin);
   if(url.pathname.startsWith('/api/teaching/v1/')){
    if(!env.TEACHING_DATABASE_URL)return json(res,503,{error:'尚未配置远程教学服务。'});
    return await (await teachingService()).handle(req,res);
   }
   if(url.pathname==='/api/service-sharing'){
    const svc=serviceSharing(env),view=url.searchParams.get('view');
    if(req.method==='GET'&&view==='status')return json(res,200,{configured:svc.configured()});
    if(!svc.configured())return json(res,503,{error:'服务端分享尚未配置。'});
    if(req.headers.origin&&req.headers.origin!==publicOrigin)return json(res,403,{error:'请求来源无效。'});
    if(req.method==='GET'){
     if(view==='public'){const item=svc.publicItem(url.searchParams.get('key'));return item?json(res,200,{item}):json(res,404,{error:'服务已下架。'})}
     const actor=svc.authorize(req);
     return json(res,200,{actorId:actor.sub,rows:svc.list(actor,view==='review')});
    }
    if(req.method!=='POST')return json(res,405,{error:'请求方式无效。'});
    let b;try{b=JSON.parse((await body(req,256*1024)).toString('utf8'))}catch(e){if(e.status)throw e;return json(res,400,{error:'JSON 无效。'})}
    if(b.action==='visit'||b.action==='lead'){
     if(!req.headers.origin&&!req.headers.authorization)return json(res,403,{error:'请求来源无效。'});
     const remote=req.socket.remoteAddress||'unknown',now=Date.now(),bucket=shareLimits.get(remote);
     if(!bucket||now-bucket.start>60000)shareLimits.set(remote,{start:now,count:1});
     else if(++bucket.count>60)return json(res,429,{error:'请求过于频繁。'});
     if(shareLimits.size>10000)for(const [k,v] of shareLimits)if(now-v.start>60000)shareLimits.delete(k);
     if(b.action==='visit'){
      let actor;try{actor=svc.authorize(req)}catch{}
      return json(res,200,svc.visit(b.key,b.event,actor));
     }
     let actor;try{actor=svc.authorize(req)}catch{}
     return json(res,200,svc.lead(b.key,b,actor));
    }
    const actor=svc.authorize(req);return json(res,200,{actorId:actor.sub,result:svc.execute(actor,b)});
   }
   if(url.pathname==='/api/account-credits'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效。'});
    let parsed;if(req.method==='POST'){try{parsed=JSON.parse((await body(req,256*1024)).toString('utf8'))}catch{return json(res,400,{error:'JSON 无效。'})}}
    return json(res,200,await accountCredits(req,parsed));
   }
   if(url.pathname.startsWith('/api/payments')){
    const service=await paymentService();if(!service)return json(res,503,{error:'支付服务尚未配置'});
    const raw=await body(req),result=await service.handle({method:req.method,path:url.pathname,headers:req.headers,raw:raw.toString('utf8')});
    if(result.text!==undefined){res.writeHead(result.status,{'Content-Type':result.type+'; charset=utf-8','Cache-Control':'no-store'});return res.end(result.text)}
    return json(res,result.status,result.data);
   }
   if(url.pathname==='/api/operations')return await ops.handle(req,res,json);
   if(url.pathname==='/api/learning-source-registry'){
    if(req.method!=='POST')return json(res,405,{error:'请求方式无效'});
    if(req.headers.origin)return json(res,403,{error:'仅允许可信服务调用。'});
    let parsed;try{parsed=JSON.parse((await body(req,1024*1024)).toString('utf8'))}catch(e){if(e.status)throw e;return json(res,400,{error:'JSON 无效'})}
    return json(res,200,{result:communityLearning(env).registry(req,parsed)});
   }
   if(url.pathname==='/api/community-learning'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    const service=communityLearning(env),actor=service.authorize(req);
    if(req.headers['x-community-actor']&&req.headers['x-community-actor']!==actor.sub)return json(res,403,{error:'服务端会话与当前账号不一致。'});
    service.initialize();
    if(req.method==='GET'){
     const kind=url.searchParams.get('view'),course=Number(url.searchParams.get('course'));
     return json(res,200,{...service.view(actor,kind,course),actorId:actor.sub});
    }
    let parsed;try{parsed=JSON.parse((await body(req,1024*1024)).toString('utf8'))}catch(e){if(e.status)throw e;return json(res,400,{error:'JSON 无效'})}
    if(parsed?.action==='favorite')communityPublications(env).initialize();
    return json(res,200,{actorId:actor.sub,result:service.execute(actor,parsed,key=>communityPublications(env).isVisible(key))});
   }
   if(url.pathname==='/api/community-publications'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    const service=communityPublications(env);
    if(req.method==='GET'){
     const work=url.searchParams.get('comments');
     if(work!==null)return json(res,200,{comments:service.comments(work)});
     const view=url.searchParams.get('view')||'public';
     const actor=view==='public'?undefined:service.authorize(req);
     return json(res,200,{works:service.list(view,actor),...(actor?{actorId:actor.sub}:{})});
    }
    const actor=service.authorize(req);if(req.headers['x-community-actor']&&req.headers['x-community-actor']!==actor.sub)return json(res,403,{error:'服务端会话与当前账号不一致。'});let parsed;
    try{parsed=JSON.parse((await body(req,512*1024)).toString('utf8'))}catch(e){if(e.status)throw e;return json(res,400,{error:'JSON 无效'})}
    return json(res,200,{result:service.execute(actor,parsed)});
   }
   if(url.pathname==='/api/content-safety'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    const safety=serverSafety(env),actor=safety.authorize(req);
    if(req.method==='GET'){const v=url.searchParams.get('version');if(v!==null&&(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v))))return json(res,400,{error:'版本编号无效'});return json(res,200,{versions:safety.versions(),current:safety.read(),...(v!==null?{snapshot:safety.readVersion(Number(v))}:{})})}
    let parsed;try{parsed=JSON.parse((await body(req,2*1024*1024)).toString('utf8'))}catch{return json(res,400,{error:'JSON 无效'})}
    const current=safety.save(actor,parsed);return json(res,200,{versions:safety.versions(),current});
   }
   if(url.pathname==='/api/voice-management'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    voiceConfig.authorize(req);
    if(req.method==='GET')return json(res,200,{config:voiceConfig.publicConfig(voiceConfig.read()),history:voiceConfig.history(),privateCount:voiceConfig.privateCount()});
    let b;try{b=JSON.parse((await body(req)).toString('utf8'))}catch{return json(res,400,{error:'JSON 无效'})}
if(b?.action==='save'){
 const actor=voiceConfig.authorize(req);await voices.validateModel(actor,b);
 return json(res,200,{config:voiceConfig.save(actor,b),history:voiceConfig.history()});
}
    if(b?.action==='test')return json(res,200,await voices.testPreset(b.id));
    if(b?.action==='test-draft')return json(res,200,await voices.testDraft(voiceConfig.authorize(req),b));
    if(b?.action==='catalog')return json(res,200,await voices.availablePresets());
    return json(res,400,{error:'操作无效'});
   }
   if(url.pathname==='/api/avatar-voice'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    let parsed;
    if(req.method==='POST'){
     const raw=await body(req,4*1024*1024+32768);
     try{parsed=JSON.parse(raw.toString('utf8'))}catch{return json(res,400,{error:'JSON 无效'})}
    }
    return json(res,200,await voices.handle(req,parsed));
   }
   const classify=ops.observe(url.pathname,res);
   if(url.pathname==='/healthz')return json(res,200,{status:'ok'});
   if(url.pathname==='/api/credit-automation'){
    if(!automation)return json(res,503,{error:'自动调度服务尚未配置'});
    const result=await automation.handle(req);return json(res,result.status,result.data);
   }
   if(url.pathname==='/api/skill-gateway'){
    const parsed=parseSkillGatewayBody(await body(req,maxSkillGatewayBytes));
    return await serveSkillGateway(gateway,{method:req.method,headers:req.headers,body:parsed,onModel:classify,courseChat,experimentReview,assignmentReview,studioBatch,isClosing:()=>!server.listening},res);
   }
   if(url.pathname.startsWith('/api/learning-execution/')){
    if(!execution)return json(res,503,{error:'执行服务尚未配置'});
    const upstream=http.request({hostname:execution.hostname,port:execution.port||80,path:req.url,method:req.method,
     headers:{...req.headers,host:new URL(publicOrigin).host},timeout:15000},response=>{
      res.writeHead(response.statusCode||502,response.headers);response.pipe(res);
     });
    upstream.on('timeout',()=>upstream.destroy(Error('timeout')));
    upstream.on('error',()=>{if(!res.headersSent)json(res,502,{error:'执行服务不可用'});else res.destroy()});
    req.pipe(upstream);return;
   }
   if(url.pathname==='/api/grsai'||url.pathname==='/api/verification'){
    const raw=await body(req),request=new Request(publicOrigin+url.pathname,{method:req.method,headers:req.headers,
     ...(!['GET','HEAD','OPTIONS'].includes(req.method)?{body:raw}:{})});
    const response=await (url.pathname==='/api/grsai'?grsai(request,{env}):verify(request));
    res.writeHead(response.status,Object.fromEntries(response.headers));return res.end(Buffer.from(await response.arrayBuffer()));
   }
   if(url.pathname.startsWith('/api/'))return json(res,404,{error:'接口不存在'});
   if(!['GET','HEAD'].includes(req.method))return json(res,405,{error:'请求方式无效'});
   let decoded;try{decoded=decodeURIComponent(url.pathname)}catch{return json(res,400,{error:'路径无效'})}
   const base=resolve(dist),file=resolve(base,'.'+(appEntry(url.pathname)?'/index.html':decoded));
   if(!file.startsWith(base+sep)||decoded.includes('\\')||decoded.includes('\0'))return json(res,403,{error:'路径无效'});
   let info;try{info=await stat(file)}catch{return json(res,404,{error:'文件不存在'})}
   if(!info.isFile())return json(res,404,{error:'文件不存在'});
   const content=await readFile(file);
   res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff',
    'Cache-Control':decoded.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache'});
   res.end(req.method==='HEAD'?undefined:content);
  }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'服务暂不可用'});else res.destroy()}
 });
 const recoverTeaching=()=>{
  if(!teachingWallet)return;
  courseChat().then(service=>service.drain()).catch(()=>console.error('Course answer recovery unavailable'));
  teachingService().then(service=>service.recoverRewards()).catch(()=>console.error('Experiment reward recovery unavailable'));
 };
 server.once('listening',recoverTeaching);
 if(!providedGateway)server.once('close',()=>gateway.close().catch(()=>console.error('Skill gateway shutdown failed')));
 // A transient connection failure on startup must not strand already
 // admitted batches until a browser happens to visit the application.
 const recoverStudio=()=>{
  if(enableStudio)studio().catch(()=>console.error('Studio worker unavailable'));
 };
 server.once('listening',recoverStudio);
 const timer=setInterval(()=>{ops.collect().catch(()=>{});recoverTeaching();recoverStudio()},60000);
 server.teachingClosed=new Promise(resolve=>server.once('close',()=>{
  resolve(teaching?.then(service=>service.close()).catch(()=>console.error('Teaching shutdown failed')));
 }));
 timer.unref();server.once('close',()=>clearInterval(timer));
 server.on('listening',()=>automation?.start());
 server.on('close',()=>{automation?.stop();voices.close();voiceConfig.close();serviceSharing(env).close();payments?.then(p=>p?.close()).catch(()=>{})});
 return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||4310);
 if(!process.env.PLATFORM_ORIGIN)throw Error('请配置 PLATFORM_ORIGIN');
 createProductionServer().listen(port,host,()=>console.log('平台服务已监听 '+host+':'+port));
}
