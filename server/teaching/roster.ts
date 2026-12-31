import {createHash} from 'node:crypto';
import {observeRoster} from './roster-observation.ts';
import {preserveEditions} from './teaching-editions.ts';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {schoolPermissionSchema} from '../../shared/teaching-api.ts';
import {bankQuestionSchema} from '../../shared/question-types.ts';
import {assignmentUse,bankUpgradeIssue,practiceUse,syncQuestions} from './question-bank.ts';
import {prepareBankSeparation} from './disclosure.ts';
import {convertUpstream} from './upstream-bank.ts';
import {fail} from './context.ts';
import {inTransaction,normalizeCourseQAQuestion} from './db.ts';
import {directoryAudit,markCurrent,readDirectory} from './directory-state.ts';
import {oidcSubject,syncSchoolIdentities} from './school-sessions.ts';

const label=z.string().refine(s=>!/[\u0000\ud800-\udfff]/u.test(s));
const text=(max:number)=>label.trim().min(1).max(max);
const key=text(128);
const revision=z.int().positive().max(2147483647);
const unique=(values:string[])=>new Set(values).size===values.length;
const ids=z.array(key).refine(unique);
const question=z.strictObject({
 id:key,version:revision,enabled:z.boolean(),question:text(6000),
 options:z.array(text(200)).min(2).max(20).refine(unique),correct:z.int().nonnegative(),
 explanation:label.max(2000),point:label.max(512),material:text(512).optional(),practice:z.boolean().optional()
}).refine(q=>q.correct<q.options.length);
export const importedQuestionSchema=z.union([question,bankQuestionSchema]);
export type ImportedQuestion=z.infer<typeof importedQuestionSchema>;
const permissions=z.array(schoolPermissionSchema)
 .max(schoolPermissionSchema.options.length).refine(unique).refine(values=>values.includes('experiments:manage')===values.includes('experiments:finalize'))
 .transform(values=>values.sort());
export const directorySchema=z.strictObject({
 iss:text(512),revision,
 accounts:z.array(z.strictObject({
  id:key.regex(/^[-\w.:]+$/),name:text(256),role:z.enum(['教师端','学生端','管理端']),enabled:z.boolean(),
  oidcSubject:oidcSubject.optional(),oidcPermissions:permissions.optional()
 }).refine(a=>a.oidcPermissions===undefined||!!a.oidcSubject&&(a.role==='管理端'?
   !a.oidcPermissions.includes('memory:use'):a.oidcPermissions.length===1&&a.oidcPermissions[0]==='memory:use'))),
 classes:z.array(z.strictObject({id:key,name:text(256),teacherIds:ids,studentIds:ids,rosterCandidateIds:ids.optional()})),
 courses:z.array(z.strictObject({
  externalId:key,classId:key,courseCode:key,term:key,groupId:key,name:text(256),linked:z.boolean(),
  academicYear:text(9).transform(s=>s.replace(/[-—]/g,'–')).refine(s=>/^[0-9]{4}–[0-9]{4}$/.test(s)&&Number(s.slice(5))===Number(s.slice(0,4))+1).optional(),
  phase:z.enum(['未开始','进行中','已结束']),teacherIds:ids
 }))
});
export type SchoolDirectory=z.infer<typeof directorySchema>;
export const rosterSchema=z.strictObject({
 iss:directorySchema.shape.iss,timeZone:text(128),revision,
 accounts:directorySchema.shape.accounts,classes:directorySchema.shape.classes,
 courses:z.array(directorySchema.shape.courses.element.extend({
  materials:z.array(text(512)).refine(unique),
  questions:z.array(importedQuestionSchema),
  resources:z.array(z.strictObject({
   id:key,version:revision,title:text(512),content:text(100000),enabled:z.boolean().optional()
  })).optional(),
  faqs:z.array(z.strictObject({
   id:key,version:revision,question:text(300),answer:text(2000),enabled:z.boolean().optional()
  })).optional()
 }))
});
export type RosterSnapshot=z.infer<typeof rosterSchema>;
type Course=RosterSnapshot['courses'][number];
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function directoryRelations(data:SchoolDirectory){
 const users=new Map(data.accounts.map(a=>[a.id,a]));
 const classes=new Map(data.classes.map(c=>[c.id,c]));
 if(users.size!==data.accounts.length||classes.size!==data.classes.length||!unique(data.courses.map(c=>c.externalId)))
  fail(400,'校方账号、班级或教学班编号重复。');
 if(!unique(data.accounts.flatMap(a=>a.oidcSubject?[a.oidcSubject]:[])))
  fail(400,'校方登录身份重复。');
 for(const c of data.classes){
  if(c.teacherIds.some(id=>users.get(id)?.role!=='教师端')||c.studentIds.some(id=>users.get(id)?.role!=='学生端')||
    c.rosterCandidateIds?.some(id=>users.get(id)?.role!=='学生端'||!users.get(id)?.enabled))
   fail(400,'班级成员与校方账号不匹配。');
 }
 for(const c of data.courses){
  if(!classes.has(c.classId)||c.teacherIds.some(id=>users.get(id)?.role!=='教师端'))
   fail(400,'教学班与校方账号或班级不匹配。');
 }
 return {users,classes};
}

