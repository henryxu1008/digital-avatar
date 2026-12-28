import type {PoolClient} from 'pg';
import {questionIdentity} from '../../shared/question-identity.ts';
import type {PaperItem,PaperGrades} from '../../shared/assignment-rules.ts';
import type {ImportedQuestion,RosterSnapshot} from './roster.ts';
import {legacyFaces,type BankIssue,type PriorDisclosure} from './upstream-bank.ts';
import {assignmentUse,practiceUse} from './question-bank.ts';
import {fail} from './context.ts';

export type Face=Parameters<typeof questionIdentity>[0];
type Reason='practice'|'retest'|'feedback'|'legacy';
type Evidence={groups:string[];source_id:string|null;face:Face;reason:Reason;external_id?:string};
type Scope={iss:string;groups:string[]};
const key=(group:string,value:string)=>JSON.stringify([group,value]);
const conflict='同一课程组仍有可提交的保密试卷，暂不能公开相同题目的答案。';

// Acquire after the school/receipt locks, before course/work locks. The
// exclusive roster lock covers imports. A previously moved paper is protected
// in both groups, including during concurrent publication and extensions.
export async function lockDisclosures(client:PoolClient,iss:string,courseIds:number[]){
 await client.query(`
  SELECT pg_advisory_xact_lock(lock_id) FROM (
   SELECT DISTINCT hashtextextended(jsonb_build_array('teaching-disclosure',$1::text,g)::text,0) AS lock_id
   FROM (
    SELECT group_id AS g FROM teaching.courses WHERE course_id=ANY($2::int[])
    UNION SELECT unnest(disclosure_groups) FROM teaching.assignments WHERE course_id=ANY($2::int[])
   ) scopes ORDER BY lock_id
  ) locks`,[iss,courseIds]);
}

export const disclosureIdentities=(face:Face)=>[...new Set(legacyFaces(face).map(questionIdentity))];

export function disclosureIndex(rows:Evidence[]){
 const sources=new Map<string,Evidence>(),faces=new Map<string,Evidence>();
 for(const row of rows){
  const identities=disclosureIdentities(row.face);
  for(const group of row.groups){
   if(row.source_id)sources.set(key(group,row.source_id),row);
   for(const identity of identities)faces.set(key(group,identity),row);
  }
 }
 return (groups:string[],id:string|null|undefined,face:Face)=>{
  const identities=disclosureIdentities(face);
  for(const group of groups){
   const source=id?sources.get(key(group,id)):undefined;
   if(source)return source;
   for(const identity of identities){const found=faces.get(key(group,identity));if(found)return found}
  }
 };
}

export async function disclosed(client:PoolClient,{iss,groups}:Scope){
 const {rows}=await client.query<Evidence>(`
  SELECT d.groups,d.source_id,d.face,d.reason FROM teaching.question_disclosures d
  JOIN teaching.courses c USING(course_id) WHERE c.iss=$1 AND d.groups && $2::text[]
  ORDER BY d.recorded_at`,[iss,groups]);
 return disclosureIndex(rows);
}

export async function protectedQuestions(client:PoolClient,iss:string,groups?:string[]){
 return (await client.query<Evidence>(`
  SELECT groups,source_id,face,'feedback' AS reason FROM teaching.protected_questions
  WHERE iss=$1 AND ($2::text[] IS NULL OR groups && $2)`,[iss,groups??null])).rows;
}

// Fetch once for an entire multi-section batch, then check each target's own groups.
export async function confidentialCheck(client:PoolClient,scope:Scope){
 const known=await disclosed(client,scope);
 return (groups:string[],items:PaperItem[])=>{
  if(items.some(item=>known(groups,item.sourceQuestion?.id,item)))
   fail(409,'题目用途冲突。试卷包含已开放自测、复测或可能已公开答案的题目，请更换题目或明确允许使用已公开题。');
 };
}

export async function blockedAnswers(client:PoolClient,scope:Scope,items:PaperItem[]){
 const active=disclosureIndex(await protectedQuestions(client,scope.iss,scope.groups));
 return items.filter(item=>(item.referenceAnswer||item.explanation)&&
  active(scope.groups,item.sourceQuestion?.id,item)).map(item=>item.id);
}

export async function publishAnswers(client:PoolClient,scope:Scope,courseId:number,items:PaperItem[],grades:PaperGrades){
 const released=items.filter(q=>grades[q.id]?.releaseAnswer&&(q.referenceAnswer||q.explanation));
 if(!released.length)return;
 if((await blockedAnswers(client,scope,released)).length)fail(409,conflict+'请在交卷或截止后再发布成绩。');
 await client.query(`
  INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
  SELECT $1,$2,'feedback',item->>'id',coalesce((item->'sourceQuestion'->>'version')::int,0),
   item->'sourceQuestion'->>'id',teaching.question_face(item)
  FROM jsonb_array_elements($3::jsonb) item ON CONFLICT DO NOTHING`,[courseId,scope.groups,JSON.stringify(released)]);
}

