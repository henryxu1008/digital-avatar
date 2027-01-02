import {useEffect,useMemo,useRef,useState,useCallback} from 'react';
import {sendSchoolChatImage,sendSchoolTurn,schoolVisionModel,followSchoolTask,schoolHistory,projectSchoolRooms,readSchoolRoom} from './school-conversations';
import {useSchoolTurnRecovery} from './school-turn-recovery';
import {schoolSession} from './school-session';
import {tokenById} from './account-history';
import {HistoryReadStatus,useHistoryRead} from './history-list';
import type {Dispatch,SetStateAction} from 'react';
import type {Avatar,Store,User} from './identity';
import {ChatImageGeneration} from './chat-image-generation';
import {marketMediaIntent,marketMediaInput} from './market-media';
import {captureInteractionMemory,recallInteractionMemory} from './interaction-memory';
import {generalChats,generalRoute,completeGeneralTurn,generalContext,appendGeneralLocalTurn,appendGeneralGeneratedImage} from './general-conversation';
import {requestModelConnection} from './model-connection';
import {courseAIAvailable} from './course-ai-gateway';
import {managedChatTurn} from './managed-chat-turn';
import {ChatStreamPreview,useChatPreview} from './chat-stream-preview';
import {persistPrivateTurn} from './local-persistence';
import type {GeneralChat} from './general-conversation';
import {checkChatRevision,chatConflictMessage,type useChatWindow} from './chat-history';
import {creditsChanged,remoteAccountCredits} from './account-credits-client';
import type {CourseAIConfig} from './course-ai-gateway';
import {studentModelReady} from './student-ai-client';
import {automaticTextModels} from './smart-model-routing';
import {routingFor} from './model-routing';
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
import type {TokenAuthorization,TokenResult} from './token-accounting';
import type {useReplyReadAloud} from './reply-read-aloud';
import {ReplyActions} from './reply-actions';
import {VoiceNotice} from './voice-notice';
import {ProfilePhoto} from './profile-photo-field';
import {markdownToEditableHtml,editableHtmlToMarkdown} from './editable-markdown';
import {readAvatarKnowledge,readLocalAvatarRelated} from './knowledge-reader';
import {withTestMemories} from './memory-reader';
import {defaultSoul,testAvatar} from './personal-avatar';
import {avatarBlocked} from './avatar-moderation';
import {skillsFor} from './student-skills';
import {isInstructionSkill,grsaiSkillInstruction} from './grsai-skill-text';
import './general-conversation-pane.css';

// Older messages have no in-memory token rows. Observe only mounted bubbles
// near the visible portion of the conversation, and release off-screen data.
function MessageUsage({store,user,id,reviewId}:{store:Store;user:User;id:string;reviewId?:string}){
 const ref=useRef<HTMLDivElement>(null);
 const [visible,setVisible]=useState(typeof IntersectionObserver==='undefined');
 useEffect(()=>{
  if(!ref.current||typeof IntersectionObserver==='undefined')return;
  const observer=new IntersectionObserver(([entry])=>setVisible(entry.isIntersecting),{root:ref.current.closest('[role="log"]'),rootMargin:'300px'});
  observer.observe(ref.current);
  return ()=>observer.disconnect();
 },[]);
 const request=useMemo(()=>visible?async()=>{
  const get=(key:string)=>store.tokenUsage?.find(x=>x.id===key&&x.userId===user.id&&x.account==='个人')??tokenById(store,user,key);
  const [usage,review]=await Promise.all([get(id),reviewId?get(reviewId):undefined]);
  return {usage,review};
 }:undefined,[store,user,id,reviewId,visible]);
 const history=useHistoryRead(request);
 const {usage,review}=history.data??{};
 return <div ref={ref}>{history.failed&&<HistoryReadStatus {...history}/>}{usage&&<small className="muted">输入 {usage.inputTokens+(review?.inputTokens||0)} / 输出 {usage.outputTokens+(review?.outputTokens||0)} Token · {(usage.points+(review?.points||0)).toFixed(4)} 积分{review?' · 已独立复核':''}</small>}</div>;
}

