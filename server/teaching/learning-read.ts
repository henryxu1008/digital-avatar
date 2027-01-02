import type {Pool,PoolClient} from 'pg';
import type {BankQuestion} from '../../shared/question-types.ts';
import {practiceFace} from './practice-grading.ts';
import type {Learning,QuizHistory} from '../../shared/teaching-api.ts';
import {authorizeCourse,roster,snapshot} from './db.ts';
import {fail,type Actor} from './context.ts';

type Discussion={
 id:string;student_id:string;student_name:string;question:string;asked_at:Date;revision:number;homework_id:number|null;homework_item:string|null;
 answer:string|null;answered_at:Date|null;source:'教师'|'标准问答'|'AI'|null;
};
type Feedback={
 selected:number|null;correct:number|null;answer:string|null;expected_answer:string|null;
 is_correct:boolean;explanation:string;created_at:Date;
};
type Quiz={question_id:string;version:number;revision:number;question:string;options:string[]|null;definition:BankQuestion|null};

function legacyFeedback(q:Feedback){
 return {selected:q.selected!,correct:q.correct!,explanation:q.explanation,createdAt:q.created_at.toISOString()};
}
function structuredFeedback(q:Feedback&Pick<Quiz,'options'>){
 // A single-choice definition imported in 015 may have been answered with
 // legacy indices. Only this exact version can map them onto displayed text.
 return {answer:q.answer??q.options![q.selected!],expectedAnswer:q.expected_answer??q.options![q.correct!],
  isCorrect:q.is_correct,explanation:q.explanation,createdAt:q.created_at.toISOString()};
}
type Resource={
 id:string;version:number;title:string;content:string;revision:number;percent:number;updated_at:Date|null;
};

// The same predicate controls the count, a paginated list and direct lookup.
// The teacher's scope never includes a private gateway conversation.
const discussions=`
 FROM teaching.discussions d JOIN roster r ON r.id=d.student_id
 WHERE d.course_id=$1 AND ($2::text IS NOT NULL OR d.gateway_request_id IS NULL)
  AND ($3::uuid IS NULL OR d.id=$3)`;

