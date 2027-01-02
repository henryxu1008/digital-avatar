import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {Resource} from '../../shared/resource-api.ts';
import {authorizeCourse} from './db.ts';
import {digest} from './digest.ts';
import {fail,TeachingError,type Actor} from './context.ts';
import {questionsFor} from './learning-read.ts';
import {readWork} from './read.ts';

const missing=()=>fail(404,'未找到本人可访问的原始课程答疑。');
export function courseDiscussionNoteId(actor:Actor,courseId:number,discussionId:string){
 const bytes=createHash('sha256').update(JSON.stringify(['course-discussion-note-v1',actor.iss,actor.sub,actor.role,courseId,discussionId])).digest('hex').slice(0,32);
 return [bytes.slice(0,8),bytes.slice(8,12),'5'+bytes.slice(13,16),'8'+bytes.slice(17,20),bytes.slice(20)].join('-');
}
// School/roster locks are held by the enclosing read/write operation. The
// answered discussion is a source snapshot, not a browser-provided quote.
// Published FAQ answers are intentionally historical; teacher replies and
// settled AI receipts likewise remain tied to the original discussion.
export async function courseDiscussionProof(c:PoolClient,actor:Actor,courseId:number,discussionId:string,lock=false){
 if(actor.role!=='学生端')return missing();
 await authorizeCourse(c,actor,courseId,false);
 // Acquire the mutable discussion row separately before reading any proof.
 if(lock&&!((await c.query(`SELECT id FROM teaching.discussions WHERE id=$1 AND course_id=$2 AND student_id=$3 FOR SHARE`,
  [discussionId,courseId,actor.sub])).rowCount))return missing();
 const {questions:[q]}=await questionsFor(c,courseId,actor.sub,1,1,discussionId);
 if(!q?.answer||!q.source||q.studentId!==actor.sub)return missing();
 if(q.homeworkId){
  const {work}=await readWork(c,actor,q.homeworkId,false,true);
  if(work.courseId!==courseId||work.studentId!==actor.sub||!work.items.some(item=>item.id===q.homeworkItem))return missing();
 }
 if(q.source==='AI'){
  const {rows:[r]}=await c.query<{receipt:string}>(`SELECT h.receipt FROM teaching.chat_receipts h JOIN teaching.discussions d ON d.id=h.discussion_id
   WHERE h.iss=$1 AND h.student_id=$2 AND h.discussion_id=$3 AND d.gateway_request_id=h.request_id AND d.course_id=$4`,
   [actor.iss,actor.sub,discussionId,courseId]);
  if(!r)return missing();
  let original;try{original=JSON.parse(r.receipt)}catch{return missing()}
  if(!original||!Number.isFinite(original.points)||original.points<0||typeof original.digest!=='string'||!original.digest||
    typeof original.text!=='string')return missing();
  try{if(JSON.parse(original.text).answer!==q.answer)return missing()}catch{return missing()}
 }
 const source={discussionId,revision:q.revision,digest:digest([courseId,q.id,q.revision,q.question,q.answer,q.source,q.homeworkId??null,q.homeworkItem??null])};
 return {source,question:q.question,answer:q.answer};
}
export async function courseDiscussionNoteVisible(c:PoolClient,actor:Actor,item:Resource,lock=false){
 const meta=item.privateMeta;
 if(meta?.kind!=='note'||!meta.courseDiscussion||!meta.courseId||!item.canEdit||item.published||item.indexed||item.runId||item.library||
  item.fileId||meta.files?.length||item.links.length||item.resourceId!==courseDiscussionNoteId(actor,meta.courseId,meta.courseDiscussion.discussionId))return false;
 try{
  const current=await courseDiscussionProof(c,actor,meta.courseId,meta.courseDiscussion.discussionId,lock);
  return current.source.revision===meta.courseDiscussion.revision&&current.source.digest===meta.courseDiscussion.digest;
 }catch(e){if(e instanceof TeachingError&&[401,403,404,409].includes(e.status))return false;throw e}
}
