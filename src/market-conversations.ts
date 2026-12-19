import {demoVisitorCredential} from './visitor-auth.ts';
import {validServicePolicy,serviceFreeReason,estimateTokens,serviceCost} from './service-policy.ts';
import type {ChatAttachment} from './chat-attachments';
import type {VisitorCredential} from './visitor-auth.ts';
import {shareAccess} from './personal-avatar.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,resolvePublishedCourseQA} from './identity.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import {validCapability,postPoints,trainingPublishIssue} from './training-commerce.ts';
import type {TrainingProduct,TrainingOrder} from './training-commerce.ts';
import {spendablePoints} from './wallet-allocation.ts';
import {isPersonalUser} from './personal-access.ts';
import {contentBlocked} from './content-safety.ts';
import {splitServiceCharge} from './settlement-policy.ts';

export type VisitorAccount={id:string;name:string;credential?:VisitorCredential;status?:'启用'|'停用';createdAt?:string;points:number;ledger:{orderId:string;amount:number;time:string}[]};
export type MarketPrincipal={userId:string}|{visitorId:string};
export type MarketMessage={id:string;role:'用户'|'分身';text:string;attachment?:ChatAttachment;offer?:{productId:string;version:string;input:string};orderId?:string;usageId?:string};
export type MarketConversation={id:string;principalId:string;agentKey:string;messages:MarketMessage[];pendingProductId?:string;updatedAt:string};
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
 const personal:MarketEntry[]=s.users.filter(isPersonalUser).flatMap(owner=>(s.personal[owner.id]?.trainingProducts||[]).flatMap(p=>{
  const a=s.personal[owner.id]?.avatars.find(a=>a.id===p.avatarId);
  if(!a||p.status!=='已发布'||!p.policy||p.policy.courseId!==undefined||trainingPublishIssue(s,owner,p,true))return [];
  return [{key:'service:'+owner.id+':'+p.id,name:p.name,intro:p.description,kind:owner.role==='教师端'?'教师分身' as const:'学生分身' as const,ownerId:owner.id,avatarId:a.id,image:a.image,products:[p],providerName:owner.name}];
 }));
 const official:MarketEntry[]=(s.platformServices||[]).flatMap(p=>{
  const a=platform.find(a=>a.id===p.agentId&&!a.ownerId&&a.courseId===undefined);
  const config=s.platformAgents?.find(x=>x.id===p.agentId);
  if(!p.published||!a||config&&!s.models.some(m=>m.id===config.modelId&&m.enabled)||contentBlocked(s,p.name+' '+p.description,'公开发布'))return [];
  const product:TrainingProduct={id:p.id,name:p.name,description:p.description,avatarId:0,skillId:p.agentId,price:p.inputRate,status:'已发布',updatedAt:p.version,policy:{category:p.category,inputRate:p.inputRate,outputRate:p.outputRate,freeCourseIds:[]}};
  return [{key:'service:platform:'+p.id,name:p.name,intro:p.description,kind:'智能体' as const,image:a.image,products:[product],providerName:a.name,welcome:a.welcome}];
 });
 return [...personal,...official];
}
export const ticketMarketKey=(ownerId:string,avatarId:number,ticket:string)=>'ticket:'+ownerId+':'+avatarId+':'+ticket;
export function courseServiceEntry(s:Store,buyer:User,courseId:number,ownerId?:string):MarketEntry|undefined{
 const actor=activeUser(s,buyer.id);if(!actor||!courseIds(s,actor).includes(courseId))return;
 const creator=s.courses.find(c=>c.id===courseId)?.createdBy;
 const owners=s.users.filter(u=>u.role==='教师端'&&u.status==='启用'&&(!ownerId||u.id===ownerId)&&courseIds(s,u).includes(courseId))
  .sort((a,b)=>Number(b.id===actor.id)-Number(a.id===actor.id)||Number(b.id===creator)-Number(a.id===creator));
 for(const owner of owners){
  const product=s.personal[owner.id]?.trainingProducts?.find(p=>p.status==='已发布'&&p.policy?.courseId===courseId&&!trainingPublishIssue(s,owner,p,true));
  const avatar=product&&s.personal[owner.id]?.avatars.find(a=>a.id===product.avatarId);
  if(product&&avatar)return {key:'course-service:'+owner.id+':'+product.id,name:product.name,intro:product.description,kind:'教师分身',ownerId:owner.id,avatarId:avatar.id,image:avatar.image,providerName:avatar.name,products:[product]};
 }
}
export function resolveMarketEntry(s:Store,platform:DiscoverAgent[],key:string,p:MarketPrincipal):MarketEntry|undefined{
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
 const key=principalKey(s,p);return key?(s.marketConversations||[]).filter(c=>c.principalId===key).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)):[];
}
export function serviceSendIssue(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],key:string,text:string):string|undefined{
 const buyer=principalKey(s,p);if(!buyer)return '登录状态已失效，请重新登录。';
 const entry=resolveMarketEntry(s,platform,key,p);if(!entry?.products[0]?.policy)return '商品已下架或课程授权已失效，请重新选择商品。';
 const value=text.trim();if(!value)return '请输入消息。';
 if(value.length>2000)return '消息不能超过 2000 字。';
 if(contentBlocked(s,value,'对话输入'))return '消息未通过内容安全规则，请调整后重试。';
 const quote=serviceTurnEstimate(s,entry,buyer,value);
 if(!quote||!Number.isFinite(quote.points)||quote.points<0)return '商品计费配置不可用，请联系商品提供者。';
 if(contentBlocked(s,quote.answer,'对话输出'))return '当前回复未通过内容安全规则，本次不会扣费。请调整问题后重试。';
 const visitor='visitorId' in p?s.visitorAccounts?.find(v=>v.id===p.visitorId):undefined;
 const wallet=s.personal[buyer],courseId=entry.products[0].policy.courseId;
 const available=visitor?visitor.points:wallet?Math.min(wallet.points,spendablePoints(wallet.ledger,courseId)):0;
 if(available<quote.points)return '可用积分不足，本次不会扣费。请补充适用积分后重试。';
}
export function startMarketConversation(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],agentKey:string):{store:Store;id?:string}{
 const principal=principalKey(s,p),entry=resolveMarketEntry(s,platform,agentKey,p);
 if(!principal||!entry?.products[0]?.policy)return {store:s};
 const id=crypto.randomUUID();
 return {id,store:{...s,marketConversations:[{id,principalId:principal,agentKey,updatedAt:now(),messages:[]},...(s.marketConversations||[])]}};
}
export function appendMarketMessage(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],agentKey:string,text:string,productId?:string,sessionId?:string,attachment?:ChatAttachment):Store{
 const principal=principalKey(s,p),entry=resolveMarketEntry(s,platform,agentKey,p),value=text.trim();
 if(!principal||!entry||serviceSendIssue(s,p,platform,agentKey,value))return s;
 if(sessionId&&!marketSessions(s,p).some(c=>c.id===sessionId&&c.agentKey===agentKey))return s;
 if(agentKey.startsWith('service:')||agentKey.startsWith('course-service:'))return consumeServiceTurn(s,p,entry,principal,value,sessionId,attachment);
 return s;
}
// Historical fixed-price offers cannot create new charges.
export function confirmMarketOffer(s:Store,_p:MarketPrincipal,_platform:DiscoverAgent[],_sessionId:string,_messageId:string):Store{return s}