async function quizzesFor(client:PoolClient,courseId:number,studentId:string|null,modern:boolean,review:boolean):Promise<Learning['quizzes']>{
 type Missed=Omit<Feedback,'created_at'>&{revision:number;created_at:string};
 type CurrentQuiz=Quiz&{point:string;material:string|null;missed:Missed|null}&Feedback;
 // practiceFace projects the question without keys. Only the student's
 // completed attempt on this exact version can supply visible feedback.
 // A successful retry verifies the mistake but isn't the original wrong
 // answer. My Study needs at most one earlier mistake per current version.
 const {rows}=await client.query<CurrentQuiz>(`
  SELECT q.id AS question_id,q.version,q.question,q.options,q.point,q.material,q.definition,
   coalesce(a.revision,0) AS revision,a.selected,a.correct,a.explanation,a.created_at,a.answer,a.expected_answer,a.is_correct,
   to_jsonb(missed) AS missed
  FROM teaching.questions q
  LEFT JOIN LATERAL (
   SELECT revision,selected,correct,explanation,created_at,answer,expected_answer,is_correct FROM teaching.quiz_attempts
   WHERE course_id=q.course_id AND student_id=$2 AND question_id=q.id AND version=q.version
   ORDER BY revision DESC LIMIT 1
  ) a ON true
  LEFT JOIN LATERAL (
   SELECT revision,selected,correct,explanation,created_at,answer,expected_answer,is_correct FROM teaching.quiz_attempts
   WHERE $4 AND a.is_correct AND course_id=q.course_id AND student_id=$2 AND question_id=q.id AND version=q.version
    AND revision<a.revision AND NOT is_correct
   ORDER BY revision DESC LIMIT 1
  ) missed ON true
  WHERE q.course_id=$1 AND q.enabled AND q.practice AND ($3 OR q.definition IS NULL)
  ORDER BY q.id`,[courseId,studentId,modern,review]);
 return rows.map(q=>{
  const base={id:q.question_id,version:q.version,question:q.question,point:q.point,revision:q.revision,
   ...(q.material?{material:q.material}:{})};
  const missed=q.missed&&{...q.missed,options:q.options,created_at:new Date(q.missed.created_at)};
  return q.definition?
   {...base,...practiceFace(q.definition),...(q.created_at?{latest:structuredFeedback(q)}:{}),
    ...(missed?{lastWrong:{...structuredFeedback(missed),revision:missed.revision}}:{})}:
   {...base,options:q.options!,...(q.created_at?{latest:legacyFeedback(q)}:{}),
    ...(missed?{lastWrong:{...legacyFeedback(missed),revision:missed.revision}}:{})};
 });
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

export async function questionsFor(client:PoolClient,courseId:number,studentId:string|null,page:number,pageSize:number,questionId?:string){
 const params=[courseId,studentId,questionId??null];
 const count=await client.query<{total:number}>(`
  WITH roster AS (${roster}) SELECT count(*)::int AS total ${discussions}`,params);
 const total=count.rows[0].total;
 if(questionId&&!total)fail(404,'教学资源不存在。');
 const {rows}=await client.query<Discussion>(`
  WITH roster AS (${roster})
  SELECT d.id,d.student_id,r.name AS student_name,d.question,d.asked_at,d.revision,d.answer,d.answered_at,d.homework_id,d.homework_item,
   CASE WHEN d.gateway_request_id IS NOT NULL THEN 'AI'
        WHEN d.faq_id IS NOT NULL THEN '标准问答'
        WHEN d.teacher_id IS NOT NULL THEN '教师' END AS source
  ${discussions}
  ORDER BY ($2::text IS NULL AND d.answer IS NULL) DESC,d.asked_at DESC,d.id DESC
  LIMIT $4 OFFSET $5`,[...params,pageSize,questionId?0:(page-1)*pageSize]);
 const questions=rows.map(d=>({
  id:d.id,studentId:d.student_id,studentName:d.student_name,question:d.question,
  askedAt:d.asked_at.toISOString(),revision:d.revision,
  ...(studentId&&d.homework_id&&d.homework_item?{homeworkId:d.homework_id,homeworkItem:d.homework_item}:{}),
  ...(d.source&&d.answer!==null&&d.answered_at?{answer:d.answer,answeredAt:d.answered_at.toISOString(),source:d.source}:{})
 }));
 return {total,questions};
}

export function learning(pool:Pool,actor:Actor,courseId:number,page:number,pageSize:number,questionId?:string,
 section?:'questions'|'quiz'|'resources',modern=true,review=false):Promise<Learning>{
 return snapshot(pool,async client=>{
  await authorizeCourse(client,actor,courseId,false);
  const studentId=actor.role==='学生端'?actor.sub:null;
  if(questionId&&section&&section!=='questions')fail(400,'问题编号仅用于答疑查询。');
  if(review&&(section!=='quiz'||!studentId))fail(400,'错答只用于学生自测复习。');
  const {total,questions}=!section||section==='questions'?
   await questionsFor(client,courseId,studentId,page,pageSize,questionId):{total:0,questions:[]};
  const quizzes=!section||section==='quiz'?await quizzesFor(client,courseId,studentId,modern,review):[];
  const resources=!section||section==='resources'?await resourcesFor(client,courseId,studentId):[];
  return {courseId,page,pageSize,total,questions,quizzes,resources};
 });
}

export function settledCourseChat(pool:Pool,actor:Actor,courseId:number,requestId:string){
 return snapshot(pool,async client=>{
  if(actor.role!=='学生端')fail(404,'教学资源不存在。');
  await authorizeCourse(client,actor,courseId,false);
  const {rows}=await client.query<{id:string}>(`SELECT d.id FROM teaching.chat_receipts h
    JOIN teaching.discussions d ON d.id=h.discussion_id AND d.gateway_request_id=h.request_id
    WHERE h.iss=$1 AND h.student_id=$2 AND h.request_id=$3
     AND d.student_id=h.student_id AND d.course_id=$4`,[actor.iss,actor.sub,requestId,courseId]);
  return rows.length?{state:'complete' as const,discussionId:rows[0].id}:{state:'unknown' as const};
 });
}

export function quizHistory(pool:Pool,actor:Actor,courseId:number,page:number,pageSize:number,modern=true):Promise<QuizHistory>{
 if(actor.role!=='学生端')fail(404,'教学资源不存在。');
 return snapshot(pool,async client=>{
  await authorizeCourse(client,actor,courseId,false);
  const where='FROM teaching.quiz_attempts WHERE course_id=$1 AND student_id=$2';
  const params=[courseId,actor.sub];
  const {rows:[count]}=await client.query<{total:number;structured:boolean}>(
   `SELECT count(*)::int AS total,bool_or(rule_version=2) AS structured ${where}`,params);
  if(!modern&&count.structured)fail(409,'自测历史含新版题型，请升级教学页面后查看。');
  const {rows}=await client.query<Quiz&Feedback&{retest:boolean}>(`
   SELECT a.question_id,a.version,a.question,a.options,a.selected,a.correct,a.explanation,a.created_at,a.revision,
    a.answer,a.expected_answer,a.is_correct,v.definition,i.attempt_id IS NOT NULL AS retest
   FROM (SELECT * ${where} ORDER BY created_at DESC,seq DESC LIMIT $3 OFFSET $4) a
   LEFT JOIN teaching.question_versions v
    ON (v.course_id,v.id,v.version)=(a.course_id,a.question_id,a.bank_version)
   LEFT JOIN teaching.interventions i ON i.attempt_id=a.id
   ORDER BY a.created_at DESC,a.seq DESC`,[...params,pageSize,(page-1)*pageSize]);
  return {courseId,page,pageSize,total:count.total,items:rows.map(q=>{
   const base={questionId:q.question_id,version:q.version,question:q.question,revision:q.revision,
    ...(modern&&q.retest?{retest:true as const}:{})};
   return q.definition?
    {...base,...practiceFace(q.definition),...structuredFeedback(q)}:
    {...base,options:q.options!,...legacyFeedback(q)};
  })};
 });
}
