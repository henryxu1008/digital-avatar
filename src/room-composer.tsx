import {AttachmentView,PendingAttachment,storeChatAttachment,removeChatAttachment,attachmentIssue} from './chat-attachments';
import {runtimeValues} from './runtime-settings';
import {ComposerTools} from './composer-tools';
import {useEffect,useState,useRef} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {DiscoverAgent} from './agent-directory';
import type {RoomMessage} from './discussion-rooms';
import {sendRoomMessage} from './discussion-rooms';
import {sendRoomServiceMessage} from './room-service';
import {marketEntries,serviceTurnEstimate,serviceSendIssue} from './market-conversations';
import {contentBlocked} from './content-safety';
import {spendablePoints} from './wallet-allocation';

export function RoomComposer({store,user,platform,setStore,roomId,drafts}:{store:Store;user:User;platform:DiscoverAgent[];setStore:Dispatch<SetStateAction<Store>>;roomId:string;drafts?:Map<string,{text:string;key:string;file?:File}>}){
 const [pendingFile,setPendingFile]=useState<File|null>(()=>drafts?.get(roomId)?.file||null),[sending,setSending]=useState(false),[listening,setListening]=useState(false);const sendingRef=useRef(false);
 const latestStore=useRef(store);latestStore.current=store;
 const [text,setText]=useState(()=>drafts?.get(roomId)?.text||''),[key,setKey]=useState(()=>drafts?.get(roomId)?.key||''),[error,setError]=useState('');
 useEffect(()=>{if(!drafts)return;if(text||key||pendingFile)drafts.set(roomId,{text,key,file:pendingFile||undefined});else drafts.delete(roomId)},[drafts,roomId,text,key,pendingFile]);
 const allEntries=marketEntries(store,platform),entries=allEntries.filter(e=>e.products[0]?.policy?.pricingMode!=='model'),entry=entries.find(e=>e.key===key);
 const attachmentLimitMB=runtimeValues(store.runtimeConfig).attachmentLimitMB,attachmentError=pendingFile?attachmentIssue(pendingFile,attachmentLimitMB):undefined;
 const quote=entry&&text.trim()?serviceTurnEstimate(store,entry,user.id,text.trim()):undefined;
 const available=Math.min(store.personal[user.id]?.points||0,spendablePoints(store.personal[user.id]?.ledger||[]));
 async function send(){
  if(sendingRef.current||listening)return;if(attachmentError){setError(attachmentError);return}const message=text.trim()||(pendingFile?"附件："+pendingFile.name:"");if(!message)return;
  const issue=key?serviceSendIssue(store,{userId:user.id},platform,key,message):contentBlocked(store,message,'对话输入')?'消息未通过内容安全规则，请调整后重试。':undefined;
  if(issue){setError(issue);return}
  sendingRef.current=true;setSending(true);let attachment;
  try{if(pendingFile)attachment=await storeChatAttachment(pendingFile,runtimeValues(latestStore.current.runtimeConfig).attachmentLimitMB);
  const current=latestStore.current,next=key?sendRoomServiceMessage(current,user,platform,roomId,message,key,attachment):sendRoomMessage(current,user,platform,roomId,message,[],attachment);
  if(next===current&&attachment)await removeChatAttachment(attachment.id);
  if(next===current){setError('发送失败，请检查群聊权限、商品状态、内容及积分余额。');return}
  setStore(next);setText('');setKey('');setError('');setPendingFile(null);
  }catch(e){setError(e instanceof Error?e.message:'附件保存失败。')}finally{sendingRef.current=false;setSending(false)}
 }
 return <form className="discussion-composer room-composer" onSubmit={e=>{e.preventDefault();send()}}>
 <label className="field">调用商品（可选）<select aria-label="群聊调用商品" disabled={sending} value={key} onChange={e=>{setKey(e.target.value);setError('')}}><option value="">仅发送群消息</option>{entries.map(p=><option key={p.key} value={p.key}>{p.name} · {p.providerName||p.kind}</option>)}</select></label>
 {entries.length<allEntries.length&&<small className="muted">按模型计费的商品请在会话工作区调用。</small>}
 <textarea aria-label="群聊消息" maxLength={2000} disabled={sending} value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();send()}}} placeholder={entry?'输入希望商品回答的问题…':'输入群聊消息…'}/>
 <ComposerTools attachmentLimitMB={attachmentLimitMB} disabled={sending} onListeningChange={setListening} onFile={f=>{if(!pendingFile||window.confirm("替换当前待发送附件？"))setPendingFile(f)}} onInsert={value=>{const next=text+(text.trim()?"\n":"")+value;if(next.length>2000)return false;setText(next);return true}}/>
 {pendingFile&&<PendingAttachment file={pendingFile} disabled={sending} onRemove={()=>setPendingFile(null)}/>}
 {attachmentError&&<p role="alert">{attachmentError}</p>}
 <div className="discussion-send-row"><small className="muted">{entry?`问题和回复对群成员可见 · 由你支付积分${quote?' · 预计 '+quote.points.toFixed(4)+' 积分':''} · 共享可用 ${available.toFixed(4)}`:'群消息对成员可见 · Ctrl / Command + Enter 发送'}</small><button className="primary" disabled={sending||listening||!!attachmentError||(!text.trim()&&!pendingFile)||!!key&&!entry||!!quote&&quote.points>available}>{entry?'扣费并发送':'发送'}</button></div>
 {quote&&quote.points>available&&<p role="alert">共享积分不足，请先补充积分或取消调用商品。</p>}{error&&<p role="alert">{error}</p>}
 {key&&!entry&&<p role="alert">所选商品已不可用。请选择其他商品或选择仅发送群消息。</p>}
 </form>
}
export function RoomServiceReply({message}:{message:RoomMessage}){
 const r=message.serviceReply;if(!r)return null;
 return <div className="room-service-reply"><small>{r.name} · 本轮扣除 {r.points.toFixed(4)} 积分</small><div>{r.text}</div></div>
}