// This local adapter records a single terminal outcome. A production executor
// must perform this transition transactionally on the server.
export function settleMarketOrder(s:Store,id:string,outcome:{ok:true;result:string}|{ok:false;error:string}):Store{
 const o=s.trainingTransactions?.find(x=>x.id===id&&x.sourceKind==='资源广场会话');
 if(!o||o.status!=='待执行'||!o.buyerId||!o.sellerId)return s;
 const amount=Number(o.price);if(!Number.isFinite(amount)||amount<=0)return s;
 const visitor=(s.visitorAccounts||[]).find(v=>visitorKey(v.id)===o.buyerId);
 const buyer=s.personal[o.buyerId],seller=s.personal[o.sellerId];
 if(!seller||(!visitor&&!buyer))return s;
 const debit=visitor?visitor.ledger.find(l=>l.orderId===id&&l.amount<0):buyer.ledger.find(l=>l.reason==='模拟订单扣款 · '+id&&l.amount<0);
 if(!debit||Math.abs(debit.amount+amount)>0.00001)return s;
 const failed=!outcome.ok||contentBlocked(s,outcome.result,'对话输出');
 const result=failed?'模拟履约失败，积分已退回买方。':outcome.ok?outcome.result:'';
 let next=s;
 if(failed){
  if(visitor)next={...s,visitorAccounts:(s.visitorAccounts||[]).map(v=>v.id===visitor.id?{...v,points:Math.round((v.points+amount)*10000)/10000,ledger:[{orderId:id,amount,time:now()},...v.ledger]}:v)};
  else next=postPoints(next,o.buyerId,amount,'模拟订单退款 · '+id,'walletParts' in debit?debit.walletParts:undefined);
 }else next=postPoints(next,o.sellerId,amount,'模拟订单结算 · '+id);
 return {...next,trainingTransactions:(next.trainingTransactions||[]).map(x=>x.id===id?{...x,status:failed?'已退款':'已交付',result,...(failed?{refundId:'refund-'+id}:{})}:x),marketConversations:(next.marketConversations||[]).map(c=>c.id===o.sourceSessionId?{...c,updatedAt:now(),messages:[...c.messages,{id:crypto.randomUUID(),role:'分身',text:result,orderId:id}]}:c)};
}

