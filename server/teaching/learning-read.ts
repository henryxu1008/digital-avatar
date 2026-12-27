import type {Pool,PoolClient} from 'pg';
import type {Learning,QuizHistory} from '../../shared/teaching-api.ts';
import {authorizeCourse,roster,snapshot} from './db.ts';
import {fail,type Actor} from './context.ts';

type Discussion={
 id:string;student_id:string;student_name:string;question:string;asked_at:Date;revision:number;
 answer:string|null;answered_at:Date|null;source:'教师'|'标准问答'|'AI'|null;
};
type Feedback={selected:number;correct:number;explanation:string;created_at:Date};
type Quiz={question_id:string;version:number;revision:number;question:string;options:string[]};
type Resource={
 id:string;version:number;title:string;content:string;revision:number;percent:number;updated_at:Date|null;
};

// The same predicate controls the count, a paginated list and direct lookup.
// The teacher's scope never includes a private gateway conversation.
const discussions=`
 FROM teaching.discussions d JOIN roster r ON r.id=d.student_id
 WHERE d.course_id=$1 AND ($2::text IS NOT NULL OR d.gateway_request_id IS NULL)
  AND ($3::uuid IS NULL OR d.id=$3)`;

async function quizzesFor(client:PoolClient,courseId:number,studentId:string|null):Promise<Learning['quizzes']>{
 type CurrentQuiz=Quiz&{point:string;material:string|null}&Partial<Feedback>;
 // Never select a bank answer here. Only a completed attempt by this student
 // on this version can supply feedback. Teachers have no attempt in this view.
 const {rows}=await client.query<CurrentQuiz>(`
  SELECT q.id AS question_id,q.version,q.question,q.options,q.point,q.material,
   coalesce(a.revision,0) AS revision,a.selected,a.correct,a.explanation,a.created_at
  FROM teaching.questions q
  LEFT JOIN LATERAL (
   SELECT revision,selected,correct,explanation,created_at FROM teaching.quiz_attempts
   WHERE course_id=q.course_id AND student_id=$2 AND question_id=q.id AND version=q.version
   ORDER BY revision DESC LIMIT 1
  ) a ON true
  WHERE q.course_id=$1 AND q.enabled AND q.practice ORDER BY q.id`,[courseId,studentId]);
 return rows.map(q=>({
  id:q.question_id,version:q.version,question:q.question,options:q.options,point:q.point,revision:q.revision,
  ...(q.material?{material:q.material}:{}),
  ...(q.created_at?{latest:{selected:q.selected!,correct:q.correct!,explanation:q.explanation!,createdAt:q.created_at.toISOString()}}:{})
 }));
}

async function resourcesFor(client:PoolClient,courseId:number,studentId:string|null):Promise<Learning['resources']>{
 const {rows}=await client.query<Resource>(`
  SELECT r.id,r.version,r.title,r.content,coalesce(p.revision,0) AS revision,
   coalesce(p.progress,0) AS percent,p.updated_at
  FROM teaching.resources r LEFT JOIN teaching.resource_progress p ON p.course_id=r.course_id
   AND p.resource_id=r.id AND p.version=r.version AND p.student_id=$2
  WHERE r.course_id=$1 AND r.enabled ORDER BY r.id`,[courseId,studentId]);
 return rows.map(({updated_at,...resource})=>({
  ...resource,...(updated_at?{updatedAt:updated_at.toISOString()}:{})
 }));
}

async function questionsFor(client:PoolClient,courseId:number,studentId:string|null,page:number,pageSize:number,questionId?:string){
 const params=[courseId,studentId,questionId??null];
 const count=await client.query<{total:number}>(`
  WITH roster AS (${roster}) SELECT count(*)::int AS total ${discussions}`,params);
 const total=count.rows[0].total;
 if(questionId&&!total)fail(404,'教学资源不存在。');
 const {rows}=await client.query<Discussion>(`
  WITH roster AS (${roster})
  SELECT d.id,d.student_id,r.name AS student_name,d.question,d.asked_at,d.revision,d.answer,d.answered_at,
   CASE WHEN d.gateway_request_id IS NOT NULL THEN 'AI'
        WHEN d.faq_id IS NOT NULL THEN '标准问答'
        WHEN d.teacher_id IS NOT NULL THEN '教师' END AS source
  ${discussions}
  ORDER BY ($2::text IS NULL AND d.answer IS NULL) DESC,d.asked_at DESC,d.id DESC
  LIMIT $4 OFFSET $5`,[...params,pageSize,questionId?0:(page-1)*pageSize]);
 const questions=rows.map(d=>({
  id:d.id,studentId:d.student_id,studentName:d.student_name,question:d.question,
  askedAt:d.asked_at.toISOString(),revision:d.revision,
  ...(d.source&&d.answer!==null&&d.answered_at?{answer:d.answer,answeredAt:d.answered_at.toISOString(),source:d.source}:{})
 }));
 return {total,questions};
}

export function learning(pool:Pool,actor:Actor,courseId:number,page:number,pageSize:number,questionId?:string,
 section?:'questions'|'quiz'|'resources'):Promise<Learning>{
 return snapshot(pool,async client=>{
  await authorizeCourse(client,actor,courseId,false);
  const studentId=actor.role==='学生端'?actor.sub:null;
  if(questionId&&section&&section!=='questions')fail(400,'问题编号仅用于答疑查询。');
  const {total,questions}=!section||section==='questions'?
   await questionsFor(client,courseId,studentId,page,pageSize,questionId):{total:0,questions:[]};
  const quizzes=!section||section==='quiz'?await quizzesFor(client,courseId,studentId):[];
  const resources=!section||section==='resources'?await resourcesFor(client,courseId,studentId):[];
  return {courseId,page,pageSize,total,questions,quizzes,resources};
 });
}

export function quizHistory(pool:Pool,actor:Actor,courseId:number,page:number,pageSize:number):Promise<QuizHistory>{
 if(actor.role!=='学生端')fail(404,'教学资源不存在。');
 return snapshot(pool,async client=>{
  await authorizeCourse(client,actor,courseId,false);
  const where='FROM teaching.quiz_attempts WHERE course_id=$1 AND student_id=$2';
  const params=[courseId,actor.sub];
  const count=await client.query<{total:number}>(`SELECT count(*)::int AS total ${where}`,params);
  const {rows}=await client.query<Quiz&Feedback>(`
   SELECT question_id,version,question,options,selected,correct,explanation,created_at,revision
   ${where} ORDER BY created_at DESC,seq DESC LIMIT $3 OFFSET $4`,[...params,pageSize,(page-1)*pageSize]);
  return {
   courseId,page,pageSize,total:count.rows[0].total,
   items:rows.map(({question_id,created_at,...attempt})=>({
    ...attempt,questionId:question_id,createdAt:created_at.toISOString()
   }))
  };
 });
}
