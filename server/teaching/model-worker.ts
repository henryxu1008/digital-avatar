import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {pilotRedis,pilotRedisBinding,verifyPilotDatabase,verifyPilotRedis} from '../pilot-isolation.mjs';
import {inTransaction,lockRoster} from './db.ts';
import {auditSchool} from './school-controls.ts';

type Wallet=ReturnType<typeof pilotRedis>;
type Order={id:string;duty:string;permission:'view'|'pause'|'resume';ticket:string;model_id:string;revision:string};
const positive=z.int().positive();
const entry=z.looseObject({modelId:positive,revision:positive,model:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}$/),enabled:z.boolean()});
const index=z.looseObject({ids:z.array(positive).max(1000),configs:z.array(entry).max(1000)})
 .refine(c=>c.ids.length===c.configs.length&&new Set(c.ids).size===c.ids.length&&c.ids.every((id,i)=>c.configs[i].modelId===id));
const managed={revision:positive,managedFingerprint:z.string().regex(/^[a-f0-9]{64}$/),schoolPausedBy:z.uuid().optional()};
const model=z.looseObject({...managed,managedIssuer:z.string(),model:z.string(),enabled:z.boolean()});
const defaultModel=z.looseObject({...managed,policy:z.looseObject({enabled:z.boolean()})});
const conflict={status:'conflict'};
function parse<T>(schema:z.ZodType<T>,value:unknown){
 if(typeof value!=='string')return;
 try{return schema.safeParse(JSON.parse(value)).data}catch{return}
}

// The gateway reads the catalog, per-model slot and default skill route.
// Publish all changed values plus a replay witness in one Redis operation.
// Compare raw values to avoid changing any encrypted connection or rate.
const change=`
 if redis.call('GET',KEYS[1])~=ARGV[1] or redis.call('PTTL',KEYS[1])~=-1 then return -1 end
 if redis.call('GET',KEYS[2])==ARGV[2] then return 1 end
 for i=3,5 do
  if (redis.call('GET',KEYS[i]) or '')~=ARGV[i] then return 0 end
 end
 if ARGV[8]=='' then
  redis.call('MSET',KEYS[2],ARGV[2],KEYS[3],ARGV[6],KEYS[4],ARGV[7])
 else
  redis.call('MSET',KEYS[2],ARGV[2],KEYS[3],ARGV[6],KEYS[4],ARGV[7],KEYS[5],ARGV[8])
 end
 redis.call('EXPIRE',KEYS[2],604800)
 return 1`;

