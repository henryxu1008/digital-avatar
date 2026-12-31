import type {PoolClient} from 'pg';
import type {SchoolDirectory} from './roster.ts';
import {fail} from './context.ts';

// Candidate sets are admissions for requesting, never enrolled members. Unspecified
// lists on a replacement class withdraw that class's previously declared candidates.
export async function observeRoster(c:PoolClient,data:SchoolDirectory,removed?:{classes:string[];accounts:string[]}){
 const installed=(await c.query("SELECT 1 FROM teaching.migrations WHERE version=76")).rowCount;
 if(!installed){
  if(data.classes.some(row=>row.rosterCandidateIds!==undefined))fail(409,'校方候选名单需要数据库迁移 076。');
  return;
 }
 const {iss,revision}=data;
 const classIds=data.classes.map(row=>row.id);
 await c.query(`DELETE FROM teaching.roster_candidates WHERE iss=$1 AND
  ($2::text[] IS NULL OR class_id=ANY($2) OR student_id=ANY($3::text[]))`,
 [iss,removed?[...removed.classes,...classIds]:null,removed?.accounts??[]]);
 const pairs=data.classes.flatMap(row=>(row.rosterCandidateIds??[]).map(student=>({class_id:row.id,student_id:student})));
 await c.query(`INSERT INTO teaching.roster_candidates SELECT $1,t.* FROM jsonb_to_recordset($2) t(class_id text,student_id text)`,[iss,JSON.stringify(pairs)]);
 await c.query(`DELETE FROM teaching.roster_candidates r USING teaching.accounts a
  WHERE a.iss=r.iss AND a.id=r.student_id AND r.iss=$1 AND (NOT a.enabled OR a.role<>'学生端')`,[iss]);
 // Existing membership is authoritative even when the candidate flag is subsequently removed.
 // Record the first conclusive observation; later withdrawal does not rewrite what was observed.
 await c.query(`WITH observed AS (
  SELECT p.iss,p.id,r.approve,NOT EXISTS(SELECT FROM unnest(p.student_ids) s WHERE NOT EXISTS(
   SELECT FROM teaching.class_members m JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
   WHERE m.iss=p.iss AND m.class_id=p.class_id AND m.account_id=s AND a.enabled AND a.role='学生端')) AS matched,
   EXISTS(SELECT FROM teaching.class_members m JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
    WHERE m.iss=p.iss AND m.class_id=p.class_id AND m.account_id=ANY(p.student_ids) AND a.enabled AND a.role='学生端') AS any_matched,
   EXISTS(SELECT FROM teaching.class_members m JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
    WHERE m.iss=p.iss AND m.class_id=p.class_id AND m.account_id=p.teacher AND a.enabled AND a.role='教师端') AS teacher_ok,
   NOT EXISTS(SELECT FROM unnest(p.student_ids) s WHERE
    NOT EXISTS (SELECT FROM teaching.roster_candidates k WHERE k.iss=p.iss AND k.class_id=p.class_id AND k.student_id=s)
    AND NOT EXISTS (SELECT FROM teaching.class_members m JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
    WHERE m.iss=p.iss AND m.class_id=p.class_id AND m.account_id=s AND a.enabled AND a.role='学生端')) AS eligible
  FROM teaching.roster_proposals p LEFT JOIN teaching.roster_reviews r USING(iss,id)
  LEFT JOIN teaching.roster_observations o USING(iss,id)
  WHERE p.iss=$1 AND o.id IS NULL AND p.created_revision<$2 AND r.approve IS DISTINCT FROM false)
  INSERT INTO teaching.roster_observations SELECT iss,id,coalesce(approve,false) AND matched AND teacher_ok,$2
  FROM observed WHERE NOT teacher_ok OR NOT eligible OR matched OR (approve IS NULL AND any_matched) ON CONFLICT DO NOTHING`,[iss,revision]);
}