function validate(input:unknown){
 const parsed=rosterSchema.safeParse(input);
 if(!parsed.success)fail(400,'校方教学数据格式无效。');
 const data=parsed.data;
 const {users,classes}=directoryRelations(data);
 for(const c of data.courses){
  if(!unique(c.questions.map(q=>q.id))||c.questions.some(q=>q.enabled&&q.material&&!c.materials.includes(q.material)))
   fail(400,'教学班题库编号重复或资料不可用。');
  const resources=c.resources??[],faqs=c.faqs??[];
  if(!unique(resources.map(r=>r.id))||!unique(resources.filter(r=>r.enabled!==false).map(r=>r.title)))
   fail(400,'学习资料编号或已启用的资料名称重复。');
  const prompts=faqs.filter(f=>f.enabled!==false).map(f=>normalizeCourseQAQuestion(f.question));
  if(!unique(faqs.map(f=>f.id))||prompts.some(q=>!q)||!unique(prompts))
   fail(400,'标准问答编号重复或已启用的问题为空或重复。');
 }
 return {data,users,classes};
}

// Compare old and final identities before syncLearning temporarily disables
// every resource. Title-only materials also have an authorization lifetime.
async function withdrawMaterials(client:PoolClient,data:RosterSnapshot){
 if(!(await client.query('SELECT 1 FROM teaching.migrations WHERE version=32')).rowCount)return;
 const sections=data.courses.map(({externalId,materials,resources})=>({
  section:externalId,materials,copies:resources?.filter(r=>r.enabled!==false).map(({id,title,version})=>({id,title,version}))??[]
 }));
 await client.query(`INSERT INTO teaching.graph_revocations(course_id,kind,subject,revision)
  SELECT c.course_id,'material',book.title,$2
  FROM jsonb_to_recordset($3::jsonb) AS s(section text,materials text[],copies jsonb)
  JOIN teaching.courses c ON c.iss=$1 AND c.external_id=s.section
  CROSS JOIN unnest(c.materials) AS book(title)
  LEFT JOIN teaching.resources old ON old.course_id=c.course_id AND old.enabled AND old.title=book.title
  LEFT JOIN LATERAL jsonb_to_recordset(s.copies) AS fresh(id text,title text,version integer) ON fresh.title=book.title
  WHERE NOT book.title=ANY(s.materials) OR (old.id,old.version) IS DISTINCT FROM (fresh.id,fresh.version)`,
 [data.iss,data.revision,JSON.stringify(sections)]);
}

// Version rows are append-only except for their availability flag. The
// school lock is already exclusive, so an older version cannot replace a
// newer one, even after an intervening import omitted the resource.
async function syncLearning(client:PoolClient,courseId:number,resources:Course['resources']=[],faqs:Course['faqs']=[]){
 await client.query('UPDATE teaching.resources SET enabled=false WHERE course_id=$1 AND enabled',[courseId]);
 if(resources.length){
  const updated=await client.query(`
   INSERT INTO teaching.resources AS old (course_id,id,version,title,content,enabled)
   SELECT $1,r.id,r.version,r.title,r.content,coalesce(r.enabled,true)
   FROM jsonb_to_recordset($2::jsonb) AS r(id text,version integer,title text,content text,enabled boolean)
   WHERE NOT EXISTS (SELECT 1 FROM teaching.resources newer
    WHERE newer.course_id=$1 AND newer.id=r.id AND newer.version>r.version)
   ON CONFLICT (course_id,id,version) DO UPDATE SET enabled=excluded.enabled
   WHERE old.title=excluded.title AND old.content=excluded.content`,[courseId,JSON.stringify(resources)]);
  if(updated.rowCount!==resources.length)fail(409,'学习资料版本已过期或同一版本内容不一致。');
 }
 await client.query('UPDATE teaching.faqs SET enabled=false WHERE course_id=$1 AND enabled',[courseId]);
 if(faqs.length){
  const inputs=faqs.map(f=>({...f,normalized:normalizeCourseQAQuestion(f.question)}));
  const updated=await client.query(`
   INSERT INTO teaching.faqs AS old (course_id,id,version,question,normalized,answer,enabled)
   SELECT $1,f.id,f.version,f.question,f.normalized,f.answer,coalesce(f.enabled,true)
   FROM jsonb_to_recordset($2::jsonb) AS f(id text,version integer,question text,normalized text,answer text,enabled boolean)
   WHERE NOT EXISTS (SELECT 1 FROM teaching.faqs newer
    WHERE newer.course_id=$1 AND newer.id=f.id AND newer.version>f.version)
   ON CONFLICT (course_id,id,version) DO UPDATE SET enabled=excluded.enabled
   WHERE old.question=excluded.question AND old.answer=excluded.answer`,[courseId,JSON.stringify(inputs)]);
  if(updated.rowCount!==faqs.length)fail(409,'标准问答版本已过期或同一版本内容不一致。');
 }
}

