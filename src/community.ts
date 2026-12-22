import {canManageAdminPage} from './admin-roles.ts';
import {contentBlocked} from './content-safety.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,isFull,audit} from './identity.ts';
import {artifactsFor} from './learning-artifacts.ts';

export type CommunityWork={snapshotId?:string;sourceRevoked?:boolean;serverManaged?:boolean;serverRevision?:number;publicationBlocked?:boolean;id:string;ownerId:string;sourceId:string;title:string;description:string;content:string;kind?:string;courseId?:number;classShared:boolean;status:'草稿'|'待审核'|'已公开'|'审核未通过'|'已撤回';updatedAt:string;reviewReason?:string;reviewedAt?:string;reviewerId?:string;history:{status:string;time:string;reason?:string}[]};
export type CommunityInteraction={id:string;workId:string;userId:string;kind:'收藏'|'评论';text?:string;time:string};
export type PeerReview={id:string;workId:string;courseId:number;reviewerId:string;teacherId:string;criteria:string;createdAt:string;score?:number;feedback?:string;submittedAt?:string;cancelledAt?:string};
export type CommunityData={communityWorks?:CommunityWork[];communityInteractions?:CommunityInteraction[];peerReviews?:PeerReview[]};
const now=(previous?:string)=>new Date(Math.max(Date.now(),previous?(Date.parse(previous)||0)+1:0)).toISOString();
const student=(s:Store,u:User)=>{const a=activeUser(s,u.id);return a?.role==='学生端'?a:undefined};
const works=(s:Store)=>s.communityWorks||[];
const interactions=(s:Store)=>s.communityInteractions||[];
const reviews=(s:Store)=>s.peerReviews||[];
const courseAllowed=(s:Store,u:User,id?:number)=>{const actor=activeUser(s,u.id);return !!actor&&id!==undefined&&courseIds(s,actor).includes(id)};
const update=(s:Store,w:CommunityWork)=>({...s,communityWorks:works(s).map(x=>x.id===w.id?w:x)});
export function myCommunityWorks(s:Store,u:User){return student(s,u)?works(s).filter(w=>w.ownerId===u.id):[]}
export function communitySourceAvailable(s:Store,w:CommunityWork){
 const owner=activeUser(s,w.ownerId);
 return owner?.role==='学生端'&&artifactsFor(s,owner).some(a=>a.id===w.sourceId);
}
export function communityPublishIssue(s:Store,w:CommunityWork):string|undefined{
 if(w.serverManaged)return w.publicationBlocked?'作品内容触发公开发布安全规则，请作者修改后重新提交。':undefined;
 if(!communitySourceAvailable(s,w))return '原学习产物或作者授权已失效，请重新选择有效产物。';
 if(contentBlocked(s,w.title+' '+w.description+' '+w.content,'公开发布'))return '作品内容触发公开发布安全规则，请作者修改后重新提交。';
}
export function guestPublicWorks(s:Store){
 return works(s).filter(w=>w.status==='已公开'&&!communityPublishIssue(s,w));
}
export function publicCommunityWorks(s:Store,u:User){return student(s,u)?works(s).filter(w=>w.status==='已公开'&&!communityPublishIssue(s,w)):[]}
export function saveCommunityWork(s:Store,u:User,input:{id?:string;sourceId:string;title:string;description:string;classShared:boolean}):Store{
 const actor=student(s,u);if(!actor)return s;
 const old=works(s).find(w=>w.id===input.id&&w.ownerId===actor.id);
 if(input.id&&(!old||old.status==='待审核'||old.status==='已公开'))return s;
 if(old&&reviews(s).some(r=>r.workId===old.id)&&(old.sourceId!==input.sourceId||old.title!==input.title.trim()||old.description!==input.description.trim()))return s;
 const source=artifactsFor(s,actor).find(a=>a.id===input.sourceId),title=input.title.trim(),description=input.description.trim();
 if(!source||!title||title.length>80||!description||description.length>1000||input.classShared&&!courseAllowed(s,actor,source.courseId))return s;
 const fixed=old&&reviews(s).some(r=>r.workId===old.id);
 const w:CommunityWork={id:old?.id||crypto.randomUUID(),ownerId:actor.id,sourceId:source.id,title,description,content:fixed?old.content:source.content,kind:fixed?old.kind:source.kind,courseId:source.courseId,classShared:input.classShared,status:'草稿',updatedAt:now(old?.updatedAt),history:old?.history||[]};
 return {...s,communityWorks:old?works(s).map(x=>x.id===old.id?w:x):[w,...works(s)]};
}
export function changeCommunityWork(s:Store,u:User,id:string,action:'submit'|'withdraw',consent=false):Store{
 const w=myCommunityWorks(s,u).find(w=>w.id===id);if(!w)return s;
 if(action==='submit'&&communityPublishIssue(s,w))return s;
 if(action==='submit'&&(!consent||!['草稿','审核未通过','已撤回'].includes(w.status)||!artifactsFor(s,u).some(a=>a.id===w.sourceId)))return s;
 if(action==='withdraw'&&!['待审核','已公开'].includes(w.status))return s;
 const status=action==='submit'?'待审核':'已撤回',time=now(w.updatedAt);
 return update(s,{...w,status,reviewReason:undefined,reviewedAt:undefined,reviewerId:undefined,updatedAt:time,history:[...w.history,{status,time}]});
}
export function deleteCommunityDraft(s:Store,u:User,id:string):Store{
 const w=myCommunityWorks(s,u).find(w=>w.id===id);
 if(!w||w.status!=='草稿'||w.history.length||reviews(s).some(r=>r.workId===id))return s;
 return {...s,communityWorks:works(s).filter(x=>x.id!==id)};
}
export function setClassSharing(s:Store,u:User,id:string,enabled:boolean):Store{
 const w=myCommunityWorks(s,u).find(w=>w.id===id);
 if(!w||w.classShared===enabled||enabled&&(!courseAllowed(s,u,w.courseId)||!communitySourceAvailable(s,w)))return s;
 return update(s,{...w,classShared:enabled,updatedAt:now(w.updatedAt)});
}
export function revokeClassSharing(s:Store,u:User,id:string):Store{
 return setClassSharing(s,u,id,false);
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
export function savedCommunityWorks(s:Store,u:User){return publicCommunityWorks(s,u).filter(w=>communityActivity(s,u,w.id).saved)}
export function interactCommunity(s:Store,u:User,id:string,kind:'收藏'|'评论',text=''):Store{
 if(!student(s,u)||!publicCommunityWorks(s,u).some(w=>w.id===id))return s;
 const all=interactions(s),saved=all.find(i=>i.workId===id&&i.userId===u.id&&i.kind==='收藏');
 if(kind==='收藏'&&saved)return {...s,communityInteractions:all.filter(i=>i.id!==saved.id)};
 text=text.trim();if(kind==='评论'&&contentBlocked(s,text,'社区评论'))return s;
 if(kind==='评论'&&(!text||text.length>1000))return s;
 return {...s,communityInteractions:[{id:crypto.randomUUID(),workId:id,userId:u.id,kind,text:kind==='评论'?text:undefined,time:now()},...all]};
}
export function removeCommunityComment(s:Store,u:User,id:string):Store{
 const actor=student(s,u),row=interactions(s).find(i=>i.id===id&&i.kind==='评论'&&i.userId===u.id);
 if(!actor||!row||!publicCommunityWorks(s,u).some(w=>w.id===row.workId))return s;
 return {...s,communityInteractions:interactions(s).filter(i=>i.id!==id)};
}
function classVisible(s:Store,w:CommunityWork){return w.classShared&&w.courseId!==undefined&&communitySourceAvailable(s,w)&&s.classes.some(c=>c.studentIds.includes(w.ownerId)&&s.courses.some(k=>k.id===w.courseId&&k.classId===c.id))}
export function teacherPeerWorks(s:Store,u:User){const a=activeUser(s,u.id);return a?.role==='教师端'?works(s).filter(w=>classVisible(s,w)&&courseAllowed(s,a,w.courseId)):[]}
export function assignPeerReview(s:Store,u:User,workId:string,reviewerId:string,criteria:string):Store{
 const a=activeUser(s,u.id),w=teacherPeerWorks(s,u).find(w=>w.id===workId);criteria=criteria.trim();
 const reviewer=activeUser(s,reviewerId);
 if(a?.role!=='教师端'||!w||!w.courseId||!reviewer||reviewer.role!=='学生端'||reviewer.id===w.ownerId||!courseAllowed(s,reviewer,w.courseId)||!criteria||criteria.length>1000||reviews(s).some(r=>r.workId===workId&&r.reviewerId===reviewerId&&!r.cancelledAt))return s;
 return audit({...s,peerReviews:[{id:crypto.randomUUID(),workId,courseId:w.courseId,reviewerId,teacherId:a.id,criteria,createdAt:now()},...reviews(s)]},a,'安排作品互评 '+workId);
}
export function visiblePeerReviews(s:Store,u:User){
 const a=activeUser(s,u.id);if(!a)return [];
 return reviews(s).flatMap(r=>{const w=works(s).find(w=>w.id===r.workId);if(r.cancelledAt||!w||!classVisible(s,w)||!courseAllowed(s,a,r.courseId))return [];
 const visible=a.role==='教师端'||a.role==='学生端'&&(r.reviewerId===a.id||w.ownerId===a.id&&!!r.submittedAt);
 return visible?[{...r,work:w}]:[]});
}
export function cancelPeerReview(s:Store,u:User,id:string):Store{
 const a=activeUser(s,u.id),r=visiblePeerReviews(s,u).find(r=>r.id===id);
 if(a?.role!=='教师端'||!r||r.submittedAt)return s;
 return audit({...s,peerReviews:reviews(s).map(x=>x.id===id?{...x,cancelledAt:now()}:x)},a,'取消作品互评 '+id);
}
export function submitPeerReview(s:Store,u:User,id:string,score:number,feedback:string):Store{
 const a=student(s,u),r=visiblePeerReviews(s,u).find(r=>r.id===id&&r.reviewerId===u.id);feedback=feedback.trim();
 if(!a||!r||r.submittedAt||!Number.isInteger(score)||score<1||score>100||!feedback||feedback.length>1000)return s;
 return {...s,peerReviews:reviews(s).map(x=>x.id===id?{...x,score,feedback,submittedAt:now()}:x)};
}
