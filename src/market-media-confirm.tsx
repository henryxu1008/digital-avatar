import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store} from './identity';
import type {MarketPrincipal} from './market-conversations';
import type {DiscoverAgent} from './agent-directory';
import type {MediaTask} from './media-billing';
import {mediaTaskLabels,mediaUnits} from './media-billing';
import {marketMediaInput,marketMediaQuote,settleMarketMedia} from './market-media';
import {generateMedia} from './media-client';
import {managedQwenSpeech} from './qwen-speech-client';
import {mediaDuration} from './media-duration';
import {storeChatAttachment,removeChatAttachment} from './chat-attachments';
import {creditsChanged,remoteAccountCredits} from './account-credits-client';
import {pendingChatRequest} from './course-ai-gateway';

export function MarketMediaConfirm({store,setStore,platform,principal,entryKey,sessionId,task,text,onCancel,onDone}:{store:Store;setStore:Dispatch<SetStateAction<Store>>;platform:DiscoverAgent[];principal:MarketPrincipal;entryKey:string;sessionId?:string;task:MediaTask;text:string;onCancel:()=>void;onDone:()=>void}){
 const [units,setUnits]=useState(5),[key,setKey]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const controller=useRef<AbortController|null>(null),latest=useRef(store);latest.current=store;
 const quantity=task==='image-generation'?1:units;
 const quote=marketMediaQuote(store,principal,platform,entryKey,task,quantity,text,sessionId,remoteAccountCredits);
 const tokenSpeech=quote.model?.mediaBilling?.protocol==='qwen-audio-tts';
 useEffect(()=>()=>controller.current?.abort(),[]);
 useEffect(()=>{setKey('');setConsent(false)},[quote.signature]);
 async function generate(){
  if(!quote.model?.mediaBilling||!quote.signature||!consent||controller.current||!tokenSpeech&&quote.model.mediaBilling.scope==='external'&&!key.trim())return;
  const abort=new AbortController();controller.current=abort;setBusy(true);setError('');
  let attachment;
  try{
   const pending=tokenSpeech&&remoteAccountCredits?await pendingChatRequest(quote.buyer,'managed-qwen-speech',
    {signature:quote.signature,sessionId},crypto.randomUUID(),true):undefined;
   const id=pending?.id??crypto.randomUUID();
   const managed=tokenSpeech?await managedQwenSpeech(quote.model.id,marketMediaInput(text),abort.signal,id):undefined;
   const result=managed||await generateMedia(quote.model.mediaBilling,quote.model.name,task,marketMediaInput(text),quantity,key,abort.signal);
   const actual=managed?1:await mediaDuration(result.blob,task,abort.signal);
   if(abort.signal.aborted||actual>quantity||result.units!==undefined&&result.units!==actual)throw Error('媒体时长无效或已停止。');
   attachment=await storeChatAttachment(new File([result.blob],'生成结果-'+crypto.randomUUID()+'.'+result.extension,{type:result.blob.type}));
   if(abort.signal.aborted)throw Error('已停止等待。');
   const current=latest.current,next=settleMarketMedia(current,principal,platform,entryKey,task,quantity,actual,text,sessionId,quote.signature,attachment,id,managed,!!pending);
   if(next===current)throw Error('权限、配置或积分已变更。');
   setStore(next);pending?.complete();onDone();
  }catch(e){
   if(attachment)await removeChatAttachment(attachment.id).catch(()=>{});
   setError((abort.signal.aborted?'已停止等待。':e instanceof Error?e.message:'生成失败。')+(tokenSpeech?' 请核对积分流水和供应商费用。':' 本轮未扣平台积分，供应商仍可能收费。'));
  }finally{controller.current=null;setBusy(false);setConsent(false);if(tokenSpeech)creditsChanged()}
 }
 return <section className="table-wrap" aria-label="媒体生成确认">
  <h3>确认{mediaTaskLabels[task]}</h3>
  <p className="muted">平台自动匹配服务。确认后发送当前消息并按实际用量扣除积分。</p>
  {task!=='image-generation'&&!tokenSpeech&&<label className="field">最长时长（秒）<input type="number" min={1} max={120} value={units||''} disabled={busy} onChange={e=>{setUnits(+e.target.value);setConsent(false)}}/></label>}
  {quote.error?<p role="status">{quote.error}</p>:<><p>{tokenSpeech?'按实际输入和输出 Token 结算 · 预留约 ':'预计最高 '}{quote.points?.toFixed(4)} 积分{!tokenSpeech&&' · '+quote.rate+' 积分 / '+mediaUnits[task]}</p>
   {!tokenSpeech&&quote.model?.mediaBilling?.scope==='external'&&<><small className="muted">本次内容将发送至平台匹配的外部服务。当前演示环境需要临时密钥，密钥不会保存。</small><label className="field">演示环境临时 API Key<input type="password" autoComplete="off" value={key} disabled={busy} onChange={e=>{setKey(e.target.value);setConsent(false)}}/></label></>}
   <label className="source"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/>同意发送内容并按实际用量扣除积分</label></>}
  <small className="muted">停止等待或结算失败时，供应商仍可能产生费用。</small>
  <div className="actions">{busy?<button type="button" onClick={()=>controller.current?.abort()}>停止等待</button>:<>
   <button type="button" onClick={onCancel}>返回修改</button>
   <button type="button" className="primary" disabled={!quote.model||!consent||!tokenSpeech&&quote.model.mediaBilling?.scope==='external'&&!key.trim()} onClick={()=>void generate()}>确认生成并扣费</button></>}</div>
  {error&&<p role="alert">{error}</p>}
 </section>;
}
