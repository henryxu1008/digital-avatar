import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPostgresBackend,withBackend,Queue,QueueEvents,Worker} from 'bullmq';
import {migrate} from '../server/teaching/db.ts';
import {teachingHttp} from '../server/teaching/http.ts';
import {migrateStudio} from '../server/teaching/studio-batch.ts';
import {seedTeaching} from './teaching-fixture.ts';
import {installTeachingRelease,teachingDatabase} from './teaching-postgres.mjs';

const issuer='https://school.test';
const serviceFor=url=>teachingHttp(url,issuer,()=>assert.fail('Readiness must not create a session'));

test('teaching readiness checks the exact release and school without migrating, seeding or repairing',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const service=serviceFor(connectionString);
 const ready=()=>service.ready(issuer,false);
 try{
  assert.equal(await ready(),false);
  assert.equal((await pool.query("SELECT to_regclass('teaching.migrations') AS name")).rows[0].name,null);
  await installTeachingRelease(t,pool,18);
  await seedTeaching(pool);
  const history=async()=>(await pool.query('SELECT * FROM teaching.migrations ORDER BY version')).rows;
  const previous=await history();
  assert.equal(await ready(),false);
  assert.deepEqual(await history(),previous);
  await migrate(pool);
  assert.equal(await ready(),true);
  assert.equal(await service.ready('https://other-school.test',false),false);
  assert.equal(await service.ready('',false),false);

  const installed=await history();
  const alert=installed.find(m=>m.version===10);
  await pool.query('DELETE FROM teaching.migrations WHERE version=10');
  assert.equal(await ready(),false);
  await pool.query('INSERT INTO teaching.migrations SELECT * FROM json_populate_record(NULL::teaching.migrations,$1)',
   [JSON.stringify(alert)]);
  const restored=await history();
  await pool.query("UPDATE teaching.migrations SET digest='prepin' WHERE version=10");
  assert.equal(await ready(),false);
  assert.equal((await history()).find(m=>m.version===10).digest,'prepin');
  await pool.query('UPDATE teaching.migrations SET digest=$1 WHERE version=10',[alert.digest]);
  for(const unexpected of [7,999]){
   await pool.query("INSERT INTO teaching.migrations(version,filename,digest) VALUES($1,'unexpected.sql','unknown')",[unexpected]);
   const before=await history();
   assert.equal(await ready(),false);
   await assert.rejects(migrate(pool),/Unexpected teaching migration/);
   assert.deepEqual(await history(),before);
   await pool.query('DELETE FROM teaching.migrations WHERE version=$1',[unexpected]);
  }
  assert.deepEqual(await history(),restored);

  // A partial restore can leave the ledger intact but a required table unavailable.
  await pool.query('ALTER TABLE teaching.works RENAME TO missing_works');
  assert.equal(await ready(),false);
  await pool.query('ALTER TABLE teaching.missing_works RENAME TO works');
  assert.equal(await ready(),true);
  assert.deepEqual(await history(),restored);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.events')).rows[0].n,0);
 }finally{await service.close()}
 assert.equal(await ready(),false);
});

test('a read-only primary or account cannot accept grades; no elevated permissions are needed to probe',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await seedTeaching(pool);
 const connect=option=>{
  const url=new URL(connectionString);
  url.searchParams.set('options','-c '+option);
  return serviceFor(url.href);
 };
 const replica=connect('default_transaction_read_only=on');
 try{assert.equal(await replica.ready(issuer,false),false)}finally{await replica.close()}
 await pool.query(`CREATE ROLE grade_reader NOLOGIN;
  GRANT USAGE ON SCHEMA teaching TO grade_reader;
  GRANT SELECT ON ALL TABLES IN SCHEMA teaching TO grade_reader`);
 const limited=connect('role=grade_reader');
 try{
  assert.equal(await limited.ready(issuer,false),false);
  await pool.query(`GRANT UPDATE ON teaching.works TO grade_reader;
   GRANT INSERT,UPDATE ON teaching.receipts TO grade_reader;
   GRANT INSERT ON teaching.events TO grade_reader`);
  assert.equal(await limited.ready(issuer,false),true);
 }finally{await limited.close()}
});

test('Studio readiness observes the existing worker and queue pause without starting a worker or adding jobs',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 const service=serviceFor(connectionString);
 const ready=()=>service.ready(issuer,true);
 const invoke=async()=>assert.fail('A readiness check cannot bill a Studio step');
 const {Queue}=withBackend(createPostgresBackend);
 let queue;
 try{
  await assert.rejects(service.studio(issuer,invoke),e=>e.code==='42P01');
  await migrate(pool);
  await seedTeaching(pool);
  assert.equal(await ready(),false);
  await migrateStudio(pool);
  assert.equal(await ready(),false);
  assert.equal(await service.ready(issuer,false),true);
  await service.studio(issuer,invoke);
  assert.equal(await ready(),true);
  const name='studio-v1-'+createHash('sha256').update(issuer).digest('hex').slice(0,24);
  queue=new Queue(name,{connection:{connectionString}});
  await queue.pause();
  assert.equal(await ready(),false);
  await queue.resume();
  assert.equal(await ready(),true);
  assert.equal(await queue.count(),0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM teaching.studio_batches')).rows[0].n,0);
 }finally{await queue?.close();await service.close()}
 assert.equal(await ready(),false);
});

test('Studio retries failed consumer startup with fresh connections and a single worker',async t=>{
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 await seedTeaching(pool);
 await migrateStudio(pool);
 const service=serviceFor(connectionString);
 const start=()=>service.studio(issuer,async()=>assert.fail('No Studio task was submitted'));
 const ready=()=>service.ready(issuer,true);
 const workerRun=t.mock.method(Worker.prototype,'run');
 const eventsRun=t.mock.method(QueueEvents.prototype,'run');
 const queueClose=t.mock.method(Queue.prototype,'close');
 const workerClose=t.mock.method(Worker.prototype,'close');
 const eventsClose=t.mock.method(QueueEvents.prototype,'close');
 try{
  for(const Consumer of [Worker,QueueEvents]){
   // Fail just this consumer after it has opened real PostgreSQL connections.
   const wait=Consumer.prototype.waitUntilReady;
   const failure=new Error('Temporary Studio connection failure');
   const startup=t.mock.method(Consumer.prototype,'waitUntilReady',async function(){
    await wait.call(this);
    throw failure;
   });
   const first=start();
   assert.equal(start(),first);
   await assert.rejects(first,error=>error===failure);
   startup.mock.restore();
   assert.equal(await ready(),false);
   assert.equal(workerRun.mock.callCount(),0);
   assert.equal(eventsRun.mock.callCount(),0);
  }
  assert.equal(queueClose.mock.callCount(),2);
  assert.equal(workerClose.mock.callCount(),2);
  assert.equal(eventsClose.mock.callCount(),1);
  const [a,b]=await Promise.all([start(),start()]);
  assert.equal(a,b);
  assert.equal(await ready(),true);
  assert.equal(workerRun.mock.callCount(),1);
  assert.equal(eventsRun.mock.callCount(),1);
 }finally{await service.close()}
 assert.equal(queueClose.mock.callCount(),3);
 assert.equal(workerClose.mock.callCount(),3);
 assert.equal(eventsClose.mock.callCount(),2);
});
