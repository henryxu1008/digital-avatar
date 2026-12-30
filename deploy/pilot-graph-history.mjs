import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {Pool} from 'pg';
import {z} from 'zod';
import {operatorDatabase} from '../server/deployment-config.mjs';
import {boundPilot} from '../server/pilot-isolation.mjs';
import {inTransaction,lockRoster,snapshot,verifyTeachingRelease} from '../server/teaching/db.ts';
import {auditSchool} from '../server/teaching/school-controls.ts';
import {approvalLineage,withdrawnDuringReview} from '../server/teaching/graph-review.ts';
import {publishedRecord} from '../server/teaching/studio-records.ts';
import {publishedId,publishedKind} from '../shared/published-id.ts';
import {archiveDigest,recoveryLabel} from './pilot-recovery-evidence.mjs';
import {readReport,scope,sha256,stamp} from './pilot-evidence.mjs';

const positive=z.int().positive().max(2147483647);
const label=max=>z.string().min(1).max(max).refine(s=>s===s.trim()&&!/[\u0000\ud800-\udfff]/u.test(s));
const identity={deliveryId:archiveDigest,ticket:recoveryLabel,rosterRevision:positive};
const withdrawal=z.strictObject({section:label(128),kind:z.enum(['teacher','material']),subject:label(512)});
const sourceSchema=scope.extend({...identity,issuer:label(512),coverage:z.enum(['empty','reviewed']),
 sections:z.array(label(128)),history:z.array(z.strictObject({
  eventId:z.string().regex(/^[1-9]\d{0,18}$/),revision:positive,withdrawals:z.array(withdrawal)
 }))});
export const graphHistoryEvidence=stamp.extend({...identity,sourceDigest:archiveDigest,planDigest:archiveDigest,
 checkedSections:z.int().nonnegative(),withdrawals:z.int().nonnegative(),decision:z.literal('verified')
}).refine(r=>r.checkedSections>0||r.withdrawals===0);

function check(ok){if(!ok)throw Error('Graph history reconciliation failed')}

// Only original records that existed before continuous revocation tracking
// can need repair. Include historical and unlinked sections and retained jobs.
async function inventory(client,issuer){
 const {rows}=await client.query(`
  WITH cutoff AS (SELECT installed_at FROM teaching.migrations WHERE version=32),
  legacy AS (
   SELECT course_id FROM teaching.graph_proposals,cutoff WHERE created_at<installed_at
   UNION ALL SELECT v.course_id FROM teaching.graph_publications p
    JOIN teaching.graph_versions v USING(course_id,revision),cutoff WHERE v.created_at<installed_at
   UNION ALL SELECT b.course_id FROM teaching.studio_batches b,cutoff
    WHERE b.created_at<installed_at AND ${publishedRecord}
  )
  SELECT c.external_id AS section,count(*)::int AS records FROM legacy l JOIN teaching.courses c USING(course_id)
  WHERE c.iss=$1 GROUP BY c.external_id ORDER BY c.external_id COLLATE "C"`,[issuer]);
 return rows;
}

// Pin every relevant roster transaction, including explicit no-change entries.
// Neither the source file nor the workstation clock supplies effective times.
async function history(client,issuer){
 const {rows}=await client.query(`
  SELECT event_id::text AS "eventId",revision,action,occurred_at::text AS recorded
  FROM teaching.school_audit WHERE iss=$1 AND action IN ('roster.manual','roster.snapshot','roster.delta')
   AND occurred_at>=(SELECT installed_at FROM teaching.migrations WHERE version=31)
   AND occurred_at<(SELECT installed_at FROM teaching.migrations WHERE version=32)
  ORDER BY event_id::bigint`,[issuer]);
 return rows;
}

