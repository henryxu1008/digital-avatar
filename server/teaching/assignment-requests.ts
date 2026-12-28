import type {Pool,PoolClient} from 'pg';
import {assignmentReviewTarget,type ReviewRequest,type ReviewRequestInput} from '../../shared/assignment-requests.ts';
import {matchesAssignmentQuestion,parseAssignmentQuestion} from '../../shared/assignment-review.mjs';
import type {WorkDetail} from '../../shared/teaching-api.ts';
import {type Actor,fail} from './context.ts';
import {inTransaction,snapshot} from './db.ts';
import {digest} from './digest.ts';
import {readWork} from './read.ts';

type Row=Omit<ReviewRequest,'createdAt'>&{createdAt:Date};
const fields=`request_id AS id,digest,item_ids AS "itemIds",model_id::float8 AS "modelId",
 model_revision::float8 AS revision,created_at AS "createdAt",
 created_at<=statement_timestamp()-interval '24 hours' AS expired`;
const current=`iss=$1 AND teacher_id=$2 AND work_id=$3 AND work_revision=$4
 AND paper_version=$5 AND course_id=$6 AND assignment_id=$7 AND replaced_at IS NULL`;
function result(row:Row):ReviewRequest{
 return {...row,createdAt:row.createdAt.toISOString()};
}

async function reviewWork(client:PoolClient,actor:Actor,workId:number,
 target?:Pick<ReviewRequestInput,'courseId'|'assignmentId'|'expectedRevision'>,lock=false){
 if(actor.role!=='教师端'||!Array.isArray(actor.courseIds)||target&&!actor.courseIds.includes(target.courseId))
  fail(403,'需要当前教学班的教师授权。');
 const {work,paperVersion}=await readWork(client,actor,workId,lock);
 if(work.status!=='待批阅'||target&&(target.courseId!==work.courseId||
   target.assignmentId!==work.assignmentId||target.expectedRevision!==work.revision))
  fail(409,'答卷已变化，请刷新后核对。');
 return {work,scope:[actor.iss,actor.sub,work.id,work.revision,paperVersion,work.courseId,work.assignmentId]};
}

function reviewInput(work:WorkDetail,{question,modelId,revision}:Pick<ReviewRequestInput,'question'|'modelId'|'revision'>){
 const parsed=parseAssignmentQuestion(question);
 // Reject duplicate JSON keys and alternate encodings of the same billable input.
 if(!parsed||JSON.stringify(parsed)!==question||!matchesAssignmentQuestion(work,question))
  fail(400,'请使用当前答卷的题目和已隐去个人信息的作答。');
 const input=JSON.stringify({question,mode:'批阅',sources:[]});
 return {itemIds:parsed.items.map(item=>item.itemId),digest:digest(['course-ai-teaching',modelId,revision,work.courseId,input])};
}

export function listReviewRequests(pool:Pool,actor:Actor,workId:number){
 return snapshot(pool,async client=>{
  const {scope}=await reviewWork(client,actor,workId);
  const {rows}=await client.query<Row>(`SELECT ${fields} FROM teaching.assignment_review_requests
   WHERE ${current} ORDER BY created_at DESC,request_id DESC LIMIT 100`,scope);
  return {items:rows.map(result)};
 });
}

export function registerReviewRequest(pool:Pool,actor:Actor,workId:number,key:string,body:ReviewRequestInput){
 return inTransaction(pool,async client=>{
  // The work row serializes competing devices and a simultaneous final grade.
  // After waiting, READ COMMITTED observes the winner's registration.
  const {scope,work}=await reviewWork(client,actor,workId,body,true);
  const input=reviewInput(work,body),id=key.toLowerCase(),replaceId=body.replaceId?.toLowerCase();
  const params=[...scope,input.digest];
  const {rows:[prior]}=await client.query<Row&{replaces:string|null}>(`
   SELECT ${fields},replaces FROM teaching.assignment_review_requests
   WHERE ${current} AND digest=$8`,params);
  if(prior&&(!replaceId||prior.id===id&&prior.replaces===replaceId)){
   if(prior.id!==id){
    const used=await client.query(`SELECT 1 FROM teaching.assignment_review_requests
     WHERE iss=$1 AND teacher_id=$2 AND request_id=$3`,[actor.iss,actor.sub,id]);
    if(used.rowCount)fail(409,'批阅请求编号已使用。');
   }
   const {replaces,...record}=prior;
   return result(record);
  }
  if(replaceId){
   if(prior?.id!==replaceId)fail(409,'原批阅请求已变化，请重新核对。');
   await client.query(`UPDATE teaching.assignment_review_requests SET replaced_at=statement_timestamp()
    WHERE iss=$1 AND teacher_id=$2 AND request_id=$3`,[actor.iss,actor.sub,replaceId]);
  }
  const {rows:[created]}=await client.query<Row>(`
   INSERT INTO teaching.assignment_review_requests
    (iss,teacher_id,work_id,work_revision,paper_version,course_id,assignment_id,digest,
     request_id,item_ids,model_id,model_revision,replaces)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
   ON CONFLICT DO NOTHING RETURNING ${fields}`,
   [...params,id,input.itemIds,body.modelId,body.revision,replaceId??null]);
  if(!created)fail(409,'批阅请求编号已使用。');
  return result(created);
 });
}

// The gateway calls this before lookup, invocation and settlement. Each
// read ends here, never keeping a database transaction open during inference.
export async function assignmentReview(pool:Pool,actor:Actor,input:unknown){
 const parsed=assignmentReviewTarget.safeParse(input);
 if(!parsed.success)fail(400,'请核对批阅请求参数。');
 const target=parsed.data;
 await snapshot(pool,async client=>{
  const {scope,work}=await reviewWork(client,actor,target.workId,target);
  const {rows:[row]}=await client.query<Row>(`SELECT ${fields} FROM teaching.assignment_review_requests
   WHERE ${current} AND request_id=$8`,[...scope,target.id]);
  if(!row||row.id!==target.id)fail(404,'未找到当前批阅请求。');
  if(row.expired)fail(409,'批阅请求已过期，请先核对积分用量。');
  if(row.modelId!==target.modelId||row.revision!==target.revision||row.digest!==target.digest)
   fail(409,'批阅请求与原记录不符。');
  if(target.question!==undefined){
   const checked=reviewInput(work,{...target,question:target.question});
   if(checked.digest!==row.digest)fail(409,'批阅内容已变化，请重新核对。');
  }
 });
}
