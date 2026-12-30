import type {Pool,PoolClient} from 'pg';
import {inTransaction} from './db.ts';
import type {AgentInput} from '../../shared/agent-api.ts';
import type {ConversationModels} from '../../shared/conversation-api.ts';
import type {Actor} from './context.ts';

type Model=ConversationModels['items'][number];
export type Spec={
 selection:AgentInput;avatarName:string;resources:string[];model:Model;audience:'public'|'campus'|'course';
 official?:{prompt:string;knowledge:string;personality:Record<string,string>};
 category?:string;courseId?:number;allowOpen:boolean;inputRate:string;outputRate:string;commissionRate:number;commissionVersion:string;
 policy?:string;
};
export type Product={
 iss:string;id:string;owner_id:string;owner_role:Actor['role'];version:number;revision:number;
 state:'pending'|'rejected'|'publishing'|'live'|'withdrawn';name:string;description:string;reason?:string;
 spec:Spec;digest:string;updated_at?:Date;
};
type Target='pricing'|'share'|'open';
export type Copies={
 usesClient?:boolean;
 deliver:(target:Target,v:ReturnType<typeof projection>,client?:PoolClient)=>Promise<void>;
 verify:(target:Target,v:ReturnType<typeof projection>,client?:PoolClient)=>Promise<boolean>;
};
export const head=`SELECT p.*,v.name,v.description,v.spec,v.digest FROM teaching.market_products p
 JOIN teaching.market_versions v ON (v.iss,v.product_id,v.version)=(p.iss,p.id,p.version)`;
export function projection(p:Product,active=true){
 const {id,version,revision,digest,name,description,owner_id:ownerId,spec:s}=p;
 return {id,version,revision,active,digest,name,description,ownerId:s.official?'platform':ownerId,modelId:s.model.modelId,allowOpen:s.allowOpen,
  audience:s.audience,inputRate:s.inputRate,outputRate:s.outputRate};
}
export async function enqueue(c:PoolClient,p:Product,revision:number,active:boolean){
 await c.query(`INSERT INTO teaching.market_deliveries(iss,product_id,version,revision,target,active)
  SELECT $1,$2,$3,$4,t,$5 FROM unnest('{pricing,share,open}'::text[]) t`,[p.iss,p.id,p.version,revision,active]);
}

const targets=['pricing','share','open'] as const;
// A receipt proves delivery, not durability of the receiver. A missing cache
// entry closes the read and re-queues that projection on the next sweep.
export async function intact(p:Product,copies:Copies,c?:PoolClient){
 const v=projection(p);
 if(c&&copies.usesClient){
  // A PG transaction owns exactly one connection. Never queue concurrent
  // client.query calls on it or borrow another slot from the request pool.
  for(const target of targets)if(!await copies.verify(target,v,c).catch(()=>false))return false;
  return true;
 }
 return (await Promise.all(targets.map(t=>copies.verify(t,v).catch(()=>false)))).every(Boolean);
}
export async function recoverPublications(pool:Pool,iss:string,copies:Copies,id?:string){
 const {rows}=await pool.query(`SELECT d.product_id,d.revision,d.target FROM teaching.market_deliveries d
  JOIN teaching.market_products p ON p.iss=d.iss AND p.id=d.product_id AND p.revision=d.revision
  WHERE d.iss=$1 AND delivered_at IS NULL AND (CASE WHEN $2::text IS NULL THEN due_at<=now() ELSE product_id=$2 END)
  ORDER BY due_at,product_id,d.revision DESC LIMIT 60`,[iss,id]);
 for(const d of rows){
  await inTransaction(pool,async c=>{
   const keys=[iss,d.product_id,d.revision,d.target];
   const {rows:[current]}=await c.query<Product&{active:boolean}>(`
    SELECT p.iss,p.id,p.revision,p.owner_id,d.version,d.active,v.name,v.description,v.spec,v.digest
    FROM teaching.market_deliveries d JOIN teaching.market_products p ON p.iss=d.iss AND p.id=d.product_id
    JOIN teaching.market_versions v ON (v.iss,v.product_id,v.version)=(d.iss,d.product_id,d.version)
    WHERE d.iss=$1 AND d.product_id=$2 AND d.revision=$3 AND d.target=$4 AND delivered_at IS NULL
    FOR SHARE OF p FOR UPDATE OF d SKIP LOCKED`,keys);
   // A stale job is superseded, never mark it as delivered.
   if(!current||current.revision!==d.revision)return;
   const v=projection(current,current.active);
   let success;
   try{await copies.deliver(d.target,v,c);success=await copies.verify(d.target,v,c)}catch{success=false}
   await c.query(`UPDATE teaching.market_deliveries SET attempts=attempts+1,
    delivered_at=CASE WHEN $5 THEN clock_timestamp() END,
    due_at=now()+least(attempts+1,10)*interval '15 seconds'
    WHERE iss=$1 AND product_id=$2 AND revision=$3 AND target=$4`,[...keys,success]);
  });
 }
 // Separate statement so two workers finishing different receivers cannot
 // both miss the other's commit and leave an accepted product stuck.
 await pool.query(`UPDATE teaching.market_products p SET state='live',updated_at=clock_timestamp()
  WHERE iss=$1 AND state='publishing' AND ($2::text IS NULL OR id=$2) AND 3=(
   SELECT count(*) FROM teaching.market_deliveries d WHERE d.iss=p.iss AND d.product_id=p.id
   AND d.revision=p.revision AND d.version=p.version AND active AND delivered_at IS NOT NULL)`,[iss,id]);
}
export async function repairCopies(pool:Pool,iss:string,copies:Copies,after:string){
 const {rows}=await pool.query<Product>(head+` WHERE p.iss=$1 AND p.state='live' AND p.id>$2 ORDER BY p.id LIMIT 40`,[iss,after]);
 for(const p of rows){
  if(!await intact(p,copies))await pool.query(`UPDATE teaching.market_deliveries
    SET delivered_at=NULL,due_at=now() WHERE iss=$1 AND product_id=$2 AND revision=$3 AND delivered_at IS NOT NULL`,
   [iss,p.id,p.revision]);
 }
 return rows.length===40?rows.at(-1)!.id:'';
}
