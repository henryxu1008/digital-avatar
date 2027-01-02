import {randomUUID} from 'node:crypto';
import type {PoolClient,Pool} from 'pg';
import {z} from 'zod';
import {validPointRate} from '../../src/model-point-rates.ts';
import {fail,TeachingError,type Actor} from './context.ts';
import {inTransaction} from './db.ts';
import {digest} from './digest.ts';
import {saveCategories} from '../../shared/service-categories.ts';
import {changeCategories,marketCategories,publicationCategory} from './market-categories.ts';
import {officialListing} from './market-official.ts';
import {roomPreference,roomHistory,roomSearch,checkMarketRoom,marketRoomHistory,updateMarketRoom,requestStatus,marketRequestStatus} from './market-rooms.ts';
import {marketActor} from './market-actor.ts';
import {settlementSummary,settlementStatus} from './market-settlements.ts';
import {marketOperations,verifyVisitor} from './market-operations.ts';
import {head,enqueue,recoverPublications,type Product,type Spec} from './market-publication.ts';
import {approved,material,live,eligible,checkText,changed,product,unavailable,type MarketConfig,type Principal} from './market-policy.ts';
import {accept,authorizeCall,callRows,findProduct,invoke,key,number,task,type Access} from './market-calls.ts';

const text=(max:number)=>z.string().trim().min(1).max(max).refine(s=>!s.includes('\0'));
const rate=z.string().refine(validPointRate);
const submit=z.strictObject({action:z.literal('submit'),requestId:z.uuid(),id:key.id.optional(),expectedRevision:number.or(z.literal(0)),
 name:text(120),description:text(4000),category:text(20).optional(),audience:z.enum(['public','campus','course']),courseId:number.optional(),
 allowOpen:z.boolean(),avatarId:z.uuid(),avatarRevision:number,mountRevision:number.or(z.literal(0)),
 modelId:number,modelRevision:number,inputRate:rate,outputRate:rate});
const decide=z.strictObject({action:z.enum(['reject','approve','withdraw']),requestId:z.uuid(),...key,
 expectedRevision:number,reason:text(1000).optional()});
const earnings=z.strictObject({action:z.literal('earnings'),admin:z.boolean(),
 start:z.int().nonnegative().optional(),end:z.int().nonnegative(),offset:z.int().nonnegative().optional(),
 term:z.string().trim().max(256).default('')});
const resolveInvoke=z.strictObject({action:z.literal('resolve-invoke'),...key,requestId:z.uuid()});
const buyerHistory=z.strictObject({action:z.literal('charge-history'),page:z.int().min(1).max(10000000),
 asOf:z.iso.datetime().optional(),focusedId:z.uuid().optional(),term:z.string().trim().max(256).default(''),
 matching:z.array(z.string().max(128)).max(1000).default([])});
const schema=z.discriminatedUnion('action',[earnings,resolveInvoke,buyerHistory,roomPreference,roomHistory,roomSearch,requestStatus,saveCategories,
 submit,decide,invoke,z.strictObject({action:z.literal('state'),workspace:z.boolean().optional()}),z.strictObject({action:z.literal('detail'),...key}),
 z.strictObject({action:z.literal('task'),taskId:z.uuid(),after:z.int().nonnegative().max(2147483647).default(0)})]);
