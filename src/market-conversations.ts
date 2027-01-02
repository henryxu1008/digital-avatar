import {captureMarketMemory,recallOwnServiceMemory,recallCourseMemory} from './avatar-memory.ts';
import {demoVisitorCredential} from './visitor-auth.ts';
import {validServicePolicy,serviceFreeReason,estimateTokens} from './service-policy.ts';
import type {GrsaiResult} from './grsai-client';
import {matchesTokenReceipt} from '../shared/token-points.mjs';
type MarketResult=GrsaiResult&{points?:number;inputRate?:string;outputRate?:string};
import {effectivePointRates,modelPointRates,validModelPointRates} from './model-point-pricing.ts';
import type {ChatAttachment} from './chat-attachments';
import type {VisitorCredential} from './visitor-auth.ts';
import {shareAccess} from './personal-avatar.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,resolvePublishedCourseQA,defaultSceneGuidance,learningModes} from './identity.ts';
import type {LearningMode} from './identity.ts';
import {courseWebSearchPolicy} from './model-routing.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import {validCapability,postPoints,trainingPublishIssue,courseAssistantSettings,courseAssistantGuidance} from './training-commerce.ts';
import type {TrainingProduct} from './training-commerce.ts';
import {spendablePoints} from './wallet-allocation.ts';
import {isPersonalUser} from './personal-access.ts';
import {contentBlocked} from './content-safety.ts';
import {creatorCharge,splitCreatorCharge,retailPointRates} from './creator-pricing.ts';
import {usesModelRates} from './service-policy.ts';
import type {DocumentHit} from './course-file-meta.ts';
import type {AttachmentEvidence} from './course-chat-attachment.ts';
import type {KnowledgeMatch} from './knowledge-rank.ts';
import type {AvatarMemory} from './avatar-memory.ts';
import {productDocuments,productKnowledgeMatches} from './product-knowledge.ts';
import {officialDocuments,officialKnowledgeIssue,officialKnowledgeMatch} from './official-knowledge.ts';
import {officialAvatarUnavailableReason} from './official-avatar-readiness.ts';
import {marketWorkspace,workspaceKey,workspacePrincipal} from './market-workspace-data.ts';
import {marketEnabled} from './service-market-route.ts';
import {recallInteractionMemory} from './interaction-memory.ts';
import {captureOfficialInteractionMemory,officialInteractionMemoriesFor} from './official-interaction-memory.ts';

