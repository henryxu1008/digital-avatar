import {serviceConsultationOpen} from './service-consultation-default.ts';
import {activeUser} from './identity.ts';
import type {Store,Lead} from './identity.ts';
import {trainingPublishIssue} from './training-commerce.ts';
import {isPersonalUser} from './personal-access.ts';
import {validateConsultation} from './consultation.ts';
import type {ConsultationInput} from './consultation.ts';

// Resolve the current published version again on submission, so a withdrawn
// service cannot receive new consultations from a stale card.
export function publicServiceConsultation(s:Store,ownerId:string,productId:string){
 const service=publishedPublicService(s,ownerId,productId);
 return service&&serviceConsultationOpen(service.product)?service:undefined;
}
export function publishedPublicService(s:Store,ownerId:string,productId:string){
 const owner=activeUser(s,ownerId);
 if(!isPersonalUser(owner))return;
 const product=s.personal[ownerId]?.trainingProducts?.find(p=>p.id===productId);
 if(!product||product.status!=='已发布'||!product.policy||product.policy.courseId!==undefined||
    trainingPublishIssue(s,owner,product,true))return;
 return {owner,product};
}
export function recordServiceVisit(s:Store,ownerId:string,productId:string,eventId:string,actorId?:string):Store{
 const service=publishedPublicService(s,ownerId,productId);
 if(!service||!eventId||actorId===ownerId||(s.pageVisits||[]).some(v=>v.id===eventId))return s;
 const {product}=service;
 return {...s,pageVisits:[{id:eventId,ownerId,avatarId:product.avatarId,productId,productName:product.name,time:new Date().toISOString()},...(s.pageVisits||[])]};
}
export function createServiceLead(s:Store,ownerId:string,productId:string,input:ConsultationInput,actorId?:string,metadata?:{id:string;time:string;version?:string;source?:'智能服务卡片'|'分享链接'}):{store:Store;id?:string;error?:string}{
 const service=publicServiceConsultation(s,ownerId,productId);
 if(!service||actorId===ownerId)return {store:s,error:'该服务当前不接受咨询。'};
 if(metadata?.version&&metadata.version!==service.product.updatedAt)return {store:s,error:'服务版本已更新，请重新打开咨询。'};
 const error=validateConsultation(input);if(error)return {store:s,error};
 const existing=(s.leads||[]).find(l=>l.ownerId===ownerId&&l.productId===productId&&l.requestId===input.requestId);
 if(existing)return {store:s,id:existing.id};
 const {product}=service,now=metadata?.time||new Date().toISOString();
 const lead:Lead={id:metadata?.id||'L-'+crypto.randomUUID(),requestId:input.requestId,ownerId,
  avatarId:product.avatarId,avatarName:s.personal[ownerId]?.avatars.find(a=>a.id===product.avatarId)?.name||'',
  productId,productName:product.name,productVersion:product.updatedAt,name:input.name.trim()||'未填写称呼',
  contactType:input.contactType,contact:input.contact.trim(),need:input.need.trim(),source:metadata?.source==='分享链接'?'分享链接':'智能服务卡片',
  createdAt:now,consentAt:now,status:'待跟进',followups:[]};
 return {store:{...s,leads:[lead,...(s.leads||[])]},id:lead.id};
}
