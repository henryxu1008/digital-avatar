import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Avatar,Store,User} from './identity';
import {generalChats,generalRoute,completeGeneralTurn,appendGeneralLocalTurn,generalContext} from './general-conversation';
import {appendGeneralGeneratedImage} from './general-conversation';
import {ChatImageGeneration} from './chat-image-generation';
import {marketMediaIntent,marketMediaInput} from './market-media';
import {captureInteractionMemory,recallInteractionMemory} from './interaction-memory';
import {requestModelConnection} from './model-connection';
import {courseAIAvailable,courseAIGateway} from './course-ai-gateway';
import {creditsChanged} from './account-credits-client';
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
import {ModelTestResponse} from './model-test-response';
import {conversationReviewModels,requestsIndependentReview} from './conversation-review';
import {persistEditorStore} from './local-persistence';
import type {TokenAuthorization} from './token-accounting';
import type {useReplyReadAloud} from './reply-read-aloud';
import {ReplyActions} from './reply-actions';
import {VoiceNotice} from './voice-notice';
import {ProfilePhoto} from './profile-photo-field';
import {markdownToEditableHtml,editableHtmlToMarkdown} from './editable-markdown';
import {defaultSoul,testAvatar,mountedKnowledge} from './personal-avatar';
import {knowledgeEntryAllowed,knowledgeSegments,recordKnowledgeHits} from './personal-knowledge';
import {memoryCall,remoteMemory} from './memory-client';
import {avatarBlocked} from './avatar-moderation';
import {skillsFor} from './student-skills';
import {isInstructionSkill,grsaiSkillInstruction} from './grsai-skill-text';
import './general-conversation-pane.css';

