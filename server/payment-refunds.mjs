import {reverseScript} from './payment-scripts.mjs';
import {matchesPaymentProof} from './payment-audit.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const now=()=>new Date().toISOString();

export function atomic(db,fn) {
 db.exec('BEGIN IMMEDIATE');
 try {
  const result=fn();
  db.exec('COMMIT');
  return result;
 } catch (e) {
  db.exec('ROLLBACK');
  throw e;
 }
}

export function refundOperations({db,byId,shared,audit,walletReady}) {
 db.exec(`CREATE TABLE IF NOT EXISTS refund_receipts (
  order_id TEXT PRIMARY KEY REFERENCES orders(id), channel TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE, fen INTEGER NOT NULL, units INTEGER NOT NULL,
  actor TEXT NOT NULL, created TEXT NOT NULL, requested_at TEXT, reversed_at TEXT
 )`);
 const request=id=>db.prepare('SELECT * FROM refund_requests WHERE order_id=?').get(id);
 const receipt=id=>db.prepare('SELECT * FROM refund_receipts WHERE order_id=?').get(id);
 const record=id=>db.prepare('SELECT reference,note,actor,created FROM refund_finance_records WHERE order_id=?').get(id);
 const change=(id,from,to)=>{
  const changed=db.prepare('UPDATE refund_requests SET status=? WHERE order_id=? AND status=?').run(to,id,from);
  if(!changed.changes)throw fail(409,'退款申请状态已变更，请刷新订单。');
 };
 const reference=value=>{
  if(typeof value!=='string'||!/^[-A-Za-z0-9_]{3,100}$/.test(value.trim()))throw fail(400,'请填写有效凭证编号。');
  return value.trim();
 };
 function submit(o,actor,b){
  const reason=typeof b.reason==='string'?b.reason.trim():'';
  if(!reason||reason.length>500)throw fail(400,'请填写退款原因');
  atomic(db,()=>{
   const existing=request(o.id);
   if(existing?.reason===reason)return;
   if(o.status!=='credited'||!o.reference||existing)throw fail(409,'此订单不可申请退款或已申请');
   db.prepare('INSERT INTO refund_requests(order_id,reason,status,created) VALUES(?,?,?,?)').run(o.id,reason,'requested',now());
   audit(actor.sub,'申请退款 '+o.id);
  });
 }
 function review(actor,b) {
  if(!['forwarded','rejected'].includes(b.decision)||typeof b.note!=='string'||!b.note.trim()||b.note.length>500)throw fail(400,'请填写处理说明');
  atomic(db,()=>{
   const r=request(b.id);
   if(r?.status===b.decision&&r.note===b.note.trim())return;
   change(b.id,'requested',b.decision);
   db.prepare('UPDATE refund_requests SET note=? WHERE order_id=?').run(b.note.trim(),b.id);
   audit(actor.sub,'处理退款申请 '+b.id+' '+b.decision);
  });
 }
 function receive(actor,b,o) {
  const ref=reference(b.reference);
  if(!b.channel||b.channel!==o.channel||b.fen!==o.fen||b.confirmed!==true)throw fail(400,'请核对渠道、原单全额退款金额和外部回单。');
  atomic(db,()=>{
   const old=receipt(o.id);
   if(old?.reference===ref && old.fen===o.fen && old.channel===o.channel && old.units===o.units)return;
   if(db.prepare('SELECT 1 FROM refund_receipts WHERE reference=?').get(ref))throw fail(409,'外部退款回单编号已使用。');
   change(o.id,'forwarded','received');
   db.prepare('INSERT INTO refund_receipts(order_id,channel,reference,fen,units,actor,created) VALUES(?,?,?,?,?,?,?)')
    .run(o.id,o.channel,ref,o.fen,o.units,actor.sub,now());
   audit(actor.sub,'核对外部全额退款回单 '+o.id);
  });
 }
 async function recordFinance(actor,b,o) {
  const ref=reference(b.reference);
  if(typeof b.note!=='string'||!b.note.trim()||b.note.length>500||b.confirmed!==true)throw fail(400,'请填写财务凭证编号、说明并确认已完成外部处理和钱包核对');
  if(!record(o.id)){
   if(!receipt(o.id)?.reversed_at)throw fail(409,'请先核对外部退款回单并完成积分冲正。');
   if(!walletReady())throw fail(503,'钱包服务尚未就绪');
   const [credit,reversal]=await shared()(['MGET','payment:credited:'+o.id,'payment:reversed:'+o.id]);
   if(!matchesPaymentProof(o,JSON.parse(credit),1)||!matchesPaymentProof(o,JSON.parse(reversal),-1))
    throw fail(409,'充值或冲正凭证不匹配，请人工核对。');
  }
  atomic(db,()=>{
   const old=record(o.id);
   if(old?.reference===ref&&old.note===b.note.trim())return;
   const x=receipt(o.id);
   if(!x?.reversed_at||x.fen!==o.fen||x.units!==o.units||x.channel!==o.channel)throw fail(409,'请先核对外部退款回单并完成积分冲正。');
   if(db.prepare('SELECT 1 FROM refund_finance_records WHERE reference=?').get(ref))throw fail(409,'财务凭证编号已使用。');
   change(o.id,'reversed','recorded');
   db.prepare('INSERT INTO refund_finance_records(order_id,reference,note,actor,created) VALUES(?,?,?,?,?)').run(o.id,ref,b.note.trim(),actor.sub,now());
   audit(actor.sub,'登记财务处理 '+o.id);
  });
 }
 // Only a finance operator may accept a new reversal. A restart may finish
 // that same operation, with the original amount, timestamp and proof key.
 const flights=new Map();
 function reverse(o,actor) {
  if(!walletReady())throw fail(503,'钱包服务尚未就绪');
  if(flights.has(o.id))return flights.get(o.id);
  const flight=(async()=>{
   const x=atomic(db,()=>{
    const r=request(o.id),x=receipt(o.id);
    if(o.status!=='credited'||!o.reference||!x||x.fen!==o.fen||x.units!==o.units||x.channel!==o.channel)
     throw fail(409,'退款回单与原单不匹配。');
    if(['reversed','recorded'].includes(r?.status)&&x.reversed_at)return;
    if(r?.status==='received'&&actor){
     change(o.id,'received','reversing');
     x.requested_at=now();
     db.prepare('UPDATE refund_receipts SET requested_at=? WHERE order_id=?').run(x.requested_at,o.id);
     audit(actor.sub,'申请积分冲正 '+o.id);
    }else if(r?.status!=='reversing'||!x.requested_at)throw fail(409,'未受理积分冲正。');
    return x;
   });
   if(!x)return;
   const row=JSON.stringify({id:'refund:'+o.id,kind:'refund',orderId:o.id,owner:o.owner,amount:-o.units/10000,channel:o.channel,time:x.requested_at});
   const result=await shared()(['EVAL',reverseScript,4,'wallet:units:'+o.owner,'payment:reversed:'+o.id,'payment:ledger:'+o.owner,
    'payment:credited:'+o.id,o.units,row]);
   if(result===-1){
    atomic(db,()=>{
     change(o.id,'reversing','received');
     audit('payment-service','可用积分不足，冲正退回财务核对 '+o.id);
    });
    throw fail(409,'可用积分不足，请人工核对。');
   }
   if(result!==1&&result!==0)throw fail(503,'积分冲正凭证异常，请人工核对。');
   atomic(db,()=>{
    if(receipt(o.id)?.reversed_at)return;
    change(o.id,'reversing','reversed');
    db.prepare('UPDATE refund_receipts SET reversed_at=? WHERE order_id=?').run(now(),o.id);
    audit('payment-service','完成积分冲正 '+o.id);
   });
  })().finally(()=>flights.delete(o.id));
  flights.set(o.id,flight);
  return flight;
 }
 async function finance(actor,b) {
  if(!actor.permissions.includes('payments:finance'))throw fail(403,'需要财务登记权限');
  const o=byId(b.id);
  if(!o||o.status!=='credited'||!o.reference)throw fail(409,'原充值订单未到账。');
  if(b.op==='refund-receipt')return receive(actor,b,o);
  if(b.op==='record-refund')return recordFinance(actor,b,o);
  if(b.confirmed!==true||b.points!==o.units/10000)throw fail(400,'请核对原单冲正积分。');
  await reverse(o,actor);
 }
 return {request,receipt,record,submit,review,finance,reverse};
}