// Compare each historical withdrawal with the two ends of the approval.
// Pin the invalid original revisions in the plan. A subsequent independent
// review can clear the admission hold without changing that approved plan.
async function inspectApprovals(client,issuer,changes){
 const {rows}=await client.query(`
  WITH revoked AS (
   SELECT c.course_id,w.ordinal,w.subject,w.recorded AS historical_at
   FROM jsonb_to_recordset($2::jsonb) AS w(ordinal int,section text,kind text,subject text,recorded timestamptz)
   JOIN teaching.courses c ON c.iss=$1 AND c.external_id=w.section WHERE w.kind='teacher'
  ), approved AS (
   SELECT p.course_id,p.base_revision+1 AS revision,p.created_at,p.author_id,d.created_at AS decided_at
   FROM teaching.graph_proposals p JOIN teaching.graph_decisions d ON d.proposal_id=p.id AND d.action='approve'
  ) SELECT r.ordinal,l.course_id,l.revision FROM revoked r JOIN approved l USING(course_id)
  WHERE ${withdrawnDuringReview} ORDER BY r.ordinal,l.revision`,[issuer,JSON.stringify(changes)]);
 const courses=new Map();
 for(const {ordinal,course_id,revision} of rows){
  (changes[ordinal].invalid??=[]).push(revision);
  if(!courses.has(course_id))courses.set(course_id,new Set());
  courses.get(course_id).add(revision);
 }
 let invalidApprovals=0,awaitingReview=0;
 for(const [id,revisions] of courses){
  invalidApprovals+=revisions.size;
  const {rows:[result]}=await client.query(`${approvalLineage}
   SELECT EXISTS(SELECT FROM approvals WHERE revision>ALL($2::int[]))
    AND NOT EXISTS(SELECT FROM lineage WHERE origin=ANY($2::int[]) AND revision=(
     SELECT max(revision) FROM teaching.graph_versions WHERE course_id=$1)) AS resolved`,[id,[...revisions]]);
  if(!result.resolved)awaitingReview++;
 }
 return {invalidApprovals,awaitingReview};
}

// Only the original deterministic task ID identifies the source edition.
// Never infer a new grant from the job's creation time or from a reused name.
// Retain only the opaque keys of late jobs with no confirmed newer review.
async function bindJobs(client,issuer,changes){
 const {rows}=await client.query(`
  SELECT w.ordinal,b.course_id,b.owner_id,b.owner_role,b.batch_key,b.task_id,
   b.data#>>'{plan,document,coverage,course,digest}' AS digest,
   b.data#>>'{plan,document,coverage,course,part}' AS part,b.data#>>'{plan,kind}' AS kind,
   b.data#>'{plan,document,teaching}' AS teaching,b.data#>'{plan,document,layered}' AS layered
  FROM jsonb_to_recordset($2::jsonb) AS w(ordinal int,section text,kind text,subject text,recorded timestamptz,invalid int[])
  JOIN teaching.courses c ON c.iss=$1 AND c.external_id=w.section
  JOIN teaching.studio_batches b ON b.course_id=c.course_id AND b.iss=$1
  WHERE ((w.kind='material' AND w.subject=ANY(b.materials) AND b.created_at>w.recorded)
    OR w.invalid IS NOT NULL) AND ${publishedRecord}
  ORDER BY w.ordinal,b.batch_key COLLATE "C"`,[issuer,JSON.stringify(changes)]);
 let ordinal,versions;
 for(const b of rows){
  const w=changes[b.ordinal];
  if(ordinal!==b.ordinal){
   ordinal=b.ordinal;
   versions=w.invalid?(await client.query(`${approvalLineage}
    SELECT revision FROM lineage WHERE origin<>ALL($2::int[])`,[b.course_id,w.invalid])).rows:
    (await client.query(`${approvalLineage}
    SELECT l.revision FROM lineage l JOIN teaching.graph_publications p ON p.course_id=$1 AND p.revision=l.revision
    WHERE l.created_at>$2 AND p.data->'catalogue' @> jsonb_build_array(jsonb_build_object('material',$3::text))`,
   [b.course_id,w.recorded,w.subject])).rows;
  }
  const kind=publishedKind(b.kind,b.teaching??undefined,b.layered??undefined);
  if(!kind||!versions.some(v=>publishedId(issuer,b.owner_id,b.owner_role,b.course_id,v.revision,b.digest,Number(b.part),kind)===b.task_id))
   w.stale.push(b.batch_key);
 }
}

