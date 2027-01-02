import {createHash} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import type {Pool,PoolClient} from 'pg';
import {checkAlertHistory,pilotUpgrade} from './alert-upgrade.ts';
import {alternateStudio,checkStudioHistory,finishStudioUpgrade,prepareStudioUpgrade,studioUpgrade} from './studio-upgrade.ts';
export {studioDocumentsReady} from './studio-upgrade.ts';
import {experimentAdmin,knowledgeAdmin,creditAdmin,marketAdmin,directoryReader,coursesReader,fail,type Actor} from './context.ts';

export async function inTransaction<T>(pool:Pool,run:(client:PoolClient)=>Promise<T>):Promise<T>{
 const client=await pool.connect();
 let discard=false;
 try{
  // Receipt claims rely on seeing the winning transaction in a subsequent
  // statement. The snapshot reader opts into repeatable read before any query.
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  const value=await run(client);
  await client.query('COMMIT');
  return value;
 }catch(error){
  try{await client.query('ROLLBACK')}catch{discard=true}
  throw error;
 }finally{client.release(discard)}
}

// Authorization, page counts and statistics all observe the same roster.
export function snapshot<T>(pool:Pool,run:(client:PoolClient)=>Promise<T>){
 return inTransaction(pool,async client=>{
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  return run(client);
 });
}

