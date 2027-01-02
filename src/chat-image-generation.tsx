import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {ChatAttachment} from './chat-attachments';
import {storeChatAttachment,removeChatAttachment} from './chat-attachments';
import {providerKey} from './provider-catalog';
import {mediaRouteModel} from './capability-routing';
import {mediaAccessIssue,mediaPoints,mediaSpendIssue,mediaSignature,settleMedia,recordManagedMedia} from './media-billing';
import {courseIds} from './identity';
import {generateMedia} from './media-client';
import {isManagedBailianMedia,managedBailianMedia} from './bailian-media-client';
import {mediaDuration} from './media-duration';
import {pendingChatRequest} from './course-ai-gateway';
import {schoolSession} from './school-session';
import {creditsChanged,remoteAccountCredits} from './account-credits-client';
import './chat-image-generation.css';

type ImageProps={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;prompt:string;billingPrompt?:string;courseId?:number;
 onCancel:()=>void;onGenerated:(attachment:ChatAttachment,settledStore:Store)=>void|Promise<void>};
export function ChatImageGeneration(props:ImageProps){
 // This legacy/demo widget writes IndexedDB and may call a local endpoint.
 // Never even mount it in a campus session (including pending session reload).
 if(props.store.school||schoolSession)return <div className="chat-image-generation-inline" role="alert"><span>课堂生图尚未接入学校授权和课程产物记录。请使用普通私聊中的「生成图片」。</span><button type="button" onClick={props.onCancel}>关闭</button></div>;
 return <DemoImageGeneration {...props}/>;
}
function DemoImageGeneration({store,user,prompt,billingPrompt=prompt,courseId,onCancel,onGenerated}:ImageProps){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[uncertain,setUncertain]=useState(false);
 const latest=useRef(store),controller=useRef<AbortController|null>(null),started=useRef(false);latest.current=store;
 const model=mediaRouteModel(store,'image-generation',user.role),billing=model?.mediaBilling,managed=!!model&&isManagedBailianMedia(model,'image-generation');
 const effectiveKey=managed?'':providerKey(user.id,model,true),cost=model&&billing?.rates['image-generation']?mediaPoints(billing.rates['image-generation'],1):undefined;
 const issue=mediaAccessIssue(store,user.id)||(courseId!==undefined&&(!courseIds(store,user).includes(courseId)?'当前课程授权已失效。':undefined))||(!model||!billing?'当前没有可用的图片生成服务，请联系管理员检查模型配置和开放范围。':mediaSpendIssue(store,user.id,model,'image-generation',1,billingPrompt,managed&&remoteAccountCredits));
 async function generate(){
  if(controller.current||uncertain)return;
  if(issue){setError(issue);return}
  if(!model||!billing)return;
  if(billing.scope==='external'&&!managed&&!effectiveKey.trim()){
   setError('图片服务密钥不可用，请联系管理员检查服务端配置。');return;
  }
  const abort=new AbortController();controller.current=abort;setBusy(true);setError('');let attachment:ChatAttachment|undefined,dispatched=false;
  try{
   const signature=mediaSignature(model),requestId=crypto.randomUUID();
   const pending=managed?await pendingChatRequest(user.id,'managed-bailian-image',{prompt:billingPrompt,signature,courseId},requestId,true):undefined;
   const id=pending?.id??requestId;
   abort.signal.throwIfAborted();dispatched=true;
   const result=managed?await managedBailianMedia(model.id,'image-generation',billingPrompt,1,abort.signal,id,courseId,courseId===undefined?undefined:courseIds(store,user)):await generateMedia(billing,model.name,'image-generation',billingPrompt,1,effectiveKey,abort.signal);
   const actual=managed?1:await mediaDuration(result.blob,'image-generation',abort.signal);
   if(abort.signal.aborted||actual!==1||result.units!==undefined&&result.units!==1)throw Error('图片生成结果无效或已停止等待。');
   attachment=await storeChatAttachment(new File([result.blob],'课程图片.'+result.extension,{type:result.blob.type}));
   const current=latest.current,live=current.models.find(item=>item.id===model.id);
   if(!live||!live.enabled||mediaSignature(live)!==signature||current.school||mediaSpendIssue(current,user.id,live,'image-generation',1,billingPrompt,managed&&remoteAccountCredits))throw Error('媒体授权或单价已经改变，请核对原结果。');
   const rate=billing.rates['image-generation']!;
   if(managed&&(!('points' in result)||result.points!==mediaPoints(rate,1)))throw Error('服务回执与单张图片费率不一致，请核对原任务。');
   const next=managed&&'points' in result?recordManagedMedia(current,{id,userId:user.id,provider:model.provider,modelId:model.id,modelName:model.name,task:'image-generation',units:1,rate,points:Number(result.points),time:new Date().toISOString(),attachment,...(courseId!==undefined?{courseId}:{})},remoteAccountCredits):
    settleMedia(current,user.id,model.id,'image-generation',1,actual,billingPrompt,signature,attachment,id,courseId);
   if(next===current)throw Error('图片已返回，但权限、模型配置或积分结算状态发生变化；本次未保存。');
   await onGenerated(attachment,next);pending?.complete();onCancel();
  }catch(reason){if(dispatched)setUncertain(true);if(attachment)await removeChatAttachment(attachment.id).catch(()=>{});setError((reason instanceof Error?reason.message:'图片生成失败。')+' 请核对模型设置和供应商费用后重试。')}
  finally{controller.current=null;setBusy(false);if(managed)creditsChanged()}
 }
 useEffect(()=>{
  // StrictMode's development effect probe must not dispatch a paid request.
  const start=setTimeout(()=>{if(!started.current){started.current=true;void generate()}},0);
  return ()=>{clearTimeout(start);controller.current?.abort()};
 },[]);
 return <div className="chat-image-generation-inline" role={error?'alert':'status'} aria-live="polite">
  <span className={'chat-image-generation-inline-icon'+(busy?' is-loading':'')}>{error?'!':'✦'}</span>
  <div className="chat-image-generation-inline-copy"><b>{busy?'正在生成学习图片…':error?'图片生成失败':'准备生成学习图片'}</b><small>{error||`${model?.provider||'图片模型'} · ${cost?.toFixed(4)||'—'} 积分 / 张 · 图片将加入当前会话`}</small><small className="chat-image-generation-inline-prompt">{prompt}</small></div>
  {error&&!uncertain&&<button type="button" disabled={busy} onClick={()=>void generate()}>重试</button>}
  <button type="button" disabled={busy} onClick={onCancel}>取消</button>
 </div>;
}
