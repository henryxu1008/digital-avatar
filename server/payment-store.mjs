import {AsyncLocalStorage} from 'node:async_hooks';
import {resolve} from 'node:path';
import {sharedPool} from './shared-state.mjs';

export const paymentTables=['settings','merchant_secrets','orders','refund_requests','refund_receipts','refund_finance_records','audit'];
const legacyLocks=new AsyncLocalStorage();
const legacyQueues=new Map();
// Node 22 does not implement the browser Web Locks API. Keep a process-local
// FIFO per SQLite file. SQL BEGIN IMMEDIATE still provides the cross-process
// write lock. The finally block releases even after failed callbacks.
function serializeLegacy(key,run){
 const previous=legacyQueues.get(key)??Promise.resolve();
 let release;
 const next=new Promise(resolve=>{release=resolve});
 legacyQueues.set(key,next);
 return previous.then(run).finally(()=>{
  release();
  if(legacyQueues.get(key)===next)legacyQueues.delete(key);
 });
}
export function isSharedPayment(env){
 if(env.PAYMENT_STORE&&!['postgres','sqlite'].includes(env.PAYMENT_STORE)||
    env.PAYMENT_STORE==='postgres'&&env.PAYMENT_DB)throw unavailable();
 return env.PAYMENT_STORE==='postgres';
}
export const marketOwner=id=>typeof id==='string'&&/^visitor-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
const unavailable=()=>Object.assign(Error('支付数据尚未完成校方核对。'),{status:503});

// Both drivers execute the same fixed statements. Only parameter markers,
// qualified table names and the substring function differ between drivers.
export function paymentStatement(sql){
 let n=0;
 return sql.replace(/\b(FROM|INTO|UPDATE|JOIN) (\w+)/g,(match,op,table)=>
  paymentTables.includes(table)?op+' teaching.payment_'+table:match)
  .replaceAll('instr(','strpos(').replaceAll('?',()=>'$'+ ++n);
}

export async function paymentStore(env,sqlite,pool){
 if(!isSharedPayment(env)){
  // An async transaction must have exclusive use of its SQLite connection
  // across awaits, including reads by other requests on the same instance.
  const key='payments:'+resolve(env.PAYMENT_DB);
  const access=fn=>legacyLocks.getStore()===sqlite?fn():serializeLegacy(key,()=>legacyLocks.run(sqlite,fn));
  return {prepare(sql){
   const statement=sqlite.prepare(sql);
   return Object.fromEntries(['get','all','run'].map(mode=>[mode,(...values)=>access(()=>statement[mode](...values))]));
  },close:()=>sqlite.close(),transaction:fn=>access(async()=>{
   sqlite.exec('BEGIN IMMEDIATE');
   try{const result=await fn();sqlite.exec('COMMIT');return result}
   catch(e){sqlite.exec('ROLLBACK');throw e}
  })};
 }
 pool??=sharedPool(env);
 const issuer=env.SKILL_SESSION_ISSUER;
 if(!issuer||env.PAYMENT_DB)throw unavailable();
 const context=new AsyncLocalStorage();
 const verify=async client=>{
  const {rows:[scope]}=await client.query('SELECT iss FROM teaching.payment_scope WHERE id=1');
  if(scope?.iss!==issuer)throw unavailable();
 };
 await verify(pool);
 const transaction=async(fn,write=true)=>{
  if(context.getStore())return fn();
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   await verify(client);
   // No channel or wallet network calls are made under this lock.
   if(write)await client.query("SELECT pg_advisory_xact_lock(hashtextextended('market-payments',0))");
   const result=await context.run(client,fn);
   await client.query('COMMIT');return result;
  }catch(e){
   await client.query('ROLLBACK').catch(()=>{});
   if(e.code==='23505')throw Object.assign(Error('订单或凭证已存在，请核对原单。'),{status:409});
   throw e;
  }finally{client.release()}
 };
 return {transaction,close(){},prepare(sql){
  const source=paymentStatement(sql);
  const query=(values,write=false)=>transaction(async()=>{
   const result=await context.getStore().query(source,values);
   for(const r of result.rows)for(const field of ['units','n','refund_units']){
    if(r[field]!=null){r[field]=Number(r[field]);if(!Number.isSafeInteger(r[field]))throw unavailable()}
   }
   return result;
  },write);
  return {get:async(...v)=>(await query(v)).rows[0],all:async(...v)=>(await query(v)).rows,
   run:async(...v)=>({changes:(await query(v,true)).rowCount})};
 }};
}