export function cancelMarketOffer(s:Store,p:MarketPrincipal,sessionId:string,messageId:string):Store{
 const c=marketSessions(s,p).find(x=>x.id===sessionId),m=c?.messages.find(x=>x.id===messageId&&x.offer&&!x.orderId);
 if(!c||!m||c.messages.some(x=>x.id===messageId+'-cancel'))return s;
 return {...s,marketConversations:(s.marketConversations||[]).map(x=>x.id===c.id?{...x,messages:[...x.messages,{id:messageId+'-cancel',role:'分身',text:'已取消本次服务，未扣除积分。'}]}:x)};
}

export function serviceTurnEstimate(s:Store,entry:MarketEntry,buyerId:string,input:string){
 const product=entry.products[0],policy=product?.policy,ownerId=entry.ownerId||'platform';
 if(!product||!policy)return;
 const buyer=activeUser(s,buyerId);
 const courseQA=policy.courseId!==undefined&&buyer?resolvePublishedCourseQA(s,buyer,policy.courseId,input):undefined;
 const answer=courseQA?'【课程问答库】'+courseQA.answer:'【本地演示】已收到你的问题。正式模型服务尚未接入。';
 const inputTokens=estimateTokens(input),outputTokens=estimateTokens(answer);
 const points=serviceCost(policy,inputTokens,outputTokens);
 return {answer,inputTokens,outputTokens,points,...splitServiceCharge(s,points,buyerId,ownerId)};
}
function consumeServiceTurn(s:Store,p:MarketPrincipal,entry:MarketEntry,buyerId:string,input:string,requestedSessionId?:string,attachment?:ChatAttachment):Store{
 const product=entry.products[0],policy=product?.policy,ownerId=entry.ownerId||'platform';
 const quote=serviceTurnEstimate(s,entry,buyerId,input);
 if(!product||!policy||!quote)return s;
 const {answer,inputTokens,outputTokens,points,commission,authorShare,platformRetained,commissionRate,commissionVersion}=quote;
 if(contentBlocked(s,answer,'对话输出'))return s;
 const visitor='visitorId' in p?s.visitorAccounts?.find(v=>v.id===p.visitorId):undefined;
 const wallet=s.personal[buyerId];
 const courseId=policy.courseId;
 if(!Number.isFinite(points)||points<0||(visitor?visitor.points<points:!wallet||Math.min(wallet.points,spendablePoints(wallet.ledger,courseId))<points))return s;
 const old=marketSessions(s,p).find(c=>c.agentKey===entry.key&&(!requestedSessionId||c.id===requestedSessionId)),sessionId=old?.id||crypto.randomUUID(),id=crypto.randomUUID(),time=now();
 let next=s;
 if(points>0){
  if(visitor)next={...next,visitorAccounts:(next.visitorAccounts||[]).map(v=>v.id===visitor.id?{...v,points:Math.round((v.points-points)*10000)/10000,ledger:[{orderId:id,amount:-points,time},...v.ledger]}:v)};
  else next=postPoints(next,buyerId,-points,'服务会话扣费 · '+id,undefined,{courseId});
  if(authorShare>0)next=postPoints(next,ownerId,authorShare,'服务会话收益 · '+id,undefined,{walletKind:'收益'});
 }
 const row:MarketConversation={id:sessionId,principalId:buyerId,agentKey:entry.key,updatedAt:time,messages:[...(old?.messages||[]),{id:crypto.randomUUID(),role:'用户',text:input,attachment},{id:crypto.randomUUID(),role:'分身',text:answer,usageId:id}]};
 return {...next,serviceUsage:[{id,sessionId,productId:product.id,productName:product.name,version:product.updatedAt,ownerId,buyerId,inputRate:policy.inputRate,outputRate:policy.outputRate,inputTokens,outputTokens,points,commission,authorShare,platformRetained,commissionRate,commissionVersion,courseId,time,estimated:true},...(next.serviceUsage||[])],marketConversations:[row,...(next.marketConversations||[]).filter(c=>c.id!==sessionId)]};
}
