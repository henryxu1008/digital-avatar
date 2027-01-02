import type {PoolClient} from 'pg';
import {studioMaterials} from '../../shared/studio-batch.mjs';
import type {StudioBatchOutput,StudioBatchView,StudioEvent,StudioPlan,StudioReceipt,StudioRecord,StudioSummary}
 from '../../shared/studio-batch.mjs';
import {fail,type Actor} from './context.ts';
import type {CourseRow} from './db.ts';
import type {AgentInput,AgentCitation,AgentEvent} from '../../shared/agent-api.ts';

export type Task={
 owner:Actor;plan:StudioPlan;digest:string;context?:StudioRecord['context'];
 teacherSaved?:boolean;teacherDraft?:StudioRecord['teacherDraft'];publicationRoster?:number;
 deckBusinessDigest?:string;
 agent?:{input:AgentInput;intent:string;citations:AgentCitation[];events:AgentEvent[]};
 steps:StudioReceipt[];events:StudioEvent[];pendingSince?:number;error?:string;
 failedAttempt?:number;busyUntil?:number;attemptBase?:number;
};
export type BatchRow={
 data:Task;state:StudioBatchView['state'];attempt:number;output?:StudioBatchOutput;
 withdrawn?:boolean;
 created_at:Date;updated_at:Date;
};
// A published artifact contains the original excerpts, including in its
// progress receipts. Keep the accounting row for reconciliation, but filter
// withdrawn sources before pagination and before returning any content.
// A 031 task can postdate a historical withdrawal while still using the
// withdrawn edition. The controlled import checks its exact published ID.
export const publishedRecord=`(substr(b.task_id,15,1)='5' AND b.data#>>'{plan,document,coverage,course,version}'='2')`;
// Card decks bind authoritative file editions, not only their displayed name.
const withdrawnCardDeck=`((b.data#>>'{plan,kind}' IN ('知识信息图','知识卡片与学习笔记') OR b.data#>'{plan}' ? 'teacherConversation'
 OR (b.data#>>'{plan,kind}'='记忆闪卡' AND b.data#>'{plan}' ? 'sourceRefs')) AND (
 NOT (b.data->'plan' ? 'sourceRefs') OR EXISTS (SELECT 1 FROM teaching.school_holds h
  WHERE h.iss=b.iss AND h.active AND h.target IN ('',b.owner_id))
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(b.data#>'{plan,sourceRefs}','[]'::jsonb)) ref
  LEFT JOIN LATERAL(SELECT version,removed,kind,content FROM teaching.course_editions e
   WHERE e.course_id=b.course_id AND e.id=ref->>'edition' ORDER BY version DESC LIMIT 1) e ON true
  WHERE e.version IS NULL OR e.removed OR e.kind<>'material'
   OR e.version::text IS DISTINCT FROM ref->>'revision' OR e.content->>'fileId' IS DISTINCT FROM ref->>'fileId'
   OR e.content->>'name' IS DISTINCT FROM ref->>'material'
   OR NOT EXISTS(SELECT 1 FROM teaching.resource_files f WHERE f.iss=b.iss AND f.id::text=ref->>'fileId'
    AND f.status='ready' AND f.purpose='knowledge'))
 ))`;
export const withdrawnPublication=`(${publishedRecord} IS TRUE AND EXISTS (
 SELECT 1 FROM teaching.graph_revocations r WHERE r.course_id=b.course_id
  AND (b.batch_key=ANY(r.stale_batches) OR
   (r.kind='material' AND r.subject=ANY(b.materials)
    AND r.revision>coalesce((b.data->>'publicationRoster')::integer,0)
    AND (r.historical_at IS NULL OR b.created_at<=r.historical_at)))
) OR ${withdrawnCardDeck})`;
export async function findBatch(client:PoolClient,key:string,lock=false){
 const {rows}=await client.query<BatchRow>(`SELECT data,state,attempt,created_at,updated_at,output,
  ${withdrawnPublication} AS withdrawn FROM teaching.studio_batches b WHERE batch_key=$1${lock?' FOR UPDATE':''}`,[key]);
 return rows[0] as BatchRow|undefined;
}

export async function insertBatch(client:PoolClient,key:string,data:Task,
 state:BatchRow['state']='waiting',attempt=0,output?:StudioBatchOutput,created?:number,updated?:number){
 const {owner,plan}=data;
 // Both the queue key and (issuer, owner, role, task ID) are unique. When
 // two services adopt the same job, either index may see the other writer
 // first. Let PostgreSQL arbitrate both, then verify the winning identity
 // in a fresh READ COMMITTED statement before treating it as a duplicate.
 const result=await client.query(`INSERT INTO teaching.studio_batches
  (batch_key,iss,owner_id,owner_role,course_id,task_id,materials,data,state,attempt,output,created_at,updated_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,coalesce($12,clock_timestamp()),coalesce($13,clock_timestamp()))
  ON CONFLICT DO NOTHING`,
 [key,owner.iss,owner.sub,owner.role,plan.courseId,plan.id,studioMaterials(plan),data,
  state,attempt,output,created?new Date(created):null,updated?new Date(updated):null]);
 if(result.rowCount===1)return true;
 const winner=await client.query(`SELECT 1 FROM teaching.studio_batches
  WHERE batch_key=$1 AND iss=$2 AND owner_id=$3 AND owner_role=$4
   AND course_id=$5 AND task_id=$6 AND data->>'digest'=$7`,
 [key,owner.iss,owner.sub,owner.role,plan.courseId,plan.id,data.digest]);
 if(!winner.rowCount)fail(409,'生成任务编号已用于其他内容。');
 return false;
}

