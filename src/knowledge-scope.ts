import type {Store} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {isPersonalUser} from './personal-access.ts';
import {activeCourseAvatar} from './course-avatar-link.ts';
import {knowledgeSourceIssue} from './personal-knowledge.ts';
import {knowledgeBlocked} from './knowledge-policy.ts';
import {productKnowledgeOptions,grantedProductEntry} from './product-knowledge.ts';
import {trainingPublishIssue} from './training-commerce.ts';
import type {PersonalKnowledge} from './personal-knowledge.ts';
import {publicOfficialKnowledge} from './official-knowledge-browse.ts';

function viewer(store:Store,actorId?:string){
 const user=actorId&&activeUser(store,actorId);
 return {review:!!user&&canManageAdminPage(store,user,'商品管理'),courses:new Set(user?courseIds(store,user):[])};
}
function products(store:Store,owner:string,access:ReturnType<typeof viewer>){
 return (store.personal[owner]?.trainingProducts??[]).filter(p=>p.knowledgeGrants?.length&&(
  access.review&&['待审核','已发布','已下架'].includes(p.status)||
  p.status==='已发布'&&p.policy&&(p.policy.courseId===undefined||access.courses.has(p.policy.courseId))));
}

/** A classroom mount grants only its own authorized learners. Marketplace
 * visibility neither establishes nor expands this classroom authority. */
export function courseKnowledgeMounts(store:Store,actorId?:string){
 const actor=actorId&&activeUser(store,actorId);
 if(!actor||actor.role!=='学生端')return [];
 return courseIds(store,actor).flatMap(courseId=>{
  const link=activeCourseAvatar(store,courseId),avatar=link&&store.personal[link.ownerId]?.avatars.find(a=>a.id===link.avatarId);
  return link&&avatar?[{owner:link.ownerId,avatarId:avatar.id,courseId,baseIds:avatar.knowledgeIds}]:[];
 });
}
// First pass on the cold root. These links permit reading candidate headers,
// never the body. Revalidate mounts, course evidence and versions below.
export function knowledgeLinks(store:Store,actorId?:string){
 const access=viewer(store,actorId);
 return Object.keys(store.personal).filter(owner=>owner!==actorId).flatMap(owner=>
  products(store,owner,access).flatMap(p=>p.knowledgeGrants!.filter(g=>!g.baseId.startsWith('official:'))
   .map(({baseId,entryId})=>({owner,baseId,entryId}))));
}

export function scopedKnowledgeBases(store:Store,actorId:string|undefined,ownerId:string):PersonalKnowledge[]{
 const owner=activeUser(store,ownerId),bases=store.personal[ownerId]?.knowledgeBases??[];
 if(!isPersonalUser(owner))return [];
 if(ownerId===actorId)return bases;
 const access=viewer(store,actorId),visible=new Map<string,Set<string>>();
 for(const mount of courseKnowledgeMounts(store,actorId)){
  if(mount.owner!==ownerId)continue;
  for(const base of bases){
   if(!(mount.baseIds?mount.baseIds.includes(base.id):base.avatarId===mount.avatarId))continue;
   for(const entry of base.entries){
    if(!entry.enabled||entry.targetAvatarId!==undefined&&entry.targetAvatarId!==mount.avatarId||
       entry.courseId!==undefined&&entry.courseId!==mount.courseId||knowledgeSourceIssue(store,owner,entry))continue;
    if(!visible.has(base.id))visible.set(base.id,new Set());
    visible.get(base.id)!.add(entry.id);
   }
  }
 }
 for(const p of products(store,ownerId,access)){
  if(!access.review&&trainingPublishIssue(store,owner,p,true))continue;
  for(const option of productKnowledgeOptions(store,owner,p)){
   const {baseId,entryId,entry}=option;
   if(baseId.startsWith('official:')||!grantedProductEntry(p.knowledgeGrants!,option))continue;
   if(!access.review&&p.policy?.courseId===undefined&&knowledgeBlocked(store,entry,true))continue;
   if(!visible.has(baseId))visible.set(baseId,new Set());
   visible.get(baseId)!.add(entryId);
  }
 }
 return bases.flatMap(b=>{
  const grants=visible.get(b.id);
  return grants?[{...b,intro:'',knowledgeModel:undefined,entries:b.entries.filter(e=>grants.has(e.id))}]:[];
 });
}

export function scopedOfficialKnowledge(store:Store,actorId?:string){
 const actor=actorId&&activeUser(store,actorId);
 const bases=store.officialKnowledge??[];
 if(actor&&canManageAdminPage(store,actor,'知识库治理'))return bases;
 const visible=new Map(publicOfficialKnowledge(store).map(b=>[b.id,new Set(b.entries.map(e=>e.id))]));
 return bases.flatMap(b=>{
  const ids=visible.get(b.id);
  return ids?[{...b,entries:b.entries.filter(e=>ids.has(e.id))}]:[];
 });
}
