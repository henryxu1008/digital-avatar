import {createHash} from 'node:crypto';
import {createPublicationCopies} from './publication-copies.mjs';
import {restrictedDelivery,sharedState} from './deployment-config.mjs';
import {createMarketGateway} from './market-gateway.mjs';
import {createMarketVisitors} from './market-visitors.mjs';
import {marketRequest} from './teaching/market.ts';
import {awardScript} from './wallet-scripts.mjs';
import {digest} from './teaching/digest.ts';
import {recoverSettlements,settlementCommand,settlementOperator} from './teaching/market-settlements.ts';
import {marketBalance} from './market-balance.mjs';
import {verifyVisitor} from './teaching/market-operations.ts';
import {marketActor} from './teaching/market-actor.ts';
import {findProduct,workerAccess} from './teaching/market-calls.ts';
import {live,product} from './teaching/market-policy.ts';
import {recoverPublications,repairCopies} from './teaching/market-publication.ts';
import {recoverMarketOperations} from './teaching/market-operations.ts';
import {fail} from './teaching/context.ts';
import {inTransaction} from './teaching/db.ts';
import {jsonBody} from './http-body.mjs';

const project=`
local prior=redis.call('GET',KEYS[1])
if prior then
 if prior==ARGV[1] then return 1 end
 local a=cjson.decode(prior)
 local b=cjson.decode(ARGV[1])
 if a.revision>=b.revision or a.version>b.version or (not a.active and b.active and a.version==b.version) then return 0 end
end
redis.call('SET',KEYS[1],ARGV[1])
return 1`;

export function publicationTargets(env,redis,local){
 const scope='market:v1:'+createHash('sha256').update(env.SKILL_SESSION_ISSUER).digest('hex')+':';
 const key=(target,v)=>scope+target+':'+v.id;
 const persisted=target=>target!=='pricing'&&(sharedState(env)||!!env.SERVICE_SHARING_DB);
 function encode(v){
  const {id,version,revision,active,digest,modelId,inputRate,outputRate}=v;
  return JSON.stringify({id,version,revision,active,digest,...active?{modelId,inputRate,outputRate}:{}});
 }
 return {
  usesClient:sharedState(env),
  async deliver(target,v,c){
   if(persisted(target))return local.deliver(target,v,c);
   if(!Number(await redis(['EVAL',project,1,key(target,v),encode(v)])))fail(409,'发布副本已更新。');
  },
  async verify(target,v,c){
   if(persisted(target))return local.verify(target,v,c);
   return await redis(['GET',key(target,v)])===encode(v);
  }
 };
}

