import type {Store} from './identity.ts';
import {activeUser,roundPoints} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {mediaTaskLabels,mediaUnits} from './media-billing.ts';

export type SettlementRow={
 id:string;kind:'service'|'token'|'media';time:string;title:string;actor:string;owner?:string;
 model:string;points:number;share?:number;retained?:number;buyerId:string;ownerId?:string;
 fields:[string,string][];issue?:string;sessionId?:string;
};
export function settlementRows(store:Store,userId:string,admin:boolean):SettlementRow[]{
 const user=activeUser(store,userId);
 if(!user||(admin?!canManageAdminPage(store,user,'服务结算'):!['学生端','教师端'].includes(user.role)))return [];
 const name=(id:string)=>id==='platform'?'平台':store.users.find(u=>u.id===id)?.name||store.visitorAccounts?.find(v=>'visitor:'+v.id===id)?.name||id;
 const services: SettlementRow[]=(store.serviceUsage||[]).filter(r=>admin||r.buyerId===userId||r.ownerId===userId).map(r=>{
  const incomplete=r.authorShare===undefined||r.platformRetained===undefined;
  const mismatch=!incomplete&&Math.abs(roundPoints((r.authorShare||0)+(r.platformRetained||0))-r.points)>0.0001;
  return {id:'service:'+r.id,kind:'service',time:r.time,title:r.productName||r.productId,actor:name(r.buyerId),owner:name(r.ownerId),
   buyerId:r.buyerId,ownerId:r.ownerId,model:r.modelName||'未记录',points:r.points,share:r.authorShare,retained:r.platformRetained,sessionId:r.sessionId,
   issue:incomplete?'历史记录缺少分账明细':mismatch?'分账合计与扣费不一致':undefined,
   fields:[['记录编号',r.id],['服务版本',r.version],['会话编号',r.sessionId],['输入 / 输出 Token',r.inputTokens+' / '+r.outputTokens],
    ['输入 / 输出费率',r.inputRate+' / '+r.outputRate+' 积分 / 1000 Token'],['计量来源',r.estimated?'演示估算':'供应商用量'],
    ...(r.pricingMultiplier?[['服务费率倍数',r.pricingMultiplier+' 倍'],['平台基础费',(r.basePoints??0).toFixed(4)+' 积分']] as [string,string][]:[]),
    ...(r.commissionRate===undefined?[]:[['平台抽成',r.commissionRate+'%'+(r.pricingMultiplier?' · 加价部分':'') ] as [string,string]]),
    ...(r.fallbackFrom?[['自动切换',r.fallbackFrom+(r.fallbackReason?' · '+r.fallbackReason:'')] as [string,string]]:[])]};
 });
 const tokens: SettlementRow[]=(store.tokenUsage||[]).filter(r=>admin||r.account==='个人'&&r.userId===userId).map(r=>({
  id:'token:'+r.id,kind:'token',time:r.time,title:r.scene,actor:name(r.userId),buyerId:r.userId,model:r.modelName,points:r.points,
  fields:[['记录编号',r.id],['计费账户',r.account],['输入 / 输出 Token',r.inputTokens+' / '+r.outputTokens],['输入 / 输出费率',r.inputRate+' / '+r.outputRate+' 积分 / 1000 Token']]
 }));
 const media: SettlementRow[]=(store.mediaUsage||[]).filter(r=>admin||r.userId===userId).map(r=>({
  id:'media:'+r.id,kind:'media',time:r.time,title:mediaTaskLabels[r.task],actor:name(r.userId),buyerId:r.userId,model:r.modelName,
  points:r.points,share:r.authorShare,retained:r.platformRetained,
  fields:[['记录编号',r.id],['供应商',r.provider],['用量',r.units+' '+mediaUnits[r.task]],['费率',r.rate+' 积分 / '+mediaUnits[r.task]],
   ...(r.sessionId?[['会话编号',r.sessionId] as [string,string]]:[])]
 }));
 return [...services,...tokens,...media].sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
}
export function settlementPeriod(time:string,period:string,now=new Date()){
 const t=Date.parse(time);if(!Number.isFinite(t))return false;
 if(period==='全部时间')return true;
 if(period==='近30天')return t>=now.getTime()-30*86400000&&t<=now.getTime();
 const beijingMonth=(d:Date)=>new Date(d.getTime()+8*3600000).toISOString().slice(0,7);
 return beijingMonth(new Date(t))===beijingMonth(now)&&t<=now.getTime();
}
