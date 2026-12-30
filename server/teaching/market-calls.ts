import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {fail,type Actor} from './context.ts';
import {rosterCourseIds} from './db.ts';
import {taskSession,verifyTaskSession} from './school-sessions.ts';
import {marketMediaIntent,textOnlyMarketNotice} from '../../shared/market-media-intent.ts';
import {advance} from './conversations.ts';
import {marketActor} from './market-actor.ts';
import {verifyVisitor} from './market-operations.ts';
import {head,type Product} from './market-publication.ts';
import {live,service,unavailable,changed,eligible,type MarketConfig,type Principal} from './market-policy.ts';

export const number=z.int().positive().max(2147483646);
export const key={id:z.string().regex(/^(?:personal|official)-[0-9a-f-]{36}$/),version:number};
export const invoke=z.strictObject({action:z.literal('invoke'),...key,requestId:z.uuid(),
 text:z.string().trim().min(1).max(4000).refine(t=>!t.includes('\0')),
 conversationId:z.uuid().optional(),expectedRevision:number.optional(),expectedCallCount:z.int().nonnegative().optional()});
export type Access={channel:'open';ref:string;check:(client:PoolClient)=>Promise<boolean>;
 bind?:(client:PoolClient,taskId:string)=>Promise<void>};
const channel=(a:Principal,access?:Access)=>access?'open':a.role==='访客端'?'visitor':'site';
export async function findProduct(c:PoolClient,iss:string,id:string,version:number){
 const {rows:[p]}=await c.query<Product>(head+' WHERE p.iss=$1 AND p.id=$2 AND p.version=$3 FOR SHARE OF p',[iss,id,version]);
 return p??unavailable();
}
export async function authorizeCall(c:PoolClient,a:Principal,id:string,version:number,config:MarketConfig,access?:Access){
 if(a.role==='访客端')await verifyVisitor(c,a,'invoke');
 else if(!eligible(a))fail(403,'需要师生或有调用权限的访客身份。');
 const p=await findProduct(c,a.iss,id,version);
 if(access)await c.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))',['open:'+access.ref]);
 if(access&&(!p.spec.allowOpen||!await access.check(c)))unavailable();
 const seller=await live(c,a,p,config);
 return {p,seller};
}

