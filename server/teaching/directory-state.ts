import type {PoolClient} from 'pg';
import {isDeepStrictEqual} from 'node:util';
import {auditSchoolBatch,type SchoolAuditEvent} from './school-controls.ts';
import {experimentAdmin} from './context.ts';
import type {SchoolDirectory} from './roster.ts';

type Account=SchoolDirectory['accounts'][number]&{bound:boolean};
type Group=SchoolDirectory['classes'][number];
type Section=SchoolDirectory['courses'][number];

// A school can withdraw a section today and its class tomorrow. Keep the
// historical keys for existing work, out of the next delta's input set.
export async function markCurrent(client:PoolClient,change:SchoolDirectory,removed?:{accounts:string[];classes:string[];courses:string[]}){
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

// Use the teaching relations as the delta base. Never cache a second copy
// of the school feed, raw OIDC subjects or course content in a sync table.
export async function readDirectory(client:PoolClient,iss:string,currentOnly=false,yearColumn=true){
 const {rows:accounts}=await client.query<Account>(`
  SELECT a.id,a.name,a.enabled,a.role,coalesce(i.active,false) AS bound,
   CASE WHEN i.active THEN i.permissions ELSE '{}' END AS "oidcPermissions"
  FROM teaching.accounts a LEFT JOIN teaching.school_identities i ON a.iss=i.iss AND a.id=i.account_id
  WHERE a.iss=$1 ${currentOnly?'AND a.directory_current':''} ORDER BY a.id`,[iss]);
 const {rows:classes}=await client.query<Group>(`
  SELECT c.id,c.name,
   coalesce(array_agg(a.id ORDER BY a.id) FILTER(WHERE a.role='教师端'),'{}') AS "teacherIds",
   coalesce(array_agg(a.id ORDER BY a.id) FILTER(WHERE a.role='学生端'),'{}') AS "studentIds"
  FROM teaching.classes c LEFT JOIN teaching.class_members m ON c.iss=m.iss AND c.id=m.class_id
   LEFT JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
  WHERE c.iss=$1 ${currentOnly?'AND c.directory_current':''} GROUP BY c.iss,c.id ORDER BY c.id`,[iss]);
 const {rows:courses}=await client.query<Section>(`
  SELECT c.external_id AS "externalId",c.class_id AS "classId",c.course_code AS "courseCode",c.term,
   c.group_id AS "groupId",${yearColumn?'c.academic_year AS "academicYear",':''}c.name,c.linked,c.phase,
   coalesce(array_agg(t.teacher_id ORDER BY t.teacher_id) FILTER(WHERE t.teacher_id IS NOT NULL),'{}') AS "teacherIds"
  FROM teaching.courses c LEFT JOIN teaching.course_teachers t ON t.iss=c.iss AND t.course_id=c.course_id
  WHERE c.iss=$1 ${currentOnly?'AND c.directory_current':''} GROUP BY c.course_id ORDER BY c.external_id`,[iss]);
 for(const c of courses)if(c.academicYear==null)delete c.academicYear;
 return {accounts,classes,courses};
}
export type DirectoryState=Awaited<ReturnType<typeof readDirectory>>;

function accountState(state:DirectoryState){
 const accounts=new Map(state.accounts.map(a=>[a.id,{...a,classes:[] as string[],teaching:[] as string[],courses:[] as string[]}]));
 const groups=new Map(state.classes.map(group=>[group.id,group]));
 for(const group of state.classes){
  for(const id of [...group.teacherIds,...group.studentIds])accounts.get(id)?.classes.push(group.id);
 }
 for(const course of state.courses){
  if(!course.linked)continue;
  const group=groups.get(course.classId);
  for(const id of group?.studentIds??[])accounts.get(id)?.courses.push(course.externalId);
  for(const id of course.teacherIds){
   accounts.get(id)?.teaching.push(course.externalId);
   if(group?.teacherIds.includes(id))accounts.get(id)?.courses.push(course.externalId);
  }
 }
 // An experiment reviewer observes every linked section, even without
 // class membership. Reuse the same permission decision as rosterCourseIds.
 const linked=state.courses.filter(course=>course.linked).map(course=>course.externalId);
 for(const a of accounts.values()){
  if(experimentAdmin({role:a.role,permissions:a.oidcPermissions}))a.courses=linked;
 }
 return accounts;
}

// Both manual imports and the scheduler write the same redacted, transactional
// history. Never store names, membership lists or identity-provider claims.
export async function directoryAudit(client:PoolClient,iss:string,revision:number,before:DirectoryState,action:string,yearColumn=true){
 const current=await readDirectory(client,iss,action==='roster.delta',yearColumn);
 const old=accountState(before),after=accountState(current);
 const ended=new Set(current.courses.filter(c=>c.phase==='已结束').map(c=>c.externalId));
 for(const c of before.courses)if(c.phase==='已结束')ended.delete(c.externalId);
 const withdrawn:{teacher:string;section:string}[]=[];
 const events:SchoolAuditEvent[]=[];
 let narrowed=false;
 for(const [accountId,previous] of old){
  const next=after.get(accountId);
  // Compare final grants under the school lock. A full import temporarily
  // removes every teacher, even on an unchanged roster.
  if(previous.enabled&&previous.role==='教师端'){
   const granted=new Set(next?.enabled&&next.role==='教师端'&&(!previous.bound||next.bound)?next.courses:[]);
   for(const section of previous.courses){
    if(!granted.has(section)||ended.has(section))withdrawn.push({teacher:accountId,section});
   }
  }
  if(previous.enabled&&previous.bound&&!narrowed){
   const current=new Set(next?.courses);
   narrowed=!next?.enabled||!next.bound||next.role!==previous.role||
    !!previous.oidcPermissions?.some(p=>!next.oidcPermissions?.includes(p))||
    previous.courses.some(id=>!current.has(id));
  }
  if(next)continue;
  const changes=['removed','disabled'];
  if(previous.bound)changes.push('unbound');
  for(const perm of previous.oidcPermissions??[])changes.push('revoke.'+perm);
  events.push({action:'identity.changed',revision,accountId,changes});
 }
 for(const [accountId,next] of after){
  const previous=old.get(accountId);
  const changes:string[]=[];
  if(!previous)changes.push('created');
  if(previous&&previous.name!==next.name)changes.push('renamed');
  if(previous?.enabled!==next.enabled)changes.push(next.enabled?'enabled':'disabled');
  if(previous?.role!==next.role)changes.push(next.role==='管理端'?'role.admin':next.role==='教师端'?'role.teacher':'role.student');
  if(!!previous?.bound!==next.bound)changes.push(next.bound?'bound':'unbound');
  for(const perm of previous?.oidcPermissions??[])if(!next.oidcPermissions?.includes(perm))changes.push('revoke.'+perm);
  for(const perm of next.oidcPermissions??[])if(!previous?.oidcPermissions?.includes(perm))changes.push('grant.'+perm);
  if(!isDeepStrictEqual(previous?.classes??[],next.classes))changes.push('classes');
  if(!isDeepStrictEqual(previous?.teaching??[],next.teaching))changes.push('teaching');
  if(!isDeepStrictEqual(previous?.courses??[],next.courses))changes.push('courses');
  if(changes.length)events.push({action:'identity.changed',revision,accountId,changes});
 }
 events.push({action,revision,count:events.length});
 if(withdrawn.length&&(await client.query('SELECT 1 FROM teaching.migrations WHERE version=32')).rowCount){
  await client.query(`INSERT INTO teaching.graph_revocations(course_id,subject,revision)
   SELECT c.course_id,r.teacher,$2 FROM jsonb_to_recordset($3::jsonb) AS r(teacher text,section text)
   JOIN teaching.courses c ON c.iss=$1 AND c.external_id=r.section`,[iss,revision,JSON.stringify(withdrawn)]);
 }
 await auditSchoolBatch(client,iss,events);
 return narrowed;
}
