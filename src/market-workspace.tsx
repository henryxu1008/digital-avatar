import {VisitorRecharge,PaymentLedgerPanel,remotePayments} from './payment-ui';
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
import {ReplyActions} from './reply-actions';
import {VisitorSessionList,VisitorConversationEmpty} from './visitor-session-list';
import {VisitorNavIcon} from './visitor-nav-icon';
import {ProductFeedbackForm} from './product-feedback-ui';
import {translate} from './i18n';
import {ServiceUsagePanel} from './service-usage-panel';
import {makeVisitorCredential,verifyVisitorCredential} from './visitor-auth';
import {useState,useEffect,useRef} from 'react';
import {VisitorLanguageSelect} from './language-switch';
import {VisitorProfilePanel} from './visitor-profile-panel';
import {VisitorAccountLedger} from './visitor-account-ledger';
import {ProfilePhoto} from './profile-photo-field';
import {VisitorContactChoice} from './visitor-contact-choice';
import type {VisitorContactKind} from './visitor-contact-choice';
import {createLead,publicProfile} from './consultation';
import {recordMarketplaceEntry} from './product-attribution';
import type {ConsultationInput} from './consultation';
import type {Dispatch,SetStateAction} from 'react';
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
import {requestGrsai} from './grsai-client';
import {modelConnection,isLocalConnection,configuredModel,requestModelConnection} from './model-connection';
import type {GrsaiRegion,GrsaiResult} from './grsai-client';
import {grsaiMarketModels,grsaiMarketMessages} from './grsai-market';
import type {MarketPrincipal,MarketEntry} from './market-conversations';
import './market-workspace.css';
import './visitor-sidebar.css';
import {marketMediaIntent} from './market-media';
import {MarketMediaConfirm} from './market-media-confirm';
import {MarketDirectory} from './market-directory';
import {VisitorPublicWorks} from './visitor-public-works';
import {VisitorAuthLayout} from './visitor-auth-layout';
import {checkVisitorCode,contactKind,normalizeContact,sendVisitorCode,verificationIsDemo} from './visitor-verification';
import type {VerificationChallenge} from './visitor-verification';
import {spendablePoints} from './wallet-allocation';
import {textFallbacks,runTextFailover,credentialFingerprint} from './model-failover';
import {isImageAttachment,readModelImage,modelImageIssue} from './model-image-input';
import {effectivePointRates,modelPointRates,affordableFallback} from './model-point-pricing';
type SetStore=Dispatch<SetStateAction<Store>>;
type Shared={store:Store;setStore:SetStore;platform:DiscoverAgent[]};
type MarketDraft={text:string;product:string;file?:File;mode?:LearningMode;sources?:string[]};
export function MarketConversation({store,setStore,platform,principal,entryKey,drafts,initialText,sessionId,preferredModelId,onBusyChange}:{principal:MarketPrincipal;entryKey:string;sessionId?:string;initialText?:string;preferredModelId?:number;onBusyChange?:(busy:boolean)=>void;drafts?:Map<string,MarketDraft>}&Shared){
 const resolved=resolveMarketEntry(store,platform,entryKey,principal);
 const entry=resolved?.products.length?resolved:undefined;
 const draftKey=sessionId||entryKey; const conversation=marketSessions(store,principal).find(c=>c.agentKey===entryKey&&(sessionId?c.id===sessionId:!c.archivedAt));
 const reader=useReplyReadAloud(conversation?.messages||[]);
 const [text,setText]=useState(()=>initialText||drafts?.get(draftKey)?.text||''),[product,setProduct]=useState(()=>drafts?.get(draftKey)?.product||''),[notice,setNotice]=useState('');
 const [mediaConfirmText,setMediaConfirmText]=useState('');
 const [mode,setMode]=useState<LearningMode>(()=>drafts?.get(draftKey)?.mode||'课堂答疑');
 const [sources,setSources]=useState<string[]|undefined>(()=>drafts?.get(draftKey)?.sources);
 const composeRef=useRef<HTMLTextAreaElement>(null);
 const latestStore=useRef(store);latestStore.current=store;
 const [listening,setListening]=useState(false);
 const [pendingFile,setPendingFile]=useState<File|null>(()=>drafts?.get(draftKey)?.file||null),[sending,setSending]=useState(false);const sendingRef=useRef(false);
 useEffect(()=>{onBusyChange?.(sending);return()=>onBusyChange?.(false)},[sending,onBusyChange]);
 const mediaIntent=!pendingFile?marketMediaIntent(text):undefined;
 const confirmMedia=!!mediaIntent&&mediaConfirmText===text.trim();
 const attachmentLimitMB=runtimeValues(store.runtimeConfig).attachmentLimitMB,attachmentError=pendingFile?attachmentIssue(pendingFile,attachmentLimitMB):undefined;
 const [primaryKeys,setPrimaryKeys]=useState<Record<string,string>>({}),region:GrsaiRegion='domestic';
 const [backupKeys,setBackupKeys]=useState<Record<number,{fingerprint:string;value:string}>>({});
 const abortRef=useRef<AbortController|undefined>(undefined);
 useEffect(()=>()=>{abortRef.current?.abort()},[]);
 useEffect(()=>{if(drafts){if(text||product||pendingFile||mode!=='课堂答疑'||sources!==undefined)drafts.set(draftKey,{text,product,file:pendingFile||undefined,mode,sources});else drafts.delete(draftKey)}},[drafts,draftKey,text,product,pendingFile,mode,sources]);
 useEffect(()=>{
  if(product&&!entry?.products.some(p=>p.id===product)){setProduct('');setNotice('所选服务已变更或下架，请重新选择。')}
 },[entry,product]);
 const logRef=useRef<HTMLDivElement>(null),nearBottom=useRef(true);
 const [showLatest,setShowLatest]=useState(false);
 const trackScroll=()=>{const log=logRef.current;if(!log)return;nearBottom.current=log.scrollHeight-log.scrollTop-log.clientHeight<72;setShowLatest(!nearBottom.current)};
 const goLatest=()=>{const log=logRef.current;if(log){log.scrollTop=log.scrollHeight;nearBottom.current=true;setShowLatest(false)}};
 const [consult,setConsult]=useState(false),[receipt,setReceipt]=useState('');
 const [lead,setLead]=useState<ConsultationInput>(()=>({requestId:crypto.randomUUID(),name:'',contactType:'电子邮箱',contact:'',need:'',consent:false}));
 const route=entry?.ownerId&&entry.avatarId!==undefined?{ownerId:entry.ownerId,avatarId:entry.avatarId}:undefined;
 const canConsult=!entryKey.startsWith('ticket:')&&!!route&&publicProfile(store,route)?.consultation===true&&(!('userId' in principal)||principal.userId!==route.ownerId);
 const personalWallet='userId' in principal?store.personal[principal.userId]:undefined;
 const balance='visitorId' in principal?store.visitorAccounts?.find(v=>v.id===principal.visitorId)?.points:personalWallet?Math.min(personalWallet.points,spendablePoints(personalWallet.ledger,entry?.products[0]?.policy?.courseId)):undefined;
 const buyerId='visitorId' in principal?visitorKey(principal.visitorId):principal.userId;
 const memoryUser=remoteMemory&&'userId' in principal?store.users.find(u=>u.id===buyerId&&u.role!=='管理端'&&u.status==='启用'):undefined;
 const courseId=entry?.key.startsWith('course-service:')?entry.products[0]?.policy?.courseId:undefined;
 const routeRequest={text,hasImage:isImageAttachment(pendingFile)};
 const realModels=entry?grsaiMarketModels(store,principal,entry,mode,routeRequest,preferredModelId):[];
 const realModel=realModels[0];
 const pricingPolicy=entry?.products[0]?.policy,modelPricing=pricingPolicy?.pricingMode==='model';
 const realMode=preferredModelId!==undefined||modelPricing||store.models.some(m=>m.enabled&&configuredModel(m));
 const displayRates=pricingPolicy?(modelPricing?modelPointRates(store,realModel?.id):effectivePointRates(store,pricingPolicy,realModel?.id)):undefined;
 const connection=realModel&&modelConnection(realModel);
 const connectionSignature=JSON.stringify(connection);
 const backups=realModel&&preferredModelId===undefined?textFallbacks(store,realModel.id,entry?.products[0]?.policy?.courseId,entry?.key.startsWith('service:platform:'),routeRequest.hasImage,modelPricing):[];
 const effectiveConnection=connection?.kind==='grsai'&&!realModel?.connection?{...connection,region}:connection;
 const primaryFingerprint=realModel?credentialFingerprint(realModel,effectiveConnection):'';
 const manualKey=primaryKeys[primaryFingerprint]||'',apiKey=manualKey.trim()||providerKey(buyerId,realModel);
 const realSendIssue=modelPricing&&!realMode?'本服务按模型积分费率计费，请先启用真实模型调用。':
  realMode&&(modelImageIssue(pendingFile)||(preferredModelId!==undefined&&!realModel?'所选模型不适用于本服务、当前授权或附件。请在左侧选择平台自动选择，或更换模型。':modelPricing&&!displayRates?'当前模型未配置积分费率，请联系管理员。':!realModel||!connection?(routeRequest.hasImage?'暂无可用的图片理解服务，请联系管理员。':'暂无可用服务，请联系管理员检查平台配置。'):!isLocalConnection(connection)&&!apiKey.trim()?'当前演示环境需要在平台调用状态中填写临时 API Key。':''));
 const backupSignatures=JSON.stringify(backups.map(m=>[m.id,credentialFingerprint(m)]));
 useEffect(()=>{
  const signatures=new Map<number,string>(JSON.parse(backupSignatures));
  setBackupKeys(keys=>Object.fromEntries(Object.entries(keys).filter(([id,key])=>signatures.get(+id)===key.fingerprint)));
 },[backupSignatures]);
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
 const retrievalReady=courseId===undefined||!text.trim()||retrieval?.key===retrievalKey;
 const documentHit=retrieval?.key===retrievalKey?retrieval.hit:undefined;
 useEffect(()=>{
  if(courseId===undefined||!text.trim()||!('userId' in principal))return;
  const user=store.users.find(u=>u.id===principal.userId);if(!user)return;
  let cancelled=false;
  const timer=window.setTimeout(()=>{retrieveCourseDocument(store,user,courseId,text,sources).then(result=>{if(!cancelled)setRetrieval({key:retrievalKey,...result})}).catch(()=>{if(!cancelled)setRetrieval({key:retrievalKey,unavailable:true})})},250);
  return ()=>{cancelled=true;window.clearTimeout(timer)};
 },[retrievalKey]);
 const quote=!mediaIntent&&entry&&(text.trim()||pendingFile)&&retrievalReady&&attachmentReady?serviceTurnEstimate(store,entry,buyerId,text.trim()||'附件：'+pendingFile!.name,documentHit,mode,evidence,realMode?realModel?.id:undefined,conversation?.id,modelPricing):undefined;
 useEffect(()=>{if(nearBottom.current)goLatest()},[conversation?.messages.length]);
 const submitLead=()=>{if(!route)return;const productId=entryKey.startsWith('service:')?entry?.products[0]?.id:undefined;const result=createLead(store,route,lead,'对话引导',productId);if(result.error){setNotice(result.error);return}if(result.id){setStore(result.store);setReceipt(result.id);setConsult(false);setNotice('')}};
 if(!entry||conversation?.archivedAt){
  if(conversation)return <div className="market-chat"><div className="market-chat-head"><h2>历史会话</h2><p>{conversation.archivedAt?'会话已归档，恢复后可继续对话。':'资源已下架或授权已失效，历史记录仅供查看。'}</p></div>
   <div ref={logRef} onScroll={trackScroll} tabIndex={0} className="market-chat-log" role="log" aria-label="历史会话">{conversation.messages.map(m=><div key={m.id} className={'market-message '+(m.role==='用户'?'from-user':'')}><div className="market-bubble">{m.text}{m.attachment&&<AttachmentView attachment={m.attachment} autoPreview={m.role==='分身'} />}</div>
   {m.role==='分身'&&m.text.trim()&&<ReplyActions id={m.id} text={m.text} playing={reader.playing} supported={reader.supported} onPlay={reader.play}/>}{m.usageId&&(()=>{const usage=store.serviceUsage?.find(x=>x.id===m.usageId);return usage&&<small className="muted">{usage.estimated?'演示估算':'供应商用量'} · 输入 {usage.inputTokens} / 输出 {usage.outputTokens} Token · {usage.freeReason||usage.points.toFixed(4)+' 积分'}</small>})()}{m.orderId&&<small>关联订单 {m.orderId}</small>}</div>)}</div>
   {showLatest&&<button type="button" className="market-jump-latest" onClick={goLatest}>回到最新消息 ↓</button>}
   {conversation.archivedAt?<button type="button" onClick={()=>setStore(s=>updateMarketConversation(s,principal,conversation.id,{archived:false}))}>恢复会话</button>:<p className="muted">该资源目前无法继续发送消息或确认服务。</p>}</div>;
  return <p className="notice">该资源已下架或授权已失效。</p>;
 }
 const send=async()=>{if(sendingRef.current||listening)return;if(mediaIntent){setMediaConfirmText(text.trim());setNotice('');return}if(attachmentError){setNotice(attachmentError);return}if(realSendIssue){setNotice(realSendIssue);return}if(!retrievalReady||!attachmentReady){setNotice('正在读取课程资料或附件，请稍候。');return}const message=text.trim()||(pendingFile?'附件：'+pendingFile.name:'');const issue=serviceSendIssue(store,principal,platform,entryKey,message,documentHit,mode,evidence,realMode?realModel?.id:undefined,modelPricing);if(issue){setNotice(issue);return}
 const activeSessionId=conversation?.id||sessionId;
 const courseTurn=courseId!==undefined?prepareCourseTurn(store,principal,platform,entryKey,message,activeSessionId,documentHit,mode,sources,evidence,realMode?realModel?.id:undefined,modelPricing):undefined;
 if(courseId!==undefined&&!courseTurn){setNotice('无法开始本轮对话，请检查授权和会话状态。');return}
 sendingRef.current=true;setSending(true);let attachment;let external:GrsaiResult|undefined;
 try{if(realMode){
  if(!realModel||!connection||!isLocalConnection(connection)&&!apiKey.trim()){setNotice('平台服务不可用，或当前演示环境缺少临时密钥。');return}
  const controller=new AbortController();abortRef.current=controller;
  const image=routeRequest.hasImage&&pendingFile?await readModelImage(pendingFile):undefined;
  const messages=grsaiMarketMessages(store,entry,buyerId,message,mode,conversation,documentHit,evidence,realModel.id);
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
   return c.kind==='grsai'&&!m.connection?requestGrsai({key:credential(m.id),region:m.id===primary.id?region:(c.region||'domestic'),model:m.name},messages,signal):requestModelConnection(c,m.name,credential(m.id),messages,signal,true,image);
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
 if(abortRef.current?.signal.aborted){if(attachment)await removeChatAttachment(attachment.id);setNotice('已停止等待，本轮未结算。服务可能已处理请求。');return}
 const current=latestStore.current;
 if(!courseTurn&&resolveMarketEntry(current,platform,entryKey,principal)?.products[0]?.updatedAt!==entry.products[0]?.updatedAt){if(attachment)await removeChatAttachment(attachment.id);setNotice('服务设置已更新，请重新发送。');return}
 const next=courseTurn?completeCourseTurn(current,principal,platform,courseTurn,attachment,external):external?completeExternalMarketTurn(current,principal,platform,entry,message,activeSessionId,attachment,external):appendMarketMessage(current,principal,platform,entryKey,message,product||undefined,activeSessionId,attachment,documentHit,mode,sources);
 if(next===current){if(attachment)await removeChatAttachment(attachment.id);setNotice(courseTurn?'课程授权、资料、余额或安全策略已变更，本次未扣费。请重新发送。':serviceSendIssue(current,principal,platform,entryKey,message)||'发送失败，请检查会话状态。');return}
 nearBottom.current=true;setShowLatest(false);setStore(next);setNotice('userId' in principal&&(next.personal[principal.userId]?.memories?.length||0)>(current.personal[principal.userId]?.memories?.length||0)?'已记录个人记忆，可在记忆管理中查看。':'');setText('');setProduct('');setPendingFile(null);composeRef.current?.focus();
 }catch(e){if(attachment)await removeChatAttachment(attachment.id);setNotice(abortRef.current?.signal.aborted?'已停止等待，本轮未结算。服务可能已处理请求。':e instanceof Error?e.message:'发送失败。')}finally{abortRef.current=undefined;sendingRef.current=false;setSending(false)}
 };
 return <div className="market-chat"><div className="market-chat-head"><div className="market-chat-identity"><span className="market-chat-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 5c4-1 7 0 9 3 2-3 5-4 9-3v13c-4-1-7 0-9 2-2-2-5-3-9-2zM12 8v12"/></svg></span><div><h2>{entry.name}</h2><p>{entry.intro||'公开服务'}</p></div></div>
 {memoryUser&&<MemoryChatEntry key={buyerId+entryKey} courseId={courseId} store={store} user={memoryUser} avatarId={entry.ownerId===buyerId?entry.avatarId:undefined}/>}
 <label className="market-auto-read"><input type="checkbox" role="switch" checked={reader.automatic} disabled={!reader.supported} onChange={e=>reader.setAutomatic(e.target.checked)}/> 自动朗读</label></div>
 {!mediaIntent&&(realMode?<section className="table-wrap"><strong>平台调用状态</strong><fieldset disabled={sending}>
 <p className="muted" role="status">{realModel?(preferredModelId!==undefined?'本轮使用所选模型：':'平台匹配模型：')+realModel.provider+' · '+realModel.name:'暂无符合权限和能力要求的服务，请调整模型选择或联系管理员。'}</p>
 {realModel&&<p className="muted">当前演示环境通过浏览器直连模型。外部服务需要临时密钥，密钥仅保留在当前页面。</p>}
 {realModel&&connection&&!isLocalConnection(connection)&&<label className="field">{connection.kind==='grsai'?'Grsai API Key':'API Key'}<input type="password" autoComplete="off" value={manualKey} placeholder={apiKey&&!manualKey?"使用供应商密钥":""} onChange={e=>setPrimaryKeys(keys=>({...keys,[primaryFingerprint]:e.target.value}))}/></label>}
 {!!backups.length&&<details><summary>备用服务连接</summary><p className="muted">启用备用后，失败时可能向备用服务发送本轮内容。供应商可能产生费用。</p>{backups.map(m=>{
 const fingerprint=credentialFingerprint(m),c=modelConnection(m)!;
 return isLocalConnection(c)?null:<label className="field" key={m.id}>备用服务 {m.provider} API Key<input type="password" autoComplete="off" value={backupKeys[m.id]?.fingerprint===fingerprint?backupKeys[m.id].value:''} onChange={e=>setBackupKeys(k=>({...k,[m.id]:{fingerprint,value:e.target.value}}))}/></label>
 })}</details>}
 </fieldset></section>:<p className="muted">当前为本地演示对话。配置平台模型后将自动调用真实服务。</p>)}
 <div ref={logRef} onScroll={trackScroll} tabIndex={0} className="market-chat-log" role="log" aria-label="资源会话"><div className="market-bubble">{entry.welcome||'你好，我是'+entry.name+'。你希望我协助什么？'}</div>
 {(conversation?.messages||[]).map(m=><div key={m.id} className={'market-message '+(m.role==='用户'?'from-user':'')}><div className="market-bubble">{m.text}{m.attachment&&<AttachmentView attachment={m.attachment} autoPreview={m.role==='分身'} />}</div>
 {m.role==='分身'&&m.text.trim()&&<ReplyActions id={m.id} text={m.text} playing={reader.playing} supported={reader.supported} onPlay={reader.play}/>}{m.learningMode&&<small className="muted">学习场景 · {m.learningMode}</small>}{m.courseSource&&<CourseCitation citation={m.courseSource} course={course} store={store}/>}{m.usageId&&(()=>{const usage=store.serviceUsage?.find(x=>x.id===m.usageId);return usage&&<><small className="muted">{usage.estimated?'演示估算':'供应商用量'} · 输入 {usage.inputTokens} / 输出 {usage.outputTokens} Token · {usage.freeReason||usage.points.toFixed(4)+' 积分'}</small>{usage.fallbackFrom&&<small className="muted">已从 {usage.fallbackFrom} 切换至 {usage.modelProvider} · {usage.modelName} · {usage.fallbackReason}</small>}</>})()}
 {m.offer&&<small className="muted">历史固定价格服务已停用，请按当前服务规则重新对话。</small>}
 </div>)}
 </div>
 {showLatest&&<button type="button" className="market-jump-latest" onClick={goLatest}>回到最新消息 ↓</button>}
 {(entry.key.startsWith('service:')||entry.key.startsWith('course-service:'))&&entry.products[0]?.policy&&<p className="market-selected-service">{displayRates?'按 Token 计费 · 输入 '+displayRates.inputRate+' / 输出 '+displayRates.outputRate+' 积分 / 1000 Token。':'当前模型尚未配置积分费率。'}{modelPricing&&' 按实际调用模型结算，备用模型费率不得高于主模型。'}{balance!==undefined&&' · 可用余额 '+balance.toFixed(4)+' 积分'}。发送前为本地估算，真实调用按供应商用量结算。{quote&&' 本次预计 '+quote.points.toFixed(4)+' 积分。'}</p>}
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
 {reader.notice&&<p role="status" className="muted">{reader.notice}</p>}
 <div className="market-compose">{pendingFile&&<PendingAttachment file={pendingFile} disabled={sending} onRemove={()=>setPendingFile(null)}/>}
 {attachmentError&&<p role="alert">{attachmentError}</p>}
 <form onSubmit={e=>{e.preventDefault();send()}}>
 <textarea ref={composeRef} aria-label="会话消息" maxLength={2000} value={text} disabled={sending} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(!sending&&!listening&&(text.trim()||pendingFile)&&(mediaIntent||!realSendIssue&&retrievalReady&&attachmentReady&&(!quote||balance===undefined||quote.points<=balance)))void send()}}} placeholder="输入你的问题…"/>
 <div className="market-compose-toolbar"><ComposerTools compact attachmentLimitMB={attachmentLimitMB} disabled={sending} onListeningChange={setListening} onFile={f=>{if(!pendingFile||window.confirm('替换当前待发送附件？'))setPendingFile(f)}} onInsert={value=>{const next=text+(text.trim()?'\n':'')+value;if(next.length>2000)return false;setText(next);return true}}/>
 {confirmMedia?null:sending&&realMode?<button type="button" onClick={()=>abortRef.current?.abort()}>停止等待</button>:<button className="primary" disabled={sending||listening||!!attachmentError||!mediaIntent&&(!!realSendIssue||!retrievalReady||!attachmentReady||!!quote&&balance!==undefined&&quote.points>balance)||(!text.trim()&&!pendingFile)}>{mediaIntent?'查看生成费用':'发送'}</button>}</div></form>
 {confirmMedia&&mediaIntent&&<MarketMediaConfirm key={text.trim()} store={store} setStore={setStore} platform={platform} principal={principal} entryKey={entryKey} sessionId={conversation?.id||sessionId} task={mediaIntent} text={text.trim()} onCancel={()=>setMediaConfirmText('')} onDone={()=>{setMediaConfirmText('');setText('');setNotice('');composeRef.current?.focus()}}/>}
 {realSendIssue&&!mediaIntent&&!sending&&<small className="muted" role="status">{realSendIssue}</small>}
 {quote&&balance!==undefined&&quote.points>balance&&<p role="alert">预计所需积分超过可用余额，请补充积分或缩短消息后重试。</p>}
 {sending&&realMode&&<small className="muted">停止等待后，供应商仍可能已处理请求并产生费用。</small>}
 {courseId!==undefined&&pendingFile&&<small className="muted" role="status">{!attachmentReady?'正在读取附件正文…':!readableFile?'此格式仅保存附件，暂不参与回答。':attachmentRead?.error||(evidence?'本轮将引用附件原文摘录。':'正文已读取，未匹配到相关摘录。')}</small>}
 {!retrievalReady&&<small className="muted" role="status">正在匹配课程资料…</small>}
 {retrieval?.key===retrievalKey&&retrieval.unavailable&&<small className="muted" role="status">部分课程资料在当前浏览器不可用，本次仅使用可访问的资料。</small>}
 <small className="muted">Enter 发送 · Shift + Enter 换行 · {text.length}/2000</small>
 <ProductFeedbackForm store={store} setStore={setStore} principal={principal} ownerId={entry.ownerId||'platform'} productId={entry.products[0].id}/>
 {canConsult&&(receipt?<p role="status">咨询已登记 · {receipt}</p>:consult?<form className="market-consult" onSubmit={e=>{e.preventDefault();submitLead()}}>
 <p>自愿留资，联系方式仅提供给分身所有者用于本次咨询。请使用测试信息。</p>
 <label className="field">称呼<input maxLength={40} value={lead.name} onChange={e=>setLead({...lead,name:e.target.value})}/></label>
 <label className="field">联系方式类型<select value={lead.contactType} onChange={e=>setLead({...lead,contactType:e.target.value as ConsultationInput['contactType'],contact:''})}><option>电子邮箱</option><option>手机号</option><option>微信</option></select></label>
 <label className="field">联系方式<input required value={lead.contact} onChange={e=>setLead({...lead,contact:e.target.value})}/></label>
 <label className="field">咨询需求<textarea required maxLength={1000} value={lead.need} onChange={e=>setLead({...lead,need:e.target.value})}/></label>
 <label><input type="checkbox" checked={lead.consent} onChange={e=>setLead({...lead,consent:e.target.checked})}/> 同意向分身所有者提供上述信息用于咨询联系</label>
 <div className="actions"><button type="button" onClick={()=>{setConsult(false);setNotice('');setLead({requestId:crypto.randomUUID(),name:'',contactType:'电子邮箱',contact:'',need:'',consent:false})}}>取消</button><button className="primary" disabled={!lead.consent}>提交咨询</button></div>
 </form>:<button onClick={()=>setConsult(true)}>自愿留下联系方式</button>)}
 {notice&&<p role="alert">{notice}</p>}<small className="muted">真实调用使用当前模型的接入配置，积分账本为当前浏览器演示数据。</small></div></div>
}
export function VisitorWorkspace({store,setStore,platform}:Shared){
 const [remoteBalance,setRemoteBalance]=useState<number|null>(null);
 const [balanceError,setBalanceError]=useState(''),[balanceRefresh,setBalanceRefresh]=useState(0);
 const [paymentLedger,setPaymentLedger]=useState<PaymentLedger[]>([]);
 const [loginMethod,setLoginMethod]=useState<'账号密码'|'手机密码'>('账号密码');
 const [challenge,setChallenge]=useState<VerificationChallenge>(),[code,setCode]=useState(''),[sending,setSending]=useState(false),[clock,setClock]=useState(Date.now);
 const [contactType,setContactType]=useState<VisitorContactKind>('sms');
 const drafts=useRef(new Map<string,MarketDraft>());
 const [accountMenu,setAccountMenu]=useState(false);
 const [orderStatus,setOrderStatus]=useState('全部');
 const [focusedOrder,setFocusedOrder]=useState(()=>history.state?.visitorView?.orderId||'');
 const [focusedUsage,setFocusedUsage]=useState(()=>history.state?.visitorView?.usageId||'');
 const accountMenuRef=useRef<HTMLDivElement>(null);
 const [id,setId]=useState(()=>sessionStorage.getItem('digital-avatar-visitor')), [account,setAccount]=useState('V001'),[password,setPassword]=useState(''),[error,setError]=useState(''),[authMode,setAuthMode]=useState<'browse'|'login'|'register'>(()=>sessionStorage.getItem('visitor-market-return')?'login':'browse'),[name,setName]=useState(''),[email,setEmail]=useState(''),[repeat,setRepeat]=useState(''),[busy,setBusy]=useState(false);
 const [selectedSession,setSelectedSession]=useState(()=>history.state?.visitorView?.sessionId||'');
 const [entryKey,setEntryKey]=useState(()=>sessionStorage.getItem('visitor-market-return')||(sessionStorage.getItem('digital-avatar-visitor')?history.state?.visitorView?.entryKey:'')||''),[page,setPage]=useState(()=>sessionStorage.getItem('visitor-market-return')?'我的会话':sessionStorage.getItem('digital-avatar-visitor')&&['资源广场','公开作品','我的会话','服务记录','我的账户','我的订单'].includes(history.state?.visitorView?.page)?(history.state.visitorView.page==='我的订单'?'服务记录':history.state.visitorView.page):'资源广场'),[kind,setKind]=useState('全部'),[query,setQuery]=useState(''),[sessionQuery,setSessionQuery]=useState('');
 useEffect(()=>{setRemoteBalance(null);setPaymentLedger([]);setBalanceError('')},[id]);
 const visitor=store.visitorAccounts?.find(v=>v.id===id&&v.status!=='停用'),principal:MarketPrincipal={visitorId:id||''};
 useEffect(()=>{if(id&&!visitor){sessionStorage.removeItem('digital-avatar-visitor');setId(null);setAuthMode('login');setError('账号已停用或不存在，请联系管理员。')}},[id,visitor]);
 const activeChallenge=challenge?.contact===normalizeContact(email)?challenge:undefined;
 const cooldown=activeChallenge?Math.max(0,Math.ceil((activeChallenge.resendAt-clock)/1000)):0;
 useEffect(()=>{
  if(!challenge)return;
  const timer=window.setInterval(()=>setClock(Date.now()),1000);
  return()=>window.clearInterval(timer);
 },[challenge]);
 const entries=marketEntries(store,platform),sessions=marketSessions(store,principal),entry=entries.find(e=>e.key===entryKey);
 useEffect(()=>{
  if(!history.state?.visitorView)history.replaceState({...history.state,visitorView:{page,entryKey}},'');
 },[visitor,page,entryKey]);
 useEffect(()=>{
  if(page==='服务记录'&&focusedOrder){
   const row=document.getElementById('visitor-order-'+focusedOrder);
   row?.scrollIntoView({block:'nearest'});row?.focus();
  }
 },[page,focusedOrder]);
 useEffect(()=>{
  if(!accountMenu)return;
  const close=(e:PointerEvent)=>{if(!accountMenuRef.current?.contains(e.target as Node))setAccountMenu(false)};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){setAccountMenu(false);accountMenuRef.current?.querySelector('button')?.focus()}};
  document.addEventListener('pointerdown',close);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape)};
 },[accountMenu]);
 useEffect(()=>{
  const restore=(e:PopStateEvent)=>{
   if(!e.state?.visitorView)return;
   const view=e.state.visitorView as {page:string;entryKey:string;sessionId?:string;orderId?:string;usageId?:string};
   if(view.page==='我的订单')view.page='服务记录';
   if((visitor?['资源广场','公开作品','我的会话','服务记录','我的账户']:['资源广场','公开作品']).includes(view.page)){setAuthMode('browse');setPage(view.page);setEntryKey(view.entryKey||'');setSelectedSession(view.sessionId||'');setFocusedOrder(view.orderId||'');setFocusedUsage(view.usageId||'');setOrderStatus('全部');setAccountMenu(false)}
  };
  window.addEventListener('popstate',restore);return()=>window.removeEventListener('popstate',restore);
 },[visitor]);
 function rememberView(p:string,key='',sessionId=''){
  const current=history.state?.visitorView;
  if(current?.page===p&&current?.entryKey===key&&(current?.sessionId||'')===sessionId&&!current?.orderId&&!current?.usageId)return;
  history.pushState({...history.state,visitorView:{page:p,entryKey:key,sessionId}},'');
 }
 async function login(){
  if(busy)return;setBusy(true);setError('');
  try{
   const identifier=account.trim().toLowerCase();
   let visitorId:string;
   if(loginMethod==='手机密码'&&!/^1[3-9]\d{9}$/.test(identifier))throw Error('请输入有效手机号');
   {
    const existing=store.visitorAccounts?.find(v=>v.credential&&(v.credential.email===identifier||(loginMethod==='账号密码'&&v.id.toLowerCase()===identifier)));
    if(!existing?.credential||!await verifyVisitorCredential(existing.credential,password))throw Error('账号或密码错误');
    if(existing.status==='停用')throw Error('账号已停用，请联系管理员。');visitorId=existing.id;
   }
   finishLogin(visitorId);
  }catch(e){setError(e instanceof Error?e.message:'登录失败')}finally{setBusy(false)}
 }
 function finishLogin(visitorId:string){const pending=sessionStorage.getItem('visitor-market-return');if(pending){const selected=entries.find(e=>e.key===pending);setStore(s=>recordMarketplaceEntry(s,selected,visitorKey(visitorId)))}sessionStorage.setItem('digital-avatar-visitor',visitorId);setId(visitorId);sessionStorage.removeItem('visitor-market-return');history.replaceState({...history.state,visitorView:{page,entryKey}},'');setAuthMode('browse');setPassword('');setRepeat('');setError('')}
 async function sendCode(){
  if(sending||cooldown)return;
  setError('');
  if(contactKind(email)!==contactType){setError(contactType==='sms'?'请输入有效手机号':'请输入有效邮箱');return}
  if(store.visitorAccounts?.some(v=>v.credential?.email===normalizeContact(email))){setError('该手机号或邮箱已注册');return}
  setSending(true);
  try{const next=await sendVisitorCode(email);setChallenge(next);setCode('');setClock(Date.now())}
  catch(e){setError(e instanceof Error?e.message:'验证码发送失败，请稍后重试')}
  finally{setSending(false)}
 }
 async function register(){
  if(busy)return;
  if(!name.trim()||name.trim().length>40){setError('请输入不超过40字的称呼');return}
  if(password!==repeat){setError('两次密码不一致');return}
  if(contactKind(email)!==contactType||!activeChallenge){setError('请先向所选联系方式发送验证码');return}
  setBusy(true);setError('');
  try{
   const credential=await makeVisitorCredential(email,password);
   if(store.visitorAccounts?.some(v=>v.credential?.email===credential.email))throw Error('该手机号或邮箱已注册');
   await checkVisitorCode(activeChallenge,email,code);
   const visitorId='V-'+crypto.randomUUID();
   setStore(s=>({...s,visitorAccounts:[...(s.visitorAccounts||[]),{id:visitorId,name:name.trim(),credential,status:'启用',createdAt:new Date().toISOString(),points:0,ledger:[]}]}));
   finishLogin(visitorId);
  }catch(e){setError(e instanceof Error?e.message:'注册失败')}finally{setBusy(false)}
 }
 function showAuth(mode:'browse'|'login'|'register'){setAuthMode(mode);setError('');setPassword('');setRepeat('');setChallenge(undefined);setCode('');if(mode==='login'){setLoginMethod('账号密码');setAccount('V001')}if(mode==='register'){setEmail('');setContactType('sms')}}
 function chat(e:MarketEntry){if(!visitor)return;const viewer=visitorKey(visitor.id);setStore(s=>recordMarketplaceEntry(s,e,viewer));setSelectedSession('');rememberView('我的会话',e.key);setEntryKey(e.key);setPage('我的会话')}
 function navigate(p:string){setSelectedSession('');rememberView(p);setFocusedOrder('');setFocusedUsage('');setPage(p);setAccountMenu(false);setEntryKey('');if(p==='我的会话')setSessionQuery('')}
 function openLedgerRecord(kind:'orderId'|'usageId',id:string){
  navigate('服务记录');
  if(kind==='orderId'){setOrderStatus('全部');setFocusedOrder(id)}else setFocusedUsage(id);
  history.replaceState({...history.state,visitorView:{...history.state?.visitorView,[kind]:id}},'');
 }
 function logout(){drafts.current.clear();sessionStorage.removeItem('digital-avatar-visitor');sessionStorage.removeItem('visitor-market-return');setId(null);setPage('资源广场');setEntryKey('');setAccountMenu(false);setAuthMode('browse');setOrderStatus('全部');history.replaceState({...history.state,visitorView:undefined},'')}
 if(!visitor){
  const open=(e:MarketEntry)=>{setEntryKey(e.key);setPage('我的会话');sessionStorage.setItem('visitor-market-return',e.key);showAuth('login')};
  return <div className="visitor-market"><header><div className="market-brand"><PlatformBrandMark brand={getPlatformBrand(store)} className="market-brand-mark"/><span>{brandName(getPlatformBrand(store))}</span></div><div className="actions"><button onClick={()=>{sessionStorage.removeItem('visitor-market-return');setEntryKey('');setPage('资源广场');showAuth('browse')}}>资源广场</button><button onClick={()=>{navigate('公开作品');showAuth('browse')}}>公开作品</button><button onClick={()=>showAuth('login')}>登录</button><button className="primary" onClick={()=>showAuth('register')}>注册</button></div></header>
  <main>{authMode==='browse'?(page==='公开作品'?<VisitorPublicWorks key={entryKey} store={store} selected={entryKey} onSelect={id=>{rememberView('公开作品',id);setEntryKey(id)}} onBack={()=>navigate('公开作品')} onBrowse={()=>navigate('资源广场')}/>:<MarketDirectory store={store} entries={entries} kind={kind} query={query} setKind={setKind} setQuery={setQuery} onOpen={open}/>):<VisitorAuthLayout brand={getPlatformBrand(store)}><section className="visitor-auth-panel"><h1>{authMode==='login'?'访客登录':'注册访客账号'}</h1><p className="muted">{entryKey?'登录或注册后继续与所选资源对话。':'使用访客账号管理会话和订单。'}</p>
   <form onSubmit={e=>{e.preventDefault();void (authMode==='login'?login():register())}}>
    {authMode==='login'&&<div className="visitor-login-tabs">{(['账号密码','手机密码'] as const).map(m=><button key={m} type="button" aria-pressed={loginMethod===m} className={loginMethod===m?'active':''} onClick={()=>{setLoginMethod(m);setAccount('');setError('')}}>{m}</button>)}</div>}
    {authMode==='login'?<label className="field">{loginMethod==='手机密码'?'手机号':'账号或邮箱'}<input required type={loginMethod==='手机密码'?'tel':'text'} autoComplete="username" value={account} onChange={e=>setAccount(e.target.value)} placeholder={loginMethod==='手机密码'?'输入注册手机号':'输入邮箱或 V001'}/></label>:<>
    <label className="field">称呼<input required maxLength={40} value={name} onChange={e=>setName(e.target.value)}/></label>
    <VisitorContactChoice kind={contactType} value={email} disabled={busy||sending} onKindChange={kind=>{setContactType(kind);setChallenge(undefined);setCode('');setError('')}} onChange={value=>{setEmail(value);setChallenge(undefined);setCode('');setError('')}}/>
    <div className="field"><label htmlFor="visitor-verification-code">验证码</label>
     <div className="visitor-code-row"><input id="visitor-verification-code" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,''))} placeholder="输入六位验证码"/>
      <button type="button" disabled={sending||cooldown>0} onClick={()=>void sendCode()}>{sending?'发送中…':cooldown>0?cooldown+' 秒后重发':activeChallenge?'重新发送':'获取验证码'}</button></div>
     {activeChallenge&&<p className="visitor-code-hint" role="status">{verificationIsDemo?'验证码 '+activeChallenge.demoCode+'（未发送短信或邮件）':'验证码已发送，请查收短信或邮件。'}</p>}
     {verificationIsDemo&&!activeChallenge&&<p className="visitor-code-hint">获取验证码后将在此显示。</p>}
    </div></>}
    <label className="field">密码<input required type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="输入演示密码"/></label>
    {authMode==='register'&&<label className="field">确认密码<input required type="password" value={repeat} onChange={e=>setRepeat(e.target.value)}/></label>}
    {error&&<p role="alert">{error}</p>}<button className="primary" disabled={busy}>{busy?'处理中…':authMode==='login'?'登录访客端':'注册并继续'}</button>
   </form>
   <div className="actions"><button onClick={()=>showAuth(authMode==='login'?'register':'login')}>{authMode==='login'?'没有账号？注册':'已有账号？登录'}</button><button onClick={()=>{sessionStorage.removeItem('visitor-market-return');setEntryKey('');setPage('资源广场');showAuth('browse')}}>返回浏览</button></div>
   {authMode==='login'&&<p className="muted">可使用注册邮箱或账户编号登录。演示账号 V001，密码 Visitor@2026</p>}
   <p className="muted">账号和记录保存在当前浏览器。</p></section></VisitorAuthLayout>}</main></div>;
 }
 const orders=(store.trainingTransactions||[]).filter(o=>o.buyerId===visitorKey(visitor.id));
 const statuses=['全部',...new Set(orders.map(o=>o.status))];const visibleOrders=orderStatus==='全部'?orders:orders.filter(o=>o.status===orderStatus);
 return <div className="visitor-market"><header className="visitor-workspace-header"><div className="market-brand"><PlatformBrandMark brand={getPlatformBrand(store)} className="market-brand-mark"/><span className="market-brand-copy"><b>{brandName(getPlatformBrand(store))}</b></span></div><nav aria-label="访客导航">{['资源广场','公开作品','我的会话','服务记录','我的账户'].map(p=><button key={p} className={page===p?'selected':''} aria-current={page===p?'page':undefined} onClick={()=>navigate(p)}><VisitorNavIcon name={p}/><span>{translate(p)}</span></button>)}</nav><div className="visitor-header-tools"><VisitorLanguageSelect/><div ref={accountMenuRef} className="visitor-account-menu"><button className="visitor-account-trigger" aria-expanded={accountMenu} onClick={()=>setAccountMenu(!accountMenu)}><ProfilePhoto className="visitor-header-avatar" photo={visitor.profilePhoto} name={visitor.name}/><span className="visitor-header-name">{visitor.name}</span><span className="visitor-header-chevron" aria-hidden="true">⌄</span></button>{accountMenu&&<div className="visitor-account-popover"><button onClick={logout}>退出登录</button></div>}</div></div></header>
 <main>{page==='公开作品'&&<VisitorPublicWorks key={entryKey} store={store} selected={entryKey} onSelect={id=>{rememberView('公开作品',id);setEntryKey(id)}} onBack={()=>navigate('公开作品')} onBrowse={()=>navigate('资源广场')}/>}
 {page==='资源广场'&&<MarketDirectory store={store} entries={entries} kind={kind} query={query} setKind={setKind} setQuery={setQuery} onOpen={chat}/>}
 {page==='我的会话'&&<div className="visitor-conversation-workspace"><div className="visitor-conversation-heading"><h1>我的会话</h1><p>继续已有对话，或从资源广场开启新会话。</p></div><div className="market-session-layout"><VisitorSessionList canNew={!!entry} sessions={sessions} entries={entries} query={sessionQuery} onQuery={setSessionQuery} onUpdate={(id,change)=>{if(change.archived&&(selectedSession===id||!selectedSession&&entryKey&&sessions.find(c=>c.agentKey===entryKey&&!c.archivedAt)?.id===id))setSelectedSession(id);setStore(s=>updateMarketConversation(s,principal,id,change))}} onNew={()=>{if(!entry){navigate('资源广场');return}const existing=sessions.find(c=>c.agentKey===entry.key&&!c.archivedAt&&!c.messages.length);const result=existing?{store,id:existing.id}:startMarketConversation(store,principal,platform,entry.key);if(!result.id)return;setStore(result.store);rememberView('我的会话',entry.key,result.id);setSelectedSession(result.id)}} selectedId={selectedSession||sessions.find(x=>x.agentKey===entryKey)?.id} onSelect={c=>{rememberView('我的会话',c.agentKey,c.id);setSelectedSession(c.id);setEntryKey(c.agentKey)}}/>{(entry||sessions.some(c=>c.agentKey===entryKey))?<MarketConversation key={selectedSession||entryKey} sessionId={selectedSession||undefined} drafts={drafts.current} store={store} setStore={setStore} platform={platform} principal={principal} entryKey={entryKey}/>:<VisitorConversationEmpty unavailable={!!entryKey} hasHistory={sessions.some(c=>!c.archivedAt)} onBrowse={()=>navigate('资源广场')}/>}</div></div>}
 {page==='服务记录'&&<section className="visitor-detail-page visitor-finance-page"><div className="visitor-page-heading"><div><h1>{translate('服务记录')}</h1><p>{translate('查看会话扣费明细及历史订单的交付、退款记录。')}</p></div>{(focusedUsage||focusedOrder)&&<button type="button" onClick={()=>navigate('我的账户')}>{translate('返回我的账户')}</button>}</div><ServiceUsagePanel key={focusedUsage||"all"} focusedId={focusedUsage||undefined} store={store} principalId={visitorKey(visitor.id)} onBrowse={()=>navigate('资源广场')} onSession={id=>{const c=sessions.find(x=>x.id===id);if(c){rememberView('我的会话',c.agentKey,c.id);setSelectedSession(c.id);setEntryKey(c.agentKey);setPage('我的会话')}}}/>{orders.length>0&&<><div className="visitor-page-heading"><h2>历史订单</h2><span className="visitor-count">共 {orders.length} 笔</span></div>
 {orders.length>0&&<label className="visitor-order-filter">订单状态 <select value={orderStatus} onChange={e=>setOrderStatus(e.target.value)}>{statuses.map(x=><option key={x}>{x}</option>)}</select></label>}
 {visibleOrders.length?<div className="visitor-order-list">{visibleOrders.map(o=>{const source=sessions.find(c=>c.id===o.sourceSessionId),available=!!source;return <article className={"visitor-order-row "+(focusedOrder===o.id?"focused":"")} id={"visitor-order-"+o.id} tabIndex={-1} key={o.id}><div><span className={'visitor-status '+(o.status==='已退款'?'refunded':'')}>{o.status}</span><h2>{o.productName}</h2><p>订单 {o.id}</p><small>{new Date(o.createdAt).toLocaleString('zh-CN',{hour12:false})} · 资源广场会话</small>{o.result&&<p className="visitor-result">{o.result}</p>}</div><div className="visitor-order-actions"><b>{o.price} 积分</b>{o.sourceSessionId&&<button disabled={!available} onClick={()=>{if(source){rememberView('我的会话',source.agentKey,source.id);setSelectedSession(source.id);setEntryKey(source.agentKey);setPage('我的会话')}}}>查看来源会话 ↗</button>}{o.sourceSessionId&&!available&&<small>来源会话不可用</small>}</div></article>})}</div>:<div className="visitor-empty"><h2>没有匹配的历史订单</h2><p>请调整订单状态筛选。</p><button onClick={()=>navigate('资源广场')}>浏览资源广场</button></div>}</>}</section>}
 {page==='我的账户'&&<section className="visitor-account-page visitor-finance-page"><div className="visitor-page-heading"><div><h1>{translate('我的账户')}</h1><p>{translate('查看积分余额、充值与积分流水。')}</p></div></div>
 <div className="visitor-account-summary"><VisitorProfilePanel store={store} visitor={visitor} setStore={setStore}/><div className="visitor-balance"><span className="visitor-balance-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><rect x="3" y="6" width="18" height="14" rx="3" stroke="currentColor" strokeWidth="1.7"/><path d="M3 9V6a2 2 0 0 1 2-2h12" stroke="currentColor" strokeWidth="1.7"/><path d="M21 12h-5a2 2 0 0 0 0 4h5" stroke="currentColor" strokeWidth="1.7"/></svg></span><div><span>{translate('积分余额')}</span><strong>{remotePayments?(remoteBalance===null?'—':remoteBalance.toFixed(4)):visitor.points.toFixed(4)}</strong></div><VisitorRecharge key={visitor.id} visitorId={visitor.id} setStore={setStore} onBalance={setRemoteBalance} onLedger={setPaymentLedger} onBalanceError={setBalanceError} balanceRefresh={balanceRefresh}/>{remotePayments&&balanceError&&<div role="status" className="visitor-balance-error"><span>{translate(balanceError)}</span><button onClick={()=>{setBalanceError('');setBalanceRefresh(n=>n+1)}}>{translate('重新加载余额')}</button></div>}<small>{translate('用于资源服务调用')}</small></div></div>
 {remotePayments?<PaymentLedgerPanel key={visitor.id} visitorId={visitor.id} revision={paymentLedger}/>:<VisitorAccountLedger key={visitor.id} ledger={visitor.ledger} orderNames={new Map(orders.map(o=>[o.id,o.productName||o.id]))} usageNames={new Map((store.serviceUsage||[]).filter(x=>x.buyerId===visitorKey(visitor.id)).map(x=>[x.id,x.productName||x.productId]))} onOpen={openLedgerRecord} onBrowse={()=>navigate('资源广场')}/>}
 <p className="visitor-section-hint">{remotePayments?'此处展示服务端充值流水。其他业务流水需从对应账本查询。':'演示账号、积分及订单保存在当前浏览器。'}</p></section>}
 </main></div>
}

