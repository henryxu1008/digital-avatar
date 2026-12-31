import {createHash,randomBytes} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {fail,type Actor} from './context.ts';
import {bindSchoolSession,inTransaction,lockRoster,rosterCourseIds,snapshot} from './db.ts';
import type {RosterSnapshot} from './roster.ts';
import {auditSchool} from './school-controls.ts';

// Compare the exact OIDC sub. Never trim, fold case or match a local ID.
export const oidcSubject=z.string().regex(/^[\x20-\x7e]{1,255}$/).refine(s=>!!s.trim());
const digest=(s:string)=>createHash('sha256').update(s).digest();
const invalid=():never=>fail(401,'学校登录会话无效或已过期。');
const unbound=():never=>fail(403,'未找到获授权的校方登录身份。');
const conflict=():never=>fail(409,'校方账号与历史登录身份冲突。');

// Called only under the roster importer's exclusive school lock. Compare
// the final enabled state, not the transient disable-all during the import.
export async function syncSchoolIdentities(client:PoolClient,iss:string,accounts:RosterSnapshot['accounts'],changedIds?:string[]){
 const bindings=accounts.flatMap(a=>a.oidcSubject?[{
  id:a.id,subject:digest(a.oidcSubject).toString('hex'),permissions:a.oidcPermissions??[]
 }]:[]);
 await client.query(`UPDATE teaching.school_identities SET active=false WHERE iss=$1 AND active
  AND NOT(account_id=ANY($2::text[])) AND ($3::text[] IS NULL OR account_id=ANY($3::text[]))`,
  [iss,bindings.map(a=>a.id),changedIds??null]);
 if(bindings.length){
  const result=await client.query(`
   INSERT INTO teaching.school_identities AS old (iss,account_id,subject_digest,active,permissions)
   SELECT $1,id,decode(subject,'hex'),true,permissions
   FROM jsonb_to_recordset($2::jsonb) AS b(id text,subject text,permissions text[])
   ON CONFLICT (iss,account_id) DO UPDATE SET active=true,permissions=excluded.permissions
   WHERE old.subject_digest=excluded.subject_digest`,[iss,JSON.stringify(bindings)])
   .catch(error=>{if(error.code==='23505')conflict();throw error});
  if(result.rowCount!==bindings.length)conflict();
 }
 const removed=await client.query(`DELETE FROM teaching.school_sessions s WHERE s.iss=$1 AND NOT EXISTS (
  SELECT 1 FROM ${identity} WHERE ${enrolled} AND ${matches})`,[iss]);
 return removed.rowCount??0;
}

const identity='teaching.school_identities i JOIN teaching.accounts a ON a.iss=i.iss AND a.id=i.account_id';
// Old release 023 can import rosters during an upgrade. Live sessions also
// require the local emergency gate and the active school sync deadline.
const enrolled="i.iss=$1 AND i.active AND a.enabled AND (a.role<>'管理端' OR cardinality(i.permissions)>0)";
const sameStore=`(p.instance_started=pg_postmaster_start_time()
 AND p.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND p.relation_oid='teaching.school_sync_policy'::regclass::oid)`;
// Use the same PostgreSQL clock and boundary for readiness, sign-in, access,
// monitoring and import. A future cursor cannot prove current access after
// clock correction. No policy means that the site is still manually managed.
export const syncMode=(clock:'clock_timestamp()'|'statement_timestamp()'='clock_timestamp()')=>`CASE WHEN p.iss IS NULL THEN 'manual'
 WHEN p.verified_at IS NULL OR ${sameStore} IS NOT TRUE OR p.verified_at>${clock} THEN 'pending'
 WHEN p.verified_at+p.max_age_seconds*interval '1 second'<=${clock} THEN 'expired'
 ELSE 'current' END`;
const eligible=`${enrolled}
 AND NOT EXISTS (SELECT 1 FROM teaching.school_holds h WHERE h.iss=$1 AND h.active AND h.target IN ('',a.id))
 AND NOT EXISTS (SELECT 1 FROM teaching.school_sync_policy p WHERE p.iss=$1 AND ${syncMode()}<>'current')`;
