import {canManageAdminPage} from './admin-roles.ts';
import {publicOutlineContent} from '../shared/studio-outline.mjs';
import {contentBlocked} from './content-safety.ts';
import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {artifactsFor,publicationContentForArtifact} from './learning-artifacts.ts';
import {reference} from './learning-summary.ts';
import {notesFor,noteSourceAllowed} from './learning-notes.ts';

export type CommunityWork={snapshotId?:string;sourceRevoked?:boolean;sourceType?:'学习产物'|'学习笔记'|'附件';sourceFileNames?:string[];serverManaged?:boolean;serverRevision?:number;publicationBlocked?:boolean;id:string;ownerId:string;sourceId:string;title:string;description:string;content:string;kind?:string;courseId?:number;status:'草稿'|'待审核'|'已公开'|'审核未通过'|'已撤回';updatedAt:string;reviewReason?:string;reviewedAt?:string;reviewerId?:string;history:{status:string;time:string;reason?:string}[]};
export type CommunityInteraction={id:string;workId:string;userId:string;kind:'收藏'|'评论';text?:string;time:string};
export type CommunityData={communityWorks?:CommunityWork[];communityInteractions?:CommunityInteraction[]};
const now=(previous?:string)=>new Date(Math.max(Date.now(),previous?(Date.parse(previous)||0)+1:0)).toISOString();
const communityAuthor=(s:Store,u:User)=>{const a=activeUser(s,u.id);return a&&['学生端','教师端'].includes(a.role)?a:undefined};
const works=(s:Store)=>s.communityWorks||[];
const interactions=(s:Store)=>s.communityInteractions||[];
const update=(s:Store,w:CommunityWork)=>({...s,communityWorks:works(s).map(x=>x.id===w.id?w:x)});
export function myCommunityWorks(s:Store,u:User){return communityAuthor(s,u)?works(s).filter(w=>w.ownerId===u.id):[]}
// A reviewer or visitor can recheck a specific publication without
// mounting the author's private task and artifact directories.
export const publicationSources=Symbol('publication sources');
type Sources=Map<string,Pick<Store['personal'][string],'learningArtifacts'|'studioTasks'>>;
export function communitySourceAvailable(s:Store&{[publicationSources]?:Sources},w:CommunityWork){
 const owner=activeUser(s,w.ownerId);
 if(!owner||!['学生端','教师端'].includes(owner.role))return false;
 if(w.sourceType==='附件')return !!w.content.trim();
 if(w.sourceType==='学习笔记')return notesFor(s,owner).some(n=>n.id===w.sourceId&&noteSourceAllowed(s,owner,n));
 const link=s[publicationSources]?.get(JSON.stringify([w.ownerId,w.sourceId]));
 const scoped=link?{...s,personal:{...s.personal,[owner.id]:{...s.personal[owner.id],...link}}}:s;
 return artifactsFor(scoped,owner).some(a=>a.id===w.sourceId);
}
export function communityPublishIssue(s:Store,w:CommunityWork):string|undefined{
 if(w.serverManaged)return w.publicationBlocked?'作品内容触发公开发布安全规则，请作者修改后重新提交。':undefined;
 if(!communitySourceAvailable(s,w))return '原学习产物或作者授权已失效，请重新选择有效产物。';
 if(contentBlocked(s,w.title+' '+w.description+' '+w.content,'公开发布'))return '作品内容触发公开发布安全规则，请作者修改后重新提交。';
}
export function guestPublicWorks(s:Store){
 return works(s).filter(w=>w.status==='已公开'&&!communityPublishIssue(s,w)).map(w=>{
  const content=publicOutlineContent(w.content,w.kind);
  return content===w.content?w:{...w,content};
 });
}
export function publicCommunityWorks(s:Store,u:User){return communityAuthor(s,u)?guestPublicWorks(s):[]}
export function saveCommunityWork(s:Store,u:User,input:{id?:string;sourceId:string;sourceType?:'学习产物'|'学习笔记'|'附件';sourceContent?:string;sourceFileNames?:string[];title:string;description:string}):Store{
 const actor=communityAuthor(s,u);if(!actor)return s;
 const old=works(s).find(w=>w.id===input.id&&w.ownerId===actor.id);
 if(input.id&&(!old||old.status==='待审核'||old.status==='已公开'))return s;
 const sourceType=input.sourceType||old?.sourceType||'学习产物';
 const title=input.title.trim(),description=input.description.trim();
 const artifact=sourceType==='学习产物'?artifactsFor(s,actor).find(a=>a.id===input.sourceId):undefined;
 // The grading index may still contain quiz questions but no explanations.
 if(artifact&&reference(artifact)&&!artifact.content)return s;
 const note=sourceType==='学习笔记'?notesFor(s,actor).find(n=>n.id===input.sourceId&&noteSourceAllowed(s,actor,n)):undefined;
 const content=sourceType==='附件'?input.sourceContent?.trim():artifact?publicationContentForArtifact(artifact):note?.content;
 const courseId=artifact?.courseId??note?.courseId;
 const source=artifact||note;
 if(!content||content.length>100000||sourceType!=='附件'&&!source||!input.sourceId||!title||title.length>80||!description||description.length>1000)return s;
 const w:CommunityWork={id:old?.id||crypto.randomUUID(),ownerId:actor.id,sourceId:input.sourceId,sourceType,sourceFileNames:sourceType==='附件'?(input.sourceFileNames||old?.sourceFileNames||[]):undefined,title,description,content,kind:artifact?.kind||(note?'学习笔记':'附件'),courseId, status:'草稿',updatedAt:now(old?.updatedAt),history:old?.history||[]};
 return {...s,communityWorks:old?works(s).map(x=>x.id===old.id?w:x):[w,...works(s)]};
}
export function changeCommunityWork(s:Store,u:User,id:string,action:'submit'|'withdraw',consent=false):Store{
 const w=myCommunityWorks(s,u).find(w=>w.id===id);if(!w)return s;
 if(action==='submit'&&communityPublishIssue(s,w))return s;
 if(action==='submit'&&(!consent||!['草稿','审核未通过','已撤回'].includes(w.status)||!communitySourceAvailable(s,w)))return s;
 if(action==='withdraw'&&!['待审核','已公开'].includes(w.status))return s;
 const status=action==='submit'?'待审核':'已撤回',time=now(w.updatedAt);
 return update(s,{...w,status,reviewReason:undefined,reviewedAt:undefined,reviewerId:undefined,updatedAt:time,history:[...w.history,{status,time}]});
}
export function deleteCommunityDraft(s:Store,u:User,id:string):Store{
 const w=myCommunityWorks(s,u).find(w=>w.id===id);
 if(!w||w.status!=='草稿'||w.history.length)return s;
 return {...s,communityWorks:works(s).filter(x=>x.id!==id)};
}
export function reviewCommunityWork(s:Store,u:User,id:string,approved:boolean,reason:string,expectedVersion?:string):Store{
 const actor=activeUser(s,u.id),w=works(s).find(w=>w.id===id);reason=reason.trim();
 if(!actor||!canManageAdminPage(s,actor,'内容审核')||!w||w.status!=='待审核'||expectedVersion!==undefined&&w.updatedAt!==expectedVersion||!reason||reason.length>1000||approved&&!!communityPublishIssue(s,w))return s;
 if(approved&&contentBlocked(s,w.title+' '+w.description+' '+w.content,'公开发布'))return s;
 const time=now(w.updatedAt),status=approved?'已公开':'审核未通过';
 return audit(update(s,{...w,status,reviewReason:reason,reviewedAt:time,reviewerId:actor.id,updatedAt:time,history:[...w.history,{status,time,reason}]}),actor,'作品公开审核 '+w.id+' '+status);
}
export function communityReviewQueue(s:Store,u:User){const a=activeUser(s,u.id);return a&&canManageAdminPage(s,a,'内容审核')?works(s).filter(w=>w.status!=='草稿'&&w.history.some(h=>h.status==='待审核')):[]}
export function communityActivity(s:Store,u:User,workId:string){
 if(!publicCommunityWorks(s,u).some(w=>w.id===workId))return {comments:[],saved:false};
 const rows=interactions(s).filter(i=>i.workId===workId);
 return {comments:rows.filter(i=>i.kind==='评论'),saved:rows.some(i=>i.kind==='收藏'&&i.userId===u.id)};
}
export function savedCommunityWorks(s:Store,u:User){
 const saved=new Set(interactions(s).filter(i=>i.kind==='收藏'&&i.userId===u.id).map(i=>i.workId));
 return publicCommunityWorks(s,u).filter(w=>saved.has(w.id));
}
export function interactCommunity(s:Store,u:User,id:string,kind:'收藏'|'评论',text=''):Store{
 if(!communityAuthor(s,u)||!publicCommunityWorks(s,u).some(w=>w.id===id))return s;
 const all=interactions(s),saved=all.find(i=>i.workId===id&&i.userId===u.id&&i.kind==='收藏');
 if(kind==='收藏'&&saved)return {...s,communityInteractions:all.filter(i=>i.id!==saved.id)};
 text=text.trim();if(kind==='评论'&&contentBlocked(s,text,'社区评论'))return s;
 if(kind==='评论'&&(!text||text.length>1000))return s;
 return {...s,communityInteractions:[{id:crypto.randomUUID(),workId:id,userId:u.id,kind,text:kind==='评论'?text:undefined,time:now()},...all]};
}
export function removeCommunityComment(s:Store,u:User,id:string):Store{
 const actor=communityAuthor(s,u),row=interactions(s).find(i=>i.id===id&&i.kind==='评论'&&i.userId===u.id);
 if(!actor||!row||!publicCommunityWorks(s,u).some(w=>w.id===row.workId))return s;
 return {...s,communityInteractions:interactions(s).filter(i=>i.id!==id)};
}
