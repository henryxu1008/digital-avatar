import {isDeepStrictEqual} from 'node:util';
import {sharedPool} from './shared-state.mjs';
import {inTransaction,lockRoster} from './teaching/db.ts';
import {syncMode,taskSession,verifyTaskSession} from './teaching/school-sessions.ts';

const fail=(status,message)=>Object.assign(Error(message),{status});
const unavailable=()=>fail(503,'当前无法核对内容安全配置。');
async function checked(run){
 try{return await run()}catch(error){
  if([400,401,403,404,409,503].includes(error?.status))throw error;
  throw unavailable();
 }
}

// The two content roles are not general teaching administrators. Recheck
// after taking the school lock even if the signed request was allowed.
export async function verifyContentAdmin(c,env,a,permission='safety:manage'){
 const denied=()=>fail(403,'当前内容管理授权无效。');
 if(a.iss!==env.SKILL_SESSION_ISSUER||a.role!=='管理端'||!Array.isArray(a.permissions)||
    !a.permissions.some(p=>p===permission||p==='*')||!await lockRoster(c,a.iss))throw denied();
 const reference=taskSession(a);
 if(env.SCHOOL_OIDC_ISSUER&&!reference)throw denied();
 await verifyTaskSession(c,a,reference);
 const {rowCount}=await c.query(`SELECT 1 FROM teaching.accounts a
  LEFT JOIN teaching.school_identities i ON i.iss=a.iss AND i.account_id=a.id
  WHERE a.iss=$1 AND a.id=$2 AND a.enabled AND a.role='管理端'
   AND (i.account_id IS NULL OR (i.active AND $3=ANY(i.permissions)))
   AND NOT EXISTS (SELECT 1 FROM teaching.school_holds h WHERE h.iss=$1 AND h.active AND h.target IN ('',a.id))
   AND NOT EXISTS (SELECT 1 FROM teaching.school_sync_policy p WHERE p.iss=$1 AND ${syncMode()}<>'current')`,
  [a.iss,a.sub,permission]);
 if(!rowCount||a.exp!==undefined&&a.exp<=Date.now()/1000)throw denied();
 return a;
}

const exclusive=(c,iss)=>c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['safety:'+iss]);
const insert=(c,iss,v)=>c.query(`INSERT INTO teaching.safety_versions(iss,version,snapshot)
 VALUES($1,$2,$3::json) ON CONFLICT (iss,version) DO NOTHING`,[iss,v.version,JSON.stringify(v)]);

export async function importVersions(c,iss,versions){
 await exclusive(c,iss);
 const read=async()=>(await c.query('SELECT snapshot FROM teaching.safety_versions WHERE iss=$1 ORDER BY version',[iss])).rows.map(r=>r.snapshot);
 const present=await read();
 if(!present.length){
  for(const v of versions)await insert(c,iss,v);
 }
 // Re-running an identical import is safe. Never erase a later policy.
 if(!isDeepStrictEqual(present.length?present:await read(),versions))throw fail(409,'审核快照核对不一致。');
 return {versions:versions.length,version:versions.at(-1).version};
}

export function postgresSafety(env,prepare){
 const iss=env.SKILL_SESSION_ISSUER;
 function withTransaction(client,run){
  return checked(()=>client?run(client):inTransaction(sharedPool(env),run));
 }
 async function read(client){
  return checked(async()=>{
   // A write-side visibility or debit check holds this shared lock to COMMIT.
   // A standalone read needs only a single committed statement snapshot.
   if(client)await client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))',['safety:'+iss]);
   const {rows}=await (client??sharedPool(env)).query(`SELECT snapshot FROM teaching.safety_versions
    WHERE iss=$1 ORDER BY version DESC LIMIT 1`,[iss]);
   if(!rows[0])throw unavailable();
   return rows[0].snapshot;
  });
 }
 function readVersion(version,client){
  return checked(async()=>{
   if(!Number.isSafeInteger(version)||version<1||version>2147483647)throw fail(404,'版本不存在。');
   const {rows}=await (client??sharedPool(env)).query('SELECT snapshot FROM teaching.safety_versions WHERE iss=$1 AND version=$2',[iss,version]);
   if(!rows.length)throw fail(404,'版本不存在。');
   return rows[0].snapshot;
  });
 }
 function state(client){
  return checked(async()=>{
   // History summaries and the active snapshot must be from one generation.
   const {rows}=await (client??sharedPool(env)).query(`SELECT version,snapshot->>'time' AS time,
    snapshot->>'actorId' AS "actorId",snapshot->>'action' AS action,json_array_length(snapshot->'rules') AS "ruleCount",
    CASE WHEN version=(SELECT max(version) FROM teaching.safety_versions WHERE iss=$1) THEN snapshot END AS current
    FROM teaching.safety_versions WHERE iss=$1 ORDER BY version DESC`,[iss]);
   if(!rows[0]?.current)throw unavailable();
   return {current:rows[0].current,versions:rows.map(({current,...summary})=>summary)};
  });
 }
 function history(client){
  return checked(async()=>{
   const {rows}=await (client??sharedPool(env)).query('SELECT snapshot FROM teaching.safety_versions WHERE iss=$1 ORDER BY version DESC',[iss]);
   if(!rows.length)throw unavailable();
   return rows.map(r=>r.snapshot);
  });
 }
 function save(actor,body,client){
  return withTransaction(client,async c=>{
   await verifyContentAdmin(c,env,actor);
   await exclusive(c,iss);
   const current=await read(c);
   const next=prepare(actor,body,current);
   const restore=/^恢复至版本 (\d+)$/.exec(next.action);
   if(restore){
    const v=await readVersion(Number(restore[1]),c);
    if(v.version===current.version||!isDeepStrictEqual(next.rules,v.rules)||!isDeepStrictEqual(next.policies,v.policies))
     throw fail(409,'恢复内容与指定审核版本不一致。');
   }
   if(!(await insert(c,iss,next)).rowCount)throw fail(409,'配置已更新，请重新加载。');
   return next;
  });
 }
 return {read,readVersion,state,versions:async c=>(await state(c)).versions,history,save,
  authorize:actor=>withTransaction(undefined,c=>verifyContentAdmin(c,env,actor))};
}