const manages=(a?:Principal)=>a?.role==='管理端'&&a.permissions?.includes('products:manage');
const owns=(a:Principal,p:Product)=>p.owner_id===a.sub&&p.owner_role===a.role;
const deny=():never=>fail(403,'无权处理此商品。');
async function propose(c:PoolClient,a:Actor,b:z.infer<typeof submit>,config:MarketConfig,prior?:Product){
 if(!eligible(a)||prior&&!owns(a,prior)||a.sub==='platform'||a.sub.startsWith('visitor:'))deny();
 if(b.expectedRevision!==(prior?.revision??0))changed();
 const {name,description,audience,courseId,allowOpen,inputRate,outputRate,avatarId,avatarRevision,mountRevision}=b;
 if((audience==='course')!==!!courseId||allowOpen&&(audience!=='public'||!config.open))
  fail(400,'请检查发布范围和开放平台配置。');
 const check=await config.policy?.(c);
 checkText(check,name);checkText(check,description);
 const model=(await config.models(a)).find(m=>m.modelId===b.modelId&&m.revision===b.modelRevision);
 if(!model)return changed();
 const category=await publicationCategory(c,a.iss,b.category);
 const spec:Spec={category,audience,courseId,allowOpen,inputRate,outputRate,model,avatarName:'',resources:[],
  selection:{avatar:{avatarId,avatarRevision,mountRevision}},policy:check?.fingerprint,
  commissionRate:config.commissionRate,commissionVersion:config.commissionVersion};
 Object.assign(spec,await material(c,a,spec,config,true));
 const id=prior?.id??'personal-'+randomUUID(),version=(prior?.version??0)+1,revision=b.expectedRevision+1;
 if(prior)await c.query(`UPDATE teaching.market_products SET version=$3,revision=$4,state='pending',reason=NULL,
  updated_at=now() WHERE iss=$1 AND id=$2`,[a.iss,id,version,revision]);
 else await c.query(`INSERT INTO teaching.market_products(iss,id,owner_id,owner_role,version,revision,state)
  VALUES($1,$2,$3,$4,1,1,'pending')`,[a.iss,id,a.sub,a.role]);
 await c.query(`INSERT INTO teaching.market_versions(iss,product_id,version,name,description,spec,digest)
  VALUES($1,$2,$3,$4,$5,$6,$7)`,[a.iss,id,version,name,description,spec,digest({id,version,name,description,spec,owner:a.sub})]);
 if(prior)await enqueue(c,prior,revision,false);
 return {id,version,revision};
}