// The upgrade path can seed original snapshots before applying 015.
async function syncLegacyQuestions(client:PoolClient,courseId:number,questions:Course['questions']){
 // Retain disabled rows so a removed question cannot come back with the same
 // version but different content. Published papers retain their own copies.
 await client.query('UPDATE teaching.questions SET enabled=false WHERE course_id=$1 AND enabled AND NOT(id=ANY($2::text[]))',
  [courseId,questions.map(q=>q.id)]);
 if(!questions.length)return;
 const result=await client.query(`
  INSERT INTO teaching.questions AS old (course_id,id,version,enabled,question,options,correct,explanation,point,material,practice)
  SELECT $1,q.* FROM jsonb_to_recordset($2::jsonb) AS q(
   id text,version integer,enabled boolean,question text,options jsonb,correct integer,explanation text,point text,material text,practice boolean)
  ON CONFLICT (course_id,id) DO UPDATE SET
   version=excluded.version,enabled=excluded.enabled,question=excluded.question,options=excluded.options,
   correct=excluded.correct,explanation=excluded.explanation,point=excluded.point,material=excluded.material
  WHERE old.practice=excluded.practice AND (old.version<excluded.version OR (old.version=excluded.version AND
   (old.question,old.options,old.correct,old.explanation,old.point,old.material) IS NOT DISTINCT FROM
   (excluded.question,excluded.options,excluded.correct,excluded.explanation,excluded.point,excluded.material)))`,
  [courseId,JSON.stringify(questions.map(q=>({...q,practice:practiceUse(q)})))]);
 if(result.rowCount!==questions.length)fail(409,'题库版本过期、同版本内容不一致或题目用途变更。');
}

export async function writeDirectoryPeople(client:PoolClient,data:SchoolDirectory,installed:boolean,
 removed?:{accounts:string[];classes:string[];courses:string[]}){
 const {iss,revision}=data;
 const externalIds=data.courses.map(c=>c.externalId);
 const changes=removed?[...removed.accounts,...data.accounts.map(a=>a.id)]:undefined;
 if(removed){
  await client.query(`DELETE FROM teaching.course_teachers t USING teaching.courses c
   WHERE t.iss=$1 AND t.course_id=c.course_id AND (c.external_id=ANY($2::text[]) OR t.teacher_id=ANY($3::text[]))`,
    [iss,[...externalIds,...removed.courses],removed.accounts]);
  await client.query(`DELETE FROM teaching.class_members WHERE iss=$1
   AND (class_id=ANY($2::text[]) OR account_id=ANY($3::text[]))`,
    [iss,[...removed.classes,...data.classes.map(c=>c.id)],removed.accounts]);
  await client.query('UPDATE teaching.accounts SET enabled=false WHERE iss=$1 AND enabled AND id=ANY($2::text[])',[iss,removed.accounts]);
 }else{
  await client.query('DELETE FROM teaching.course_teachers WHERE iss=$1',[iss]);
  await client.query('DELETE FROM teaching.class_members WHERE iss=$1',[iss]);
  await client.query('UPDATE teaching.accounts SET enabled=false WHERE iss=$1 AND enabled',[iss]);
 }
 await client.query(`
  INSERT INTO teaching.accounts (iss,id,name,role,enabled)
  SELECT $1,a.* FROM jsonb_to_recordset($2::jsonb) AS a(id text,name text,role text,enabled boolean)
  ON CONFLICT (iss,id) DO UPDATE SET name=excluded.name,role=excluded.role,enabled=excluded.enabled`,
  [iss,JSON.stringify(data.accounts.map(({id,name,role,enabled})=>({id,name,role,enabled})))]);
 const revoked=installed?await syncSchoolIdentities(client,iss,data.accounts,changes):0;
 await client.query(`
  INSERT INTO teaching.classes (iss,id,name)
  SELECT $1,c.* FROM jsonb_to_recordset($2::jsonb) AS c(id text,name text)
  ON CONFLICT (iss,id) DO UPDATE SET name=excluded.name`,[iss,JSON.stringify(data.classes)]);
 const members=data.classes.flatMap(c=>[...c.teacherIds,...c.studentIds].map(id=>({class_id:c.id,account_id:id})));
 await client.query(`
  INSERT INTO teaching.class_members (iss,class_id,account_id)
  SELECT $1,m.* FROM jsonb_to_recordset($2::jsonb) AS m(class_id text,account_id text)`,[iss,JSON.stringify(members)]);
 await client.query(`UPDATE teaching.courses SET linked=false,roster_digest='',roster_version=$3
  WHERE iss=$1 AND linked AND (external_id=ANY($2::text[]))=$4`,[iss,removed?.courses??externalIds,revision,!!removed]);
 return revoked;
}

