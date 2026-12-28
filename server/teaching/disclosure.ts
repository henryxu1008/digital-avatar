import type {PoolClient} from 'pg';
import {questionIdentity} from '../../shared/question-identity.ts';
import type {PaperItem,PaperGrades} from '../../shared/assignment-rules.ts';
import type {RosterSnapshot} from './roster.ts';
import {assignmentUse,practiceUse} from './question-bank.ts';
import {fail} from './context.ts';

export type Face=Parameters<typeof questionIdentity>[0];
type Reason='practice'|'retest'|'feedback'|'legacy';
type Evidence={groups:string[];source_id:string|null;face:Face;reason:Reason};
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

export function disclosureIndex(rows:Evidence[]){
 const sources=new Map<string,Evidence>(),faces=new Map<string,Evidence>();
 for(const row of rows){
  const identity=questionIdentity(row.face);
  for(const group of row.groups){
   if(row.source_id)sources.set(key(group,row.source_id),row);
   faces.set(key(group,identity),row);
  }
 }
 return (groups:string[],id:string|null|undefined,face:Face)=>{
  const identity=questionIdentity(face);
  for(const group of groups){
   const found=(id?sources.get(key(group,id)):undefined)??faces.get(key(group,identity));
   if(found)return found;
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

// Before changing section membership, remember which single-use definitions
// are being added. Legacy aliases must not silently convert a private bank
// into practice. Explicit dual-use and revised sources follow the checks below.
export async function prepareBankSeparation(client:PoolClient,{iss,courses}:RosterSnapshot,upgraded:boolean){
 if(!upgraded){
  if(courses.some(c=>c.questions.some(q=>'type' in q&&q.enabled&&q.selfTestEnabled&&
   (q.assignmentEnabled||q.type!=='单选题'||q.materialText))))fail(409,'请先应用新版自测迁移。');
  return;
 }
 const {rows}=await client.query<{external_id:string;group_id:string;id:string;version:number}>(`
  SELECT c.external_id,c.group_id,q.id,q.version FROM teaching.courses c JOIN teaching.questions q USING(course_id)
  WHERE c.iss=$1 AND c.linked AND q.enabled`,[iss]);
 const original=new Set(rows.map(q=>JSON.stringify([q.external_id,q.group_id,q.id,q.version])));
 const changed=courses.filter(c=>c.linked).flatMap(c=>c.questions.filter(q=>q.enabled&&assignmentUse(q)!==practiceUse(q)&&
  !original.has(JSON.stringify([c.externalId,c.groupId,q.id,q.version]))).map(q=>({group:c.groupId,q})));
 return async()=>{
  // Add each new group once. Only earlier evidence follows a section, never
  // an exposure created after the move back into the previous group.
  for(const [table,column] of [['assignments','disclosure_groups'],['question_disclosures','groups']]){
   await client.query(`UPDATE teaching.${table} a SET ${column}=array_append(a.${column},c.group_id)
    FROM teaching.courses c WHERE c.iss=$1 AND a.course_id=c.course_id AND NOT c.group_id=ANY(a.${column})`,[iss]);
  }
  await client.query(`
   INSERT INTO teaching.question_disclosures(course_id,groups,reason,origin,version,source_id,face)
   SELECT q.course_id,ARRAY[c.group_id],'practice',q.id,q.version,q.id,teaching.question_face(v.source)
   FROM teaching.courses c JOIN teaching.questions q USING(course_id)
   JOIN teaching.question_versions v USING(course_id,id,version)
   WHERE c.iss=$1 AND c.linked AND q.enabled AND q.practice ON CONFLICT DO NOTHING`,[iss]);

  // Also covers relinking, reopening courses and reinstating students who
  // could not submit when the answer was released.
  const pending=await protectedQuestions(client,iss);
  if(pending.length){
   const known=await disclosed(client,{iss,groups:[...new Set(pending.flatMap(p=>p.groups))]});
   if(pending.some(p=>known(p.groups,p.source_id,p.face)))fail(409,'题目用途冲突。'+conflict);
  }
  if(!changed.length)return;
  const aliases=await client.query<{group_id:string;id:string;practice:boolean;face:Face}>(`
   SELECT c.group_id,q.id,q.practice,v.source AS face
   FROM teaching.questions q JOIN teaching.courses c USING(course_id)
   JOIN teaching.question_versions v USING(course_id,id,version)
   WHERE c.iss=$1 AND c.linked AND q.enabled AND q.practice<>q.assignment_enabled`,[iss]);
  const known=new Map<string,string>();
  for(const row of aliases.rows)known.set(key(row.group_id,JSON.stringify([row.practice,questionIdentity(row.face)])),row.id);
  const history=await disclosed(client,{iss,groups:[...new Set(changed.map(c=>c.group))]});
  for(const {q,group} of changed){
   const other=known.get(key(group,JSON.stringify([!practiceUse(q),questionIdentity(q)])));
   const exposure=assignmentUse(q)&&history([group],q.id,q);
   if(other&&other!==q.id||exposure&&exposure.reason!=='feedback'&&
     exposure.source_id!==q.id)
    fail(409,'同一课程组的作业题与自测题发生用途冲突，请核对来源和公开历史。');
  }
 };
}
