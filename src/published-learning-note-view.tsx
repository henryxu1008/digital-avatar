import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {LearningNote} from './learning-notes';
import {ModelTestResponse} from './model-test-response';
import {StudioArtifactView} from './studio-workbench';
import {AttachmentView} from './chat-attachments';

type PublishedNotePreview=Pick<LearningNote,'id'|'title'|'content'|'sourceMaterials'|'sourceVersions'|'courseId'|'courseName'|'updatedAt'|'studioOutput'|'chatSnapshot'|'attachments'>;

/** Shared student-facing renderer for a note forwarded from the teaching workspace. */
export function PublishedLearningNoteView({note,store,user,setStore,notify}:{note:PublishedNotePreview;store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(message:string)=>void}){
 const output=note.studioOutput||note.chatSnapshot?.studioOutput;
 const isGeneratedImageNote=!!note.attachments?.some(attachment=>/\.(png|jpe?g|gif|webp|bmp)$/i.test(attachment.name))&&note.content.startsWith('教师生成的课程学习图片。');
 const displayContent=isGeneratedImageNote?note.content.replace(/\n\s*生成请求：[\s\S]*$/,'').trim():note.content;
 if(output){
  const chat=note.chatSnapshot,materials=chat?.sources?.length?chat.sources:note.sourceMaterials||[];
  const content=output.cards.map((card,index)=>`${index+1}. ${card.heading}\n${card.text}\n来源：${card.source} · ${card.label}`).join('\n\n');
  const kindTitle=output.kind==='知识卡片与学习笔记'?'知识卡片':output.kind;
  return <><StudioArtifactView item={{id:chat?`conversation-studio-${chat.time}`:'published-studio-'+note.id,kind:output.kind,sourceId:chat?'reply:'+chat.time:'published-note:'+note.id,title:(note.courseName||'')+' · '+kindTitle,content,courseId:note.courseId,courseName:note.courseName,materials,sourceVersions:chat?.sourceVersions||note.sourceVersions,createdAt:chat?new Date(chat.time).toISOString():note.updatedAt,studio:output}} store={store} user={user} setStore={setStore} notify={notify} preview/>{!store.school&&!!note.attachments?.length&&<div className="published-note-attachments" aria-label="资料附件">{note.attachments.map(attachment=><AttachmentView key={attachment.id} attachment={attachment}/>)}</div>}</>;
 }
 return <><ModelTestResponse text={displayContent} organize studyHeadings/>{!store.school&&!!note.attachments?.length&&<div className="published-note-attachments" aria-label="资料附件">{note.attachments.map(attachment=><AttachmentView key={attachment.id} attachment={attachment}/>)}</div>}</>;
}
