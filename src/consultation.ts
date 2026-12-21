import {activeUser} from './identity.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import type {Store,User,Lead,LeadStatus,PageVisit} from './identity';
import {shareAccess} from './personal-avatar.ts';
import {isPersonalUser} from './personal-access.ts';
import {publishedMarketplaceProduct} from './product-attribution.ts';
export type PublicRoute={ownerId:string;avatarId:number;ticket?:string};
export type ConsultationInput={requestId:string;name:string;contactType:Lead['contactType'];contact:string;need:string;consent:boolean};
export const publicHash=(ownerId:string,avatarId:number)=>'#/avatar/'+encodeURIComponent(ownerId)+'/'+String(avatarId);
export function parsePublic(hash:string):PublicRoute|null{try{const parts=hash.split('/');if(![4,5].includes(parts.length)||parts[0]!=='#'||parts[1]!=='avatar')return null;const ownerId=decodeURIComponent(parts[2]),avatarId=Number(parts[3]);return ownerId&&Number.isSafeInteger(avatarId)&&avatarId>0?{ownerId,avatarId,...(parts.length===5?{ticket:parts[4]}:{})}:null}catch{return null}}
export function publicProfile(s:Store,route:PublicRoute,visitorId?:string){
 if(avatarBlocked(s,route.ownerId,route.avatarId)&&visitorId!==route.ownerId)return null;
 const owner=s.users.find(u=>u.id===route.ownerId&&u.status==='启用'&&['学生端','教师端'].includes(u.role));
 const access=route.ticket?shareAccess(s,route.ownerId,route.avatarId,route.ticket,visitorId):undefined;
 const a=route.ticket?access?.avatar:owner?s.personal[owner.id]?.avatars.find(a=>a.id===route.avatarId&&a.visibility==='公开'):undefined;
 if(!a)return null;
 return {id:a.id,name:a.name,intro:a.intro,...(a.image?{image:a.image}:{}),consultation:!route.ticket&&!!owner&&a.consultation===true};
}
export function recordVisit(s:Store,route:PublicRoute,id:string):Store{
 if(!publicProfile(s,route)||(s.pageVisits||[]).some(v=>v.id===id))return s;
 const visit:PageVisit={id,ownerId:route.ownerId,avatarId:route.avatarId,time:new Date().toISOString()};
 return {...s,pageVisits:[visit,...(s.pageVisits||[])]};
}
export function validateConsultation(input:ConsultationInput):string{
 if(!input.consent)return '请先确认联系方式的使用授权。';
 if(input.name.trim().length>40)return '称呼不得超过40个字。';
 const contact=input.contact.trim();
 if(!contact)return '请填写联系方式。';
 if(input.contactType==='手机号'&&!/^1990000\d{4}$/.test(contact))return '当前仅支持1990000开头的11位测试号码，请勿填写真实手机号。';
 if(input.contactType==='电子邮箱'&&!/^[a-z0-9._%+-]+@example\.(com|org|net)$/i.test(contact))return '请使用 example.com、example.org 或 example.net 测试邮箱。';
 if(input.contactType==='微信'&&!/^test_[a-z0-9_-]{1,30}$/i.test(contact))return '请使用 test_ 开头的测试微信号。';
 if(!['手机号','微信','电子邮箱'].includes(input.contactType))return '请选择联系方式类型。';
 if(!input.need.trim()||input.need.trim().length>1000)return '请填写咨询需求，最多1000字。';
 if(!input.requestId)return '请求无效，请重新打开表单。';
 return '';
}
export function createLead(s:Store,route:PublicRoute,input:ConsultationInput,source:Lead['source']='分身主页',productId?:string):{store:Store;id?:string;error?:string}{
 const profile=publicProfile(s,route);
 if(!profile?.consultation)return {store:s,error:'服务咨询暂不可用。'};
 if(productId&&!publishedMarketplaceProduct(s,route.ownerId,productId,route.avatarId))return {store:s,error:'该商品已下架或不可咨询。'};
 const error=validateConsultation(input);if(error)return {store:s,error};
 const existing=(s.leads||[]).find(l=>l.ownerId===route.ownerId&&l.avatarId===route.avatarId&&l.requestId===input.requestId);
 if(existing)return {store:s,id:existing.id};
 const now=new Date().toISOString();
 const l:Lead={id:'L-'+crypto.randomUUID().slice(0,12),requestId:input.requestId,ownerId:route.ownerId,avatarId:route.avatarId,avatarName:profile.name,...(productId?{productId}:{}),name:input.name.trim()||'未填写称呼',contactType:input.contactType,contact:input.contact.trim(),need:input.need.trim(),source,createdAt:now,consentAt:now,status:'待跟进',followups:[]};
 return {store:{...s,leads:[l,...(s.leads||[])]},id:l.id};
}
function allowedOwner(s:Store,u:User){return isPersonalUser(activeUser(s,u.id))}
export function ownLeads(s:Store,u:User){return allowedOwner(s,u)?(s.leads||[]).filter(l=>l.ownerId===u.id):[]}
export const nextStates=(s:LeadStatus):LeadStatus[]=>s==='待跟进'?['跟进中','已关闭']:s==='跟进中'?['跟进中','待成交','已关闭']:s==='待成交'?['待成交','跟进中','已关闭']:[];
export function followLead(s:Store,u:User,id:string,status:LeadStatus,note:string):Store{
 const lead=ownLeads(s,u).find(l=>l.id===id);
 if(!lead||!nextStates(lead.status).includes(status)||!note.trim()||note.trim().length>1000)return s;
 return {...s,leads:(s.leads||[]).map(l=>l.id===id?{...l,status,followups:[{id:crypto.randomUUID(),time:new Date().toISOString(),note:note.trim(),status},...l.followups]}:l)};
}
export function availableLeadOrders(s:Store,u:User){
 if(!allowedOwner(s,u))return [];
 const linked=new Set((s.leads||[]).map(l=>l.orderId).filter(Boolean));
 return (s.trainingTransactions||[]).filter(o=>o.sellerId===u.id&&o.status==='已交付'&&!linked.has(o.id));
}
export function linkLeadOrder(s:Store,u:User,leadId:string,orderId:string):Store{
 const lead=ownLeads(s,u).find(l=>l.id===leadId);
 if(!lead||lead.status!=='待成交'||!availableLeadOrders(s,u).some(o=>o.id===orderId))return s;
 const time=new Date().toISOString();
 return {...s,leads:(s.leads||[]).map(l=>l.id===leadId?{...l,status:'已成交',orderId,followups:[{id:crypto.randomUUID(),time,note:'人工关联已交付订单 '+orderId,status:'已成交'},...l.followups]}:l)};
}
export function unlinkLeadOrder(s:Store,u:User,leadId:string,reason:string):Store{
 const lead=ownLeads(s,u).find(l=>l.id===leadId);
 if(!lead||lead.status!=='已成交'||!lead.orderId||!reason.trim()||reason.length>1000)return s;
 const time=new Date().toISOString();
 return {...s,leads:(s.leads||[]).map(l=>l.id===leadId?{...l,status:'待成交',orderId:undefined,followups:[{id:crypto.randomUUID(),time,note:'解除订单关联 '+lead.orderId+' · '+reason.trim(),status:'待成交'},...l.followups]}:l)};
}
export function leadStats(s:Store,u:User,since?:string){
 const leads=ownLeads(s,u).filter(l=>!since||l.createdAt>=since);
 const visits=allowedOwner(s,u)?(s.pageVisits||[]).filter(v=>v.ownerId===u.id&&(!since||v.time>=since)).length:0;
 const count=(status:LeadStatus)=>leads.filter(l=>l.status===status).length;
 return {leads,visits,total:leads.length,pending:count('待跟进'),following:count('跟进中'),waiting:count('待成交'),closed:count('已关闭'),won:leads.filter(l=>l.status==='已成交'&&l.orderId).length};
}
