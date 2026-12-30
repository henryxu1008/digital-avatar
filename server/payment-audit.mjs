import {isSharedPayment,marketOwner,paymentStore} from './payment-store.mjs';
import {DatabaseSync} from 'node:sqlite';
import {redisClient} from './redis-client.mjs';

const visitor = id => typeof id === 'string' && /^visitor:[-\w.:]{1,120}$/.test(id);

// Run against a quiescent pair of snapshots. This module must never call
// createPaymentService, which migrates SQLite and can resume pending credits.
async function proofs(redis, prefix) {
 const markers = new Map();
 let cursor = '0';
 do {
  const [next, keys] = await redis(['SCAN', cursor, 'MATCH', prefix+'*', 'COUNT', 200]);
  cursor = String(next);
  if (!keys.length) continue;
  const values = await redis(['MGET', ...keys]);
  if (!Array.isArray(values) || values.length !== keys.length) throw Error('支付凭证读取不完整');
  for (const [index, key] of keys.entries()) {
   const value = values[index];
   if (typeof value !== 'string') throw Error('支付凭证类型无效或扫描期间已变更');
   let row;
   try { row = JSON.parse(value) } catch { /* reported as mismatched below */ }
   markers.set(key.slice(prefix.length), row ?? {});
  }
 } while (cursor !== '0');
 return markers;
}

export function matchesPaymentProof(order, row, sign) {
 return row && row.owner === order.owner && row.orderId === order.id && row.channel === order.channel &&
  row.amount === sign * order.units / 10000 && Number.isFinite(Date.parse(row.time)) &&
  (sign === 1 ? row.kind===undefined : row.kind === 'refund' && row.id === 'refund:'+order.id);
}

export async function auditPayments({env=process.env, redis=redisClient(env),pool,source}={}) {
 const pg=isSharedPayment(env);
 const credits = await proofs(redis, 'payment:credited:');
 const reversals = await proofs(redis, 'payment:reversed:');
 const report = {configured:pg||!!env.PAYMENT_DB, orders:0, paidFen:0, creditedUnits:0, externalRefundFen:0, reversedUnits:0,
  financeRecords:0, pendingCredits:0, pendingRefunds:0, issues:[]};
 const issue = (o, reason) => report.issues.push({accountId:o.owner || '',orderId:o.id,reason});
 const add = (field,n) => {
  if (!Number.isSafeInteger(report[field]+n)) throw Error('超出支付核账整数范围');
  report[field]+=n;
 };
 if (pg||source||env.PAYMENT_DB) {
  const db = pg?await paymentStore(env,null,pool):source??new DatabaseSync(env.PAYMENT_DB,{readOnly:true});
  try {
   if(!pg&&!source)db.exec('BEGIN');
   const has = table => pg||!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
   const external = has('refund_receipts');
   if (has('orders')) {
    const sql = `SELECT o.id,o.owner,o.channel,o.fen,o.units,o.status,o.reference,
      r.status AS refund, f.reference AS finance,
      ${external ? 'x.reference AS receipt,x.fen AS refund_fen,x.channel AS refund_channel,x.units AS refund_units,x.reversed_at' : 'NULL AS receipt'}
     FROM orders o
      LEFT JOIN refund_requests r ON r.order_id=o.id
      LEFT JOIN refund_finance_records f ON f.order_id=o.id
      ${external ? 'LEFT JOIN refund_receipts x ON x.order_id=o.id' : ''}`;
    async function* orders(){
     if(!pg){yield* db.prepare(sql).iterate();return}
     let after=null;
     const query=db.prepare(sql+' WHERE (?::text IS NULL OR o.id>?) ORDER BY o.id LIMIT 250');
     for(;;){
      const page=await query.all(after,after);
      yield* page;
      if(page.length<250)return;
      after=page.at(-1).id;
     }
    }
    for await (const o of orders()) {
     report.orders++;
     const credit = credits.get(o.id), reversal = reversals.get(o.id);
     credits.delete(o.id);reversals.delete(o.id);
     if (!visitor(o.owner)&&!(pg&&marketOwner(o.owner)) || !['wechat','alipay'].includes(o.channel) ||
         !Number.isSafeInteger(o.fen) || o.fen<=0 || !Number.isSafeInteger(o.units) || o.units<=0) {
      issue(o,'invalid_payment_order'); continue;
     }
     const paid = ['paid_pending_credit','credited'].includes(o.status);
     if (paid) add('paidFen',o.fen);
     if (paid!==!!o.reference || !paid && !['pending','creation_failed','closed','review_required'].includes(o.status))
      issue(o,'invalid_payment_status');
     if (o.status==='review_required') issue(o,'payment_review_required');
     if (credit && (!paid || !matchesPaymentProof(o,credit,1))) issue(o,'payment_credit_mismatch');
     else if (credit) add('creditedUnits',o.units);
     else if (o.status==='credited') issue(o,'payment_credit_missing');
     if (o.status==='paid_pending_credit') {
      report.pendingCredits++;
      issue(o,credit?'payment_status_pending':'payment_credit_pending');
     }
     if (o.refund && (o.status!=='credited' || !['requested','rejected','forwarded','received','reversing','reversed','recorded'].includes(o.refund)))
      issue(o,'invalid_refund_status');
     if (o.refund && !['recorded','rejected'].includes(o.refund)) report.pendingRefunds++;
     if (o.finance) report.financeRecords++;
     if (!!o.finance!==(o.refund==='recorded')) issue(o,'refund_finance_mismatch');
     const expectsReceipt = ['received','reversing','reversed','recorded'].includes(o.refund);
     if (!!o.receipt!==expectsReceipt || o.receipt && (o.refund_fen!==o.fen || o.refund_channel!==o.channel || o.refund_units!==o.units))
      issue(o,'refund_external_mismatch');
     else if (o.receipt) add('externalRefundFen',o.fen);
     if (reversal && (!o.receipt || !credit || !matchesPaymentProof(o,reversal,-1))) issue(o,'refund_reversal_mismatch');
     else if (reversal) add('reversedUnits',o.units);
     const confirmed = ['reversed','recorded'].includes(o.refund);
     if (reversal && !confirmed && o.refund!=='reversing' || !reversal && confirmed || !!o.reversed_at!==confirmed)
      issue(o,'refund_proof_mismatch');
     if (o.receipt && !confirmed) issue(o,reversal?'refund_status_pending':'refund_reversal_pending');
     if (o.refund==='reversed') issue(o,'refund_finance_pending');
    }
    for (const o of await db.prepare(`SELECT order_id AS id FROM (
     SELECT order_id FROM refund_requests UNION SELECT order_id FROM refund_finance_records
     ${external ? 'UNION SELECT order_id FROM refund_receipts' : ''}
    ) AS refunds WHERE NOT EXISTS (SELECT 1 FROM orders WHERE id=order_id)`).all()) issue(o,'orphan_refund');
    for (const o of await db.prepare(`SELECT o.id,o.owner FROM refund_finance_records f JOIN orders o ON o.id=f.order_id
     WHERE f.reference IN (SELECT reference FROM refund_finance_records GROUP BY reference HAVING COUNT(*)>1)`).all())
     issue(o,'duplicate_finance_reference');
   }
  } finally { if(!source)db.close() }
 }
 for (const [id,row] of credits) issue({id,owner:row.owner},'orphan_payment_credit');
 for (const [id,row] of reversals) issue({id,owner:row.owner},'orphan_payment_reversal');
 return report;
}
