import {randomBytes,randomUUID} from 'node:crypto';
import {v5} from 'uuid';
import {z} from 'zod';
import {body,jsonBody} from './http-body.mjs';
import {hash,signedEvent} from './gateway-signature.mjs';
import {openSharingStore,sharingCodec} from './service-sharing.mjs';
import {sharedState} from './shared-state.mjs';
import {postgresOpen} from './market-open-postgres.mjs';
import {digest} from './teaching/digest.ts';
import {invoke} from './teaching/market-calls.ts';

const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const {text,id:product,version}=invoke.shape;
const requestId=z.string().regex(/^[-\w]{1,100}$/);
// The legacy webhook contract uses SHA256(value) as its signing key.
// The lookup index must never contain that signing key.
const bearerIndex=value=>hash('market-bearer-v1:'+value);
const turn=invoke.pick({version:true,text:true,conversationId:true,expectedRevision:true});
const submit=z.union([
 turn.extend({requestId}),
 z.strictObject({requestId,version:version.optional(),messages:z.tuple([z.strictObject({role:z.literal('user'),content:text})])})
]);
const issue=z.object({requestId:z.uuid(),id:product,version,consent:z.literal(true),
 name:z.string().trim().min(1).max(60),limit:z.number().int().min(1).max(1000).default(10)});
function parse(schema,value){
 const result=schema.safeParse(value);
 if(!result.success)fail(400,'请求参数无效。');
 return result.data;
}
const fields=`ref,name,product AS id,version,max_calls AS "limit",expires_at AS expires,
 created_at AS created,revoked_at AS revoked,suffix,request_id AS requestId,signing IS NOT NULL AS webhook,
 (SELECT count(*) FROM market_open_events WHERE ref=g.ref) AS used`;
const schema=`
 CREATE TABLE IF NOT EXISTS market_open_grants(
  ref TEXT PRIMARY KEY, issuer TEXT NOT NULL, buyer TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL,
  product TEXT NOT NULL, version INTEGER NOT NULL, max_calls INTEGER NOT NULL, key_hash TEXT NOT NULL UNIQUE,
  suffix TEXT NOT NULL, signing TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER,
  request_id TEXT NOT NULL, UNIQUE(issuer,buyer,request_id)
 ) STRICT;
 CREATE TABLE IF NOT EXISTS market_open_events(
  issuer TEXT NOT NULL,buyer TEXT NOT NULL,request_id TEXT NOT NULL,ref TEXT NOT NULL REFERENCES market_open_grants(ref),
  fingerprint TEXT NOT NULL,market_request TEXT NOT NULL,task TEXT UNIQUE,
  created_at INTEGER NOT NULL, last_seq INTEGER NOT NULL DEFAULT 0, acknowledged INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',PRIMARY KEY(issuer,buyer,request_id),UNIQUE(issuer,buyer,market_request)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS market_open_grant_events ON market_open_events(ref,created_at);
`;

