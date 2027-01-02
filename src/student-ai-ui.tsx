import {FileText} from 'lucide-react';
import type {CourseChat,Store,User} from './identity';
import {activeUser,courseIds,courseQAForCourse} from './identity';
import {activeCourseAvatar} from './course-avatar-link';
import {knowledgeFor,knowledgeEntryAllowed,knowledgeSegments} from './personal-knowledge';
import {officialKnowledgeMatch} from './official-knowledge';

export function openStudentCitation(chat:CourseChat,key:string){
 const index=chat.aiCitationKeys?.indexOf(key)??-1;
 if(index<0)return;
 const element=document.getElementById(`course-citation-${chat.time}-${index}`);
 const evidence=element?.closest('.study-evidence-panel');
 if(evidence instanceof HTMLDetailsElement)evidence.open=true;
 if(element instanceof HTMLDetailsElement){element.open=true;element.scrollIntoView({block:'nearest'})}
 else if(element instanceof HTMLButtonElement)element.click();
}

export function StudentAIControls({needsReconnect,checking,onRefresh,reason}:{needsReconnect:boolean;checking:boolean;onRefresh:()=>void;reason?:string}){
 if(!needsReconnect)return null;
 return <div className="study-ai-connection" role="status"><span title={reason||"AI 服务暂不可用，当前可查阅已发布问答和课程原文。"}>AI 服务未连接</span><button type="button" disabled={checking} onClick={onRefresh}>{checking?'检查中…':'重新检查'}</button></div>;
}

export function StudentAICitations({chat,store,user,onDocument}:{chat:CourseChat;store:Store;user:User;onDocument:(material:string,label:string)=>void}){
 if(!chat.aiSources&&!chat.aiEvidence&&!chat.modelUsage)return null;
 const actor=activeUser(store,user.id),authorized=!!actor&&courseIds(store,actor).includes(chat.courseId);
 const course=authorized?store.courses.find(c=>c.id===chat.courseId):undefined;
 return <div className="study-answer-evidence">
  {!!(chat.aiSources?.length||chat.aiEvidence?.length)&&<details className="study-evidence-panel">
  <summary className="study-evidence-heading"><FileText aria-hidden="true"/><span>引用来源</span><small>展开查看资料出处与原文依据</small></summary>
  <div className="course-citation">
  {chat.aiSources?.map((source,i)=>{
   if(source.kind==='qa'){
    const row=course&&courseQAForCourse(store,course.id).find(q=>q.id===source.id&&q.enabled);
    const version=row&&[row,...row.history].find(q=>q.version===source.version&&q.enabled);
    return version?<details id={`course-citation-${chat.time}-${i}`} key={i}><summary>来源 · 课程问答库 · V{source.version} · {version.question}</summary><p>{version.answer}</p></details>:
     <small className="muted" key={i}>课程问答来源已停用或无权查看 · V{source.version}</small>;
   }
   if(source.kind==='document'){
    const available=course?.materials.includes(source.hit.material)&&course.materialAssets?.[source.hit.material]?.id===source.hit.assetId;
    return available?<button id={`course-citation-${chat.time}-${i}`} type="button" className="wb-citation" key={i} onClick={()=>onDocument(source.hit.material,source.hit.label)}>来源 · {source.hit.material} · {source.hit.label}</button>:
     <small className="muted" key={i}>课程资料原版本已变更或无权预览 · {source.hit.label}</small>;
   }
   const link=course&&activeCourseAvatar(store,course.id),teacher=activeUser(store,source.ownerId),avatar=teacher&&store.personal[teacher.id]?.avatars.find(a=>a.id===source.avatarId);
   const base=teacher&&source.origin==='personal'?knowledgeFor(store,teacher).find(b=>b.id===source.baseId):undefined,entry=base?.entries.find(e=>e.id===source.entryId);
   const mounted=avatar&&(avatar.knowledgeIds===undefined?base?.avatarId===avatar.id:avatar.knowledgeIds.includes(source.baseId));
   const personalAvailable=!!teacher&&!!mounted&&!!entry?.enabled&&entry.updatedAt===source.updatedAt&&knowledgeEntryAllowed(store,teacher,source.baseId,source.entryId)&&knowledgeSegments(entry).some(section=>section.label===source.section&&section.text.includes(source.text));
   const officialBase=source.origin==='official'?store.officialKnowledge?.find(b=>b.id===source.baseId):undefined,officialEntry=officialBase?.entries.find(e=>e.id===source.entryId);
   const officialAvailable=!!avatar?.officialKnowledgeIds?.includes(source.baseId)&&!!officialBase?.enabled&&officialBase.visibility==='公开使用'&&!!officialEntry?.enabled&&officialEntry.updatedAt===source.updatedAt&&officialKnowledgeMatch(store,[source.baseId],chat.q).some(hit=>hit.entryId===source.entryId&&hit.version===source.updatedAt&&hit.label===source.section&&hit.text===source.text);
   const available=link?.ownerId===source.ownerId&&link.avatarId===source.avatarId&&teacher?.role==='教师端'&&(source.origin==='personal'?personalAvailable:officialAvailable);
   return available?<details id={`course-citation-${chat.time}-${i}`} key={i}><summary>来源 · 课程分身知识库 · {source.baseName} · {source.title} · {source.section}</summary><p>{source.text}</p></details>:
    <small className="muted" key={i}>课程分身知识已更新、解除挂载或无权查看 · {source.title}</small>;
  })}
  </div>
  {!!chat.aiEvidence?.length&&<div className="study-answer-verified-evidence"><b>已核对原文片段</b>{chat.aiEvidence.map((item,index)=><blockquote key={item.source+':'+index}><small>引用 {Math.max(0,chat.aiCitationKeys?.indexOf(item.source)??-1)+1}</small>{item.quote}</blockquote>)}</div>}
  {!!chat.aiSources?.length&&(!chat.aiEvidence?.length||chat.aiEvidence.length<chat.aiSources.length)&&<small className="study-answer-evidence-note">部分引用没有返回可逐字核对的原文摘录，请打开上方来源核对。</small>}
  </details>}
  {chat.modelUsage&&<small className="study-answer-cost">本次消耗 {chat.modelUsage.points.toFixed(4)} 积分</small>}
 </div>;
}
