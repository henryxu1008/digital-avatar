import {readPointer,recoveryScope,rememberPointer,forgetPointer,dismissPointer} from './recovery-pointer';
import {schoolSession} from './school-session';
import {marketWorkspace,workspaceKey,workspacePrincipal} from './market-workspace-data.ts';
import {marketEnabled} from './service-market-route.ts';
import {refreshMarket,useMarketCatalog,visitorCommand,useMarketRoomEdit,readMarketRequestStatus,type MarketRequestStatus} from './market-catalog.ts';
import {purchase,waitForMarketTask,acknowledgePurchase} from './market-purchase.ts';
import {useServiceRetrieval} from './service-retrieval';
import {ServiceReceipt} from './commerce-list';
import {avatarHref,visitorHref} from './app-routes';
import {parsePublic} from './consultation';
import {currentNavigationState,currentRoute,navigateTo,onTraversal} from './browser-navigation';
import {ModelTestResponse} from './model-test-response';
import {VoiceNotice} from './voice-notice';
import {VisitorRecharge,PaymentLedgerPanel,remotePayments,marketPayments} from './payment-ui';
import type {PaymentLedger} from './payment-ui';
import {MemoryChatEntry} from './remote-memory';
import {courseQAForCourse} from './identity';
import {remoteMemory} from './memory-client';
import {providerKey} from './provider-catalog';
import {getPlatformBrand} from './platform-brand';
import {PlatformBrandMark,brandName} from './platform-brand-mark';
import {AttachmentView,PendingAttachment,storeChatAttachment,removeChatAttachment,attachmentIssue} from './chat-attachments';
import {runtimeValues} from './runtime-settings';
import {ComposerTools} from './composer-tools';
import {useReplyReadAloud} from './reply-read-aloud';
import {ConversationVoiceControls} from './conversation-voice-controls';
import {ReplyActions} from './reply-actions';
import {VisitorSessionList,VisitorConversationEmpty} from './visitor-session-list';
import {VisitorNavIcon} from './visitor-nav-icon';
import {ProductFeedbackForm} from './product-feedback-ui';
import {translate} from './i18n';
import {ServiceUsagePanel} from './service-usage-panel';
import {makeVisitorCredential} from './visitor-auth';
import {useState,useEffect,useLayoutEffect,useRef} from 'react';
import {VisitorLanguageSelect} from './language-switch';
import {VisitorProfilePanel} from './visitor-profile-panel';
import {VisitorAccountLedger} from './visitor-account-ledger';
import {ProfilePhoto} from './profile-photo-field';
import {VisitorContactChoice} from './visitor-contact-choice';
import type {VisitorContactKind} from './visitor-contact-choice';
import {recordMarketplaceEntry} from './product-attribution';
import type {Dispatch,SetStateAction,ReactNode} from 'react';
import {learningModes} from './identity';
import {CourseCitation} from './course-citation';
import {courseAssistantGuidance,courseAssistantSettings} from './training-commerce';
import {courseWebSearchPolicy} from './model-routing';
import type {Store,LearningMode} from './identity';
import {courseRetrievalKey,retrieveCourseDocument} from './course-assistant-retrieval';
import type {DocumentHit} from './course-file-meta';
import type {DocumentSection} from './course-file-meta';
import {canReadCourseAttachment,readCourseAttachment,attachmentEvidence} from './course-chat-attachment';
import type {DiscoverAgent} from './agent-directory';
import {marketEntries,resolveMarketEntry,marketSessions,appendMarketMessage,visitorAccounts,openVisitorAccount,visitorKey,serviceTurnEstimate,serviceSendIssue,prepareCourseTurn,completeCourseTurn,completeExternalMarketTurn,startMarketConversation,updateMarketConversation} from './market-conversations';
import {modelConnection,isLocalConnection,configuredModel,requestModelConnection} from './model-connection';
import type {GrsaiRegion,GrsaiResult} from './grsai-client';
import {grsaiMarketModels,grsaiMarketMessages} from './grsai-market';
import type {MarketPrincipal,MarketEntry} from './market-conversations';
import './market-workspace.css';
import './visitor-sidebar.css';
import {marketMediaIntent} from './market-media';
import {MarketMediaConfirm} from './market-media-confirm';
import {useProductPage} from './product-pages';
import {MarketDirectory} from './market-directory';
import {VisitorPublicWorks} from './visitor-public-works';
import {VisitorAuthLayout} from './visitor-auth-layout';
import {checkVisitorCode,contactKind,normalizeContact,sendVisitorCode,verificationIsDemo} from './visitor-verification';
import type {VerificationChallenge} from './visitor-verification';
import {spendablePoints} from './wallet-allocation';
import {textFallbacks,runTextFailover,credentialFingerprint} from './model-failover';
import {isImageAttachment,readModelImage,modelImageIssue} from './model-image-input';
import {effectivePointRates,modelPointRates,affordableFallback} from './model-point-pricing';
import {usesModelRates} from './service-policy';
import {retailPointRates} from './creator-pricing';
import {requestPublishedMarketChat,initializeLocalDemoCatalog} from './market-managed-chat';
import {ChatStreamPreview,useChatPreview} from './chat-stream-preview';
import {persistPrivateTurn} from './local-persistence';
import {useChatWindow,useChatDirectory,useChatMatches,checkChatRevision,chatConflictMessage} from './chat-history';
import {HistoryReadStatus} from './history-list';
import {selectProjectVisitor} from './local-persistence';
import {authenticateGuest,checkGuestContact,registerGuest} from './visitor-commands';
import {SpeakerIcon} from './reply-read-aloud';
import {personalMarketPublication} from './personal-market-publication';
import {accountBalance,creditsChanged,remoteAccountCredits} from './account-credits-client';
import {createPortal} from 'react-dom';
function MarketChatAvatar({image,name}:{image?:string;name:string}){
 const [failed,setFailed]=useState(false);
 return <span className="market-chat-mark" aria-hidden="true">{image&&!failed?<img src={image} alt="" onError={()=>setFailed(true)}/>:<span className="market-avatar-initial">{Array.from(name.trim())[0]||'分'}</span>}</span>;
}

