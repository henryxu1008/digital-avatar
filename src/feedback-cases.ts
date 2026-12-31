import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,audit,isFull} from './identity.ts';

export type FeedbackCase={id:string;ownerId:string;kind:'反馈'|'申诉';subject:string;content:string;workId?:string;productId?:string;productVersion?:string;reviewNote?:string;productName?:string;createdAt:string;status:'待处理'|'处理中'|'已答复';reply?:string;handledAt?:string;handlerId?:string};
export function feedbackFor(s:Store,u:User){
 const actor=activeUser(s,u.id);if(!actor)return [];
 return (s.feedbackCases||[]).filter(c=>canManageAdminPage(s,actor,'申诉管理')||['学生端','教师端'].includes(actor.role)&&c.ownerId===actor.id);
}
export function submitFeedback(s:Store,u:User,input:{id:string;kind:FeedbackCase['kind'];subject:string;content:string;workId?:string;productId?:string;productVersion?:string}):Store{
 const actor=activeUser(s,u.id),subject=input.subject.trim(),content=input.content.trim();
 if(!actor||!['学生端','教师端'].includes(actor.role)||!input.id||input.id.length>100||!['反馈','申诉'].includes(input.kind)||!subject||subject.length>100||!content||content.length>2000||(s.feedbackCases||[]).some(c=>c.id===input.id))return s;
 if(!s.school&&input.workId&&!(s.communityWorks||[]).some(w=>w.id===input.workId&&w.ownerId===actor.id&&input.kind==='申诉'))return s;
 if(input.productId||input.productVersion){
  const p=s.personal[actor.id]?.trainingProducts?.find(p=>p.id===input.productId);
  const rejected=p&&(p.status==='审核未通过'&&p.updatedAt===input.productVersion||p.versions?.some(v=>v.status==='审核未通过'&&v.updatedAt===input.productVersion));
  if(input.kind!=='申诉'||input.workId||!rejected||(s.feedbackCases||[]).some(c=>c.ownerId===actor.id&&c.productId===input.productId&&c.productVersion===input.productVersion))return s;
 }
 const row:FeedbackCase={id:input.id,ownerId:actor.id,kind:input.kind,subject,content,workId:input.workId||undefined,productId:input.productId,productVersion:input.productVersion,createdAt:new Date().toISOString(),status:'待处理'};
 return audit({...s,feedbackCases:[row,...(s.feedbackCases||[])]},actor,'提交'+row.kind+' '+row.id);
}
export function respondFeedback(s:Store,u:User,id:string,status:'处理中'|'已答复',reply:string):Store{
 const actor=activeUser(s,u.id),row=(s.feedbackCases||[]).find(c=>c.id===id);
 if(!actor||!canManageAdminPage(s,actor,'申诉管理')||!row||row.status==='已答复'||!['处理中','已答复'].includes(status)||!reply.trim()||reply.length>2000)return s;
 return audit({...s,feedbackCases:(s.feedbackCases||[]).map(c=>c.id===id?{...c,status,reply:reply.trim(),handlerId:actor.id,handledAt:new Date().toISOString()}:c)},actor,'处理反馈申诉 '+id+' '+status);
}
