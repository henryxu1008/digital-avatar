import {providerKey} from './provider-catalog';
import {AttachmentView,PendingAttachment,storeChatAttachment,removeChatAttachment,attachmentIssue} from './chat-attachments';
import {runtimeValues} from './runtime-settings';
import {ComposerTools} from './composer-tools';
import {useEffect,useState,useRef} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import type {RoomMessage} from './discussion-rooms';
import {sendRoomMessage,roomsFor} from './discussion-rooms';
import {sendRoomServiceMessage} from './room-service';
import {marketEntries,serviceTurnEstimate,serviceSendIssue} from './market-conversations';
import {contentBlocked} from './content-safety';
import {spendablePoints} from './wallet-allocation';
import {grsaiMarketModels,grsaiMarketMessages} from './grsai-market';
import {modelConnection,isLocalConnection,configuredModel,requestModelConnection} from './model-connection';
import {modelPointRates,effectivePointRates} from './model-point-pricing';
import {usesModelRates} from './service-policy';
import {retailPointRates} from './creator-pricing';

export function RoomComposer({store,user,platform,setStore,roomId,drafts,preferredModelId,onBusyChange}:{store:Store;user:User;platform:DiscoverAgent[];setStore:Dispatch<SetStateAction<Store>>;roomId:string;preferredModelId?:number;onBusyChange?:(busy:boolean)=>void;drafts?:Map<string,{text:string;key:string;file?:File}>}){
 const [pendingFile,setPendingFile]=useState<File|null>(()=>drafts?.get(roomId)?.file||null),[sending,setSending]=useState(false),[listening,setListening]=useState(false);const sendingRef=useRef(false),abortRef=useRef<AbortController|null>(null);
 useEffect(()=>{onBusyChange?.(sending);return()=>onBusyChange?.(false)},[sending,onBusyChange]);
 useEffect(()=>()=>{abortRef.current?.abort()},[]);
 const latestStore=useRef(store);latestStore.current=store;
 const [text,setText]=useState(()=>drafts?.get(roomId)?.text||''),[key,setKey]=useState(()=>drafts?.get(roomId)?.key||''),[error,setError]=useState('');
 useEffect(()=>{if(!drafts)return;if(text||key||pendingFile)drafts.set(roomId,{text,key,file:pendingFile||undefined});else drafts.delete(roomId)},[drafts,roomId,text,key,pendingFile]);
 const room=roomsFor(store,user,platform).find(r=>r.id===roomId);
 const allEntries=marketEntries(store,platform),entries=allEntries.filter(e=>room?.productKeys?room.productKeys.includes(e.key):true),entry=entries.find(e=>e.key===key);
 const [credential,setCredential]=useState({fingerprint:'',value:''});
 const model=entry?grsaiMarketModels(store,{userId:user.id},entry,'课堂答疑',{text,hasImage:false},preferredModelId)[0]:undefined;
 const connection=model&&modelConnection(model),realMode=!!entry&&(preferredModelId!==undefined||usesModelRates(entry.products[0]?.policy)||store.models.some(m=>m.enabled&&configuredModel(m)));
 const fingerprint=JSON.stringify([model?.id,model?.name,connection]),manualKey=credential.fingerprint===fingerprint?credential.value:'',apiKey=manualKey||providerKey(user.id,model);
 const attachmentLimitMB=runtimeValues(store.runtimeConfig).attachmentLimitMB,attachmentError=pendingFile?attachmentIssue(pendingFile,attachmentLimitMB):undefined;
 const modelPricing=usesModelRates(entry?.products[0]?.policy);
 const policy=entry?.products[0]?.policy,baseRates=policy?effectivePointRates(store,policy,model?.id):undefined;
 const rates=policy&&baseRates?retailPointRates(policy,baseRates):undefined;
 const quote=entry&&text.trim()?serviceTurnEstimate(store,entry,user.id,text.trim(),undefined,'课堂答疑',undefined,realMode?model?.id:undefined,undefined,modelPricing):undefined;
 const available=Math.min(store.personal[user.id]?.points||0,spendablePoints(store.personal[user.id]?.ledger||[]));
 async function send(){
  if(sendingRef.current||listening)return;if(attachmentError){setError(attachmentError);return}const message=text.trim()||(pendingFile?"附件："+pendingFile.name:"");if(!message)return;
  const issue=key?serviceSendIssue(store,{userId:user.id},platform,key,message,undefined,'课堂答疑',undefined,realMode?model?.id:undefined,modelPricing):contentBlocked(store,message,'对话输入')?'消息未通过内容安全规则，请调整后重试。':undefined;
  if(issue){setError(issue);return}
  if(key&&realMode&&(!model||!connection||!isLocalConnection(connection)&&!apiKey.trim())){setError('平台模型不可用，或演示环境缺少临时 API Key。');return}
  sendingRef.current=true;setSending(true);let attachment;const controller=new AbortController();abortRef.current=controller;
  try{let external;
   if(key&&realMode&&entry&&model&&connection){
    const result=await requestModelConnection(connection,model.name,apiKey,grsaiMarketMessages(store,entry,user.id,message,'课堂答疑',undefined,undefined,undefined,model.id),controller.signal,true);
    external={...result,provider:model.provider,pricingModelId:model.id,...(modelPricing?{pointRates:modelPointRates(store,model.id)}:{})};
    const latest=latestStore.current,updated=marketEntries(latest,platform).find(e=>e.key===key),allowed=updated&&grsaiMarketModels(latest,{userId:user.id},updated,'课堂答疑',{text:message,hasImage:false},preferredModelId)[0];
    if(!allowed||allowed.id!==model.id||allowed.name!==model.name||JSON.stringify(modelConnection(allowed))!==JSON.stringify(connection)||updated?.products[0]?.updatedAt!==entry.products[0]?.updatedAt){setError('服务或模型配置已变更，本轮未结算。');return}
   }
   if(pendingFile)attachment=await storeChatAttachment(pendingFile,runtimeValues(latestStore.current.runtimeConfig).attachmentLimitMB);
   if(controller.signal.aborted){if(attachment)await removeChatAttachment(attachment.id);return}
   const current=latestStore.current,next=key?sendRoomServiceMessage(current,user,platform,roomId,message,key,attachment,external):sendRoomMessage(current,user,platform,roomId,message,[],attachment);
  if(next===current&&attachment)await removeChatAttachment(attachment.id);
  if(next===current){setError('发送失败，请检查群聊权限、服务状态、内容及积分余额。');return}
  setStore(next);setText('');setKey('');setError('');setPendingFile(null);
  }catch(e){if(attachment)await removeChatAttachment(attachment.id);setError(controller.signal.aborted?'已停止等待，本轮未结算。服务可能已处理请求。':e instanceof Error?e.message:'发送失败。')}finally{abortRef.current=null;sendingRef.current=false;setSending(false)}
 }
 return <form className="discussion-composer room-composer" onSubmit={e=>{e.preventDefault();send()}}>
 {(entries.length>0||!!key)&&<label className="field">调用服务（可选）<select aria-label="群聊调用服务" disabled={sending} value={key} onChange={e=>{setKey(e.target.value);setError('')}}><option value="">仅发送群消息</option>{key&&!entry&&<option value={key}>服务已不可用</option>}{entries.map(p=><option key={p.key} value={p.key}>{p.name} · {p.providerName||p.kind}</option>)}</select></label>}
 {!entries.length&&!key&&room?.productKeys!==undefined&&room.canManage&&<small className="muted">本组尚未加入可用服务，可在“查看成员”中编辑小组。</small>}
 {key&&realMode&&connection&&!isLocalConnection(connection)&&<label className="field">临时 API Key（演示环境）<input type="password" autoComplete="off" value={manualKey} placeholder={apiKey&&!manualKey?"使用供应商密钥":""} onChange={e=>setCredential({fingerprint,value:e.target.value})} disabled={sending}/></label>}
 {key&&realMode&&!model&&<p role="alert">{preferredModelId!==undefined?'所选模型不适用于当前服务或授权，请在左侧更换模型或选择平台自动选择。':'暂无符合要求的平台模型，请联系管理员。'}</p>}
 <textarea aria-label="群聊消息" maxLength={2000} disabled={sending} value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send()}}} placeholder={entry?'输入希望服务回答的问题…':'输入群聊消息…'}/>
 <ComposerTools compact attachmentLimitMB={attachmentLimitMB} disabled={sending} onListeningChange={setListening} onFile={f=>{if(!pendingFile||window.confirm("替换当前待发送附件？"))setPendingFile(f)}} onInsert={value=>{const next=text+(text.trim()?"\n":"")+value;if(next.length>2000)return false;setText(next);return true}}/>
 {pendingFile&&<PendingAttachment file={pendingFile} disabled={sending} onRemove={()=>setPendingFile(null)}/>}
 {attachmentError&&<p role="alert">{attachmentError}</p>}
 {entry&&<small className="muted">服务仅接收本次输入。附件随群消息共享。{rates&&` 输入 ${rates.inputRate} / 输出 ${rates.outputRate} 积分 / 1000 Token。`}</small>}
 {entry&&!realMode&&<small className="muted">当前为演示回复，平台配置可用模型后将调用模型。</small>}
 <div className="discussion-send-row"><small className="muted">{entry?`问题和回复对群成员可见 · 由你支付积分${quote?' · 预计 '+quote.points.toFixed(4)+' 积分':''} · 共享可用 ${available.toFixed(4)}`:'群消息对成员可见 · Enter 发送，Shift + Enter 换行'}</small>{sending?<button type="button" onClick={()=>abortRef.current?.abort()}>停止等待</button>:<button className="primary" disabled={listening||!!attachmentError||(!text.trim()&&!pendingFile)||!!key&&!entry||!!quote&&quote.points>available}>{entry?'扣费并发送':'发送'}</button>}</div>
 {quote&&quote.points>available&&<p role="alert">共享积分不足，请先补充积分或取消调用服务。</p>}{error&&<p role="alert">{error}</p>}
 {key&&!entry&&<p role="alert">所选服务已不可用。请选择其他服务或选择仅发送群消息。</p>}
 </form>
}
export function RoomServiceReply({message}:{message:RoomMessage}){
 const r=message.serviceReply;if(!r)return null;
 return <div className="room-service-reply"><small>{r.name} · 本轮扣除 {r.points.toFixed(4)} 积分</small><div>{r.text}</div></div>
}
