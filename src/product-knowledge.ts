import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {knowledgeFor,knowledgeAvatarIds,knowledgeSourceIssue,knowledgeSegments} from './personal-knowledge.ts';
import type {TrainingProduct} from './training-commerce.ts';
import {isPersonalUser} from './personal-access.ts';
import {contentBlocked} from './content-safety.ts';

export type ProductKnowledgeGrant={baseId:string;entryId:string;updatedAt:string;publicReleaseConfirmedAt?:string};
type ProductScope=Pick<TrainingProduct,'avatarId'|'policy'|'knowledgeGrants'>;

/** Bases explicitly granted to a public service resolve current enabled entries on every turn. */
export function productKnowledgeBaseOptions(s:Store,u:User,p:ProductScope){
 const actor=activeUser(s,u.id),avatar=actor&&s.personal[actor.id]?.avatars.find(a=>a.id===p.avatarId);
 if(!actor||!isPersonalUser(actor)||!avatar)return [];
 const personal=knowledgeFor(s,actor).filter(base=>knowledgeAvatarIds(s,actor,base.id).includes(avatar.id)).map(base=>({id:base.id,name:base.name,kind:'个人知识库' as const}));
 const official=(s.officialKnowledge||[]).filter(base=>avatar.officialKnowledgeIds?.includes(base.id)).map(base=>({id:'official:'+base.id,name:base.name,kind:base.enabled&&base.visibility==='公开使用'?'官方知识库':'不可用于公开服务' as const}));
 return [...personal,...official];
}