type Section=SchoolDirectory['courses'][number];
export async function writeSection(client:PoolClient,iss:string,revision:number,section:Section,
 {users,classes}:ReturnType<typeof directoryRelations>,bankData?:Course,yearColumn=true){
 const {questions,materials}=bankData??{questions:[],materials:[]};
 const cls=classes.get(section.classId)!;
 // PostgreSQL returns member sets in ID order. Ignore directory ordering
 // when deciding whether an in-progress teacher publication is still valid.
 const teacherIds=[...cls.teacherIds].sort(),studentIds=[...cls.studentIds].sort();
 const scope=digest([{...section,teacherIds:[...section.teacherIds].sort()},{...cls,teacherIds,studentIds},
  [...teacherIds,...studentIds].map(id=>users.get(id)?.enabled)]);
 // Practice has separate versioned attempts. Only assignment-bank changes
 // should invalidate a teacher's in-progress batch publication.
 const bank=digest([materials,questions.filter(assignmentUse)]);
 // A section identifier cannot be moved to another class, course or term.
 const changed=await client.query<{course_id:number}>(`
  INSERT INTO teaching.courses AS old
   (iss,external_id,class_id,course_code,term,group_id,name,linked,phase,materials,roster_version,bank_version,roster_digest,bank_digest${yearColumn?',academic_year':''})
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12,$13${yearColumn?',$15':''})
  ON CONFLICT (iss,external_id) DO UPDATE SET
   ${yearColumn?'academic_year=excluded.academic_year,':''}group_id=excluded.group_id,name=excluded.name,linked=excluded.linked,phase=excluded.phase,materials=CASE WHEN $14 THEN excluded.materials ELSE old.materials END,
   roster_version=CASE WHEN old.roster_digest=excluded.roster_digest THEN old.roster_version ELSE excluded.roster_version END,
   bank_version=CASE WHEN NOT $14 OR old.bank_digest=excluded.bank_digest THEN old.bank_version ELSE greatest(old.bank_version+1,excluded.bank_version) END,
   roster_digest=excluded.roster_digest,bank_digest=CASE WHEN $14 THEN excluded.bank_digest ELSE old.bank_digest END
  WHERE old.class_id=excluded.class_id AND old.course_code=excluded.course_code AND old.term=excluded.term
  RETURNING course_id`,[iss,section.externalId,section.classId,section.courseCode,section.term,section.groupId,
   section.name,section.linked,section.phase,materials,revision,scope,bank,!!bankData,...(yearColumn?[section.academicYear]:[])]);
 if(!changed.rows.length)fail(409,'教学班编号不能跨班级、课程或学期复用。');
 const courseId=changed.rows[0].course_id;
 await client.query(`INSERT INTO teaching.course_teachers (iss,course_id,teacher_id)
  SELECT $1,$2,unnest($3::text[])`,[iss,courseId,section.teacherIds]);
 return courseId;
}

