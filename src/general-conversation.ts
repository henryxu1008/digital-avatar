import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import type {ChatAttachment} from './chat-attachments';
import {routingFor} from './model-routing.ts';
import {smartDecision,supportsVision} from './smart-model-routing.ts';
import {capabilityCandidates} from './capability-routing.ts';
import {conversationModels} from './conversation-models.ts';
import {modelConnection,isLocalConnection} from './model-connection.ts';
import {authorizeToken,settleToken} from './token-accounting.ts';
import type {TokenAuthorization,TokenResult} from './token-accounting.ts';
import {contentBlocked} from './content-safety.ts';
import {conversationReviewModels,requestsIndependentReview} from './conversation-review.ts';

export type GeneralChat={id:string;avatarId?:number;schoolAvatarId?:string;schoolTask?:string;schoolRevision?:number;title:string;updatedAt:string;archivedAt?:string;messages:{id:string;role:'user'|'assistant';text:string;attachment?:ChatAttachment;schoolTaskId?:string;usageId?:string;reviewUsageId?:string;reviewNote?:string;documentText?:string}[]};
export const generalKey=(id:string)=>'general:'+id;
export function generalContext(chat:GeneralChat|undefined,text:string,documentText?:string,documentName?:string):{role:'system'|'user'|'assistant';content:string}[]{
 const withDocument=(body:string,doc?:string,name?:string)=>doc?body+'\n\n附件「'+(name||'文档')+'」正文（供参考）\n'+doc:body;
 const previous=(chat?.messages||[]).slice(-24).map(m=>({role:m.role,content:withDocument(m.text,m.documentText,m.attachment?.name)}));
 // Keep complete turns within the context budget.
 while(previous.length>=2&&previous.reduce((n,m)=>n+m.content.length,0)>48000)previous.splice(0,2);
 return [...previous,{role:'user' as const,content:withDocument(text,documentText,documentName)}];
}
export function generalChats(s:Store,u:User):GeneralChat[]{
 const actor=activeUser(s,u.id);
 return actor&&['学生端','教师端'].includes(actor.role)?s.personal[actor.id]?.generalChats||[]:[];
}
export function startPersonalAvatarChat(s:Store,u:User,avatarId:number){
 const actor=activeUser(s,u.id),avatar=s.personal[u.id]?.avatars.find(a=>a.id===avatarId);
 if(s.school||!actor||!avatar)return undefined;
 const existing=generalChats(s,u).find(chat=>chat.avatarId===avatarId&&!chat.archivedAt);
 if(existing)return {id:existing.id,store:s};
 const chat:GeneralChat={id:crypto.randomUUID(),title:avatar.name,avatarId,updatedAt:new Date().toISOString(),messages:[]};
 return {id:chat.id,store:{...s,personal:{...s.personal,[u.id]:{...s.personal[u.id],generalChats:[chat,...generalChats(s,u)]}}}};
}
export function generalRoute(s:Store,u:User,text:string,hasImage:boolean,preferredId?:number){
 const actor=activeUser(s,u.id),r=routingFor(s);
 if(!actor||!['学生端','教师端'].includes(actor.role)||r.restrictUsers&&!r.allowedUserIds.includes(u.id))return;
 const allowed=conversationModels(s,{userId:u.id},undefined,hasImage);
 const vision=hasImage?capabilityCandidates(s,r.capabilityRoutes,'vision')[0]?.id:undefined;
 const decision=smartDecision(s,r.smartRouting,{text,hasImage},{pinnedId:preferredId,fallbackId:r.scenes['通用对话']??r.defaultModelId,visionId:vision,requirePointRates:true,automatic:true});
 const model=allowed.find(m=>m.id===decision.modelId&&m.enabled&&(!hasImage||supportsVision(m)));
 if(!model||decision.error)return;
 const connection=modelConnection(model);
 if(!connection)return;
 return {model,connection,local:isLocalConnection(connection)};
}
export function completeGeneralTurn(s:Store,u:User,id:string|undefined,modelId:number,text:string,result:TokenResult,attachment?:ChatAttachment,preferredId?:number,authorization?:TokenAuthorization,documentText?:string,review?:{authorization:TokenAuthorization;result:TokenResult},reviewNote?:string,avatarId?:number){
 const route=generalRoute(s,u,text,!!attachment&&/\.(png|jpe?g|webp|gif|bmp)$/i.test(attachment.name),preferredId);
 if(!route||route.model.id!==modelId||contentBlocked(s,text,'对话输入'))return;
 const chats=generalChats(s,u),old=id?chats.find(c=>c.id===id):undefined;
 if(id&&(!old||old.archivedAt))return;
 const auth=authorization||authorizeToken(s,u,modelId,'通用对话','个人');
 if(!auth||auth.modelId!==modelId||auth.account!=='个人'||auth.scene!=='通用对话')return;
 let next=settleToken(s,u,auth,result);
 if(next===s)return;
 let answer=result,reviewUsageId:string|undefined;
 const primary=s.models.find(m=>m.id===modelId);
 if(review&&primary&&requestsIndependentReview(text)&&review.authorization.account==='个人'&&review.authorization.scene==='通用对话复核'&&
  conversationReviewModels(s,primary).some(m=>m.id===review.authorization.modelId)){
  const settled=settleToken(next,u,review.authorization,review.result);
  if(settled!==next){next=settled;answer=review.result;reviewUsageId=review.authorization.id}
  else reviewNote='独立复核结果未完成积分结算，已保留首次回答。';
 }
 const time=new Date().toISOString(),chat:GeneralChat={...old,avatarId:old?.avatarId??avatarId,id:old?.id||crypto.randomUUID(),title:old?.title||text.slice(0,36),updatedAt:time,
  messages:[...(old?.messages||[]),{id:crypto.randomUUID(),role:'user',text,attachment,documentText},{id:crypto.randomUUID(),role:'assistant',text:answer.text,usageId:auth.id,reviewUsageId,reviewNote}]};
 return {id:chat.id,store:{...next,personal:{...next.personal,[u.id]:{...next.personal[u.id],generalChats:[chat,...chats.filter(c=>c.id!==chat.id)]}}}};
}

