import type {CourseChat,Store,User} from './identity';
import {activeUser,courseIds,courseQAForCourse} from './identity';
import {resolveModelRoute} from './model-routing';
import {studentModelReady,selectedStudentModel} from './student-ai-client';
import type {CourseAIConfig} from './course-ai-gateway';
import {useEffect,useRef,useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';

type Quote={model:string;estimate:number;inputRate:string;outputRate:string;materials:number};
export function useStudentAIQuote(){
 const [quote,setQuote]=useState<Quote|null>(null);
 const pending=useRef<{finish:(value:boolean)=>void}|null>(null);
 function finish(value:boolean){pending.current?.finish(value)}
 const dialog=useDialogKeyboard(!!quote,()=>finish(false));
 useEffect(()=>()=>{pending.current?.finish(false)},[]);
 function request(value:Quote,signal:AbortSignal):Promise<boolean>{
  if(signal.aborted||pending.current)return Promise.resolve(false);
  return new Promise(resolve=>{
   const abort=()=>complete(false);
   const complete=(accepted:boolean)=>{
    signal.removeEventListener('abort',abort);pending.current=null;setQuote(null);resolve(accepted);
   };
   pending.current={finish:complete};signal.addEventListener('abort',abort,{once:true});setQuote(value);
  });
 }
 const quoteDialog=quote?<div className="overlay" onClick={()=>finish(false)}><div ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label="确认 AI 答疑费用" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><h2>确认 AI 答疑</h2><button aria-label="关闭费用确认" onClick={()=>finish(false)}>×</button></div>
  <p>将使用 <strong>{quote.model}</strong> 结合课程问答及资料生成解释。</p>
  <p>参考预估 <strong>{quote.estimate.toFixed(4)} 积分</strong>，最终按实际 Token 结算。</p>
  <p className="muted">输入 {quote.inputRate} / 输出 {quote.outputRate} 积分每 1000 Token。问题和从已选 {quote.materials} 份资料中检索到的相关片段将发送至配置的模型服务。</p>
  <div className="modal-actions"><button data-dialog-initial-focus onClick={()=>finish(false)}>取消</button><button className="primary" onClick={()=>finish(true)}>确认生成</button></div>
 </div></div>:null;
 return {request,quoteDialog};
}

export function StudentAIControls({store,user,courseId,scene,preference,onPreference,sending,onStop,shared,checking,onRefresh}:{store:Store;user:User;courseId:number;scene:string;preference:'auto'|'local';onPreference:(v:'auto'|'local')=>void;sending:boolean;onStop:()=>void;shared:CourseAIConfig|null;checking:boolean;onRefresh:()=>void}){
 const route=resolveModelRoute(store,user,scene as '课堂答疑',courseId,true),model=selectedStudentModel(store,user,scene as '课堂答疑',courseId,shared);
 const ready=!!model&&studentModelReady(model,shared);
 return <div className="study-scene-bar">
  <label>答疑方式 <select aria-label="答疑方式" value={preference} disabled={sending} onChange={e=>onPreference(e.target.value as 'auto'|'local')}>
   <option value="auto">AI 智能答疑</option><option value="local">本地查阅</option>
  </select></label>
  <small role="status">{preference==='local'?'查阅已发布问答及课程原文，不调用模型。':ready?'优先使用标准问答，其他问题由 '+model?.name+' 结合资料解释并按 Token 计费。':route.error||'课程 AI 服务尚未启用或连接失败，暂用本地查阅。'}</small>
  {preference==='auto'&&model&&!ready&&<button type="button" disabled={checking||sending} onClick={onRefresh}>{checking?'正在检查…':'重新检查 AI 服务'}</button>}
  {sending&&<><button onClick={onStop}>停止等待</button><small>服务端可能已完成调用并结算，请在积分用量中核对。</small></>}
 </div>;
}

export function StudentAICitations({chat,store,user,onDocument}:{chat:CourseChat;store:Store;user:User;onDocument:(material:string,label:string)=>void}){
 if(!chat.aiSources&&!chat.modelUsage)return null;
 const actor=activeUser(store,user.id),authorized=!!actor&&courseIds(store,actor).includes(chat.courseId);
 const course=authorized?store.courses.find(c=>c.id===chat.courseId):undefined;
 return <div className="course-citation">
  {chat.aiSources?.map((source,i)=>{
   if(source.kind==='qa'){
    const row=course&&courseQAForCourse(store,course.id).find(q=>q.id===source.id&&q.enabled);
    const version=row&&[row,...row.history].find(q=>q.version===source.version&&q.enabled);
    return version?<details key={i}><summary>来源 · 课程问答库 · V{source.version} · {version.question}</summary><p>{version.answer}</p></details>:
     <small className="muted" key={i}>课程问答来源已停用或无权查看 · V{source.version}</small>;
   }
   const available=course?.materials.includes(source.hit.material)&&course.materialAssets?.[source.hit.material]?.id===source.hit.assetId;
   return available?<button type="button" className="wb-citation" key={i} onClick={()=>onDocument(source.hit.material,source.hit.label)}>来源 · {source.hit.material} · {source.hit.label}</button>:
    <small className="muted" key={i}>课程资料原版本已变更或无权预览 · {source.hit.label}</small>;
  })}
  {chat.modelUsage&&<small>模型 {chat.modelUsage.model} · 输入 {chat.modelUsage.inputTokens} / 输出 {chat.modelUsage.outputTokens} Token · {chat.modelUsage.points.toFixed(4)} 积分</small>}
 </div>;
}
