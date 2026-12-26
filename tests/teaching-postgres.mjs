import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {PostgreSqlContainer} from '@testcontainers/postgresql';

// Never read TEACHING_DATABASE_URL from the developer's machine. Each test
// gets an empty database, including when two suites run in parallel.
export async function teachingDatabase(t){
 const container=await new PostgreSqlContainer('postgres:16-alpine')
  .withDatabase('teaching_test').withUsername('teaching_test').withPassword(randomUUID()).start();
 const connectionString=container.getConnectionUri();
 const pool=new Pool({connectionString,connectionTimeoutMillis:5000});
 t.after(async()=>{
  try{await pool.end()}finally{await container.stop()}
 });
 return {pool,connectionString};
}
