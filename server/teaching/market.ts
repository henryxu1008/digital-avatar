import {randomUUID} from 'node:crypto';
import type {PoolClient,Pool} from 'pg';
import {z} from 'zod';
import {validPointRate} from '../../src/model-point-rates.ts';
import {fail,TeachingError,type Actor} from './context.ts';
import {inTransaction} from './db.ts';
import {digest} from './digest.ts';
import {marketActor} from './market-actor.ts';
import {settlementSummary} from './market-settlements.ts';
import {marketOperations,verifyVisitor} from './market-operations.ts';
import {head,enqueue,recoverPublications,type Product,type Spec} from './market-publication.ts';
import {approved,material,live,eligible,checkText,changed,product,unavailable,type MarketConfig,type Principal} from './market-policy.ts';
import {accept,authorizeCall,callRows,findProduct,invoke,key,number,task,type Access} from './market-calls.ts';

const text=(max:number)=>z.string().trim().min(1).max(max).refine(s=>!s.includes('\0'));
const rate=z.string().refine(validPointRate);
const submit=z.strictObject({action:z.literal('submit'),requestId:z.uuid(),id:key.id.optional(),expectedRevision:number.or(z.literal(0)),
 name:text(120),description:text(4000),audience:z.enum(['public','campus','course']),courseId:number.optional(),
 allowOpen:z.boolean(),avatarId:z.uuid(),avatarRevision:number,mountRevision:number.or(z.literal(0)),
 modelId:number,modelRevision:number,inputRate:rate,outputRate:rate});
const decide=z.strictObject({action:z.enum(['reject','approve','withdraw']),requestId:z.uuid(),...key,
 expectedRevision:number,reason:text(1000).optional()});
const schema=z.discriminatedUnion('action',[
 submit,decide,invoke,z.strictObject({action:z.literal('state')}),z.strictObject({action:z.literal('detail'),...key}),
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
 const spec:Spec={audience,courseId,allowOpen,inputRate,outputRate,model,avatarName:'',resources:[],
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
   if(b.action==='approve')await approved(c,p,config,true);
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
async function catalog(c:PoolClient,a:Principal|undefined,config:MarketConfig){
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
  if(a&&owns(a,p))mine.push(product(p,true));
  if(manages(a))reviews.push(product(p,true));
  if(p.state!=='live'||config.paused)continue;
  try{await live(c,a,p,snapshot)}catch(e){if(e instanceof TeachingError&&[404,503].includes(e.status))continue;throw e}
  items.push(product(p));
  allowed.add(p.id+'/'+p.version);
 }
 const calls=a&&(a.role!=='访客端'||a.permissions?.includes('invoke'))?
  (await c.query(callRows+` AND m.channel<>'open' AND t.status<>'revoked' ORDER BY m.created_at DESC LIMIT 100`,
   [a.iss,a.sub,a.role])).rows.filter(r=>allowed.has(r.id+'/'+r.version)):[];
 const avatars=eligible(a)?(await c.query(`SELECT a.id AS "avatarId",a.revision AS "avatarRevision",v.name,
   coalesce((SELECT max(m.revision) FROM teaching.avatar_mounts m WHERE m.iss=a.iss AND m.avatar_id=a.id),0) AS "mountRevision"
   FROM teaching.avatars a JOIN teaching.avatar_revisions v ON (v.iss,v.avatar_id,v.revision)=(a.iss,a.id,a.revision)
   WHERE a.iss=$1 AND a.owner_id=$2 AND a.owner_role=$3 AND NOT a.archived ORDER BY a.created_at`,[a.iss,a.sub,a.role])).rows:[];
 const finance=a?.role==='管理端'&&a.permissions?.includes('credits:manage');
 const earnings=a&&(finance||eligible(a))?(await c.query(`SELECT m.product_id AS id,m.version,v.name,l.owner_id AS "ownerId",count(*)::int AS count,
   sum(charged_units)::float8 AS "chargedUnits",sum(author_units)::float8 AS "authorUnits",sum(platform_units)::float8 AS "platformUnits"
   FROM teaching.market_accruals l JOIN teaching.market_calls m USING(task_id,iss)
   JOIN teaching.market_versions v USING(iss,product_id,version)
   WHERE l.iss=$1 AND ($3 OR l.owner_id=$2) GROUP BY m.product_id,m.version,v.name,l.owner_id ORDER BY m.product_id,m.version`,[a.iss,a.sub,!!finance])).rows:[];
 const settlements=a&&a.role!=='访客端'&&(finance||earnings.length)?
  await settlementSummary(c,a,!!config.settlementEnabled):undefined;
 const models=eligible(a)&&!config.paused?await snapshot.models(a).catch(()=>[]):[];
 return {actor:a?{sub:a.sub,role:a.role,permissions:a.permissions??[]}:undefined,
  items,mine,reviews,models,avatars,calls,earnings,settlements,allowOpen:config.open,paused:config.paused};
}

export async function marketRequest(pool:Pool,who:Principal|undefined,body:Record<string,unknown>,config:MarketConfig,access?:Access){
 const {actorId,...command}=body;
 const {issuer:iss}=config;
 if(who&&who.iss!==iss||actorId!==undefined&&actorId!==who?.sub)deny();
 if(typeof command.action==='string'&&command.action.startsWith('ops-')){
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
  if(b.action==='state')return catalog(c,a,config);
  if(b.action==='detail'){
   const p=await findProduct(c,iss,b.id,b.version);
   await live(c,a,p,config);
   return {item:product(p)};
  }
  if(!a)return deny();
  if(b.action==='task')return task(c,a,b.taskId,b.after,config,access);
  if(actorId!==a.sub)return deny();
  const keys=[iss,a.sub,a.role,b.requestId],checksum=digest([b,access?.ref]);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(keys)]);
  const {rows:[prior]}=await c.query(`SELECT checksum,receipt FROM teaching.market_receipts
   WHERE iss=$1 AND actor_id=$2 AND actor_role=$3 AND request_id=$4`,keys);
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
  const receipt=b.action==='invoke'?await accept(c,who!,b,config,access):await publication(c,a,b,config);
  // An exhausted grant rolls back the entire task, outbox and NOTIFY.
  if(access?.bind){
   if(!('taskId' in receipt)||typeof receipt.taskId!=='string')fail(503,'正在核对开放平台回执。');
   await access.bind(c,receipt.taskId);
  }
  await c.query(`INSERT INTO teaching.market_receipts(iss,actor_id,actor_role,request_id,checksum,receipt)
   VALUES($1,$2,$3,$4,$5,$6)`,[...keys,checksum,receipt]);
  return receipt;
 });
 if('expectedRevision' in b&&b.action!=='invoke'){
  await recoverPublications(pool,iss,config.copies,result.id).catch(()=>{});
  return {...result,item:await inTransaction(pool,async c=>{
   const a=await marketActor(c,who as Actor,undefined,config.oidc);
   const {rows:[p]}=await c.query<Product>(head+' WHERE p.iss=$1 AND p.id=$2',[iss,result.id]);
   return p&&(manages(a)||owns(a,p))?product(p,true):undefined;
  })};
 }
 return result;
}
