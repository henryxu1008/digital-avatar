import {validAnnouncementMedia} from './announcement-media.ts';
import type {AnnouncementMedia} from './announcement-media.ts';
import {activeUser,audit,classesFor,isFull} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
export type SupportTicket={id:string;requestId:string;ownerId:string;kind:'在线咨询'|'预约报修';subject:string;description:string;courseId?:number;createdAt:string;status:'待受理'|'处理中'|'已解决'|'已关闭';handlerId?:string;updates:{actorId:string;message:string;status:SupportTicket['status'];time:string}[]};
export type PlatformAnnouncement={id:string;title:string;content:string;media?:AnnouncementMedia[];audience:'全部'|'学生端'|'教师端';status:'草稿'|'已发布'|'已停用';createdAt:string;publishedAt?:string;updatedAt:string;authorId:string};
export type ServiceInfo={warrantyStart:string;warrantyEnd:string;contact:string;locations:string;updatedAt:string};
const operator=(s:Store,u:User,page:string)=>{const actor=activeUser(s,u.id);return actor&&canManageAdminPage(s,actor,page)?actor:null};
export function ticketsFor(s:Store,u:User){const actor=activeUser(s,u.id);if(!actor)return [];return (s.supportTickets||[]).filter(t=>canManageAdminPage(s,actor,'人工受理台')||actor.role!=='管理端'&&t.ownerId===actor.id)}
export function submitTicket(s:Store,u:User,input:{requestId:string;kind:SupportTicket['kind'];subject:string;description:string;courseId?:number}):Store{
 const actor=activeUser(s,u.id);if(!actor||!['学生端','教师端'].includes(actor.role)||!['在线咨询','预约报修'].includes(input.kind)||!input.requestId||input.requestId.length>100||!input.subject.trim()||input.subject.length>100||!input.description.trim()||input.description.length>2000)return s;
 if(input.courseId!==undefined&&!s.courses.some(c=>c.id===input.courseId&&classesFor(s,actor).some(b=>b.id===c.classId)))return s;
 if((s.supportTickets||[]).some(t=>t.ownerId===actor.id&&t.requestId===input.requestId))return s;
 const time=new Date().toISOString(),ticket:SupportTicket={...input,id:crypto.randomUUID(),ownerId:actor.id,subject:input.subject.trim(),description:input.description.trim(),createdAt:time,status:'待受理',updates:[]};
 return audit({...s,supportTickets:[ticket,...(s.supportTickets||[])]},actor,'提交服务申请 '+ticket.id);
}
export function updateTicket(s:Store,u:User,id:string,status:SupportTicket['status'],message:string):Store{
 const actor=activeUser(s,u.id),t=(s.supportTickets||[]).find(t=>t.id===id);if(!actor||!t||!message.trim()||message.length>2000)return s;
 const admin=canManageAdminPage(s,actor,'人工受理台');const allowed=admin?(t.status==='待受理'&&status==='处理中'||t.status==='处理中'&&['处理中','已解决'].includes(status)):t.ownerId===actor.id&&actor.role!=='管理端'&&((t.status==='已解决'&&['已关闭','处理中'].includes(status))||t.status==='处理中'&&status==='处理中');
 if(!allowed)return s;const next:SupportTicket={...t,status,handlerId:admin?actor.id:t.handlerId,updates:[...t.updates,{actorId:actor.id,message:message.trim(),status,time:new Date().toISOString()}]};
 return audit({...s,supportTickets:(s.supportTickets||[]).map(row=>row.id===id?next:row)},actor,'服务申请 '+id+' '+status);
}
export function announcementsFor(s:Store,u:User){const actor=activeUser(s,u.id);if(!actor)return [];return (s.platformAnnouncements||[]).filter(a=>canManageAdminPage(s,actor,'版本公告')||a.status==='已发布'&&(a.audience==='全部'||a.audience===actor.role))}
export function saveAnnouncement(s:Store,u:User,input:{id?:string;title:string;content:string;media?:AnnouncementMedia[];audience:PlatformAnnouncement['audience'];status:PlatformAnnouncement['status']}):Store{
 const actor=operator(s,u,'版本公告');if(!actor||!input.title.trim()||input.title.length>100||input.status!=='草稿'&&!input.content.trim()||input.content.length>5000||input.media!==undefined&&!validAnnouncementMedia(input.media)||!['全部','学生端','教师端'].includes(input.audience)||!['草稿','已发布','已停用'].includes(input.status))return s;
 const old=input.id?(s.platformAnnouncements||[]).find(a=>a.id===input.id):undefined;if(input.id&&!old)return s;
 const now=new Date().toISOString();const next:PlatformAnnouncement={id:old?.id||crypto.randomUUID(),title:input.title.trim(),content:input.content.trim(),media:input.media??old?.media,audience:input.audience,status:input.status,createdAt:old?.createdAt||now,publishedAt:input.status==='已发布'?(old?.status==='已发布'?old.publishedAt:now):old?.publishedAt,updatedAt:now,authorId:actor.id};
 return audit({...s,platformAnnouncements:old?(s.platformAnnouncements||[]).map(a=>a.id===old.id?next:a):[next,...(s.platformAnnouncements||[])]},actor,'公告 '+next.id+' '+next.status);
}
export function deleteAnnouncementDraft(s:Store,u:User,id:string):Store{
 const actor=operator(s,u,'版本公告'),draft=(s.platformAnnouncements||[]).find(a=>a.id===id);
 if(!actor||!draft||draft.status!=='草稿')return s;
 return audit({...s,platformAnnouncements:(s.platformAnnouncements||[]).filter(a=>a.id!==id)},actor,'删除公告草稿 '+id);
}
export function saveServiceInfo(s:Store,u:User,input:Omit<ServiceInfo,'updatedAt'>):Store{
 const actor=operator(s,u,'服务保障');if(!actor||input.contact.length>300||input.locations.length>2000)return s;
 if(input.warrantyStart||input.warrantyEnd){if(!/^\d{4}-\d{2}-\d{2}$/.test(input.warrantyStart)||!/^\d{4}-\d{2}-\d{2}$/.test(input.warrantyEnd))return s;const start=new Date(input.warrantyStart+'T00:00:00Z'),end=new Date(input.warrantyEnd+'T00:00:00Z');if(!Number.isFinite(+start)||!Number.isFinite(+end))return s;start.setUTCFullYear(start.getUTCFullYear()+3);if(end<start)return s}
 return audit({...s,serviceInfo:{...input,contact:input.contact.trim(),locations:input.locations.trim(),updatedAt:new Date().toISOString()}},actor,'更新服务保障配置');
}