export async function accept(c:PoolClient,a:Principal,b:z.infer<typeof invoke>,config:MarketConfig,access?:Access){
 if(!config.dispatch)fail(503,'新服务调用已暂停。');
 const {p}=await authorizeCall(c,a,b.id,b.version,config,access);
 // Market versions currently price text only. Never route a request for
 // media to a billable text task. Existing receipts were resolved earlier.
 if(marketMediaIntent(b.text))fail(422,textOnlyMarketNotice);
 const scope=channel(a,access);
 const room=b.conversationId??randomUUID();
 // Two devices can open the same first turn before either knows the room id.
 // Serialize on this actor + offer, not on text (legitimate repeats are allowed
 // once the caller has seen the accepted turn). Exact receipt replay runs first.
 if(b.expectedCallCount!==undefined){
  if(b.conversationId||access)changed();
  const identity=[a.iss,a.sub,a.role,p.id,p.version,scope];
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['market-start',...identity])]);
  const {rows:[prior]}=await c.query(`SELECT count(*)::int AS n FROM teaching.market_calls
   WHERE iss=$1 AND buyer_id=$2 AND buyer_role=$3 AND product_id=$4 AND version=$5 AND channel=$6`,identity);
  if(prior.n!==b.expectedCallCount)changed();
 }
 if(b.conversationId){
  const {rows:[row]}=await c.query(`SELECT r.revision FROM teaching.conversations r WHERE r.iss=$1 AND r.id=$2
   AND r.market AND r.owner_id=$3 AND r.owner_role=$4 AND EXISTS(
    SELECT FROM teaching.conversation_members own WHERE own.iss=$1 AND own.room_id=$2 AND own.account_id=$3 AND own.role=$4
    AND own.removed_at IS NULL AND own.archived_at IS NULL) AND EXISTS(
    SELECT FROM teaching.market_calls m WHERE m.iss=$1 AND m.room_id=$2 AND m.product_id=$5 AND m.version=$6
    AND m.channel=$7 AND ($7<>'open' OR m.access_ref=$8)) FOR NO KEY UPDATE`,
   [a.iss,room,a.sub,a.role,p.id,p.version,scope,access?.ref]);
  if(!row)unavailable();
  if(row.revision!==b.expectedRevision)changed();
  const active=await c.query(`SELECT 1 FROM teaching.conversation_tasks WHERE iss=$1 AND room_id=$2
   AND status IN ('queued','running','uncertain')`,[a.iss,room]);
  if(active.rowCount)fail(409,'请先等待原任务完成或核对扣款回执。');
 }else{
  if(b.expectedRevision)changed();
  await c.query(`INSERT INTO teaching.conversations(iss,id,owner_id,owner_role,title,is_group,market)
   VALUES ($1,$2,$3,$4,$5,false,true)`,[a.iss,room,a.sub,a.role,p.name]);
  await c.query('INSERT INTO teaching.conversation_members(iss,room_id,account_id,role) VALUES ($1,$2,$3,$4)',
   [a.iss,room,a.sub,a.role]);
 }
 const revision=await advance(c,a.iss,room),taskId=randomUUID();
 const {model,selection}=p.spec;
 const plan={modelId:model.modelId,revision:model.revision,selection,market:p.digest};
 await c.query(`INSERT INTO teaching.conversation_tasks
  (iss,author_id,author_role,id,room_id,plan,message_seq,session_ref,expires_at)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,to_timestamp($9))
  RETURNING pg_notify('digital_avatar_conversations','')`,
  [a.iss,a.sub,a.role,taskId,room,plan,revision,a.role==='访客端'?null:taskSession(a),(a as {exp?:number}).exp]);
 await c.query(`INSERT INTO teaching.conversation_messages(iss,room_id,seq,role,author_id,body,task_id)
  VALUES($1,$2,$3,'user',$4,$5,$6)`,[a.iss,room,revision,a.sub,b.text,taskId]);
 await c.query(`INSERT INTO teaching.market_calls
  (iss,product_id,version,buyer_id,buyer_role,request_id,room_id,task_id,channel,access_ref)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[a.iss,p.id,p.version,a.sub,a.role,b.requestId,room,taskId,scope,
   a.role==='访客端'?a.visitorRef:access?.ref]);
 return {taskId,requestId:b.requestId,conversationId:room,revision,id:p.id,version:p.version};
}

// Rebuild both identities from durable keys. No client selection, price,
// application secret or operator override is accepted by the worker.
export async function workerAccess(c:PoolClient,taskId:string,config:MarketConfig){
 const {rows:[m]}=await c.query(`SELECT m.*,t.session_ref,t.plan FROM teaching.market_calls m
  JOIN teaching.conversation_tasks t ON t.id=m.task_id WHERE m.iss=$1 AND m.task_id=$2`,[config.issuer,taskId]);
 if(!m)unavailable();
 const a:Principal={iss:m.iss,sub:m.buyer_id,role:m.buyer_role,courseIds:[],
  ...(m.channel==='visitor'?{visitorRef:m.access_ref}:{})} as Principal;
 if(a.role!=='访客端'){
  await marketActor(c,a,undefined,config.oidc);
  await verifyTaskSession(c,a,m.session_ref);
  a.courseIds=await rosterCourseIds(c,a);
 }
 const access=m.channel==='open'?{channel:'open' as const,ref:m.access_ref,
  check:()=>config.authorized(m.access_ref,m.product_id,m.version,m.buyer_id,c,m.buyer_role)}:undefined;
 const {p,seller}=await authorizeCall(c,a,m.product_id,m.version,config,access);
 if(p.digest!==m.plan.market)changed();
 return {seller,service:service(p),selection:p.spec.selection,official:p.spec.official};
}

export const callRows=`SELECT m.product_id AS id,m.version,m.request_id AS "requestId",m.task_id AS "taskId",
 m.room_id AS "conversationId",r.revision,t.status,t.points::float8 AS points,u.body AS question
 FROM teaching.market_calls m JOIN teaching.conversation_tasks t ON t.id=m.task_id
 JOIN teaching.conversations r ON r.iss=m.iss AND r.id=m.room_id
 JOIN teaching.conversation_messages u ON u.task_id=m.task_id AND u.role='user'
 WHERE m.iss=$1 AND m.buyer_id=$2 AND m.buyer_role=$3`;
export async function task(c:PoolClient,a:Principal,taskId:string,after:number,config:MarketConfig,access?:Access){
 const {rows:[call]}=await c.query(callRows+` AND m.task_id=$4 AND m.channel=$5 AND ($5<>'open' OR m.access_ref=$6)`,
  [a.iss,a.sub,a.role,taskId,channel(a,access),access?.ref]);
 if(!call||call.status==='revoked')unavailable();
 await authorizeCall(c,a,call.id,call.version,config,access);
 const {rows:events}=await c.query(`SELECT seq,kind,body AS text FROM teaching.conversation_events
  WHERE task_id=$1 AND seq>$2 ORDER BY seq LIMIT 128`,[taskId,after]);
 const lastSeq=events.at(-1)?.seq??after;
 const status=events.length===128&&events.at(-1)?.kind!==call.status?'running':call.status;
 const answer=status==='completed'?(await c.query(`SELECT body FROM teaching.conversation_messages
  WHERE task_id=$1 AND role='assistant'`,[taskId])).rows[0]?.body:undefined;
 return {...call,status,answer,lastSeq,events,points:call.points??undefined};
}
