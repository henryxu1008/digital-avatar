import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool} from 'pg';
import {prepareBrowserDatabase} from './browser-reaper.mjs';
import {PostgreSqlContainer} from '@testcontainers/postgresql';

// Never read TEACHING_DATABASE_URL from the developer's machine. Each test
// gets an empty database, including when two suites run in parallel.
export async function teachingDatabase(t){
 await prepareBrowserDatabase();
 const container=await new PostgreSqlContainer('postgres:16-alpine')
  .withDatabase('teaching_test').withUsername('teaching_test').withPassword(randomUUID()).start();
 const connectionString=container.getConnectionUri();
 const pool=new Pool({connectionString,connectionTimeoutMillis:5000});
 t.after(async()=>{
  try{await pool.end()}finally{await container.stop()}
 });
 return {pool,connectionString};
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
