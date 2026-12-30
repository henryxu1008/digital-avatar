import type {Pool,PoolClient} from 'pg';
import type {Me,TeachingCourse,WorkDetail,WorksPage,WorkSummary} from '../../shared/teaching-api.ts';
import {projectAssignmentItems,type PaperGrades,type PaperItem} from '../../shared/assignment-rules.ts';
import {blockedAnswers,disclosed,type Face} from './disclosure.ts';
import {account,accountName,authorizeCourse,identityCourses,authorizeWork,snapshot,studentProfile,type ProfileCourse} from './db.ts';
import {experimentAdmin,knowledgeAdmin,creditAdmin,workspaceAdmin,fail,type Actor} from './context.ts';
export {study} from './study.ts';

function profileCourse(c:ProfileCourse,pendingInterventions:number,questions:TeachingCourse['questions']):TeachingCourse{
 return {id:c.course_id,name:c.name,className:c.class_name,term:c.term,groupId:c.group_id,phase:c.phase,
  ...(c.academic_year?{academicYear:c.academic_year}:{}),
  rosterVersion:c.roster_version,bankVersion:c.bank_version,pendingInterventions,questions};
}

export async function me(pool:Pool,actor:Actor,structured=true,workspace=false):Promise<Me>{
 if(actor.role==='学生端'){
  const rows=await studentProfile(pool,actor,workspace);
  return {school:actor.iss,userId:actor.sub,name:rows[0].student_name,role:actor.role,
   courses:rows.flatMap(c=>c.course_id===null?[]:[profileCourse(c,c.pending,[])])};
 }
 return snapshot(pool,async client=>{
  const user=workspace&&workspaceAdmin(actor)?await accountName(client,actor):await account(client,actor);
  const courses=actor.role==='管理端'&&!experimentAdmin(actor)?[]:await identityCourses(client,actor,undefined,workspace);
  const plans=new Map<number,TeachingCourse['plan']>();
  const members=new Map<number,{id:string;name:string}[]>();
  // Only the original teacher's class picker needs this projection. Use
  // one read in the same authorized snapshot as the course revisions.
  if(workspace&&actor.role==='教师端'&&courses.length){
   const schedules=await client.query<{course_id:number,plan:TeachingCourse['plan']}>(`
    WITH latest AS (
     SELECT DISTINCT ON(course_id) course_id,revision,content FROM teaching.course_plans
      WHERE course_id=ANY($1::int[]) ORDER BY course_id,revision DESC
    )
    SELECT course_id,jsonb_strip_nulls(jsonb_build_object(
     'revision',revision,'start',l.content->'start','end',l.content->'end',
     'muted',COALESCE(mine.content->'muted','[]'::jsonb),'snoozed',mine.content->'snoozed')) AS plan
     FROM latest l LEFT JOIN LATERAL (
       SELECT p.content FROM teaching.course_plans p WHERE p.course_id=l.course_id AND p.actor=$2
       ORDER BY p.revision DESC LIMIT 1
     ) mine ON true`,[courses.map(c=>c.course_id),actor.sub]);
   for(const {course_id,plan} of schedules.rows)plans.set(course_id,plan);
   const roster=await client.query<{course_id:number;id:string;name:string}>(`
    SELECT c.course_id,a.id,a.name FROM teaching.courses c
    JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id
    JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id
    WHERE c.iss=$1 AND c.course_id=ANY($2::int[]) AND c.linked AND a.enabled AND a.role='学生端'
    ORDER BY c.course_id,a.id`,[actor.iss,courses.map(c=>c.course_id)]);
   for(const {course_id,id,name} of roster.rows){
    const list=members.get(course_id)??[];
    list.push({id,name});members.set(course_id,list);
   }
  }
  const labels=new Map<number,TeachingCourse['questions']>();
  if(actor.role==='教师端'&&courses.length){
   const result=await client.query<{course_id:number;id:string;version:number;question:string;
    group_id:string;face:Face;type:NonNullable<TeachingCourse['questions'][number]['type']>|null}>(`
    SELECT q.course_id,q.id,q.version,q.question,q.definition->>'type' AS type,c.group_id,
     teaching.question_face(v.source) AS face FROM teaching.questions q JOIN teaching.courses c USING(course_id)
     JOIN teaching.question_versions v USING(course_id,id,version)
    WHERE q.course_id=ANY($1::int[]) AND q.enabled AND q.assignment_enabled
     AND ($2 OR q.definition IS NULL) ORDER BY q.course_id,q.id`,[courses.map(c=>c.course_id),structured]);
   const history=await disclosed(client,{iss:actor.iss,groups:[...new Set(courses.map(c=>c.group_id))]});
   for(const {course_id,type,group_id,face,...question} of result.rows){
    const disclosure=history([group_id],question.id,face)?.reason;
    if(disclosure&&!structured)continue;
    const list=labels.get(course_id)??[];
    list.push({...question,...(type?{type}:{}),...(disclosure?{disclosure}:{})});
    labels.set(course_id,list);
   }
  }
  let routingTargets:Me['routingTargets'];
  if(workspace&&actor.role==='管理端'&&actor.permissions?.includes('models:manage')){
   // Routing selectors require identifiers and labels only, never the class roster or grades.
   const people=await client.query<{id:string;name:string;role:'学生端'|'教师端'}>(
    "SELECT id,name,role FROM teaching.accounts WHERE iss=$1 AND enabled AND role IN ('学生端','教师端') ORDER BY id",[actor.iss]);
   const targets=await client.query<{id:number;name:string;className:string;groupId:string}>(
    'SELECT c.course_id AS id,c.name,k.name AS "className",c.group_id AS "groupId" FROM teaching.courses c JOIN teaching.classes k ON k.iss=c.iss AND k.id=c.class_id WHERE c.iss=$1 AND c.linked ORDER BY c.course_id',[actor.iss]);
   routingTargets={people:people.rows,courses:targets.rows};
  }
  return {school:actor.iss,userId:actor.sub,name:user.name,role:actor.role,
   ...(routingTargets?{routingTargets}:{}),
   ...(creditAdmin(actor)?{creditManager:true as const}:{}),
   ...(knowledgeAdmin(actor)?{knowledgeManager:true as const}:{}),
   ...(workspace&&actor.role==='管理端'?{permissions:actor.permissions??[]}:{}),
   courses:courses.map(c=>({...profileCourse(c,0,labels.get(c.course_id)??[]),
    ...(workspace&&actor.role==='教师端'?{students:members.get(c.course_id)??[],materials:c.materials,plan:plans.get(c.course_id)}:{})}))};
 });
}