export function createMarket({env,redis,teachingPool,wake,models,policy,dispatch,origin,authenticate}){
 const issuer=env.SKILL_SESSION_ISSUER;
 if(!issuer||!redis||!env.TEACHING_DATABASE_URL||!models)throw Error('服务市场需要教学数据库、站点标识、模型网关和积分账本。');
 const commissionRate=Number(env.MARKET_COMMISSION_RATE??20);
 if(!Number.isFinite(commissionRate)||commissionRate<0||commissionRate>100||
   Number(commissionRate.toFixed(2))!==commissionRate||env.MARKET_COMMISSION_RATE?.trim()==='')
  throw Error('请检查平台佣金比例。');
 const local=createPublicationCopies(env),copies=publicationTargets(env,redis,local);
 const visitors=createMarketVisitors({env,teachingPool});
 const open=createMarketGateway({env,market,copies:local,async detail(c,actor,id,version){
  const p=await findProduct(c,issuer,id,version);
  await live(c,actor,p,config);
  return {item:product(p)};
 }});
 const settlementEnabled=env.MARKET_SETTLEMENT_ENABLED==='true'&&!restrictedDelivery(env)&&
  env.MARKET_PAUSED!=='true'&&typeof redis.recover==='function';
 const config={issuer,settlementEnabled,oidc:!!env.SCHOOL_OIDC_ISSUER,paused:env.MARKET_PAUSED==='true',
  open:sharedState(env)||!!env.SERVICE_SHARING_DB,dispatch,models,policy,commissionRate,
  commissionVersion:'market-'+commissionRate.toFixed(2).replace('.','-'),copies,authorized:open.authorized};
 async function market(actor,body,access){
  const pool=await teachingPool();
  if(!body||typeof body.action!=='string')fail(400,'缺少市场操作。');
  if(body.action.startsWith('settlement-')){
   if(access)fail(403,'开放平台不可操作绩效发放。');
   return settlementCommand(pool,actor,body,{issuer,enabled:settlementEnabled,oidc:config.oidc,
    async post(id,accountId,units){
     const actor=settlementOperator,note='服务绩效结算';
     const fingerprint=digest([actor,'grant',[accountId],units,note]);
     const entry={id,actor,accountId,units,kind:'grant',note,time:new Date().toISOString()};
     const result=await redis(['EVAL',awardScript,3,'account:grant:'+actor+':'+id,'wallet:units:'+accountId,
      'account:ledger:'+accountId,fingerprint,units,JSON.stringify(entry)]);
     if(![1,2].includes(Number(result)))fail(503,'请核对原绩效批次和钱包流水。');
    }});
  }
  if(body.action==='balance'){
   if(actor?.role!=='访客端'||body.actorId!==actor.sub)fail(403,'需要访客本人登录。');
   return inTransaction(pool,async c=>marketBalance(redis,await verifyVisitor(c,actor,'browse')));
  }
  if(body.action.startsWith('open-')){
   if(access||!actor||actor.iss!==issuer||actor.role==='访客端')fail(403,'需要付款人本人操作。');
   const admin=body.action.startsWith('open-admin-'),revoke=body.action==='open-revoke'||body.action==='open-admin-revoke';
   if(sharedState(env)||revoke||admin)return inTransaction(pool,async c=>{
    const current=await marketActor(c,actor,admin?'open:manage':undefined,config.oidc);
    if(revoke)
     await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['open:'+body.ref]);
    return open.manage(current,body,c);
   });
   await inTransaction(pool,c=>marketActor(c,actor,undefined,config.oidc));
   return open.manage(actor,body);
  }
  const data=await marketRequest(pool,actor,body,config,access);
  if(body.action==='invoke')await wake();
  return data;
 }
 async function handle(req,res,url,json){
  if(url.pathname.startsWith('/api/v1/'))return open.handle(req,res,url);
  if(!['/api/market','/api/market/public','/api/market/visitor'].includes(url.pathname))return false;
  if(req.method!=='POST')fail(405,'仅支持 POST 请求。');
  if(req.headers.origin?req.headers.origin!==origin:!req.headers.authorization)fail(403,'请求来源无效。');
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))fail(415,'请使用 JSON。');
  const body=await jsonBody(req,url.pathname);
  res.setHeader('Cache-Control','private, no-store');
  const data=url.pathname==='/api/market/visitor'?await visitors.handle(req,res,body):
   await market(url.pathname==='/api/market'?authenticate(req,env):await visitors.actor(req),body);
  json(res,200,data);
  return true;
 }
 let recovering,cursor='';
 async function sweep(){
  const pool=await teachingPool();
  await recoverSettlements(pool,issuer);
  await recoverPublications(pool,issuer,copies);
  cursor=await repairCopies(pool,issuer,copies,cursor);
  const {alerts,sample}=await recoverMarketOperations(pool,issuer);
  if(sample&&alerts)console.warn('Market operations pending',sample);
 }
 return {handle,visitorActor:visitors.actor,authorize:(c,id)=>workerAccess(c,id,config),
  recover:()=>recovering??=sweep().catch(()=>console.warn('Market recovery pending')).finally(()=>{recovering=undefined}),
  async close(){await recovering;open.close();local.close()}};
}
