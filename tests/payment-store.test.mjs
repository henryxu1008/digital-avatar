import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setImmediate} from 'node:timers/promises';
import {paymentStore} from '../server/payment-store.mjs';

test('SQLite payment requests serialize across connections, including reads after rollback',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'payment-queue-'));
 const env={PAYMENT_DB:join(dir,'orders.sqlite')};
 const first=new DatabaseSync(env.PAYMENT_DB),second=new DatabaseSync(env.PAYMENT_DB);
 t.after(()=>{first.close();second.close();rmSync(dir,{recursive:true,force:true})});
 first.exec('CREATE TABLE orders (id integer primary key)');
 const a=await paymentStore(env,first),b=await paymentStore(env,second);
 let entered,release;
 const ready=new Promise(resolve=>{entered=resolve}),gate=new Promise(resolve=>{release=resolve});
 const rollback=a.transaction(async()=>{
  await a.prepare('INSERT INTO orders VALUES (?)').run(1);
  entered();
  await gate;
  throw Error('rollback');
 });
 const rejected=assert.rejects(rollback,/rollback/);
 await ready;
 let readDone=false;
 const read=Promise.resolve(b.prepare('SELECT id FROM orders').all()).then(rows=>{readDone=true;return rows});
 try{
  await setImmediate();
  assert.equal(readDone,false,'a new reader must not bypass an active async transaction');
 }finally{release()}
 await rejected;
 assert.deepEqual(await read,[]);
 await Promise.all([
  a.transaction(async()=>{await a.prepare('INSERT INTO orders VALUES (?)').run(2)}),
  b.transaction(async()=>{await b.prepare('INSERT INTO orders VALUES (?)').run(3)})
 ]);
 assert.deepEqual((await a.prepare('SELECT id FROM orders ORDER BY id').all()).map(row=>row.id),[2,3]);
});