async function publication(c:PoolClient,a:Principal,b:z.infer<typeof submit>|z.infer<typeof decide>,config:MarketConfig){
 if(a.role==='访客端')return deny();
 if(config.paused&&b.action!=='withdraw')fail(503,'新发布已暂停。');
 const {rows:[p]}=b.id?await c.query<Product>(head+' WHERE p.iss=$1 AND p.id=$2 FOR NO KEY UPDATE OF p',
  [a.iss,b.id]):{rows:[]};
 if(b.id&&!p)unavailable();
 if(p?.spec.official)deny();
 let receipt;
 if(b.action==='submit')receipt=await propose(c,a,b,config,p);
 else{
  if(!p||p.version!==b.version||p.revision!==b.expectedRevision)return changed();
  if(b.action==='withdraw'){
   if(!manages(a)&&!owns(a,p))deny();
   if(p.state==='withdrawn')changed();
  }else{
   if(!manages(a)||p.owner_id===a.sub)deny();
   if(p.state!=='pending')changed();
   if(b.action==='approve'){
    if(p.spec.category)await publicationCategory(c,p.iss,p.spec.category);
    await approved(c,p,config,true);
   }
   else if(!b.reason)fail(400,'请填写驳回原因。');
  }
  const state=b.action==='approve'?'publishing':b.action==='withdraw'?'withdrawn':'rejected';
  const revision=p.revision+1;
  await c.query(`UPDATE teaching.market_products SET revision=$3,state=$4,reason=$5,updated_at=now()
   WHERE iss=$1 AND id=$2`,[a.iss,p.id,revision,state,b.reason]);
  await enqueue(c,p,revision,b.action==='approve');
  receipt={id:p.id,version:p.version,revision};
 }
 await c.query(`INSERT INTO teaching.market_decisions(iss,product_id,version,revision,actor_id,action,reason)
  VALUES($1,$2,$3,$4,$5,$6,$7)`,[a.iss,receipt.id,receipt.version,receipt.revision,a.sub,b.action,
   b.action==='submit'?null:b.reason]);
 return receipt;
}
// The upstream workspace reads an authorized projection. Revoked or withdrawn
// conversations have no text here, even if a charge was already confirmed.
async function workspace(c:PoolClient,a:Principal,visible:Set<string>){
 const canRead=eligible(a)||a.role==='访客端'&&a.permissions?.includes('invoke');
 const args=[a.iss,a.sub,a.role,a.role==='访客端'?'visitor':'site',canRead?[...visible]:[]];
 const {rows:[snapshot]}=await c.query(`
  WITH mine AS (
   SELECT m.*, (m.product_id||'/'||m.version::text)=ANY($5::text[]) AS visible
   FROM teaching.market_calls m
   WHERE m.iss=$1 AND m.buyer_id=$2 AND m.buyer_role=$3 AND m.channel=$4
  ), counts AS (
   SELECT product_id||'/'||version::text AS key,count(*)::int AS n FROM mine
    WHERE visible GROUP BY product_id,version
  ), ranked AS (
   SELECT m.*,t.status,t.points,t.message_seq,own.display_title,own.archived_at,own.preference_revision,
    row_number() OVER (PARTITION BY m.room_id ORDER BY t.message_seq DESC) AS pos,
    row_number() OVER (ORDER BY m.created_at DESC,t.message_seq DESC,m.request_id DESC) AS recency,
    (sum(CASE WHEN t.status='completed' THEN 2 ELSE 1 END) OVER (PARTITION BY m.room_id))::int AS total
   FROM mine m JOIN teaching.conversation_tasks t ON t.id=m.task_id
   JOIN teaching.conversation_members own ON own.iss=m.iss AND own.room_id=m.room_id AND own.account_id=m.buyer_id AND own.role=m.buyer_role
   WHERE m.visible AND t.status<>'revoked' AND own.removed_at IS NULL
  ), recent AS (
   SELECT m.product_id AS id,m.version,m.request_id AS "requestId",m.task_id AS "taskId",
    m.room_id AS "conversationId",r.revision,m.status,m.points::float8 AS points,
    m.display_title AS title,m.archived_at AS "archivedAt",m.preference_revision AS "preferenceRevision",m.total,
    u.body AS question,CASE WHEN m.status='completed' AND m.recency<=100 THEN reply.body END AS answer,m.created_at AS "createdAt"
   FROM ranked m JOIN teaching.conversations r ON r.iss=m.iss AND r.id=m.room_id
   JOIN teaching.conversation_messages u ON u.task_id=m.task_id AND u.role='user'
   LEFT JOIN teaching.conversation_messages reply ON reply.task_id=m.task_id AND reply.role='assistant'
   WHERE m.pos=1 OR m.recency<=100 ORDER BY m.recency
  ), charges AS (
   SELECT m.request_id AS "requestId",m.task_id AS "taskId",m.room_id AS "conversationId",
    m.product_id AS id,m.version,a.created_at AS "createdAt",a.charged_units::float8/10000 AS points
   FROM mine m JOIN teaching.market_accruals a USING(iss,task_id)
   ORDER BY a.created_at DESC,m.request_id DESC LIMIT 100
  )
  SELECT (SELECT jsonb_object_agg(key,n) FROM counts) AS counts,
   (SELECT jsonb_agg(recent) FROM recent) AS calls,(SELECT jsonb_agg(charges) FROM charges) AS charges`,args);
 return {counts:snapshot.counts??{},charges:snapshot.charges??[],calls:snapshot.calls??[]};
}
async function catalog(c:PoolClient,a:Principal|undefined,config:MarketConfig,includeWorkspace=false,term?:string){
 const {rows}=await c.query<Product>(head+` WHERE p.iss=$1 AND
   (p.state='live' OR p.owner_id=$2 AND p.owner_role=$3 OR $4) ORDER BY p.id FOR SHARE OF p`,
  [config.issuer,a?.sub,a?.role,!!manages(a)]);
 // One snapshot per author for this response only. Never cache across
 // requests or use the catalog as authorization for a later invocation.
 const catalogs=new Map<string,ReturnType<MarketConfig['models']>>();
 const snapshot={...config,models:(actor:Actor)=>{
  const cached=catalogs.get(actor.sub)??config.models(actor);
  catalogs.set(actor.sub,cached);
  return cached;
 }};
 const items=[],mine=[],reviews=[],allowed=new Set<string>();
 for(const p of rows){
  // Incomplete historical imports have no executable model or selection.
  if(!p.spec?.model||!p.spec.selection)continue;
  if(!p.spec.official&&a&&owns(a,p))mine.push(product(p,true));
  if(!p.spec.official&&manages(a))reviews.push(product(p,true));
  if(p.state!=='live'||config.paused)continue;
  try{await live(c,a,p,snapshot)}catch(e){if(e instanceof TeachingError&&[404,503].includes(e.status))continue;throw e}
  items.push(product(p));
  allowed.add(p.id+'/'+p.version);
 }
 if(term&&a){
  if(!eligible(a)&&!(a.role==='访客端'&&a.permissions?.includes('invoke')))deny();
  const {rows}=await c.query(`SELECT DISTINCT m.room_id AS id FROM teaching.market_calls m
   JOIN teaching.conversation_tasks t ON t.id=m.task_id
   JOIN teaching.conversation_messages x ON x.task_id=m.task_id
   JOIN teaching.conversation_members own ON own.iss=m.iss AND own.room_id=m.room_id AND own.account_id=m.buyer_id AND own.role=m.buyer_role
   WHERE m.iss=$1 AND m.buyer_id=$2 AND m.buyer_role=$3 AND m.channel=$4 AND own.removed_at IS NULL
    AND (m.product_id||'/'||m.version::text)=ANY($5::text[]) AND t.status<>'revoked'
    AND (x.role='user' OR x.role='assistant' AND t.status='completed')
    AND strpos(lower(x.body),lower($6))>0`,[a.iss,a.sub,a.role,a.role==='访客端'?'visitor':'site',[...allowed],term]);
  return {rooms:rows.map(row=>row.id)};
 }
 const calls=!includeWorkspace&&a&&(a.role!=='访客端'||a.permissions?.includes('invoke'))?
  (await c.query(callRows+` AND m.channel<>'open' AND t.status<>'revoked'
   AND (m.product_id||'/'||m.version::text)=ANY($4::text[])
   ORDER BY m.created_at DESC,t.message_seq DESC,m.request_id DESC LIMIT 100`,
   [a.iss,a.sub,a.role,[...allowed]])).rows:[];
 const avatars=eligible(a)?(await c.query(`SELECT a.id AS "avatarId",a.revision AS "avatarRevision",v.name,
   coalesce((SELECT max(m.revision) FROM teaching.avatar_mounts m WHERE m.iss=a.iss AND m.avatar_id=a.id),0) AS "mountRevision"
   FROM teaching.avatars a JOIN teaching.avatar_revisions v ON (v.iss,v.avatar_id,v.revision)=(a.iss,a.id,a.revision)
   WHERE a.iss=$1 AND a.owner_id=$2 AND a.owner_role=$3 AND NOT a.archived ORDER BY a.created_at`,[a.iss,a.sub,a.role])).rows:[];
 const finance=a?.role==='管理端'&&a.permissions?.includes('credits:manage');
 const models=eligible(a)&&!config.paused?await snapshot.models(a).catch(()=>[]):[];
 if(includeWorkspace){
  const data=a?await workspace(c,a,allowed):{counts:{},calls:[],charges:[]};
  return {actor:a?{sub:a.sub,role:a.role,permissions:a.permissions??[]}:undefined,
   items,mine,reviews,avatars,models,...data,categories:await marketCategories(c,config.issuer,!!manages(a)),commissionRate:finance?config.commissionRate:undefined,paused:config.paused};
 }
 const earnings=a&&(finance||eligible(a))?(await c.query(`SELECT m.product_id AS id,m.version,v.name,l.owner_id AS "ownerId",count(*)::int AS count,
   sum(charged_units)::float8 AS "chargedUnits",sum(author_units)::float8 AS "authorUnits",sum(platform_units)::float8 AS "platformUnits"
   FROM teaching.market_accruals l JOIN teaching.market_calls m USING(task_id,iss)
   JOIN teaching.market_versions v USING(iss,product_id,version)
   WHERE l.iss=$1 AND ($3 OR l.owner_id=$2) GROUP BY m.product_id,m.version,v.name,l.owner_id ORDER BY m.product_id,m.version`,[a.iss,a.sub,!!finance])).rows:[];
 const settlements=a&&a.role!=='访客端'&&(finance||earnings.length)?
  await settlementSummary(c,a,!!config.settlementEnabled):undefined;
 return {actor:a?{sub:a.sub,role:a.role,permissions:a.permissions??[]}:undefined,
  items,mine,reviews,models,avatars,calls,earnings,settlements,allowOpen:config.open,paused:config.paused};
}

