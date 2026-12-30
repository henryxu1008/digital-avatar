import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {Pool} from 'pg';
import {inTransaction} from './db.ts';
import {marketActor} from './market-actor.ts';
import {fail,type Actor} from './context.ts';
import {digest} from './digest.ts';
import {publicationCategory} from './market-categories.ts';
import {changed,checkText,type MarketConfig} from './market-policy.ts';
import {enqueue,head,type Product,type Spec} from './market-publication.ts';
import {validPointRate} from '../../src/model-point-rates.ts';

const text=(n:number)=>z.string().trim().max(n).refine(s=>!s.includes('\0'));
const agent=z.strictObject({name:text(80).min(1),intro:text(2000),prompt:text(8000),welcome:text(2000),
 knowledge:text(8000),modelId:z.int().nonnegative(),personality:z.strictObject({
  identity:text(1000),values:text(1000),style:text(1000),boundaries:text(1000),version:text(64)}),
 image:z.string().max(300000).regex(/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/).optional(),
 knowledgeIds:z.array(text(160)).max(0),skillIds:z.array(text(160)).max(0)});
const command=z.strictObject({action:z.literal('official-save'),requestId:z.uuid(),expectedRevision:z.int().nonnegative(),
 id:z.string().regex(/^official-[0-9a-f-]{36}$/).optional(),operation:z.enum(['draft','publish','withdraw','remove']),
 draft:z.strictObject({agent,category:text(150),inputRate:text(18),outputRate:text(18),
 pricingMode:z.enum(['product','model']),modelRevision:z.int().positive().optional()}).optional()});
const latest=`SELECT DISTINCT ON (d.id) d.id,d.revision,d.draft,d.removed,p.state
 FROM teaching.official_listings d LEFT JOIN teaching.market_products p ON p.iss=d.iss AND p.id=d.id
 WHERE d.iss=$1 ORDER BY d.id,d.revision DESC`;
export async function officialListing(pool:Pool,who:Actor,body:Record<string,unknown>,config:MarketConfig){
 return inTransaction(pool,async c=>{
  const a=await marketActor(c,who,'products:manage',config.oidc);
  const {iss,sub}=a;
  if(body.action==='official-list')return {
   items:(await c.query('SELECT * FROM ('+latest+') v WHERE NOT removed',[iss])).rows,
   models:await config.models(a)};
  const parsed=command.safeParse(body);
  if(!parsed.success)return fail(400,'请核对分身内容、挂载与模型配置。');
  const b=parsed.data;
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['official:'+iss]);
  const {rows:[existing]}=await c.query('SELECT id,revision,digest FROM teaching.official_listings WHERE iss=$1 AND editor=$2 AND request_id=$3',[iss,sub,b.requestId]);
  if(existing){
   if(existing.digest!==digest(b))changed();
   return {id:existing.id,revision:existing.revision};
  }
  const id=b.id??'official-'+randomUUID();
  const {rows:[old]}=await c.query(`SELECT * FROM teaching.official_listings WHERE iss=$1 AND id=$2 ORDER BY revision DESC LIMIT 1`,[iss,id]);
  if(!!b.id!==!!old||old?.removed||(old?.revision??0)!==b.expectedRevision)changed();
  const {rows:[p]}=await c.query<Product>(head+' WHERE p.iss=$1 AND p.id=$2 FOR NO KEY UPDATE OF p',[iss,id]);
  const revision=b.expectedRevision+1,removed=b.operation==='remove',publish=b.operation==='publish';
  const active=p&&p.state!=='withdrawn';
  if(removed&&(active||(await c.query('SELECT 1 FROM teaching.market_calls WHERE iss=$1 AND product_id=$2 LIMIT 1',[iss,id])).rowCount))changed();
  if(b.operation==='withdraw'&&!active)changed();
  const draft:z.infer<typeof command>['draft']=publish||b.operation==='draft'?b.draft:old?.draft;
  if(!draft)return fail(400,'请核对分身内容。');
  const {name,intro:description,prompt,knowledge,personality}=draft.agent;
  if(!removed&&(await c.query("SELECT 1 FROM ("+latest+") s WHERE NOT removed AND id<>$2 AND lower(draft->'agent'->>'name')=lower($3)",[iss,id,name])).rowCount)changed();
  if(publish){
   if(config.paused||!description||!prompt||Object.values(personality).some(v=>!v))return fail(409,'请核对分身内容或发布状态。');
   const model=(await config.models(a)).find(m=>m.modelId===draft.agent.modelId&&m.revision===draft.modelRevision);
   if(!model)return changed();
   const {inputRate,outputRate}=draft.pricingMode==='model'?model:draft;
   if(!validPointRate(inputRate)||!validPointRate(outputRate))return fail(400,'请核对计费费率。');
   const category=await publicationCategory(c,iss,draft.category);
   const policy=await config.policy?.(c);
   for(const field of [name,description,prompt,knowledge,draft.agent.welcome,...Object.values(personality)])checkText(policy,field);
   const spec:Spec={selection:{},avatarName:name,resources:[],category,model,policy:policy?.fingerprint,
    official:{prompt,knowledge,personality},audience:'public',allowOpen:false,inputRate,outputRate,
    commissionRate:0,commissionVersion:config.commissionVersion};
   if(p)await c.query("UPDATE teaching.market_products SET version=$3,revision=$3,state='publishing',updated_at=now() WHERE iss=$1 AND id=$2",[iss,id,revision]);
   else await c.query("INSERT INTO teaching.market_products(iss,id,owner_id,owner_role,revision,version,state) VALUES($1,$2,$3,$4,$5,$5,'publishing')",[iss,id,sub,a.role,revision]);
   await c.query('INSERT INTO teaching.market_versions(iss,product_id,version,name,description,spec,digest) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [iss,id,revision,name,description,spec,digest({id,revision,name,description,spec})]);
   const {rows:[next]}=await c.query<Product>(head+' WHERE p.iss=$1 AND p.id=$2',[iss,id]);
   await enqueue(c,next,revision,true);
  }else if(active){
   await c.query("UPDATE teaching.market_products SET revision=$3,state='withdrawn',updated_at=now() WHERE iss=$1 AND id=$2",[iss,id,revision]);
   await enqueue(c,p,revision,false);
  }
  await c.query('INSERT INTO teaching.official_listings(iss,id,revision,editor,request_id,digest,draft,removed) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
   [iss,id,revision,sub,b.requestId,digest(b),draft,removed]);
  return {id,revision};
 });
}