const matches='i.iss=s.iss AND i.account_id=s.account_id AND a.role=s.role AND i.permissions=s.permissions';
const fields='a.id AS sub,a.name,a.role,i.permissions';
const databaseOid='(SELECT oid FROM pg_database WHERE datname=current_database())';
export const valid=`instance_started=pg_postmaster_start_time() AND database_oid=${databaseOid}
 AND relation_oid='teaching.school_sessions'::regclass::oid AND expires_at>clock_timestamp()`;
const exp='floor(extract(epoch FROM expires_at))::bigint AS exp';
type Account=Pick<Actor,'sub'|'role'>&{name:string;permissions:string[]};
type SessionActor=Actor&Account&{exp:number};
function sessionDigest(sessionId:string){
 if(typeof sessionId!=='string'||!/^[a-zA-Z0-9_-]{43}$/.test(sessionId))return;
 return digest(sessionId);
}
async function sessionAccount(client:PoolClient,iss:string,token:Buffer){
 const {rows:[row]}=await client.query<Account&{exp:string}>(`
  SELECT ${fields},${exp} FROM ${identity} JOIN teaching.school_sessions s ON ${matches}
  WHERE ${eligible} AND s.session_digest=$2 AND ${valid}`,[iss,token]);
 if(!row)invalid();
 return row;
}
// Keep the existing one-way database reference, never a cookie or a bearer
// token. Queued work must observe sign-out even after a process restart.
const taskSessions=new WeakMap<Actor,Buffer>();
export function taskSession(actor:Actor){return taskSessions.get(actor)}
export async function verifyTaskSession(client:PoolClient,actor:Actor,reference:Buffer|null){
 if(!reference)return;
 const current=await sessionAccount(client,actor.iss,reference);
 if(current.sub!==actor.sub||current.role!==actor.role)invalid();
}
async function principal(client:PoolClient,iss:string,row:Account,expiry:string,token:Buffer):Promise<SessionActor>{
 const actor={iss,sub:row.sub,name:row.name,role:row.role,permissions:row.permissions,courseIds:[] as number[],exp:Number(expiry)};
 actor.courseIds=await rosterCourseIds(client,actor);
 taskSessions.set(actor,token);
 // Parsing the request body can outlive admission. Repeat the session join
 // after obtaining the write transaction's school lock, before any receipt.
 bindSchoolSession(actor,async locked=>{
  const current=await sessionAccount(locked,iss,token);
  if(actor.iss!==iss||actor.sub!==current.sub||actor.role!==current.role||
   actor.permissions.length!==current.permissions.length||actor.permissions.some((p,i)=>p!==current.permissions[i]))invalid();
 });
 return actor;
}

export async function createSchoolSession(pool:Pool,iss:string,subject:string,ttlSeconds:number){
 if(!oidcSubject.safeParse(subject).success)unbound();
 if(!Number.isInteger(ttlSeconds)||ttlSeconds<1||ttlSeconds>86400)fail(400,'学校登录有效期无效。');
 return inTransaction(pool,async client=>{
  if(!await lockRoster(client,iss))unbound();
  const {rows:[row]}=await client.query<Account>(`SELECT ${fields} FROM ${identity}
   WHERE ${eligible} AND i.subject_digest=$2`,[iss,digest(subject)]);
  if(!row)unbound();
  const sessionId=randomBytes(32).toString('base64url');
  const token=digest(sessionId);
  // Keep expiry absolute. A read never updates the row or extends its life.
  await client.query('DELETE FROM teaching.school_sessions WHERE iss=$1 AND expires_at<=statement_timestamp()',[iss]);
  const {rows:[session]}=await client.query<{exp:string}>(`
   INSERT INTO teaching.school_sessions (iss,session_digest,account_id,role,permissions,database_oid,relation_oid,expires_at)
   VALUES ($1,$2,$3,$4,$5,${databaseOid},'teaching.school_sessions'::regclass::oid,
    date_trunc('second',clock_timestamp())+$6*interval '1 second')
   RETURNING ${exp}`,[iss,token,row.sub,row.role,row.permissions,ttlSeconds]);
  return {sessionId,actor:await principal(client,iss,row,session.exp,token)};
 });
}