/** A teacher may request public review of an authorized source course document. */
export function productPublicReleaseOptions(s:Store,u:User,p:ProductScope){
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端'||p.policy?.courseId!==undefined||!p.avatarId)return [];
 const courses=new Set(courseIds(s,actor));
 return knowledgeFor(s,actor).filter(b=>knowledgeAvatarIds(s,actor,b.id).includes(p.avatarId)).flatMap(b=>
  b.entries.filter(e=>e.enabled&&e.sourceType==='课程资料'&&e.courseId!==undefined&&courses.has(e.courseId)&&
   (e.targetAvatarId===undefined||e.targetAvatarId===p.avatarId)&&!knowledgeSourceIssue(s,actor,e)&&
   e.sourceMaterials.length>0&&e.sourceMaterials.every(m=>!!e.sourceVersions?.[m]&&s.courses.find(c=>c.id===e.courseId)?.materialAssets?.[m]?.id===e.sourceVersions?.[m]))
   .map(e=>({baseId:b.id,entryId:e.id,updatedAt:e.updatedAt,baseName:b.name,entry:e})));
}
/** Only explicitly selected, mounted, current and scope-compatible entries may leave the private workspace. */
export function productKnowledgeOptions(s:Store,u:User,p:ProductScope){
 const actor=activeUser(s,u.id);if(!isPersonalUser(actor)||!p.avatarId)return [];
 const courseId=p.policy?.courseId;
 const personal=knowledgeFor(s,actor).filter(b=>knowledgeAvatarIds(s,actor,b.id).includes(p.avatarId)).flatMap(b=>
  b.entries.filter(e=>e.enabled&&!knowledgeSourceIssue(s,actor,e)&&
   (e.targetAvatarId===undefined||e.targetAvatarId===p.avatarId)&&
   (e.courseId===undefined&&!e.courseName||courseId!==undefined&&e.courseId===courseId))
   .map(e=>({baseId:b.id,entryId:e.id,updatedAt:e.updatedAt,baseName:b.name,entry:e})));
 const avatar=s.personal[actor.id]?.avatars.find(a=>a.id===p.avatarId);
 const official=(s.officialKnowledge||[]).filter(b=>b.enabled&&b.visibility==='公开使用'&&avatar?.officialKnowledgeIds?.includes(b.id)).flatMap(b=>b.entries.filter(e=>e.enabled).map(e=>({
  baseId:'official:'+b.id,entryId:e.id,updatedAt:e.updatedAt,baseName:b.name,
  entry:{id:e.id,title:e.title,content:e.content,sourceType:'手工文本' as const,sourceMaterials:[],enabled:e.enabled,createdAt:e.createdAt,updatedAt:e.updatedAt,sections:e.sections,asset:e.asset}
 })));
 const released=productPublicReleaseOptions(s,actor,p).filter(o=>p.knowledgeGrants?.some(g=>g.baseId===o.baseId&&g.entryId===o.entryId&&g.updatedAt===o.updatedAt&&!!g.publicReleaseConfirmedAt&&Number.isFinite(Date.parse(g.publicReleaseConfirmedAt))));
 return [...personal,...official,...released];
}
/** Explain mounted libraries even when none of their entries can be published here. */
export function productMountedKnowledge(s:Store,u:User,p:ProductScope){
 const actor=activeUser(s,u.id),avatar=actor&&s.personal[actor.id]?.avatars.find(a=>a.id===p.avatarId);
 if(!actor||!isPersonalUser(actor)||!avatar)return [];
 const options=productKnowledgeOptions(s,actor,p);
 const personal=knowledgeFor(s,actor).filter(b=>knowledgeAvatarIds(s,actor,b.id).includes(avatar.id)).map(b=>({
  id:b.id,name:b.name,reason:!b.entries.length?'尚未添加资料':!b.entries.some(e=>e.enabled)?'资料均已停用':
   b.entries.some(e=>e.enabled&&!!knowledgeSourceIssue(s,actor,e))?'部分资料的来源授权已失效或待核实':
   '资料受课程或分身范围限制'
 }));
 const official=(s.officialKnowledge||[]).filter(b=>avatar.officialKnowledgeIds?.includes(b.id)).map(b=>({
  id:'official:'+b.id,name:b.name,reason:!b.enabled?'知识库已停用':b.visibility!=='公开使用'?'仅限内部使用':
   !b.entries.length?'尚未添加资料':'资料均已停用'
 }));
 return [...personal,...official].map(b=>{const count=options.filter(o=>o.baseId===b.id).length;
  return {id:b.id,name:b.name,count,reason:count?'':b.reason};
 });
}
export function productKnowledgeIssue(s:Store,u:User,p:ProductScope){
 const grants=p.knowledgeGrants||[];
 if(!Array.isArray(grants))return '知识库授权格式无效。';
 if(!grants.length)return;
 const options=productKnowledgeOptions(s,u,p),baseOptions=productKnowledgeBaseOptions(s,u,p),seen=new Set<string>();
 for(const g of grants){
  if(!g||typeof g.baseId!=='string'||typeof g.entryId!=='string'||typeof g.updatedAt!=='string')return '知识库授权格式无效。';
  const key=g.baseId+':'+g.entryId;if(seen.has(key))return '知识库授权重复。';seen.add(key);
  if(g.entryId==='*'&&!baseOptions.some(base=>base.id===g.baseId&&base.kind!=='不可用于公开服务'))return '整库授权已失效或超出分身范围，请重新选择。';
  // Ordinary mounted knowledge follows the current entry version. Public course releases
  // remain version-specific and need a fresh explicit release confirmation after edits.
  if(g.entryId!=='*'){
   const matching=options.find(o=>o.baseId===g.baseId&&o.entryId===g.entryId);
   if(!matching||matching.updatedAt!==g.updatedAt)return g.publicReleaseConfirmedAt?'公开课程资料已更新或失效，请重新申请公开授权或移除该条目。':'所选知识资料已变更、停用或超出授权范围，请重新选择。';
   if(matching.entry.sourceType==='课程资料'&&(!g.publicReleaseConfirmedAt||!Number.isFinite(Date.parse(g.publicReleaseConfirmedAt))))return '公开课程资料尚未完成审核确认。';
  }
 }
}
function terms(text:string){
 const normalized=text.normalize('NFKC').toLowerCase();
 const words=normalized.match(/[a-z0-9_]{2,}|[\p{Script=Han}]+/gu)||[];
 const result=new Set<string>();
 for(const word of words){
  if(/^[\p{Script=Han}]+$/u.test(word)){for(let i=0;i<word.length-1;i++)result.add(word.slice(i,i+2))}
  else result.add(word);
 }
 return [...result].slice(0,100);
}
export function productKnowledgeMatches(s:Store,ownerId:string,p:ProductScope,query:string){
 const owner=activeUser(s,ownerId),grants=p.knowledgeGrants||[];
 if(!isPersonalUser(owner)||!grants.length)return [];
 const normalizeTitle=(value:string)=>value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
 const exactQuery=normalizeTitle(query);
 const needles=terms(query);if(!needles.length)return [];
 const options=productKnowledgeOptions(s,owner,p);
 const matches=options.filter(o=>{
  const currentGrants=grants.filter(g=>g.baseId===o.baseId&&g.entryId===o.entryId);
  const baseGranted=grants.some(g=>g.baseId===o.baseId&&g.entryId==='*')&&o.entry.sourceType!=='课程资料'&&!contentBlocked(s,o.entry.content,'公开发布');
  const itemGranted=currentGrants.some(g=>g.updatedAt===o.updatedAt);
  return itemGranted||baseGranted;
 })
  .flatMap(o=>knowledgeSegments(o.entry).map(segment=>{
   const text=segment.text.toLowerCase(),title=o.entry.title.toLowerCase();
   const score=needles.reduce((n,t)=>n+(text.includes(t)?1:0)+(title.includes(t)?2:0),0);
   return {score,text:segment.text.slice(0,800),label:o.entry.title+' · '+segment.label,title:o.entry.title,
   exactTitle:!!exactQuery&&normalizeTitle(o.entry.title)===exactQuery,version:o.updatedAt};
  })).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
 const exactTitleMatches=matches.filter(x=>x.exactTitle);
 return (exactTitleMatches.length?exactTitleMatches:matches).slice(0,3);
}