// One grant = one payer, one application and one reviewed product version.
// No actor, prompt, conversation history, rates or access scopes from a caller
// can override the grant. The market remains the sole dispatcher and ledger.
export function createMarketGateway({env,market,copies,now=Date.now,detail}){
 const issuer=env.SKILL_SESSION_ISSUER;
 const codec=env.SERVICE_SHARING_ENCRYPTION_KEY?.length>=32?sharingCodec(env):undefined;
 const postgres=sharedState(env)?postgresOpen(env):undefined;
 const configured=()=>!!((postgres||env.SERVICE_SHARING_DB)&&issuer&&copies?.acceptsOpen);
 let db;
 function store(){
  if(postgres||!configured())fail(503,'尚未配置开放平台。');
  if(!db){
   const opened=openSharingStore(env);
   try{opened.exec(schema);db=opened}catch(error){opened.close();throw error}
  }
  return db;
 }
 async function authorized(ref,id,v,buyerId,c,role){
  if(!configured())return false;
  if(postgres)return await postgres.authorized(ref,id,v,buyerId,c,role)&&copies.acceptsOpen(id,v,c);
  return !!store().prepare(`SELECT 1 FROM market_open_grants
   WHERE issuer=? AND ref=? AND product=? AND version=? AND buyer=? AND expires_at>? AND revoked_at IS NULL`)
   .get(issuer,ref,id,v,buyerId,now())&&copies.acceptsOpen(id,v);
 }
 async function manage(actor,b,c){
  if(actor.iss!==issuer||actor.sub!==b.actorId)fail(403,'当前身份不匹配。');
  if(b.action?.startsWith('open-admin-')){
   if(actor.role!=='管理端'||!actor.permissions?.includes('open:manage'))fail(403,'缺少开放平台管理权限。');
   if(!configured())fail(503,'尚未配置开放平台。');
   if(b.action==='open-admin-evidence'){
    if(!postgres)fail(503,'学校开放调用审计需要已迁移的共享 PostgreSQL，未读取本地网关记录。');
    return postgres.evidence(actor,c);
   }
   if(b.action==='open-admin-list'){
    const grants=postgres?await postgres.managed(c):store().prepare(`SELECT buyer,${fields}
     FROM market_open_grants g WHERE issuer=? ORDER BY created_at DESC,ref`).all(issuer);
    return {grants};
   }
   const ref=parse(z.uuid(),b.ref);
   if(b.action==='open-admin-usage'){
    const grant=postgres?await postgres.usage(ref,c):store().prepare(`SELECT ${fields}
     FROM market_open_grants g WHERE issuer=? AND ref=?`).get(issuer,ref);
    if(!grant)fail(404,'找不到该授权。');
    return {grant};
   }
   if(b.action!=='open-admin-revoke')fail(400,'未知开放平台操作。');
   const changes=postgres?await postgres.revokeManaged(actor,ref,c,v5('open-admin-revoke:'+ref,v5.URL),digest([issuer,actor.sub,ref])):
    store().prepare(`UPDATE market_open_grants SET revoked_at=coalesce(revoked_at,?),signing=NULL
     WHERE issuer=? AND ref=?`).run(now(),issuer,ref).changes;
   if(!changes)fail(404,'找不到该授权。');
   return {revoked:true,ref};
  }
  if(!['教师端','学生端'].includes(actor.role))fail(403,'需要付款人本人操作。');
  if(b.action==='open-receipt'){
   const requestId=parse(z.uuid(),b.requestId);
   const grant=postgres?await postgres.receipt(actor,requestId,c):store().prepare(`SELECT ${fields}
    FROM market_open_grants g WHERE issuer=? AND buyer=? AND role=? AND request_id=?`).get(issuer,actor.sub,actor.role,requestId);
   if(!grant)fail(404,'找不到该授权。');
   return {grant};
  }
  if(b.action==='open-list'){
   if(!configured())return {configured:false,grants:[]};
   const grants=postgres?await postgres.list(actor,c):store().prepare(`SELECT ${fields} FROM market_open_grants g
    WHERE issuer=? AND buyer=? AND role=? ORDER BY created_at DESC`).all(issuer,actor.sub,actor.role);
   return {configured:true,grants};
  }
  if(b.action==='open-revoke'){
   const ref=parse(z.uuid(),b.ref);
   const changes=postgres?await postgres.revoke(actor,ref,c):store().prepare(`UPDATE market_open_grants SET revoked_at=coalesce(revoked_at,?),signing=NULL
    WHERE issuer=? AND buyer=? AND role=? AND ref=?`).run(now(),issuer,actor.sub,actor.role,ref).changes;
   if(!changes)fail(404,'找不到该授权。');
   return {revoked:true,ref};
  }
  if(b.action!=='open-grant')fail(400,'未知开放平台操作。');
  const {id,version:v,requestId,name,limit}=parse(issue,b);
  const {item}=c&&detail?await detail(c,actor,id,v):await market(actor,{action:'detail',actorId:actor.sub,id,version:v});
  if(item?.id!==id||item.version!==v||item.allowOpen!==true||!configured()||!await copies.acceptsOpen(id,v,c))
   fail(403,'该商品版本尚未开放调用。');
  const value='dp_'+randomBytes(32).toString('hex'),created=now(),ref=randomUUID();
  const signing=codec?.seal({issuer,ref,key:hash(value)})??null;
  const result=postgres?await postgres.issue(actor,{ref,name,id,v,limit,keyHash:bearerIndex(value),suffix:value.slice(-4),signing,requestId},c):
   store().prepare(`INSERT INTO market_open_grants
   (ref,issuer,buyer,role,name,product,version,max_calls,key_hash,suffix,signing,created_at,expires_at,request_id)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(issuer,buyer,request_id) DO NOTHING`)
   .run(ref,issuer,actor.sub,actor.role,name,id,v,limit,bearerIndex(value),value.slice(-4),signing,created,created+86400000,requestId);
  const grant=postgres?result.grant:store().prepare(`SELECT ${fields} FROM market_open_grants g
   WHERE issuer=? AND buyer=? AND role=? AND request_id=?`).get(issuer,actor.sub,actor.role,requestId);
  if(grant?.id!==id||grant.version!==v||grant.name!==name||grant.limit!==limit)
   fail(409,'该授权编号已用于其他申请。');
  // The secret is only ever returned once. Replays can inspect and revoke
  // the original grant even if the first HTTP response was lost.
  return result.changes?{grant,value}:{grant,duplicate:true};
 }
 function identify(g,key,input){
  const fingerprint=digest([g.ref,input]);
  const isUuid=z.uuid().safeParse(key).success;
  if(isUuid)key=key.toLowerCase();
  const args=[issuer,g.buyer,key];
  // The same business key must reach PostgreSQL even after a receiver
  // restore has lost its local mapping. Match the unique payer/key scope.
  const marketKey=isUuid?key:v5(JSON.stringify(['market-open-v1',...args]),v5.URL);
  return {key,fingerprint,marketKey};
 }
 function reserve(g,{key,fingerprint,marketKey}){
  const args=[issuer,g.buyer,key];
  // The quota check and reservation are a single SQLite write, including
  // across concurrent requests. An uncertain PG commit is retried using
  // the same market_request, never a newly generated idempotency key.
  store().prepare(`INSERT INTO market_open_events
    (issuer,buyer,request_id,ref,fingerprint,market_request,created_at)
    SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM market_open_events WHERE ref=?)<?
    ON CONFLICT DO NOTHING`)
   .run(...args,g.ref,fingerprint,marketKey,now(),g.ref,g.max_calls);
  const row=store().prepare('SELECT * FROM market_open_events WHERE issuer=? AND buyer=? AND request_id=?').get(...args);
  if(!row&&store().prepare('SELECT 1 FROM market_open_events WHERE issuer=? AND buyer=? AND market_request=?')
    .get(issuer,g.buyer,marketKey))fail(409,'该调用编号已使用。');
  if(!row)fail(429,'本次授权的调用次数已用完。');
  if(row.ref!==g.ref||row.fingerprint!==fingerprint)fail(409,'调用编号与原请求冲突。');
  return row;
 }
 async function handle(req,res,url){
  const route=url.pathname.match(/^\/api\/v1\/products\/([-\w.:]+)\/(chat|tasks\/([\w-]+))$/);
  const usage=url.pathname==='/api/v1/usage',hook=url.pathname.match(/^\/api\/v1\/inbound\/([-\w]+)$/);
  if(!route&&!usage&&!hook)return false;
  const post=route?.[2]==='chat'||!!hook;
  if(req.method!==(post?'POST':'GET'))fail(405,'请求方式无效。');
  const raw=hook?(await body(req,url.pathname)).toString('utf8'):undefined;
  let input=post&&!hook?parse(submit,await jsonBody(req,url.pathname)):undefined;
  const value=req.headers.authorization?.match(/^Bearer (dp_[0-9a-f]{64})$/)?.[1];
  const g=postgres?await postgres.lookup(hook?.[1],value&&bearerIndex(value)):
   hook?store().prepare('SELECT * FROM market_open_grants WHERE issuer=? AND ref=?').get(issuer,hook[1]):
   value&&store().prepare('SELECT * FROM market_open_grants WHERE issuer=? AND key_hash=?').get(issuer,bearerIndex(value));
  if(!g||!postgres&&(g.revoked_at!==null||g.expires_at<=now()))fail(401,'开放授权无效或已失效。');
  const id=g.product,v=g.version;
  if(hook){
   if(!codec||!g.signing)fail(403,'此授权未开通签名事件。');
   let verifier;
   try{verifier=codec.unseal(g.signing)}catch{fail(503,'签名配置不可用。')}
   if(verifier?.ref!==g.ref||verifier.issuer!==issuer||!verifier.key)fail(403,'签名配置与授权不符。');
   const eventId=signedEvent(req.headers,verifier.key,raw,now());
   if(!eventId)fail(401,'事件签名无效。');
   let payload;
   try{payload=JSON.parse(raw)}catch{fail(400,'事件格式无效。')}
   input={requestId:parse(requestId,eventId),...parse(turn,payload)};
  }
  const check=c=>authorized(g.ref,id,v,g.buyer,c,g.role);
  const access={channel:'open',ref:g.ref,check};
  const actor={iss:issuer,sub:g.buyer,role:g.role,courseIds:[],exp:Math.floor(g.expires_at/1000)};
  const send=async data=>{
   if(!await check())fail(403,'开放授权或商品已失效。');
   res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
   res.end(JSON.stringify(data));return true;
  };
  if(usage){
   const {item}=await market(actor,{action:'detail',actorId:g.buyer,id,version:v});
   if(item?.id!==id||item.version!==v||item.allowOpen!==true)fail(403,'商品或版本未授权。');
   const grant=postgres?await postgres.usage(g.ref):store().prepare(`SELECT ${fields} FROM market_open_grants g WHERE ref=?`).get(g.ref);
   return send({id,version:v,count:grant.used,limit:grant.limit,expires:grant.expires});
  }
  const requested=input?.version??(url.searchParams.has('version')?Number(url.searchParams.get('version')):v);
  if((!hook&&route[1]!==id)||requested!==v||!await check())fail(403,'商品或版本未授权。');
  if(post){
   const submitted={text:input.text??input.messages[0].content};
   if(!!input.conversationId!==!!input.expectedRevision)fail(400,'续聊需要会话编号及最新版本。');
   if(input.conversationId)Object.assign(submitted,{conversationId:input.conversationId,expectedRevision:input.expectedRevision});
   const identity=identify(g,input.requestId,submitted);
   let event;
   if(postgres)access.bind=async(c,taskId)=>{event=await postgres.bind(c,g,identity,taskId)};
   else event=reserve(g,identity);
   const result=await market(actor,{action:'invoke',actorId:g.buyer,id,version:v,...submitted,requestId:identity.marketKey},access);
   if(!event)fail(503,'正在核对开放平台回执。');
   if(!postgres){
    const saved=store().prepare(`UPDATE market_open_events SET task=?,status=CASE WHEN task IS NULL THEN 'queued' ELSE status END
     WHERE ref=? AND market_request=? AND (task IS NULL OR task=?)`).run(result.taskId,g.ref,event.market_request,result.taskId);
    if(!saved.changes)fail(409,'任务回执冲突。');
   }
   return send({...result,requestId:input.requestId,...(hook?{receipt:{id:event.market_request,eventId:input.requestId,
    channelId:g.ref,taskId:result.taskId,status:'已受理'},duplicate:!!event.task}:{})});
  }
  const taskId=route[3],cursor=url.searchParams.get('after');
  const event=postgres?await postgres.event(g.ref,taskId):store().prepare('SELECT * FROM market_open_events WHERE ref=? AND task=?').get(g.ref,taskId);
  if(!event)fail(404,'任务不存在。');
  const after=cursor===null?event.acknowledged:parse(z.number().int().nonnegative().max(event.last_seq),Number(cursor));
  const result=await market(actor,{action:'task',actorId:g.buyer,taskId,after},access);
  // Only an explicit "after" acknowledges receipt. If the response is lost,
  // the default read repeats the unacknowledged page, also after a restart.
  const seq=result.lastSeq??result.events?.at(-1)?.seq??after;
  if(postgres)await postgres.advance(g.ref,taskId,after,seq,result.status);
  else store().prepare(`UPDATE market_open_events SET acknowledged=max(acknowledged,?),last_seq=max(last_seq,?),
   status=CASE WHEN last_seq<=? THEN ? ELSE status END WHERE ref=? AND task=?`)
   .run(after,seq,seq,result.status,g.ref,taskId);
  return send({...result,requestId:event.request_id});
 }
 return {manage,handle,authorized,close(){db?.close();db=undefined}};
}
