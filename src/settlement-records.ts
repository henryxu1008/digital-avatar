import type {Store} from './identity.ts';
import type {TokenUsage} from './token-accounting.ts';
import type {ServiceUsage} from './service-policy.ts';
import type {MediaUsage} from './media-billing.ts';
import {filterHistory,mergeHistory,type HistorySource} from './history-page.ts';
import {activeUser,roundPoints} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {mediaTaskLabels,mediaUnits} from './media-billing.ts';

export type SettlementRow={
 id:string;kind:'service'|'token'|'media';time:string;title:string;actor:string;owner?:string;
 model:string;points:number;share?:number;retained?:number;buyerId:string;ownerId?:string;
 fields:[string,string][];issue?:string;sessionId?:string;
};
export function settlementProjection(store:Store,labels?:Map<string,string>){
 let pageNames=labels;
 const names=new Map(store.users.map(u=>[u.id,u.name]));
 for(const v of store.visitorAccounts||[])names.set('visitor:'+v.id,v.name);
 const name=(id:string)=>id==='platform'?'平台':pageNames?.get(id)||names.get(id)||id;
 function service(r:ServiceUsage):SettlementRow{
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
 }
 const token=(r:TokenUsage):SettlementRow=>({
  id:'token:'+r.id,kind:'token',time:r.time,title:r.scene,actor:name(r.userId),buyerId:r.userId,model:r.modelName,points:r.points,
  fields:[['记录编号',r.id],['计费账户',r.account],['输入 / 输出 Token',r.inputTokens+' / '+r.outputTokens],['输入 / 输出费率',r.inputRate+' / '+r.outputRate+' 积分 / 1000 Token']]
 });
 const media=(r:Omit<MediaUsage,'attachment'>):SettlementRow=>({
  id:'media:'+r.id,kind:'media',time:r.time,title:mediaTaskLabels[r.task],actor:name(r.userId),buyerId:r.userId,model:r.modelName,
  points:r.points,share:r.authorShare,retained:r.platformRetained,
  fields:[['记录编号',r.id],['供应商',r.provider],['用量',r.units+' '+mediaUnits[r.task]],['费率',r.rate+' 积分 / '+mediaUnits[r.task]],
   ...(r.sessionId?[['会话编号',r.sessionId] as [string,string]]:[])]
 });
 return {service,token,media,labels(next?:Map<string,string>){pageNames=next}};
}
export function settlementRows(store:Store,userId:string,admin:boolean):SettlementRow[]{
 const user=activeUser(store,userId);
 if(!user||(admin?!canManageAdminPage(store,user,'服务结算'):!['学生端','教师端'].includes(user.role)))return [];
 const project=settlementProjection(store);
 const services=(store.serviceUsage||[]).filter(r=>admin||r.buyerId===userId||r.ownerId===userId).map(project.service);
 const tokens=(store.tokenUsage||[]).filter(r=>admin||r.account==='个人'&&r.userId===userId).map(project.token);
 const media=(store.mediaUsage||[]).filter(r=>admin||r.userId===userId).map(project.media);
 return [...services,...tokens,...media].sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
}
export function settlementBounds(period:string,now=new Date()){
 const time=now.getTime(),beijing=new Date(time+8*3600000);
 if(period==='全部时间')return {start:-Infinity,end:Infinity};
 const month=Date.UTC(beijing.getUTCFullYear(),beijing.getUTCMonth(),1)-8*3600000;
 return {start:period==='近30天'?time-30*86400000:month,end:time+1};
}
export function settlementPeriod(time:string,period:string,now=new Date()){
 const t=Date.parse(time),{start,end}=settlementBounds(period,now);
 return Number.isFinite(t)&&t>=start&&t<end;
}
export function settlementMatch(r:SettlementRow,term:string,admin:boolean){
 return !term||(admin?[r.title,r.actor,r.owner,r.model,r.id,r.sessionId]:[r.title,r.id]).join(' ').toLowerCase().includes(term);
}

export const kindName={service:'服务对话',token:'文本调用',media:'媒体生成'};

// Normal usage is prepended. Historical imports need not be chronological.
// Only sort references if the original order is not suitable for a merge.
function newestFirst<T extends {time:string}>(records:T[]){
 for(let i=1;i<records.length;i++){
  if(!(Date.parse(records[i-1].time)>=Date.parse(records[i].time)))
   return records.slice().sort((a,b)=>(Date.parse(b.time)||0)-(Date.parse(a.time)||0));
 }
 return records;
}

export function settlementReport(store:Store,userId:string,admin:boolean,period:string,now=new Date()){
 const actor=activeUser(store,userId);
 const allowed=!!actor&&(admin?canManageAdminPage(store,actor,'服务结算'):['学生端','教师端'].includes(actor.role));
 const project=settlementProjection(store);
 const services=allowed?newestFirst(store.serviceUsage??[]):[];
 const during=(time:string)=>settlementPeriod(time,period,now);
 function* rows(){
  for(const raw of services){
   if(!admin&&(raw.ownerId!==userId||raw.buyerId===userId))continue;
   if(during(raw.time))yield project.service(raw);
  }
 }
 const summary={calls:0,paid:0,points:0,share:0,retained:0,issue:false};
 for(const r of rows()){
  summary.calls++;
  if((r.share??0)>0)summary.paid++;
  summary.issue||=!!r.issue;
  summary.points+=r.points||0;
  summary.share+=r.share||0;
  summary.retained+=r.retained||0;
 }
 const match=(r:SettlementRow,term:string)=>settlementMatch(r,term,admin);
 function serviceList(issues:boolean,term:string):Iterable<SettlementRow>{
  return {*[Symbol.iterator](){
   for(const r of rows())if((!issues||r.issue)&&match(r,term))yield r;
  }};
 }
 function modelList(tokens:HistorySource<TokenUsage>,kind:string,term:string,total?:number){
  if(!allowed||!admin)return;
  const extras=kind===kindName.token?[]:newestFirst(store.mediaUsage??[]);
  const indexed:HistorySource<SettlementRow>=kind===kindName.media?async()=>{}:
   (visit,signal,offset)=>tokens(row=>visit(project.token(row)),signal,offset);
  const media:Iterable<SettlementRow>={*[Symbol.iterator](){
   for(const raw of extras)if(Number.isFinite(Date.parse(raw.time)))yield project.media(raw);
  }};
  const combined=extras.length?mergeHistory(indexed,media,row=>Date.parse(row.time)):indexed;
  const count=kind===kindName.media?0:total;
  const size=!term&&period==='全部时间'&&count!==undefined?count+extras.reduce((n,r)=>n+Number(Number.isFinite(Date.parse(r.time))),0):undefined;
  return {source:size===undefined?filterHistory(combined,row=>during(row.time)&&match(row,term)):combined,size};
 }
 return {summary,serviceList,modelList};
}
