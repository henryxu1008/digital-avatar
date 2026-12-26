import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {AskInput,LearningCommand,ProgressInput,QuizInput,Receipt,ReplyInput} from '../../shared/teaching-api.ts';
import {fail,type Actor} from './context.ts';
import {authorizeCourse,authorizeDiscussion,normalizeCourseQAQuestion,type CourseRow} from './db.ts';

// The outer command transaction holds the school lock throughout authorization,
// receipt claim and mutation. A roster import cannot switch content versions in between.
export async function authorizeLearning(client:PoolClient,actor:Actor,command:LearningCommand):Promise<CourseRow>{
 if(command.kind==='reply'){
  if(actor.role!=='教师端')fail(404,'教学资源不存在。');
  const course=await authorizeDiscussion(client,actor,command.body.questionId);
  if(course.course_id!==command.courseId)fail(404,'教学资源不存在。');
  return course;
 }
 if(actor.role!=='学生端')fail(404,'教学资源不存在。');
 return authorizeCourse(client,actor,command.courseId,false);
}

async function ask(client:PoolClient,studentId:string,courseId:number,{questionId,question}:AskInput){
 const normalized=normalizeCourseQAQuestion(question);
 if(!normalized)fail(400,'请填写有效的课程问题。');
 const {rows:[faq]}=await client.query<{id:string;version:number;answer:string}>(`
  SELECT id,version,answer FROM teaching.faqs WHERE course_id=$1 AND enabled AND normalized=$2`,
  [courseId,normalized]);
 // Keep the actual published answer. Editing the FAQ must not rewrite the
 // student's history, and a pending question is unique for this student only.
 const {rows}=await client.query<{revision:number}>(`
  INSERT INTO teaching.discussions
   (id,course_id,student_id,question,normalized,answer,answered_at,faq_id,faq_version)
  VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $7::text IS NOT NULL THEN statement_timestamp() END,$7,$8)
  ON CONFLICT DO NOTHING RETURNING revision`,
  [questionId,courseId,studentId,question,normalized,faq?.answer??null,faq?.id??null,faq?.version??null]);
 if(!rows.length)fail(409,'此问题已提交，请刷新后查看答疑记录。');
 return {courseId,learningId:questionId,revision:rows[0].revision};
}

async function reply(client:PoolClient,teacherId:string,courseId:number,{questionId,answer,expectedRevision}:ReplyInput){
 const {rows}=await client.query<{revision:number}>(`
  UPDATE teaching.discussions SET answer=$1,teacher_id=$2,answered_at=statement_timestamp(),revision=revision+1
  WHERE id=$3 AND course_id=$4 AND revision=$5 AND answer IS NULL AND gateway_request_id IS NULL
  RETURNING revision`,
  [answer,teacherId,questionId,courseId,expectedRevision]);
 if(!rows.length)fail(409,'该问题已获答复或版本已更新，请刷新后核对。');
 return {courseId,learningId:questionId,revision:rows[0].revision};
}

async function quiz(client:PoolClient,studentId:string,courseId:number,{questionId,version,selected,expectedRevision}:QuizInput){
 const key=[courseId,studentId,questionId,version];
 const {rows:[question]}=await client.query<{choices:number;revision:number}>(`
  SELECT jsonb_array_length(q.options) AS choices,
   coalesce((SELECT max(revision) FROM teaching.quiz_attempts
    WHERE course_id=$1 AND student_id=$2 AND question_id=$3 AND version=$4),0) AS revision
  FROM teaching.questions q WHERE q.course_id=$1 AND q.id=$3 AND q.version=$4 AND q.enabled AND q.practice`,key);
 if(!question||question.revision!==expectedRevision)fail(409,'题目或自测记录已更新，请刷新后核对。');
 if(!Number.isInteger(selected)||selected<0||selected>=question.choices)fail(400,'请选择有效选项。');
 // Append using the bank's own key and ordered options. Concurrent attempts
 // with the same expected revision compete for exactly one sequence number.
 const {rows}=await client.query<{revision:number}>(`
  INSERT INTO teaching.quiz_attempts
   (course_id,student_id,question_id,version,id,revision,selected,correct,question,options,explanation,point,material)
  SELECT q.course_id,$2,q.id,q.version,$5,$6,$7,q.correct,q.question,q.options,q.explanation,q.point,q.material
  FROM teaching.questions q WHERE q.course_id=$1 AND q.id=$3 AND q.version=$4 AND q.enabled AND q.practice
  ON CONFLICT (course_id,student_id,question_id,version,revision) DO NOTHING RETURNING revision`,
  [...key,randomUUID(),expectedRevision+1,selected]);
 if(!rows.length)fail(409,'自测记录已更新，请刷新后核对。');
 return {courseId,learningId:questionId,version,revision:rows[0].revision};
}

async function progress(client:PoolClient,studentId:string,courseId:number,{resourceId,version,percent,expectedRevision}:ProgressInput){
 const key=[courseId,studentId,resourceId,version,percent];
 // A missing row has revision 0. Do not allow an upsert to recreate a stale
 // version or turn a concurrent first update into an unintended second one.
 const {rows}=expectedRevision===0?
  await client.query<{revision:number}>(`
   INSERT INTO teaching.resource_progress(course_id,student_id,resource_id,version,progress,completed_at)
   SELECT course_id,$2,id,version,$5::int,CASE WHEN $5::int=100 THEN statement_timestamp() END
   FROM teaching.resources WHERE course_id=$1 AND id=$3 AND version=$4 AND enabled
   ON CONFLICT (course_id,student_id,resource_id,version) DO NOTHING RETURNING revision`,key):
  await client.query<{revision:number}>(`
   UPDATE teaching.resource_progress p
   SET progress=$5,revision=p.revision+1,updated_at=statement_timestamp(),
    completed_at=CASE WHEN $5=100 THEN statement_timestamp() ELSE p.completed_at END
   FROM teaching.resources r
   WHERE p.course_id=$1 AND p.student_id=$2 AND p.resource_id=$3 AND p.version=$4
    AND p.progress<$5 AND p.revision=$6
    AND r.course_id=p.course_id AND r.id=p.resource_id AND r.version=p.version AND r.enabled
   RETURNING p.revision`,[...key,expectedRevision]);
 if(!rows.length)fail(409,'资料或学习进度已更新，请刷新后提交更高的进度。');
 return {courseId,learningId:resourceId,version,revision:rows[0].revision};
}

export async function recordLearning(client:PoolClient,actor:Actor,course:CourseRow,command:LearningCommand):Promise<Receipt['targets']>{
 // Check phase only on a new command. Retries must recover the original result
 // even after course closure, provided current access still allows it.
 if(course.phase!=='进行中')fail(409,'仅进行中的课程可以新增学习记录。');
 const courseId=course.course_id;
 switch(command.kind){
  case 'ask':return [await ask(client,actor.sub,courseId,command.body)];
  case 'reply':return [await reply(client,actor.sub,courseId,command.body)];
  case 'quiz':return [await quiz(client,actor.sub,courseId,command.body)];
  case 'progress':return [await progress(client,actor.sub,courseId,command.body)];
 }
}