export function assertBatchAccess(row:BatchRow,actor:Actor,course:CourseRow,digest?:string){
 const {owner,plan}=row.data;
 if(row.withdrawn||owner.iss!==actor.iss||owner.sub!==actor.sub||owner.role!==actor.role||plan.courseId!==course.course_id||
  !studioMaterials(plan).every(name=>course.materials.includes(name)))fail(404,'未找到该生成任务。');
 if(digest&&row.data.digest!==digest)fail(409,'生成任务编号已用于其他内容。');
}

// Keep private accounting fields and the worker's retry state out of all
// public responses, including checkpoints imported from the previous queue.
export function publicReceipt({text,digest,model,inputTokens,outputTokens,points,inputRate,outputRate,review}:StudioReceipt):StudioReceipt{
 return {text,digest,model,inputTokens,outputTokens,points,inputRate,outputRate,...(review?{review}:{})};
}
export function batchView({state,attempt,data}:BatchRow,from=0):StudioBatchView{
 const {steps,events,error,plan,digest}=data;
 if(from>steps.length)fail(409,'生成记录与后台进度不一致，请核对原任务。');
 return {id:plan.id,digest,steps:steps.slice(from).map(publicReceipt),events,attempt,state,
  ...(state==='failed'?{error:error||'任务中断，请核对后重试。'}:{})};
}
export function batchRecord(row:BatchRow):StudioRecord{
 const {plan,context}=row.data,createdAt=row.created_at.toISOString(),updatedAt=row.updated_at.toISOString();
 return {...batchView(row),plan,createdAt,updatedAt,...(plan.teacherConversation?{teacherSaved:!!row.data.teacherSaved,...(row.data.teacherDraft?{teacherDraft:row.data.teacherDraft}:{})}:{}),...(context?{context}:{}),
  ...(row.output?{artifact:{id:plan.id,createdAt:updatedAt,output:row.output}}:{})};
}
export async function listBatches(client:PoolClient,actor:Actor,course:CourseRow,before?:string,scope:'general'|'teacher'|'saved-teacher'='general'){
 // A scoped task ID is the cursor. Compare the database timestamp directly
 // so a round trip through JavaScript cannot truncate sub-millisecond ties.
 const {rows}=await client.query<Omit<StudioSummary,'createdAt'|'updatedAt'|'selection'>&{
  createdAt:Date;updatedAt:Date;selection:StudioSummary['selection']|null
 }>(`
  SELECT task_id AS id,course_id AS "courseId",data->'plan'->>'kind' AS kind,
   (data->'plan'->>'count')::int AS count,data->'plan'->>'goal' AS goal,
   CASE WHEN b.data#>'{plan}' ? 'teacherConversation' THEN coalesce((b.data->>'teacherSaved')::boolean,false) END AS "teacherSaved",
   b.data#>>'{teacherDraft,title}' AS "teacherDraftTitle",
   data#>'{plan,document,coverage,selection}' AS selection,
   created_at AS "createdAt",updated_at AS "updatedAt",state,jsonb_array_length(data->'steps') AS saved
  FROM teaching.studio_batches b
  WHERE iss=$1 AND owner_id=$2 AND owner_role=$3 AND course_id=$4 AND materials <@ $5::text[]
   AND NOT (b.data ? 'agent')
   AND (($7='general') <> (b.data#>'{plan}' ? 'teacherConversation')) AND ($7<>'saved-teacher' OR b.data->>'teacherSaved'='true')
   AND NOT ${withdrawnPublication}
   AND ($6::text IS NULL OR (created_at,task_id)<(
    SELECT created_at,task_id FROM teaching.studio_batches
    WHERE iss=$1 AND owner_id=$2 AND owner_role=$3 AND course_id=$4 AND task_id=$6))
  ORDER BY created_at DESC,task_id DESC LIMIT 21`,
 [actor.iss,actor.sub,actor.role,course.course_id,course.materials,before,scope]);
 return {rows:rows.slice(0,20).map(({createdAt,updatedAt,selection,teacherSaved,teacherDraftTitle,...row})=>({...row,...(teacherDraftTitle?{teacherDraftTitle}:{}),...(teacherSaved!=null?{teacherSaved}:{}),
  ...(selection?{selection:{available:selection.available,part:selection.part}}:{}),
  createdAt:createdAt.toISOString(),updatedAt:updatedAt.toISOString()})),...(rows.length>20?{next:rows[19].id}:{})};
}
