import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {inTransaction,lockRoster} from './db.ts';
import {digest} from './digest.ts';
import {fail} from './context.ts';
import {auditSchool} from './school-controls.ts';
import {syncMode} from './school-sessions.ts';
import {readDirectory,directoryAudit,type DirectoryState} from './directory-state.ts';
import {directorySchema,directoryRelations,writeDirectoryPeople,writeSection,type SchoolDirectory} from './roster.ts';

const issuedAt=z.iso.datetime({offset:true}).refine(v=>Number.isFinite(Date.parse(v)));
const {iss,revision,accounts,classes,courses}=directorySchema.shape;
const ids=(key:z.ZodString)=>z.array(key).refine(v=>new Set(v).size===v.length);
const removals=z.strictObject({
 accounts:ids(accounts.element.shape.id),classes:ids(classes.element.shape.id),courses:ids(courses.element.shape.externalId)
});
const delivery=z.discriminatedUnion('kind',[
 directorySchema.extend({kind:z.literal('snapshot'),issuedAt,accounts:accounts.min(1)}),
 directorySchema.extend({kind:z.literal('delta'),issuedAt,baseRevision:revision,remove:removals}),
 z.strictObject({kind:z.literal('heartbeat'),iss,revision,issuedAt})
]);
const policy=z.strictObject({
 maxAgeSeconds:z.int().min(60).max(86400),ticket:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/)
});

async function retireSessions(client:PoolClient,school:string){
 return (await client.query('DELETE FROM teaching.school_sessions WHERE iss=$1',[school])).rowCount??0;
}

// Only an explicit operator action can enroll a school or change the deadline.
// The feed role gets UPDATE on the timestamp and digest only.
export async function configureSchoolSync(pool:Pool,school:string,input:unknown){
 const result=policy.safeParse(input);
 if(!result.success)fail(400,'校方同步时限或工单无效。');
 const {maxAgeSeconds,ticket}=result.data;
 return inTransaction(pool,async client=>{
  if(!await lockRoster(client,school,true))fail(404,'请先初始化学校。');
  const changed=await client.query(`
   INSERT INTO teaching.school_sync_policy AS p (iss,max_age_seconds) VALUES ($1,$2)
   ON CONFLICT(iss) DO UPDATE SET max_age_seconds=$2,verified_at=NULL,last_digest=NULL
   WHERE p.max_age_seconds<>$2`,[school,maxAgeSeconds]);
  if(!changed.rowCount)return {changed:false};
  const count=await retireSessions(client,school);
  await auditSchool(client,school,{action:'sync.policy',count,ticket,changes:['seconds.'+maxAgeSeconds]});
  return {changed:true,revoked:count};
 });
}

export async function schoolSyncStatus(pool:Pool|PoolClient,school:string){
 const {rows:[row]}=await pool.query(`
  SELECT s.revision,p.max_age_seconds AS "maxAgeSeconds",p.verified_at AS "verifiedAt",
   ${syncMode('statement_timestamp()')} AS mode,
   floor(extract(epoch FROM statement_timestamp()-p.verified_at)*1000)::float8 AS "ageMs",
   (p.max_age_seconds*1000-floor(extract(epoch FROM statement_timestamp()-p.verified_at)*1000))::float8 AS "remainingMs"
   FROM teaching.schools s LEFT JOIN teaching.school_sync_policy p USING(iss) WHERE s.iss=$1`,[school]);
 if(!row)fail(404,'学校不存在。');
 return row;
}

