import {providerKey,serverChat,serverModel} from './provider-catalog';
import {useProviderAccess} from './provider-access';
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
import {requestPublishedMarketChat} from './market-managed-chat';
import {personalMarketPublication} from './personal-market-publication';
import {modelConnection,isLocalConnection,configuredModel,requestModelConnection} from './model-connection';
import {modelPointRates,effectivePointRates} from './model-point-pricing';
import {usesModelRates} from './service-policy';
import {retailPointRates} from './creator-pricing';
import {ProfilePhoto} from './profile-photo-field';
import {ModelTestResponse} from './model-test-response';

type RoomMentionTarget={id:string;name:string;role:string;image?:string;kind:'member'|'agent'|'service';serviceKey?:string;unavailable?:boolean};

export function RoomComposer({store,user,platform,setStore,roomId,drafts,preferredModelId,onBusyChange}:{store:Store;user:User;platform:DiscoverAgent[];setStore:Dispatch<SetStateAction<Store>>;roomId:string;preferredModelId?:number;onBusyChange?:(busy:boolean)=>void;drafts?:Map<string,{text:string;file?:File}>}){
 useProviderAccess(user.id);
 const [pendingFile,setPendingFile]=useState<File|null>(()=>drafts?.get(roomId)?.file||null),[sending,setSending]=useState(false),[listening,setListening]=useState(false),[replyingName,setReplyingName]=useState('');const sendingRef=useRef(false),abortRef=useRef<AbortController|null>(null);
 useEffect(()=>{onBusyChange?.(sending);return()=>onBusyChange?.(false)},[sending,onBusyChange]);
 useEffect(()=>()=>{abortRef.current?.abort()},[]);
 const latestStore=useRef(store);latestStore.current=store;
 const recoveryKey='digital-avatar:pending-room-agent:'+user.id+':'+roomId;
 const recoveryStarted=useRef(false);
 const [recovery,setRecovery]=useState<{route:'published'|'server';requestId:string;messageId:string;message:string;serviceKey:string;serviceInput:string;agentName:string;agentImage?:string;modelId:number;serviceId?:string;serviceVersion:string;messages:{role:'system'|'user'|'assistant';content:string}[];createdAt:number}>();
 const [text,setText]=useState(()=>drafts?.get(roomId)?.text||''),[error,setError]=useState(''),[mentionQuery,setMentionQuery]=useState<string|null>(null);
 const textareaRef=useRef<HTMLTextAreaElement>(null);
 useEffect(()=>{if(!drafts)return;if(text||pendingFile)drafts.set(roomId,{text,file:pendingFile||undefined});else drafts.delete(roomId)},[drafts,roomId,text,pendingFile]);
 const room=roomsFor(store,user,platform).find(r=>r.id===roomId);
 const allEntries=marketEntries(store,platform),entries=allEntries.filter(e=>room?.productKeys?room.productKeys.includes(e.key):true);
 const agentTargets:RoomMentionTarget[]=(room?.agentViews||[]).map(agent=>{const entry=entries.find(e=>agent.ownerId&&agent.avatarId!==undefined?e.ownerId===agent.ownerId&&e.avatarId===agent.avatarId:e.products.some(p=>p.skillId===agent.directoryId||p.skillId===agent.id));return{id:agent.id,name:agent.name,role:'智能体',image:agent.image,kind:'agent',serviceKey:entry?.key,unavailable:!entry}});
 const knownServiceKeys=new Set(agentTargets.map(a=>a.serviceKey).filter((x):x is string=>!!x));
 const serviceTargets:RoomMentionTarget[]=entries.filter(e=>!knownServiceKeys.has(e.key)).map(e=>({id:e.key,name:e.name,role:'小组可用服务',image:e.image,kind:'service',serviceKey:e.key}));
 const mentionTargets:RoomMentionTarget[]=[...(room?.people||[]).filter(p=>p.id!==user.id).map(p=>({id:p.id,name:p.name,role:p.role,kind:'member' as const})),...agentTargets,...serviceTargets];
 const mentionPeople=mentionTargets.filter(p=>mentionQuery===''||p.name.toLocaleLowerCase().includes((mentionQuery||'').toLocaleLowerCase())).slice(0,10);
 const mentionedAgents=[...new Map(mentionTargets.filter(p=>p.kind!=='member'&&text.includes('@'+p.name)).map(p=>[p.id,p])).values()];
 const mentionedAgent=mentionedAgents[0],sendKey=mentionedAgent?.serviceKey||'',entry=entries.find(e=>e.key===sendKey);
 const agentQuestion=mentionedAgent?text.trim().replace('@'+mentionedAgent.name,'').trim():text.trim();
 function discussionPrompt(question:string){
  if(!mentionedAgent)return question;
  const recentMessages=(room?.messages||[]).slice(-30);
  const history=recentMessages.map(m=>{
   const name=store.users.find(u=>u.id===m.senderId)?.name||'成员';
   return `${name}：${m.q}${m.serviceReply?`\n${m.serviceReply.name}：${m.serviceReply.text}`:''}`;
  });
  const start=`你是「${mentionedAgent.name}」，请先阅读小组最近讨论，只围绕当前问题作答。不要重复问候、自我介绍或复述整段讨论。请按清晰层次回答：先给简短结论，再说明关键依据与推理；如讨论或资料不足，最后指出具体缺少什么。使用简洁标题和列表，避免无关扩展；不得编造。\n`;
  const end=`\n\n当前提问：${question}`;
  const budget=Math.max(0,2000-start.length-end.length-8);
  // Keep a compact excerpt from each of the latest 30 messages when possible,
  // instead of letting one long message push older discussion out of context.
  const lineBudget=Math.floor(Math.max(0,budget-Math.max(0,history.length-1))/Math.max(history.length,1));
  const context=lineBudget>=16?history.map(line=>line.length>lineBudget?`${line.slice(0,lineBudget-1)}…`:line).join('\n'):budget>=17?history.slice(-Math.floor((budget+1)/17)).map(line=>line.slice(0,15)+'…').join('\n'):'';
  return `${start}${context?`讨论记录：\n${context}\n`:''}${end}`;
 }
 const serviceInput=discussionPrompt(text.trim());
 const model=entry?grsaiMarketModels(store,{userId:user.id},entry,'课堂答疑',{text:serviceInput,hasImage:false},preferredModelId)[0]:undefined;
 const publishedService=entry?.key.startsWith('service:platform:')&&entry.products[0]?{id:entry.products[0].id,version:entry.products[0].updatedAt}:entry?personalMarketPublication(store,entry)?.service:undefined;
 const connection=model&&modelConnection(model),realMode=!!entry&&(preferredModelId!==undefined||usesModelRates(entry.products[0]?.policy)||store.models.some(m=>m.enabled&&configuredModel(m)));
 const remoteModel=model&&serverModel(user.id,model),apiKey=providerKey(user.id,model);
 const attachmentLimitMB=runtimeValues(store.runtimeConfig).attachmentLimitMB,attachmentError=pendingFile?attachmentIssue(pendingFile,attachmentLimitMB):undefined;
 const modelPricing=usesModelRates(entry?.products[0]?.policy);
 const policy=entry?.products[0]?.policy,baseRates=policy?effectivePointRates(store,policy,model?.id):undefined;
 const rates=policy&&baseRates?retailPointRates(policy,baseRates):undefined;
 const quote=entry&&text.trim()?serviceTurnEstimate(store,entry,user.id,serviceInput,undefined,'课堂答疑',undefined,realMode?model?.id:undefined,undefined,modelPricing,agentQuestion,roomId):undefined;
 const available=Math.min(store.personal[user.id]?.points||0,spendablePoints(store.personal[user.id]?.ledger||[]));
 function insertMention(person:{id:string;name:string}){
  const area=textareaRef.current,cursor=area?.selectionStart??text.length,before=text.slice(0,cursor),at=before.lastIndexOf('@');if(at<0)return;
  const tokenStart=before.lastIndexOf(' ',cursor-1)+1,mentionStart=Math.max(at,tokenStart),after=text.slice(cursor),next=before.slice(0,mentionStart)+'@'+person.name+' '+after,caret=mentionStart+person.name.length+2;
  setText(next);setMentionQuery(null);requestAnimationFrame(()=>{area?.focus();area?.setSelectionRange(caret,caret)});
 }
 function onTextChange(value:string,cursor:number){setText(value);const before=value.slice(0,cursor),match=before.match(/@([^\s@]*)$/);setMentionQuery(match?match[1]:null)}
 async function send(){
  if(sendingRef.current||listening)return;if(attachmentError){setError(attachmentError);return}const message=text.trim()||(pendingFile?"附件："+pendingFile.name:"");if(!message)return;
  if(mentionedAgents.length>1){setError('一条群消息只能@一个智能体，请拆分提问，避免重复调用和扣费。');return}
  if(contentBlocked(store,message,'对话输入')){setError('消息未通过内容安全规则，请调整后重试。');return}
  const mentions=[...(room?.people||[]).filter(p=>p.id!==user.id&&message.includes('@'+p.name)).map(p=>p.id),...(room?.agentViews||[]).filter(a=>message.includes('@'+a.name)).map(a=>a.id)];
  sendingRef.current=true;setSending(true);let attachment;const controller=new AbortController();abortRef.current=controller;
  let postedMessageId='',posted=false;
  try{
   if(pendingFile)attachment=await storeChatAttachment(pendingFile,runtimeValues(latestStore.current.runtimeConfig).attachmentLimitMB);
   if(controller.signal.aborted){if(attachment)await removeChatAttachment(attachment.id);return}
   const before=latestStore.current,postedStore=sendRoomMessage(before,user,platform,roomId,message,mentions,attachment);
   if(postedStore===before){if(attachment)await removeChatAttachment(attachment.id);setError('消息未发送，请检查小组权限或内容。');return}
   const postedRoom=postedStore.discussionRooms?.find(r=>r.id===roomId);postedMessageId=postedRoom?.messages.at(-1)?.id||'';
   if(!postedMessageId){if(attachment)await removeChatAttachment(attachment.id);setError('消息未发送，请重试。');return}
   posted=true;setStore(postedStore);setText('');setMentionQuery(null);setError('');setPendingFile(null);
   if(!mentionedAgent)return;
   if(!mentionedAgent.serviceKey||!sendKey||!entry){setError('消息已发送，但该智能体没有可调用的已发布服务。');return}
   if(!realMode||!model||!connection){setError('消息已发送，但智能体没有可用的真实模型，请管理员检查模型配置。');return}
   if(serviceInput.length>2000){setError('消息已发送，但讨论上下文过长，请缩短问题后再@智能体。');return}
   const issue=serviceSendIssue(latestStore.current,{userId:user.id},platform,sendKey,serviceInput,undefined,'课堂答疑',undefined,model.id,modelPricing,roomId);
   if(issue){setError('消息已发送，智能体未回复：'+issue);return}
   if(!publishedService&&!isLocalConnection(connection)&&!apiKey.trim()&&!remoteModel){setError('消息已发送，但平台模型凭据不可用，请管理员检查模型接入配置。');return}
   setReplyingName(mentionedAgent.name);
   let external;
   if(sendKey&&realMode&&entry&&model&&connection){
    const knowledgeQuery=message.replace('@'+mentionedAgent.name,'').trim();
    const messages=grsaiMarketMessages(store,entry,user.id,serviceInput,'课堂答疑',undefined,undefined,undefined,model.id,knowledgeQuery||agentQuestion,roomId);
    const resumable=!!publishedService||!!remoteModel,requestId=resumable?crypto.randomUUID():undefined;
    if(resumable&&requestId)try{sessionStorage.setItem(recoveryKey,JSON.stringify({version:1,route:publishedService?'published':'server',requestId,messageId:postedMessageId,message,serviceKey:sendKey,serviceInput,agentName:mentionedAgent.name,agentImage:mentionedAgent.image,modelId:model.id,serviceId:publishedService?.id,serviceVersion:publishedService?.version||entry.products[0]?.updatedAt||'',messages,createdAt:Date.now()}))}catch{setError('浏览器无法暂存智能体回复恢复信息；若刷新页面，本次回复可能无法自动接回。')}
    const result=publishedService?await requestPublishedMarketChat(model,publishedService,{accountId:user.id},messages,controller.signal,store,requestId):remoteModel?await serverChat(user.id,model,messages.find(m=>m.role==='system')?.content||'',messages.filter(m=>m.role!=='system').map(m=>`${m.role==='assistant'?'助手':'用户'}：${m.content}`).join('\n\n'),controller.signal,requestId):await requestModelConnection(connection,model.name,apiKey,messages,controller.signal,true);
    external={...result,provider:model.provider,pricingModelId:model.id,...(modelPricing?{pointRates:modelPointRates(store,model.id)}:{})};
    const latest=latestStore.current,updated=marketEntries(latest,platform).find(e=>e.key===sendKey),allowed=updated&&grsaiMarketModels(latest,{userId:user.id},updated,'课堂答疑',{text:serviceInput,hasImage:false},preferredModelId)[0];
    if(!allowed||allowed.id!==model.id||allowed.name!==model.name||JSON.stringify(modelConnection(allowed))!==JSON.stringify(connection)||updated?.products[0]?.updatedAt!==entry.products[0]?.updatedAt){setError('服务或模型配置已变更，本轮未结算。');return}
   }
   if(controller.signal.aborted)return;
   const current=latestStore.current,hasMessage=roomsFor(current,user,platform).find(r=>r.id===roomId)?.messages.some(m=>m.id===postedMessageId),base=hasMessage?current:postedStore;
   const next=sendRoomServiceMessage(base,user,platform,roomId,message,sendKey,attachment,external,mentions,serviceInput,postedMessageId,mentionedAgent.image);
   if(next===base){setError('提问已显示在小组中，但智能体回复未能保存，请重试。');return}
   setStore(next);if(publishedService||remoteModel)sessionStorage.removeItem(recoveryKey);
  }catch(e){setError(controller.signal.aborted?(posted?'提问已发送，已停止等待智能体回复。':'已停止等待，提问未发送。'):posted?e instanceof Error?`提问已发送，但智能体回复失败：${e.message}`:'提问已发送，但智能体回复失败。':e instanceof Error?e.message:'发送失败。')}finally{abortRef.current=null;sendingRef.current=false;setSending(false);setReplyingName('');if(!posted&&attachment)await removeChatAttachment(attachment.id)}
 }
 useEffect(()=>{
  if(recoveryStarted.current)return;
  try{
   const raw=sessionStorage.getItem(recoveryKey);if(!raw)return;
   const saved=JSON.parse(raw) as {version?:number;route?:'published'|'server';requestId?:string;messageId?:string;message?:string;serviceKey?:string;serviceInput?:string;agentName?:string;agentImage?:string;modelId?:number;serviceId?:string;serviceVersion?:string;messages?:{role:'system'|'user'|'assistant';content:string}[];createdAt?:number};
   if(saved.version!==1||(saved.route!=='published'&&saved.route!=='server')||!saved.requestId||!saved.messageId||!saved.message||!saved.serviceKey||!saved.serviceInput||!saved.agentName||!saved.modelId||saved.route==='published'&&!saved.serviceId||!saved.serviceVersion||!Array.isArray(saved.messages)||Date.now()-(saved.createdAt||0)>24*60*60*1000){sessionStorage.removeItem(recoveryKey);return}
   const currentRoom=roomsFor(store,user,platform).find(r=>r.id===roomId&&r.valid),pending=currentRoom?.messages.find(m=>m.id===saved.messageId&&m.senderId===user.id&&m.q===saved.message);
   if(!pending||pending.serviceReply){sessionStorage.removeItem(recoveryKey);return}
   setRecovery({route:saved.route,requestId:saved.requestId,messageId:saved.messageId,message:saved.message,serviceKey:saved.serviceKey,serviceInput:saved.serviceInput,agentName:saved.agentName,...(saved.agentImage?{agentImage:saved.agentImage}:{}),modelId:saved.modelId,serviceId:saved.serviceId,serviceVersion:saved.serviceVersion,messages:saved.messages,createdAt:saved.createdAt||Date.now()});
   setText(saved.message);
  }catch{sessionStorage.removeItem(recoveryKey)}
 },[recoveryKey,roomId,user.id]);
 useEffect(()=>{
  if(!recovery||recoveryStarted.current||sending||!model||model.id!==recovery.modelId||recovery.route==='published'&&(!publishedService||publishedService.id!==recovery.serviceId||publishedService.version!==recovery.serviceVersion)||recovery.route==='server'&&(!remoteModel||publishedService))return;
  const currentRoom=roomsFor(store,user,platform).find(r=>r.id===roomId&&r.valid),pending=currentRoom?.messages.find(m=>m.id===recovery.messageId&&m.senderId===user.id&&m.q===recovery.message);
  if(!pending||pending.serviceReply){sessionStorage.removeItem(recoveryKey);return}
  const currentEntry=marketEntries(store,platform).find(e=>e.key===recovery.serviceKey);
  if(!currentEntry||currentEntry.products[0]?.updatedAt!==recovery.serviceVersion&&recovery.route==='server'||serviceSendIssue(store,{userId:user.id},platform,recovery.serviceKey,recovery.serviceInput,undefined,'课堂答疑',undefined,model.id,modelPricing,roomId)){setError('小组提问已保存，但服务或授权已变化，智能体回复暂时无法接回。');return}
  recoveryStarted.current=true;sendingRef.current=true;setSending(true);setReplyingName(recovery.agentName);setError('');
  const controller=new AbortController();abortRef.current=controller;
  void (async()=>{
   try{
    const result=recovery.route==='published'?await requestPublishedMarketChat(model,publishedService!,{accountId:user.id},recovery.messages,controller.signal,store,recovery.requestId):await serverChat(user.id,model,recovery.messages.find(m=>m.role==='system')?.content||'',recovery.messages.filter(m=>m.role!=='system').map(m=>`${m.role==='assistant'?'助手':'用户'}：${m.content}`).join('\n\n'),controller.signal,recovery.requestId);
    if(controller.signal.aborted)return;
    const external={...result,provider:model.provider,pricingModelId:model.id,...(modelPricing?{pointRates:modelPointRates(store,model.id)}:{})};
    const current=latestStore.current,updated=marketEntries(current,platform).find(e=>e.key===recovery.serviceKey),allowed=updated&&grsaiMarketModels(current,{userId:user.id},updated,'课堂答疑',{text:recovery.serviceInput,hasImage:false},preferredModelId)[0];
    if(!allowed||allowed.id!==recovery.modelId||updated?.products[0]?.updatedAt!==recovery.serviceVersion){setError('服务或模型配置已变更，恢复的回复未结算。请核对后重试。');return}
    const next=sendRoomServiceMessage(current,user,platform,roomId,recovery.message,recovery.serviceKey,undefined,external,pending.mentions,recovery.serviceInput,recovery.messageId);
    if(next===current){setError('智能体回复已接回，但无法写入小组。请刷新小组状态后检查。');return}
    setStore(next);setText('');sessionStorage.removeItem(recoveryKey);setRecovery(undefined);
   }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?'接回智能体回复失败：'+e.message:'接回智能体回复失败，请检查网络后重试。')}
   finally{abortRef.current=null;sendingRef.current=false;setSending(false);setReplyingName('')}
  })();
 },[recovery,sending,publishedService,model?.id,model?.name,modelPricing,store,platform,roomId,user,preferredModelId,recoveryKey]);
 return <form className="discussion-composer room-composer chat-new-compose" onSubmit={e=>{e.preventDefault();send()}}>
 {sendKey&&realMode&&!model&&<p role="alert">{preferredModelId!==undefined?'所选模型不适用于当前服务或授权，请在左侧更换模型或选择平台自动选择。':'暂无符合要求的平台模型，请联系管理员。'}</p>}
 {replyingName&&<p className="room-agent-mention-status is-replying" role="status">提问已发送到小组，{replyingName} 正在阅读最近 30 条讨论并生成回复…</p>}
 {!replyingName&&mentionedAgent&&<p className="room-agent-mention-status" role="status">已@{mentionedAgent.name}，发送后会读取本组最近 30 条讨论并生成公开回复{realMode&&quote?`，预计扣除 ${quote.points.toFixed(4)} 积分`:''}。</p>}
 <div className="room-message-editor"><textarea ref={textareaRef} aria-label="群聊消息，输入 @ 可提及成员和智能体" maxLength={2000} disabled={sending} value={text} onChange={e=>onTextChange(e.target.value,e.currentTarget.selectionStart)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(mentionQuery!==null){const candidate=mentionPeople.find(p=>!p.unavailable);if(candidate){insertMention(candidate);return}}send()}}} placeholder={entry?'输入问题，输入 @ 可提及成员或智能体…':'输入群聊消息，输入 @ 可提及成员或智能体…'}/>{mentionQuery!==null&&<div className="room-mention-list" role="listbox" aria-label="选择要提及的成员或智能体">{mentionPeople.length?mentionPeople.map(p=><button type="button" role="option" key={p.id} disabled={p.unavailable} onMouseDown={e=>e.preventDefault()} onClick={()=>insertMention(p)}><ProfilePhoto className="room-mention-avatar" photo={p.image||store.users.find(x=>x.id===p.id)?.profilePhoto} name={p.name}/><span><b>{p.name}</b><small>{p.role}{p.unavailable?' · 暂无可调用服务':''}</small></span>{p.kind!=='member'&&<kbd>@ 智能体</kbd>}{p.kind==='member'&&<kbd>Enter</kbd>}</button>):<p>没有匹配的成员或智能体</p>}</div>}</div>
 {pendingFile&&<PendingAttachment file={pendingFile} disabled={sending} onRemove={()=>setPendingFile(null)}/>}
 {attachmentError&&<p role="alert">{attachmentError}</p>}
 {entry&&<small className="muted">服务仅接收本次输入。附件随群消息共享。{rates&&` 输入 ${rates.inputRate} / 输出 ${rates.outputRate} 积分 / 1000 Token。`}</small>}
 {entry&&!realMode&&<small className="muted">当前未调用模型，请在平台完成模型配置后重试。</small>}
 <div className="room-compose-toolbar chat-new-toolbar"><ComposerTools compact attachmentLimitMB={attachmentLimitMB} disabled={sending} onListeningChange={setListening} onFile={f=>{if(!pendingFile||window.confirm("替换当前待发送附件？"))setPendingFile(f)}} onInsert={value=>{const next=text+(text.trim()?"\n":"")+value;if(next.length>2000)return false;setText(next);return true}}/>{sending?<button type="button" className="room-send-button" onClick={()=>{sessionStorage.removeItem(recoveryKey);setRecovery(undefined);recoveryStarted.current=true;abortRef.current?.abort()}}>停止等待</button>:<button className="primary room-send-button" disabled={listening||!!attachmentError||(!text.trim()&&!pendingFile)||!!quote&&quote.points>available}>{mentionedAgent?'发送并请智能体回复':'发送'}</button>}</div>
 <small className="room-compose-status muted">{entry?`问题和回复对群成员可见 · 由你支付积分${quote?' · 预计 '+quote.points.toFixed(4)+' 积分':''} · 可用积分 ${available.toFixed(4)}`:'群消息对成员可见 · Enter 发送，Shift + Enter 换行'}{!entries.length&&room?.productKeys!==undefined&&room.canManage?' · 尚无可用服务，可在成员管理中添加':''}</small>
 {quote&&quote.points>available&&<p role="alert">可用积分不足，请先补充积分或取消调用服务。</p>}{error&&<p role="alert">{error}</p>}
 </form>
}
export function RoomServiceReply({message,fallbackImage}:{message:RoomMessage;fallbackImage?:string}){
 const r=message.serviceReply;if(!r)return null;
 return <article className="room-service-reply" aria-label={`${r.name} 的回复`}><ProfilePhoto className="room-service-reply-avatar" photo={r.image||fallbackImage} name={r.name}/><div className="room-service-reply-main"><header><div className="room-service-reply-identity"><b>{r.name}</b><span className="room-service-reply-mark">智能体</span></div><small>本轮消耗 {r.points.toFixed(4)} 积分</small></header><ModelTestResponse text={r.text}/></div></article>
}