export type VisitorAccount={id:string;name:string;credential?:VisitorCredential;profilePhoto?:string;status?:'启用'|'停用';createdAt?:string;points:number;ledger:{orderId:string;amount:number;time:string}[]};
export type MarketPrincipal={userId:string}|{visitorId:string};
export type CourseCitation={kind:'问答库'|'课程资料'|'会话附件'|'知识库';label:string;version:string;qaId?:string;material?:string;section?:string;attachment?:ChatAttachment};
export type MarketMessage={id:string;role:'用户'|'分身';text:string;attachment?:ChatAttachment;offer?:{productId:string;version:string;input:string};orderId?:string;usageId?:string;learningMode?:LearningMode;sourceVersions?:Record<string,string>;courseSource?:CourseCitation};
export type MarketConversation={id:string;historicalProductName?:string;principalId:string;agentKey:string;messages:MarketMessage[];title?:string;archivedAt?:string;pendingProductId?:string;updatedAt:string};
export type MarketEntry={key:string;name:string;intro:string;kind:'教师分身'|'学生分身'|'智能体';ownerId?:string;avatarId?:number;image?:string;providerName?:string;welcome?:string;products:TrainingProduct[]};
export const visitorAccounts=[{id:'V001',name:'访客小林'}] as const;
const now=()=>new Date().toISOString();
export const visitorKey=(id:string)=>'visitor:'+id;
export function principalKey(s:Store,p:MarketPrincipal){
 if('visitorId' in p)return s.visitorAccounts?.some(v=>v.id===p.visitorId&&v.status!=='停用')?visitorKey(p.visitorId):undefined;
 const u=activeUser(s,p.userId);return isPersonalUser(u)?u.id:undefined;
}
export function openVisitorAccount(s:Store,id:string):Store{
 const fixture=visitorAccounts.find(v=>v.id===id);if(!fixture||s.visitorAccounts?.some(v=>v.id===id))return s;
 return {...s,visitorAccounts:[...(s.visitorAccounts||[]),{...fixture,credential:demoVisitorCredential,status:'启用',createdAt:now(),points:100,ledger:[{orderId:'opening:'+id,amount:100,time:now()}]}]};
}
export function marketEntries(s:Store,platform:DiscoverAgent[]):MarketEntry[]{
 // A local snapshot can outlive a withdrawal. Apply the switch at the shared
 // selector too, including group pickers and old favorites outside the plaza.
 if(marketEnabled)return marketWorkspace(s)?.entries??[];
 const personal:MarketEntry[]=s.users.filter(isPersonalUser).flatMap(owner=>(s.personal[owner.id]?.trainingProducts||[]).flatMap(p=>{
  const a=s.personal[owner.id]?.avatars.find(a=>a.id===p.avatarId);
  if(!a||p.status!=='已发布'||!p.policy||p.policy.courseId!==undefined||trainingPublishIssue(s,owner,p,true))return [];
  return [{key:'service:'+owner.id+':'+p.id,name:p.name,intro:p.description,kind:owner.role==='教师端'?'教师分身' as const:'学生分身' as const,ownerId:owner.id,avatarId:a.id,image:a.image,products:[p],providerName:owner.name}];
 }));
 const official:MarketEntry[]=(s.platformServices||[]).flatMap(p=>{
  const a=platform.find(a=>a.id===p.agentId&&!a.ownerId&&a.courseId===undefined);
  const config=s.platformAgents?.find(x=>x.id===p.agentId);
  if(!a||officialAvatarUnavailableReason(s,p))return [];
  const product:TrainingProduct={id:p.id,name:p.name,description:p.description,avatarId:0,skillId:p.agentId,price:p.inputRate,status:'已发布',updatedAt:p.version,policy:{category:p.category,inputRate:p.inputRate,outputRate:p.outputRate,pricingMode:p.pricingMode,freeCourseIds:[]}};
  return [{key:'service:platform:'+p.id,name:p.name,intro:p.description,kind:'智能体' as const,image:config?.image||a.image,products:[product],providerName:config?.name||a.name,welcome:config?.welcome||a.welcome}];
 });
 return [...personal,...official];
}
export const ticketMarketKey=(ownerId:string,avatarId:number,ticket:string)=>'ticket:'+ownerId+':'+avatarId+':'+ticket;
export function courseServiceEntry(s:Store,buyer:User,courseId:number,ownerId?:string):MarketEntry|undefined{
 if(marketEnabled){
  const view=marketWorkspace(s);
  if(!view||!workspacePrincipal(view,{userId:buyer.id}))return;
  const match=view.state.items.filter(p=>p.audience==='course'&&p.courseId===courseId&&(!ownerId||p.ownerId===ownerId));
  if(match.length!==1)return;
  return view.entries.find(e=>e.key===workspaceKey(match[0]));
 }
 const actor=activeUser(s,buyer.id);if(!actor||!courseIds(s,actor).includes(courseId))return;
 const creator=s.courses.find(c=>c.id===courseId)?.createdBy;
 const owners=s.users.filter(u=>u.role==='教师端'&&u.status==='启用'&&(!ownerId||u.id===ownerId)&&courseIds(s,u).includes(courseId))
  .sort((a,b)=>Number(b.id===actor.id)-Number(a.id===actor.id)||Number(b.id===creator)-Number(a.id===creator));
 for(const owner of owners){
  const product=s.personal[owner.id]?.trainingProducts?.find(p=>p.status==='已发布'&&p.policy?.courseId===courseId&&!trainingPublishIssue(s,owner,p,true));
  const avatar=product&&s.personal[owner.id]?.avatars.find(a=>a.id===product.avatarId);
  if(product&&avatar)return {key:'course-service:'+owner.id+':'+product.id,name:product.name,intro:product.description,kind:'教师分身',ownerId:owner.id,avatarId:avatar.id,image:avatar.image,providerName:avatar.name,welcome:courseAssistantSettings(s,courseId,product).welcome,products:[product]};
 }
}
export function resolveMarketEntry(s:Store,platform:DiscoverAgent[],key:string,p:MarketPrincipal):MarketEntry|undefined{
 if(marketEnabled){
  const view=marketWorkspace(s);
  if(!view||view.state.actor&&!workspacePrincipal(view,p))return;
  return view.entries.find(e=>e.key===key);
 }
 if(key.startsWith('course-service:')&&'userId' in p){
  const actor=activeUser(s,p.userId);if(!actor)return;
  for(const id of courseIds(s,actor)){const entry=courseServiceEntry(s,actor,id,key.split(':')[1]);if(entry?.key===key)return entry}
  return;
 }
 if(!key.startsWith('ticket:'))return marketEntries(s,platform).find(e=>e.key===key);
 if(!('userId' in p)||!principalKey(s,p))return;
 const parts=key.split(':');if(parts.length!==4||!Number.isSafeInteger(Number(parts[2])))return;
 const [,ownerId,id,ticket]=parts,access=shareAccess(s,ownerId,Number(id),ticket,p.userId,'对话');
 if(!access)return;
 const owner=activeUser(s,ownerId);if(!isPersonalUser(owner))return;
 return {key,name:access.avatar.name,intro:access.avatar.intro,kind:owner.role==='教师端'?'教师分身':'学生分身',ownerId,avatarId:Number(id),image:access.avatar.image,products:[]};
}
export function marketKeyForAgent(a:DiscoverAgent){return a.ownerId&&a.avatarId!==undefined?'avatar:'+a.ownerId+':'+a.avatarId:a.courseId===undefined&&!a.ownerId?'agent:'+a.id:undefined}
export function marketSessions(s:Store,p:MarketPrincipal){
 if(marketEnabled){const view=marketWorkspace(s);return view&&workspacePrincipal(view,p)?view.sessions:[]}
 const key=principalKey(s,p);return key?(s.marketConversations||[]).filter(c=>c.principalId===key).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)):[];
}
export function updateMarketConversation(s:Store,p:MarketPrincipal,id:string,change:{title?:string;archived?:boolean}):Store{
 const principal=principalKey(s,p),current=principal&&(s.marketConversations||[]).find(c=>c.id===id&&c.principalId===principal);
 if(!current)return s;
 const title=change.title?.trim();
 if(change.title!==undefined&&(!title||title.length>60))return s;
 const next={...current,...(title!==undefined?{title}:{}),...(change.archived!==undefined?{archivedAt:change.archived?(current.archivedAt||now()):undefined}:{})};
 return {...s,marketConversations:(s.marketConversations||[]).map(c=>c===current?next:c)};
}
export type ServiceRetrieval={
 groupQuestion?:string;
 buyerId:string;input:string;entryKey:string;version:string;sessionId?:string;
 knowledge?:KnowledgeMatch;memories:AvatarMemory[];
};
export function serviceSendIssue(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],key:string,text:string,documentHit?:DocumentHit,mode:LearningMode='课堂答疑',evidence?:AttachmentEvidence,modelId?:number,useModelRates=false,retrieval?:ServiceRetrieval,serverBilled=false,interactionGroupId?:string):string|undefined{
 const buyer=principalKey(s,p);if(!buyer)return '登录状态已失效，请重新登录。';
 const entry=resolveMarketEntry(s,platform,key,p);if(!entry?.products[0]?.policy)return '服务已下架或课程授权已失效，请重新选择服务。';
 if(usesModelRates(entry.products[0].policy)&&modelId===undefined)return '本服务需由平台匹配已配置费率的模型，请联系管理员。';
 const value=text.trim();if(!value)return '请输入消息。';
 if(value.length>2000)return '消息不能超过 2000 字。';
 if(evidence&&(!evidence.name||!evidence.excerpt.trim()||evidence.excerpt.length>800))return '附件摘录无效，请重新选择文件。';
 if(contentBlocked(s,value,'对话输入'))return '消息未通过内容安全规则，请调整后重试。';
 if(evidence&&contentBlocked(s,evidence.excerpt,'对话输入'))return '附件摘录未通过内容安全规则，本次不会扣费。';
 const quote=serviceTurnEstimate(s,entry,buyer,value,documentHit,mode,evidence,modelId,retrieval?.sessionId,useModelRates,retrieval,interactionGroupId);
 if(!quote||!Number.isFinite(quote.points)||quote.points<0)return '服务计费配置不可用，请联系服务提供者。';
 if(contentBlocked(s,quote.answer,'对话输出'))return '当前回复未通过内容安全规则，本次不会扣费。请调整问题后重试。';
 const visitor='visitorId' in p?s.visitorAccounts?.find(v=>v.id===p.visitorId):undefined;
 const wallet=s.personal[buyer],courseId=entry.products[0].policy.courseId;
 const available=visitor?visitor.points:wallet?Math.min(wallet.points,spendablePoints(wallet.ledger,courseId)):0;
 if(!serverBilled&&available<quote.points)return '可用积分不足，本次不会扣费。请补充适用积分后重试。';
}
export function startMarketConversation(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],agentKey:string):{store:Store;id?:string}{
 if(marketEnabled){
  const view=marketWorkspace(s);
  return view&&workspacePrincipal(view,p)&&view.entries.some(e=>e.key===agentKey)?{store:s,id:'draft:'+crypto.randomUUID()}:{store:s};
 }
 const principal=principalKey(s,p),entry=resolveMarketEntry(s,platform,agentKey,p);
 if(!principal||!entry?.products[0]?.policy)return {store:s};
 const id=crypto.randomUUID();
 return {id,store:{...s,marketConversations:[{id,principalId:principal,agentKey,updatedAt:now(),messages:[]},...(s.marketConversations||[])]}};
}
export function appendMarketMessage(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],agentKey:string,text:string,productId?:string,sessionId?:string,attachment?:ChatAttachment,documentHit?:DocumentHit,mode:LearningMode='课堂答疑',selectedSources?:string[],retrieval?:ServiceRetrieval,interactionGroupId?:string):Store{
 const principal=principalKey(s,p),entry=resolveMarketEntry(s,platform,agentKey,p),value=text.trim();
 if(!principal||!entry||!learningModes.includes(mode)||serviceSendIssue(s,p,platform,agentKey,value,documentHit,mode,undefined,undefined,false,retrieval,false,interactionGroupId))return s;
 if(documentHit&&selectedSources&&!selectedSources.includes(documentHit.material))return s;
 if(sessionId&&!marketSessions(s,p).some(c=>c.id===sessionId&&c.agentKey===agentKey&&!c.archivedAt))return s;
 if(agentKey.startsWith('service:')||agentKey.startsWith('course-service:'))return consumeServiceTurn(s,p,entry,principal,value,sessionId,attachment,documentHit,mode,selectedSources,undefined,undefined,undefined,retrieval,false,interactionGroupId);
 return s;
}

