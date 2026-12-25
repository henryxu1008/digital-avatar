import {FileText} from 'lucide-react';
import type {CourseChat,Store,User} from './identity';
import {activeUser,courseIds,courseQAForCourse} from './identity';

export function openStudentCitation(chat:CourseChat,key:string){
 const index=chat.aiCitationKeys?.indexOf(key)??-1;
 if(index<0)return;
 const element=document.getElementById(`course-citation-${chat.time}-${index}`);
 if(element instanceof HTMLDetailsElement){element.open=true;element.scrollIntoView({block:'nearest'})}
 else if(element instanceof HTMLButtonElement)element.click();
}

export function StudentAIControls({needsReconnect,checking,onRefresh,reason}:{needsReconnect:boolean;checking:boolean;onRefresh:()=>void;reason?:string}){
 if(!needsReconnect)return null;
 return <div className="study-scene-bar">
  <small role="status">{reason||"AI 服务暂不可用，当前可查阅已发布问答和课程原文。"}</small><button type="button" disabled={checking} onClick={onRefresh}>{checking?'正在检查…':'重新检查 AI 服务'}</button>
 </div>;
}

export function StudentAICitations({chat,store,user,onDocument}:{chat:CourseChat;store:Store;user:User;onDocument:(material:string,label:string)=>void}){
 if(!chat.aiSources&&!chat.modelUsage)return null;
 const actor=activeUser(store,user.id),authorized=!!actor&&courseIds(store,actor).includes(chat.courseId);
 const course=authorized?store.courses.find(c=>c.id===chat.courseId):undefined;
 return <div className="study-answer-evidence">
  {!!chat.aiSources?.length&&<div className="study-evidence-heading"><FileText aria-hidden="true"/>引用来源</div>}
  <div className="course-citation">
  {chat.aiSources?.map((source,i)=>{
   if(source.kind==='qa'){
    const row=course&&courseQAForCourse(store,course.id).find(q=>q.id===source.id&&q.enabled);
    const version=row&&[row,...row.history].find(q=>q.version===source.version&&q.enabled);
    return version?<details id={`course-citation-${chat.time}-${i}`} key={i}><summary>来源 · 课程问答库 · V{source.version} · {version.question}</summary><p>{version.answer}</p></details>:
     <small className="muted" key={i}>课程问答来源已停用或无权查看 · V{source.version}</small>;
   }
   const available=course?.materials.includes(source.hit.material)&&course.materialAssets?.[source.hit.material]?.id===source.hit.assetId;
   return available?<button id={`course-citation-${chat.time}-${i}`} type="button" className="wb-citation" key={i} onClick={()=>onDocument(source.hit.material,source.hit.label)}>来源 · {source.hit.material} · {source.hit.label}</button>:
    <small className="muted" key={i}>课程资料原版本已变更或无权预览 · {source.hit.label}</small>;
  })}
  </div>
  {chat.modelUsage&&<small className="study-answer-cost">本次消耗 {chat.modelUsage.points.toFixed(4)} 积分</small>}
 </div>;
}