export async function checkRetestDisclosure(client:PoolClient,courseId:number,
 q:Face&{id:string;version:number;definition?:Face|null}){
 const {rows:[course]}=await client.query<{iss:string;group_id:string}>(
  'SELECT iss,group_id FROM teaching.courses WHERE course_id=$1',[courseId]);
 const groups=[course.group_id],face=q.definition??q;
 const active=disclosureIndex(await protectedQuestions(client,course.iss,groups));
 if(active(groups,q.id,face))fail(409,conflict);
 await client.query(`
  INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
  VALUES ($1,$2,'retest',$3,$4,$3,teaching.question_face($5::jsonb)) ON CONFLICT DO NOTHING`,
  [courseId,groups,q.id,q.version,JSON.stringify(face)]);
}

type ProposedCourse={externalId:string;groupId:string;linked?:boolean;questions:ImportedQuestion[]};
type Roster=Pick<RosterSnapshot,'accounts'|'classes'|'courses'>;

// For preview a complete snapshot replaces membership and may reopen old
// assignments. Evaluate eligibility against that exact roster, not today's
// protected view. Partial bank inspections retain the installed membership.
async function projectedProtection(client:PoolClient,iss:string,roster?:Roster){
 if(!roster)return protectedQuestions(client,iss);
 const students=new Set(roster.accounts.filter(a=>a.enabled&&a.role==='学生端').map(a=>a.id));
 const classes=new Map(roster.classes.map(c=>[c.id,c.studentIds.filter(id=>students.has(id))]));
 const planned=roster.courses.filter(c=>c.linked&&c.phase!=='已结束').map(c=>({
  section:c.externalId,scope:c.groupId,students:classes.get(c.classId)??[]
 }));
 return (await client.query<Evidence>(`
  SELECT array_append(a.disclosure_groups,p.scope) AS groups,item->'sourceQuestion'->>'id' AS source_id,
   teaching.question_face(item) AS face,'feedback' AS reason
  FROM jsonb_to_recordset($2::jsonb) p(section text,scope text,students text[])
  JOIN teaching.courses c ON c.iss=$1 AND c.external_id=p.section
  JOIN teaching.assignments a USING(course_id)
  CROSS JOIN LATERAL jsonb_array_elements(a.items) item
  WHERE NOT a.allow_published AND EXISTS (
   SELECT 1 FROM teaching.works w WHERE w.assignment_id=a.id AND w.status='待提交'
    AND w.student_id=ANY(p.students) AND (w.due_at IS NULL OR w.due_at>=statement_timestamp())
  )`,[iss,JSON.stringify(planned)])).rows;
}