// The upstream settlement workbench reports booked accruals. Its personal view
// may only expose the seller's share. Never return buyer identifiers or chat
// content through a personal earnings query.
async function booked(c:PoolClient,a:Principal,b:z.infer<typeof earnings>){
 if(b.admin?a.role!=='管理端'||!a.permissions?.includes('credits:manage'):!eligible(a))deny();
 const filter=` FROM teaching.market_accruals l JOIN teaching.market_calls m USING(iss,task_id)
  JOIN teaching.market_versions v USING(iss,product_id,version)
  WHERE l.iss=$1 AND ($3 OR l.owner_id=$2 AND m.buyer_id<>$2)
  AND l.created_at>=to_timestamp($4::float8/1000) AND l.created_at<to_timestamp($5::float8/1000)`;
 const values=[a.iss,a.sub,b.admin,b.start??0,b.end];
 if(b.offset===undefined){
  const {rows:[summary]}=await c.query(`SELECT count(*)::int AS calls,count(*) FILTER(WHERE author_units>0)::int AS paid,
   coalesce(sum(author_units),0)::float8/10000 AS share,
   CASE WHEN $3 THEN coalesce(sum(charged_units),0)::float8/10000 END AS points,
   CASE WHEN $3 THEN coalesce(sum(platform_units),0)::float8/10000 END AS retained`+filter,values);
  return {summary};
 }
 const {rows}=await c.query(`SELECT l.task_id AS id,l.created_at AS time,v.name AS title,l.owner_id AS "ownerId",
    m.version,CASE WHEN l.author_units=0 THEN 'none' ELSE coalesce((
     SELECT ${settlementStatus} FROM teaching.market_settlement_lines ln
     JOIN teaching.market_settlements b ON b.iss=ln.iss AND b.id=ln.batch
     LEFT JOIN teaching.market_settlement_decisions d ON d.iss=ln.iss AND d.batch=ln.batch
     LEFT JOIN teaching.market_settlement_payments p ON p.iss=ln.iss AND p.batch=ln.batch
     WHERE ln.iss=l.iss AND ln.charge=l.attempt
     ORDER BY b.created_at DESC,b.id DESC LIMIT 1
    ),'accrued') END AS settlement,
    l.author_units::float8/10000 AS share,
    CASE WHEN $3 THEN l.charged_units::float8/10000 END AS points,
    CASE WHEN $3 THEN l.platform_units::float8/10000 END AS retained,
    CASE WHEN $3 THEN m.buyer_id END AS "buyerId",
    CASE WHEN $3 THEN v.spec->'model'->>'model' END AS model`+filter+`
    AND strpos(lower(concat_ws(' ',v.name,l.task_id::text,
     CASE WHEN $3 THEN concat_ws(' ',m.buyer_id,l.owner_id,v.spec->'model'->>'model') END)),lower($6))>0
    ORDER BY l.created_at DESC,l.task_id DESC LIMIT 100 OFFSET $7`,[...values,b.term,b.offset]);
 return {rows};
}