async function plan(client,site,source,sourceDigest){
 const {issuer}=await boundPilot(client,site.profiles.platform);
 const {rows:[school]}=await client.query(`
  SELECT revision,(SELECT installed_at::text FROM teaching.migrations WHERE version=32) AS cutoff
  FROM teaching.schools WHERE iss=$1 AND NOT EXISTS(SELECT FROM teaching.schools WHERE iss<>$1)`,[issuer]);
 check(school?.cutoff&&source.rosterRevision<=school.revision&&source.issuer===issuer);
 const sections=await inventory(client,issuer);
 check((source.coverage==='empty')===(sections.length===0));
 const scopeIds=new Set(source.sections);
 check(scopeIds.size===source.sections.length&&scopeIds.size===sections.length&&sections.every(s=>scopeIds.has(s.section)));
 const events=sections.length?await history(client,issuer):[];
 check(source.history.length===events.length);
 const changes=[];
 for(const [i,event] of events.entries()){
  const row=source.history[i];
  check(row.eventId===event.eventId&&row.revision===event.revision&&row.revision<=source.rosterRevision&&
   (!i||row.revision>events[i-1].revision));
  const seen=new Set();
  for(const w of row.withdrawals){
   const key=JSON.stringify(w);
   check(scopeIds.has(w.section)&&!seen.has(key)&&(w.kind==='teacher'||event.action==='roster.manual'));
   seen.add(key);
   changes.push({...w,revision:row.revision,recorded:event.recorded,ordinal:changes.length,stale:[]});
  }
 }
 // No supplied names become new subjects. The original proposal, publication
 // or published job must already identify this subject in the same section.
 const input=JSON.stringify(changes);
 const {rowCount}=await client.query(`
  SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS w(section text,kind text,subject text,recorded timestamptz)
   JOIN teaching.courses c ON c.iss=$1 AND c.external_id=w.section
  WHERE EXISTS(SELECT FROM teaching.graph_proposals p WHERE p.course_id=c.course_id
   AND p.created_at<=w.recorded AND CASE WHEN w.kind='teacher' THEN p.author_id=w.subject
    ELSE p.data->'catalogue' @> jsonb_build_array(jsonb_build_object('material',w.subject)) END)
   OR w.kind='material' AND (
    EXISTS(SELECT FROM teaching.graph_publications p JOIN teaching.graph_versions v USING(course_id,revision)
     WHERE p.course_id=c.course_id AND v.created_at<=w.recorded
      AND p.data->'catalogue' @> jsonb_build_array(jsonb_build_object('material',w.subject)))
    OR EXISTS(SELECT FROM teaching.studio_batches b WHERE b.course_id=c.course_id AND ${publishedRecord}
      AND b.created_at<=w.recorded AND w.subject=ANY(b.materials)))`,[issuer,input]);
 check(rowCount===changes.length);
 const review=await inspectApprovals(client,issuer,changes);
 await bindJobs(client,issuer,changes);
 const summary={...site.identity,deliveryId:site.id,ticket:source.ticket,rosterRevision:source.rosterRevision,
  sourceDigest,checkedSections:sections.length,withdrawals:changes.length};
 const planDigest=sha256(JSON.stringify({summary,cutoff:school.cutoff,sections,events,changes}));
 return {report:{...summary,planDigest},input:JSON.stringify(changes),current:school.revision,review};
}

const requested=`SELECT c.course_id,w.kind,w.subject,w.revision,w.recorded AS historical_at,w.stale
 FROM jsonb_to_recordset($2::jsonb) AS w(section text,kind text,subject text,revision integer,recorded timestamptz,stale text[])
 JOIN teaching.courses c ON c.iss=$1 AND c.external_id=w.section`;