export async function readSchoolSession(pool:Pool,iss:string,sessionId:string){
 const token=sessionDigest(sessionId)??invalid();
 return inTransaction(pool,async client=>{
  if(!await lockRoster(client,iss))invalid();
  const row=await sessionAccount(client,iss,token);
  return principal(client,iss,row,row.exp,token);
 });
}

export async function endSchoolSession(pool:Pool,iss:string,sessionId:string,all=false){
 const token=sessionDigest(sessionId);
 if(!token)return false;
 return inTransaction(pool,async client=>{
  // Single-device sign-out must also serialize with an admitted writer.
  if(!await lockRoster(client,iss,true))return false;
  const condition=all?'account_id=(SELECT account_id FROM teaching.school_sessions WHERE iss=$1 AND session_digest=$2 AND '+valid+')'
   :'session_digest=$2';
  const result=await client.query('DELETE FROM teaching.school_sessions WHERE iss=$1 AND '+condition,[iss,token]);
  return !!result.rowCount;
 });
}

export async function revokeSchoolSessions(pool:Pool,iss:string,accountId:string){
 return inTransaction(pool,async client=>{
  if(!await lockRoster(client,iss,true))return 0;
  const {rowCount}=await client.query('DELETE FROM teaching.school_sessions WHERE iss=$1 AND account_id=$2',[iss,accountId]);
  await auditSchool(client,iss,{action:'session.revoke',accountId,count:rowCount??0});
  return rowCount??0;
 });
}

export async function purgeSchoolSessions(pool:Pool,iss:string){
 const {rowCount}=await pool.query('DELETE FROM teaching.school_sessions WHERE iss=$1 AND NOT ('+valid+')',[iss]);
 return rowCount??0;
}

// Optional OIDC readiness. A school with no enabled binding cannot sign in.
export async function schoolSessionsReady(pool:Pool,iss:string){
 return snapshot(pool,async client=>{
  const grants=await client.query(`SELECT 1 WHERE has_any_column_privilege('teaching.schools','UPDATE')
   AND NOT EXISTS (
    SELECT FROM (VALUES ('school_sessions','session_change'),('school_audit','identity_change'),
     ('graph_pending','proposal_change'),('graph_revocations','grant_change'),('graph_versions','publication_change')
    ) signals(rel,trigger_name)
    WHERE NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid=to_regclass('teaching.'||rel)
     AND tgname=trigger_name AND tgfoid=to_regprocedure('teaching.signal_school_change()')
     AND tgenabled IN ('O','A') AND NOT tgisinternal)
   )
   AND has_table_privilege(to_regclass('teaching.school_identities'),'SELECT')
   AND has_column_privilege(to_regclass('teaching.school_holds'),'iss','SELECT')
   AND has_column_privilege(to_regclass('teaching.school_holds'),'target','SELECT')
   AND has_column_privilege(to_regclass('teaching.school_holds'),'active','SELECT')
   AND NOT EXISTS (SELECT FROM unnest(ARRAY['iss','verified_at','instance_started','relation_oid','database_oid','max_age_seconds']) col
    WHERE has_column_privilege(to_regclass('teaching.school_sync_policy'),col,'SELECT') IS NOT TRUE)
   AND has_table_privilege(to_regclass('teaching.school_sessions'),'SELECT')
   AND has_table_privilege(to_regclass('teaching.school_sessions'),'INSERT')
   AND has_table_privilege(to_regclass('teaching.school_sessions'),'DELETE')`);
  if(!grants.rowCount)return false;
  await client.query(`SELECT ${fields},i.subject_digest,s.session_digest,${exp}
   FROM ${identity} JOIN teaching.school_sessions s ON ${matches} WHERE ${eligible} AND ${valid} LIMIT 0`,[iss]);
  const result=await client.query(`SELECT 1 FROM ${identity} WHERE ${eligible} LIMIT 1`,[iss]);
  return result.rowCount===1;
 });
}