// No identity or event payload leaves the database. Use the database audit
// timestamp, not a worker clock or the time of the last successful re-poll.
export async function schoolRevocationStatus(pool:Pool|PoolClient,school:string,windowSeconds=86400){
 if(!Number.isInteger(windowSeconds)||windowSeconds<1||windowSeconds>31*86400)fail(400,'撤权观测时段无效。');
 const {rows:[row]}=await pool.query<{
  observed:number;revokedSessions:number;worstLagMs:number|null;lastAt:Date|null;complete:boolean;
  revision:number;issued:number;recorded:Date;sessions:number
 }>(`
  WITH events AS (
   SELECT event_id,revision,affected_count,occurred_at,
    CASE WHEN cardinality(changes)=1 THEN substring(changes[1] FROM '^issued[.]([1-9][0-9]{0,14})$')::bigint END AS issued
   FROM teaching.school_audit WHERE iss=$1 AND action='sync.revoked'
    AND occurred_at>=statement_timestamp()-$2*interval '1 second'
  ), summary AS (
   SELECT count(*)::int AS observed,coalesce(sum(affected_count),0)::float8 AS "revokedSessions",
    max(lag_ms)::float8 AS "worstLagMs",max(occurred_at) AS "lastAt",
    count(*) FILTER (WHERE revision>0 AND affected_count>=0 AND occurred_at<=statement_timestamp()
     AND lag_ms BETWEEN 0 AND 86400000)=count(*) AS complete
   FROM (SELECT *,floor(extract(epoch FROM occurred_at)*1000)-issued AS lag_ms FROM events) measured
  )
  SELECT summary.*,latest.revision,latest.issued::float8,latest.occurred_at AS recorded,latest.affected_count AS sessions
   FROM summary LEFT JOIN (SELECT * FROM events ORDER BY event_id DESC LIMIT 1) latest ON true`,[school,windowSeconds]);
 const {complete,revision,issued,recorded,sessions,...summary}=row;
 if(!complete)fail(409,'撤权审计数据异常。');
 // The latest proof must describe one committed batch. Window totals can
 // include other accounts or older revisions and cannot prove device loss.
 const latest=summary.observed?{revision,issuedAt:new Date(issued).toISOString(),recordedAt:recorded.toISOString(),sessions}:null;
 return {...summary,latest};
}

type Update=Exclude<z.infer<typeof delivery>,{kind:'heartbeat'}>;
const conflict=():never=>fail(409,'校方增量存在重复、相互矛盾或未知的删除操作。');
function merge<T>(initial:T[],updates:T[],deleted:string[],key:(item:T)=>string){
 const state=new Map(initial.map(item=>[key(item),item]));
 for(const id of deleted)if(!state.delete(id))conflict();
 const seen=new Set(deleted);
 for(const item of updates){
  const id=key(item);
  if(seen.has(id))conflict();
  seen.add(id);
  state.set(id,item);
 }
 return [...state.values()];
}

function project(before:DirectoryState,change:Update){
 // The school feed may revoke administrator rights, never mint or restore
 // them. These grants require the separately approved manual import.
 const previous=new Map(before.accounts.map(a=>[a.id,a]));
 for(const account of change.accounts){
  if(account.role!=='管理端')continue;
  const old=previous.get(account.id);
  if(!old||old.role!=='管理端'||account.enabled&&!old.enabled||
     account.oidcSubject!==undefined&&!old.bound||
     account.oidcPermissions?.some(p=>!old.oidcPermissions?.includes(p)))
   fail(403,'管理权限需要单独审批。');
 }
 if(change.kind==='snapshot')return {relations:directoryRelations(change),changed:change};
 const {iss,revision,remove}=change;
 const removed=new Set(remove.accounts),closed=new Set(remove.classes);
 const keep=(id:string)=>!removed.has(id);
 const accounts=merge<SchoolDirectory['accounts'][number]>(before.accounts,change.accounts,remove.accounts,a=>a.id);
 // A subject deletion also removes the old section and class membership.
 // Enrolling that subject again cannot silently grant the old classroom.
 const classes=merge(before.classes.map(c=>({...c,teacherIds:c.teacherIds.filter(keep),studentIds:c.studentIds.filter(keep)})),
  change.classes,remove.classes,c=>c.id);
 const courses=merge(before.courses.map(c=>({...c,teacherIds:c.teacherIds.filter(keep)})),
  change.courses,remove.courses,c=>c.externalId);
 const relations=directoryRelations({iss,revision,accounts,classes,courses});
 // Recompute the shared section revision for authorization-affecting changes
 // even if the feed only contains an account or a membership replacement.
 const touched=new Set(change.classes.map(c=>c.id));
 const altered=new Set([...remove.accounts,...change.accounts.filter(a=>previous.get(a.id)?.enabled!==a.enabled).map(a=>a.id)]);
 for(const group of before.classes){
  if(!closed.has(group.id)&&[...group.teacherIds,...group.studentIds].some(id=>altered.has(id)))touched.add(group.id);
 }
 const explicit=new Set(change.courses.map(c=>c.externalId));
 for(const c of before.courses)if(c.teacherIds.some(id=>removed.has(id)))explicit.add(c.externalId);
 const affected=courses.filter(c=>explicit.has(c.externalId)||touched.has(c.classId));
 return {relations,changed:{...change,courses:affected}};
}

