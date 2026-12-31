import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import {prepareBrowserDatabase} from './browser-reaper.mjs';
import {PostgreSqlContainer} from '@testcontainers/postgresql';
import {copyFile,mkdtemp,readdir,rmdir,unlink} from 'node:fs/promises';
import {join,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {migrate} from '../server/teaching/db.ts';

// Reproduce real upgrade paths without rewriting a developer's migrations
// or manually stamping any schema version as applied.
export async function installTeachingRelease(t,pool,through){
 const src=new URL('../server/teaching/migrations/',import.meta.url);
 const dir=await mkdtemp(join(tmpdir(),'teaching-release-'));
 const root=pathToFileURL(dir+sep);
 t.after(async()=>{
  for(const file of await readdir(dir))await unlink(join(dir,file));
  await rmdir(dir);
 });
 for(const file of await readdir(src)){
  if(Number(file.slice(0,3))<=through)await copyFile(new URL(file,src),new URL(file,root));
 }
 await migrate(pool,root);
 return root;
}

// pg-pool may resolve end() after removing idle clients from its bookkeeping,
// while the clients' asynchronous socket shutdown is still in progress.
// Keep the disposable Postgres server alive until every opened client has
// actually ended. This tracks our own pool only and never swallows errors.
export function fixturePoolClose(pool){
 const sockets=new Set();
 pool.on('connect',client=>{
  const closed=new Promise(resolve=>client.once('end',resolve));
  sockets.add(closed);
  void closed.then(()=>sockets.delete(closed));
 });
 let closing;
 return ()=>closing??=(async()=>{
  await pool.end();
  await Promise.all(sockets);
 })();
}

// Never read TEACHING_DATABASE_URL from the developer's machine. Each test
// gets an empty database, including when two suites run in parallel.
export async function teachingDatabase(t){
 await prepareBrowserDatabase();
 const container=await new PostgreSqlContainer('postgres:16-alpine')
  .withDatabase('teaching_test').withUsername('teaching_test').withPassword(randomUUID()).start();
 const connectionString=container.getConnectionUri();
 const pool=new Pool({connectionString,connectionTimeoutMillis:5000});
 const closePool=fixturePoolClose(pool);
 t.after(async()=>{
  try{await closePool()}finally{await container.stop()}
 });
 return {pool,connectionString,container,closePool};
}

// Each suite has an isolated database. Keep its competing HTTP requests
// blocked until PostgreSQL, rather than a timer, confirms actual overlap.
export async function contend(pool,lock,commands,onBlocked){
 const client=await pool.connect();
 let waiting=0,results;
 try{
  await client.query('BEGIN');
  await client.query(lock);
  // Attach rejection handlers immediately, including during the lock wait.
  results=Promise.allSettled(commands.map(send=>Promise.resolve().then(send)));
  for(let i=0;i<200;i++){
   const {rows}=await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE datname=current_database() AND wait_event_type='Lock' AND state='active'`);
   waiting=rows[0].n;
   if(waiting>=commands.length)break;
   await delay(25);
  }
  if(onBlocked&&waiting===commands.length){
   await onBlocked(client);
   await client.query('COMMIT');
  }else await client.query('ROLLBACK');
 }catch(error){
  await client.query('ROLLBACK');
  throw error;
 }finally{client.release()}
 const values=(await results).map(result=>{
  if(result.status==='rejected')throw result.reason;
  return result.value;
 });
 assert.ok(waiting>=commands.length,'all commands must be blocked in PostgreSQL before release');
 return values;
}
