import {DatabaseSync} from 'node:sqlite';
import {isDeepStrictEqual} from 'node:util';
import {auditPayments} from './payment-audit.mjs';
import {paymentTables} from './payment-store.mjs';

const columns={
 settings:'id,value',merchant_secrets:'id,value',orders:'id,owner,request_id,channel,fen,units,name,status,reference,checkout,created,package_id,paid_at',
 audit:'id,actor,event,time',refund_requests:'order_id,reason,status,note,created',
 refund_receipts:'order_id,channel,reference,fen,units,actor,created,requested_at,reversed_at',
 refund_finance_records:'order_id,reference,note,actor,created',
};

// Run on a quiescent SQLite backup and its matching wallet checkpoint.
// No alias is inferred from a phone number, label or similarly spelled id.
export async function importPayments({pool,env,redis,sourcePath,apply=false}){
 const iss=env.SKILL_SESSION_ISSUER;
 if(!iss||!pool||!redis)throw Error('Missing payment reconciliation context');
 const source=sourcePath?new DatabaseSync(sourcePath,{readOnly:true}):null;
 let client;
 try{
  source?.exec('BEGIN');
  const verification=await auditPayments({source,env:{},redis});
  if(verification.issues.length||verification.pendingCredits||verification.pendingRefunds)
   throw Error('Reconcile credit, reversal and finance proofs before importing payments');
  if(source){
   const unresolved=source.prepare("SELECT count(*) AS n FROM orders WHERE status NOT IN ('closed','credited')").get().n;
   if(unresolved)throw Error('Resolve open orders at the original payment site first');
  }
  client=await pool.connect();
  await client.query('BEGIN');
  await client.query('LOCK TABLE teaching.payment_scope IN ACCESS EXCLUSIVE MODE');
  if((await client.query('SELECT 1 FROM teaching.payment_scope')).rowCount)throw Error('A payment issuer is already bound');
  const counts={};
  for(const table of paymentTables){
   const target='teaching.payment_'+table;
   if((await client.query('SELECT 1 FROM '+target+' LIMIT 1')).rowCount)throw Error('Payment destination is not empty');
   counts[table]=0;
   if(!source)continue;
   const fields=columns[table].split(',');
   const existing=source.prepare('PRAGMA table_info('+table+')').all().map(c=>c.name);
   if(!existing.length&&['refund_receipts','merchant_secrets'].includes(table))continue;
   if(existing.some(k=>!fields.includes(k)))throw Error('Unknown payment source field in '+table);
   const selected=fields.map(k=>existing.includes(k)?k:'NULL AS '+k);
   const sql='INSERT INTO '+target+' ('+columns[table]+') VALUES ('+fields.map((_,i)=>'$'+(i+1)).join(',')+') RETURNING *';
   for(const row of source.prepare('SELECT '+selected.join(',')+' FROM '+table).iterate()){
    const {rows:[copy]}=await client.query(sql,fields.map(k=>row[k]));
    for(const key of ['units','id'])if(typeof row[key]==='number')copy[key]=Number(copy[key]);
    if(!isDeepStrictEqual({...row},copy))throw Error('Payment copy mismatch in '+table);
    counts[table]++;
   }
  }
  if(counts.orders!==verification.orders)throw Error('Payment order count mismatch');
  if(counts.audit){
   const {rows:[row]}=await client.query('SELECT (max(id)+1)::text AS value FROM teaching.payment_audit');
   if(!/^[1-9][0-9]*$/.test(row.value))throw Error('Invalid payment audit sequence');
   await client.query('ALTER TABLE teaching.payment_audit ALTER COLUMN id RESTART WITH '+row.value);
  }
  await client.query('INSERT INTO teaching.payment_scope(id,iss,source_orders) VALUES(1,$1,$2)',[iss,counts.orders]);
  await client.query(apply?'COMMIT':'ROLLBACK');
  return {applied:apply,counts,legacyOwnersKeptSeparate:true};
 }catch(e){if(client)await client.query('ROLLBACK').catch(()=>{});throw e}
 finally{client?.release();source?.close()}
}

if(import.meta.main){
 const {parseArgs}=await import('node:util');
 const {values}=parseArgs({options:{apply:{type:'boolean'},empty:{type:'boolean'},'sqlite-copy':{type:'string'}}});
 if(!!values.empty===!!values['sqlite-copy'])
  throw Error('Specify exactly one of --empty or --sqlite-copy <offline backup>. Defaults to rollback.');
 const {sharedPool,closeShared}=await import('./shared-state.mjs');
 const {redisClient}=await import('./redis-client.mjs');
 const env=process.env;
 try{
  const result=await importPayments({pool:sharedPool(env),env,redis:redisClient(env),
   sourcePath:values['sqlite-copy'],apply:!!values.apply});
  console.log(JSON.stringify(result));
 }finally{await closeShared(env)}
}
