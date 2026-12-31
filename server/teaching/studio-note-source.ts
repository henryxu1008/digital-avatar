import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {cardDeckOutput,studioDigestInput,studioPlanInput,studioRequest} from '../../shared/studio-batch.mjs';
import type {Resource,ResourceInput,StudioNoteInput} from '../../shared/resource-api.ts';
import {fail,TeachingError,type Actor} from './context.ts';
import {authorizeCourse} from './db.ts';
import {digest} from './digest.ts';
import {assertBatchAccess,findBatch} from './studio-records.ts';
import {requireStudioCardSources} from './studio-card-sources.ts';

const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
const missing=()=>fail(404,'未找到可访问的原始 Studio 学习笔记。');
const mismatch=()=>fail(409,'原始学习产物或积分回执无法核对，请重新打开原任务。');
type NoteMeta=Extract<NonNullable<Resource['privateMeta']>,{kind:'note'}>;

// Scoped immutable identity. A fresh device and a lost acknowledgement use
// the same private asset, even with different request IDs.
export function studioNoteId(actor:Actor,taskId:string){
 const bytes=sha(JSON.stringify(['studio-note-v1',actor.iss,actor.sub,actor.role,taskId])).slice(0,32);
 return [bytes.slice(0,8),bytes.slice(8,12),'5'+bytes.slice(13,16),'8'+bytes.slice(17,20),bytes.slice(20)].join('-');
}

// Called inside the existing school's roster/session transaction. Never
// call the generation gateway or modify an AI/wallet settlement to make a
// note. Both the complete checkpoint and its confirmed call are required.
export async function studioNoteInput(client:PoolClient,actor:Actor,input:StudioNoteInput,verifyText=true):Promise<ResourceInput>{
 if(!['学生端','教师端'].includes(actor.role))return missing();
 const course=await authorizeCourse(client,actor,input.courseId,false);
 const batchKey=sha(JSON.stringify([actor.iss,actor.sub,actor.role,input.taskId]));
 const row=await findBatch(client,batchKey);
 if(!row)return missing();
 assertBatchAccess(row,actor,course,input.digest);
 const {plan,steps,agent}=row.data;
 if(plan.id!==input.taskId||plan.kind!=='知识卡片与学习笔记'||agent||plan.grounding||row.state!=='completed'||
  plan.count!==1||steps.length!==1||row.data.pendingSince||sha(studioPlanInput(plan))!==input.digest)return mismatch();
 await requireStudioCardSources(client,actor,course,plan,verifyText);
 const receipt=steps[0];
 if(receipt.digest!==sha(studioDigestInput(studioRequest(plan,[])))||!Number.isFinite(receipt.points)||receipt.points<0)return mismatch();
 const output=cardDeckOutput(plan,receipt.text);
 if(!output||output.kind!=='知识卡片与学习笔记'||!row.output||digest(output)!==digest(row.output))return mismatch();
 // The durable checkpoint stores public receipts. Join the independently
 // confirmed settlement by the same issuer, batch and single step, rather
 // than accepting a balance, cost or source supplied by the browser.
 const settlements=await client.query<{units:string}>(`
  SELECT s.units FROM teaching.ai_settlements s
  WHERE s.iss=$1 AND s.request_key=$2 AND s.step=1 AND s.state='confirmed'
   AND EXISTS(SELECT 1 FROM teaching.studio_provider_calls c
    WHERE c.iss=s.iss AND c.batch_key=s.request_key AND c.step=s.step
     AND c.invocation_id=s.invocation_id AND c.channel='studio'
     AND c.outcome='validated' AND c.receipt_confirmed AND c.phase<>'review')`,[actor.iss,batchKey]);
 const units=Number(settlements.rows[0]?.units);
 if(settlements.rowCount!==1||!Number.isSafeInteger(units)||units<0||units/10000!==receipt.points)return mismatch();
 const refs=plan.sourceRefs;
 if(!refs?.length)return mismatch();
 const sources=refs.map(({material,fileId})=>({material,fileId,
  labels:[...new Set(output.cards.filter(c=>c.source===material).map(c=>c.label))]}));
 const text=output.cards.map(c=>c.heading+'\n'+c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n').trim();
 if(!text||text.length>20000)return mismatch();
 return {kind:'note',expectedRevision:0,title:((course.name||'个人学习')+' · 学习笔记').slice(0,120),text,
  indexed:false,published:false,links:[],privateMeta:{kind:'note',courseId:course.course_id,
   ...(sources.length===1?{material:sources[0].material}:{}),
   studio:{taskId:input.taskId,digest:input.digest,sources}}};
}

// Run the same authority check on every projection (including lists and
// archive/restore). Edits are personal note revisions; they cannot rebind
// the underlying source or remove its restrictions.
export async function studioNoteVisible(client:PoolClient,actor:Actor,resourceId:string,meta:NoteMeta){
 if(!meta.studio)return true;
 if(!meta.courseId||resourceId!==studioNoteId(actor,meta.studio.taskId))return false;
 try{
  const expected=await studioNoteInput(client,actor,{courseId:meta.courseId,taskId:meta.studio.taskId,digest:meta.studio.digest},false);
  const canonical=expected.privateMeta;
  return canonical?.kind==='note'&&canonical.material===meta.material&&digest(canonical.studio)===digest(meta.studio);
 }catch(e){
  if(e instanceof TeachingError&&[403,404,409].includes(e.status))return false;
  throw e;
 }
}
