import type {Pool} from 'pg';
import type {ReviewStep} from '../../shared/teaching-editions.ts';
import {fail,type Actor} from './context.ts';
import {authorizeCourse,inTransaction,lockCourseActivity,lockSchool} from './db.ts';
import {practiceQuestion} from './learning-commands.ts';
import {readWork} from './read.ts';
import {digest} from './digest.ts';

type Review={item_id:string;digest:string;revision:number;started_at:Date;reviewed_at:Date|null};
function row(r:Review){
 return {id:r.item_id,revision:r.revision,startedAt:r.started_at.toISOString(),
  ...(r.reviewed_at?{reviewedAt:r.reviewed_at.toISOString()}:{})};
}
export async function readReviews(pool:Pool,actor:Actor,courseId:number){
 return inTransaction(pool,async c=>{
  if(actor.role!=='学生端')fail(403,'需要学生身份。');
  await authorizeCourse(c,actor,courseId);
  const {rows}=await c.query<Review>(`SELECT DISTINCT ON(item_id) * FROM teaching.review_events
   WHERE course_id=$1 AND student_id=$2 ORDER BY item_id,revision DESC`,[courseId,actor.sub]);
  return {courseId,items:rows.map(row)};
 });
}

export async function recordReview(pool:Pool,actor:Actor,courseId:number,key:string,body:ReviewStep){
 if(actor.role!=='学生端')fail(403,'需要学生身份。');
 const stale=()=>fail(409,'复习记录已更新，请刷新后核对。');
 const {source,step,expected}=body;
 const id=source.kind==='quiz'?'quiz:'+courseId+':'+source.id+':'+source.version:'work:'+source.id+':'+source.item;
 return inTransaction(pool,async c=>{
  await lockSchool(c,actor);
  await lockCourseActivity(c,[courseId],'exclusive');
  await authorizeCourse(c,actor,courseId,false);
  // Past attempts remain in history. They do not authorize a review of a
  // withdrawn version, even when a device retries an old receipt.
  if(source.kind==='quiz')await practiceQuestion(c,courseId,source.id,source.version);
  const {rows:[replay]}=await c.query<Review>(`SELECT * FROM teaching.review_events
   WHERE course_id=$1 AND student_id=$2 AND request_id=$3`,[courseId,actor.sub,key]);
  if(replay){if(replay.digest!==digest(body))stale();return row(replay)}
  const {rows:[prior]}=await c.query<Review>(`SELECT * FROM teaching.review_events
   WHERE course_id=$1 AND student_id=$2 AND item_id=$3 ORDER BY revision DESC LIMIT 1`,[courseId,actor.sub,id]);
  if((prior?.revision??0)!==expected||step==='finish'&&(!prior||prior.reviewed_at))stale();
  if(source.kind==='quiz'){
   const {rows:[attempt]}=await c.query<{revision:number;is_correct:boolean;created_at:Date}>(`
    SELECT revision,is_correct,created_at FROM teaching.quiz_attempts WHERE course_id=$1 AND student_id=$2
    AND question_id=$3 AND version=$4 ORDER BY revision DESC LIMIT 1`,[courseId,actor.sub,source.id,source.version]);
   if(!attempt||attempt.revision!==source.attempt||attempt.is_correct)stale();
   if(prior&&step==='start'&&attempt.created_at<=(prior.reviewed_at??prior.started_at))stale();
   if(prior&&step==='finish'&&attempt.created_at>prior.started_at)stale();
  }else{
   const {work}=await readWork(c,actor,source.id,false,true);
   if(work.courseId!==courseId||work.studentId!==actor.sub||work.status!=='已发布'||work.revision!==source.revision||
    !work.items.some(i=>i.id===source.item&&typeof i.awarded==='number'&&i.awarded<i.max))stale();
   if(step==='start'&&prior&&!prior.reviewed_at)stale();
  }
  const {rows:[saved]}=await c.query<Review>(`INSERT INTO teaching.review_events
   (course_id,student_id,item_id,revision,request_id,digest,started_at,reviewed_at)
   VALUES ($1,$2,$3,$4,$5,$6,coalesce($7::timestamptz,statement_timestamp()),CASE WHEN $8 THEN statement_timestamp() END) RETURNING *`,
   [courseId,actor.sub,id,expected+1,key,digest(body),step==='finish'?prior.started_at:null,step==='finish']);
  return row(saved);
 });
}