type SetStore=Dispatch<SetStateAction<Store>>;
type Shared={store:Store;setStore:SetStore;platform:DiscoverAgent[]};
type MarketDraft={text:string;product:string;file?:File;mode?:LearningMode;sources?:string[];baseline?:string};
function ModelConnectionDisclosure({enabled,children}:{enabled?:boolean;children:ReactNode}){return enabled?<details className="market-model-disclosure"><summary>模型连接设置</summary>{children}</details>:<>{children}</>}
export function MarketConversation({store,setStore,platform,principal,entryKey,drafts,initialText,sessionId:requestedSession,preferredModelId,onBusyChange,onVisitorLogin,feedbackInSidebar,hideFeedback,catalogPresentation,managedPlatform,voiceControlsHost,embeddedWorkspace}:{catalogPresentation?:boolean;managedPlatform?:boolean;feedbackInSidebar?:boolean;hideFeedback?:boolean;voiceControlsHost?:HTMLElement|null;embeddedWorkspace?:boolean;principal:MarketPrincipal;entryKey:string;sessionId?:string;initialText?:string;preferredModelId?:number;onBusyChange?:(busy:boolean)=>void;onVisitorLogin?:(text:string)=>void;drafts?:Map<string,MarketDraft>}&Shared){
 const unified=marketWorkspace(store);
 const roomEdit=useMarketRoomEdit(store,principal,(id,change)=>setStore(s=>updateMarketConversation(s,principal,id,change)));
 const actor=unified&&workspacePrincipal(unified,principal);
 const scope=actor?recoveryScope('market',store.school?.school,actor.role,actor.sub,entryKey,requestedSession||'new'):undefined;
 const currentScope=useRef(scope);currentScope.current=scope;
 const [unconfirmed,setUnconfirmed]=useState<{scope?:string;requestId:string;question:string}>();
 const [bound,setBound]=useState<{scope?:string;source?:string;id:string}>();
 const [receiptFocus,setReceiptFocus]=useState<{scope:string;room:string;requestId:string;revision:number;total:number;after:number}>();
 const sessionId=bound&&bound.scope===scope&&bound.source===requestedSession?bound.id:requestedSession;
 const resolved=resolveMarketEntry(store,platform,entryKey,principal);
 const entry=resolved?.products.length?resolved:undefined;
 const draftKey=sessionId||entryKey; const selectedChat=marketSessions(store,principal).find(c=>c.agentKey===entryKey&&(sessionId?c.id===sessionId:!c.archivedAt));
 const currentCall=unified?.state.calls.find(c=>workspaceKey(c)===entryKey&&c.conversationId===selectedChat?.id);
 const published=unified?.state.items.find(item=>workspaceKey(item)===entryKey);
 const baseline=unified&&published?JSON.stringify([unified.state.actor?.sub,entryKey,
  currentCall?.conversationId,currentCall?.revision??unified.state.counts[published.id+'/'+published.version]??0]):undefined;
 const editingFrom=useRef(drafts?.get(draftKey)?.baseline);
 const officialVisitor='visitorId' in principal&&!!entry;
 // Published resource services are always routed through the platform gateway,
 // including when opened from an existing conversation (whose picker kind is history).
 const platformManaged=!!unified||!!managedPlatform||entry?.key.startsWith('service:')===true;
 // Published resource services must use the platform model and billing route,
 // including in the local workspace. The local balance preflight is skipped
 // separately when the development server does not expose that endpoint.
 const managedCatalog=officialVisitor||!!catalogPresentation||platformManaged;
 const serverBilled=managedCatalog&&remoteAccountCredits;
 const personalPublication=!unified&&(officialVisitor||catalogPresentation||platformManaged)&&entry?.ownerId?personalMarketPublication(store,entry):undefined;
 const [localVoice,setLocalVoice]=useState<{key:string;id:string}>();
 const localVoiceKey=personalPublication?.service.id;
 useEffect(()=>{
  if(unified||!officialVisitor&&!catalogPresentation&&!platformManaged)return;
  let active=true;
  initializeLocalDemoCatalog(store).then(voices=>{if(active)setLocalVoice(localVoiceKey&&voices[localVoiceKey]?{key:localVoiceKey,id:voices[localVoiceKey]}:undefined)}).catch(()=>{if(active)setLocalVoice(undefined)});
  return()=>{active=false};
 },[officialVisitor,catalogPresentation,platformManaged,localVoiceKey,store]);
 const publishedVoiceId=entry?.key.startsWith('service:platform:')?store.platformAgents?.find(a=>a.id===entry.products[0]?.skillId)?.voicePresetId:localVoice?.key===localVoiceKey?localVoice?.id:undefined;
 const publishedService=entry?.key.startsWith('service:platform:')?{id:entry.products[0].id,version:entry.products[0].updatedAt}:personalPublication?.service;
 const chatHistory=useChatWindow(store,selectedChat,false,receiptFocus?.scope===scope?receiptFocus:undefined),conversation=chatHistory.current;
 const reader=useReplyReadAloud(chatHistory.playback,onVisitorLogin||(officialVisitor||catalogPresentation||platformManaged)&&!publishedVoiceId?{disabled:true}:publishedVoiceId&&publishedService?{publishedVoice:{presetId:publishedVoiceId,service:publishedService}}:undefined);
 const [text,setText]=useState(()=>initialText||drafts?.get(draftKey)?.text||''),[product,setProduct]=useState(()=>drafts?.get(draftKey)?.product||''),[notice,setNotice]=useState('');
 useEffect(()=>{
  if(!scope||!unified||!actor)return;
  const id=readPointer(scope);
  if(!id)return;
  const saved=unified.state.calls.find(row=>row.requestId===id&&workspaceKey(row)===entryKey);
  const life=new AbortController();
  const signal=!unified.visitor&&schoolSession?schoolSession.guardRead(life.signal):life.signal;
  function confirmed(row:Pick<MarketRequestStatus,'conversationId'|'requestId'|'id'|'version'|'status'|'revision'>,position?:MarketRequestStatus){
   if(signal.aborted||currentScope.current!==scope||readPointer(scope)!==id)return;
   if(row.status==='revoked'||!unified!.entries.some(e=>e.key===entryKey)||
     requestedSession&&!requestedSession.startsWith('draft:')&&row.conversationId!==requestedSession){forgetPointer(scope,id!);return}
   // A racing catalog refresh can precede the exact receipt's transaction.
   // Let the next catalog snapshot provide the matching authorized room.
   const current=unified!.state.calls.find(r=>r.conversationId===row.conversationId&&workspaceKey(r)===entryKey);
   if(!current||current.revision!==row.revision||current.archivedAt)return;
   if(position)setReceiptFocus({scope:scope!,room:row.conversationId,requestId:id!,revision:row.revision,total:position.total,after:position.after});
   if(unconfirmed&&unconfirmed.scope===scope&&unconfirmed.requestId===id){
    const original=unconfirmed.question;
    setText(value=>value.trim()===original?'':value);setUnconfirmed(undefined);
   }
   setBound(old=>old?.scope===scope&&old?.id===row.conversationId?old:{scope,source:requestedSession,id:row.conversationId});
   void acknowledgePurchase(actor!,row).catch(()=>{});
   // Read-only recovery: never call purchase, resolve-invoke or a model.
   if(row.status==='completed'||row.status==='failed'){forgetPointer(scope,id!);setNotice('已按原请求确认服务记录。')}
   else if(row.status==='uncertain')setNotice('正在核对费用与结果，请勿重复提交。');
  }
  // Last turn is normally fully projected. Older turns or trimmed answers
  // need the exact request's authorized history position, not a guess.
  if(saved?.archivedAt){forgetPointer(scope,id);return}
  if(saved&&unified.state.calls.find(r=>r.conversationId===saved.conversationId)===saved&&
      (saved.status!=='completed'||typeof saved.answer==='string'))confirmed(saved);
  else if(unified.entries.some(e=>e.key===entryKey))
   void readMarketRequestStatus(unified,entryKey,id,signal).then(row=>confirmed(row,row)).catch(()=>{
    if(!signal.aborted&&currentScope.current===scope&&readPointer(scope)===id)
     // Do not replace the more specific transport error from the active
     // click with a generic missing-receipt hint. A reload has no such error.
     setNotice(previous=>previous||'上次请求尚未确认，请先核对原请求及服务记录。');
   });
  return()=>life.abort();
 },[unconfirmed,unified,scope,entryKey,requestedSession,actor]);
 const [mediaConfirmText,setMediaConfirmText]=useState('');
 const [mode,setMode]=useState<LearningMode>(()=>drafts?.get(draftKey)?.mode||'课堂答疑');
 const [sources,setSources]=useState<string[]|undefined>(()=>drafts?.get(draftKey)?.sources);
 const composeRef=useRef<HTMLTextAreaElement>(null);
 const latestStore=useRef(store);latestStore.current=store;
 const [listening,setListening]=useState(false);
 const [pendingFile,setPendingFile]=useState<File|null>(()=>drafts?.get(draftKey)?.file||null),[sending,setSending]=useState(false);
 const [pendingTurn,setPendingTurn]=useState<{text:string;fileName?:string}>();const sendingRef=useRef(false);
 const stream=useChatPreview();
 useEffect(()=>{onBusyChange?.(sending);return()=>onBusyChange?.(false)},[sending,onBusyChange]);
 const mediaIntent=!unified&&!pendingFile?marketMediaIntent(text):undefined;
 const confirmMedia=!!mediaIntent&&mediaConfirmText===text.trim();
 const attachmentLimitMB=runtimeValues(store.runtimeConfig).attachmentLimitMB,attachmentError=pendingFile?attachmentIssue(pendingFile,attachmentLimitMB):undefined;
 const [primaryKeys,setPrimaryKeys]=useState<Record<string,string>>({}),region:GrsaiRegion='domestic';
 const [backupKeys,setBackupKeys]=useState<Record<number,{fingerprint:string;value:string}>>({});
 const abortRef=useRef<AbortController|undefined>(undefined);
 useEffect(()=>{
  // Background refresh is not consent to resubmit a draft against a later
  // conversation version. Retain the version observed before typing.
  if(!text.trim())editingFrom.current=undefined;
  else editingFrom.current??=baseline;
  if(!drafts)return;
  if(text||product||pendingFile||mode!=='课堂答疑'||sources!==undefined)
   drafts.set(draftKey,{text,product,file:pendingFile||undefined,mode,sources,baseline:editingFrom.current});
  else drafts.delete(draftKey);
 },[drafts,draftKey,text,product,pendingFile,mode,sources,baseline]);
 useEffect(()=>{
  if(product&&!entry?.products.some(p=>p.id===product)){setProduct('');setNotice('所选服务已变更或下架，请重新选择。')}
 },[entry,product]);
 const logRef=useRef<HTMLDivElement>(null),nearBottom=useRef(true);
 const [showLatest,setShowLatest]=useState(false);
 const trackScroll=()=>{const log=logRef.current;if(!log)return;nearBottom.current=log.scrollHeight-log.scrollTop-log.clientHeight<72;setShowLatest(!nearBottom.current)};
 const goLatest=()=>{const log=logRef.current;if(log){log.scrollTop=log.scrollHeight;nearBottom.current=true;setShowLatest(false)}};
 const personalWallet='userId' in principal?store.personal[principal.userId]:undefined;
 const balance=unified?unified.balance:'visitorId' in principal?store.visitorAccounts?.find(v=>v.id===principal.visitorId)?.points:personalWallet?Math.min(personalWallet.points,spendablePoints(personalWallet.ledger,entry?.products[0]?.policy?.courseId)):undefined;
 const buyerId='visitorId' in principal?visitorKey(principal.visitorId):principal.userId;
 useLayoutEffect(()=>()=>abortRef.current?.abort(),[buyerId,entryKey,requestedSession]);
 const viewer='visitorId' in principal?store.visitorAccounts?.find(v=>v.id===principal.visitorId):store.users.find(u=>u.id===principal.userId);
 const viewerName=viewer?.name||'我',viewerPhoto=viewer?.profilePhoto;
 const memoryUser=remoteMemory&&'userId' in principal?store.users.find(u=>u.id===buyerId&&u.role!=='管理端'&&u.status==='启用'):undefined;
 const courseId=entry?.key.startsWith('course-service:')?entry.products[0]?.policy?.courseId:undefined;
 const routeRequest={text,hasImage:isImageAttachment(pendingFile)};
 const publishedModelId=managedCatalog?(personalPublication?.model.id??store.platformAgents?.find(a=>a.id===entry?.products[0]?.skillId)?.modelId):undefined;
 const realModels=managedCatalog&&publishedModelId===undefined?[]:personalPublication?[personalPublication.model]:entry?grsaiMarketModels(store,principal,entry,mode,routeRequest,managedCatalog?publishedModelId:preferredModelId):[];
 const realModel=realModels[0];
 const pricingPolicy=entry?.products[0]?.policy,modelPricing=usesModelRates(pricingPolicy);
 const realMode=managedCatalog||preferredModelId!==undefined||modelPricing||store.models.some(m=>m.enabled&&configuredModel(m));
 const baseRates=pricingPolicy?effectivePointRates(store,pricingPolicy,realModel?.id):undefined;
 const displayRates=pricingPolicy&&baseRates?retailPointRates(pricingPolicy,baseRates):undefined;
 const connection=realModel&&modelConnection(realModel);
 const connectionSignature=JSON.stringify(connection);
 const backups=!managedCatalog&&realModel&&preferredModelId===undefined?textFallbacks(store,realModel.id,entry?.products[0]?.policy?.courseId,entry?.key.startsWith('service:platform:'),routeRequest.hasImage,modelPricing):[];
 const effectiveConnection=connection?.kind==='grsai'&&!realModel?.connection?{...connection,region}:connection;
 const primaryFingerprint=realModel?credentialFingerprint(realModel,effectiveConnection):'';
 const manualKey=primaryKeys[primaryFingerprint]||'',apiKey=manualKey.trim()||providerKey(buyerId,realModel);
 const realSendIssue=unified?(unified.visitor&&unified.state.actor&&!unified.state.actor.permissions.includes('invoke')?'该访客尚未获准调用服务。':
  currentCall&&!['completed','failed'].includes(currentCall.status)?'原任务正在处理或核对费用，请勿重复提交。':''):managedCatalog&&(!realModel||!publishedService)?'发布模型尚未就绪，请联系管理员检查服务配置。':managedCatalog&&routeRequest.hasImage?'当前发布服务仅支持文本输入。':modelPricing&&!realMode?'本服务按模型积分费率计费，请先启用真实模型调用。':
  realMode&&(modelImageIssue(pendingFile)||(preferredModelId!==undefined&&!realModel?'所选模型不适用于本服务、当前授权或附件。请在左侧选择平台自动选择，或更换模型。':modelPricing&&!displayRates?'当前模型未配置积分费率，请联系管理员。':!realModel||!connection?(routeRequest.hasImage?'暂无可用的图片理解服务，请联系管理员。':'暂无可用服务，请联系管理员检查平台配置。'):!managedCatalog&&!isLocalConnection(connection)&&!apiKey.trim()?(platformManaged||catalogPresentation||embeddedWorkspace||officialVisitor?'发布服务尚未配置可用凭证，请联系管理员。':'浏览器直连尚未配置服务凭证，请联系管理员。'):''));
 const backupSignatures=JSON.stringify(backups.map(m=>[m.id,credentialFingerprint(m)]));
 useEffect(()=>{
  const signatures=new Map<number,string>(JSON.parse(backupSignatures));
  setBackupKeys(keys=>Object.fromEntries(Object.entries(keys).filter(([id,key])=>signatures.get(+id)===key.fingerprint)));
 },[backupSignatures]);
 const [visitorBalanceReady,setVisitorBalanceReady]=useState(false),[visitorBalanceError,setVisitorBalanceError]=useState(''),[balanceRevision,setBalanceRevision]=useState(0);
 useEffect(()=>{
  if(unified||!officialVisitor||onVisitorLogin||!('visitorId' in principal)||!principal.visitorId)return;
  if(!remoteAccountCredits){setVisitorBalanceReady(true);setVisitorBalanceError('');return}
  let active=true;setVisitorBalanceReady(false);setVisitorBalanceError('');
  accountBalance(buyerId).then(({balance})=>{
   if(!active)return;
   setStore(s=>({...s,visitorAccounts:(s.visitorAccounts||[]).map(v=>visitorKey(v.id)===buyerId?{...v,points:balance}:v)}));
   setVisitorBalanceReady(true);
  }).catch(()=>{if(active)setVisitorBalanceError('访客服务端登录或积分账户尚未就绪，请重新登录或联系管理员。')});
  return()=>{active=false};
 },[officialVisitor,buyerId,setStore,onVisitorLogin,balanceRevision]);
 const suggestedQuestions=courseId===undefined?[]:courseQAForCourse(store,courseId).filter(q=>q.enabled).slice(0,6);
 const course=store.courses.find(c=>c.id===courseId);
 const [attachmentRead,setAttachmentRead]=useState<{file:File;sections?:DocumentSection[];error?:string}>();
 const readableFile=!!pendingFile&&canReadCourseAttachment(pendingFile.name);
 const attachmentReady=courseId===undefined||!pendingFile||!readableFile||attachmentRead?.file===pendingFile;
 useEffect(()=>{
  if(courseId===undefined||!pendingFile||!canReadCourseAttachment(pendingFile.name))return;
  let cancelled=false;
  readCourseAttachment(pendingFile).then(sections=>{if(!cancelled)setAttachmentRead({file:pendingFile,sections})}).catch(()=>{if(!cancelled)setAttachmentRead({file:pendingFile,error:'无法读取正文，文件仍可作为附件保存。'})});
  return ()=>{cancelled=true};
 },[courseId,pendingFile]);
 const evidence=courseId!==undefined&&pendingFile&&attachmentRead?.file===pendingFile&&attachmentRead.sections?attachmentEvidence(pendingFile.name,attachmentRead.sections,text):undefined;
 const retrievalKey=courseRetrievalKey(store,courseId,text,sources)+'|'+buyerId;
 const [retrieval,setRetrieval]=useState<{key:string;hit?:DocumentHit;unavailable:boolean}>();
 const references=useServiceRetrieval(store,unified||mediaIntent||onVisitorLogin?undefined:entry,buyerId,text.trim()||(pendingFile?'附件：'+pendingFile.name:''),conversation?.id||sessionId);
 const retrievalReady=!references.loading&&!references.error&&(courseId===undefined||!text.trim()||retrieval?.key===retrievalKey);
 const documentHit=retrieval?.key===retrievalKey?retrieval.hit:undefined;
 useEffect(()=>{
  if(courseId===undefined||!text.trim()||!('userId' in principal))return;
  const user=store.users.find(u=>u.id===principal.userId);if(!user)return;
  let cancelled=false;
  const timer=window.setTimeout(()=>{retrieveCourseDocument(store,user,courseId,text,sources).then(result=>{if(!cancelled)setRetrieval({key:retrievalKey,...result})}).catch(()=>{if(!cancelled)setRetrieval({key:retrievalKey,unavailable:true})})},250);
  return ()=>{cancelled=true;window.clearTimeout(timer)};
 },[retrievalKey]);
 const quote=!unified&&!mediaIntent&&entry&&(text.trim()||pendingFile)&&retrievalReady&&attachmentReady?serviceTurnEstimate(store,entry,buyerId,text.trim()||'附件：'+pendingFile!.name,documentHit,mode,evidence,realMode?realModel?.id:undefined,conversation?.id,modelPricing,references.data):undefined;
 useEffect(()=>{if(nearBottom.current)goLatest()},[conversation?.messages.length,pendingTurn]);
 if(!entry||conversation?.archivedAt){
  if(conversation)return <div className="market-chat"><div className="market-chat-head"><h2>历史会话</h2><p>{conversation.archivedAt?'会话已归档，恢复后可继续对话。':'资源已下架或授权已失效，历史记录仅供查看。'}</p></div>
   <div ref={logRef} onScroll={trackScroll} tabIndex={0} className="market-chat-log" role="log" aria-label="历史会话">{roomEdit.failed?<HistoryReadStatus loading={false} failed retry={roomEdit.retry}/>:chatHistory.status}{chatHistory.messages.map(m=><div key={m.id} className={'market-message '+(m.role==='用户'?'from-user':'from-avatar')}>{m.role==='用户'&&<ProfilePhoto className="market-user-avatar" photo={viewerPhoto} name={viewerName}/ >}{m.role==='分身'&&<MarketChatAvatar key={entry?.image||entryKey} image={entry?.image} name={entry?.name||'分身'}/>}<div className="market-bubble">{m.role==='分身'?<ModelTestResponse text={m.text}/>:m.text}{m.attachment&&<AttachmentView attachment={m.attachment} autoPreview={m.role==='分身'} />}</div>
   {m.role==='分身'&&m.text.trim()&&<ReplyActions id={m.id} text={m.text} playing={reader.playing} supported={reader.supported} onPlay={reader.play}/>}{!catalogPresentation&&!('visitorId' in principal)&&m.usageId&&<ServiceReceipt store={store} principal={buyerId} id={m.usageId} compact/>}</div>)}</div>
   {showLatest&&<button type="button" className="market-jump-latest" onClick={goLatest}>回到最新消息 ↓</button>}
   {conversation.archivedAt?<button type="button" onClick={()=>void roomEdit.update(conversation.id,{archived:false})}>恢复会话</button>:<p className="muted">该资源目前无法继续发送消息或确认服务。</p>}</div>;
  return <p className="notice">该资源已下架或授权已失效。</p>;
 }
 const send=async()=>{if(!chatHistory.ready||sendingRef.current||listening)return;if(marketEnabled&&!unified&&!onVisitorLogin){setNotice('请先登录。');return}if(onVisitorLogin){if(text.trim())onVisitorLogin(text);else setNotice('请输入消息。');return}if(unified){
  if(pendingFile){setNotice('当前发布服务仅支持文本输入。');return}
  const question=text.trim();
  if(realSendIssue||!question){setNotice(realSendIssue||'请输入消息。');return}
  if(editingFrom.current&&editingFrom.current!==baseline){
   editingFrom.current=baseline;
   setNotice('会话已在其他窗口更新，本次没有发送。请核对会话和服务记录后再发送。');
   return;
  }
  const controller=new AbortController();abortRef.current=controller;sendingRef.current=true;
  const sourceSession=selectedChat?.id||sessionId;
  if(!sourceSession&&!unified.state.actor){setNotice('请先登录。');sendingRef.current=false;abortRef.current=undefined;return}
  setNotice('');setSending(true);setPendingTurn({text:question});setText('');
  let received=false,reserved='';
  try{
   const receipt=await purchase(unified,principal,entryKey,sourceSession,question,controller.signal,id=>{reserved=id;rememberPointer(scope,id)});
   received=true;
   setBound({scope,source:requestedSession,id:receipt.conversationId});
   await waitForMarketTask(unified,receipt,controller.signal,stream.onDelta);
   forgetPointer(scope,receipt.requestId);
   setNotice('');
  }catch(error){
   if(!received&&reserved)setUnconfirmed({scope,requestId:reserved,question});
   if(!received){
    editingFrom.current??=baseline;
    setText(draft=>draft||question);
   }
   setNotice(controller.signal.aborted?'已停止等待，费用和结果请从原会话或服务记录核对。':
    error instanceof Error&&error.name!=='TypeError'?error.message:'连接中断，请先核对服务记录，原请求可继续确认。');
  }finally{
   stream.clear();setPendingTurn(undefined);setSending(false);
   sendingRef.current=false;abortRef.current=undefined;refreshMarket();creditsChanged();
  }
  return;
 }
 if(officialVisitor&&!visitorBalanceReady){setNotice(visitorBalanceError||'正在连接访客积分账户，请稍候。');return}if(mediaIntent){setMediaConfirmText(text.trim());setNotice('');return}if(attachmentError){setNotice(attachmentError);return}if(realSendIssue){setNotice(realSendIssue);return}if(!retrievalReady||!attachmentReady){setNotice('正在读取课程资料或附件，请稍候。');return}const message=text.trim()||(pendingFile?'附件：'+pendingFile.name:'');const issue=serviceSendIssue(store,principal,platform,entryKey,message,documentHit,mode,evidence,realMode?realModel?.id:undefined,modelPricing,references.data,serverBilled);if(issue){setNotice(issue);return}
 const activeSessionId=conversation?.id||sessionId;
 const checkThread=()=>{
  const current=latestStore.current;
  const row=marketSessions(current,principal).find(c=>c.agentKey===entryKey&&(activeSessionId?c.id===activeSessionId:!c.archivedAt));
  checkChatRevision(store,current,buyerId,selectedChat,row);
 };
 const courseTurn=courseId!==undefined?prepareCourseTurn(store,principal,platform,entryKey,message,activeSessionId,documentHit,mode,sources,evidence,realMode?realModel?.id:undefined,modelPricing,references.data,serverBilled):undefined;
 if(courseId!==undefined&&!courseTurn){setNotice('无法开始本轮对话，请检查授权和会话状态。');return}
 const submittedText=text;let committed=false;
 // Local attachment storage is asynchronous even when no model is used.
 const controller=new AbortController();abortRef.current=controller;
 let managed:Awaited<ReturnType<typeof requestPublishedMarketChat>>|undefined;
 sendingRef.current=true;nearBottom.current=true;setShowLatest(false);setPendingTurn({text:message,fileName:pendingFile?.name});setText('');setNotice('');setSending(true);let attachment;let external:GrsaiResult|undefined;
 try{if(managedCatalog){
  if(!realModel||!publishedService){setNotice('发布模型不可用，请联系管理员。');return}
  if(officialVisitor&&!visitorBalanceReady){setNotice('访客服务端登录或积分账户尚未就绪，请重新登录或联系管理员。');return}
  if(routeRequest.hasImage){setNotice('当前发布服务仅支持文本输入。');return}
  const messages=grsaiMarketMessages(store,entry,buyerId,message,mode,conversation,documentHit,evidence,realModel.id,references.data);
  managed=await requestPublishedMarketChat(realModel,publishedService,'visitorId' in principal?{visitorId:principal.visitorId}:{accountId:principal.userId},messages,controller.signal,store,activeSessionId||entryKey,stream.onDelta);
  external={...managed.result,provider:realModel.provider,pricingModelId:realModel.id,...(modelPricing?{pointRates:modelPointRates(store,realModel.id)}:{})};
  if(controller.signal.aborted)return;
 }else if(realMode){
  if(!realModel||!connection||!isLocalConnection(connection)&&!apiKey.trim()){setNotice('平台服务不可用或凭证尚未配置，请联系管理员。');return}
  const image=routeRequest.hasImage&&pendingFile?await readModelImage(pendingFile):undefined;
  if(controller.signal.aborted)return;
  checkThread();
  const messages=grsaiMarketMessages(store,entry,buyerId,message,mode,conversation,documentHit,evidence,realModel.id,references.data);
  const primary=realModel;
  const credential=(id:number)=>{
   if(id===primary.id)return apiKey;
   const model=backups.find(m=>m.id===id),key=backupKeys[id];
   const override=model&&key?.fingerprint===credentialFingerprint(model)?key.value.trim():'';
   return override||providerKey(buyerId,model);
  };
  const hasCredential=(m:typeof primary)=>isLocalConnection(modelConnection(m))||!!credential(m.id).trim();
  const request=async(m:typeof primary,signal:AbortSignal)=>{
   const latest=latestStore.current,currentEntry=resolveMarketEntry(latest,platform,entryKey,principal);
   const primaryAllowed=currentEntry&&grsaiMarketModels(latest,principal,currentEntry,mode,routeRequest,preferredModelId).some(x=>x.id===primary.id&&x.name===primary.name&&JSON.stringify(modelConnection(x))===connectionSignature);
   const targetAllowed=m.id===primary.id||textFallbacks(latest,primary.id,entry.products[0]?.policy?.courseId,entry.key.startsWith('service:platform:'),!!image,modelPricing).some(x=>x.id===m.id&&x.name===m.name&&JSON.stringify(modelConnection(x))===JSON.stringify(modelConnection(m)));
   if(!primaryAllowed||!targetAllowed)throw Error('模型配置或授权已变更，请重新发送。');
   if(modelPricing&&(JSON.stringify(modelPointRates(latest,m.id))!==JSON.stringify(modelPointRates(store,m.id))||
    m.id!==primary.id&&!affordableFallback(latest,primary.id,m.id)))throw Error('模型积分费率已变更，请重新确认后发送。');
   const c=modelConnection(m)!;
   return c.kind==='grsai'&&!m.connection?requestModelConnection({...c,region:m.id===primary.id?region:(c.region||'domestic')},m.name,credential(m.id),messages,signal,true,image):requestModelConnection(c,m.name,credential(m.id),messages,signal,true,image);
  };
  const outcome=backups.length?await runTextFailover([primary,...backups],hasCredential,request,store.modelRouting?.failover?.timeoutSeconds||30,controller.signal)
   :{value:await request(primary,controller.signal),model:primary,switched:false};
  external={...outcome.value,provider:outcome.model.provider,pricingModelId:outcome.model.id,
   ...(modelPricing?{pointRates:modelPointRates(store,outcome.model.id)}:{}),
   ...(outcome.switched?{fallbackFrom:primary.provider+' · '+primary.name,fallbackReason:'reason' in outcome?outcome.reason:undefined,requestMs:'elapsedMs' in outcome?outcome.elapsedMs:undefined}:{})};
  if(controller.signal.aborted)return;
  const latest=latestStore.current,latestEntry=resolveMarketEntry(latest,platform,entryKey,principal);
  const primaryValid=latestEntry&&grsaiMarketModels(latest,principal,latestEntry,mode,routeRequest,preferredModelId).some(m=>m.id===primary.id&&m.name===primary.name&&JSON.stringify(modelConnection(m))===connectionSignature);
  const used=outcome.model;
  const usedValid=used.id===primary.id||textFallbacks(latest,primary.id,entry.products[0]?.policy?.courseId,entry.key.startsWith('service:platform:'),!!image,modelPricing).some(m=>m.id===used.id&&m.name===used.name&&JSON.stringify(modelConnection(m))===JSON.stringify(modelConnection(used)));
  if(!primaryValid||!usedValid){setNotice('模型或授权已变更，本轮未结算。');return}
 }
 if(pendingFile)attachment=await storeChatAttachment(pendingFile,runtimeValues(latestStore.current.runtimeConfig).attachmentLimitMB);
 if(controller.signal.aborted){if(attachment)await removeChatAttachment(attachment.id);setNotice('已停止等待，服务可能已处理请求，请核对原回执。');return}
 checkThread();
 const current=latestStore.current;
 if(!courseTurn&&resolveMarketEntry(current,platform,entryKey,principal)?.products[0]?.updatedAt!==entry.products[0]?.updatedAt){if(attachment)await removeChatAttachment(attachment.id);setNotice(managed?'服务设置已更新，请先核对原回执。':'服务设置已更新，请重新发送。');return}
 if(courseTurn&&managed)courseTurn.id=managed.id;
 let next=courseTurn?completeCourseTurn(current,principal,platform,courseTurn,attachment,external):external?completeExternalMarketTurn(current,principal,platform,entry,message,activeSessionId,attachment,external,managed?.id,references.data,serverBilled):appendMarketMessage(current,principal,platform,entryKey,message,product||undefined,activeSessionId,attachment,documentHit,mode,sources,references.data);
 if(next===current){if(attachment)await removeChatAttachment(attachment.id);setNotice(serverBilled?'请求结果待核对，请检查积分流水。':courseTurn?'课程授权、资料、余额或安全策略已变更，本次未扣费。请重新发送。':serviceSendIssue(current,principal,platform,entryKey,message)||'发送失败，请检查会话状态。');return}
 if(managed){next=await persistPrivateTurn(next,current);latestStore.current=next;await managed.complete()}
 nearBottom.current=true;setShowLatest(false);setStore(next);setNotice('userId' in principal&&(next.personal[principal.userId]?.memories?.length||0)>(current.personal[principal.userId]?.memories?.length||0)?'已记录个人记忆，可在记忆管理中查看。':'');committed=true;setProduct('');setPendingFile(null);composeRef.current?.focus();
 }catch(e){if(attachment)await removeChatAttachment(attachment.id);setNotice(chatConflictMessage(e,!!managed)??(abortRef.current?.signal.aborted?'已停止等待，服务可能已处理请求。':e instanceof Error?e.message:'发送失败。'))}finally{stream.clear();if(managedCatalog){creditsChanged();if(serverBilled&&officialVisitor)setBalanceRevision(n=>n+1)}if(!committed)setText(current=>current.trim()?submittedText+'\n'+current:submittedText);setPendingTurn(undefined);abortRef.current=undefined;sendingRef.current=false;setSending(false)}
 };
 return <div className="market-chat"><div className="market-chat-head"><div className="market-chat-identity"><MarketChatAvatar key={entry.image||entry.key} image={entry.image} name={entry.name}/><div><h2>{entry.name}</h2><p>{entry.intro||'公开服务'}</p></div></div>
 {memoryUser&&courseId===undefined&&<MemoryChatEntry key={buyerId+entryKey} store={store} user={memoryUser} avatarId={entry.ownerId===buyerId?entry.avatarId:undefined}/>}
 {!onVisitorLogin&&(catalogPresentation||!publishedService||publishedVoiceId||platformManaged)&&(()=>{const controls=<ConversationVoiceControls reader={reader} lockedVoice={!!publishedService||catalogPresentation} avatarVoice={platformManaged}/>;return voiceControlsHost?createPortal(controls,voiceControlsHost):controls})()}
 {officialVisitor&&!onVisitorLogin&&!publishedVoiceId&&<button type="button" className="market-read-button" disabled title="该服务尚未挂载可公开播放的音色"><SpeakerIcon/>语音暂不可用</button>}</div>
  {!mediaIntent&&!officialVisitor&&!catalogPresentation&&!platformManaged&&!embeddedWorkspace&&(managedCatalog?null:realMode?<ModelConnectionDisclosure><section className="table-wrap"><strong>平台调用状态</strong><fieldset disabled={sending}>
 <p className="muted" role="status">{realModel?(preferredModelId!==undefined?'本轮使用所选模型：':'平台匹配模型：')+realModel.provider+' · '+realModel.name:'暂无符合权限和能力要求的服务，请调整模型选择或联系管理员。'}</p>
 {realModel&&<p className="muted">当前使用浏览器直连模式，外部服务凭证仅保留在当前页面。</p>}
 {realModel&&connection&&!isLocalConnection(connection)&&<label className="field">{connection.kind==='grsai'?'Grsai API Key':'API Key'}<input type="password" autoComplete="off" value={manualKey} placeholder={apiKey&&!manualKey?"使用供应商密钥":""} onChange={e=>setPrimaryKeys(keys=>({...keys,[primaryFingerprint]:e.target.value}))}/></label>}
 {!!backups.length&&<details><summary>备用服务连接</summary><p className="muted">启用备用后，失败时可能向备用服务发送本轮内容。供应商可能产生费用。</p>{backups.map(m=>{
 const fingerprint=credentialFingerprint(m),c=modelConnection(m)!;
 return isLocalConnection(c)?null:<label className="field" key={m.id}>备用服务 {m.provider} API Key<input type="password" autoComplete="off" value={backupKeys[m.id]?.fingerprint===fingerprint?backupKeys[m.id].value:''} onChange={e=>setBackupKeys(k=>({...k,[m.id]:{fingerprint,value:e.target.value}}))}/></label>
 })}</details>}
  </fieldset></section></ModelConnectionDisclosure>:<p className="muted">当前暂未连接模型服务，请联系管理员完成配置。</p>)}
 <div ref={logRef} onScroll={trackScroll} tabIndex={0} className="market-chat-log" role="log" aria-label="资源会话"><div className="market-welcome-message"><MarketChatAvatar key={entry.image||entry.key} image={entry.image} name={entry.name}/><div className="market-welcome-content"><div className="market-bubble">{entry.welcome||'你好，我是'+entry.name+'。你希望我协助什么？'}</div>{(officialVisitor||catalogPresentation&&!!publishedVoiceId)&&!onVisitorLogin&&<button type="button" className="market-read-button" disabled={!publishedVoiceId||!reader.supported} title={!publishedVoiceId?'该服务尚未挂载可公开播放的音色':undefined} onClick={()=>reader.play('welcome',entry.welcome||'你好，我是'+entry.name+'。你希望我协助什么？')}><SpeakerIcon/>{reader.playing==='welcome'?'停止播放':'播放语音'}</button>}</div></div>
 {chatHistory.status}
 {chatHistory.messages.map(m=><div key={m.id} className={'market-message '+(m.role==='用户'?'from-user':'from-avatar')}>{m.role==='用户'&&<ProfilePhoto className="market-user-avatar" photo={viewerPhoto} name={viewerName}/ >}{m.role==='分身'&&<MarketChatAvatar key={entry?.image||entryKey} image={entry?.image} name={entry?.name||'分身'}/>}<div className="market-bubble">{m.role==='分身'?<ModelTestResponse text={m.text}/>:m.text}{m.attachment&&<AttachmentView attachment={m.attachment} autoPreview={m.role==='分身'} />}</div>
 {m.role==='分身'&&m.text.trim()&&<ReplyActions id={m.id} text={m.text} playing={reader.playing} supported={reader.supported} onPlay={reader.play} voiceAvatarId={entry.ownerId===buyerId?entry.avatarId:undefined} officialVoiceId={publishedVoiceId} voiceService={publishedService} managedPlayback={!!publishedService} voiceUnavailable={!!publishedService&&!publishedVoiceId}/>}{m.learningMode&&<small className="muted">学习场景 · {m.learningMode}</small>}{m.courseSource&&<CourseCitation citation={m.courseSource} course={course} store={store}/>}{!('visitorId' in principal)&&m.usageId&&<ServiceReceipt store={store} principal={buyerId} id={m.usageId}/>}
 {m.offer&&<small className="muted">历史固定价格服务已停用，请按当前服务规则重新对话。</small>}
 </div>)}
 {pendingTurn&&<>{(!unified||currentCall?.question!==pendingTurn.text||currentCall.status==='completed')&&<div className="market-message from-user"><ProfilePhoto className="market-user-avatar" photo={viewerPhoto} name={viewerName}/><div className="market-bubble">{pendingTurn.text}{pendingTurn.fileName&&<small className="market-pending-file">附件 · {pendingTurn.fileName}</small>}</div></div>}<div className="market-message from-avatar"><MarketChatAvatar image={entry.image} name={entry.name}/><ChatStreamPreview stream={stream} store={store} className="market-bubble" onUpdate={()=>{if(nearBottom.current)goLatest()}}><div className="market-bubble market-pending-reply" role="status"><span aria-hidden="true" className="market-pending-dots">•••</span> 正在生成回复…</div></ChatStreamPreview></div></>}</div>
 {showLatest&&<button type="button" className="market-jump-latest" onClick={goLatest}>回到最新消息 ↓</button>}
 {!catalogPresentation&&!('visitorId' in principal)&&(unified||entry.key.startsWith('service:')||entry.key.startsWith('course-service:'))&&entry.products[0]?.policy&&<p className="market-selected-service">{displayRates?'按 Token 计费 · 输入 '+displayRates.inputRate+' / 输出 '+displayRates.outputRate+' 积分 / 1000 Token。':'当前模型尚未配置积分费率。'}{pricingPolicy?.pricingMode==='markup'&&' 已包含 '+pricingPolicy.multiplier+' 倍定价。'}{modelPricing&&' 按实际调用模型结算，备用模型费率不得高于主模型。'}{balance!==undefined&&' · 可用余额 '+balance.toFixed(4)+' 积分'}。发送前为本地估算，真实调用按供应商用量结算。{quote&&' 本次预计 '+quote.points.toFixed(4)+' 积分。'}</p>}
 {suggestedQuestions.length>0&&<details className="market-question-suggestions"><summary>课程常见问题</summary>
  <div className="actions">{suggestedQuestions.map(q=><button key={q.id} type="button" disabled={sending} onClick={()=>{if(text.trim()&&text!==q.question&&!window.confirm('用此问题替换当前未发送内容？'))return;setText(q.question);setNotice('');composeRef.current?.focus()}}>{q.question}</button>)}</div>
  <small className="muted">选择后可编辑，点击发送才会计费。</small>
 </details>}
 {courseId!==undefined&&<div className="market-course-mode"><label>学习场景 <select aria-label="学习场景" disabled={sending} value={mode} onChange={e=>setMode(e.target.value as LearningMode)}>{learningModes.map(m=><option key={m}>{m}</option>)}</select></label><small className="muted">{courseAssistantGuidance(store,courseId,entry.products[0],mode)}</small>
  <small className="muted">当前文本调用未执行联网检索或深度思考开关。{courseAssistantSettings(store,courseId,entry.products[0]).search?courseWebSearchPolicy(store,courseId).reason:''}</small></div>}
 {course&&course.materials.length>0&&<details className="market-course-sources"><summary>课程资料来源 · {course.materials.filter(m=>!sources||sources.includes(m)).length} / {course.materials.length}</summary>
  <small className="muted">选择本轮可检索资料。已发布课程问答始终可用。</small>
  {course.materials.map(m=><label key={m}><input type="checkbox" disabled={sending} checked={!sources||sources.includes(m)} onChange={e=>{const selected=sources||course.materials;setSources(e.target.checked?[...selected,m]:selected.filter(x=>x!==m))}}/> {course.materialOutline?.[m]?.book?course.materialOutline[m].book+' · '+course.materialOutline[m].chapter+' · ':''}{m}</label>)}
  {sources!==undefined&&<button type="button" disabled={sending} onClick={()=>setSources(undefined)}>恢复全部资料</button>}
 </details>}
 {reader.notice&&<VoiceNotice key={reader.notice.kind} notice={reader.notice} onDismiss={reader.dismissNotice}/>}
 <div className="market-compose">
 {unified&&published?.capabilityNotice&&<p className="muted" role="status">{translate(published.capabilityNotice)}</p>}
 <form className={embeddedWorkspace?'chat-new-compose':''} onSubmit={e=>{e.preventDefault();send()}}>
 <textarea ref={composeRef} aria-label="会话消息" maxLength={2000} value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(!sending&&!listening&&(text.trim()||pendingFile)&&(onVisitorLogin||mediaIntent||!realSendIssue&&retrievalReady&&attachmentReady&&(!quote||balance===undefined||quote.points<=balance)))void send()}}} placeholder="输入你的问题…"/>
 {pendingFile&&!sending&&<PendingAttachment file={pendingFile} disabled={sending} onRemove={()=>setPendingFile(null)}/>}
 <div className={embeddedWorkspace?'chat-new-toolbar':'market-compose-toolbar'}><ComposerTools compact attachmentLimitMB={attachmentLimitMB} disabled={sending} attachmentDisabled={!!unified} accept=".png,.jpg,.jpeg,.webp,.pdf,.docx,.pptx,.xlsx,.csv,.txt,.md" helpText={unified?translate(published?.capabilityNotice||'当前发布服务仅支持文本输入。'):'支持图片和可解析文档。图片仅用于当前轮，文档最多发送前 12000 字。历史上下文长度有限。'} onListeningChange={setListening} onFile={f=>{if(!pendingFile||window.confirm('替换当前待发送附件？'))setPendingFile(f)}} onInsert={value=>{const next=text+(text.trim()?'\n':'')+value;if(next.length>2000)return false;setText(next);return true}}/>
 {confirmMedia?null:sending&&realMode?<button type="button" onClick={e=>{e.preventDefault();dismissPointer(scope);abortRef.current?.abort()}}>停止等待</button>:<button className="primary" disabled={!chatHistory.ready||sending||listening||(!onVisitorLogin&&(!!attachmentError||!mediaIntent&&(!!realSendIssue||!retrievalReady||!attachmentReady||!!quote&&balance!==undefined&&quote.points>balance)))||(!text.trim()&&!pendingFile)}>{!onVisitorLogin&&mediaIntent?'查看生成费用':'发送'}{embeddedWorkspace&&<> <span aria-hidden="true">↗</span></>}</button>}
 {attachmentError&&<p role="alert">{attachmentError}</p>}
 </div></form>
 {confirmMedia&&mediaIntent&&<MarketMediaConfirm key={text.trim()} store={store} setStore={setStore} platform={platform} principal={principal} entryKey={entryKey} sessionId={conversation?.id||sessionId} task={mediaIntent} text={text.trim()} onCancel={()=>setMediaConfirmText('')} onDone={()=>{setMediaConfirmText('');setText('');setNotice('');composeRef.current?.focus()}}/>}
 {onVisitorLogin&&<small className="muted">发送时请登录访客账号，按发布费率使用积分。</small>}
 {officialVisitor&&!onVisitorLogin&&visitorBalanceError&&<div role="status" className="muted">{visitorBalanceError} <button type="button" onClick={()=>setBalanceRevision(n=>n+1)}>重新连接</button></div>}
 {realSendIssue&&!onVisitorLogin&&!mediaIntent&&!sending&&<small className="muted" role="status">{realSendIssue}</small>}
 {quote&&balance!==undefined&&quote.points>balance&&<p role="alert">预计所需积分超过可用余额，请补充积分或缩短消息后重试。</p>}
 {sending&&realMode&&<small className="muted">停止等待后，供应商仍可能已处理请求并产生费用。</small>}
 {courseId!==undefined&&pendingFile&&<small className="muted" role="status">{!attachmentReady?'正在读取附件正文…':!readableFile?'此格式仅保存附件，暂不参与回答。':attachmentRead?.error||(evidence?'本轮将引用附件原文摘录。':'正文已读取，未匹配到相关摘录。')}</small>}
 {references.error?<p role="alert">{references.error}<button type="button" onClick={references.retry}>重试</button></p>:!retrievalReady&&<small className="muted" role="status">正在匹配课程资料…</small>}
 {retrieval?.key===retrievalKey&&retrieval.unavailable&&<small className="muted" role="status">部分课程资料在当前浏览器不可用，本次仅使用可访问的资料。</small>}
 <div className="market-compose-footer"><small className="muted">Enter 发送 · Shift + Enter 换行 · {text.length}/2000</small>
 {!unified&&!feedbackInSidebar&&!hideFeedback&&<ProductFeedbackForm key={JSON.stringify([principal,entry.ownerId,entry.products[0].id])} store={store} setStore={setStore} principal={principal} ownerId={entry.ownerId||'platform'} productId={entry.products[0].id}/>}</div>
 {notice&&<p role="alert">{notice}</p>}{!catalogPresentation&&!platformManaged&&!('visitorId' in principal)&&<small className="muted">真实调用使用当前模型的接入配置，积分账本为当前浏览器演示数据。</small>}{platformManaged&&!embeddedWorkspace&&<small className="muted">使用平台发布的模型，并按平台积分规则计费。</small>}</div></div>
}
type VisitorView={page:string;entryKey?:string;sessionId?:string;usageId?:string;orderId?:string};
function visitorView():VisitorView|undefined{
 return (currentNavigationState() as {visitorView?:VisitorView}|null)?.visitorView;
}
function saveView(view:VisitorView,replace=true){
 navigateTo(visitorHref(view.page),replace,{visitorView:view});
}
function visitorNeedsLogin(page:string){
 return !['资源广场','公开作品'].includes(page);
}
export function VisitorWorkspace({store:baseStore,setStore,platform}:Shared){
 const store=useMarketCatalog(baseStore);
 const workspace=marketWorkspace(store);
 const remote=workspace?.state.actor;
 const [leaving,setLeaving]=useState(false);
 const [remoteBalance,setRemoteBalance]=useState<number|null>(null);
 const [balanceError,setBalanceError]=useState(''),[balanceRefresh,setBalanceRefresh]=useState(0);
 const [paymentLedger,setPaymentLedger]=useState<PaymentLedger[]>([]);
 const [loginMethod,setLoginMethod]=useState<'账号密码'|'手机密码'>('账号密码');
 const [challenge,setChallenge]=useState<VerificationChallenge>(),[code,setCode]=useState(''),[sending,setSending]=useState(false),[clock,setClock]=useState(Date.now);
 const [contactType,setContactType]=useState<VisitorContactKind>('sms');
 const drafts=useRef(new Map<string,MarketDraft>());
 const [accountMenu,setAccountMenu]=useState(false),[visitorDraft,setVisitorDraft]=useState('');
 const initialPage=currentRoute().visitor||'资源广场';
 const [focusedUsage,setFocusedUsage]=useState(()=>visitorView()?.usageId||'');
 const accountMenuRef=useRef<HTMLDivElement>(null);
 const [localId,setId]=useState(()=>marketEnabled?null:sessionStorage.getItem('digital-avatar-visitor')), [account,setAccount]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[authMode,setAuthMode]=useState<'browse'|'login'|'register'>(()=>sessionStorage.getItem('visitor-avatar-return')?'register':sessionStorage.getItem('visitor-market-return')?(sessionStorage.getItem('visitor-market-auth-mode')==='preview'?'browse':sessionStorage.getItem('visitor-market-auth-mode')==='register'?'register':'login'):!localId&&visitorNeedsLogin(initialPage)?'login':'browse'),[name,setName]=useState(''),[email,setEmail]=useState(''),[repeat,setRepeat]=useState(''),[busy,setBusy]=useState(false);
 const id=marketEnabled?(!leaving&&remote?.role==='访客端'?remote.sub:null):localId;
 const [selectedSession,setSelectedSession]=useState(()=>visitorView()?.sessionId||'');
 const [entryKey,setEntryKey]=useState(()=>sessionStorage.getItem('visitor-market-return')||(marketEnabled||sessionStorage.getItem('digital-avatar-visitor')?visitorView()?.entryKey:'')||''),[page,setPage]=useState(()=>sessionStorage.getItem('visitor-market-return')?'我的会话':initialPage),[kind,setKind]=useState('全部'),[query,setQuery]=useState(''),[sessionQuery,setSessionQuery]=useState('');
 useEffect(()=>{setRemoteBalance(null);setPaymentLedger([]);setBalanceError('')},[id]);
 useEffect(()=>{if(marketPayments&&marketEnabled&&remoteBalance!==null)refreshMarket()},[remoteBalance]);
 const visitor=marketEnabled?(id?{id,name:'访客',points:workspace?.balance??0,ledger:[],profilePhoto:undefined}:undefined):store.visitorAccounts?.find(v=>v.id===id&&v.status!=='停用'&&(import.meta.env.DEV||v.id!=='V001')),principal:MarketPrincipal={visitorId:id||''};
 useEffect(()=>{if(visitor&&visitorDraft)setVisitorDraft('')},[visitor?.id,visitorDraft]);
 useEffect(()=>{if(id&&!visitor){sessionStorage.removeItem('digital-avatar-visitor');setId(null);setAuthMode('login');setError('账号已停用或不存在，请联系管理员。')}},[id,visitor]);
 const activeChallenge=challenge?.contact===normalizeContact(email)?challenge:undefined;
 const cooldown=activeChallenge?Math.max(0,Math.ceil((activeChallenge.resendAt-clock)/1000)):0;
 useEffect(()=>{
  if(!challenge)return;
  const timer=window.setInterval(()=>setClock(Date.now()),1000);
  return()=>window.clearInterval(timer);
 },[challenge]);
 useProductPage(store,!marketEnabled&&page==='我的会话'&&entryKey?{kind:'service',keys:[entryKey]}:undefined);
 const roomEdit=useMarketRoomEdit(store,principal,(key,change)=>setStore(s=>updateMarketConversation(s,principal,key,change)));
 const entries=marketEntries(store,platform),sessions=marketSessions(store,principal),entry=entries.find(e=>e.key===entryKey);
 useEffect(()=>{
  if(currentRoute().visitor&&(!visitorView()||currentRoute().visitor!==page))saveView({page,entryKey});
 },[visitor,page,entryKey]);
 useEffect(()=>{
  if(!accountMenu)return;
  const close=(e:PointerEvent)=>{if(!accountMenuRef.current?.contains(e.target as Node))setAccountMenu(false)};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setAccountMenu(false);accountMenuRef.current?.querySelector('button')?.focus()}};
  document.addEventListener('pointerdown',close);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape)};
 },[accountMenu]);
 useEffect(()=>onTraversal(()=>true,next=>{
  if(!next.visitor)return;
  const view=visitorView();
  setAuthMode(!visitor&&visitorNeedsLogin(next.visitor)?'login':'browse');
  setPage(next.visitor);setEntryKey(view?.entryKey||'');setSelectedSession(view?.sessionId||'');
  setFocusedUsage(view?.usageId||'');setAccountMenu(false);
 }),[visitor]);
 function rememberView(p:string,key='',sessionId=''){
  const current=visitorView();
  if(current?.page===p&&current?.entryKey===key&&(current?.sessionId||'')===sessionId&&!current?.orderId&&!current?.usageId)return;
  saveView({page:p,entryKey:key,sessionId},false);
 }
 async function login(){
  if(marketEnabled)return register();
  if(busy)return;setBusy(true);setError('');
  try{
   const identifier=account.trim().toLowerCase();
   if(loginMethod==='手机密码'&&!/^1[3-9]\d{9}$/.test(identifier))throw Error('请输入有效手机号');
   const visitorId=await authenticateGuest(store,identifier,loginMethod==='账号密码',password,import.meta.env.DEV);
   await finishLogin(visitorId);
  }catch(e){setError(e instanceof Error?e.message:'登录失败')}finally{setBusy(false)}
 }
 async function finishLogin(visitorId:string){
  if(marketEnabled){
   const pending=sessionStorage.getItem('visitor-market-return')||entryKey;
   sessionStorage.removeItem('visitor-market-return');
   sessionStorage.removeItem('visitor-market-return-source');
   sessionStorage.removeItem('visitor-market-auth-mode');
   if(pending){setEntryKey(pending);setPage('我的会话')}
   setLeaving(false);setPassword('');setRepeat('');setCode('');setChallenge(undefined);
   setAuthMode('browse');refreshMarket();return;
  }
  sessionStorage.setItem('digital-avatar-visitor',visitorId);
  try{await selectProjectVisitor()}
  catch(error){
   if(sessionStorage.getItem('digital-avatar-visitor')===visitorId)sessionStorage.removeItem('digital-avatar-visitor');
   throw error;
  }
  if(sessionStorage.getItem('digital-avatar-visitor')!==visitorId)return;
  const avatarReturn=parsePublic(sessionStorage.getItem('visitor-avatar-return')||'');
  if(avatarReturn){
   sessionStorage.removeItem('visitor-avatar-return');
   sessionStorage.removeItem('visitor-market-auth-mode');
   setId(visitorId);navigateTo(avatarHref(avatarReturn.ownerId,avatarReturn.avatarId));return;
  }
  const pending=sessionStorage.getItem('visitor-market-return');
  if(pending&&sessionStorage.getItem('visitor-market-return-source')!=='分享链接'){
   const selected=entries.find(e=>e.key===pending);
   setStore(s=>recordMarketplaceEntry(s,selected,visitorKey(visitorId)));
  }
  sessionStorage.removeItem('visitor-market-return-source');
  sessionStorage.removeItem('visitor-market-auth-mode');
  sessionStorage.removeItem('visitor-market-return');
  setId(visitorId);
  if(pending){setEntryKey(pending);setPage('我的会话')}
  saveView({page:pending?'我的会话':page,entryKey:pending||entryKey});
  setAuthMode('browse');setPassword('');setRepeat('');setError('');
 }
 async function sendCode(){
  if(sending||cooldown)return;
  setError('');
  if(contactKind(email)!==contactType){setError(contactType==='sms'?'请输入有效手机号':'请输入有效邮箱');return}
  setSending(true);
  try{if(marketEnabled){
   const contact=normalizeContact(email);
   if(!contactKind(contact))throw Error('请输入有效手机号或邮箱');
   await visitorCommand({action:'send',contact});
   const now=Date.now();setChallenge({contact,expiresAt:now+300000,resendAt:now+60000});setClock(now);setCode('');return;
  }
  await checkGuestContact(store,normalizeContact(email));const next=await sendVisitorCode(email);setChallenge(next);setCode('');setClock(Date.now())}
  catch(e){setError(e instanceof Error?e.message:'验证码发送失败，请稍后重试')}
  finally{setSending(false)}
 }
 async function register(){
  if(busy)return;
  if(!marketEnabled&&(!name.trim()||name.trim().length>40)){setError('请输入不超过40字的称呼');return}
  if(!marketEnabled&&password!==repeat){setError('两次密码不一致');return}
  if(contactKind(email)!==contactType||!activeChallenge){setError('请先向所选联系方式发送验证码');return}
  setBusy(true);setError('');
  try{
   if(marketEnabled){
    const {actor}=await visitorCommand({action:'check',contact:activeChallenge.contact,code});
    if(actor?.role!=='访客端'||!actor.sub)throw Error('访客身份未确认，请重新登录。');
    await finishLogin(actor.sub);return;
   }
   const credential=await makeVisitorCredential(email,password);
   await checkGuestContact(store,credential.email);
   await checkVisitorCode(activeChallenge,email,code);
   const visitorId=await registerGuest(store,name,credential);
   await finishLogin(visitorId);
  }catch(e){setError(e instanceof Error?e.message:'注册失败')}finally{setBusy(false)}
 }
 function showAuth(mode:'browse'|'login'|'register'){sessionStorage.removeItem('visitor-market-auth-mode');setAuthMode(mode);setError('');setPassword('');setRepeat('');setChallenge(undefined);setCode('');if(mode==='login'){setLoginMethod('账号密码');setAccount('')}if(mode==='register'){setEmail('');setContactType('sms')}}
 function chat(e:MarketEntry){
  if(!visitor){
   if(e.key.startsWith('service:platform:')){rememberView('我的会话',e.key);setEntryKey(e.key);setPage('我的会话');return}
   sessionStorage.setItem('visitor-market-return',e.key);
   sessionStorage.removeItem('visitor-market-return-source');
   setEntryKey(e.key);setPage('我的会话');showAuth('login');
   return;
  }
  const viewer=visitorKey(visitor.id),recorded=marketEnabled?store:recordMarketplaceEntry(store,e,viewer);
  const existing=marketSessions(recorded,principal).find(c=>c.agentKey===e.key&&!c.archivedAt);
  const result=existing?{store:recorded,id:existing.id}:startMarketConversation(recorded,principal,platform,e.key);
  if(!result.id){setPage('资源广场');setEntryKey('');return}
  if(!marketEnabled)setStore(result.store);setSelectedSession(result.id);rememberView('我的会话',e.key,result.id);setEntryKey(e.key);setPage('我的会话');
 }
 function navigate(p:string){setSelectedSession('');rememberView(p);setFocusedUsage('');setPage(p);setAccountMenu(false);setEntryKey('');if(p==='我的会话')setSessionQuery('')}
 function openLedgerRecord(kind:'orderId'|'usageId',id:string){
  navigate('服务记录');
  if(kind==='usageId')setFocusedUsage(id);
  saveView({...visitorView(),page:'服务记录',[kind]:id});
 }
 async function logout(){drafts.current.clear();
  if(marketEnabled){
   setLeaving(true);setSelectedSession('');setEntryKey('');setAccountMenu(false);
   setPage('资源广场');setAuthMode('browse');saveView({page:'资源广场'});
   try{await visitorCommand({action:'logout'});refreshMarket()}
   catch{setError('退出结果未确认，请重新联网后核对。');setAuthMode('login')}
   return;
  }
  sessionStorage.removeItem('digital-avatar-visitor');void selectProjectVisitor().catch(()=>setError('数据已在其他页面更新，请刷新后重新确认。'));sessionStorage.removeItem('visitor-market-return');sessionStorage.removeItem('visitor-market-auth-mode');setId(null);setPage('资源广场');setEntryKey('');setAccountMenu(false);setAuthMode('browse');saveView({page:'资源广场'})}
 if(!visitor&&authMode==='browse'&&page==='我的会话'&&entry&&(entry.key.startsWith('service:platform:')||sessionStorage.getItem('visitor-market-auth-mode')==='preview'))return <div className="visitor-market"><header><div className="market-brand"><PlatformBrandMark brand={getPlatformBrand(store)} className="market-brand-mark"/><span>{brandName(getPlatformBrand(store))}</span></div><button type="button" onClick={()=>navigate('资源广场')}>返回资源广场</button></header><main><MarketConversation key={entry.key} store={store} setStore={setStore} platform={platform} principal={principal} entryKey={entry.key} onVisitorLogin={text=>{setVisitorDraft(text);sessionStorage.setItem('visitor-market-return',entry.key);showAuth('login')}}/></main></div>;
 if(!visitor){
  const open=(e:MarketEntry)=>{if(e.key.startsWith('service:platform:')){chat(e);return}sessionStorage.removeItem('visitor-market-return-source');setEntryKey(e.key);setPage('我的会话');sessionStorage.setItem('visitor-market-return',e.key);showAuth('login')};
  return <div className="visitor-market"><header><div className="market-brand"><PlatformBrandMark brand={getPlatformBrand(store)} className="market-brand-mark"/><span>{brandName(getPlatformBrand(store))}</span></div><div className="actions"><button onClick={()=>{sessionStorage.removeItem('visitor-market-return');sessionStorage.removeItem('visitor-market-return-source');sessionStorage.removeItem('visitor-avatar-return');navigate('资源广场');showAuth('browse')}}>资源广场</button><button onClick={()=>{navigate('公开作品');showAuth('browse')}}>公开作品</button><button onClick={()=>showAuth('login')}>登录</button><button className="primary" onClick={()=>showAuth('register')}>注册</button></div></header>
  <main>{authMode==='browse'?(page==='公开作品'?<VisitorPublicWorks key={entryKey} store={store} selected={entryKey} onSelect={id=>{rememberView('公开作品',id);setEntryKey(id)}} onBack={()=>navigate('公开作品')} onBrowse={()=>navigate('资源广场')}/>:<MarketDirectory store={store} setStore={setStore} entries={entries} kind={kind} query={query} setKind={setKind} setQuery={setQuery} onOpen={open}/>):<VisitorAuthLayout brand={getPlatformBrand(store)}><section className="visitor-auth-panel"><h1>{authMode==='login'?'访客登录':'注册访客账号'}</h1><p className="muted">{entryKey?'登录或注册后继续与所选资源对话。':'使用访客账号管理会话和服务记录。'}</p>
   <form onSubmit={e=>{e.preventDefault();void (authMode==='login'?login():register())}}>
    {!marketEnabled&&authMode==='login'&&<div className="visitor-login-tabs">{(['账号密码','手机密码'] as const).map(m=><button key={m} type="button" aria-pressed={loginMethod===m} className={loginMethod===m?'active':''} onClick={()=>{setLoginMethod(m);setAccount('');setError('')}}>{m}</button>)}</div>}
    {!marketEnabled&&authMode==='login'?<label className="field">{loginMethod==='手机密码'?'手机号':'账号或邮箱'}<input required type={loginMethod==='手机密码'?'tel':'text'} autoComplete="username" value={account} onChange={e=>setAccount(e.target.value)} placeholder={loginMethod==='手机密码'?'输入注册手机号':'输入邮箱或账户编号'}/></label>:<>
    {!marketEnabled&&<label className="field">称呼<input required maxLength={40} value={name} onChange={e=>setName(e.target.value)}/></label>}
    <VisitorContactChoice kind={contactType} value={email} disabled={busy||sending} onKindChange={kind=>{setContactType(kind);setChallenge(undefined);setCode('');setError('')}} onChange={value=>{setEmail(value);setChallenge(undefined);setCode('');setError('')}}/>
    <div className="field"><label htmlFor="visitor-verification-code">验证码</label>
     <div className="visitor-code-row"><input id="visitor-verification-code" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} placeholder="输入六位验证码"/>
      <button type="button" disabled={sending||cooldown>0} onClick={()=>void sendCode()}>{sending?'发送中…':cooldown>0?cooldown+' 秒后重发':activeChallenge?'重新发送':'获取验证码'}</button></div>
     {activeChallenge&&<p className="visitor-code-hint" role="status">{!marketEnabled&&verificationIsDemo?'验证码 '+activeChallenge.demoCode+'（未发送短信或邮件）':'验证码已发送，请查收短信或邮件。'}</p>}
     {!marketEnabled&&verificationIsDemo&&!activeChallenge&&<p className="visitor-code-hint">获取验证码后将在此显示。</p>}
    </div></>}
    {!marketEnabled&&<label className="field">密码<input required type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete={authMode==='login'?'current-password':'new-password'} placeholder={authMode==='login'?'请输入密码':'设置 8 至 128 位密码'}/></label>}
    {!marketEnabled&&authMode==='register'&&<label className="field">确认密码<input required type="password" autoComplete="new-password" value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>}
    {error&&<p role="alert">{error}</p>}<button className="primary" disabled={busy}>{busy?'处理中…':authMode==='login'?'登录访客端':'注册并继续'}</button>
   </form>
   <div className="visitor-auth-footer">
    <p>{authMode==='login'?'还没有账号？':'已经有账号？'} <button type="button" className="visitor-auth-link" onClick={()=>showAuth(authMode==='login'?'register':'login')}>{authMode==='login'?'注册账号':'登录账号'}</button></p>
    <button type="button" className="visitor-auth-back" onClick={()=>{sessionStorage.removeItem('visitor-market-return');sessionStorage.removeItem('visitor-market-return-source');navigate('资源广场');showAuth('browse')}}>← 返回资源广场</button>
   </div></section></VisitorAuthLayout>}</main></div>;
 }
 return <div className="visitor-market"><header className="visitor-workspace-header"><div className="market-brand"><PlatformBrandMark brand={getPlatformBrand(store)} className="market-brand-mark"/><span className="market-brand-copy"><b>{brandName(getPlatformBrand(store))}</b></span></div><nav aria-label="访客导航">{['资源广场','公开作品','我的会话','服务记录','我的账户'].map(p=><button key={p} className={page===p?'selected':''} aria-current={page===p?'page':undefined} onClick={()=>navigate(p)}><VisitorNavIcon name={p}/><span>{translate(p)}</span></button>)}</nav><div className="visitor-header-tools"><VisitorLanguageSelect/><div ref={accountMenuRef} className="visitor-account-menu"><button className="visitor-account-trigger" aria-expanded={accountMenu} onClick={()=>setAccountMenu(!accountMenu)}><ProfilePhoto className="visitor-header-avatar" photo={visitor.profilePhoto} name={visitor.name}/><span className="visitor-header-name">{visitor.name}</span><span className="visitor-header-chevron" aria-hidden="true">⌄</span></button>{accountMenu&&<div className="visitor-account-popover"><button onClick={logout}>退出登录</button></div>}</div></div></header>
 <main>{page==='公开作品'&&<VisitorPublicWorks key={entryKey} store={store} selected={entryKey} onSelect={id=>{rememberView('公开作品',id);setEntryKey(id)}} onBack={()=>navigate('公开作品')} onBrowse={()=>navigate('资源广场')}/>}
 {page==='资源广场'&&<MarketDirectory store={store} setStore={setStore} actorId={id||undefined} entries={entries} kind={kind} query={query} setKind={setKind} setQuery={setQuery} onOpen={chat}/>}
 {page==='我的会话'&&<div className="visitor-conversation-workspace"><div className="visitor-conversation-heading"><h1>我的会话</h1><p>继续已有对话，或从资源广场开启新会话。</p></div><div className="market-session-layout"><VisitorSessionList store={store} feedback={!marketEnabled&&entry?.products[0]?<ProductFeedbackForm key={JSON.stringify([principal,entry.ownerId,entry.products[0].id])} store={store} setStore={setStore} principal={principal} ownerId={entry.ownerId||'platform'} productId={entry.products[0].id}/>:undefined} canNew={!!entry} sessions={sessions} entries={entries} query={sessionQuery} onQuery={setSessionQuery} failure={roomEdit.failed?roomEdit.retry:undefined} onUpdate={async(id,change)=>{if(!await roomEdit.update(id,change))return false;if(change.archived&&(selectedSession===id||!selectedSession&&entryKey&&sessions.find(c=>c.agentKey===entryKey&&!c.archivedAt)?.id===id))setSelectedSession(id);return true}} onNew={()=>{if(!entry){navigate('资源广场');return}const existing=sessions.find(c=>c.agentKey===entry.key&&!c.archivedAt&&!c.messages.length);const result=existing?{store,id:existing.id}:startMarketConversation(store,principal,platform,entry.key);if(!result.id)return;if(!marketEnabled)setStore(result.store);rememberView('我的会话',entry.key,result.id);setSelectedSession(result.id)}} selectedId={selectedSession||sessions.find(x=>x.agentKey===entryKey)?.id} onSelect={c=>{rememberView('我的会话',c.agentKey,c.id);setSelectedSession(c.id);setEntryKey(c.agentKey)}}/>{(entry||sessions.some(c=>c.agentKey===entryKey))?<MarketConversation feedbackInSidebar key={selectedSession||entryKey} initialText={visitorDraft||undefined} sessionId={selectedSession||undefined} drafts={drafts.current} store={store} setStore={setStore} platform={platform} principal={principal} entryKey={entryKey}/>:<VisitorConversationEmpty unavailable={!!entryKey} hasHistory={sessions.some(c=>!c.archivedAt)} onBrowse={()=>navigate('资源广场')}/>}</div></div>}
 {page==='服务记录'&&<section className="visitor-detail-page visitor-finance-page"><div className="visitor-page-heading"><div><h1>{translate('服务记录')}</h1><p>{translate('查看会话扣费明细。')}</p></div>{focusedUsage&&<button type="button" onClick={()=>navigate('我的账户')}>{translate('返回我的账户')}</button>}</div><ServiceUsagePanel key={focusedUsage||"all"} focusedId={focusedUsage||undefined} store={store} principalId={visitorKey(visitor.id)} onBrowse={()=>navigate('资源广场')} onSession={id=>{const c=sessions.find(x=>x.id===id);if(c){rememberView('我的会话',c.agentKey,c.id);setSelectedSession(c.id);setEntryKey(c.agentKey);setPage('我的会话')}}}/></section>}
 {page==='我的账户'&&<section className="visitor-account-page visitor-finance-page"><div className="visitor-page-heading"><div><h1>{translate('我的账户')}</h1><p>{translate('查看积分余额、充值与积分流水。')}</p></div></div>
 <div className="visitor-account-summary">{!marketEnabled&&<VisitorProfilePanel store={store} visitor={visitor} setStore={setStore}/>}<div className="visitor-balance"><span className="visitor-balance-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><rect x="3" y="6" width="18" height="14" rx="3" stroke="currentColor" strokeWidth="1.7"/><path d="M3 9V6a2 2 0 0 1 2-2h12" stroke="currentColor" strokeWidth="1.7"/><path d="M21 12h-5a2 2 0 0 0 0 4h5" stroke="currentColor" strokeWidth="1.7"/></svg></span><div><span>{translate('积分余额')}</span><strong>{marketEnabled?workspace?.balance?.toFixed(4)??'—':remotePayments?(remoteBalance===null?'—':remoteBalance.toFixed(4)):visitor.points.toFixed(4)}</strong></div>{(!marketEnabled||marketPayments)&&<VisitorRecharge key={visitor.id} visitorId={visitor.id} setStore={setStore} onBalance={setRemoteBalance} onLedger={setPaymentLedger} onBalanceError={setBalanceError} balanceRefresh={balanceRefresh}/>}{remotePayments&&balanceError&&<div role="status" className="visitor-balance-error"><span>{translate(balanceError)}</span><button onClick={()=>{setBalanceError('');setBalanceRefresh(n=>n+1)}}>{translate('重新加载余额')}</button></div>}<small>{translate('用于资源服务调用')}</small></div></div>
 {marketEnabled&&!marketPayments?null:remotePayments?<PaymentLedgerPanel key={visitor.id} visitorId={visitor.id} revision={paymentLedger}/>:<VisitorAccountLedger key={visitor.id} store={store} visitor={visitor} onOpen={openLedgerRecord} onBrowse={()=>navigate('资源广场')}/>}
 <p className="visitor-section-hint">{marketEnabled&&!marketPayments?'请在服务记录中核对已结算的积分。':remotePayments?'此处展示服务端充值流水。其他业务流水需从对应账本查询。':'访客账户、积分及服务记录仅保存在当前浏览器。'}</p></section>}
 </main></div>
}

