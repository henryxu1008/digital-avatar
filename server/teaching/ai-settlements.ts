import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {fail} from './context.ts';
import {inTransaction} from './db.ts';

type Intent={id:string;iss:string;requestKey:string;step?:number;units:number|string};
type State='pending'|'confirmed'|'declined'|'mismatch';
type Redis=(command:(number|string)[])=>Promise<unknown>;
const marker=(id:string)=>'ai:proof:'+id;
const proof=(intent:Intent)=>createHash('sha256')
 .update(JSON.stringify([intent.id,intent.iss,intent.requestKey,intent.step??1,String(intent.units)])).digest('hex');

// Keep an opaque, short-lived proof alongside the original atomic wallet
// operation. A missing proof never authorizes another debit or a refund.
export async function prepareSettlement(pool:Pool,intent:Intent){
 if(!Number.isSafeInteger(intent.units)||Number(intent.units)<0)fail(503,'模型结算金额无效。');
 const {iss,requestKey,id,units,step=1}=intent;
 const result=await pool.query(`INSERT INTO teaching.ai_settlements AS s(invocation_id,iss,request_key,units,step)
  SELECT $1,$2,$3,$4,$5 WHERE EXISTS (SELECT 1 FROM teaching.studio_provider_calls
   WHERE invocation_id=$1 AND iss=$2 AND batch_key=$3 AND step=$5)
  ON CONFLICT (invocation_id) DO UPDATE SET state='pending',updated_at=clock_timestamp()
   WHERE s.state='declined' AND s.iss=$2 AND s.request_key=$3 AND s.units=$4 AND s.step=$5`,[id,iss,requestKey,units,step])
  .catch(error=>{if(error.code==='23505')fail(409,'模型请求已有结算记录。');throw error});
 if(!result.rowCount)fail(409,'模型结算已登记，请核对原回执。');
 return {marker:marker(id),proof:proof(intent)};
}

export async function finishSettlement(pool:Pool,intent:Intent,state:State){
 await inTransaction(pool,client=>applyDecision(client,intent,state));
}

async function applyDecision(client:PoolClient,intent:Intent,state:State){
 const {id,iss,requestKey,units,step=1}=intent;
 const {rowCount}=await client.query(`UPDATE teaching.ai_settlements SET state=$3,updated_at=clock_timestamp()
  WHERE invocation_id=$1 AND iss=$2 AND state='pending' AND request_key=$4 AND units=$5 AND step=$6`,
 [id,iss,state,requestKey,units,step]);
 if(!rowCount||state!=='confirmed')return;
 // A wallet proof can confirm payment, but cannot supply a missing Studio verdict.
 await client.query(`UPDATE teaching.studio_provider_calls
  SET receipt_confirmed=true,outcome=CASE WHEN outcome='received' THEN 'validated' ELSE outcome END
  WHERE invocation_id=$1 AND iss=$2 AND batch_key=$3 AND step=$4 AND NOT receipt_confirmed
   AND (outcome IN ('validated','rejected') OR (channel<>'studio' AND outcome='received'))`,
 [id,iss,requestKey,step]);
}

// A queue worker can receive the original wallet receipt after a transport
// failure. Serialize it with proof reconciliation and never supersede a
// conflicting decision, another step, or a different points amount.
export async function confirmStudioCalls(pool:Pool,scope:{iss:string;batchKey:string;step:number},id:string,points:number){
 const {iss,batchKey,step}=scope;
 const conflict='已结算内容与当前步骤不匹配，请核对积分用量。';
 await inTransaction(pool,async client=>{
  const {rows:[intent]}=await client.query<{state:State;units:string;request_key:string;step:number}>(`
   SELECT state,units,request_key,step FROM teaching.ai_settlements
   WHERE invocation_id=$1 AND iss=$2 FOR UPDATE`,[id,iss]);
  if(intent){
   const units=Number(intent.units);
   if(intent.request_key!==batchKey||intent.step!==step||!Number.isSafeInteger(units)||units/10000!==points||
    (intent.state!=='pending'&&intent.state!=='confirmed'))fail(409,conflict);
   if(intent.state==='pending')await applyDecision(client,{id,iss,requestKey:batchKey,step,units},'confirmed');
   return;
  }
  // Before migration 021 there was no settlement table and no lease.
  // A modern receipt without an intent requires manual reconciliation.
  const {rowCount}=await client.query(`UPDATE teaching.studio_provider_calls SET receipt_confirmed=true
   WHERE iss=$1 AND channel='studio' AND batch_key=$2 AND step=$3 AND invocation_id=$4
    AND lease_until IS NULL AND outcome IN ('validated','rejected')`,[iss,batchKey,step,id]);
  if(!rowCount)fail(409,conflict);
 });
}

export async function reconcileSettlements(pool:Pool,iss:string,redis:Redis){
 const {rows}=await pool.query<Intent>(`SELECT invocation_id AS id,iss,request_key AS "requestKey",step,units
  FROM teaching.ai_settlements WHERE iss=$1 AND state='pending'
   AND updated_at<clock_timestamp()-interval '30 seconds'
  ORDER BY updated_at,invocation_id LIMIT 100`,[iss]);
 if(!rows.length)return;
 const results=await redis(['MGET',...rows.map(row=>marker(row.id))]);
 if(!Array.isArray(results)||results.length!==rows.length)throw Error('Invalid settlement proof result');
 for(const [index,row] of rows.entries()){
  const actual=results[index];
  const state=actual===null?'pending':actual===proof(row)?'confirmed':'mismatch';
  // Touch missing proofs so a backlog cannot starve later recoverable rows.
  await finishSettlement(pool,row,state);
 }
}