type WorkRow={
 id:number;assignment_id:string;assignment_revision:number;course_id:number;student_id:string;
 student_name:string;title:string;kind:'作业'|'测验';paper_version:number;revision:number;status:WorkSummary['status'];
 due_at:Date|null;submitted_at:Date|null;score_units:number|null;
};
type DetailRow=WorkRow&{
 allow_published:boolean|null;disclosure_groups:string[];
 items:PaperItem[];answers:Record<string,string>|null;grades:PaperGrades|null;
 comment:string|null;graded_at:Date|null;result_published_at:Date|null;
};

const summaryFields=`
 w.id,w.assignment_id,a.revision AS assignment_revision,w.course_id,w.student_id,
 u.name AS student_name,a.title,a.kind,a.paper_version,w.revision,w.status,w.due_at,w.submitted_at,w.score_units`;
const visibleWorks=`
 FROM teaching.works w
 JOIN teaching.assignments a ON a.id=w.assignment_id
 JOIN teaching.courses c ON c.course_id=w.course_id
 JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=w.student_id
 JOIN teaching.accounts u ON u.iss=m.iss AND u.id=m.account_id
 WHERE w.course_id=$1 AND ($2::text IS NULL OR w.student_id=$2)
   AND u.role='学生端' AND u.enabled`;

function summary(row:WorkRow,actor:Actor):WorkSummary{
 return {
  id:row.id,assignmentId:row.assignment_id,assignmentRevision:row.assignment_revision,
  courseId:row.course_id,studentId:row.student_id,studentName:row.student_name,
  title:row.title,revision:row.revision,status:row.status,
  ...(row.paper_version===2?{kind:row.kind,paperVersion:2 as const}:{}),
  ...(row.due_at?{dueAt:row.due_at.toISOString()}:{}),
  ...(row.submitted_at?{submittedAt:row.submitted_at.toISOString()}:{}),
  ...(row.score_units!==null&&(actor.role==='教师端'||row.status==='已发布')?{score:row.score_units/100}:{})
 };
}

export function listWorks(pool:Pool,actor:Actor,courseId:number,page:number,pageSize:number):Promise<WorksPage>{
 return snapshot(pool,async client=>{
  await authorizeCourse(client,actor,courseId,false);
  const params=[courseId,actor.role==='学生端'?actor.sub:null];
  const count=await client.query<{total:number}>(`SELECT count(*)::int AS total ${visibleWorks}`,params);
  const {rows}=await client.query<WorkRow>(`
   SELECT ${summaryFields} ${visibleWorks}
   ORDER BY w.id DESC LIMIT $3 OFFSET $4`,[...params,pageSize,(page-1)*pageSize]);
  return {items:rows.map(row=>summary(row,actor)),total:count.rows[0].total,page,pageSize};
 });
}

export function getWork(pool:Pool,actor:Actor,workId:number,structured=false):Promise<WorkDetail>{
 return snapshot(pool,async client=>(await readWork(client,actor,workId,false,structured)).work);
}

// Registration and the normal detail endpoint must project the same paper.
// During registration follow deadline edits' lock order: assignment, then work.
export async function readWork(client:PoolClient,actor:Actor,workId:number,lock=false,structured=false){
  const course=await authorizeWork(client,actor,workId,lock);
  const student=actor.role==='学生端';
  const {rows}=await client.query<DetailRow>(`
   SELECT ${summaryFields},a.items,a.allow_published,a.disclosure_groups,w.answers,w.grades,w.comment,w.graded_at,w.result_published_at
   ${visibleWorks} AND w.id=$3 ${lock?'FOR SHARE OF a FOR NO KEY UPDATE OF w':''}`,[course.course_id,student?actor.sub:null,workId]);
  const row=rows[0];
  if(!row)fail(404,'教学资源不存在。');
  const published=row.status==='已发布',showGrades=!student||published;
  const work:WorkDetail={
   ...summary(row,actor),
   items:projectAssignmentItems(row.items,row.answers,row.grades,published,student),
   ...(showGrades&&row.comment!==null?{comment:row.comment}:{}),
   ...(showGrades&&row.graded_at?{gradedAt:row.graded_at.toISOString()}:{}),
   ...(published&&row.result_published_at?{publishedAt:row.result_published_at.toISOString()}:{})
  };
  if(structured&&!student){
   if(row.allow_published!==null)work.allowPublished=row.allow_published;
   if(row.status==='待批阅'||row.status==='待发布'){
    const blocked=await blockedAnswers(client,{iss:actor.iss,groups:row.disclosure_groups},row.items);
    if(blocked.length)work.blockedAnswers=blocked;
   }
  }
  return {work,paperVersion:row.paper_version};
}