export function GeneralConversationPane({store,user,setStore,id,preferredModelId,personaAvatar,personaRequired=false,onBusyChange,onCreated,draft,setDraft,file,setFile,listening,setListening,reader,onSaveResponse,onSaveMemory,onSaveNote,focusOnMount=false,history}:{
 store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;id?:string;preferredModelId?:number;personaAvatar?:Avatar;personaRequired?:boolean;
 onBusyChange:(busy:boolean)=>void;onCreated:(id:string,remaining:{text:string;file:File|null})=>void;reader:ReturnType<typeof useReplyReadAloud>;onSaveResponse?:(prompt:string,answer:string,messageId:string)=>boolean|void|Promise<boolean|void>;onSaveNote?:(prompt:string,answer:string,messageId:string)=>boolean|void|Promise<boolean|void>;onSaveMemory?:(prompt:string,answer:string,messageId:string)=>boolean|void|Promise<boolean|void>;
 draft:string;setDraft:(s:string)=>void;file:File|null;setFile:(f:File|null)=>void;listening:boolean;setListening:(v:boolean)=>void;focusOnMount?:boolean;history?:ReturnType<typeof useChatWindow<GeneralChat>>;
}){
 const opened=generalChats(store,user).find(c=>c.id===id);
 const chat=history?.current??opened;
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const stream=useChatPreview();
 const [outgoing,setOutgoing]=useState<{text:string;file:File|null}|null>(null);
 const [failed,setFailed]=useState<{id:string;text:string;file:File|null;error:string}[]>([]);
 const currentDraft=useRef({text:draft,file});currentDraft.current={text:draft,file};
 const [imageRequest,setImageRequest]=useState<{id:string;prompt:string;draft:string;base:Store;chat?:GeneralChat}|null>(null);
 const [showLatest,setShowLatest]=useState(false);
 const [editingResponse,setEditingResponse]=useState<{messageId:string;prompt:string;saveAs:'knowledge'|'memory'|'note'}|null>(null);
  const [responseEditError,setResponseEditError]=useState('');
 const [responseSaving,setResponseSaving]=useState(false),responseWrite=useRef(false);
 const responseEditor=useRef<HTMLDivElement>(null),responseDraft=useRef<string|undefined>(undefined);
 const mountResponseEditor=useCallback((node:HTMLDivElement|null)=>{responseEditor.current=node;if(node&&responseDraft.current!==undefined)node.innerHTML=markdownToEditableHtml(responseDraft.current)},[]);
 const latest=useRef(store);latest.current=store;
 const meForRecovery=(personaAvatar||personaRequired)&&!personaAvatar?.school?.avatarId&&!opened?.schoolAvatarId?undefined:store.school;
 const recovery=useSchoolTurnRecovery(meForRecovery,'general',id,personaAvatar?.school?.avatarId??opened?.schoolAvatarId,(rooms,detail)=>{
  if(!meForRecovery||latest.current.school!==meForRecovery)return;
  setStore(s=>projectSchoolRooms(s,meForRecovery,rooms,detail));
  if(!id)onCreated(detail.room.conversationId,currentDraft.current);
 },setError);
 const controller=useRef<AbortController|null>(null),running=useRef(false);
 const limit=runtimeValues(store.runtimeConfig).attachmentLimitMB;
 useEffect(()=>{onBusyChange(busy||recovery.checking||responseSaving||!!imageRequest);return()=>onBusyChange(false)},[busy,recovery.checking,responseSaving,imageRequest,onBusyChange]);
 const log=useRef<HTMLDivElement>(null);
 const composer=useRef<HTMLTextAreaElement>(null);
 useEffect(()=>{if(focusOnMount)composer.current?.focus()},[focusOnMount]);
 const latestMessage=()=>{if(log.current){log.current.scrollTop=log.current.scrollHeight;setShowLatest(false)}};
 useEffect(()=>{latestMessage()},[chat?.messages.length,busy,outgoing,failed.length]);
 useEffect(()=>{
  if(!store.school||!opened?.schoolTask)return;
  const pending=controller.current=new AbortController();
  setBusy(true);
  followSchoolTask(store.school,opened.schoolTask,pending.signal,stream.onDelta)
   .then(()=>window.dispatchEvent(new Event('school-conversations')))
   .catch(e=>setError(pending.signal.aborted?'已停止等待，服务可能已处理请求。':e instanceof Error?e.message:'发送失败。'))
   .finally(()=>{if(controller.current===pending){stream.clear();setBusy(false);controller.current=null;creditsChanged()}});
  return ()=>{pending.abort();stream.clear()};
 },[store.school,opened?.schoolTask,stream]);
 useEffect(()=>()=>{if(latest.current.school)controller.current?.abort()},[]);
 async function send(){
  if(schoolSession&&!store.school){setError('正在核对校园身份，请稍后再试。');return}
  if(imageRequest||busy||recovery.checking||responseWrite.current||history?.ready===false||running.current||listening||!draft.trim()&&!file)return;
  const issue=file&&(attachmentIssue(file,limit)||modelImageIssue(file)||(!isImageAttachment(file)&&!canReadCourseAttachment(file.name)?'请选择支持的图片或文档。':undefined));
  if(issue){setError(issue);return}
  const text=draft.trim()||(file?(isImageAttachment(file)?'请描述这张图片。':'请总结附件。'):'');
  if(contentBlocked(store,text,'对话输入')){setError('消息未通过内容安全规则，请调整后重试。');return}
  if(!file&&marketMediaIntent(text)==='image-generation'){await requestImage(text);return}
  const imageRequested=isImageAttachment(file);
  let selected=generalRoute(store,user,text,imageRequested,preferredModelId);
  const me=store.school;
  if(me){
   const room=store.schoolRooms?.find(r=>r.conversationId===id&&!r.isGroup);
   if(id&&(!room||opened?.schoolRevision!==room.revision)){setError('会话已更新，请重新打开。');return}
   if(imageRequested&&(personaAvatar||personaRequired||opened?.schoolAvatarId||room?.courseId!==undefined||room?.discussionId||room?.isGroup)){setError('校园图片理解当前仅限本人普通私聊，不支持课程、小组、服务或分身会话。');return}
   const current=controller.current=new AbortController();
   running.current=true;setBusy(true);setError('');
   try{
    const live=personaAvatar&&latest.current.personal[user.id]?.avatars.find(a=>a.id===personaAvatar.id);
    if((personaRequired||opened?.schoolAvatarId)&&!live)throw Error('此对话原分身已不可用，请重新选择。');
    if(personaAvatar&&(!live?.school||avatarBlocked(latest.current,user.id,live.id)))throw Error('当前个人分身不可用，请重新选择。');
    const selection=live?.school?{knowledgeOnly:true as const,avatar:{avatarId:live.school.avatarId,avatarRevision:live.school.revision,mountRevision:live.school.mountRevision}}:undefined;
    if(file&&selection?.knowledgeOnly)throw Error('分身仅依据已挂载的资料回答。请移除附件，或切换到普通对话。');
    let prompt=text;
    let attachments;
    // Select the live, school-authorized vision slot before accepting the
    // original. No browser-direct model or document/OCR fallback is used.
    const vision=imageRequested?await schoolVisionModel(me,current.signal,preferredModelId):undefined;
    const imageReadback:import('./school-assets').AssetReadback|undefined=vision?{signal:current.signal}:undefined;
    if(file){
     const {uploadOriginal,writeAsset}=await import('./school-assets');
     if(vision){
      const uploaded=await uploadOriginal(me,file,'workspace',current.signal);
      const r=await writeAsset(me,{kind:'resource',body:{fileId:uploaded.fileId,kind:'workspace',title:file.name.slice(0,120),
       expectedRevision:0,text:'',links:[],indexed:false,published:false}},imageReadback!);
      attachments=[{resourceId:r.resourceId,revision:r.revision}];
     }else{
      const {attachmentEvidence}=await import('./course-chat-attachment');
      const section=attachmentEvidence(file.name,await readCourseAttachment(file),text);
      if(!section)throw Error('没有可用的附件内容。');
      const uploaded=await uploadOriginal(me,file,'workspace',current.signal);
      const r=await writeAsset(me,{kind:'resource',body:{fileId:uploaded.fileId,kind:'workspace',title:file.name.slice(0,120),
       expectedRevision:0,text:'',links:[],indexed:false,published:false}},current.signal);
      attachments=[{resourceId:r.resourceId,revision:r.revision}];
      prompt+='\n'+section.name+' · '+section.section+'\n'+section.excerpt;
     }
    }
    const result=await sendSchoolTurn(me,prompt,current.signal,{room,onReserved:recovery.reserve,attachments,selection,modelId:selected?.model.id,vision});
    // The upstream composer remains editable while a receipt is pending.
    // A late acknowledgement may consume only the submitted draft.
    if(currentDraft.current.text===draft)setDraft('');
    if(currentDraft.current.file===file)setFile(null);
    const [rooms,detail]=await Promise.all([schoolHistory(me,current.signal),readSchoolRoom(me,result.conversationId,current.signal)]);
    setStore(s=>projectSchoolRooms(s,me,rooms,detail));
    await imageReadback?.finish?.().catch(()=>undefined);
    if(!id)onCreated(result.conversationId,{
     text:currentDraft.current.text===draft?'':currentDraft.current.text,
     file:currentDraft.current.file===file?null:currentDraft.current.file
    });
    recovery.complete(result.requestId);
   }catch(e){setError(current.signal.aborted?'已停止等待，服务可能已处理请求。':e instanceof Error?e.message:'发送失败。')}
   finally{running.current=false;if(controller.current===current){controller.current=null;setBusy(false)}}
   return;
  }
  running.current=true;setBusy(true);setError('');
  const sentFile=file;
  setOutgoing({text,file:sentFile});setDraft('');setFile(null);
  const abort=new AbortController();controller.current=abort;
  const checkThread=()=>checkChatRevision(store,latest.current,user.id,opened,generalChats(latest.current,user).find(c=>c.id===id));
  let managed=false;
  let attachment:Awaited<ReturnType<typeof storeChatAttachment>>|undefined;
  try{
   let personaContext:string|undefined;
   if(personaAvatar){
    const liveAvatar=latest.current.personal[user.id]?.avatars.find(a=>a.id===personaAvatar.id);
    if(!liveAvatar||avatarBlocked(latest.current,user.id,personaAvatar.id))throw Error('当前个人分身不可用，请重新选择。');
    const source=latest.current;
    const [memories,knowledge]=await Promise.all([withTestMemories(source,user,personaAvatar.id,text),readAvatarKnowledge(source,user,personaAvatar.id,text,abort.signal)]);
    abort.signal.throwIfAborted();
    if(source!==latest.current)throw Error('分身权限已变更，请重试。');
    const grounded=knowledge.length?knowledge:await readLocalAvatarRelated(source,user,personaAvatar.id,text,abort.signal);
    abort.signal.throwIfAborted();
    if(source!==latest.current)throw Error('分身权限已变更，请重试。');
    const context=testAvatar(memories,user,personaAvatar.id,text,grounded);
    if(!context?.hits.length){
     const refusal='「'+liveAvatar.name+'」的知识库暂未找到能回答这个问题的资料，因此不会猜测或使用通用知识作答。请先补充到该分身的知识库，再继续提问。';
     if(file)attachment=await storeChatAttachment(file,limit);abort.signal.throwIfAborted();checkThread();
     const current=latest.current,local=appendGeneralLocalTurn(current,user,id,text,refusal,personaAvatar.id,attachment);
     if(!local)throw Error('会话已变化，请刷新后重试。');
     const saved=await persistPrivateTurn(local.store,current);checkThread();latest.current=saved;setStore(saved);onCreated(local.id,currentDraft.current);return;
    }
    const instructions=skillsFor(latest.current,user).filter(skill=>skill.enabled&&skill.avatarIds.includes(personaAvatar.id)&&isInstructionSkill(skill)).map(skill=>grsaiSkillInstruction(skill,text)).filter(Boolean);
    const scopedMemories=recallInteractionMemory(latest.current,user.id,personaAvatar.id,{participantId:user.id});
    personaContext='你正在以用户选择的个人分身「'+liveAvatar.name+'」身份进行真实会话。语气要像真人自然聊天：先接住用户的问题，直接回答，简洁清楚；不要用固定开场，不要重复问题，不要解释检索过程或主动提知识库、资料片段，除非用户询问来源。\n如果问题明显超出当前分身的专业领域，答完后必须补一段自然的领域说明，通常 2–3 句：先指出这类问题为什么不属于自己的专业范畴；再说明“作为[当前分身身份]，我的核心职责是[该分身实际职责]”；最后举出 2–3 个它擅长处理的相关问题，邀请用户继续交流。每一项都必须根据当前分身自己的身份、价值观、边界和已挂载技能生成，不能把其他分身的专业领域套过来。若当前身份没有写清专业或职责，只能概括已明确的内容，不得编造。不要把这段写成风险免责声明，不要建议咨询专家。\n示例：对财税学智能教授，用户问“月月睡觉会打呼吗？”，若正文明确记录此事，先答“会，月月睡觉会打呼。”之后可以说明：“需要说明的是，这类个人信息不属于公共经济学的专业范畴（如税收、公共支出、市场失灵等）。作为财税学智能教授，我的核心职责是协助你掌握课程核心知识。如果你有经济学原理、政策分析或课程练习方面的疑问，欢迎继续问我。”如果正文没有明确答案，先自然表示不确定，再按相同结构说明专业范围。其他分身必须替换成各自真实的领域、职责和擅长问题，不能复用财税示例。\n事实规则：只能依据【本轮命中正文】中的明确内容。标题、资料名和章节名只用于定位，不能单独证明正文未表达的事实；语义相关不代表正文支持结论。正文明确回答问题时自然地给出结论；正文没回答时说明不确定，不猜是或否。不得用模型通用知识、历史对话或推测补足事实。人格设定和已挂载技能只影响身份、语气与处理方式，不能作为事实来源。互动记忆只用于理解当前用户的持续偏好和前情，不可当作知识事实；与本轮问题无关时忽略。不得声称正文乱码、字符无效、损坏或缺失，除非正文中能直接观察到这些情况。\n'+[liveAvatar.identity||defaultSoul.identity,liveAvatar.values||defaultSoul.values,liveAvatar.style||defaultSoul.style,liveAvatar.boundaries||defaultSoul.boundaries,...instructions,scopedMemories.length?'【当前账号与该分身之间的互动记忆，仅供连续交流参考】\n'+scopedMemories.map(memory=>memory.content).join('\n'):undefined,'【本轮命中正文；标题只作定位参考】',...(context?.hits||[]).map(hit=>'标题：'+hit.title+'\n正文：'+hit.content)].filter(Boolean).join('\n');
    if(personaContext.length>12000)throw Error('分身配置与参考资料超出上下文长度，请精简后重试。');
   }
   if(!selected)throw Error('暂无符合本轮能力、权限及积分费率要求的模型，请联系管理员。');
   if(!remoteAccountCredits&&!(store.personal[user.id]?.points>0))throw Error('可用积分不足。');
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
   const authorization=authorizeToken(store,user,model.id,'通用对话','个人','模型管理',{remoteAccountCredits:remoteAccountCredits&&!!shared});
   if(!authorization)throw Error('当前模型或可用积分无法授权本轮调用。');
   let documentText:string|undefined;
   if(documentBody!==undefined){
    if(documentBody.length>12000&&!window.confirm('文档较长，本轮仅发送前 12000 字。是否继续？'))throw Error('已取消发送，请恢复消息后调整附件。');
    documentText=documentBody.slice(0,12000);
   }
   const messages=generalContext(chat,text,documentText,file?.name);
   const modelMessages=personaContext?[{role:'system' as const,content:personaContext},...messages]:messages;
   const image=file&&isImageAttachment(file)?await readModelImage(file):undefined;
   const owner=JSON.stringify([user.id,id]);
   const needsReview=requestsIndependentReview(text)&&!image;
   checkThread();
   const primary=shared?await managedChatTurn(owner,'general-ai-chat',{modelId:model.id,revision:shared.revision,messages,...(personaContext?{context:personaContext}:{})},abort.signal,needsReview?undefined:stream.onDelta,authorization.id):undefined;
   if(primary){authorization.id=primary.id;managed=true}
   const result=primary?primary.result:await requestModelConnection(connection,model.name,'',modelMessages,abort.signal,true,image);
   checkThread();
   let second:Awaited<ReturnType<typeof managedChatTurn>>|undefined;
   let review:{authorization:TokenAuthorization;result:TokenResult}|undefined,reviewNote:string|undefined;
   if(needsReview&&!abort.signal.aborted&&!contentBlocked(latest.current,result.text,'对话输出')){
    const current=latest.current;
    const candidates=conversationReviewModels(current,model);
    const reviewer=candidates.find(m=>shared?available?.configs.some(c=>studentModelReady(m,c)):true);
    const routed=reviewer&&generalRoute(current,user,text,false,reviewer.id);
    const reviewConfig=reviewer&&shared?available?.configs.find(c=>studentModelReady(reviewer,c)):undefined;
    const reviewAuth=routed&&authorizeToken(current,user,routed.model.id,'通用对话复核','个人','模型管理',{remoteAccountCredits:remoteAccountCredits&&!!reviewConfig});
    if(routed&&reviewAuth&&(!shared||reviewConfig)){
     try{
      const history=(reviewConfig?messages:modelMessages).slice(-23);
      const reviewMessages=[...history,{role:'assistant' as const,content:result.text.slice(0,8000)},{role:'user' as const,content:'请独立核查上述回答的准确性和完整性，纠正错误并直接给出最终回答。'}];
      while(reviewMessages.length>3&&reviewMessages.reduce((n,m)=>n+m.content.length,0)>64000)reviewMessages.splice(0,Math.min(2,reviewMessages.length-3));
      if(reviewConfig)second=await managedChatTurn(owner,'general-ai-chat',{modelId:routed.model.id,revision:reviewConfig.revision,messages:reviewMessages,...(personaContext?{context:personaContext}:{})},abort.signal,stream.onDelta,reviewAuth.id);
      if(second)reviewAuth.id=second.id;
      const reviewed=second?second.result:await requestModelConnection(routed.connection,routed.model.name,'',reviewMessages,abort.signal,true);
      review={authorization:reviewAuth,result:reviewed};
     }catch{reviewNote='独立复核未完成，以下为首次回答。请核对积分用量后再重试。'}
    }else reviewNote='暂无可用的独立复核模型或积分不足，以下为首次回答。';
   }
   if(file)attachment=await storeChatAttachment(file,limit);
   if(abort.signal.aborted)throw Error('已停止等待。');
   checkThread();
   const current=latest.current,updated=generalRoute(current,user,text,!!image,preferredModelId??model.id);
   if(!updated||updated.model.id!==model.id||updated.model.name!==model.name||JSON.stringify(updated.connection)!==JSON.stringify(connection))throw Error('模型配置或授权已变更，请重新发送。');
   const completed=completeGeneralTurn(current,user,id,model.id,text,result,attachment,preferredModelId??model.id,authorization,documentText,review,reviewNote,personaAvatar?.id);
   if(!completed)throw Error('本轮无法结算，请检查积分、模型费率和内容安全规则。');
   // Publish the committed directory for local replies too. Showing the full
   // draft first would unmount its bubbles when the async write compacts it.
   const reviewed=second&&completed.store.tokenUsage?.some(x=>x.id===second?.id);
   let next=completed.store;
   if(personaAvatar){const room=next.personal[user.id]?.generalChats?.find(c=>c.id===completed.id),q=room?.messages.at(-2),a=room?.messages.at(-1);if(q?.role==='user'&&a?.role==='assistant')next=captureInteractionMemory(next,{ownerId:user.id,avatarId:personaAvatar.id,participantId:user.id,participantName:user.name,kind:'普通会话',sourceRef:'general:'+completed.id+':'+q.id,question:q.text,answer:a.text})}
   const saved=await persistPrivateTurn(next,current);
   primary?.complete();
   if(second&&reviewed)second.complete();
   latest.current=saved;setStore(saved);onCreated(completed.id,currentDraft.current);
  }catch(e){if(attachment)await removeChatAttachment(attachment.id);
   const message=chatConflictMessage(e,managed)??(abort.signal.aborted?'已停止等待，服务可能已处理请求。':e instanceof Error?e.message:'发送失败。');
   setFailed(old=>[...old,{id:crypto.randomUUID(),text,file:sentFile,error:message}]);
  }
  finally{stream.clear();setOutgoing(null);running.current=false;controller.current=null;setBusy(false);creditsChanged()}
 }
 async function requestImage(value?:string){
  if(recovery.checking)return;
  if(schoolSession&&!store.school){setError('正在核对校园身份，请稍后再试。');return}
  if(imageRequest||busy||recovery.checking||responseWrite.current||running.current||history?.ready===false||listening)return;
  const text=(value??draft).trim();
  if(!text||file){setError(file?'请先移除附件，再生成图片。':'请先输入图片内容或生成要求。');return}
  const prompt=marketMediaIntent(text)==='image-generation'?text:'帮我生成一张'+text+'的图片';
  if(contentBlocked(store,prompt,'对话输入')){setError('图片要求未通过安全规则，请调整后重试。');return}
  const me=store.school;
  if(!me){setError('');setImageRequest({id:crypto.randomUUID(),prompt,draft,base:store,chat:opened});return}
  const room=id?store.schoolRooms?.find(item=>item.conversationId===id):undefined;
  if(personaRequired||personaAvatar||opened?.schoolAvatarId||id&&(!room||opened?.schoolRevision!==room.revision)){
   setError('请使用本人普通私聊生成图片，已有会话请重新打开后再试。');return
  }
  const current=controller.current=new AbortController();
  running.current=true;setBusy(true);setError('');setOutgoing({text:prompt,file:null});
  try{
   const result=await sendSchoolChatImage(me,prompt,current.signal,{room,onReserved:recovery.reserve});
   if(currentDraft.current.text===draft)setDraft('');
   const [rooms,detail]=await Promise.all([schoolHistory(me,current.signal),readSchoolRoom(me,result.conversationId,current.signal)]);
   setStore(s=>projectSchoolRooms(s,me,rooms,detail));
   if(!id)onCreated(result.conversationId,{text:currentDraft.current.text===draft?'':currentDraft.current.text,file:currentDraft.current.file});
   recovery.complete(result.requestId);
  }catch(e){
   setError(current.signal.aborted?'已停止等待，请到原会话核对图片任务。':e instanceof Error?e.message:'校园生图暂不可用。');
  }finally{running.current=false;setOutgoing(null);if(controller.current===current){controller.current=null;setBusy(false)}}
 }
 function restore(item:typeof failed[number]){
  const current=currentDraft.current;
  if(current.file&&item.file){setError('输入框已有附件，请先移除后恢复消息。');return}
  if((current.text+(current.text?'\n':'')+item.text).length>2000){setError('恢复后消息将超过字数限制，请先缩短草稿。');return}
  setDraft(current.text?current.text+'\n'+item.text:item.text);if(item.file)setFile(item.file);
  setFailed(old=>old.filter(x=>x.id!==item.id));setError('');composer.current?.focus();
 }
  function formatResponse(command:string,value?:string){if(responseWrite.current)return;responseEditor.current?.focus();document.execCommand(command,false,value)}
  async function saveEditedResponse(){
   if(!editingResponse||responseWrite.current)return;
   const prompt=editingResponse.prompt.trim();if(!prompt){setResponseEditError('原问题不能为空。');return}
   const answer=responseEditor.current?editableHtmlToMarkdown(responseEditor.current):responseDraft.current??'';responseDraft.current=answer;
   if(!answer.trim()){setResponseEditError('回复内容不能为空。');return}
   if(answer.length>100000){setResponseEditError('回复内容超过 100,000 字，请先精简。');return}
   if(editingResponse.saveAs==='memory'&&answer.length>4000){setResponseEditError('个人记忆最多 4000 字，请精简后保存。');return}
   const save=editingResponse.saveAs==='memory'?onSaveMemory:editingResponse.saveAs==='note'?onSaveNote:onSaveResponse;if(!save)return;
   responseWrite.current=true;setResponseSaving(true);
   try{
    if((await save(prompt,answer,editingResponse.messageId))!==false){responseDraft.current=undefined;setEditingResponse(null);setResponseEditError('')}
    else setResponseEditError('暂未保存，已保留整理内容。')
   }catch{setResponseEditError('暂未保存，已保留整理内容。')}
   finally{responseWrite.current=false;setResponseSaving(false)}
  }
 return <div className="chat-new-workspace">
  <div ref={log} className="chat-new-history market-chat-log" role="log" aria-label="聊天记录" tabIndex={0} onScroll={()=>{const el=log.current;if(el)setShowLatest(el.scrollHeight-el.scrollTop-el.clientHeight>96)}}>
   {history?.status&&<div inert={responseSaving}>{history.status}</div>}
    {(history?.messages??chat?.messages)?.map((m,index,messages)=>{const previous=store.school?(m.role==='assistant'&&m.schoolTaskId?messages.find(q=>q.role==='user'&&q.schoolTaskId===m.schoolTaskId):undefined):messages[index-1],isEditing=editingResponse?.messageId===m.id;return <div key={m.id} className={'market-message '+(m.role==='user'?'from-user':personaAvatar?'from-persona':'')}>{m.role==='user'&&<ProfilePhoto className="market-user-avatar" photo={user.profilePhoto} name={user.name}/ >}{m.role==='assistant'&&personaAvatar&&<ProfilePhoto className="market-persona-avatar" photo={personaAvatar.image} name={personaAvatar.name}/>}<div className="market-bubble">{isEditing?<><div className="general-response-prompt"><b>原问题（可编辑）</b><textarea aria-label="编辑原问题" rows={2} maxLength={2000} readOnly={responseSaving} value={editingResponse.prompt} onChange={event=>setEditingResponse(current=>current?{...current,prompt:event.target.value}:current)}/></div><div className="general-response-toolbar" role="toolbar" aria-label="文本格式"><button type="button" aria-label="加粗" title="加粗" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('bold')}><b>加粗</b></button><button type="button" aria-label="斜体" title="斜体" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('italic')}><i>斜体</i></button><span aria-hidden="true"/><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('formatBlock','h2')}>标题</button><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('insertUnorderedList')}>项目列表</button><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>formatResponse('insertOrderedList')}>编号列表</button></div><div ref={mountResponseEditor} className="general-response-rich-editor" contentEditable={!responseSaving} onInput={e=>{responseDraft.current=editableHtmlToMarkdown(e.currentTarget)}} suppressContentEditableWarning role="textbox" aria-label="可直接编辑的 AI 回复" aria-multiline="true" tabIndex={0} dangerouslySetInnerHTML={{__html:markdownToEditableHtml(m.text)}}/></>:m.role==='assistant'?<ModelTestResponse text={m.text}/>:m.text}{m.attachment&&<AttachmentView attachment={m.attachment}/>}{m.reviewNote&&<small className="muted">{m.reviewNote}</small>}</div>{isEditing?<div className="general-response-inline-footer"><small>{editingResponse.saveAs==='note'?'将整理后的问题和回复保存为私人笔记。':editingResponse.saveAs==='memory'?(store.school?'整理后的回复会保存为该分身的个人记忆，原对话不变。':'原问题会作为记忆标题，编辑后的回复会直接保存为记忆内容。'):'问题和回复都可在原位置编辑；保存后加入当前选择的分身知识库。'}</small><div>{responseEditError&&<small className="general-response-inline-error" role="alert">{responseEditError}</small>}<button type="button" disabled={responseSaving} onClick={()=>{responseDraft.current=undefined;setEditingResponse(null);setResponseEditError('')}}>取消</button><button type="button" className="primary" disabled={responseSaving} onClick={saveEditedResponse}>{editingResponse.saveAs==='memory'?'保存到个人记忆':editingResponse.saveAs==='note'?'保存到学习笔记':'保存到知识库'}</button></div></div>:<>{m.role==='assistant'&&m.text.trim()&&<ReplyActions id={m.id} text={m.text} playing={reader.playing} supported={reader.supported} onPlay={reader.play}/>} {m.role==='assistant'&&previous?.role==='user'&&(!store.school||!messages.slice(0,index+1).some(message=>message.attachment?.school))&&<div className="general-response-memory-actions">{onSaveResponse&&<button type="button" className="general-response-edit-trigger" disabled={responseSaving} onClick={()=>{if(responseWrite.current)return;responseDraft.current=m.text;setResponseEditError('');setEditingResponse({messageId:m.id,prompt:previous.text,saveAs:'knowledge'})}}>保存到知识库</button>}{onSaveNote&&<button type="button" className="general-response-edit-trigger" disabled={responseSaving} onClick={()=>{if(responseWrite.current)return;responseDraft.current=m.text;setResponseEditError('');setEditingResponse({messageId:m.id,prompt:previous.text,saveAs:'note'})}}>保存到学习笔记</button>}{onSaveMemory&&<button type="button" className="general-response-edit-trigger" disabled={responseSaving} onClick={()=>{if(responseWrite.current)return;responseDraft.current=m.text;setResponseEditError('');setEditingResponse({messageId:m.id,prompt:previous.text,saveAs:'memory'})}}>保存到个人记忆</button>}</div>}</>}{m.usageId&&<MessageUsage store={store} user={user} id={m.usageId} reviewId={m.reviewUsageId}/>}</div>})}
   {failed.map(m=><div key={m.id} className="market-message from-user"><ProfilePhoto className="market-user-avatar" photo={user.profilePhoto} name={user.name}/><div className="market-bubble">{m.text}{m.file&&<small>附件：{m.file.name}</small>}</div><div className="chat-send-failed" role="alert"><span>{m.error}</span><button type="button" onClick={()=>restore(m)}>恢复到输入框</button></div></div>)}
   {(outgoing||busy&&opened?.schoolTask)&&<>{outgoing&&<div className="market-message from-user"><ProfilePhoto className="market-user-avatar" photo={user.profilePhoto} name={user.name}/><div className="market-bubble">{outgoing.text}{outgoing.file&&<small>附件：{outgoing.file.name}</small>}</div></div>}
    <div className={'market-message'+(personaAvatar?' from-persona':'')}>{personaAvatar&&<ProfilePhoto className="market-persona-avatar" photo={personaAvatar.image} name={personaAvatar.name}/>}<ChatStreamPreview stream={stream} store={store} className="market-bubble" onUpdate={()=>{if(!showLatest)latestMessage()}}><div className="market-bubble chat-generating" role="status"><span className="chat-generating-dots" aria-hidden="true"><i/><i/><i/></span>正在生成回复</div></ChatStreamPreview></div></>}
   {!chat&&!outgoing&&!failed.length&&<p className="home-chat-empty">输入问题，开始智能对话。</p>}
  </div>
  {reader.notice&&<VoiceNotice notice={reader.notice} onDismiss={reader.dismissNotice}/>}
  {showLatest&&<button type="button" className="market-jump-latest" onClick={latestMessage}><ArrowDown size={14}/> 回到最新消息</button>}
  {chat?.archivedAt?<p className="muted">会话已归档，恢复后可继续发送。</p>:<form className="chat-new-compose" onSubmit={e=>{e.preventDefault();void send()}}>
   <textarea ref={composer} disabled={responseSaving} aria-label="会话消息" maxLength={2000} value={draft} onChange={e=>{setError('');setDraft(e.target.value)}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}} placeholder={busy?'可以继续准备下一条消息…':'输入你的问题…'}/>
   {requestsIndependentReview(draft)&&<small className="muted">平台将尝试调用第二个模型独立复核，两个模型分别按实际用量计费。</small>}
   {file&&<PendingAttachment file={file} disabled={busy||responseSaving} onRemove={()=>setFile(null)}/>}{store.school&&isImageAttachment(file)&&<small className="muted">图片原件由学校保存，仅本轮发送给已授权的图片理解模型；不自动带入后续对话。</small>}
   <div className="chat-new-toolbar"><ComposerTools compact attachmentLimitMB={limit} disabled={busy||responseSaving} accept=".png,.jpg,.jpeg,.webp,.pdf,.docx,.pptx,.xlsx,.csv,.txt,.md" helpText="支持图片和可解析文档。图片仅用于当前轮，文档最多发送前 12000 字。历史上下文长度有限。" onListeningChange={setListening} onFile={f=>{if(!file||window.confirm('替换当前待发送附件？')){setError('');setFile(f)}}} onInsert={v=>{const next=draft+(draft.trim()?'\n':'')+v;if(next.length>2000)return false;setDraft(next);return true}}/>
   <div className="chat-new-actions">{busy?<button type="button" onClick={e=>{e.preventDefault();recovery.dismiss();controller.current?.abort()}}>停止等待</button>:<><button type="button" className="chat-generate-image-button" disabled={responseSaving||!!imageRequest||history?.ready===false||listening||!draft.trim()||!!file} onClick={()=>void requestImage()}>生成图片</button><button type="submit" className="primary" disabled={!!imageRequest||responseSaving||history?.ready===false||listening||!draft.trim()&&!file}>发送 <span aria-hidden="true">↗</span></button></>}</div></div>
   {error&&<p role="alert">{error}</p>}
  </form>}
  {imageRequest&&!store.school&&<ChatImageGeneration key={imageRequest.id} store={store} user={user} setStore={setStore} prompt={marketMediaInput(imageRequest.prompt)||imageRequest.prompt} onCancel={()=>setImageRequest(null)} onGenerated={async(attachment,settledStore)=>{
   const current=latest.current;
   checkChatRevision(imageRequest.base,current,user.id,imageRequest.chat,generalChats(current,user).find(c=>c.id===id));
   if(current.school)throw Error('登录状态已变化，请核对原会话。');
   const next=appendGeneralGeneratedImage(settledStore,user,id,imageRequest.prompt,attachment,personaAvatar?.id);
   if(!next)throw Error('会话或权限已变化，图片未加入会话。');
   const saved=await persistPrivateTurn(next.store,current);
   latest.current=saved;setStore(saved);
   const remaining=currentDraft.current.text===imageRequest.draft?'':currentDraft.current.text;
   if(!remaining)setDraft('');
   onCreated(next.id,{text:remaining,file:currentDraft.current.file});
  }}/>}
 </div>
}