// A buyer can read their financial proof after withdrawal, never a former
// grant's messages or product metadata. Resolve names from the live catalog
// in the browser. The cutoff and unique sort key keep newer rows from
// shifting page boundaries while the user is reading or searching history.
async function chargeHistory(c:PoolClient,a:Principal,b:z.infer<typeof buyerHistory>){
 if(!eligible(a)&&a.role!=='访客端')return deny();
 const {rows:[history]}=await c.query(`
  WITH cutoff AS (SELECT least(coalesce($5::timestamptz,statement_timestamp()),statement_timestamp()) AS at),
  rows AS (
   SELECT m.request_id AS "requestId",m.task_id AS "taskId",m.room_id AS "conversationId",m.product_id AS id,
    m.version,l.created_at AS "createdAt",l.charged_units AS units,
    row_number() OVER (ORDER BY l.created_at DESC,m.request_id DESC) AS n
   FROM teaching.market_calls m JOIN teaching.market_accruals l USING(iss,task_id)
   WHERE m.iss=$1 AND m.buyer_id=$2 AND m.buyer_role=$3 AND m.channel=$4 AND l.created_at<=(SELECT at FROM cutoff)
    AND ($6='' OR strpos(lower(concat_ws(' ',m.product_id,m.room_id,m.request_id)),lower($6))>0
     OR (m.product_id||'/'||m.version::text)=ANY($7::text[]))
  ), totals AS (
   SELECT count(*)::int AS total,coalesce(sum(units),0)::text AS units,
    least(greatest(1,(count(*)+14)/15),coalesce((min(n) FILTER(WHERE "requestId"=$8)-1)/15+1,$9::int))::int AS page
   FROM rows
  )
  SELECT total,units,page,to_char((SELECT at FROM cutoff) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "asOf",
   coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'version',version,'requestId',"requestId",'taskId',"taskId",
    'conversationId',"conversationId",'createdAt',"createdAt",'points',r.units::numeric/10000) ORDER BY n) FROM rows r
    WHERE r.n>(page-1)*15 AND r.n<=page*15),'[]'::jsonb) AS charges
  FROM totals`,[a.iss,a.sub,a.role,a.role==='访客端'?'visitor':'site',b.asOf??null,b.term,b.matching,b.focusedId??null,b.page]);
 return history;
}

