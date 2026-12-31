import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {PaperSource} from '../../shared/assignment-rules.ts';
import {gradePractice} from './practice-grading.ts';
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

async function ask(client:PoolClient,studentId:string,courseId:number,{questionId,question,publishedOnly}:AskInput){
 const normalized=normalizeCourseQAQuestion(question);
 if(!normalized)fail(400,'请填写有效的课程问题。');
 const {rows:[faq]}=await client.query<{id:string;version:number;answer:string}>(`
  SELECT id,version,answer FROM teaching.faqs WHERE course_id=$1 AND enabled AND normalized=$2`,
  [courseId,normalized]);
 // A lookup from the original learning composer must not turn a private
 // draft into a question for teachers or authorize a paid model fallback.
 if(publishedOnly&&!faq)fail(422,'没有匹配的已发布标准问答。');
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

export async function practiceQuestion(client:PoolClient,courseId:number,id:string,version:number):Promise<PaperSource>{
 // A pre-015 instance can still write a legacy attempt during upgrade tests.
 const {rows}=await client.query<PaperSource>(`
  SELECT id,version,question,options,correct,explanation,point,material,to_jsonb(q)->'definition' AS definition
  FROM teaching.questions q
  WHERE course_id=$1 AND id=$2 AND version=$3 AND enabled AND practice`,[courseId,id,version]);
 if(!rows.length)fail(409,'自测题已变更或停用，请刷新后核对。');
 return rows[0];
}

// Both ordinary practice and a designated retest append to the same sequence.
// The supplied question is either the active bank row or a server-side snapshot.
export async function appendQuizAttempt(client:PoolClient,studentId:string,courseId:number,
 q:PaperSource,submitted:number|{selected:number}|{format:2;answer:string},expectedRevision:number){
 const response=typeof submitted==='number'?{selected:submitted}:submitted;
 let fields:string,values:string,args:unknown[];
 if(q.definition){
  if(!('format' in response)||response.format!==2)fail(409,'此题需要新版自测页面，请刷新后核对。');
  const grade=await gradePractice(client,q.definition,response.answer);
  fields='rule_version,answer,expected_answer,graded_correct';
  values='2,$11,$12,$13';
  args=[grade.answer,grade.expectedAnswer,grade.isCorrect];
 }else{
  if(!('selected' in response))fail(409,'自测格式不一致，请刷新后核对。');
  const {selected}=response;
  if(!q.options||q.correct===null||!q.options[q.correct])fail(409,'自测题暂不能判定，请联系教师核对。');
  if(!Number.isInteger(selected)||selected<0||selected>=q.options.length)fail(400,'请选择有效选项。');
  fields='selected,correct,options';
  values='$11,$12,$13::jsonb';
  args=[selected,q.correct,JSON.stringify(q.options)];
 }
 const {rows}=await client.query<{id:string;revision:number}>(`
  INSERT INTO teaching.quiz_attempts
   (course_id,student_id,question_id,version,id,revision,question,explanation,point,material,${fields})
  SELECT $1,$2,$3,$4,$5,latest.revision+1,$7,$8,$9,$10,${values}
  FROM (SELECT coalesce(max(revision),0) AS revision FROM teaching.quiz_attempts
    WHERE course_id=$1 AND student_id=$2 AND question_id=$3 AND version=$4) latest
  WHERE latest.revision=$6
  ON CONFLICT (course_id,student_id,question_id,version,revision) DO NOTHING RETURNING id,revision`,
  [courseId,studentId,q.id,q.version,randomUUID(),expectedRevision,q.question,q.explanation,q.point,q.material??null,...args]);
 if(!rows.length)fail(409,'自测记录已更新，请刷新后核对。');
 return rows[0];
}

async function quiz(client:PoolClient,studentId:string,courseId:number,body:QuizInput){
 const {questionId,version,expectedRevision}=body;
 const question=await practiceQuestion(client,courseId,questionId,version);
 const {revision}=await appendQuizAttempt(client,studentId,courseId,question,body,expectedRevision);
 return {courseId,learningId:questionId,version,revision};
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