export function appendGeneralLocalTurn(s:Store,u:User,id:string|undefined,text:string,answer:string,avatarId?:number,attachment?:ChatAttachment){
 if(s.school)return;
 const actor=activeUser(s,u.id),chats=generalChats(s,u),old=id?chats.find(c=>c.id===id):undefined;
 if(!actor||!['学生端','教师端'].includes(actor.role)||!text.trim()||!answer.trim()||id&&(!old||old.archivedAt||old.avatarId!==avatarId))return;
 const time=new Date().toISOString(),chat:GeneralChat={...old,id:old?.id||crypto.randomUUID(),title:old?.title||text.slice(0,36),avatarId:old?.avatarId??avatarId,updatedAt:time,
  messages:[...(old?.messages||[]),{id:crypto.randomUUID(),role:'user',text,attachment},{id:crypto.randomUUID(),role:'assistant',text:answer}]};
 return {id:chat.id,store:{...s,personal:{...s.personal,[u.id]:{...s.personal[u.id],generalChats:[chat,...chats.filter(c=>c.id!==chat.id)]}}}};
}
export function appendGeneralGeneratedImage(s:Store,u:User,id:string|undefined,text:string,attachment:ChatAttachment,avatarId?:number){
 const actor=activeUser(s,u.id),chats=generalChats(s,u),old=id?chats.find(c=>c.id===id):undefined;
 if(s.school||attachment.school||!actor||!['学生端','教师端'].includes(actor.role)||!text.trim()||contentBlocked(s,text,'对话输入')||id&&(!old||old.archivedAt))return;
 const chat:GeneralChat={id:old?.id||crypto.randomUUID(),title:old?.title||text.slice(0,36),avatarId:old?.avatarId??avatarId,updatedAt:new Date().toISOString(),messages:[...(old?.messages||[]),{id:crypto.randomUUID(),role:'user',text},{id:crypto.randomUUID(),role:'assistant',text:'图片已生成。',attachment}]};
 return {id:chat.id,store:{...s,personal:{...s.personal,[u.id]:{...s.personal[u.id],generalChats:[chat,...chats.filter(c=>c.id!==chat.id)]}}}};
}

export function updateGeneralChat(s:Store,u:User,id:string,change:{title?:string;archived?:boolean}):Store{
 const chats=generalChats(s,u),old=chats.find(c=>c.id===id);
 if(!old||change.title!==undefined&&(!change.title.trim()||change.title.trim().length>60))return s;
 const next={...old,...(change.title!==undefined?{title:change.title.trim()}:{}),
  ...(change.archived!==undefined?{archivedAt:change.archived?new Date().toISOString():undefined}:{})};
 return {...s,personal:{...s.personal,[u.id]:{...s.personal[u.id],generalChats:chats.map(c=>c.id===id?next:c)}}};
}

export function editGeneralAssistantMessage(s:Store,u:User,chatId:string,messageId:string,text:string):Store{
 const chats=generalChats(s,u),chat=chats.find(c=>c.id===chatId),value=text.trim();
 if(!chat||chat.archivedAt||!value||value.length>100000||contentBlocked(s,value,'对话输出'))return s;
 const message=chat.messages.find(m=>m.id===messageId&&m.role==='assistant');
 if(!message||message.text===value)return s;
 const updated={...chat,updatedAt:new Date().toISOString(),messages:chat.messages.map(m=>m.id===messageId?{...m,text:value}:m)};
 return {...s,personal:{...s.personal,[u.id]:{...s.personal[u.id],generalChats:chats.map(c=>c.id===chatId?updated:c)}}};
}