export function GeneralConversationPane({store,user,setStore,id,preferredModelId,personaAvatar,onBusyChange,onCreated,draft,setDraft,file,setFile,listening,setListening,reader,onSaveResponse,onSaveMemory,onSaveNote,focusOnMount=false}:{
 store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;id?:string;preferredModelId?:number;personaAvatar?:Avatar;
 onBusyChange:(busy:boolean)=>void;onCreated:(id:string,remaining:{text:string;file:File|null})=>void;reader:ReturnType<typeof useReplyReadAloud>;onSaveResponse?:(prompt:string,answer:string,messageId:string)=>void;onSaveMemory?:(prompt:string,answer:string,messageId:string)=>boolean|void;onSaveNote?:(prompt:string,answer:string,messageId:string)=>boolean|void;
 draft:string;setDraft:(s:string)=>void;file:File|null;setFile:(f:File|null)=>void;listening:boolean;setListening:(v:boolean)=>void;focusOnMount?:boolean;
}){
 const chat=generalChats(store,user).find(c=>c.id===id);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [outgoing,setOutgoing]=useState<{text:string;file:File|null}|null>(null);
 const [failed,setFailed]=useState<{id:string;text:string;file:File|null;error:string}[]>([]);
 const currentDraft=useRef({text:draft,file});currentDraft.current={text:draft,file};
 const [showLatest,setShowLatest]=useState(false);
 const [imageRequest,setImageRequest]=useState<{id:string;prompt:string}|null>(null);
 const [editingResponse,setEditingResponse]=useState<{messageId:string;prompt:string;saveAs:'knowledge'|'memory'|'note'}|null>(null);
  const [responseEditError,setResponseEditError]=useState('');
 const responseEditor=useRef<HTMLDivElement>(null);
 const latest=useRef(store);latest.current=store;
 const controller=useRef<AbortController|null>(null),running=useRef(false);
 const recoveryKey='digital-avatar:pending-general-chat:'+user.id;
 const recoveryStarted=useRef(false);
 const limit=runtimeValues(store.runtimeConfig).attachmentLimitMB;
 useEffect(()=>{onBusyChange(busy);return()=>onBusyChange(false)},[busy,onBusyChange]);
 const log=useRef<HTMLDivElement>(null);
 const composer=useRef<HTMLTextAreaElement>(null);
 useEffect(()=>{if(focusOnMount)composer.current?.focus()},[focusOnMount]);
 const latestMessage=()=>{if(log.current){log.current.scrollTop=log.current.scrollHeight;setShowLatest(false)}};
 useEffect(()=>{latestMessage()},[chat?.messages.length,busy,outgoing,failed.length]);
 useEffect(()=>{
  if(recoveryStarted.current)return;
  let saved:{version:1;userId:string;chatId?:string;modelId:number;text:string;preferredModelId?:number;authorization:TokenAuthorization;documentText?:string;avatarId?:number;params:{modelId:number;revision:number;id:string;messages:{role:'user'|'assistant';content:string}[];context?:string}}|null=null;
  try{const raw=sessionStorage.getItem(recoveryKey);if(raw)saved=JSON.parse(raw)}catch{sessionStorage.removeItem(recoveryKey)}
  if(!saved)return;
  if(saved.version!==1||saved.userId!==user.id||!saved.params?.id||saved.authorization?.userId!==user.id){sessionStorage.removeItem(recoveryKey);return}
  recoveryStarted.current=true;running.current=true;setBusy(true);onBusyChange(true);setError('');setOutgoing({text:saved.text,file:null});
  const interrupted=saved;
  const abort=new AbortController();controller.current=abort;
  void (async()=>{
   try{
    const result=await courseAIGateway<GrsaiResult>('general-ai-chat',interrupted.params,abort.signal);
    const current=latest.current,route=generalRoute(current,user,interrupted.text,false,interrupted.preferredModelId??interrupted.modelId);
    if(!route||route.model.id!==interrupted.modelId)throw Error('模型或权限已变化，已恢复的回复未保存；请核对会话和积分后重试。');
    const completed=completeGeneralTurn(current,user,interrupted.chatId,interrupted.modelId,interrupted.text,result,undefined,interrupted.preferredModelId,interrupted.authorization,interrupted.documentText,undefined,'页面刷新后已恢复回复；独立复核未恢复。',interrupted.avatarId);
    if(!completed)throw Error('回复已恢复，但当前余额或授权状态已变化，未能写入会话。请先核对积分流水。');
    persistEditorStore(completed.store,current);latest.current=completed.store;setStore(completed.store);onCreated(completed.id,{text:'',file:null});sessionStorage.removeItem(recoveryKey);
   }catch(reason){setError(reason instanceof Error?'刷新恢复失败：'+reason.message:'刷新恢复失败，请检查网络后重试。')}
   finally{running.current=false;controller.current=null;setOutgoing(null);setBusy(false);creditsChanged()}
  })();
 },[recoveryKey,user.id]);
 async function send(){
  if(running.current||listening||!draft.trim()&&!file)return;
  const issue=file&&(attachmentIssue(file,limit)||modelImageIssue(file)||(!isImageAttachment(file)&&!canReadCourseAttachment(file.name)?'请选择支持的图片或文档。':undefined));
  if(issue){setError(issue);return}
  const text=draft.trim()||(file?(isImageAttachment(file)?'请描述这张图片。':'请总结附件。'):'');
  if(contentBlocked(store,text,'对话输入')){setError('消息未通过内容安全规则，请调整后重试。');return}
  if(!file&&marketMediaIntent(text)==='image-generation'){setError('');setImageRequest({id:crypto.randomUUID(),prompt:text});return}
  let personaGrounding:ReturnType<typeof testAvatar>;
  let semanticPending=false;
  if(personaAvatar){
   const liveAvatar=latest.current.personal[user.id]?.avatars.find(a=>a.id===personaAvatar.id);
   if(!liveAvatar||avatarBlocked(latest.current,user.id,personaAvatar.id)){setError('当前个人分身不可用，请重新选择。');return}
   let grounding=testAvatar(latest.current,user,personaAvatar.id,text);
   let semanticLookupUnavailable=false;
   if(!grounding?.hits.length&&remoteMemory){
    const mounted=mountedKnowledge(latest.current,user,personaAvatar.id),items=mounted.flatMap(base=>base.entries.filter(entry=>entry.enabled&&knowledgeEntryAllowed(latest.current,user,base.id,entry.id)).flatMap(entry=>knowledgeSegments(entry).filter(section=>section.text.trim()).map((section,index)=>({id:base.id+':'+entry.id+':'+index,title:entry.title,content:section.text.slice(0,1200),baseId:base.id,entryId:entry.id,baseName:base.name}))));
    if(items.length){
     semanticPending=true;setBusy(true);setOutgoing({text,file});
     try{
      const result=await memoryCall<{hits:{id:string;title:string;content:string;score:number}[]}>(user,'knowledge-search',{avatar:personaAvatar.id,base:'mounted',query:text,items:items.map(({id,title,content})=>({id,title,content}))},AbortSignal.timeout(90000));
      const byId=new Map(items.map(item=>[item.id,item]));
      const semanticHits=result.hits.map(hit=>{const item=byId.get(hit.id);return item?{name:item.baseName,title:item.title,label:'语义检索分段',content:hit.content}:undefined}).filter((hit):hit is NonNullable<typeof hit>=>!!hit);
      if(semanticHits.length&&grounding){grounding={...grounding,hits:semanticHits};let updated=latest.current;for(const base of mounted){const hitIds=new Set(result.hits.map(hit=>byId.get(hit.id)).filter((item):item is NonNullable<typeof item>=>!!item&&item.baseId===base.id).map(item=>item.entryId));for(const entryId of hitIds)updated=recordKnowledgeHits(updated,user,base.id,base.entries.find(entry=>entry.id===entryId)?.title||text,personaAvatar.id)}if(updated!==latest.current){persistEditorStore(updated,latest.current);latest.current=updated;setStore(updated)}}
     }catch{semanticLookupUnavailable=true}
    }else if(!grounding?.hits.length){semanticLookupUnavailable=true;
    }
   }
   personaGrounding=grounding;
    if(!grounding?.hits.length){
    const refusal=`「${liveAvatar.name}」的知识库暂未找到能回答这个问题的资料，因此不会猜测或使用通用知识作答。${semanticLookupUnavailable?'语义检索暂不可用，请检查管理员是否配置并验证了向量模型。':'请补充相关资料后再继续提问。'}`;
    let refusalAttachment:Awaited<ReturnType<typeof storeChatAttachment>>|undefined;
    running.current=true;setBusy(true);setError('');setOutgoing({text,file});
    try{
     if(file)refusalAttachment=await storeChatAttachment(file,limit);
     const current=latest.current,appended=appendGeneralLocalTurn(current,user,id,text,refusal,personaAvatar.id,refusalAttachment);
     if(!appended)throw Error('会话已变化，请刷新后重试。');
     persistEditorStore(appended.store,current);latest.current=appended.store;setStore(appended.store);setDraft('');setFile(null);onCreated(appended.id,{text:'',file:null});
    }catch(reason){if(refusalAttachment)await removeChatAttachment(refusalAttachment.id);setError(reason instanceof Error?reason.message:'未能保存拒答消息，请重试。')}
    finally{setOutgoing(null);running.current=false;setBusy(false)}
    return;
   }
  }
  const imageRequested=isImageAttachment(file);
  let selected=generalRoute(store,user,text,imageRequested,preferredModelId);
  if(!selected){if(semanticPending){setBusy(false);setOutgoing(null)}setError('暂无符合本轮能力、权限及积分费率要求的模型，请联系管理员。');return}
  if(!(store.personal[user.id]?.points>0)){if(semanticPending){setBusy(false);setOutgoing(null)}setError('可用积分不足。');return}
  running.current=true;setBusy(true);setError('');
  const sentFile=file;
  setOutgoing({text,file:sentFile});setDraft('');setFile(null);
  const abort=new AbortController();controller.current=abort;
  let attachment:Awaited<ReturnType<typeof storeChatAttachment>>|undefined;
  try{
   // Attachment parsing and gateway discovery are independent. Start both together.
   const prepareDocument=async()=>{
    if(!file||isImageAttachment(file))return undefined;
    const sections=await readCourseAttachment(file);
    const body=sections.map(s=>s.label+'\n'+s.text).join('\n\n').trim();
    if(!sections.some(s=>s.text.trim()))throw Error('未提取到文档正文，请检查文件或先识别扫描文字。');
    if(contentBlocked(latest.current,body,'对话输入'))throw Error('附件正文未通过内容安全规则。');
    return body;
   };
   const needsGateway=!(import.meta.env.DEV&&selected.local);
   const [available,documentBody]=await Promise.all([
    needsGateway?courseAIAvailable(abort.signal):Promise.resolve(undefined),prepareDocument()
   ]);
   let shared:CourseAIConfig|undefined;
   // Local development can call a local model directly. Shared cloud models use the gateway.
   if(needsGateway&&available){
    const policy=routingFor(store);
    const selectedId=selected.model.id;
    const candidates=preferredModelId===undefined
     ?[selected,...automaticTextModels(store,'general',false,true,policy.smartRouting?.preferLowCost??true).filter(m=>m.id!==selectedId).map(m=>generalRoute(store,user,text,imageRequested,m.id)).filter((r):r is NonNullable<typeof r>=>!!r)]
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
   if(documentBody!==undefined){
    if(documentBody.length>12000&&!window.confirm('文档较长，本轮仅发送前 12000 字。是否继续？'))throw Error('已取消发送，请恢复消息后调整附件。');
    documentText=documentBody.slice(0,12000);
   }
   const messages=generalContext(chat,text,documentText,file?.name);
   let personaContext:string|undefined;
   if(personaAvatar){
    const liveAvatar=latest.current.personal[user.id]?.avatars.find(a=>a.id===personaAvatar.id);
    if(!liveAvatar||avatarBlocked(latest.current,user.id,personaAvatar.id))throw Error('当前个人分身不可用，请重新选择。');
    const context=personaGrounding||testAvatar(latest.current,user,personaAvatar.id,text);
    const instructions=skillsFor(latest.current,user).filter(skill=>skill.enabled&&skill.avatarIds.includes(personaAvatar.id)&&isInstructionSkill(skill)).map(skill=>grsaiSkillInstruction(skill,text)).filter(Boolean);
    const interactionMemories=recallInteractionMemory(latest.current,user.id,personaAvatar.id,{participantId:user.id});
    personaContext='你正在以用户选择的个人分身「'+liveAvatar.name+'」身份进行真实会话。语气要像真人自然聊天：先接住用户的问题，直接回答，简洁清楚；不要用固定开场，不要重复问题，不要解释检索过程或主动提知识库、资料片段，除非用户询问来源。\n如果问题明显超出当前分身的专业领域，答完后必须补一段自然的领域说明，通常 2–3 句：先指出这类问题为什么不属于自己的专业范畴；再说明“作为[当前分身身份]，我的核心职责是[该分身实际职责]”；最后举出 2–3 个它擅长处理的相关问题，邀请用户继续交流。每一项都必须根据当前分身自己的身份、价值观、边界和已挂载技能生成，不能把其他分身的专业领域套过来。若当前身份没有写清专业或职责，只能概括已明确的内容，不得编造。不要把这段写成风险免责声明，不要建议咨询专家。\n超出分身专业范围的问题，应依据当前分身已配置的真实职责自然说明边界，并邀请用户继续提出相关问题；不要引用固定人物或固定问答。\n事实规则：只能依据【本轮命中正文】中的明确内容。标题、资料名和章节名只用于定位，不能单独证明正文未表达的事实；语义相关不代表正文支持结论。正文明确回答问题时自然地给出结论；正文没回答时说明不确定，不猜是或否。不得用模型通用知识、历史对话或推测补足事实。人格设定和已挂载技能只影响身份、语气与处理方式，不能作为事实来源。互动记忆只用于理解当前用户的持续偏好和前情，不可当作知识事实；与本轮问题无关时忽略。不得声称正文乱码、字符无效、损坏或缺失，除非正文中能直接观察到这些情况。\n'+[liveAvatar.identity||defaultSoul.identity,liveAvatar.values||defaultSoul.values,liveAvatar.style||defaultSoul.style,liveAvatar.boundaries||defaultSoul.boundaries,...instructions,interactionMemories.length?'【当前账号与该分身之间的互动记忆，仅供连续交流参考】\n'+interactionMemories.map(memory=>memory.content).join('\n'):undefined,'【本轮命中正文；标题只作定位参考】',...(context?.hits||[]).map(hit=>'标题：'+hit.title+'\n正文：'+hit.content)].filter(Boolean).join('\n');
    if(personaContext.length>12000)throw Error('分身配置与参考资料超出上下文长度，请精简后重试。');
   }
   const modelMessages=personaContext?[{role:'system' as const,content:personaContext},...messages]:messages;
   const image=file&&isImageAttachment(file)?await readModelImage(file):undefined;
   const managedParams=shared?{modelId:model.id,revision:shared.revision,id:authorization.id,messages,...(personaContext?{context:personaContext}:{})}:undefined;
   if(managedParams)try{sessionStorage.setItem(recoveryKey,JSON.stringify({version:1,userId:user.id,chatId:id,modelId:model.id,text,preferredModelId,authorization,documentText,avatarId:personaAvatar?.id,params:managedParams}))}catch{setError('浏览器无法暂存本轮恢复信息；若刷新页面，正在生成的回复可能无法自动接回。')}
   const result=managedParams?await courseAIGateway<GrsaiResult>('general-ai-chat',managedParams,abort.signal):
    await requestModelConnection(connection,model.name,'',modelMessages,abort.signal,true,image);
   let review:{authorization:TokenAuthorization;result:GrsaiResult}|undefined,reviewNote:string|undefined;
   if(requestsIndependentReview(text)&&!image&&!abort.signal.aborted){
    const current=latest.current;
    const candidates=conversationReviewModels(current,model);
    const reviewer=candidates.find(m=>shared?available?.configs.some(c=>studentModelReady(m,c)):true);
    const routed=reviewer&&generalRoute(current,user,text,false,reviewer.id);
    const reviewAuth=routed&&authorizeToken(current,user,routed.model.id,'通用对话复核','个人');
    const reviewConfig=reviewer&&shared?available?.configs.find(c=>studentModelReady(reviewer,c)):undefined;
    if(routed&&reviewAuth&&(!shared||reviewConfig)){
     try{
      const history=(reviewConfig?messages:modelMessages).slice(-23);
      const reviewMessages=[...history,{role:'assistant' as const,content:result.text.slice(0,8000)},{role:'user' as const,content:'请独立核查上述回答的准确性和完整性，纠正错误并直接给出最终回答。'}];
      while(reviewMessages.length>3&&reviewMessages.reduce((n,m)=>n+m.content.length,0)>64000)reviewMessages.splice(0,Math.min(2,reviewMessages.length-3));
      const reviewed=reviewConfig?await courseAIGateway<GrsaiResult>('review-ai-chat',{modelId:routed.model.id,revision:reviewConfig.revision,id:reviewAuth.id,messages:reviewMessages,...(personaContext?{context:personaContext}:{})},abort.signal):
       await requestModelConnection(routed.connection,routed.model.name,'',reviewMessages,abort.signal,true);
      review={authorization:reviewAuth,result:reviewed};
     }catch{reviewNote='独立复核未完成，以下为首次回答。请核对积分用量后再重试。'}
    }else reviewNote='暂无可用的独立复核模型或积分不足，以下为首次回答。';
   }
   if(file)attachment=await storeChatAttachment(file,limit);
   if(abort.signal.aborted&&!reviewNote)throw Error('已停止等待。');
   const current=latest.current,updated=generalRoute(current,user,text,!!image,preferredModelId??model.id);
   if(!updated||updated.model.id!==model.id||updated.model.name!==model.name||JSON.stringify(updated.connection)!==JSON.stringify(connection))throw Error('模型配置或授权已变更，请重新发送。');
   const completed=completeGeneralTurn(current,user,id,model.id,text,result,attachment,preferredModelId??model.id,authorization,documentText,review,reviewNote,personaAvatar?.id);
   if(!completed)throw Error('本轮无法结算，请检查积分、模型费率和内容安全规则。');
   let saved=completed.store;
   if(personaAvatar){const chat=saved.personal[user.id]?.generalChats?.find(item=>item.id===completed.id),userMessage=chat?.messages.at(-2),assistantMessage=chat?.messages.at(-1);if(userMessage?.role==='user'&&assistantMessage?.role==='assistant')saved=captureInteractionMemory(saved,{ownerId:user.id,avatarId:personaAvatar.id,participantId:user.id,participantName:user.name,kind:'普通会话',sourceRef:'general:'+completed.id+':'+userMessage.id,question:userMessage.text,answer:assistantMessage.text})}
   latest.current=saved;setStore(saved);onCreated(completed.id,currentDraft.current);if(shared)sessionStorage.removeItem(recoveryKey);
  }catch(e){if(attachment)await removeChatAttachment(attachment.id);
   const message=abort.signal.aborted?'已停止等待，服务可能已处理请求。':e instanceof Error?e.message:'发送失败。';
   setFailed(old=>[...old,{id:crypto.randomUUID(),text,file:sentFile,error:message}]);
  }
  finally{setOutgoing(null);running.current=false;controller.current=null;setBusy(false);creditsChanged()}
 }
 function restore(item:typeof failed[number]){
  const current=currentDraft.current;
  if(current.file&&item.file){setError('输入框已有附件，请先移除后恢复消息。');return}
  if((current.text+(current.text?'\n':'')+item.text).length>2000){setError('恢复后消息将超过字数限制，请先缩短草稿。');return}
  setDraft(current.text?current.text+'\n'+item.text:item.text);if(item.file)setFile(item.file);
  setFailed(old=>old.filter(x=>x.id!==item.id));setError('');composer.current?.focus();
 }
 function requestImage(){
  const text=draft.trim();
  if(!text){setError('请先输入图片内容或生成要求。');composer.current?.focus();return}
  if(file){setError('请先移除附件，再生成图片。');return}
  const prompt=marketMediaIntent(text)==='image-generation'?text:'帮我生成一张'+text+'的图片';
  if(contentBlocked(store,prompt,'对话输入')){setError('图片要求未通过安全规则，请调整后重试。');return}
  setError('');setImageRequest({id:crypto.randomUUID(),prompt});
 }
  function formatResponse(command:string,value?:string){responseEditor.current?.focus();document.execCommand(command,false,value)}
  function saveEditedResponse(){if(!editingResponse)return;const prompt=editingResponse.prompt.trim(),answer=responseEditor.current?editableHtmlToMarkdown(responseEditor.current):'';if(!prompt){setResponseEditError('原问题不能为空。');return}if(!answer.trim()){setResponseEditError('回复内容不能为空。');return}if(answer.length>100000){setResponseEditError('回复内容超过 100,000 字，请先精简。');return}if(editingResponse.saveAs==='memory'){if(answer.length>4000){setResponseEditError('个人记忆最多 4000 字，请精简后保存。');return}if(onSaveMemory?.(prompt,answer,editingResponse.messageId)===false)return}else if(editingResponse.saveAs==='note'){if(onSaveNote?.(prompt,answer,editingResponse.messageId)===false)return}else onSaveResponse?.(prompt,answer,editingResponse.messageId);setEditingResponse(null);setResponseEditError('')}
 return <div className="chat-new-workspace">
  <div ref={log} className="chat-new-history market-chat-log" role="log" aria-label="聊天记录" tabIndex={0} onScroll={()=>{const el=log.current;if(el)setShowLatest(el.scrollHeight-el.scrollTop-el.clientHeight>96)}}>
    {chat?.messages.map((m,index)=>{const previous=chat.messages[index-1],isEditing=editingResponse?.messageId===m.id;return <div key={m.id} className={'market-message '+(m.role==='user'?'from-user':personaAvatar?'from-persona':'')}>{m.role==='user'&&<ProfilePhoto className="market-user-avatar" photo={user.profilePhoto} name={user.name}/ >}{m.role==='assistant'&&personaAvatar&&<ProfilePhoto className="market-persona-avatar" photo={personaAvatar.image} name={personaAvatar.name}/>}<div className="market-bubble">{isEditing?<><div className="general-response-prompt"><b>原问题（可编辑）</b><textarea aria-label="编辑原问题" rows={2} maxLength={2000} value={editingResponse.prompt} onChange={event=>setEditingResponse(current=>current?{...current,prompt:event.target.value}:current)}/></div><div className="general-response-toolbar" role="toolbar" aria-label="文本格式"><button type="button" aria-label="加粗" title="加粗" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('bold')}><b>加粗</b></button><button type="button" aria-label="斜体" title="斜体" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('italic')}><i>斜体</i></button><span aria-hidden="true"/><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('formatBlock','h2')}>标题</button><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('insertUnorderedList')}>项目列表</button><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('insertOrderedList')}>编号列表</button></div><div ref={responseEditor} className="general-response-rich-editor" contentEditable suppressContentEditableWarning role="textbox" aria-label="可直接编辑的 AI 回复" aria-multiline="true" tabIndex={0} dangerouslySetInnerHTML={{__html:markdownToEditableHtml(m.text)}}/></>:m.role==='assistant'?<ModelTestResponse text={m.text}/>:m.text}{m.attachment&&<AttachmentView attachment={m.attachment}/>}{m.reviewNote&&<small className="muted">{m.reviewNote}</small>}</div>{isEditing?<div className="general-response-inline-footer"><small>{editingResponse.saveAs==='memory'?'原问题会作为记忆标题，编辑后的回复会直接保存为记忆内容。':editingResponse.saveAs==='note'?'问题和回复可先编辑；保存后加入个人笔记，并同步更新会话回复。':'问题和回复都可在原位置编辑；保存后加入当前选择的分身知识库。'}</small><div>{responseEditError&&<small className="general-response-inline-error" role="alert">{responseEditError}</small>}<button type="button" onClick={()=>{setEditingResponse(null);setResponseEditError('')}}>取消</button><button type="button" className="primary" onClick={saveEditedResponse}>{editingResponse.saveAs==='memory'?'保存到个人记忆':editingResponse.saveAs==='note'?(user.role==='教师端'?'保存到教学笔记':'保存到学习笔记'):'保存到知识库'}</button></div></div>:<>{m.role==='assistant'&&m.text.trim()&&<ReplyActions id={m.id} text={m.text} playing={reader.playing} supported={reader.supported} onPlay={reader.play}/>} {m.role==='assistant'&&previous?.role==='user'&&<div className="general-response-memory-actions">{onSaveResponse&&<button type="button" className="general-response-edit-trigger" onClick={()=>{setResponseEditError('');setEditingResponse({messageId:m.id,prompt:previous.text,saveAs:'knowledge'})}}>保存到知识库</button>}{onSaveMemory&&<button type="button" className="general-response-edit-trigger" onClick={()=>{setResponseEditError('');setEditingResponse({messageId:m.id,prompt:previous.text,saveAs:'memory'})}}>保存到个人记忆</button>}{onSaveNote&&<button type="button" className="general-response-edit-trigger" onClick={()=>{setResponseEditError('');setEditingResponse({messageId:m.id,prompt:previous.text,saveAs:'note'})}}>{user.role==='教师端'?'保存到教学笔记':'保存到学习笔记'}</button>}</div>}</>}{m.usageId&&(()=>{const usage=store.tokenUsage?.find(x=>x.id===m.usageId);const review=store.tokenUsage?.find(x=>x.id===m.reviewUsageId);return usage&&<small className="muted">输入 {usage.inputTokens+(review?.inputTokens||0)} / 输出 {usage.outputTokens+(review?.outputTokens||0)} Token · {(usage.points+(review?.points||0)).toFixed(4)} 积分{review?' · 已独立复核':''}</small>})()}</div>})}
   {failed.map(m=><div key={m.id} className="market-message from-user"><ProfilePhoto className="market-user-avatar" photo={user.profilePhoto} name={user.name}/><div className="market-bubble">{m.text}{m.file&&<small>附件：{m.file.name}</small>}</div><div className="chat-send-failed" role="alert"><span>{m.error}</span><button type="button" onClick={()=>restore(m)}>恢复到输入框</button></div></div>)}
   {outgoing&&<><div className="market-message from-user"><ProfilePhoto className="market-user-avatar" photo={user.profilePhoto} name={user.name}/><div className="market-bubble">{outgoing.text}{outgoing.file&&<small>附件：{outgoing.file.name}</small>}</div></div>
    <div className={'market-message '+(personaAvatar?'from-persona':'')}>{personaAvatar&&<ProfilePhoto className="market-persona-avatar" photo={personaAvatar.image} name={personaAvatar.name}/>}<div className="market-bubble chat-generating" role="status"><span className="chat-generating-dots" aria-hidden="true"><i/><i/><i/></span>正在生成回复</div></div></>}
   {!chat&&!outgoing&&!failed.length&&<p className="home-chat-empty">输入问题，开始智能对话。</p>}
  </div>
  {reader.notice&&<VoiceNotice notice={reader.notice} onDismiss={reader.dismissNotice}/>}
  {showLatest&&<button type="button" className="market-jump-latest" onClick={latestMessage}><ArrowDown size={14}/> 回到最新消息</button>}
  {chat?.archivedAt?<p className="muted">会话已归档，恢复后可继续发送。</p>:<form className="chat-new-compose" onSubmit={e=>{e.preventDefault();void send()}}>
   <textarea ref={composer} aria-label="会话消息" maxLength={2000} value={draft} onChange={e=>{setError('');setDraft(e.target.value)}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}} placeholder={busy?'可以继续准备下一条消息…':'输入你的问题…'}/>
   {requestsIndependentReview(draft)&&<small className="muted">平台将尝试调用第二个模型独立复核，两个模型分别按实际用量计费。</small>}
   {file&&<PendingAttachment file={file} disabled={busy} onRemove={()=>setFile(null)}/>}
   <div className="chat-new-toolbar"><ComposerTools compact attachmentLimitMB={limit} disabled={busy} accept=".png,.jpg,.jpeg,.webp,.pdf,.docx,.pptx,.xlsx,.csv,.txt,.md" helpText="支持图片和可解析文档。图片仅用于当前轮，文档最多发送前 12000 字。历史上下文长度有限。" onListeningChange={setListening} onFile={f=>{if(!file||window.confirm('替换当前待发送附件？')){setError('');setFile(f)}}} onInsert={v=>{const next=draft+(draft.trim()?'\n':'')+v;if(next.length>2000)return false;setDraft(next);return true}}/>
   <div className="chat-new-actions">{busy?<button type="button" onClick={()=>{sessionStorage.removeItem(recoveryKey);controller.current?.abort()}}>停止等待</button>:<><button type="button" className="chat-generate-image-button" disabled={listening||busy||!draft.trim()||!!file} onClick={requestImage}>生成图片</button><button type="submit" className="primary" disabled={listening||!draft.trim()&&!file}>发送 <span aria-hidden="true">↗</span></button></>}</div></div>
   {error&&<p role="alert">{error}</p>}
  </form>}
  {imageRequest&&<ChatImageGeneration key={imageRequest.id} store={store} user={user} setStore={setStore} prompt={marketMediaInput(imageRequest.prompt)||imageRequest.prompt} onCancel={()=>setImageRequest(null)} onGenerated={(attachment,settledStore)=>{const current=latest.current,base=settledStore.personal[user.id]?.generalChats?.find(item=>item.id===id);if(id&&(!base||base.archivedAt)){void removeChatAttachment(attachment.id);setError('会话已归档或已变化，图片没有加入会话。');return}const appended=appendGeneralGeneratedImage(settledStore,user,id,imageRequest.prompt,attachment,personaAvatar?.id);if(!appended){void removeChatAttachment(attachment.id);setError('图片已生成，但会话没有保存成功，请重试。');return}persistEditorStore(appended.store,current);latest.current=appended.store;setStore(appended.store);setDraft('');setFile(null);onCreated(appended.id,{text:'',file:null})}}/>}
 </div>
}