export function MarketSessionList({store,setStore,platform,principal,onOpen}:{store:Store;setStore:Shared['setStore'];platform:DiscoverAgent[];principal:MarketPrincipal;onOpen:(key:string,sessionId:string)=>void}){
 const [query,setQuery]=useState(''),[archived,setArchived]=useState(false),[editing,setEditing]=useState(''),[title,setTitle]=useState('');
 const sessions=marketSessions(store,principal);
 const matches=useChatMatches(store,sessions[0]?.principalId,query,'market');
 const rows=sessions.filter(c=>!!c.archivedAt===archived).map(c=>{
  const entry=resolveMarketEntry(store,platform,c.agentKey,principal);
  const historicalName=c.historicalProductName||store.serviceUsage?.find(u=>u.sessionId===c.id&&u.buyerId===c.principalId)?.productName;
  const resource=entry?.name||historicalName||'历史资源会话';
  return {c,entry,resource,name:c.title||resource};
 }).filter(row=>matches.data?.has(row.c.id)||[row.name,row.resource].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const directory=useChatDirectory(rows,JSON.stringify([sessions[0]?.principalId,query,archived]));
 const {update,failed,retry}=useMarketRoomEdit(store,principal,(id,change)=>setStore(s=>updateMarketConversation(s,principal,id,change)));
 return <section className="market-session-list directory-session-list"><div className="directory-session-list-head"><h2>我的资源会话</h2><div className="directory-session-tabs" aria-label="会话状态"><button type="button" aria-pressed={!archived} onClick={()=>{setArchived(false);setEditing('')}}>进行中</button><button type="button" aria-pressed={archived} onClick={()=>{setArchived(true);setEditing('')}}>已归档</button></div></div><div className="directory-session-search"><input aria-label="搜索资源会话" placeholder="搜索会话名称或提问" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" onClick={()=>setQuery('')}>清除搜索</button>}</div>
 <div className="directory-session-rows"><HistoryReadStatus {...(failed?{failed,retry,loading:false}:matches)}/>{rows.length?directory.items.map(({c,entry,name,resource})=><div className="directory-session-row" key={c.id}>
 {editing===c.id?<form className="directory-session-edit" onSubmit={async e=>{e.preventDefault();if(!title.trim())return;if(await update(c.id,{title:title.trim()}))setEditing(active=>active===c.id?'':active)}}><input autoFocus aria-label="会话名称" maxLength={60} required value={title} onChange={e=>setTitle(e.target.value)}/><button type="submit" disabled={!title.trim()}>保存</button><button type="button" onClick={()=>setEditing('')}>取消</button></form>:<><div className="directory-session-copy"><strong>{name}</strong><small>{name!==resource?resource+' · ':''}{!entry?'仅历史可读 · ':''}{new Date(c.updatedAt).toLocaleString('zh-CN',{hour12:false})}</small></div><div className="directory-session-actions"><button type="button" onClick={()=>onOpen(c.agentKey,c.id)}>{archived||!entry?'查看历史':'打开会话'}</button><button type="button" onClick={()=>{setTitle(name);setEditing(c.id)}}>重命名</button><button type="button" onClick={()=>{if(archived||window.confirm('归档此会话？历史记录和计费记录将保留。'))update(c.id,{archived:!archived})}}>{archived?'恢复':'归档'}</button></div></>}
 </div>):<p className="muted">{query.trim()?'没有匹配的会话。':archived?'暂无归档会话。':'暂无会话。选择资源后即可开始对话。'}</p>}{directory.status}</div></section>
}
