import type {Me} from '../shared/teaching-api.ts';
import type {StudioRecord,TeacherStudioDraftFields} from '../shared/studio-batch.mjs';
import {teacherDraftPayload,validTeacherDraft} from '../shared/teacher-studio.mjs';
import {teacherStudioDraftInputSchema,resourcePath,resourceReceiptSchema,resourceSchema} from '../shared/resource-api.ts';
import {actorKey,request,TeachingError} from './remote-teaching/client.ts';
import {reserveOperation} from './operation-receipt.ts';
import {studioHash} from './studio-record.ts';

// Separate personal note. Neither the main saved draft nor the generated
// model output and receipt are changed by this action.
export async function saveTeacherStudioNote(me:Me,r:StudioRecord,fields:TeacherStudioDraftFields,signal:AbortSignal){
 if(me.role!=='教师端'||!me.courses.some(c=>c.id===r.plan.courseId)||!r.plan.teacherConversation||
   r.state!=='completed'||!r.artifact)throw Error('需要原教师创作及当前课程授权。');
 const body=teacherStudioDraftInputSchema.parse({courseId:r.plan.courseId,taskId:r.id,digest:r.digest,draft:fields});
 if(!validTeacherDraft(body.draft,r.artifact.output))throw Error('请补全整理稿内容，保留原卡片结构。');
 const draftHash=await studioHash(teacherDraftPayload(body.draft));
 const intent=await reserveOperation(JSON.stringify(['teacher-studio-note-v1',actorKey(me),body.courseId,body.taskId,body.digest,draftHash]));
 try{
  const send=()=>request(resourcePath+'/studio-note',resourceReceiptSchema,me,signal,{id:intent.id,command:{kind:'studioNote',body}});
  let receipt;
  try{receipt=await send()}catch(e){if(signal.aborted||e instanceof TeachingError&&e.status<500)throw e;receipt=await send()}
  if(receipt.requestId!==intent.id)throw Error('保存回执与原任务不一致。');
  const note=await request(resourcePath+'/'+receipt.resourceId,resourceSchema,me,signal);
  const meta=note.privateMeta;
  if(note.resourceId!==receipt.resourceId||note.revision<receipt.revision||note.kind!=='note'||note.published||note.indexed||!note.canEdit||!note.available||
    meta?.kind!=='note'||meta.courseId!==body.courseId||meta.studio?.taskId!==body.taskId||meta.studio.digest!==body.digest||
    meta.studio.teacherDraftHash!==draftHash||meta.studio.sources.length!==r.plan.sourceRefs?.length||
    !meta.studio.sources.every(s=>r.plan.sourceRefs!.some(ref=>ref.material===s.material&&ref.fileId===s.fileId)))
   throw Error('未能核对已保存教师笔记。');
  if(note.revision===1){
   const expected=body.draft.cards.map((card,i)=>card.heading+'\n'+card.text+'\n原生成引用（教师已整理）：'+r.artifact!.output.cards[i].source+' · '+r.artifact!.output.cards[i].label).join('\n\n');
   if(note.title!==body.draft.title||note.text!==expected)throw Error('笔记正文与原整理稿不一致。');
  }
  await intent.confirm();
  signal.throwIfAborted();
  window.dispatchEvent(new Event('school-assets-refresh'));
  return {resourceId:note.resourceId,revision:note.revision};
 }catch(e){
  if(e instanceof TeachingError&&e.status<500)await intent.confirm().catch(()=>{});
  if(e instanceof TeachingError&&[401,403,404,409].includes(e.status))window.dispatchEvent(new Event('school-assets-refresh'));
  throw e;
 }
}
