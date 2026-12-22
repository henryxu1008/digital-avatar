import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {generalChats,generalRoute,completeGeneralTurn,generalContext} from './general-conversation';
import {requestModelConnection} from './model-connection';
import {courseAIAvailable,courseAIGateway} from './course-ai-gateway';
import type {CourseAIConfig} from './course-ai-gateway';
import {studentModelReady} from './student-ai-client';
import {automaticTextModels} from './smart-model-routing';
import {routingFor} from './model-routing';
import type {GrsaiResult} from './grsai-client';
import {ComposerTools} from './composer-tools';
import {AttachmentView,PendingAttachment,attachmentIssue,storeChatAttachment,removeChatAttachment} from './chat-attachments';
import {isImageAttachment,readModelImage,modelImageIssue} from './model-image-input';
import {runtimeValues} from './runtime-settings';
import {contentBlocked} from './content-safety';
import {authorizeToken} from './token-accounting';
import {canReadCourseAttachment,readCourseAttachment} from './course-chat-attachment';
import {ArrowDown} from 'lucide-react';

export function GeneralConversationPane({store,user,setStore,id,preferredModelId,onBusyChange,onCreated,draft,setDraft,file,setFile,listening,setListening,focusOnMount=false}:{
 store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;id?:string;preferredModelId?:number;
 onBusyChange:(busy:boolean)=>void;onCreated:(id:string)=>void;
 draft:string;setDraft:(s:string)=>void;file:File|null;setFile:(f:File|null)=>void;listening:boolean;setListening:(v:boolean)=>void;focusOnMount?:boolean;
}){
 const chat=generalChats(store,user).find(c=>c.id===id);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [showLatest,setShowLatest]=useState(false);
 const latest=useRef(store);latest.current=store;
 const controller=useRef<AbortController|null>(null),running=useRef(false);
 const limit=runtimeValues(store.runtimeConfig).attachmentLimitMB;
 useEffect(()=>{onBusyChange(busy);return()=>onBusyChange(false)},[busy,onBusyChange]);
 useEffect(()=>()=>controller.current?.abort(),[]);
 const log=useRef<HTMLDivElement>(null);
 const composer=useRef<HTMLTextAreaElement>(null);
 useEffect(()=>{if(focusOnMount)composer.current?.focus()},[focusOnMount]);
 const latestMessage=()=>{if(log.current){log.current.scrollTop=log.current.scrollHeight;setShowLatest(false)}};
 useEffect(()=>{latestMessage()},[chat?.messages.length,busy]);
 async function send(){
  if(running.current||listening||!draft.trim()&&!file)return;
  const issue=file&&(attachmentIssue(file,limit)||modelImageIssue(file)||(!isImageAttachment(file)&&!canReadCourseAttachment(file.name)?'请选择支持的图片或文档。':undefined));
  if(issue){setError(issue);return}
  const text=draft.trim()||(file?(isImageAttachment(file)?'请描述这张图片。':'请总结附件。'):'');
  if(contentBlocked(store,text,'对话输入')){setError('消息未通过内容安全规则，请调整后重试。');return}
  const imageRequested=isImageAttachment(file);
  let selected=generalRoute(store,user,text,imageRequested,preferredModelId);
  if(!selected){setError('暂无符合本轮能力、权限及积分费率要求的模型，请联系管理员。');return}
  if(!(store.personal[user.id]?.points>0)){setError('可用积分不足。');return}
  running.current=true;setBusy(true);setError('');
  const abort=new AbortController();controller.current=abort;
  let attachment:Awaited<ReturnType<typeof storeChatAttachment>>|undefined;
  try{
   let shared:CourseAIConfig|undefined;
   // Local development can call a local model directly. Shared cloud models use the gateway.
   if(!(import.meta.env.DEV&&selected.local)){
    const available=await courseAIAvailable(abort.signal),policy=routingFor(store);
    const candidates=preferredModelId===undefined&&policy.automaticRouting
     ?automaticTextModels(store,'general',false,true,policy.smartRouting?.preferLowCost??true).map(m=>generalRoute(store,user,text,imageRequested,m.id)).filter((r):r is NonNullable<typeof r>=>!!r)
     :[selected];
    for(const candidate of candidates){const config=available.configs.find(c=>studentModelReady(candidate.model,c));
     if(config){selected=candidate;shared=config;break}}
    if(!shared)throw Error('平台模型尚未同步到服务端，请联系管理员检查网关及供应商密钥保存状态。');
    if(imageRequested)throw Error('当前共享网关暂不支持图片输入，请使用文本或联系管理员。');
   }
   const {model,connection}=selected;
   const authorization=authorizeToken(store,user,model.id,'通用对话','个人');
   if(!authorization)throw Error('当前模型或可用积分无法授权本轮调用。');
   let documentText:string|undefined;
   if(file&&!isImageAttachment(file)){
    const sections=await readCourseAttachment(file);
    const body=sections.map(s=>s.label+'\n'+s.text).join('\n\n').trim();
    if(!sections.some(s=>s.text.trim()))throw Error('未提取到文档正文，请检查文件或先识别扫描文字。');
    if(contentBlocked(latest.current,body,'对话输入'))throw Error('附件正文未通过内容安全规则。');
    if(body.length>12000&&!window.confirm('文档较长，本轮仅发送前 12000 字。是否继续？'))return;
    documentText=body.slice(0,12000);
   }
   const messages=generalContext(chat,text,documentText,file?.name);
   const image=file&&isImageAttachment(file)?await readModelImage(file):undefined;
   const result=shared?await courseAIGateway<GrsaiResult>('general-ai-chat',{modelId:model.id,revision:shared.revision,id:authorization.id,messages},abort.signal):
    await requestModelConnection(connection,model.name,'',messages,abort.signal,true,image);
   if(file)attachment=await storeChatAttachment(file,limit);
   if(abort.signal.aborted)throw Error('已停止等待。');
   const current=latest.current,updated=generalRoute(current,user,text,!!image,preferredModelId??model.id);
   if(!updated||updated.model.id!==model.id||updated.model.name!==model.name||JSON.stringify(updated.connection)!==JSON.stringify(connection))throw Error('模型配置或授权已变更，请重新发送。');
   const completed=completeGeneralTurn(current,user,id,model.id,text,result,attachment,preferredModelId??model.id,authorization,documentText);
   if(!completed)throw Error('本轮无法结算，请检查积分、模型费率和内容安全规则。');
   latest.current=completed.store;setStore(completed.store);setDraft('');setFile(null);onCreated(completed.id);
  }catch(e){if(attachment)await removeChatAttachment(attachment.id);setError(abort.signal.aborted?'已停止等待，服务可能已处理请求。':e instanceof Error?e.message:'发送失败。')}
  finally{running.current=false;controller.current=null;setBusy(false)}
 }
 return <div className="chat-new-workspace">
  <div ref={log} className="chat-new-history market-chat-log" role="log" aria-label="聊天记录" tabIndex={0} onScroll={()=>{const el=log.current;if(el)setShowLatest(el.scrollHeight-el.scrollTop-el.clientHeight>96)}}>
   {chat?.messages.map(m=><div key={m.id} className={'market-message '+(m.role==='user'?'from-user':'')}><div className="market-bubble">{m.text}{m.attachment&&<AttachmentView attachment={m.attachment}/>}</div>{m.usageId&&(()=>{const usage=store.tokenUsage?.find(x=>x.id===m.usageId);return usage&&<small className="muted">输入 {usage.inputTokens} / 输出 {usage.outputTokens} Token · {usage.points.toFixed(4)} 积分</small>})()}</div>)}
   {!chat&&<p className="home-chat-empty">输入问题，平台将自动匹配可用模型。</p>}
  </div>
  {showLatest&&<button type="button" className="market-jump-latest" onClick={latestMessage}><ArrowDown size={14}/> 回到最新消息</button>}
  {chat?.archivedAt?<p className="muted">会话已归档，恢复后可继续发送。</p>:<form className="chat-new-compose" onSubmit={e=>{e.preventDefault();void send()}}>
   <textarea ref={composer} aria-label="会话消息" maxLength={2000} disabled={busy} value={draft} onChange={e=>{setError('');setDraft(e.target.value)}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}} placeholder="输入你的问题…"/>
   {file&&<PendingAttachment file={file} disabled={busy} onRemove={()=>setFile(null)}/>}
   <div className="chat-new-toolbar"><ComposerTools compact attachmentLimitMB={limit} disabled={busy} accept=".png,.jpg,.jpeg,.webp,.pdf,.docx,.pptx,.xlsx,.csv,.txt,.md" helpText="支持图片和可解析文档。图片仅用于当前轮，文档最多发送前 12000 字。历史上下文长度有限。" onListeningChange={setListening} onFile={f=>{if(!file||window.confirm('替换当前待发送附件？')){setError('');setFile(f)}}} onInsert={v=>{const next=draft+(draft.trim()?'\n':'')+v;if(next.length>2000)return false;setDraft(next);return true}}/>
   {busy?<button type="button" onClick={()=>controller.current?.abort()}>停止等待</button>:<button type="submit" className="primary" disabled={listening||!draft.trim()&&!file}>发送 <span aria-hidden="true">↗</span></button>}</div>
   {busy&&<p role="status" className="muted">正在生成回复，请稍候…</p>}
   {error&&<p role="alert">{error}</p>}
  </form>}
 </div>
}