// Always check a whole proposed snapshot. Import holds the exclusive school
// lock. Preflight uses exactly this plan in a read-only repeatable snapshot.
export async function bankSeparationIssues(client:PoolClient,iss:string,courses:ProposedCourse[],
 prior:PriorDisclosure[],roster?:Roster){
 const issues:BankIssue[]=[];
 const groups=new Map(courses.map(c=>[c.externalId,c.groupId]));
 // Only historical imports can predate a move. Compare with both the
 // proposed scope and every recorded group, even after unlinking or an
 // intervening empty roster. The school lock serializes the write path.
 const previous=new Map<string,string[]>();
 if(prior.length){
  const {rows:[{tracked}]}=await client.query<{tracked:boolean}>(
   "SELECT to_regclass('teaching.prior_course_groups') IS NOT NULL AS tracked");
  if(!tracked)issues.push({course:'',id:'题库',level:'blocked',reason:'请先应用课程组历史迁移。'});
  else{
   const sections=await client.query<{external_id:string;groups:string[]}>(`
    SELECT c.external_id,array_prepend(c.group_id,ARRAY(
     SELECT h.group_id FROM teaching.prior_course_groups h WHERE h.course_id=c.course_id ORDER BY h.group_id
    )) AS groups FROM teaching.courses c WHERE c.iss=$1 AND c.external_id=ANY($2::text[])`,
    [iss,[...new Set(prior.map(p=>p.externalId))]]);
   for(const c of sections.rows)previous.set(c.external_id,c.groups);
  }
 }
 const projected=prior.map(p=>{
  const scopes=new Set(previous.get(p.externalId));
  scopes.add(groups.get(p.externalId)!);
  return {...p,groups:[...scopes]};
 });
 const {rows}=await client.query<{external_id:string;group_id:string;id:string;version:number}>(`
  SELECT c.external_id,c.group_id,q.id,q.version FROM teaching.courses c JOIN teaching.questions q USING(course_id)
  WHERE c.iss=$1 AND c.linked AND q.enabled`,[iss]);
 const original=new Set(rows.map(q=>JSON.stringify([q.external_id,q.group_id,q.id,q.version])));
 const active=courses.filter(c=>c.linked!==false).flatMap(c=>c.questions.filter(q=>q.enabled)
  .map(q=>({course:c.externalId,group:c.groupId,q})));
 const known=await client.query<Evidence&{external_id:string}>(`
  SELECT c.external_id,d.groups,d.source_id,d.face,d.reason FROM teaching.question_disclosures d
  JOIN teaching.courses c USING(course_id) WHERE c.iss=$1`,[iss]);
 for(const row of known.rows){
  const next=groups.get(row.external_id);
  if(next&&!row.groups.includes(next))row.groups.push(next);
 }
 const evidence:Evidence[]=[...known.rows,...projected.map(({externalId,sourceId,face,groups})=>({
  external_id:externalId,groups,source_id:sourceId,face,reason:'legacy' as const
 }))];
 for(const {course,group,q} of active)if(practiceUse(q))
  evidence.push({groups:[group],source_id:q.id,face:q,reason:'practice',external_id:course});
 const pending=disclosureIndex(await projectedProtection(client,iss,roster));
 for(const e of evidence)if(pending(e.groups,e.source_id,e.face)){
  issues.push({course:e.external_id??'',id:e.source_id??'历史试卷',level:'blocked',reason:'题目用途冲突。'+conflict});
 }
 if(!active.length)return {issues,projected};
 // Store all aliases. A later feedback row, same-ID exposure or unrelated
 // course must not hide an earlier practice disclosure with another ID.
 const aliases=new Map<string,Set<string|null>>();
 const faceKeys=(group:string,practice:boolean,face:Face)=>disclosureIdentities(face).map(id=>key(group,JSON.stringify([practice,id])));
 function remember(k:string,id:string|null){
  const seen=aliases.get(k)??new Set();
  seen.add(id);
  aliases.set(k,seen);
 }
 for(const e of evidence)if(e.reason!=='feedback')
  for(const group of e.groups)for(const k of faceKeys(group,true,e.face))remember(k,e.source_id);
 for(const {group,q} of active)if(assignmentUse(q)&&!practiceUse(q))for(const k of faceKeys(group,false,q))remember(k,q.id);
 for(const {course,group,q} of active){
  if(assignmentUse(q)===practiceUse(q)||original.has(JSON.stringify([course,group,q.id,q.version])))continue;
  const others=faceKeys(group,!practiceUse(q),q).map(k=>aliases.get(k));
  if(others.some(other=>other&&(other.size>1||!other.has(q.id))))
   issues.push({course,id:q.id,level:'blocked',reason:'题目用途冲突。请核对同组作业题与自测题的用途交叉和公开历史。'});
 }
 return {issues,projected};
}

export async function prepareBankSeparation(client:PoolClient,roster:RosterSnapshot,prior:PriorDisclosure[]){
 const {iss,courses}=roster;
 const {issues,projected}=await bankSeparationIssues(client,iss,courses,prior,roster);
 if(issues.length)fail(409,issues[0].reason);
 return async()=>{
  for(const [table,column] of [['assignments','disclosure_groups'],['question_disclosures','groups']]){
   await client.query(`UPDATE teaching.${table} a SET ${column}=array_append(a.${column},c.group_id)
    FROM teaching.courses c WHERE c.iss=$1 AND a.course_id=c.course_id AND NOT c.group_id=ANY(a.${column})`,[iss]);
  }
  if(prior.length)await client.query(`
   INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
   SELECT c.course_id,p.groups,'legacy',p.origin,p.version,p."sourceId",teaching.question_face(p.face)
   FROM jsonb_to_recordset($2::jsonb) p("externalId" text,origin text,version int,"sourceId" text,face jsonb,groups text[])
   JOIN teaching.courses c ON c.iss=$1 AND c.external_id=p."externalId" ON CONFLICT DO NOTHING`,[iss,JSON.stringify(projected)]);
  await client.query(`
   INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
   SELECT q.course_id,ARRAY[c.group_id],'practice',q.id,q.version,q.id,teaching.question_face(v.source)
   FROM teaching.courses c JOIN teaching.questions q USING(course_id)
   JOIN teaching.question_versions v USING(course_id,id,version)
   WHERE c.iss=$1 AND c.linked AND q.enabled AND q.practice ON CONFLICT DO NOTHING`,[iss]);

  // Final assertion against actual database projections after all writes.
  const pending=await protectedQuestions(client,iss);
  if(pending.length){
   const known=await disclosed(client,{iss,groups:[...new Set(pending.flatMap(p=>p.groups))]});
   if(pending.some(p=>known(p.groups,p.source_id,p.face)))fail(409,'题目用途冲突。'+conflict);
  }
 };
}