async function reconcile(client,operation,site,source,sourceDigest,approvedPlan){
 await client.query("SET LOCAL TIME ZONE 'UTC'");
 await client.query("SET LOCAL DateStyle='ISO, YMD'");
 await client.query('SET LOCAL row_security=off');
 const issuer=site.site.issuer,apply=operation==='apply';
 if(apply){
  // Use the controlled migration login. No additional online duty receives
  // access to the source, historical timestamps or both subject kinds.
  const owner=await client.query(`SELECT 1 FROM pg_class WHERE oid='teaching.graph_revocations'::regclass
   AND session_user=current_user AND session_user=pg_get_userbyid(relowner)`);
  check(owner.rowCount&&await lockRoster(client,issuer,true));
 }
 const {report,input,current,review}=await plan(client,site,source,sourceDigest);
 const {planDigest,ticket,withdrawals,rosterRevision}=report;
 if(operation!=='preview')check(approvedPlan===planDigest);
 const params=[issuer,input];
 // Check exact equality after writing. A later source cannot quietly omit
 // a previous historical entry or change an existing live 032 withdrawal.
 const query=`WITH expected AS (${requested}),actual AS (
   SELECT course_id,kind,subject,revision,historical_at,stale_batches FROM teaching.graph_revocations
    JOIN teaching.courses c USING(course_id) WHERE c.iss=$1 AND historical_at IS NOT NULL
  ) SELECT NOT EXISTS(SELECT * FROM expected EXCEPT SELECT * FROM actual)
   AND NOT EXISTS(SELECT * FROM actual EXCEPT SELECT * FROM expected) AS complete`;
 const auditTicket=ticket.length<=64?ticket:'x-'+sha256(ticket).slice(0,62);
 const changes=[sourceDigest,planDigest].flatMap((digest,i)=>['d'+i+'a.'+digest.slice(0,32),'d'+i+'b.'+digest.slice(32)]);
 const {rows}=await client.query(`SELECT actor,revision,affected_count,changes,
  actor=(SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid='teaching.graph_revocations'::regclass) AS authorized
  FROM teaching.school_audit WHERE iss=$1 AND action='graph.history' AND ticket=$2`,[issuer,auditTicket]);
 if(rows.length){
  const [event]=rows;
  check(rows.length===1&&event.authorized&&event.revision===rosterRevision&&event.affected_count===withdrawals&&
   isDeepStrictEqual(event.changes,changes));
 }
 if(operation==='preview'){
  check(current===rosterRevision);
  return {...report,...review,decision:'requires-independent-review'};
 }
 if(!rows.length){
  check(apply&&current===rosterRevision);
  await client.query(`INSERT INTO teaching.graph_revocations(course_id,kind,subject,revision,historical_at,stale_batches)
   ${requested} ON CONFLICT DO NOTHING`,params);
  await auditSchool(client,issuer,{action:'graph.history',revision:rosterRevision,ticket:auditTicket,count:withdrawals,changes});
 }
 check((await client.query(query,params)).rows[0].complete);
 if(apply)return {...report,...review,decision:'recorded',replayed:!!rows.length};
 check(review.awaitingReview===0);
 const {rows:[clock]}=await client.query('SELECT clock_timestamp() AS checked');
 // The signed historical window is unchanged when today's directory advances.
 // Report the current revision to match the independent school monitor.
 return graphHistoryEvidence.parse({...report,rosterRevision:current,decision:'verified',checkedAt:clock.checked.toISOString()});
}

export async function graphHistory(env,operation,siteFile,sourceFile,approvedSource,approvedPlan){
 check(['preview','apply','verify'].includes(operation));
 if(operation==='preview')check(approvedPlan===undefined);
 else archiveDigest.parse(approvedPlan);
 const {sitePlan}=await import('./pilot-site.mjs');
 const site=sitePlan(await readReport(siteFile));
 const source=sourceSchema.parse(await readReport(sourceFile,archiveDigest.parse(approvedSource)));
 check(source.deliveryId===site.id&&source.ticket===site.site.criteria.ticket&&source.issuer===site.site.issuer&&
  Object.entries(site.identity).every(([field,value])=>source[field]===value));
 check(!Object.keys(env).some(key=>env[key]&&key!=='PILOT_GRAPH_HISTORY_DATABASE_URL'&&
  (key.endsWith('_DATABASE_URL')||['PILOT_BINDING_KEY','SCHOOL_OIDC_CLIENT_SECRET','SKILL_SESSION_SECRET','SKILL_REDIS_TOKEN',
   'OPENAI_API_KEY','OPENAI_ADMIN_KEY','SCHOOL_FEED_TOKEN'].includes(key))));
 const pool=new Pool({connectionString:operatorDatabase(env.PILOT_GRAPH_HISTORY_DATABASE_URL).href,
  max:1,connectionTimeoutMillis:5000,statement_timeout:30000,lock_timeout:5000});
 try{
  await verifyTeachingRelease(pool,new URL('../server/teaching/migrations/',import.meta.url));
  const run=operation==='apply'?inTransaction:snapshot;
  return await run(pool,client=>reconcile(client,operation,site,source,approvedSource,approvedPlan));
 }finally{await pool.end()}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  const args=process.argv.slice(2);
  check(args.length===(args[0]==='preview'?4:5));
  console.log(JSON.stringify(await graphHistory(process.env,...args)));
 }catch{
  console.error('Graph history check blocked. Verify school, approved source, scope, roster, plan and audit.');
  process.exitCode=1;
 }
}