// Capture the configuration when Send is pressed. Completion rechecks current
// access and balances while retaining the configuration used for this turn.
export function prepareCourseTurn(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],key:string,text:string,sessionId?:string,documentHit?:DocumentHit,mode:LearningMode='课堂答疑',selectedSources?:string[],evidence?:AttachmentEvidence,modelId?:number,useModelRates=false,retrieval?:ServiceRetrieval,serverBilled=false){
 const buyerId=principalKey(s,p),entry=resolveMarketEntry(s,platform,key,p),value=text.trim();
 if(!buyerId||!key.startsWith('course-service:')||entry?.products[0]?.policy?.courseId===undefined||!learningModes.includes(mode)||serviceSendIssue(s,p,platform,key,value,documentHit,mode,evidence,modelId,useModelRates,retrieval,serverBilled))return;
 if(documentHit&&selectedSources&&!selectedSources.includes(documentHit.material))return;
 if(sessionId&&!marketSessions(s,p).some(c=>c.id===sessionId&&c.agentKey===key&&!c.archivedAt))return;
 const id:string=crypto.randomUUID();
 return {id,store:s,entry,buyerId,text:value,sessionId,documentHit,mode,selectedSources,evidence,modelId,retrieval,serverBilled};
}
export function completeCourseTurn(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],turn:NonNullable<ReturnType<typeof prepareCourseTurn>>,attachment?:ChatAttachment,external?:GrsaiResult):Store{
 if((s.serviceUsage||[]).some(u=>u.id===turn.id))return s;
 const current=resolveMarketEntry(s,platform,turn.entry.key,p),product=current?.products[0],original=turn.entry.products[0];
 if(principalKey(s,p)!==turn.buyerId||!product||product.id!==original.id||current?.ownerId!==turn.entry.ownerId)return s;
 if(product.updatedAt!==original.updatedAt){
  const versions=product.versions||[],index=versions.findIndex(v=>v.updatedAt===original.updatedAt);
  if(index<0||versions.slice(0,index+1).some(v=>v.status!=='已发布'))return s;
 }
 const courseId=original.policy?.courseId,course=s.courses.find(c=>c.id===courseId);
 if(courseId===undefined||product.policy?.courseId!==courseId||!course)return s;
 if(turn.evidence&&(!attachment||attachment.name!==turn.evidence.name||contentBlocked(s,turn.evidence.excerpt,'对话输入')))return s;
 if(!turn.evidence&&turn.documentHit&&course.materialAssets?.[turn.documentHit.material]?.id!==turn.documentHit.assetId)return s;
 const buyer=activeUser(turn.store,turn.buyerId);
 const qa=buyer&&resolvePublishedCourseQA(turn.store,buyer,courseId,turn.text);
 if(!turn.evidence&&qa&&(!buyer||resolvePublishedCourseQA(s,buyer,courseId,turn.text)?.qaRef.id!==qa.qaRef.id))return s;
 if(contentBlocked(s,turn.text,'对话输入'))return s;
 if(turn.sessionId&&!marketSessions(s,p).some(c=>c.id===turn.sessionId&&c.agentKey===turn.entry.key&&!c.archivedAt))return s;
 return consumeServiceTurn(s,p,turn.entry,turn.buyerId,turn.text,turn.sessionId,attachment,turn.documentHit,turn.mode,turn.selectedSources,turn,external,undefined,undefined,turn.serverBilled);
}
// Recheck the current product, permissions and balance after the upstream request.
export function completeExternalMarketTurn(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],entry:MarketEntry,input:string,sessionId:string|undefined,attachment:ChatAttachment|undefined,result:MarketResult,requestId?:string,retrieval?:ServiceRetrieval,serverBilled=false,interactionGroupId?:string):Store{
 const current=resolveMarketEntry(s,platform,entry.key,p),buyer=principalKey(s,p);
 if(!buyer||!current||current.products[0]?.id!==entry.products[0]?.id||current.products[0]?.updatedAt!==entry.products[0]?.updatedAt||
  serviceSendIssue(s,p,platform,entry.key,input,undefined,'课堂答疑',undefined,result.pricingModelId,!!result.pointRates,retrieval,serverBilled,interactionGroupId)||sessionId&&!marketSessions(s,p).some(c=>c.id===sessionId&&c.agentKey===entry.key&&!c.archivedAt))return s;
 return consumeServiceTurn(s,p,current,buyer,input,sessionId,attachment,undefined,'课堂答疑',undefined,undefined,result,requestId,retrieval,serverBilled,interactionGroupId);
}

