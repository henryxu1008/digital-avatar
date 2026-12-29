import {randomUUID} from 'node:crypto';
import {schoolGrants} from '../server/teaching/school-grants.mjs';

// Synthetic stores only. Use the same non-owner runtime for both browser
// and load exercises. The owner is retained by the launcher for fixtures.
export async function pilotRuntime(pool,connectionString){
 const runtime=new URL(connectionString);
 runtime.username='campus_runtime';runtime.password=randomUUID();
 await pool.query(`CREATE ROLE campus_runtime LOGIN PASSWORD '${runtime.password}';
  ${schoolGrants('web',runtime.username).sql}`);
 return runtime.href;
}
