import type {Me} from '../shared/teaching-api.ts';
import type {StudioRecord,TeacherStudioDraft} from '../shared/studio-batch.mjs';
import {teacherDraftPayload,validTeacherDraft} from '../shared/teacher-studio.mjs';
import {resourcePath,resourceReceiptSchema,resourceSchema,mountsSchema,teacherStudioKnowledgeInputSchema} from '../shared/resource-api.ts';
import {actorKey,request,TeachingError} from './remote-teaching/client.ts';
import {mountsPath} from './remote-teaching/resource-journal.ts';
import {studioHash} from './studio-record.ts';

type Target={avatarId:string;avatarRevision:number;mountRevision:number};
type Library={libraryId:string;revision:number};
const stale=()=>Error('未能核对该分身与原整理稿的知识库记录；请重新打开后确认。');
export async function saveTeacherStudioKnowledge(me:Me,r:StudioRecord,draft:TeacherStudioDraft,target:Target,library:Library,signal:AbortSignal){
 if(me.role!=='教师端'||!r.artifact||!r.plan.teacherConversation||!validTeacherDraft(draft,r.artifact.output))throw stale();
 const body=teacherStudioKnowledgeInputSchema.parse({
  courseId:r.plan.courseId,taskId:r.id,digest:r.digest,draftRevision:draft.revision,
  draft:{title:draft.title,cards:draft.cards.map(({heading,text})=>({heading,text}))},
  avatarId:target.avatarId,avatarRevision:target.avatarRevision,mountRevision:target.mountRevision,
  library:{libraryId:library.libraryId,revision:library.revision},
 });
 const h=await studioHash(JSON.stringify(['teacher-studio-knowledge/v1',actorKey(me),body]));
 const id=h.slice(0,8)+'-'+h.slice(8,12)+'-8'+h.slice(13,16)+'-'+((parseInt(h[16],16)&3)|8).toString(16)+h.slice(17,20)+'-'+h.slice(20,32);
 const lookup=()=>request(resourcePath+'/receipts/'+id,resourceReceiptSchema,me,signal)
  .catch(e=>{if(e instanceof TeachingError&&e.status===404)return undefined;throw e});
 let receipt=await lookup();
 if(!receipt){
  try{receipt=await request(resourcePath+'/teacher-studio-knowledge',resourceReceiptSchema,me,signal,
   {id,command:{kind:'teacherStudioKnowledge',body}},undefined,120000)}
  catch(e){if(signal.aborted)throw e;receipt=await lookup();if(!receipt)throw e}
 }
 if(receipt.requestId!==id)throw stale();
 const [row,mount,hash]=await Promise.all([
  request(resourcePath+'/'+receipt.resourceId+'?revision='+receipt.revision,resourceSchema,me,signal),
  request(mountsPath(target.avatarId),mountsSchema,me,signal),
  studioHash(teacherDraftPayload(body.draft)),
 ]);
 const meta=row.privateMeta,output=r.artifact.output;
 const text=body.draft.cards.map((c,i)=>c.heading+'\n'+c.text+'\n原生成引用（教师已整理）：'+output.cards[i].source+' · '+output.cards[i].label).join('\n\n');
 if(row.kind!=='knowledge'||!row.canEdit||!row.available||!row.indexed||row.published||row.archived||row.fileId||
  row.title!==body.draft.title||row.text!==text||row.library?.libraryId!==library.libraryId||meta?.kind!=='knowledge'||
  meta.source!=='学习产物'||meta.sourceId!==body.taskId||meta.courseId!==body.courseId||meta.teacherStudio?.courseId!==body.courseId||
  meta.teacherStudio.taskId!==body.taskId||meta.teacherStudio.digest!==body.digest||meta.teacherStudio.draftHash!==hash||
  meta.teacherStudio.draftRevision!==draft.revision||mount.avatarId!==target.avatarId||
  mount.avatarRevision!==target.avatarRevision||!mount.links.some(p=>p.resourceId===row.resourceId&&p.revision===row.revision))
  throw stale();
 window.dispatchEvent(new Event('school-assets-refresh'));
 return row.resourceId;
}