// Trusted server-side import only. A snapshot is COMPLETE for its issuer:
// absence revokes access. Never call this with a browser-supplied partial roster.
export async function replaceRoster(pool:Pool,input:unknown):Promise<Map<string,number>>{
 const converted=convertUpstream(input);
 const invalid=converted.issues.find(i=>i.level==='blocked');
 if(invalid)fail(400,invalid.reason);
 const {data,users,classes}=validate(converted.data);
 const {prior}=converted;
 const {iss,revision,timeZone}=data,checksum=digest(prior.length?{data,prior}:data);
 return inTransaction(pool,async client=>{
  const zone=await client.query<{versioned:boolean;upgraded:boolean;identities:boolean;sessions:boolean;installed:boolean;audited:boolean;policy:boolean;directory:boolean;year_column:boolean}>(`
   SELECT to_regclass('teaching.question_versions') IS NOT NULL AS versioned,
   to_regclass('teaching.question_disclosures') IS NOT NULL AS upgraded,
   to_regclass('teaching.school_identities') IS NOT NULL AS identities,
   to_regclass('teaching.school_sessions') IS NOT NULL AS sessions,
   EXISTS (SELECT 1 FROM teaching.migrations WHERE version=23) AS installed,
   EXISTS (SELECT 1 FROM teaching.migrations WHERE version=24) AS audited,
   EXISTS (SELECT 1 FROM teaching.migrations WHERE version=25) AS policy,
   EXISTS (SELECT 1 FROM teaching.migrations WHERE version=28) AS directory,
   EXISTS (SELECT 1 FROM teaching.migrations WHERE version=69) AS year_column
   FROM pg_timezone_names WHERE name=$1`,[timeZone]);
  if(!zone.rows.length)fail(400,'学校时区无效。');
  const {versioned,identities,sessions,installed}=zone.rows[0];
  // Keep historical imports reproducible, but never ignore a binding or
  // treat a damaged 023 release as a pre-login database, even on replay.
  if(installed!==identities||installed!==sessions||!installed&&data.accounts.some(a=>a.oidcSubject))
   fail(409,'校方登录身份需要完整的数据库迁移 023。');
  const yearColumn=zone.rows[0].year_column;
  if(!yearColumn&&data.courses.some(c=>c.academicYear))fail(409,'导入学年需要数据库迁移 069。');
  const writeQuestions=versioned?syncQuestions:syncLegacyQuestions;
  const inserted=await client.query(`
   INSERT INTO teaching.schools (iss,timezone,revision,source_digest) VALUES ($1,$2,$3,$4)
   ON CONFLICT (iss) DO NOTHING`,[iss,timeZone,revision,checksum]);
  const current=await client.query<{revision:number;source_digest:string}>(
   'SELECT revision,source_digest FROM teaching.schools WHERE iss=$1 FOR UPDATE',[iss]);
  const old=current.rows[0];
  const externalIds=data.courses.map(c=>c.externalId);
  if(!inserted.rowCount&&revision<=old.revision){
   if(revision!==old.revision||checksum!==old.source_digest)fail(409,'校方快照版本已过期或内容不一致。');
   const existing=await client.query<{external_id:string;course_id:number}>(
    'SELECT external_id,course_id FROM teaching.courses WHERE iss=$1 AND external_id=ANY($2::text[])',[iss,externalIds]);
   return new Map(existing.rows.map(c=>[c.external_id,c.course_id]));
  }
  const previous=zone.rows[0].audited?await readDirectory(client,iss,false,yearColumn):undefined;
  const upgrade=bankUpgradeIssue(data.courses,prior.length>0,zone.rows[0]);
  if(upgrade)fail(409,upgrade);
  await preserveEditions(client,data);
  validate(data);
  const checkSeparation=zone.rows[0].upgraded?await prepareBankSeparation(client,data,prior):undefined;
  await client.query('UPDATE teaching.schools SET timezone=$2,revision=$3,source_digest=$4 WHERE iss=$1',[iss,timeZone,revision,checksum]);
  await writeDirectoryPeople(client,data,installed);
  await withdrawMaterials(client,data);
  const result=new Map<string,number>();
  for(const course of data.courses){
   const {questions,materials,resources,faqs,...section}=course;
   const courseId=await writeSection(client,iss,revision,section,{users,classes},course,yearColumn);
   result.set(course.externalId,courseId);
   await writeQuestions(client,courseId,questions);
   await syncLearning(client,courseId,resources,faqs);
  }
  if(zone.rows[0].directory)await markCurrent(client,data);
  await observeRoster(client,data);
  await checkSeparation?.();
  if(previous)await directoryAudit(client,iss,revision,previous,'roster.manual',yearColumn);
  // A manual revision is not proof of an up-to-date automated feed.
  if(zone.rows[0].policy){
   const reset=await client.query('UPDATE teaching.school_sync_policy SET verified_at=NULL,last_digest=NULL WHERE iss=$1',[iss]);
   if(reset.rowCount)await client.query('DELETE FROM teaching.school_sessions WHERE iss=$1',[iss]);
  }
  return result;
 });
}
