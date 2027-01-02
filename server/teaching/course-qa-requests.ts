import type {Pool,PoolClient} from 'pg';
import {editionReceipt,type QARequestBody} from '../../shared/teaching-editions.ts';
import {fail,type Actor} from './context.ts';
import {authorizedCourses,inTransaction,lockCourseActivity,lockSchool,normalizeCourseQAQuestion} from './db.ts';
import {digest} from './digest.ts';
import {createHash} from 'node:crypto';

const stale=()=>fail(409,'学生疑问已处理、已撤回或授权已变更，请刷新核对。');
async function scope(c:PoolClient,actor:Actor,id:number){
 const courses=await authorizedCourses(c,actor);
 const base=courses.find(x=>x.course_id===id);
 if(!base)fail(404,'教学资源不存在。');
 return courses.filter(x=>x.course_id===id||actor.role==='教师端'&&x.group_id===base.group_id&&x.term===base.term);
}

// Queue membership is checked at read and resolution time. A teacher gets
// neither the student identity nor any metadata from the private original.
const current=`
 FROM teaching.course_qa_requests q
 JOIN teaching.courses c USING(course_id)
 JOIN teaching.class_members m ON m.iss=c.iss AND m.class_id=c.class_id AND m.account_id=q.actor
 JOIN teaching.accounts a ON a.iss=c.iss AND a.id=q.actor AND a.enabled AND a.role='学生端'
 LEFT JOIN teaching.course_qa_requests r ON r.id=q.id AND r.revision=2
 WHERE q.revision=1 AND q.course_id=ANY($1::int[])`;
type Issue={id:string;course_id:number;question:string;created_at:Date;turn_id:string;peer:string;handled_at:Date|null;faq_id:string|null;faq_version:number;faq_question:string;faq_answer:string|null};
export async function readQARequests(pool:Pool,actor:Actor,courseId:number,after?:string,reply?:string){
 return inTransaction(pool,async c=>{
  await lockSchool(c,actor);
  const courses=await scope(c,actor,courseId),student=actor.role==='学生端';
  const ids=courses.map(x=>x.course_id);
  if(reply&&!student)fail(404,'教学资源不存在。');
  await lockCourseActivity(c,ids);
  const canShare=!student&&!(await c.query(`SELECT FROM teaching.courses
   WHERE iss=$1 AND group_id=$2 AND term=$3 AND linked AND NOT (course_id=ANY($4::int[]))`,
   [actor.iss,courses[0].group_id,courses[0].term,ids])).rowCount;
  // A random request UUID within this normalized question is sufficient
  // to count each learner once across the teacher's authorized sections.
  const {rows}=await c.query<Issue>(`WITH visible AS (
   SELECT q.id,q.course_id,q.question,q.normalized,q.created_at,
    CASE WHEN $2::text IS NOT NULL THEN q.turn_id END turn_id,r.created_at AS handled_at,
    min(q.id::text) OVER (PARTITION BY q.normalized,q.actor) AS peer
   ${current}
   AND (($2::text IS NOT NULL AND q.actor=$2 AND r.action IS DISTINCT FROM 'withdraw')
     OR ($2::text IS NULL AND r.id IS NULL))
   AND ($4::uuid IS NULL OR q.id=$4)
  ), page AS (SELECT * FROM visible WHERE $3::uuid IS NULL OR id>$3 ORDER BY id LIMIT 101)
  SELECT p.*,f.id AS faq_id,f.version AS faq_version,f.question AS faq_question,
   CASE WHEN $4::uuid IS NOT NULL THEN f.answer END AS faq_answer
  FROM page p LEFT JOIN teaching.faqs f ON $5::boolean AND p.handled_at IS NOT NULL
    AND f.course_id=p.course_id AND f.normalized=p.normalized AND f.enabled
  ORDER BY p.id`,[ids,student?actor.sub:null,after??null,reply&&reply!=='summary'?reply:null,!!reply]);
  const items=rows.slice(0,100).map(q=>({
   id:q.id,courseId:q.course_id,question:q.question,createdAt:q.created_at.toISOString(),
   ...(student&&q.faq_id?{published:{id:q.faq_id,version:q.faq_version,question:q.faq_question,...(q.faq_answer!=null?{answer:q.faq_answer}:{})}}:{}),
   ...(student?{turnId:q.turn_id,...(q.handled_at?{handledAt:q.handled_at.toISOString()}:{})}:{peer:q.peer})
  }));
  return {courseId,items,canShare,...(rows.length>100?{next:items.at(-1)!.id}:{})};
 });
}

