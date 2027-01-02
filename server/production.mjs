import {schoolExecutionChannel} from './school-execution-channel.mjs';
import {sharedState,sharedReady,closeShared,requireSharedBinding} from './shared-state.mjs';
import {walletRuntime} from './wallet-transactions.mjs';
import {createWalletAutomation} from './wallet-automation.mjs';
import {meteringPool,publicationPolicy} from './conversation-runtime.mjs';
import {serveSkillGateway} from './chat-stream.mjs';
import {parseExecutionUrl,parseWebConfig,teachingWebPoolMax,conversationOptions,pilotIdentity,pilotRelease,pilotExpired,restrictedDelivery} from './deployment-config.mjs';
import {pilotRedis,executionSite,executionRelay,pilotReceiptStores,pilotStores,pilotStudioStep,verifyPilotDatabase} from './pilot-isolation.mjs';
import {readBuildMode,studioVectorAsset} from './build-profile.mjs';
import {webReadiness} from './readiness.mjs';
import {schoolLogin} from './school-login.mjs';
import {recoveryLog} from './teaching/recovery-log.ts';
import {serviceSharing} from './service-sharing.mjs';
import {createMarket} from './market.mjs';
import {communityLearning} from './community-learning.mjs';
import {communityPublications} from './community-publications.mjs';
import {serverSafety} from './content-safety.mjs';
import {createPaymentService} from './payments.mjs';
import {createOperations} from './operations.mjs';
import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {body,jsonBody} from './http-body.mjs';
import {authenticate,createSkillGateway,parseSkillGatewayBody,redisClient} from './skill-gateway.mjs';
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
export function createProductionServer({env=process.env,dist=root,redis,gateway:providedGateway,schoolMcpProvider,schoolSandboxChannel,grsai=handleGrsai,verify=verification.fetch}={}){
 const shared=sharedState(env);
 if(shared)env={...env};
 const pilot=pilotIdentity(env,{service:true});
 const deployment=pilotRelease(env),restricted=restrictedDelivery(env);
 const site=pilot&&executionSite({...pilot,key:env.PILOT_BINDING_KEY});
 if(pilot)redis??=pilotRedis(env);
 if(!redis&&env.SKILL_REDIS_URL&&env.SKILL_REDIS_TOKEN)redis=redisClient(env);
 const consumers=conversationOptions(env),poolMax=teachingWebPoolMax(env);
 const onConnect=pilot?client=>verifyPilotDatabase(env,client):undefined;
 const journal=walletRuntime(env,redis,onConnect);
 const meterPool=journal?meteringPool(env,onConnect):undefined;
 redis=journal?.client??redis;
 const execution=env.SKILL_EXECUTION_URL?parseExecutionUrl(env.SKILL_EXECUTION_URL):undefined;
 const publicOrigin=env.PLATFORM_ORIGIN?new URL(env.PLATFORM_ORIGIN).origin:'http://127.0.0.1';
 let teaching;
 const teachingWallet=env.TEACHING_DATABASE_URL&&env.SKILL_SESSION_ISSUER&&
  (redis||env.SKILL_REDIS_URL&&env.SKILL_REDIS_TOKEN)?
  {issuer:env.SKILL_SESSION_ISSUER,redis:redis??redisClient(env),allowRecovery:canRecover,meterPool}:undefined;
 const schoolRunner=schoolSandboxChannel??schoolExecutionChannel({endpoint:execution?.href,issuer:pilot?.issuer,site,
  relay:pilot&&executionRelay({...pilot,key:env.PILOT_BINDING_KEY}),bindings:env.SCHOOL_SANDBOX_BINDINGS_JSON,origin:publicOrigin,verified:()=>!pilotExpired(deployment)});
 const publicationCheck=publicationPolicy(env);
 const bootstrap=recoveryLog('teaching');
 const teachingService=()=>teaching??=import('./teaching/http.ts').then(({teachingHttp})=>
  teachingHttp(env.TEACHING_DATABASE_URL,publicOrigin,request=>authenticate(request,env),teachingWallet,publicationCheck,
   onConnect,
   gateway.conversation&&(teachingWallet||providedGateway)&&env.SKILL_SESSION_ISSUER?{issuer:env.SKILL_SESSION_ISSUER,gateway:gateway.conversation,
    interactionRealm:sharedState(env)&&env.SCHOOL_OIDC_ISSUER?JSON.stringify([env.SKILL_SESSION_ISSUER,env.SKILL_SESSION_AUDIENCE]):undefined,
    concurrency:consumers.external?0:consumers.concurrency,enabled:!restricted&&env.TEACHING_CONVERSATION_DISPATCH!=='false',
    accepting:()=>server.listening,allowed:canDeliver,market:market?.authorize}:undefined,poolMax,schoolMcpProvider,schoolRunner))
  .catch(error=>{teaching=undefined;bootstrap.failure('teaching',error);throw error});
 const teachingPool=async()=>(await teachingService()).accountingPool();
 const school=schoolLogin(env,redis,teachingPool);
 // Share only simultaneous checks. A failed binding must also stop the
 // background drains when this factory runs without the CLI entry point.
 let verifying;
 async function checkPilot(receiptsOnly=false){
  if(pilotExpired(deployment))throw Object.assign(Error('Pilot ended'),{code:'PILOT_ENDED'});
  parseWebConfig(env,await readBuildMode(dist,true));
  const pool=await teachingPool();
  if(receiptsOnly)await pilotReceiptStores(env,{pool,redis});else await pilotStores(env,{pool,redis,ready:false});
 }
 const binding=recoveryLog('pilot');
 const isolated=()=>verifying??=checkPilot().then(()=>{
  binding.success({});
  return true;
 },error=>{
  binding.failure('isolation',error);
  return false;
 }).finally(()=>{verifying=undefined});
 // Closing the HTTP listener stops claims. It does not revoke a task
 // already admitted under a valid release and a live school binding.
 async function canDeliver(){
  return (!pilot||await isolated())&&!pilotExpired(deployment);
 }
 async function canRecover(){
  return server.listening&&await canDeliver()&&server.listening;
 }
 const gateway=providedGateway??createSkillGateway({env,redis,teachingPool,accountingPool:meterPool?async()=>meterPool:teachingPool});
 const market=env.MARKET_ENABLED==='true'?createMarket({env,redis,teachingPool,origin:publicOrigin,authenticate,
  wake:async()=>(await teachingService()).recoverConversations(),models:gateway.conversation?.models,
  dispatch:!restricted&&env.TEACHING_CONVERSATION_DISPATCH!=='false',policy:publicationCheck}):undefined;
 const ready=webReadiness({env,dist,redis,teachingService,school});
 const courseChat=env.TEACHING_DATABASE_URL?async()=>(await teachingService()).chat():undefined;
 const experimentReview=env.TEACHING_DATABASE_URL?async(actor,target)=>
  (await teachingService()).experimentReview(actor,target):undefined;
 const teacherTask=env.TEACHING_DATABASE_URL?async(actor,target,launch,commit)=>(await teachingService()).teacherTask(actor,target,launch,commit):undefined;
 const assignmentReview=env.TEACHING_DATABASE_URL?async(actor,target)=>
  (await teachingService()).assignmentReview(actor,target):undefined;
 const enableStudio=env.STUDIO_BATCH_ENABLED==='true';
 if(enableStudio&&(!teachingWallet||!gateway.studioStep))throw Error('Studio 后台生成需要教学数据库、平台会话和积分网关。');
 const studioStep=pilot&&enableStudio?pilotStudioStep(isolated,gateway.studioStep):gateway.studioStep;
 const studio=async()=>{
  const service=await teachingService();
  if(!server.listening)throw Error('Teaching service closed');
  return service.studio(teachingWallet.issuer,studioStep,Boolean(env.STUDIO_BATCH_REVIEW_MODEL_IDS?.trim()));
 };
 const studioBatch=enableStudio?async(actor,b,watch)=>(await studio()).handle(actor,b,watch):undefined;
 const ops=createOperations(env);
 const voiceConfig=createVoiceConfigStore(env),voices=createAvatarVoiceService({env,redis,teachingPool,configStore:voiceConfig});
 const grants=journal&&createWalletAutomation({env,redis,teachingPool});
 const accountCredits=createAccountCredits({env,redis,teachingPool,automation:grants});
 const automation=createCreditAutomationService({env});
 let payments;const paymentService=()=>payments??=createPaymentService({env,redis,visitorActor:market?.visitorActor}).catch(error=>{payments=undefined;throw error});
 const shareLimits=new Map();
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url||'/',publicOrigin);
   if(url.pathname==='/healthz'||url.pathname==='/readyz'){
    if(deployment)res.setHeader('x-pilot-release',deployment.tag);
    if(deployment?.deliveryId)res.setHeader('x-pilot-delivery',deployment.deliveryId);
    if(deployment?.endsAt)res.setHeader('x-pilot-ends-at',deployment.endsAt);
    if(!['GET','HEAD'].includes(req.method)){
     res.setHeader('Allow','GET, HEAD');
     return json(res,405,{error:'请求方式无效'});
    }
    const ok=url.pathname==='/healthz'||!pilotExpired(deployment)&&await ready()&&await sharedReady(env,env.TEACHING_DATABASE_URL&&!shared?await teachingPool():undefined);
    return json(res,ok?200:503,{status:ok?'ok':'unavailable'});
   }
   if(pilot){
    if(pilotExpired(deployment))return json(res,503,{error:'试点已到期，请联系学校管理员。'});
    if(req.headers.host!==new URL(publicOrigin).host||req.headers.origin&&req.headers.origin!==publicOrigin)
     return json(res,403,{error:'试点站点来源不匹配。'});
    if(url.pathname.startsWith('/api/')){
     // This exception is only for immutable local terminal receipts, never an action,
     // file download, request lookup that contacts a worker, or broad path prefix.
     const history=req.method==='GET'&&url.pathname==='/api/teaching/v1/school-sandbox/history'&&!url.search;
     const bound=history?await checkPilot(true).then(()=>true,()=>false):await isolated();
     if(!bound)return json(res,503,{error:'试点隔离校验未通过。'});
    }
    if(url.pathname.startsWith('/api/learning-execution/'))return json(res,403,{error:'校园站点请从已登录的沙盒入口访问。'});
   }
   if(req.method==='GET'&&url.pathname==='/api/community-publications'&&
    (url.searchParams.get('view')==='public'||url.searchParams.has('comments')))return await dispatch(req,res,url);
   if(market&&['/api/market/public','/api/market/visitor','/api/market/payments'].includes(url.pathname))return await dispatch(req,res,url);
   if(school&&url.pathname.startsWith('/api/')){
    // Independent machine endpoints keep their own credential contracts.
    if(market&&url.pathname.startsWith('/api/v1/')||
       ['/api/learning-source-registry','/api/credit-automation','/api/payments/notify/alipay','/api/payments/notify/wechat'].includes(url.pathname)){
     delete req.headers.cookie;
    }else return await school.handle(req,res,url,json,()=>dispatch(req,res,url));
   }
   return await dispatch(req,res,url);
  }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'服务暂不可用'});else res.destroy()}
 });
 async function dispatch(req,res,url){
   if(market&&(url.pathname.startsWith('/api/market')||url.pathname.startsWith('/api/v1/'))){
    if(await market.handle(req,res,url,json))return;
   }
   if(url.pathname.startsWith('/api/teaching/v1/')){
    if(!env.TEACHING_DATABASE_URL)return json(res,503,{error:'尚未配置远程教学服务。'});
    return await (await teachingService()).handle(req,res);
   }
   if(url.pathname==='/api/service-sharing'){
    if(market||shared)return json(res,410,{error:'旧版分享已停用，请使用经审核的版本链接。'});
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
    const b=await jsonBody(req,url.pathname);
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
    const parsed=req.method==='POST'?await jsonBody(req,url.pathname):undefined;
    return json(res,200,await accountCredits(req,parsed));
   }
   if(url.pathname.startsWith('/api/payments')||market&&url.pathname==='/api/market/payments'){
    const service=await paymentService();if(!service)return json(res,503,{error:'支付服务尚未配置'});
    const raw=await body(req,url.pathname),result=await service.handle({method:req.method,path:url.pathname,headers:req.headers,request:req,raw:raw.toString('utf8')});
    if(result.text!==undefined){res.writeHead(result.status,{'Content-Type':result.type+'; charset=utf-8','Cache-Control':'no-store'});return res.end(result.text)}
    return json(res,result.status,result.data);
   }
   if(url.pathname==='/api/operations')return await ops.handle(req,res,json);
   if(url.pathname==='/api/learning-source-registry'){
    if(req.method!=='POST')return json(res,405,{error:'请求方式无效'});
    if(req.headers.origin)return json(res,403,{error:'仅允许可信服务调用。'});
    const parsed=await jsonBody(req,url.pathname);
    return json(res,200,{result:await communityLearning(env).registry(req,parsed)});
   }
   if(url.pathname==='/api/community-learning'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    const service=communityLearning(env),actor=service.authorize(req);
    if(req.headers['x-community-actor']&&req.headers['x-community-actor']!==actor.sub)return json(res,403,{error:'服务端会话与当前账号不一致。'});
    service.initialize();
    if(req.method==='GET'){
     const kind=url.searchParams.get('view'),course=Number(url.searchParams.get('course'));
     return json(res,200,{...await service.view(actor,kind,course),actorId:actor.sub});
    }
    const parsed=await jsonBody(req,url.pathname);
    if(parsed?.action==='favorite')communityPublications(env).initialize();
    return json(res,200,{actorId:actor.sub,result:await service.execute(actor,parsed,key=>communityPublications(env).isVisible(key))});
   }
   if(url.pathname==='/api/community-publications'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    const service=communityPublications(env);
    if(req.method==='GET'){
     const work=url.searchParams.get('comments');
     if(work!==null)return json(res,200,{comments:await service.comments(work)});
     const view=url.searchParams.get('view')||'public';
     const actor=view==='public'?undefined:service.authorize(req);
     return json(res,200,{works:await service.list(view,actor),...(actor?{actorId:actor.sub}:{})});
    }
    const actor=service.authorize(req);if(req.headers['x-community-actor']&&req.headers['x-community-actor']!==actor.sub)return json(res,403,{error:'服务端会话与当前账号不一致。'});
    const parsed=await jsonBody(req,url.pathname);
    return json(res,200,{result:await service.execute(actor,parsed)});
   }
   if(url.pathname==='/api/content-safety'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    const safety=serverSafety(env),actor=await safety.authorize(req);
    if(req.method==='GET'){const v=url.searchParams.get('version');if(v!==null&&(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v))))return json(res,400,{error:'版本编号无效'});return json(res,200,{...await safety.state(),...(v!==null?{snapshot:await safety.readVersion(Number(v))}:{})})}
    const parsed=await jsonBody(req,url.pathname);
    await safety.save(actor,parsed);return json(res,200,await safety.state());
   }
   if(url.pathname==='/api/voice-management'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    const actor=voiceConfig.authorize(req);
    if(req.method==='GET')return json(res,200,{config:voiceConfig.publicConfig(await voiceConfig.read()),history:await voiceConfig.history(),privateCount:await voiceConfig.privateCount()});
    const b=await jsonBody(req,url.pathname);
    if(b?.action==='save'){
     await voices.validateModel(actor,b);
     return json(res,200,{config:await voiceConfig.save(actor,b),history:await voiceConfig.history()});
    }
    if(b?.action==='test')return json(res,200,await voices.testPreset(b.id,actor));
    if(b?.action==='test-draft')return json(res,200,await voices.testDraft(actor,b));
    if(b?.action==='catalog')return json(res,200,await voices.availablePresets());
    return json(res,400,{error:'操作无效'});
   }
   if(url.pathname==='/api/avatar-voice'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    const parsed=req.method==='POST'?await jsonBody(req,url.pathname):undefined;
    return json(res,200,await voices.handle(req,parsed));
   }
   const classify=ops.observe(url.pathname,res);
   if(url.pathname==='/api/credit-automation'){
    if(!automation)return json(res,503,{error:'自动调度服务尚未配置'});
    const result=await automation.handle(req);return json(res,result.status,result.data);
   }
   if(url.pathname==='/api/skill-gateway'){
    const parsed=parseSkillGatewayBody(await body(req,url.pathname));
    return await serveSkillGateway(gateway,{method:req.method,headers:req.headers,body:parsed,onModel:classify,courseChat,experimentReview,assignmentReview,teacherTask,studioBatch,isClosing:()=>!server.listening},res);
   }
   if(url.pathname.startsWith('/api/learning-execution/')){
    if(!execution)return json(res,503,{error:'执行服务尚未配置'});
    const upstream=http.request(execution,{path:req.url,method:req.method,
     headers:{...req.headers,host:new URL(publicOrigin).host,...(pilot?{'x-pilot-site':site}:{})},timeout:15000},response=>{
      res.writeHead(response.statusCode||502,response.headers);response.pipe(res);
     });
    upstream.on('timeout',()=>upstream.destroy(Error('timeout')));
    upstream.on('error',()=>{if(!res.headersSent)json(res,502,{error:'执行服务不可用'});else res.destroy()});
    req.pipe(upstream);return;
   }
   if(url.pathname==='/api/grsai'||url.pathname==='/api/verification'){
    const raw=await body(req,url.pathname),request=new Request(publicOrigin+url.pathname,{method:req.method,headers:req.headers,
     ...(!['GET','HEAD','OPTIONS'].includes(req.method)?{body:raw}:{})});
    const response=await (url.pathname==='/api/grsai'?grsai(request,{env}):verify(request));
    res.writeHead(response.status,Object.fromEntries(response.headers));return res.end(Buffer.from(await response.arrayBuffer()));
   }
   if(url.pathname.startsWith('/api/'))return json(res,404,{error:'接口不存在'});
   if(!['GET','HEAD'].includes(req.method))return json(res,405,{error:'请求方式无效'});
   let decoded;try{decoded=decodeURIComponent(url.pathname)}catch{return json(res,400,{error:'路径无效'})}
   const base=resolve(dist);
   const resource=appEntry(url.pathname)||decoded==='/admin/'?'/index.html':decoded;
   const file=resolve(base,'.'+resource);
   if(!file.startsWith(base+sep)||decoded.includes('\\')||decoded.includes('\0'))return json(res,403,{error:'路径无效'});
   if(restricted&&studioVectorAsset(file.slice(base.length+1)))return json(res,404,{error:'文件不存在'});
   let info;try{info=await stat(file)}catch{return json(res,404,{error:'文件不存在'})}
   if(!info.isFile())return json(res,404,{error:'文件不存在'});
   let content=await readFile(file);
   if((school||market)&&file===resolve(base,'index.html')){
    const meta=(school?'<meta name="school-login" content="oidc">':'')+
     (market?'<meta name="service-market" content="enabled">':'')+
     (market&&env.PAYMENT_STORE==='postgres'?'<meta name="market-payments" content="enabled">':'');
    content=Buffer.from(content.toString('utf8').replace('<head>','<head>'+meta));
    res.setHeader('Referrer-Policy','no-referrer');
   }
   res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff',
    'Cache-Control':decoded.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache'});
   res.end(req.method==='HEAD'?undefined:content);
 }
 // Each drain owns its single-flight promise and records failures at the
 // dependency boundary. Keep independent recoveries running during outages.
 const recoverTeaching=async()=>{
  if(!env.TEACHING_DATABASE_URL||!await canRecover())return;
  market?.recover();
  if(teachingWallet||providedGateway?.conversation)
   await teachingService().then(service=>service.recoverConversations()).catch(()=>{});
  if(!teachingWallet)return;
  void Promise.allSettled([
   courseChat().then(service=>service.drain()),
   teachingService().then(service=>service.recoverRewards()),
   teachingService().then(service=>service.recoverAccounting()),
   enableStudio&&studio().then(service=>service.monitor())
  ]);
 };
 const walletLog=recoveryLog('wallet'),paymentLog=recoveryLog('payments');
 let reconciling;
 async function drainWallet(){
  if(!await canRecover()||restricted)return;
  if(journal){
   const {checked,pending}=await journal.client.recover();
   walletLog.success({processed:checked-pending,pending});
  }
  if(!server.listening)return;
  // Wait for both even on failure. The shutdown hook must not close SQLite
  // or the wallet pool while the other recovery still owns its connection.
  await Promise.allSettled([
   grants?.recover().catch(error=>walletLog.failure('wallet',error)),
   (env.PAYMENT_DB||env.PAYMENT_STORE==='postgres')&&paymentService().then(async service=>{
    if(service)paymentLog.success(await service.recover());
   }).catch(error=>paymentLog.failure('orders',error))
  ]);
 }
 function recoverWallet(){
  return reconciling??=drainWallet().catch(error=>walletLog.failure('wallet',error)).finally(()=>{reconciling=undefined});
 }
 server.once('listening',recoverWallet);
 server.once('listening',recoverTeaching);
 const timer=setInterval(()=>{ops.collect().catch(()=>{});recoverWallet();recoverTeaching()},60000);
 server.teachingClosed=new Promise(resolve=>server.once('close',()=>{
  school?.close();
  resolve((async()=>{
   await Promise.all([reconciling,teaching?.then(service=>service.drainConversations())
    .catch(()=>console.error('Conversation drain failed'))]);
   await market?.close();
   serviceSharing(env).close();
   await payments?.then(p=>p?.close()).catch(()=>{});
   await teaching?.then(service=>service.close()).catch(()=>console.error('Teaching shutdown failed'));
   if(!providedGateway)await gateway.close().catch(()=>console.error('Skill gateway shutdown failed'));
   await meterPool?.end();
   await journal?.close();
   await closeShared(env);
  })());
 }));
 timer.unref();server.once('close',()=>clearInterval(timer));
 server.on('listening',()=>automation?.start());
 server.on('close',()=>{automation?.stop();voices.close();voiceConfig.close()});
 return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {host,port}=parseWebConfig(process.env,await readBuildMode(root,process.env.PILOT_ISOLATION==='true'));
 await pilotStores(process.env,{startup:true});
 await requireSharedBinding(process.env);
 const server=createProductionServer().listen(port,host,()=>console.log('平台服务已监听 '+host+':'+port));
 for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{
  if(server.listening)server.close();
  void server.teachingClosed.catch(()=>{console.error('Platform shutdown failed');process.exitCode=1});
 });
}