export function serviceTurnEstimate(s:Store,entry:MarketEntry,buyerId:string,input:string,documentHit?:DocumentHit,mode:LearningMode='课堂答疑',evidence?:AttachmentEvidence,modelId?:number,sessionId?:string,useModelRates=false,retrieval?:ServiceRetrieval,interactionGroupId?:string){
 const product=entry.products[0],policy=product?.policy,ownerId=entry.ownerId||'platform';
 if(!product||!policy)return;
 const rates=useModelRates?modelPointRates(s,modelId):effectivePointRates(s,policy,modelId);if(!rates)return;
 const buyer=activeUser(s,buyerId);
 const courseQA=policy.courseId!==undefined&&buyer?resolvePublishedCourseQA(s,buyer,policy.courseId,retrieval?.groupQuestion??input):undefined;
 const course=policy.courseId!==undefined&&buyer&&courseIds(s,buyer).includes(policy.courseId)?s.courses.find(c=>c.id===policy.courseId):undefined;
 const doc=course&&documentHit&&course.materials.includes(documentHit.material)&&course.materialAssets?.[documentHit.material]?.id===documentHit.assetId&&documentHit.excerpt.trim()&&documentHit.excerpt.length<=800?documentHit:undefined;
 const outline=doc?course?.materialOutline?.[doc.material]:undefined;
 const attached=course&&evidence&&evidence.excerpt.trim()&&evidence.excerpt.length<=800?evidence:undefined;
 const official=s.platformAgents?.find(a=>a.id===product.skillId);
 if(retrieval&&(retrieval.buyerId!==buyerId||retrieval.entryKey!==entry.key||retrieval.version!==product.updatedAt||retrieval.input!==input.trim()))return;
 const hit=retrieval?.knowledge;
 if(hit){
  const docs=entry.ownerId?productDocuments(s,entry.ownerId,product):officialDocuments(s,official?.knowledgeIds??[],false);
  if(!docs.some(doc=>doc.baseId===hit.baseId&&doc.entry.id===hit.entryId&&doc.entry.updatedAt===hit.version))return;
 }
 const knowledge=!attached&&!courseQA&&!doc?(retrieval?hit:entry.ownerId?productKnowledgeMatches(s,entry.ownerId,product,input)[0]:officialKnowledgeMatch(s,official?.knowledgeIds||[],input)[0]):undefined;
 const source:CourseCitation|undefined=attached?{kind:'会话附件',label:attached.name+' · '+attached.section,version:''}:courseQA?{kind:'问答库',label:courseQA.qaRef.question,version:String(courseQA.qaRef.version),qaId:courseQA.qaRef.id}:doc?{kind:'课程资料',label:[outline?.book,outline?.chapter,doc.label].filter(Boolean).join(' · ')||doc.material,version:doc.assetId,material:doc.material,section:doc.label}:knowledge?{kind:'知识库',label:knowledge.label,version:knowledge.version}:undefined;
 const guidance=course?courseAssistantGuidance(s,course.id,product,mode):defaultSceneGuidance[mode];
 const baseAnswer=attached?'【会话附件原文 · 本地匹配】'+attached.excerpt:courseQA?'【课程问答库】'+courseQA.answer:doc?'【课程资料原文 · 本地匹配】'+doc.excerpt:knowledge?'【知识库原文 · 本地匹配】'+knowledge.text:course?'【场景学习指引 · '+mode+'】'+guidance+' 正式模型服务尚未接入。':'【平台回复】已收到你的问题。正式模型服务尚未接入。';
 const available=s.school||interactionGroupId||policy.courseId!==undefined?[]:recallOwnServiceMemory(s,buyerId,entry.ownerId,entry.avatarId,sessionId);
 if(retrieval&&retrieval.memories.some(m=>!available.some(v=>v.id===m.id&&v.updatedAt===m.updatedAt)))return;
 const memories=!s.school&&entry.ownerId&&entry.avatarId!==undefined?[...recallInteractionMemory(s,entry.ownerId,entry.avatarId,{participantId:buyerId,groupId:interactionGroupId,courseId:policy.courseId}),...(!interactionGroupId&&entry.ownerId===buyerId?retrieval?.memories??available:[])].slice(0,3):s.school||interactionGroupId?[]:policy.courseId===undefined&&!entry.ownerId&&entry.kind==='智能体'?officialInteractionMemoriesFor(s,product.id,buyerId):retrieval?.memories??available;
 const answer=baseAnswer+(memories.length?'\n【该分身与当前互动对象的历史记忆】'+memories.map(m=>m.content).join('\n'):'');
 const inputTokens=estimateTokens(input+(memories.length?'\n'+memories.map(m=>m.content).join('；'):'')+(attached?'\n'+attached.excerpt:'')+(knowledge?'\n'+knowledge.text:'')),outputTokens=estimateTokens(answer);
 const {points,basePoints}=creatorCharge(policy,rates,inputTokens,outputTokens);
 return {answer,source,knowledgeExcerpt:knowledge?.text,inputTokens,outputTokens,points,basePoints,rates,...splitCreatorCharge(s,policy,points,basePoints,buyerId,ownerId)};
}
function consumeServiceTurn(s:Store,p:MarketPrincipal,entry:MarketEntry,buyerId:string,input:string,requestedSessionId?:string,attachment?:ChatAttachment,documentHit?:DocumentHit,mode:LearningMode='课堂答疑',selectedSources?:string[],snapshot?:NonNullable<ReturnType<typeof prepareCourseTurn>>,external?:MarketResult,requestId?:string,retrieval?:ServiceRetrieval,serverBilled=false,interactionGroupId?:string):Store{
 if(requestId&&s.serviceUsage?.some(u=>u.id===requestId))return s;
 if(requestedSessionId&&!marketSessions(s,p).some(c=>c.id===requestedSessionId&&c.agentKey===entry.key&&!c.archivedAt))return s;
 const product=entry.products[0],policy=product?.policy,ownerId=entry.ownerId||'platform';
 const configStore=snapshot?.store||s;
 const pricingModelId=external?.pricingModelId??snapshot?.modelId;
 const useModelRates=!!external?.pointRates;
 const quote=serviceTurnEstimate(configStore,entry,buyerId,input,documentHit,mode,snapshot?.evidence,pricingModelId,requestedSessionId,useModelRates,snapshot?.retrieval??retrieval,interactionGroupId);
 if(!product||!policy||!quote)return s;
 const rates=useModelRates?modelPointRates(s,pricingModelId):effectivePointRates(s,policy,pricingModelId);
 if(!rates||usesModelRates(policy)&&!external?.pointRates||useModelRates&&JSON.stringify(rates)!==JSON.stringify(external?.pointRates))return s;
 if(external&&(!external.text.trim()||!Number.isSafeInteger(external.inputTokens)||external.inputTokens<0||!Number.isSafeInteger(external.outputTokens)||external.outputTokens<0))return s;
 const answer=external?.text||quote.answer,inputTokens=external?.inputTokens??quote.inputTokens,outputTokens=external?.outputTokens??quote.outputTokens;
 const {points:computed,basePoints}=creatorCharge(policy,rates,inputTokens,outputTokens);
 let points=computed;
 // A platform receipt confirms the buyer's charge only. Author accruals
 // depend on the published server policy and are not wallet payments.
 if(serverBilled){
  if(!(requestId||snapshot?.id)||!external||external.points===undefined)return s;
  const retail=retailPointRates(policy,rates);
  if(!validModelPointRates(retail)||Number(external.inputRate)!==Number(retail.inputRate)||
   Number(external.outputRate)!==Number(retail.outputRate)||!matchesTokenReceipt(retail,inputTokens,outputTokens,external.points))return s;
  points=external.points;
 }
 const {commission,authorShare,platformRetained,commissionRate,commissionVersion}=external?splitCreatorCharge(configStore,policy,points,basePoints,buyerId,ownerId):quote;
 if(contentBlocked(s,answer,'对话输出'))return s;
 const visitor='visitorId' in p?s.visitorAccounts?.find(v=>v.id===p.visitorId):undefined;
 const wallet=s.personal[buyerId];
 const courseId=policy.courseId;
 if(!Number.isFinite(points)||points<0||!serverBilled&&(visitor?visitor.points<points:!wallet||Math.min(wallet.points,spendablePoints(wallet.ledger,courseId))<points))return s;
 const old=marketSessions(s,p).find(c=>c.agentKey===entry.key&&(requestedSessionId?c.id===requestedSessionId:!c.archivedAt)),sessionId=old?.id||crypto.randomUUID(),id=requestId||snapshot?.id||crypto.randomUUID(),time=now();
 let next=s;
 if(!serverBilled&&points>0){
  if(visitor)next={...next,visitorAccounts:(next.visitorAccounts||[]).map(v=>v.id===visitor.id?{...v,points:Math.round((v.points-points)*10000)/10000,ledger:[{orderId:id,amount:-points,time},...v.ledger]}:v)};
  else next=postPoints(next,buyerId,-points,'服务会话扣费 · '+id,undefined,{courseId});
  if(authorShare>0)next=postPoints(next,ownerId,authorShare,'服务会话收益 · '+id,undefined,{walletKind:'收益'});
 }
 const settings=courseId!==undefined?courseAssistantSettings(configStore,courseId,product):undefined;
 const assistantConfig=settings?{welcome:settings.welcome,thinking:settings.thinking,search:settings.search&&courseWebSearchPolicy(configStore,courseId!).allowed&&courseWebSearchPolicy(s,courseId!).allowed,guidance:courseAssistantGuidance(configStore,courseId!,product,mode)}:undefined;
 const course=courseId!==undefined?configStore.courses.find(c=>c.id===courseId):undefined;
 const sourceVersions=course?Object.fromEntries(course.materials.filter(m=>(!selectedSources||selectedSources.includes(m))&&course.materialAssets?.[m]).map(m=>[m,course.materialAssets![m].id])):undefined;
 const source=quote.source?.kind==='会话附件'&&attachment?{...quote.source,version:attachment.id,attachment}:quote.source;
 const row:MarketConversation={...old,id:sessionId,principalId:buyerId,agentKey:entry.key,updatedAt:time,messages:[...(old?.messages||[]),{id:crypto.randomUUID(),role:'用户',text:input,attachment,sourceVersions},{id:crypto.randomUUID(),role:'分身',text:answer,usageId:id,courseSource:source,learningMode:courseId!==undefined?mode:undefined}]};
 next={...next,marketConversations:[row,...(next.marketConversations||[]).filter(c=>c.id!==sessionId||c.principalId!==buyerId)]};
 if(entry.ownerId===buyerId&&entry.avatarId!==undefined&&courseId===undefined){const actor=activeUser(next,buyerId);if(actor)next=captureMarketMemory(next,actor,entry.avatarId,sessionId,row.messages[row.messages.length-2].id)}
 if(!s.school&&!interactionGroupId&&courseId===undefined&&!entry.ownerId&&entry.kind==='智能体'){const other=activeUser(next,buyerId),visitorBuyer=next.visitorAccounts?.find(v=>visitorKey(v.id)===buyerId&&v.status!=='停用');if(other||visitorBuyer)next=captureOfficialInteractionMemory(next,product.id,buyerId,other?.name||visitorBuyer!.name,'market:'+sessionId+':'+row.messages[row.messages.length-2].id,input,answer)}
 return {...next,serviceUsage:[{id,sessionId,productId:product.id,productName:product.name,version:product.updatedAt,ownerId,buyerId,inputRate:rates.inputRate,outputRate:rates.outputRate,inputTokens,outputTokens,points,...(policy.pricingMode==='markup'?{basePoints,pricingMultiplier:policy.multiplier}:{}),...(!serverBilled?{commission,authorShare,platformRetained,commissionRate,commissionVersion}:{}),courseId,learningMode:courseId!==undefined?mode:undefined,assistantConfig,time,estimated:!external,modelProvider:external?(external.provider||'Grsai'):undefined,modelName:external?.model,fallbackFrom:external?.fallbackFrom,fallbackReason:external?.fallbackReason,requestMs:external?.requestMs},...(next.serviceUsage||[])]};
}