// School teaching task already holds shared locks on all eligible courses.
export async function verifyTaskQA(c:PoolClient,courses:number[],ids:string[],questionDigest:string){
 const {rows}=await c.query<{question:string}>(`SELECT q.question ${current} AND r.id IS NULL AND q.id=ANY($2::uuid[])`,[courses,ids]);
 const selected=rows.find(q=>createHash('sha256').update(q.question).digest('hex')===questionDigest)?.question;
 if(!selected||rows.length!==ids.length||rows.some(q=>normalizeCourseQAQuestion(q.question)!==normalizeCourseQAQuestion(selected)))stale();
 return selected!;
}

// Called under the same ordered course locks as edition publication.
// A concurrent withdrawal or partial authorization rolls back the whole set.
export async function resolveQARequests(c:PoolClient,actor:Actor,courses:number[],ids:string[],question?:string){
 const student=actor.role==='学生端';
 const {rowCount}=await c.query(`INSERT INTO teaching.course_qa_requests(id,course_id,revision,action,actor)
  SELECT q.id,q.course_id,2,$3,$4 ${current}
   AND r.id IS NULL AND q.id=ANY($2::uuid[]) AND ($3<>'withdraw' OR q.actor=$4)
   AND ($5::text IS NULL OR q.normalized=$5) ON CONFLICT DO NOTHING`,
  [courses,ids,student?'withdraw':'handle',actor.sub,question?normalizeCourseQAQuestion(question):null]);
 if(rowCount!==ids.length)stale();
}

export async function saveQARequest(pool:Pool,actor:Actor,courseId:number,key:string,body:QARequestBody){
 if(body.action==='handle'?actor.role!=='教师端':actor.role!=='学生端')fail(403,'缺少处理此疑问的权限。');
 const hash=digest({kind:'qa-request',courseId,body});
 return inTransaction(pool,async c=>{
  await lockSchool(c,actor);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['edition',actor.iss,actor.sub,key])]);
  const courses=await scope(c,actor,courseId),ids=courses.map(x=>x.course_id);
  await lockCourseActivity(c,ids,'exclusive');
  const {rows:[prior]}=await c.query<{digest:string;targets:number[];result:unknown}>(`SELECT digest,targets,result
   FROM teaching.edition_receipts WHERE iss=$1 AND actor=$2 AND request_id=$3`,[actor.iss,actor.sub,key]);
  if(prior){
   if(prior.digest!==hash||prior.targets.some(t=>!ids.includes(t)))stale();
   return editionReceipt.parse(prior.result);
  }
  if(body.action==='submit'){
   const normalized=normalizeCourseQAQuestion(body.question);
   if(!normalized)fail(400,'请填写有效问题。');
   const {rowCount}=await c.query(`INSERT INTO teaching.course_qa_requests
    (id,course_id,revision,action,actor,turn_id,question,normalized)
    SELECT $1,d.course_id,1,'submit',d.student_id,d.id,$5,$6 FROM teaching.discussions d
    WHERE d.course_id=$2 AND d.student_id=$3 AND d.id=$4 AND d.answer IS NOT NULL
     AND NOT EXISTS (
      SELECT 1 FROM teaching.course_qa_requests q
      WHERE q.course_id=$2 AND q.actor=$3 AND q.revision=1 AND (q.turn_id=$4 OR q.normalized=$6)
       AND NOT EXISTS (SELECT 1 FROM teaching.course_qa_requests r WHERE r.id=q.id AND r.revision=2
        AND (r.action='withdraw' OR q.turn_id<>$4)))
    ON CONFLICT DO NOTHING`,[key,courseId,actor.sub,body.turnId,body.question,normalized]);
   if(!rowCount)stale();
  }else await resolveQARequests(c,actor,ids,body.action==='handle'?body.ids:[body.id]);
  const result={id:key,requestId:key,version:1,removed:body.action==='withdraw'};
  await c.query('INSERT INTO teaching.edition_receipts(iss,actor,request_id,digest,targets,result) VALUES($1,$2,$3,$4,$5,$6)',
   [actor.iss,actor.sub,key,hash,ids,JSON.stringify(result)]);
  return result;
 });
}
