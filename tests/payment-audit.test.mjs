import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {auditPayments} from '../server/payment-audit.mjs';

function fixture(t) {
 const dir = mkdtempSync(join(tmpdir(),'payment-audit-'));
 let db;
 t.after(()=>{if(db?.isOpen)db.close();rmSync(dir,{recursive:true,force:true})});
 const env = {PAYMENT_DB:join(dir,'orders.sqlite')}, markers = new Map();
 const redis = async ([cmd,...args]) => {
  if (cmd==='MGET') return args.map(key=>markers.get(key));
  assert.equal(cmd,'SCAN','only read commands allowed');
  const keys=[...markers.keys()].filter(k=>k.startsWith(args[2].slice(0,-1)));
  const cursor=Number(args[0]);
  return [cursor+80>=keys.length?'0':String(cursor+80),keys.slice(cursor,cursor+80)];
 };
 const init = () => {
  db = new DatabaseSync(env.PAYMENT_DB);
  db.exec(`CREATE TABLE orders(id TEXT PRIMARY KEY,owner TEXT,channel TEXT,fen INTEGER,units INTEGER,status TEXT,reference TEXT);
   CREATE TABLE refund_requests(order_id TEXT PRIMARY KEY,status TEXT);
   CREATE TABLE refund_finance_records(order_id TEXT PRIMARY KEY,reference TEXT);`);
  return db;
 };
 return {redis,env,init,markers};
}
const owner='visitor:V001';
function entry(orderId,reverse=false) {
 return JSON.stringify({owner,orderId,amount:reverse?-100:100,channel:'wechat',time:'2026-12-30T03:00:00Z',
  ...(reverse?{kind:'refund',id:'refund:'+orderId}:{})});
}

test('payment audit reads every order and marker without migrating, crediting or touching the source', async t=>{
 const f=fixture(t);
 await assert.rejects(auditPayments(f));
 assert.equal(existsSync(f.env.PAYMENT_DB),false);
 const db=f.init();
 db.exec('BEGIN');
 const insert=db.prepare("INSERT INTO orders VALUES(?,?,'wechat',1000,1000000,?,?)");
 for(let i=1;i<=1002;i++){
  const id=String(i);
  insert.run(id,owner,i>1000?'paid_pending_credit':'credited','payment-'+id);
  if(i!==1001)f.markers.set('payment:credited:'+id,entry(id));
 }
 db.exec("INSERT INTO refund_requests VALUES('1','recorded'); INSERT INTO refund_finance_records VALUES('1','A'); COMMIT");
 db.close();
 const data=readFileSync(f.env.PAYMENT_DB);
 const report=await auditPayments(f);
 assert.deepEqual(readFileSync(f.env.PAYMENT_DB),data);
 assert.equal(report.orders,1002);
 assert.equal(report.paidFen,1002000);
 assert.equal(report.creditedUnits,1001000000);
 assert.equal(report.pendingCredits,2);
 assert.equal(report.financeRecords,1);
 assert.equal(report.externalRefundFen,0);
 assert.equal(report.reversedUnits,0);
 assert.deepEqual(report.issues.map(i=>i.reason).sort(),[
  'payment_credit_pending','payment_status_pending','refund_external_mismatch','refund_proof_mismatch']);
});

test('payment audit matches receipt, negative wallet proof and finance separately, detects orphan records', async t=>{
 const f=fixture(t);
 const db=f.init();
 db.exec(`CREATE TABLE refund_receipts(order_id TEXT PRIMARY KEY,reference TEXT,channel TEXT,fen INTEGER,units INTEGER,reversed_at TEXT);
  INSERT INTO orders VALUES('1','visitor:V001','wechat',1000,1000000,'credited','trade1');
  INSERT INTO refund_requests VALUES('1','recorded');
  INSERT INTO refund_receipts VALUES('1','external','wechat',1000,1000000,'2026-12-30T03:00:00Z');
  INSERT INTO refund_finance_records VALUES('1','finance');`);
 f.markers.set('payment:credited:1',entry('1'));
 f.markers.set('payment:reversed:1',entry('1',true));
 const report=await auditPayments(f);
 assert.deepEqual(report.issues,[]);
 assert.equal(report.externalRefundFen,1000);
 assert.equal(report.reversedUnits,1000000);
 assert.equal(report.creditedUnits,1000000);
 db.exec("INSERT INTO refund_requests VALUES('orphan','requested'); UPDATE refund_receipts SET fen=1");
 f.markers.set('payment:credited:2',entry('2'));
 f.markers.set('payment:reversed:1',entry('1'));
 assert.deepEqual((await auditPayments(f)).issues.map(i=>i.reason).sort(),[
  'orphan_payment_credit','orphan_refund','refund_external_mismatch','refund_reversal_mismatch']);
});