export function MarketSessionList({store,setStore,platform,principal,onOpen}:{store:Store;setStore:Shared['setStore'];platform:DiscoverAgent[];principal:MarketPrincipal;onOpen:(key:string,sessionId:string)=>void}){
 const [query,setQuery]=useState(''),[archived,setArchived]=useState(false),[editing,setEditing]=useState(''),[title,setTitle]=useState('');
 const sessions=marketSessions(store,principal);
 const rows=sessions.filter(c=>!!c.archivedAt===archived).map(c=>{
  const entry=resolveMarketEntry(store,platform,c.agentKey,principal);
  const historicalName=store.serviceUsage?.find(u=>u.sessionId===c.id)?.productName;
  const resource=entry?.name||historicalName||'历史资源会话';
  return {c,entry,resource,name:c.title||resource};
 }).filter(row=>[row.name,row.resource,...row.c.messages.filter(m=>m.role==='用户').map(m=>m.text)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const update=(id:string,change:{title?:string;archived?:boolean})=>setStore(s=>updateMarketConversation(s,principal,id,change));
 return <section className="market-session-list directory-session-list"><div className="directory-session-list-head"><h2>我的资源会话</h2><div className="directory-session-tabs" aria-label="会话状态"><button type="button" aria-pressed={!archived} onClick={()=>{setArchived(false);setEditing('')}}>进行中</button><button type="button" aria-pressed={archived} onClick={()=>{setArchived(true);setEditing('')}}>已归档</button></div></div><div className="directory-session-search"><input aria-label="搜索资源会话" placeholder="搜索会话名称或提问" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" onClick={()=>setQuery('')}>清除搜索</button>}</div>
 <div className="directory-session-rows">{rows.length?rows.map(({c,entry,name,resource})=><div className="directory-session-row" key={c.id}>
 {editing===c.id?<form className="directory-session-edit" onSubmit={e=>{e.preventDefault();if(!title.trim())return;update(c.id,{title:title.trim()});setEditing('')}}><input autoFocus aria-label="会话名称" maxLength={60} required value={title} onChange={e=>setTitle(e.target.value)}/><button type="submit" disabled={!title.trim()}>保存</button><button type="button" onClick={()=>setEditing('')}>取消</button></form>:<><div className="directory-session-copy"><strong>{name}</strong><small>{name!==resource?resource+' · ':''}{!entry?'仅历史可读 · ':''}{new Date(c.updatedAt).toLocaleString('zh-CN',{hour12:false})}</small></div><div className="directory-session-actions"><button type="button" onClick={()=>onOpen(c.agentKey,c.id)}>{archived||!entry?'查看历史':'打开会话'}</button><button type="button" onClick={()=>{setTitle(name);setEditing(c.id)}}>重命名</button><button type="button" onClick={()=>{if(archived||window.confirm('归档此会话？历史记录和计费记录将保留。'))update(c.id,{archived:!archived})}}>{archived?'恢复':'归档'}</button></div></>}
 </div>):<p className="muted">{query.trim()?'没有匹配的会话。':archived?'暂无归档会话。':'暂无会话。选择资源后即可开始对话。'}</p>}</div></section>
}
