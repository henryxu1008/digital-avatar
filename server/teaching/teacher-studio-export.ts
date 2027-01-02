import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import type {TeacherStudioDraftInput,TeacherStudioSource} from '../../shared/resource-api.ts';
import {teacherDraftPayload,teacherStudioId,validTeacherDraft} from '../../shared/teacher-studio.mjs';
import {cardDeckOutput,studioDigestInput,studioPlanInput,studioRequest} from '../../shared/studio-batch.mjs';
import {authorizeCourse} from './db.ts';
import {fail,TeachingError,type Actor} from './context.ts';
import {requireTeacherStudioRecord} from './teacher-studio-record.ts';
import {requireStudioCardSources} from './studio-card-sources.ts';
import {digest} from './digest.ts';

const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
const mismatch=()=>fail(409,'原始教师创作或积分回执无法核对。');

// Caller shares the existing roster/course transaction; never dispatch a
// model or mutate the original task, original output or its usage receipt.
export async function teacherStudioProof(client:PoolClient,actor:Actor,source:Pick<TeacherStudioSource,'courseId'|'taskId'|'digest'>,lock=false){
 if(actor.role!=='教师端')fail(403,'需要本课程的教师授权。');
 const course=await authorizeCourse(client,actor,source.courseId,false);
 const {key,row}=await requireTeacherStudioRecord(client,actor,course,source.taskId,source.digest,lock);
 const {plan,steps,agent,pendingSince}=row.data;
 if(!plan.teacherConversation||plan.id!==source.taskId||agent||plan.grounding||plan.count!==1||steps.length!==1||pendingSince||
    sha(studioPlanInput(plan))!==source.digest||await teacherStudioId(actor,plan)!==plan.id)return mismatch();
 if(lock)await requireStudioCardSources(client,actor,course,plan,true);
 const receipt=steps[0],output=cardDeckOutput(plan,receipt.text);
 if(receipt.digest!==sha(studioDigestInput(studioRequest(plan,[])))||
   !Number.isFinite(receipt.points)||receipt.points<0||!output||digest(output)!==digest(row.output))return mismatch();
 const settlements=await client.query<{units:string}>(`
  SELECT s.units FROM teaching.ai_settlements s
  WHERE s.iss=$1 AND s.request_key=$2 AND s.step=1 AND s.state='confirmed'
   AND EXISTS(SELECT 1 FROM teaching.studio_provider_calls c
    WHERE c.iss=s.iss AND c.batch_key=s.request_key AND c.step=s.step
     AND c.invocation_id=s.invocation_id AND c.channel='studio'
     AND c.outcome='validated' AND c.receipt_confirmed AND c.phase<>'review')`,[actor.iss,key]);
 const units=Number(settlements.rows[0]?.units);
 if(settlements.rowCount!==1||!Number.isSafeInteger(units)||units<0||units/10000!==receipt.points)return mismatch();
 const refs=plan.sourceRefs;
 if(!refs?.length)return mismatch();
 const sources=refs.map(({material,fileId})=>({material,fileId,labels:[...new Set(output.cards.filter(c=>c.source===material).map(c=>c.label))]}));
 return {studio:{taskId:source.taskId,digest:source.digest,sources},output,savedDraft:row.data.teacherDraft};
}

export async function confirmTeacherStudioDraft(client:PoolClient,actor:Actor,input:TeacherStudioDraftInput,lock=true){
 const {studio,output,savedDraft}=await teacherStudioProof(client,actor,input,lock);
 if(!validTeacherDraft(input.draft,output))fail(400,'整理稿须保留原成果卡片结构。');
 const draftHash=sha(teacherDraftPayload(input.draft));
 const source:TeacherStudioSource={courseId:input.courseId,taskId:input.taskId,digest:input.digest,draftHash};
 const text=input.draft.cards.map((card,i)=>card.heading+'\n'+card.text+'\n原生成引用（教师已整理）：'+output.cards[i].source+' · '+output.cards[i].label).join('\n\n');
 if(!text.trim()||text.length>100000)fail(400,'整理稿超过私有资源容量，请精简后保存。');
 return {source,title:input.draft.title,text,studio:{...studio,teacherDraftHash:draftHash},savedDraft};
}

// A previously exported copy remains bound to the original task/editions;
// subsequent edits to the main teacher draft cannot replace its provenance.
export async function teacherStudioSourceVisible(client:PoolClient,actor:Actor,source:TeacherStudioSource){
 try{await teacherStudioProof(client,actor,source);return true}
 catch(e){if(e instanceof TeachingError&&[403,404,409].includes(e.status))return false;throw e}
}