export async function marketRequest(pool:Pool,who:Principal|undefined,body:Record<string,unknown>,config:MarketConfig,access?:Access){
 const {actorId,...command}=body;
 const {issuer:iss}=config;
 if(who&&who.iss!==iss||actorId!==undefined&&actorId!==who?.sub)deny();
 if(command.action==='official-list'||command.action==='official-save'){
  if(who?.role!=='管理端'||actorId!==who.sub||access)return deny();
  const saved=await officialListing(pool,who,command,config);
  if('id' in saved)await recoverPublications(pool,iss,config.copies,saved.id).catch(()=>{});
  return saved;
 }
 if(typeof command.action==='string'&&command.action.startsWith('ops-')&&command.action!=='ops-categories'){
  if(!who||access||actorId!==who.sub&&['ops-open','ops-update','ops-access','ops-ack'].includes(command.action))return deny();
  return marketOperations(pool,who,command,{oidc:config.oidc,checkText:async(t,c)=>checkText(await config.policy?.(c),t),visible:async(c,a,id,version)=>{
   const p=await findProduct(c,iss,id,version);await live(c,a,p,config);return product(p);
  }});
 }
 const parsed=schema.safeParse(command);
 if(!parsed.success)return fail(400,'商品请求格式无效，请核对版本、价格和请求编号。');
 const b=parsed.data;
 if(access&&!['invoke','task'].includes(b.action))deny();
 const result=await inTransaction(pool,async c=>{
  const a=!who?undefined:who.role==='访客端'?await verifyVisitor(c,who,'browse'):
   await marketActor(c,who,undefined,config.oidc);
  if(b.action==='state')return catalog(c,a,config,b.workspace);
  if(b.action==='detail'){
   const p=await findProduct(c,iss,b.id,b.version);
   await live(c,a,p,config);
   return {item:product(p)};
  }
  if(!a)return deny();
  if(b.action==='task')return task(c,a,b.taskId,b.after,config,access);
  if(actorId!==a.sub)return deny();
  if(b.action==='request-status')return marketRequestStatus(c,a,b,config);
  if(b.action==='room-search')return catalog(c,a,config,true,b.term);
  if(b.action==='room-history'||b.action==='room-preference'){
   await checkMarketRoom(c,a,b,config);
   if(b.action==='room-history')return marketRoomHistory(c,a,b);
  }
  if(b.action==='earnings')return booked(c,a,b);
  if(b.action==='charge-history')return chargeHistory(c,a,b);
  if(b.action==='ops-categories'&&!manages(a))return deny();
  const keys=[iss,a.sub,a.role,b.requestId],checksum=digest([b,access?.ref]);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(keys)]);
  const {rows:[prior]}=await c.query(`SELECT checksum,receipt FROM teaching.market_receipts
   WHERE iss=$1 AND actor_id=$2 AND actor_role=$3 AND request_id=$4`,keys);
  if(b.action==='resolve-invoke'){
   // Take the original invocation's lock. Absence alone is not proof that a
   // delayed POST cannot still arrive. An immutable cancellation occupies
   // the same receipt key, so exactly one of acceptance and cancellation wins.
   await authorizeCall(c,a,b.id,b.version,config);
   if(prior){
    const receipt=prior.receipt;
    if(receipt.id!==b.id||receipt.version!==b.version||receipt.requestId!==b.requestId)changed();
    if(prior.checksum===checksum&&receipt.cancelled===true)return receipt;
    const {rows:[call]}=await c.query(`SELECT t.status FROM teaching.market_calls m
     JOIN teaching.conversation_tasks t ON m.task_id=t.id AND m.iss=t.iss
     WHERE m.iss=$1 AND m.buyer_id=$2 AND m.buyer_role=$3 AND m.request_id=$4
      AND m.product_id=$5 AND m.version=$6 AND m.channel=$7`,
     [...keys,b.id,b.version,a.role==='访客端'?'visitor':'site']);
    if(!call)unavailable();
    if(call.status==='revoked')return {id:b.id,version:b.version,requestId:b.requestId,cancelled:false,revoked:true};
    return {...receipt,cancelled:false};
   }
   const receipt={id:b.id,version:b.version,requestId:b.requestId,cancelled:true};
   await c.query(`INSERT INTO teaching.market_receipts(iss,actor_id,actor_role,request_id,checksum,receipt)
    VALUES($1,$2,$3,$4,$5,$6)`,[...keys,checksum,receipt]);
   return receipt;
  }
  if(prior){
   if(prior.checksum!==checksum)fail(409,'该请求编号已用于其他操作。');
   if(b.action==='invoke'){
    await authorizeCall(c,a,b.id,b.version,config,access);
    await access?.bind?.(c,prior.receipt.taskId);
   }
   else if((b.action==='reject'||b.action==='approve')&&!manages(a))deny();
   return prior.receipt;
  }
  // Preserve the request-scoped WeakMap session proof on the original
  // principal. An object spread here would drop logout checks on queued jobs.
  if(b.action==='ops-categories'&&(b.change.kind==='add'||b.change.kind==='rename'))
   checkText(await config.policy?.(c),b.change.kind==='add'?b.change.name:b.change.value);
  if(b.action==='room-preference'&&b.title)checkText(await config.policy?.(c),b.title);
  const receipt=b.action==='room-preference'?await updateMarketRoom(c,a,b):
   b.action==='ops-categories'?await changeCategories(c,a,b.expectedRevision,b.change):
   b.action==='invoke'?await accept(c,who!,b,config,access):await publication(c,a,b,config);
  // An exhausted grant rolls back the entire task, outbox and NOTIFY.
  if(access?.bind){
   if(!('taskId' in receipt)||typeof receipt.taskId!=='string')fail(503,'正在核对开放平台回执。');
   await access.bind(c,receipt.taskId);
  }
  await c.query(`INSERT INTO teaching.market_receipts(iss,actor_id,actor_role,request_id,checksum,receipt)
   VALUES($1,$2,$3,$4,$5,$6)`,[...keys,checksum,receipt]);
  return receipt;
 });
 if('expectedRevision' in b&&b.action!=='invoke'&&b.action!=='ops-categories'){
  await recoverPublications(pool,iss,config.copies,result.id).catch(()=>{});
  return {...result,item:await inTransaction(pool,async c=>{
   const a=await marketActor(c,who as Actor,undefined,config.oidc);
   const {rows:[p]}=await c.query<Product>(head+' WHERE p.iss=$1 AND p.id=$2',[iss,result.id]);
   return p&&(manages(a)||owns(a,p))?product(p,true):undefined;
  })};
 }
 return result;
}