// A school can withdraw a section today and its class tomorrow. Keep the
// historical keys for existing work, out of the next delta's input set.
async function markCurrent(client:PoolClient,change:Update){
 const removed=change.kind==='delta'?change.remove:null;
 const sets=[
  ['accounts','id',change.accounts.map(a=>a.id)],
  ['classes','id',change.classes.map(c=>c.id)],
  ['courses','external_id',change.courses.map(c=>c.externalId)]
 ] as const;
 for(const [table,key,updated] of sets){
  if(removed&&!updated.length&&!removed[table].length)continue;
  await client.query(`UPDATE teaching.${table} SET directory_current=(${key}=ANY($2::text[]))
   WHERE iss=$1 AND ($3::text[] IS NULL OR ${key}=ANY($3::text[]))
    AND directory_current<>(${key}=ANY($2::text[]))`,
    [change.iss,updated,removed?[...updated,...removed[table]]:null]);
 }
}

export async function applySchoolFeed(pool:Pool,school:string,input:unknown):Promise<{revision:number;replayed:boolean}>{
 const parsed=delivery.safeParse(input);
 if(!parsed.success||parsed.data.iss!==school)fail(400,'学校目录来源或格式无效。');
 const change=parsed.data,{revision,kind}=change;
 const checksum=digest(change),timestamp=new Date(change.issuedAt);
 return inTransaction(pool,async client=>{
  if(!await lockRoster(client,school,true))fail(404,'学校不存在。');
  const {rows:[state]}=await client.query(`
   SELECT s.revision,p.last_digest,p.verified_at,p.max_age_seconds,clock_timestamp() AS now,${syncMode()} AS mode
    FROM teaching.schools s JOIN teaching.school_sync_policy p USING(iss) WHERE s.iss=$1`,[school]);
  if(!state)fail(403,'请先配置校方自动同步时限。');
  const age=state.now.getTime()-timestamp.getTime(),limit=state.max_age_seconds*1000;
  if(age<0||age>=limit||state.verified_at>timestamp)fail(409,'校方数据时间不在有效期内。');
  const stale=state.mode!=='current';
  if(!stale&&revision===state.revision&&state.last_digest===checksum)return {revision,replayed:true};
  if(stale&&kind!=='snapshot')fail(409,'首次同步或超期恢复需要完整的校方目录。');
  if(kind==='heartbeat'){
   if(revision!==state.revision||timestamp<=state.verified_at)fail(409,'校方心跳与当前版本不匹配。');
  }else{
   if(revision<=state.revision||kind==='delta'&&(change.baseRevision!==state.revision||revision!==state.revision+1))
    fail(409,'校方目录版本不连续或重复版本内容不一致。');
   const before=await readDirectory(client,school,kind==='delta');
   const {relations,changed}=project(before,change);
   const revoked=await writeDirectoryPeople(client,changed,true,change.kind==='delta'?change.remove:undefined);
   for(const course of changed.courses)await writeSection(client,school,revision,course,relations);
   await markCurrent(client,change);
   await client.query('UPDATE teaching.schools SET revision=$2,source_digest=$3 WHERE iss=$1',[school,revision,checksum]);
   const narrowed=await directoryAudit(client,school,revision,before,'roster.'+kind);
   if(narrowed||revoked)await auditSchool(client,school,{action:'sync.revoked',revision,count:revoked,
    changes:['issued.'+timestamp.getTime()]});
  }
  if(stale){
   const count=await retireSessions(client,school);
   await auditSchool(client,school,{action:'sync.restored',revision,count});
  }
  // An old directory can expire during a large write. Only a full
  // re-baseline that retired existing sessions may cross that boundary.
  const accepted=await client.query(`UPDATE teaching.school_sync_policy AS p SET verified_at=$2,last_digest=$3,
   instance_started=pg_postmaster_start_time(),
   database_oid=(SELECT oid FROM pg_database WHERE datname=current_database()),
   relation_oid='teaching.school_sync_policy'::regclass::oid
   WHERE iss=$1 AND ($4 OR ${syncMode()}='current')
    AND $2::timestamptz<=clock_timestamp()
    AND $2::timestamptz+max_age_seconds*interval '1 second'>clock_timestamp()`,[school,timestamp,checksum,stale]);
  if(!accepted.rowCount)fail(409,'目录在同步期间过期。');
  return {revision,replayed:false};
 });
}
