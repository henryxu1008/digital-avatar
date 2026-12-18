import type {VisitorCredential} from './visitor-auth.ts';
import {shareAccess} from './personal-avatar.ts';
import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import {validCapability,postPoints} from './training-commerce.ts';
import type {TrainingProduct,TrainingOrder} from './training-commerce.ts';
import {spendablePoints} from './wallet-allocation.ts';
import {isPersonalUser} from './personal-access.ts';
import {contentBlocked} from './content-safety.ts';

export type VisitorAccount={id:string;name:string;credential?:VisitorCredential;points:number;ledger:{orderId:string;amount:number;time:string}[]};
export type MarketPrincipal={userId:string}|{visitorId:string};
export type MarketMessage={id:string;role:'用户'|'分身';text:string;offer?:{productId:string;version:string;input:string};orderId?:string};
export type MarketConversation={id:string;principalId:string;agentKey:string;messages:MarketMessage[];pendingProductId?:string;updatedAt:string};
export type MarketEntry={key:string;name:string;intro:string;kind:'教师分身'|'学生分身'|'智能体';ownerId?:string;avatarId?:number;image?:string;products:TrainingProduct[]};
export const visitorAccounts=[{id:'V001',name:'访客小林'},{id:'V002',name:'访客小周'}] as const;
const now=()=>new Date().toISOString();
export const visitorKey=(id:string)=>'visitor:'+id;
export function principalKey(s:Store,p:MarketPrincipal){
 if('visitorId' in p)return s.visitorAccounts?.some(v=>v.id===p.visitorId)?visitorKey(p.visitorId):undefined;
 const u=activeUser(s,p.userId);return isPersonalUser(u)?u.id:undefined;
}
export function openVisitorAccount(s:Store,id:string):Store{
 const fixture=visitorAccounts.find(v=>v.id===id);if(!fixture||s.visitorAccounts?.some(v=>v.id===id))return s;
 return {...s,visitorAccounts:[...(s.visitorAccounts||[]),{...fixture,points:100,ledger:[]}]};
}
export function marketEntries(s:Store,platform:DiscoverAgent[]):MarketEntry[]{
 const personal:MarketEntry[]=s.users.filter(isPersonalUser).flatMap(owner=>(s.personal[owner.id]?.avatars||[]).flatMap(a=>{
  if(a.visibility!=='公开'||avatarBlocked(s,owner.id,a.id))return [];
  const products=(s.personal[owner.id]?.trainingProducts||[]).filter(p=>p.avatarId===a.id&&p.status==='已发布'&&validCapability(s,owner,p));
  return [{key:'avatar:'+owner.id+':'+a.id,name:a.name,intro:a.intro,kind:owner.role==='教师端'?'教师分身' as const:'学生分身' as const,ownerId:owner.id,avatarId:a.id,image:a.image,products}];
 }));
 return [...personal,...platform.filter(a=>a.courseId===undefined&&!a.ownerId).map(a=>({key:'agent:'+a.id,name:a.name,intro:a.intro,kind:'智能体' as const,image:a.image,products:[]}))];
}
export const ticketMarketKey=(ownerId:string,avatarId:number,ticket:string)=>'ticket:'+ownerId+':'+avatarId+':'+ticket;
export function resolveMarketEntry(s:Store,platform:DiscoverAgent[],key:string,p:MarketPrincipal):MarketEntry|undefined{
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
export function appendMarketMessage(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],agentKey:string,text:string,productId?:string):Store{
 const principal=principalKey(s,p),entry=resolveMarketEntry(s,platform,agentKey,p),value=text.trim();
 if(!principal||!entry||!value||value.length>2000||contentBlocked(s,value,'对话输入'))return s;
 const product=productId?entry.products.find(x=>x.id===productId):undefined;
 if(productId&&(!product||entry.ownerId===principal))return s;
 const old=marketSessions(s,p).find(c=>c.agentKey===agentKey),time=now();
 const messages:MarketMessage[]=[...(old?.messages||[]),{id:crypto.randomUUID(),role:'用户',text:value}];
 if(product)messages.push({id:crypto.randomUUID(),role:'分身',text:'本次服务「'+product.name+'」需要 '+product.price+' 积分。请确认使用。',offer:{productId:product.id,version:product.updatedAt,input:value}});
 else messages.push({id:crypto.randomUUID(),role:'分身',text:'【本地演示】已收到你的问题。'+(entry.products.length?'如需使用已发布服务，请选择下方服务后继续描述需求。':'当前未接入模型服务，正式回答需连接模型。')});
 const row:MarketConversation={id:old?.id||crypto.randomUUID(),principalId:principal,agentKey,messages,updatedAt:time};
 return {...s,marketConversations:[row,...(s.marketConversations||[]).filter(c=>c.id!==row.id)]};
}
export function confirmMarketOffer(s:Store,p:MarketPrincipal,platform:DiscoverAgent[],sessionId:string,messageId:string):Store{
 const principal=principalKey(s,p),c=marketSessions(s,p).find(x=>x.id===sessionId),m=c?.messages.find(x=>x.id===messageId),offer=m?.offer;
 const entry=c&&marketEntries(s,platform).find(a=>a.key===c.agentKey),product=entry?.products.find(x=>x.id===offer?.productId&&x.updatedAt===offer.version);
 if(!principal||!c||!m||!offer||!entry?.ownerId||entry.avatarId===undefined||!product||entry.ownerId===principal||m.orderId||c.messages.some(x=>x.id===messageId+'-cancel'))return s;
 const amount=Number(product.price),visitor='visitorId' in p?s.visitorAccounts?.find(v=>v.id===p.visitorId):undefined;
 const buyer='userId' in p?activeUser(s,p.userId):undefined;
 if(!Number.isFinite(amount)||amount<=0||visitor&&visitor.points<amount||!visitor&&(!isPersonalUser(buyer)||Math.min(s.personal[buyer.id]?.points||0,spendablePoints(s.personal[buyer.id]?.ledger||[]))<amount))return s;
 if(contentBlocked(s,offer.input,'对话输入'))return s;
 const id=crypto.randomUUID(),time=now(),order:TrainingOrder={id,productId:product.id,productName:product.name,price:product.price,status:'待执行',createdAt:time,buyerId:principal,sellerId:entry.ownerId,productVersion:product.updatedAt,input:offer.input,sourceSessionId:c.id,sourceAvatarId:entry.avatarId,sourceKind:'资源广场会话',taskId:'task-'+id};
 let next=s;
 if(visitor)next={...s,visitorAccounts:(s.visitorAccounts||[]).map(v=>v.id===visitor.id?{...v,points:Math.round((v.points-amount)*10000)/10000,ledger:[{orderId:id,amount:-amount,time},...v.ledger]}:v)};
 else if(buyer)next=postPoints(next,buyer.id,-amount,'模拟订单扣款 · '+id);
 next={...next,trainingTransactions:[order,...(next.trainingTransactions||[])],marketConversations:(next.marketConversations||[]).map(x=>x.id===c.id?{...x,updatedAt:time,messages:x.messages.map(v=>v.id===m.id?{...v,orderId:id}:v)}:x)};
 return settleMarketOrder(next,id,{ok:true,result:'【本地模拟交付】服务：'+product.name+'\n需求：'+offer.input+'\n正式技能执行服务尚未接入。'});
}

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
