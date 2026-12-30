import {sharedInsert,sharedDelete,sharedUpdate} from './shared-access.mjs';
import {Pool} from 'pg';
import {sharedState} from './deployment-config.mjs';
import {verifyPilotDatabase} from './pilot-isolation.mjs';
export {sharedState};

// One bounded pool per service. Never hold a second connection while
// authorizing a task that already has a transaction client.
const pools=new WeakMap();
export function sharedPool(env){
 if(!sharedState(env))throw Error('Shared PostgreSQL state is disabled');
 let pool=pools.get(env);
 if(!pool){
  pool=new Pool({connectionString:env.TEACHING_DATABASE_URL,max:4,connectionTimeoutMillis:5000,
   statement_timeout:15000,allowExitOnIdle:true,application_name:'digital-avatar-shared',
   onConnect:env.PILOT_ISOLATION==='true'?c=>verifyPilotDatabase(env,c):undefined});
  pool.on('error',()=>console.error('Shared platform store unavailable'));
  pools.set(env,pool);
 }
 return pool;
}

export async function closeShared(env){
 const pool=pools.get(env);
 if(!pool)return;
 pools.delete(env);
 await pool.end();
}

// Guard against a restarted node being pointed back at obsolete SQLite
// files after the issuer has cut over. Shared mode requires the inverse.
export async function sharedReady(env,pool){
 try{
  const issuer=env.SKILL_SESSION_ISSUER;
  if(!sharedState(env)){
   if(!env.TEACHING_DATABASE_URL||!issuer)return true;
   const result=await pool.query('SELECT 1 FROM teaching.shared_imports WHERE iss=$1',[issuer]);
   return result.rowCount===0;
  }
  const {rows}=await sharedPool(env).query(`SELECT 1 FROM teaching.shared_imports i
    WHERE i.iss=$1 AND NOT pg_is_in_recovery() AND current_setting('default_transaction_read_only')='off'
    AND EXISTS(SELECT FROM teaching.safety_versions v WHERE v.iss=i.iss)
    AND NOT EXISTS (SELECT FROM unnest($2::text[]) r(name)
     WHERE NOT has_table_privilege('teaching.'||name,'SELECT')
        OR NOT has_table_privilege('teaching.'||name,'INSERT'))
    AND NOT EXISTS (SELECT FROM unnest($3::text[]) r(name)
     WHERE NOT has_table_privilege('teaching.'||name,'DELETE'))
    AND NOT EXISTS (SELECT FROM jsonb_each($4::jsonb) u(name,cols),jsonb_array_elements_text(cols) c(col)
     WHERE NOT has_column_privilege('teaching.'||name,col,'UPDATE'))`,
   [issuer,sharedInsert,sharedDelete,sharedUpdate]);
  return rows.length===1;
 }catch{return false}
}

export async function requireSharedBinding(env){
 if(!env.TEACHING_DATABASE_URL||!env.SKILL_SESSION_ISSUER)return;
 const local=sharedState(env)?undefined:new Pool({connectionString:env.TEACHING_DATABASE_URL,max:1,
  connectionTimeoutMillis:5000,statement_timeout:5000,
  onConnect:env.PILOT_ISOLATION==='true'?c=>verifyPilotDatabase(env,c):undefined});
 try{
  if(!await sharedReady(env,local))throw Error('共享存储配置、数据库权限或站点迁移状态不一致，已停止启动。');
 }finally{await local?.end();await closeShared(env)}
}