async function execute(client:PoolClient,env:NodeJS.ProcessEnv,iss:string,order:Order,redis:Wallet){
 const issuer=createHash('sha256').update(iss).digest('hex');
 const catalogKey='platform-models:v1:'+issuer,slotKey='course-ai:config:'+order.model_id;
 const proofKey='model-ops:v1:'+issuer+':'+order.id;
 const {permission}=order,resume=permission==='resume';
 const modelId=Number(order.model_id),revision=Number(order.revision);
 const witness=[permission,modelId,revision].join(':');
 const applied={status:'applied',modelId,revision:revision+1,enabled:resume};
 const binding=pilotRedisBinding(env);
 await verifyPilotRedis(env,redis);
 // A previous attempt may have committed in Redis before a worker outage.
 // Reconcile the effect even if its grant was revoked in the meantime.
 if(permission!=='view'&&await redis(['GET',proofKey])===witness)return applied;
 const raw=await redis(['GET',catalogKey]);
 const catalog=parse(index,raw);
 const slot=permission==='view'?null:await redis(['GET',slotKey]);
 const skillRaw=permission==='view'?null:await redis(['GET','skill:config']);
 if(permission==='view'&&catalog?.ids.length){
  const slots=await redis(['MGET',...catalog.ids.map(id=>'course-ai:config:'+id)]);
  if(!Array.isArray(slots)||catalog.configs.some((entry,i)=>{
   const value=parse(model,slots[i]);
   return !value||value.managedIssuer!==issuer||value.revision!==entry.revision||
    value.model!==entry.model||value.enabled!==entry.enabled;
  }))return conflict;
  await verifyPilotRedis(env,redis);
 }
 if(resume){
  if(!await lockRoster(client,iss))return conflict;
  const hold=await client.query("SELECT 1 FROM teaching.school_holds WHERE iss=$1 AND target='' AND active",[iss]);
  if(hold.rowCount)return {status:'held'};
 }
 // Order authorization is checked again here, not just at submission.
 // The duty row lock prevents a concurrent revocation until commit.
 const {rows:[allowed]}=await client.query(`SELECT teaching.model_permit(duty) AS ok,
   created_at>clock_timestamp()-interval '5 minutes' AS recent
   FROM teaching.model_orders WHERE id=$1`,[order.id]);
 if(!allowed.ok||!allowed.recent)return {status:'denied'};
 if(permission==='view'){
  if(raw!==null&&!catalog)return conflict;
  // Project an explicit allowlist, never connection objects or credentials.
  return {status:'ok',models:(catalog?.configs??[]).map(({modelId,model,enabled,revision})=>({modelId,model,enabled,revision}))};
 }
 const current=parse(model,slot),published=catalog?.configs.find(c=>c.modelId===modelId);
 if(!catalog||!current||!published||current.managedIssuer!==issuer||
   published.revision!==revision||current.revision!==revision||published.model!==current.model||
   published.enabled===resume||current.enabled===resume||!!current.schoolPausedBy!==resume)return conflict;
 if(resume){
  const receipt=await client.query(`SELECT 1 FROM teaching.model_orders o JOIN teaching.model_duties d ON d.duty=o.duty
   WHERE d.iss=$1 AND d.permission='pause' AND o.id=$2 AND model_id=$3 AND revision=$4
   AND result->>'status'='applied'`,[iss,current.schoolPausedBy,modelId,revision-1]);
  if(!receipt.rowCount)return conflict;
 }
 const marker=resume?undefined:order.id;
 const next={...current,revision:revision+1,enabled:resume,schoolPausedBy:marker};
 Object.assign(published,{revision:revision+1,enabled:resume});
 const skill=parse(defaultModel,skillRaw);
 let defaultUpdate='';
 if(skill?.managedFingerprint===current.managedFingerprint&&skill.policy.enabled!==resume&&
    skill.schoolPausedBy===current.schoolPausedBy){
  if(skill.revision===Number.MAX_SAFE_INTEGER)return conflict;
  defaultUpdate=JSON.stringify({...skill,revision:skill.revision+1,schoolPausedBy:marker,policy:{...skill.policy,enabled:resume}});
 }
 const result=await redis(['EVAL',change,5,binding.key,proofKey,catalogKey,slotKey,'skill:config',
  binding.tag,witness,String(raw),String(slot),String(skillRaw??''),JSON.stringify(catalog),JSON.stringify(next),defaultUpdate]);
 if(result===0)return conflict;
 if(result!==1)throw Error('Model store unavailable');
 return applied;
}

export async function processModelOrder(pool:Pool,env:NodeJS.ProcessEnv,redis:Wallet=pilotRedis(env,AbortSignal.timeout(15000))){
 const iss=env.SKILL_SESSION_ISSUER;
 if(!iss||env.PILOT_ISOLATION!=='true'||!env.SCHOOL_OIDC_ISSUER||env.OPENAI_ADMIN_KEY)throw Error('OIDC pilot required');
 return inTransaction(pool,async client=>{
  await verifyPilotDatabase(env,client);
  const {rows:[order]}=await client.query<Order>(`SELECT o.id,o.duty,d.permission,o.ticket,o.model_id,o.revision
   FROM teaching.model_orders o JOIN teaching.model_duties d ON d.duty=o.duty
   WHERE d.iss=$1 AND o.result IS NULL ORDER BY o.created_at,o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED`,[iss]);
  if(!order)return false;
  const result=await execute(client,env,iss,order,redis);
  await auditSchool(client,iss,{action:'models.'+order.permission+'.'+result.status,ticket:order.ticket,
   changes:['order:'+order.id,'duty:'+order.duty]});
  await client.query(`UPDATE teaching.model_orders SET completed_at=clock_timestamp(),processed_by=session_user,result=$2
   WHERE id=$1`,[order.id,result]);
  return true;
 });
}