export type Migration={version:number;filename:string;digest:string};
async function migrationFiles(root=new URL('./migrations/',import.meta.url)){
 const files=(await readdir(root)).filter(name=>/^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort();
 if(!files.length||new Set(files.map(name=>name.slice(0,3))).size!==files.length)throw Error('Invalid teaching migration sequence');
 return Promise.all(files.map(async filename=>{
  const version=Number(filename.slice(0,3));
  const sql=(await readFile(new URL(filename,root),'utf8')).replaceAll('\r\n','\n');
  return {version,filename,sql,digest:createHash('sha256').update(sql).digest('hex')};
 }));
}
async function installedMigrations(client:PoolClient){
 const {rows}=await client.query<Migration>('SELECT version,filename,digest FROM teaching.migrations ORDER BY version');
 return rows;
}
const matches=(file:Migration,row:Migration)=>file.version===row.version&&file.filename===row.filename&&file.digest===row.digest;

export async function verifyStudioLedger(client:PoolClient,installed?:Migration[]){
 await checkStudioHistory(client,installed??await installedMigrations(client));
}

// Restoring without privileges resets PostgreSQL functions to a default
// PUBLIC execute grant. A matching migration ledger does not catch this.
// Use role names in checkpoints since role OIDs change across clusters.
export async function teachingOperatorGrants(client:PoolClient){
 const {rows}=await client.query(`
  SELECT p.oid::regprocedure::text COLLATE "C" AS routine,
   pg_get_userbyid(p.proowner) AS owner,pg_get_userbyid(a.grantor)::text COLLATE "C" AS grantor,
   CASE WHEN a.grantee<>0 THEN pg_get_userbyid(a.grantee)::text END COLLATE "C" AS grantee,
   a.grantee=0 AS unrestricted,a.is_grantable AS grantable
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  LEFT JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a ON a.privilege_type='EXECUTE'
  WHERE n.nspname='teaching' AND p.prosecdef
  ORDER BY routine,grantee,grantor,grantable`);
 if(rows.some(row=>row.unrestricted))throw Error('Unsafe PUBLIC access to privileged teaching routines');
 return rows;
}

// Every recorded migration must belong to the ordered release, including
// intentional gaps. An old binary cannot approve a newer database.
async function checkHistory(client:PoolClient,files:Migration[],installed:Migration[]){
 let fromPilot=false;
 for(const [i,row] of installed.entries()){
  const file=files[i];
  if(!file||row.version<file.version)throw Error('Unexpected teaching migration: '+row.version);
  if(row.version>file.version)throw Error('Missing earlier teaching migration: '+file.filename);
  if(matches(file,row))continue;
  if(studioUpgrade(file,row,files)&&installed.some(m=>m.version===30))continue;
  if(!pilotUpgrade(file,row,files))throw Error('Modified teaching migration: '+file.filename);
  fromPilot=true;
 }
 const converted=installed.some(m=>m.filename==='020_alert_history_index.sql'||m.version===30);
 if(fromPilot&&(!converted&&installed.at(-1)?.version!==10||installed.some(alternateStudio)))
  throw Error('Unexpected teaching migration after pilot 010');
 if(files.some(m=>m.version===20)&&installed.some(m=>m.version===10))
  await checkAlertHistory(client,fromPilot,converted);
 await verifyStudioLedger(client,installed);
 await teachingOperatorGrants(client);
}

// Verify the application being restored without invoking its installer.
// A database may be a valid upgrade source but unsuitable for that binary.
export async function verifyTeachingRelease(pool:Pool,root:URL){
 const files=await migrationFiles(root);
 await snapshot(pool,async client=>{
  const installed=await installedMigrations(client);
  if(files.length!==installed.length)throw Error('Rollback release does not match teaching database version');
  await checkHistory(client,files,installed);
 });
}

export async function migrate(pool:Pool,root?:URL):Promise<void>{
 const files=await migrationFiles(root);
 await inTransaction(pool,async client=>{
  await client.query("SELECT pg_advisory_xact_lock(hashtext('teaching.migrations')::bigint)");
  await client.query(`CREATE SCHEMA IF NOT EXISTS teaching;
   CREATE TABLE IF NOT EXISTS teaching.migrations (
    version integer PRIMARY KEY, filename text NOT NULL, digest text NOT NULL,
    installed_at timestamptz NOT NULL DEFAULT clock_timestamp()
   )`);
  const installed=await installedMigrations(client);
  const previous=installed.at(-1),alerts=files[installed.length-1];
  const convert=previous&&alerts&&studioUpgrade(alerts,previous,files);
  if(convert){
   // Validate every preceding entry against this release before touching 020.
   await checkHistory(client,files,installed.slice(0,-1));
   await prepareStudioUpgrade(client,alerts.sql);
  }else await checkHistory(client,files,installed);
  for(const file of files.slice(installed.length)){
   const {version,filename,sql,digest}=file;
   await client.query(sql);
   await client.query('INSERT INTO teaching.migrations (version,filename,digest) VALUES ($1,$2,$3)',[version,filename,digest]);
   if(convert&&version===30)await finishStudioUpgrade(client);
  }
  if(installed.length<files.length){
   const updated=await installedMigrations(client);
   if(updated.length!==files.length)throw Error('Incomplete teaching migration history');
   await checkHistory(client,files,updated);
  }
 });
}

// Serving an older binary against a newer database can silently lose fields.
// Require an exact release match, including intentional gaps in the numbering.
// Only cache the immutable release manifest. Always re-read the live ledger.
let release:Promise<Migration[]>|undefined;
export async function teachingDatabaseReady(pool:Pool,issuer:string,studioEnabled:boolean,accountingEnabled=false){
 const expected=await (release??=migrationFiles()
  .then(files=>files.map(({version,filename,digest})=>({version,filename,digest})))
  .catch(error=>{release=undefined;throw error}));
 return snapshot(pool,async client=>{
  await client.query("SET LOCAL statement_timeout = '1500ms'");
  const installed=await installedMigrations(client);
  if(installed.length!==expected.length)return false;
  await checkHistory(client,expected,installed);
  // A committed school revision proves that the roster import finished. Empty
  // classes and inactive courses are legitimate. Never read individual records.
  const school=await client.query(`SELECT 1 FROM teaching.schools WHERE iss=$1 AND revision>0
   AND NOT pg_is_in_recovery() AND current_setting('default_transaction_read_only')='off'
   AND has_table_privilege('teaching.works','UPDATE')
   AND has_table_privilege('teaching.receipts','INSERT')
   AND has_table_privilege('teaching.receipts','UPDATE')
   AND has_table_privilege('teaching.events','INSERT')
   AND NOT EXISTS(SELECT FROM unnest('{iss,target,active}'::text[]) col WHERE NOT has_column_privilege('teaching.school_holds',col,'SELECT'))
   -- Graph publication is also available without Studio generation. A
   -- migration alone does not grant a school's existing Web role access.
   AND NOT EXISTS (
    SELECT 1 FROM (VALUES ('teaching.graph_proposals'),('teaching.graph_decisions'),
     ('teaching.graph_publications'),('teaching.graph_pending'),('teaching.avatars'),
     ('teaching.avatar_revisions'),('teaching.avatar_receipts'),('teaching.resource_files'),
     ('teaching.resource_file_parts'),('teaching.asset_heads'),('teaching.asset_versions'),
     ('teaching.asset_fragments'),('teaching.avatar_mounts'),('teaching.resource_receipts'),
     ('teaching.resource_reviews'),('teaching.conversations'),('teaching.conversation_tasks'),
     ('teaching.conversation_members'),('teaching.conversation_messages'),('teaching.conversation_events'),
     ('teaching.conversation_receipts'),('teaching.studio_templates'),('teaching.studio_editions'),
     ('teaching.studio_citations'),('teaching.studio_reviews'),('teaching.studio_receipts'),
     ('teaching.wallet_intents'),('teaching.wallet_confirmations'),('teaching.wallet_entries'),('teaching.wallet_heads'),
     ('teaching.school_announcement_versions'),('teaching.school_announcement_reads'),('teaching.school_announcement_files'),('teaching.personal_language'),('teaching.market_products'),('teaching.market_versions'),('teaching.market_decisions'),('teaching.market_receipts'),('teaching.market_deliveries'),('teaching.market_calls'),('teaching.market_accruals'),('teaching.market_visitors'),('teaching.market_visitor_sessions'),('teaching.market_cases'),('teaching.market_events'),('teaching.market_health'),
     ('teaching.market_settlements'),('teaching.market_settlement_lines'),('teaching.market_settlement_decisions'),
     ('teaching.market_settlement_claims'),('teaching.market_settlement_payments'),
     ('teaching.wallet_automation'),('teaching.wallet_automation_awards'),
     ('teaching.teacher_task_refs'),('teaching.teacher_task_settlements'),('teaching.teacher_task_quiz_refs'),
     ('teaching.teacher_task_dispatches'),('teaching.teacher_task_quiz_counts'),('teaching.teacher_task_qa'),('teaching.teacher_task_business_refs'),
     ('teaching.roster_proposals'),('teaching.roster_reviews'),('teaching.roster_proposal_receipts'),
      ('teaching.flashcard_publications'),('teaching.personal_flashcard_drafts')) AS writable(rel)
    WHERE NOT has_table_privilege(rel,'SELECT') OR NOT has_table_privilege(rel,'INSERT')
   )
   AND NOT EXISTS(SELECT FROM unnest('{revision,draft,saved_at}'::text[]) col WHERE NOT has_column_privilege('teaching.personal_flashcard_drafts',col,'UPDATE'))
   AND NOT EXISTS(SELECT FROM unnest('{revision,language,request_id}'::text[]) col WHERE NOT has_column_privilege('teaching.personal_language',col,'UPDATE'))
   AND has_table_privilege('teaching.market_visitor_sessions','DELETE')
   AND NOT EXISTS(SELECT FROM unnest('{revision,version,state,reason,updated_at}'::text[]) col WHERE NOT has_column_privilege('teaching.market_products',col,'UPDATE'))
   AND NOT EXISTS(SELECT FROM unnest('{delivered_at,attempts,due_at}'::text[]) col WHERE NOT has_column_privilege('teaching.market_deliveries',col,'UPDATE'))
   AND NOT EXISTS(SELECT FROM unnest('{permissions,revision,updated_at}'::text[]) col WHERE NOT has_column_privilege('teaching.market_visitors',col,'UPDATE'))
   AND NOT EXISTS(SELECT FROM unnest('{expires_at}'::text[]) col WHERE NOT has_column_privilege('teaching.market_visitor_sessions',col,'UPDATE'))
   AND NOT EXISTS(SELECT FROM unnest('{status,revision,updated_at,assignee,task_id,lab,form}'::text[]) col WHERE NOT has_column_privilege('teaching.market_cases',col,'UPDATE'))
   AND has_table_privilege('teaching.wallet_audits','SELECT')
   AND has_table_privilege('teaching.wallet_shadow_entries','SELECT')
   AND has_table_privilege('teaching.wallet_automation','UPDATE')
   AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['available','held','version']) col
    WHERE NOT has_column_privilege('teaching.wallet_heads',col,'UPDATE'))
   AND has_column_privilege('teaching.avatars','revision','UPDATE')
   AND has_column_privilege('teaching.avatars','archived','UPDATE')
   AND has_column_privilege('teaching.resource_files','status','UPDATE')
   AND has_column_privilege('teaching.resource_files','expires_at','UPDATE')
   AND has_column_privilege('teaching.asset_heads','revision','UPDATE')
   AND has_column_privilege('teaching.conversations','revision','UPDATE')
   AND has_column_privilege('teaching.conversations','updated_at','UPDATE')
   AND has_column_privilege('teaching.conversations','title','UPDATE')
   AND has_column_privilege('teaching.conversation_members','removed_at','UPDATE')
   AND has_column_privilege('teaching.conversation_members','preference_revision','UPDATE')
   AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['status','lease','lease_until','points','references_used','dispatched_at','request_digest','delivery_pending']) col
    WHERE NOT has_column_privilege('teaching.conversation_tasks',col,'UPDATE'))
   AND has_table_privilege('teaching.resource_file_parts','DELETE')
   AND has_table_privilege('teaching.asset_fragments','DELETE')
   AND has_table_privilege('teaching.roster_candidates','SELECT')
   AND has_table_privilege('teaching.roster_observations','SELECT')
   AND has_table_privilege('teaching.school_execution_requests','SELECT')
   AND has_table_privilege('teaching.school_execution_requests','INSERT')
   AND has_column_privilege('teaching.school_execution_requests','receipt','UPDATE')
   AND has_column_privilege('teaching.school_execution_requests','task_id','UPDATE')
   AND has_column_privilege('teaching.school_execution_requests','retryable','UPDATE')
   AND has_table_privilege('teaching.graph_revocations','SELECT')
   AND has_table_privilege('teaching.graph_pending','DELETE')
   AND has_column_privilege('teaching.graph_pending','proposal_id','UPDATE')`,[issuer]);
  if(!school.rowCount)return false;
  // Resolve columns and check SELECT access even when a restore has a valid
  // migration ledger but missing or inaccessible application tables.
  await client.query(`
   SELECT e.ticket_dispatch FROM teaching.market_events e LIMIT 0;
   SELECT a.id,c.id,m.account_id,t.teacher_id,k.course_id FROM teaching.accounts a,teaching.classes c,
    teaching.class_members m,teaching.course_teachers t,teaching.courses k LIMIT 0;
   SELECT a.id,w.revision,r.result,e.request_id,q.work_revision FROM teaching.assignments a,teaching.works w,
    teaching.receipts r,teaching.events e,teaching.assignment_review_requests q LIMIT 0;
   SELECT a.id,a.course_id,a.student_id,a.teacher_id,a.revision,a.action,a.created_at,
    a.evidence,a.basis,a.note,a.watch_until,a.item_id,r.alert_decision_id
    FROM teaching.alert_decisions a,teaching.receipts r LIMIT 0;
   SELECT historical_at,stale_batches FROM teaching.graph_revocations LIMIT 0;
   SELECT d.teacher_id,d.task_id,d.revision,d.draft,d.saved_at,p.version,p.source,p.target_pins,p.output,p.removed
    FROM teaching.personal_flashcard_drafts d,teaching.flashcard_publications p LIMIT 0;
   SELECT a.source_space,a.source_digest,a.legacy_id,v.values_text,r.request_id,r.digest
    FROM teaching.avatars a,teaching.avatar_revisions v,teaching.avatar_receipts r LIMIT 0;
   SELECT f.backend,p.part_index,h.revision,v.indexed_at,v.skill_policy,c.ordinal,m.avatar_revision,r.digest
    FROM teaching.resource_files f,teaching.resource_file_parts p,teaching.asset_heads h,teaching.asset_versions v,
     teaching.asset_fragments c,teaching.avatar_mounts m,teaching.resource_receipts r LIMIT 0;
   SELECT teacher_id,course_id,resource_id,revision,base_version,request_id,digest FROM teaching.resource_reviews LIMIT 0;
   SELECT c.id,m.account_id,t.request_digest,n.task_id,e.seq,r.digest FROM teaching.conversations c,
    teaching.conversation_members m,teaching.conversation_tasks t,teaching.conversation_messages n,
    teaching.conversation_events e,teaching.conversation_receipts r LIMIT 0;
   SELECT t.template_id,e.batch_key,c.ordinal,r.status,s.digest FROM teaching.studio_templates t,
    teaching.studio_editions e,teaching.studio_citations c,teaching.studio_reviews r,teaching.studio_receipts s LIMIT 0;
   SELECT i.metadata,e.delta_units,h.initial_total,c.proof_digest,a.block_all,s.position,u.revision,w.delta_units
    FROM teaching.wallet_intents i,teaching.wallet_entries e,teaching.wallet_heads h,teaching.wallet_confirmations c,
     teaching.wallet_audits a,teaching.wallet_shadow_entries s,teaching.wallet_automation u,teaching.wallet_automation_awards w LIMIT 0;
   SELECT q.id,v.definition,d.groups,a.graded_correct,c.homework_item FROM teaching.questions q,
    teaching.question_versions v,teaching.question_disclosures d,teaching.quiz_attempts a,teaching.discussions c LIMIT 0`);
  if(studioEnabled)await client.query(`SELECT batch_key FROM teaching.studio_batches LIMIT 0;
   SELECT call_id FROM teaching.studio_provider_calls LIMIT 0`);
  if(accountingEnabled){
   // Verify runtime privileges only. Editing limits is a separate operator role.
   const grants=await client.query(`SELECT 1 WHERE
    has_table_privilege('teaching.studio_provider_calls','INSERT')
    AND has_table_privilege('teaching.studio_provider_calls','UPDATE')
    AND has_column_privilege('teaching.studio_provider_calls','private_voice_preview','INSERT')
    AND has_table_privilege('teaching.ai_settlements','INSERT')
    AND has_table_privilege('teaching.ai_settlements','UPDATE')
    AND has_table_privilege('teaching.ai_denials','INSERT')`);
   if(!grants.rowCount)return false;
   await client.query(`
    SELECT call_id,invocation_id,iss,batch_key,course_id,model_id,revision,kind,step,phase,provider,model,
     started_at,responded_at,http_status,outcome,input_tokens,output_tokens,cached_tokens,reasoning_tokens,
     pricing,price_version,cost_nano_usd,issues,receipt_confirmed,channel,account_key,ordinal,reserve_nano_usd,lease_until,
     provider_project_id,provider_request_id,private_voice_preview
     FROM teaching.studio_provider_calls LIMIT 0;
    SELECT invocation_id,iss,request_key,step,units,state,created_at,updated_at FROM teaching.ai_settlements LIMIT 0;
    SELECT iss,scope,subject,daily_calls,daily_nano_usd,concurrency FROM teaching.ai_limits LIMIT 0;
    SELECT iss,created_at,reason FROM teaching.ai_denials LIMIT 0`);
  }
  return true;
 });
}

export type CourseRow={
 course_id:number;iss:string;class_id:string;class_name:string;name:string;group_id:string;term:string;academic_year?:string|null;
 phase:'未开始'|'进行中'|'已结束';roster_version:number;bank_version:number;timezone:string;materials:string[];
};

export async function account(client:PoolClient,actor:Actor):Promise<{name:string}>{

 if(actor.role==='管理端'&&!experimentAdmin(actor)&&!knowledgeAdmin(actor)&&!creditAdmin(actor)&&!marketAdmin(actor))fail(403,'缺少教学授权。');
 return accountName(client,actor);
}

export async function accountName(client:PoolClient,actor:Actor){
 const {rows}=await client.query<{name:string}>(
  'SELECT name FROM teaching.accounts WHERE iss=$1 AND id=$2 AND role=$3 AND enabled',
  [actor.iss,actor.sub,actor.role]);
 if(!rows.length)fail(404,'教学账户不存在。');
 return rows[0];
}

// Request and login readers take the same school lock. Roster imports
// and account-wide sign-outs serialize against new session issuance.
export async function lockRoster(client:PoolClient,iss:string,exclusive=false){
 const school=await client.query('SELECT iss FROM teaching.schools WHERE iss=$1 FOR '+(exclusive?'UPDATE':'SHARE'),[iss]);
 return school.rows.length>0;
}

// Keep request-local session evidence out of Actor, JSON, queues and logs.
// A trusted non-OIDC actor still uses the ordinary roster checks below.
const sessionChecks=new WeakMap<Actor,(client:PoolClient)=>Promise<void>>();
export function bindSchoolSession(actor:Actor,check:(client:PoolClient)=>Promise<void>){
 sessionChecks.set(actor,check);
}

export async function lockSchoolSession(client:PoolClient,actor:Actor):Promise<void>{
 if(!await lockRoster(client,actor.iss))fail(404,'教学账户不存在。');
 const recheck=sessionChecks.get(actor);
 if(recheck)await recheck(client);
}

// Personal presentation can be edited by any active workspace identity, not by a posted account ID.
export async function lockOwnPreferences(client:PoolClient,actor:Actor){
 await lockSchoolSession(client,actor);
 await accountName(client,actor);
 const {rows:[row]}=await client.query(`SELECT 1 FROM teaching.accounts a WHERE a.iss=$1 AND a.id=$2
  AND NOT EXISTS(SELECT FROM teaching.school_identities i WHERE i.iss=a.iss AND i.account_id=a.id AND (NOT i.active OR NOT a.directory_current))
  AND NOT EXISTS(SELECT FROM teaching.school_holds h WHERE h.iss=a.iss AND h.active AND h.target IN ('',a.id))`,[actor.iss,actor.sub]);
 if(!row)fail(403,'当前校园账号不可编辑偏好。');
}
// Management of a single capability grants no course or library access.
export async function lockCapability(client:PoolClient,actor:Actor,grant:'skills:manage'|'mcp:manage'|'sandbox:manage'){
 if(actor.role!=='管理端'||!actor.permissions?.includes(grant))fail(403,'缺少能力管理授权。');
 await lockSchoolSession(client,actor);
 await accountName(client,actor);
 const {rows:[row]}=await client.query(`SELECT 1 FROM teaching.accounts a
  LEFT JOIN teaching.school_identities i ON i.iss=a.iss AND i.account_id=a.id
  WHERE a.iss=$1 AND a.id=$2 AND (i.account_id IS NULL OR (i.active AND a.directory_current AND $3=ANY(i.permissions)))
   AND NOT EXISTS(SELECT FROM teaching.school_holds h WHERE h.iss=a.iss AND h.active AND h.target=a.id)`,
  [actor.iss,actor.sub,grant]);
 if(!row)fail(403,'学校管理授权已失效。');
}

export async function lockSchool(client:PoolClient,actor:Actor):Promise<void>{
 await lockSchoolSession(client,actor);
 await account(client,actor);
}

// Directory access is separate from teaching, model and market privileges.
export async function lockDirectoryReader(client:PoolClient,actor:Actor,permission:'directory:read'|'courses:read'='directory:read'){
 if(permission==='courses:read'?!coursesReader(actor):!directoryReader(actor))fail(403,'没有查看学校目录的授权。');
 await lockSchoolSession(client,actor);
 const {rows:[row]}=await client.query<{revision:number}>(`
  SELECT s.revision FROM teaching.schools s
  JOIN teaching.accounts a ON a.iss=s.iss AND a.id=$2 AND a.role='管理端' AND a.enabled AND a.directory_current
  JOIN teaching.school_identities i ON i.iss=a.iss AND i.account_id=a.id
  WHERE s.iss=$1 AND i.active AND $3=ANY(i.permissions)
   AND NOT EXISTS(SELECT FROM teaching.school_holds h WHERE h.iss=a.iss AND h.active AND h.target=a.id)`,
  [actor.iss,actor.sub,permission]);
 if(!row)fail(403,'没有查看学校目录的授权。');
 return row.revision;
}

// Open grant administrators have no implicit academic or catalog privileges.
export async function lockOpenManager(client:PoolClient,actor:Actor):Promise<void>{
 if(actor.role!=='管理端'||!actor.permissions?.includes('open:manage'))fail(403,'缺少开放平台管理权限。');
 await lockSchoolSession(client,actor);
 await accountName(client,actor);
}

// Ordinary activity writers can proceed together. Decisions and experiment
// scheduling need a stable course. Request the final mode once, in course
// order, after the receipt claim and before any fact locks. Two transactions
// holding SHARE cannot both upgrade to NO KEY UPDATE without a deadlock.
export async function lockCourseActivity(client:PoolClient,courseIds:number[],mode:'shared'|'exclusive'='shared'){
 await client.query(`SELECT course_id FROM teaching.courses WHERE course_id=ANY($1::int[])
  ORDER BY course_id FOR ${mode==='exclusive'?'NO KEY UPDATE':'SHARE'}`,[courseIds]);
}

// A school login discovers its current course IDs here. All subsequent
// operations also intersect that list with the membership predicates.
const classMember=`EXISTS (SELECT 1 FROM teaching.class_members m
  WHERE m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=a.id)`;
const rosterCourses=`
  JOIN teaching.accounts a ON a.iss=c.iss AND a.id=$2
  WHERE c.iss=$1 AND c.linked AND a.enabled AND a.role=$3
    AND (a.role='管理端' OR (
      ${classMember}
      AND (a.role='学生端' OR (a.role='教师端' AND EXISTS (
        SELECT 1 FROM teaching.course_teachers t
        WHERE t.iss=c.iss AND t.course_id=c.course_id AND t.teacher_id=a.id)))))`;

export async function rosterCourseIds(client:PoolClient,actor:Actor):Promise<number[]>{
 if(actor.role==='管理端'&&!experimentAdmin(actor))return [];
 const {rows}=await client.query<{course_id:number}>(
  'SELECT c.course_id FROM teaching.courses c '+rosterCourses+' ORDER BY c.course_id',[actor.iss,actor.sub,actor.role]);
 return rows.map(row=>row.course_id);
}

export type ProfileCourse=Pick<CourseRow,'course_id'|'class_name'|'name'|'group_id'|'term'|'academic_year'|'phase'|'roster_version'|'bank_version'>;
type StudentRow={student_name:string}&({course_id:null}|(ProfileCourse&{pending:number}));

// One SELECT has one MVCC snapshot. The outer join preserves an enabled
// account with no visible classes, distinct from an absent or disabled one.
// Count via pending_interventions only for sections in both the token and
// the current roster. No materials, assessment data or other students.
export async function studentProfile(pool:Pool,actor:Actor,workspace=false){
 if(actor.role!=='学生端')fail(403,'需要学生身份。');
 const {rows}=await pool.query<StudentRow>(`
  SELECT a.name AS student_name,c.course_id,k.name AS class_name,c.name,c.group_id,c.term,${workspace?'c.academic_year,':''}
         c.phase,c.roster_version,c.bank_version,
         (SELECT count(*)::int FROM teaching.interventions i
          WHERE i.student_id=a.id AND i.course_id=c.course_id AND i.feedback_at IS NULL) AS pending
  FROM teaching.accounts a
  LEFT JOIN (teaching.courses c JOIN teaching.classes k ON k.iss=c.iss AND k.id=c.class_id)
    ON c.iss=a.iss AND c.linked AND c.course_id=ANY($3::int[]) AND ${classMember}
  WHERE a.iss=$1 AND a.id=$2 AND a.role='学生端' AND a.enabled
  ORDER BY c.course_id`,[actor.iss,actor.sub,actor.courseIds]);
 if(!rows.length)fail(404,'教学账户不存在。');
 return rows;
}

// Only identity and experiment reads allow a platform reviewer. Classroom
// queries must keep their membership requirement even when called off HTTP.
// Annual reporting is workspace metadata. Neither command authorization nor
// historical migrations depend on the reporting fields introduced in 069.
export async function identityCourses(client:PoolClient,actor:Actor,courseId?:number,workspace=false):Promise<CourseRow[]>{
 if(actor.role==='管理端'&&!experimentAdmin(actor))fail(403,'缺少实验项目和终验授权。');
 const {rows}=await client.query<CourseRow>(`
  SELECT c.course_id,c.iss,c.class_id,k.name AS class_name,c.name,c.group_id,c.term,${workspace?'c.academic_year,':''}c.phase,
         c.roster_version,c.bank_version,c.materials,s.timezone
  FROM teaching.courses c
  JOIN teaching.schools s ON s.iss=c.iss
  JOIN teaching.classes k ON k.iss=c.iss AND k.id=c.class_id
  ${rosterCourses}
    AND c.course_id=ANY($4::int[]) AND ($5::int IS NULL OR c.course_id=$5)
  ORDER BY c.course_id`,[actor.iss,actor.sub,actor.role,actor.courseIds,courseId??null]);
 return rows;
}

export async function authorizedCourses(client:PoolClient,actor:Actor,courseId?:number):Promise<CourseRow[]>{
 if(actor.role==='管理端')fail(403,'实验管理权限不包含此项教学操作。');
 return identityCourses(client,actor,courseId);
}

export async function authorizeCourse(client:PoolClient,actor:Actor,courseId:number,lock=true):Promise<CourseRow>{
 if(lock)await lockSchool(client,actor);
 const [course]=await authorizedCourses(client,actor,courseId);
 if(!course)fail(404,'教学资源不存在。');
 return course;
}

// Only for an already authorized course. $2 is the student actor, or NULL
// for an assigned teacher who is allowed to see the current class.
export const roster=`
 SELECT a.id,a.name FROM teaching.courses c
 JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id
 JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
 WHERE c.course_id=$1 AND c.linked AND a.enabled AND a.role='学生端' AND ($2::text IS NULL OR a.id=$2)`;

export async function activeStudentIds(client:PoolClient,courseId:number):Promise<string[]>{
 const result=await client.query<{id:string}>(roster+' ORDER BY a.id',[courseId,null]);
 return result.rows.map(row=>row.id);
}

export async function authorizeWork(client:PoolClient,actor:Actor,workId:number,lock=true):Promise<CourseRow>{
 if(lock)await lockSchool(client,actor);
 const {rows}=await client.query<{course_id:number;student_id:string}>(`
  SELECT w.course_id,w.student_id FROM teaching.works w
  JOIN teaching.courses c ON c.course_id=w.course_id
  JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=w.student_id
  JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
  WHERE w.id=$1 AND c.iss=$2 AND a.enabled AND a.role='学生端'`,[workId,actor.iss]);
 const work=rows[0];
 if(!work||(actor.role==='学生端'&&work.student_id!==actor.sub))fail(404,'教学资源不存在。');
 return authorizeCourse(client,actor,work.course_id,false);
}

export const normalizeCourseQAQuestion=(q:string)=>q.trim().replace(/[？?。！!]+$/,'').replace(/\s+/g,'').toLowerCase();

// Call after lockSchool in write transactions or inside a read snapshot.
export async function authorizeDiscussion(client:PoolClient,actor:Actor,qaId:string):Promise<CourseRow>{
 const {rows}=await client.query<{course_id:number}>(`
  SELECT d.course_id FROM teaching.discussions d
  JOIN teaching.courses c ON c.course_id=d.course_id
  JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=d.student_id
  JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
  WHERE d.id=$1 AND c.iss=$2 AND a.enabled AND a.role='学生端'
   AND (($3='学生端' AND d.student_id=$4) OR ($3='教师端' AND d.gateway_request_id IS NULL))`,
  [qaId,actor.iss,actor.role,actor.sub]);
 if(!rows.length)fail(404,'教学资源不存在。');
 return authorizeCourse(client,actor,rows[0].course_id,false);
}
