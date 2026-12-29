import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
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
 await inTransaction(pool,async client=>{
  const {rowCount}=await client.query(`UPDATE teaching.ai_settlements SET state=$3,updated_at=clock_timestamp()
   WHERE invocation_id=$1 AND iss=$2 AND state='pending' AND request_key=$4 AND units=$5`,
  [intent.id,intent.iss,state,intent.requestKey,intent.units]);
  if(!rowCount||state!=='confirmed')return;
  // Studio also confirms its own receipt after the worker reads it back.
  // Preserve item verdicts and never label network errors as valid content.
  await client.query(`UPDATE teaching.studio_provider_calls
   SET receipt_confirmed=true,outcome=CASE WHEN outcome='received' THEN 'validated' ELSE outcome END
   WHERE invocation_id=$1 AND iss=$2 AND NOT receipt_confirmed AND outcome IN ('received','validated','rejected')`,
  [intent.id,intent.iss]);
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
