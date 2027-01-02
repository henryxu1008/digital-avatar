import {directoryState} from './directory-state.ts';
import {withChatEvidence} from './chat-references.ts';
import {isPersonalUser} from './personal-access.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,emptyPersonal,audit,visibleCourseChats} from './identity.ts';
import {notesFor,noteSourceAllowed} from './learning-notes.ts';
import {artifactsFor} from './learning-artifacts.ts';
import {reference,textId} from './learning-summary.ts';
import type {MaterialAsset,DocumentSection} from './course-file-meta.ts';
export function withoutKnowledgeRef<T extends {id:string}>(row:T):T{
 const copy={...row} as T&{__learningRef?:unknown};delete copy.__learningRef;return copy;
}
function digest(item:{content:string}){
 const ref=reference(item);
 return ref?ref.trimmed??ref.text:textId(item.content.trim());
}
export function matchesEntryText(entry:KnowledgeEntry,text:string){
 return reference(entry)?digest(entry)===textId(text.trim()):entry.content===text;
}
export function segmentCount(entry:KnowledgeEntry){
 return reference(entry)?.sections??knowledgeSegments(entry).length;
}
export type KnowledgeSourceType='手工文本'|'学习笔记'|'学习产物'|'上传文件'|'课程资料';
export type KnowledgeEntry={id:string;title:string;content:string;sourceType:KnowledgeSourceType;sourceId?:string;courseId?:number;courseName?:string;sourceMaterials:string[];sourceVersions?:Record<string,string>;sourceChatTime?:number;targetAvatarId?:number;sourceVersion?:string;enabled:boolean;createdAt:string;updatedAt:string;createdBy?:string;updatedBy?:string;asset?:MaterialAsset;fileType?:string;size?:number;originalSha256?:string;sections?:{label:string;text:string}[];hitCount?:number;indexLimited?:boolean};
export type PersonalKnowledge={id:string;avatarId?:number;name:string;intro:string;entries:KnowledgeEntry[];createdAt:string;updatedAt:string;indexRebuiltAt?:string;knowledgeModel?:import('./knowledge-model.ts').KnowledgeModel};
export function knowledgeFor(s:Store,u:User):PersonalKnowledge[]{const actor=activeUser(s,u.id);return isPersonalUser(actor)?s.personal[actor.id]?.knowledgeBases||[]:[]}
function own(s:Store,u:User){const actor=activeUser(s,u.id);return isPersonalUser(actor)?(s.personal[actor.id]||emptyPersonal()):undefined}
function write(s:Store,u:User,bases:PersonalKnowledge[]):Store{const p=own(s,u);return p?{...s,personal:{...s.personal,[u.id]:{...p,knowledgeBases:bases}}}:s}
export function knowledgeAvatarIds(s:Store,u:User,id:string){if(!knowledgeFor(s,u).some(k=>k.id===id))return [];const k=knowledgeFor(s,u).find(k=>k.id===id)!;return (own(s,u)?.avatars||[]).filter(a=>a.knowledgeIds===undefined?k.avatarId===a.id:a.knowledgeIds.includes(id)).map(a=>a.id)}
export function knowledgeNameIssue(s:Store,u:User,name:string,id?:string){
 const normalized=name.normalize('NFKC').trim().toLocaleLowerCase();
 if(!normalized)return '请填写知识库名称。';
 if(name.trim().length>80)return '知识库名称最多 80 字。';
 if(knowledgeFor(s,u).some(k=>k.id!==id&&k.name.normalize('NFKC').trim().toLocaleLowerCase()===normalized))return '已有同名知识库，请更换名称。';
}
export function saveKnowledge(s:Store,u:User,input:{id?:string;name:string;intro:string}):Store{
 const p=own(s,u),all=knowledgeFor(s,u),old=all.find(k=>k.id===input.id),name=input.name.trim(),intro=input.intro.trim();
 if(!p||input.id&&!old||knowledgeNameIssue(s,u,name,input.id)||intro.length>500)return s;
 if(old&&old.name===name&&old.intro===intro)return s;
 const now=new Date().toISOString(),item:PersonalKnowledge={...old,id:old?.id||crypto.randomUUID(),name,intro,entries:old?.entries||[],createdAt:old?.createdAt||now,updatedAt:now};
 return audit(write(s,u,old?all.map(k=>k.id===item.id?item:k):[item,...all]),u,(old?'编辑':'创建')+'知识库 '+name);
}
export function removeKnowledge(s:Store,u:User,id:string):Store{
 const all=knowledgeFor(s,u),p=own(s,u),k=all.find(k=>k.id===id);if(!p||!k)return s;
 const next=write(s,u,all.filter(k=>k.id!==id));return audit({...next,personal:{...next.personal,[u.id]:{...next.personal[u.id],avatars:p.avatars.map(a=>a.knowledgeIds?{...a,knowledgeIds:a.knowledgeIds.filter(x=>x!==id)}:a)}}},u,'删除知识库 '+k.name);
}
export function knowledgeSourceIssue(s:Store,u:User,e:{courseId?:number;courseName?:string;sourceMaterials:string[];sourceVersions?:Record<string,string>;sourceChatTime?:number}):''|'授权失效'|'来源版本待核实'{
 if(!activeUser(s,u.id))return '授权失效';
 if(e.courseId===undefined&&!e.courseName)return e.sourceMaterials.length||e.sourceChatTime!==undefined?'来源版本待核实':'';
 const ids=courseIds(s,u),c=s.courses.find(c=>ids.includes(c.id)&&(e.courseId!==undefined?c.id===e.courseId:c.name===e.courseName));if(!c)return '授权失效';
 if(e.sourceChatTime!==undefined&&!visibleCourseChats(withChatEvidence(s,u.id),u,c.id).some(m=>m.time===e.sourceChatTime))return '授权失效';
 if(e.sourceMaterials.some(m=>!c.materials.includes(m)||!!e.sourceVersions?.[m]&&c.materialAssets?.[m]?.id!==e.sourceVersions[m]))return '授权失效';
 return e.sourceMaterials.some(m=>!!c.materialAssets?.[m]&&!e.sourceVersions?.[m])?'来源版本待核实':'';
}
export function courseKnowledgeSourceAllowed(s:Store,teacher:User,entry:KnowledgeEntry,courseId:number){
 if(knowledgeSourceIssue(s,teacher,entry))return false;
 if(entry.courseId!==undefined)return entry.courseId===courseId;
 if(!entry.courseName)return true;
 const course=s.courses.find(c=>c.id===courseId);
 if(!course||course.name!==entry.courseName)return false;
 const projection=directoryState(s);
 if(projection?.partial&&projection.viewerId!==teacher.id)
  return !!projection.legacyCourseNameUnique?.has(JSON.stringify([teacher.id,courseId]));
 const allowed=new Set(courseIds(s,teacher)),matches=s.courses.filter(c=>allowed.has(c.id)&&c.name===entry.courseName);
 return matches.length===1&&matches[0].id===courseId;
}
function sourceAllowed(s:Store,u:User,e:Parameters<typeof knowledgeSourceIssue>[2]){return !knowledgeSourceIssue(s,u,e)}
export function knowledgeEntryAllowed(s:Store,u:User,id:string,eid:string){const e=knowledgeFor(s,u).find(k=>k.id===id)?.entries.find(e=>e.id===eid);return !!e&&sourceAllowed(s,u,e)}
export function knowledgeSourceChoices(s:Store,u:User){
 const items=artifactsFor(s,u),notes=new Map(notesFor(s,u).filter(n=>noteSourceAllowed(s,u,n)&&(!s.school||n.origin!=='Studio')).map(n=>[n.id,n]));
 const sources=[...[...notes.values()].map(n=>({sourceType:'学习笔记' as const,sourceId:n.id,title:n.title,content:n.content,courseId:n.courseId,courseName:n.courseName,sourceMaterials:n.sourceMaterials||(n.material?[n.material]:[]),sourceVersions:n.sourceVersions,sourceChatTime:n.chatSnapshot?.time,sourceVersion:n.updatedAt})),...items.map(a=>({sourceType:'学习产物' as const,sourceId:a.id,title:a.title,content:a.content,courseId:a.courseId,courseName:a.courseName,sourceMaterials:a.materials,sourceVersions:a.sourceVersions,sourceVersion:a.createdAt}))].filter(e=>sourceAllowed(s,u,e));
 // Keep the reader's handles separate from the snapshots copied to a knowledge base.
 const artifacts=new Map(items.map(a=>[a.id,a]));
 const identify=(source:typeof sources[number])=>source.sourceType==='学习产物'?artifacts.get(source.sourceId):notes.get(source.sourceId);
 const matches=(source:typeof sources[number],target:string|KnowledgeEntry)=>{
  const row=identify(source);
  return !!row&&digest(row)===(typeof target==='string'?textId(target.trim()):digest(target));
 };
 function existing(entries:KnowledgeEntry[]){
  const keys=new Set(entries.filter(e=>e.targetAvatarId===undefined&&(e.sourceType==='学习笔记'||e.sourceType==='学习产物'))
   .map(e=>JSON.stringify([e.sourceType,e.sourceId,e.title,digest(e)])));
  return (source:typeof sources[number])=>keys.has(JSON.stringify([source.sourceType,source.sourceId,source.title.trim(),digest(identify(source)!)]));
 }
 return {sources,artifacts,notes,matches,existing};
}
export function knowledgeSources(s:Store,u:User){
 return knowledgeSourceChoices(s,u).sources;
}
export function knowledgeCourseSources(s:Store,u:User){return courseIds(s,u).flatMap(id=>{const c=s.courses.find(c=>c.id===id);return c?c.materials.flatMap(name=>{const asset=c.materialAssets?.[name];return asset?[{courseId:id,courseName:c.name,name,asset}]:[]}):[]})}
/** Collapse a shared file across authorized classes while retaining its course provenance. */
export function knowledgeCourseChoices(s:Store,u:User){
 const groups=new Map<string,ReturnType<typeof knowledgeCourseSources>[number]&{key:string;courseIds:number[];classNames:string[]}>();
 for(const source of knowledgeCourseSources(s,u)){
  const course=s.courses.find(c=>c.id===source.courseId),cls=s.classes.find(c=>c.id===course?.classId);
  const shared=course?.courseGroupId&&course.sharedMaterialNames?.includes(source.name);
  const key=JSON.stringify(shared?['shared',course.courseGroupId,source.asset.id,source.name]:['course',source.courseId,source.asset.id,source.name]);
  const existing=groups.get(key);
  if(existing){existing.courseIds.push(source.courseId);if(cls)existing.classNames.push(cls.name)}
  else groups.set(key,{...source,key,courseIds:[source.courseId],classNames:cls?[cls.name]:[]});
 }
 return [...groups.values()];
}
function changeEntries(s:Store,u:User,id:string,fn:(k:PersonalKnowledge)=>KnowledgeEntry[]|null):Store{
 const p=own(s,u),all=knowledgeFor(s,u),k=all.find(x=>x.id===id);if(!p||!k)return s;
 const entries=fn(k);if(!entries)return s;return write(s,u,all.map(x=>x.id===id?{...x,entries,updatedAt:new Date().toISOString()}:x));
}
export function splitKnowledgeSections(sections:Pick<DocumentSection,'label'|'text'>[]){return sections.flatMap(s=>{const text=s.text.trim();return Array.from({length:Math.ceil(text.length/800)},(_,i)=>({label:s.label+' · 段 '+(i+1),text:text.slice(i*800,(i+1)*800)}))})}
// Formal deduplication compares only the current actor's own raw uploads in
// the current library, using the server's verified original digest. The
// committing transaction rechecks it independently of the browser.
export function duplicateKnowledgeUpload(s:Store,u:User,id:string,sha256:string){
 if(!/^[a-f0-9]{64}$/.test(sha256))return false;
 const base=knowledgeFor(s,u).find(k=>k.id===id);
 if(!base)return false;
 if(s.school){
  const library=s.schoolAssets?.libraries.find(l=>l.libraryId===id&&l.enabled&&l.canEdit&&l.scope==='personal');
  if(s.school.userId!==u.id||!library)return false;
  return !!s.schoolAssets?.resources.some(r=>r.kind==='knowledge'&&r.canEdit&&!r.archived&&r.library?.libraryId===id&&r.library.revision===library.revision&&
   r.privateMeta?.kind==='knowledge'&&r.privateMeta.source==='上传文件'&&!r.privateMeta.courseId&&
   !r.privateMeta.sourceId&&!r.privateMeta.material&&r.file?.purpose==='knowledge'&&r.file.sha256===sha256&&base.entries.some(e=>e.id===r.resourceId));
 }
 return base.entries.some(e=>e.sourceType==='上传文件'&&e.originalSha256===sha256&&!knowledgeSourceIssue(s,u,e));
}
function add(s:Store,u:User,id:string,source:Omit<KnowledgeEntry,'id'|'enabled'|'createdAt'|'updatedAt'|'createdBy'|'updatedBy'|'hitCount'>):Store{
 const title=source.title.trim(),content=source.content.trim();
 // An uploaded school PDF may have no text layer. Keep its original only;
 // the server parser decides whether it can be indexed. Never invent a body.
 const originalOnly=s.school?.userId===u.id&&source.sourceType==='上传文件'&&source.asset?.kind==='pdf'&&source.courseId===undefined&&source.sections?.length===0&&!!source.originalSha256&&/^[a-f0-9]{64}$/.test(source.originalSha256);
 if(!title||title.length>200||(!content&&!originalOnly)||content.length>100000||!sourceAllowed(s,u,source))return s;
 const next=changeEntries(s,u,id,k=>{const byOriginal=source.sourceType==='上传文件'&&(!!s.school||!!source.originalSha256);
  if(byOriginal?!!source.originalSha256&&duplicateKnowledgeUpload(s,u,id,source.originalSha256):k.entries.some(e=>e.sourceType===source.sourceType&&(source.sourceType==='上传文件'||e.sourceId===source.sourceId)&&e.title===title&&matchesEntryText(e,content)&&e.targetAvatarId===source.targetAvatarId))return null;const now=new Date().toISOString();return [{...source,id:crypto.randomUUID(),title,content,enabled:true,createdAt:now,updatedAt:now,createdBy:u.id,updatedBy:u.id,hitCount:0,sections:source.sections||splitKnowledgeSections([{label:'正文',text:content}])},...k.entries]});
 return next===s?s:audit(next,u,'知识库添加资料 '+title);
}
export function addKnowledgeEntry(s:Store,u:User,id:string,input:{sourceType:KnowledgeSourceType;sourceId?:string;title?:string;content?:string}):Store{
 const source=input.sourceType==='手工文本'?{sourceType:'手工文本' as const,title:input.title||'',content:input.content||'',sourceMaterials:[]}:knowledgeSources(s,u).find(x=>x.sourceType===input.sourceType&&x.sourceId===input.sourceId);
 if(!source)return s;return add(s,u,id,source);
}
/** An explicit note grant is limited to its selected avatar, even if the base is shared later. */
export function addNoteToAvatarKnowledge(s:Store,u:User,baseId:string,noteId:string,avatarId:number):Store{
 const note=notesFor(s,u).find(n=>n.id===noteId);
 if(!note||note.chatSnapshot?.teachingResult||reference(note)?.teachingResult)return s;
 const ids=knowledgeAvatarIds(s,u,baseId);if(ids.length!==1||ids[0]!==avatarId)return s;
 const source=knowledgeSources(s,u).find(x=>x.sourceType==='学习笔记'&&x.sourceId===noteId);if(!source)return s;
 return add(s,u,baseId,{...source,targetAvatarId:avatarId});
}
export function addKnowledgeDocument(s:Store,u:User,id:string,input:{title:string;sections:Pick<DocumentSection,'label'|'text'>[];asset?:MaterialAsset;size:number;fileType:string;originalSha256?:string;courseId?:number;material?:string;indexLimited?:boolean}):Store{
 const source=input.courseId===undefined?undefined:knowledgeCourseSources(s,u).find(x=>x.courseId===input.courseId&&x.name===input.material&&x.asset.id===input.asset?.id);
 if(input.courseId!==undefined&&!source||!Number.isFinite(input.size)||input.size<1||input.size>25*1024*1024)return s;
 const sections=splitKnowledgeSections(input.sections),content=sections.map(s=>s.text).join('\n');
 return add(s,u,id,{title:input.title,content,sourceType:source?'课程资料':'上传文件',sourceId:input.asset?.id,courseId:source?.courseId,courseName:source?.courseName,sourceMaterials:source?[source.name]:[],sourceVersions:source?{[source.name]:source.asset.id}:undefined,sourceVersion:input.asset?.publishedAt,asset:input.asset,size:input.size,fileType:input.fileType,originalSha256:source?undefined:input.originalSha256,sections,indexLimited:input.indexLimited});
}
export function setKnowledgeEntryEnabled(s:Store,u:User,id:string,eid:string,enabled:boolean):Store{
 if(enabled&&!knowledgeEntryAllowed(s,u,id,eid))return s;const next=changeEntries(s,u,id,k=>k.entries.some(e=>e.id===eid&&e.enabled!==enabled)?k.entries.map(e=>e.id===eid?{...e,enabled,updatedAt:new Date(Math.max(Date.now(),(Date.parse(e.updatedAt)||0)+1)).toISOString(),updatedBy:u.id}:e):null);return next===s?s:audit(next,u,(enabled?'启用':'停用')+'知识库资料 '+eid)
}
export function removeKnowledgeEntry(s:Store,u:User,id:string,eid:string):Store{
 const next=changeEntries(s,u,id,k=>k.entries.some(e=>e.id===eid)?k.entries.filter(e=>e.id!==eid):null);return next===s?s:audit(next,u,'删除知识库资料 '+eid)
}
export function updateKnowledgeText(s:Store,u:User,id:string,eid:string,input:{title:string;content:string;updatedAt:string}):Store{
 const title=input.title.trim(),content=input.content.trim();
 if(!title||title.length>200||!content||content.length>100000)return s;
 const next=changeEntries(s,u,id,k=>{
  const old=k.entries.find(e=>e.id===eid);
  if(!old||old.sourceType!=='手工文本'||old.updatedAt!==input.updatedAt||old.title===title&&matchesEntryText(old,content)||
   k.entries.some(e=>e.id!==eid&&e.sourceType==='手工文本'&&e.title===title&&matchesEntryText(e,content)))return null;
  const updatedAt=new Date(Math.max(Date.now(),(Date.parse(old.updatedAt)||0)+1)).toISOString();
  return k.entries.map(e=>e.id===eid?{...withoutKnowledgeRef(e),title,content,sections:splitKnowledgeSections([{label:'正文',text:content}]),updatedAt,updatedBy:u.id}:e);
 });
 return next===s?s:audit(next,u,'编辑知识库资料 '+title);
}
/** Resolve the current authorized source without exposing its content to other users. */
export function knowledgeRefreshSource(s:Store,u:User,id:string,eid:string){
 const entry=knowledgeFor(s,u).find(k=>k.id===id)?.entries.find(e=>e.id===eid);
 if(!entry)return undefined;
 if(entry.sourceType==='课程资料'){
  const source=knowledgeCourseSources(s,u).find(c=>c.courseId===entry.courseId&&c.name===entry.sourceMaterials[0]);
  if(!source||entry.sourceVersions?.[source.name]===source.asset.id)return undefined;
  return {kind:'course' as const,source};
 }
 if(entry.sourceType==='学习笔记'||entry.sourceType==='学习产物'){
  const {sources,matches}=knowledgeSourceChoices(s,u);
  const source=sources.find(x=>x.sourceType===entry.sourceType&&x.sourceId===entry.sourceId);
  if(!source||source.title.trim()===entry.title&&matches(source,entry)&&source.sourceVersion===entry.sourceVersion)return undefined;
  return {kind:'personal' as const,source};
 }
 return undefined;
}
export function refreshKnowledgeEntry(s:Store,u:User,id:string,eid:string,expectedUpdatedAt:string,
 parsed?:{assetId:string;sections:Pick<DocumentSection,'label'|'text'>[];size:number;indexLimited?:boolean}):Store{
 const old=knowledgeFor(s,u).find(k=>k.id===id)?.entries.find(e=>e.id===eid);
 const current=knowledgeRefreshSource(s,u,id,eid);
 if(!old||old.updatedAt!==expectedUpdatedAt||!current)return s;
 let source:Omit<KnowledgeEntry,'id'|'enabled'|'createdAt'|'updatedAt'>;
 if(current.kind==='course'){
  if(!parsed||parsed.assetId!==current.source.asset.id||!Number.isFinite(parsed.size)||parsed.size<1||parsed.size>25*1024*1024)return s;
  const c=current.source,sections=splitKnowledgeSections(parsed.sections);
  source={title:c.name,content:sections.map(x=>x.text).join('\n'),sourceType:'课程资料',sourceId:c.asset.id,
   courseId:c.courseId,courseName:c.courseName,sourceMaterials:[c.name],sourceVersions:{[c.name]:c.asset.id},
   sourceVersion:c.asset.publishedAt,asset:c.asset,fileType:c.asset.kind,size:parsed.size,sections,indexLimited:parsed.indexLimited};
 }else{
  const content=current.source.content.trim();
  source={...current.source,title:current.source.title.trim(),content,sections:splitKnowledgeSections([{label:'正文',text:content}])};
 }
 if(!source.title.trim()||!source.content.trim()||source.content.length>100000||!sourceAllowed(s,u,source))return s;
 const next=changeEntries(s,u,id,k=>{
  if(k.entries.some(e=>e.id!==eid&&e.sourceType===source.sourceType&&e.sourceId===source.sourceId&&e.title===source.title&&matchesEntryText(e,source.content)))return null;
  const updatedAt=new Date(Math.max(Date.now(),(Date.parse(old.updatedAt)||0)+1)).toISOString();
  const replacement:KnowledgeEntry={...source,id:old.id,enabled:old.enabled,createdAt:old.createdAt,createdBy:old.createdBy,
   targetAvatarId:old.targetAvatarId,hitCount:old.hitCount,updatedAt,updatedBy:u.id};
  return k.entries.map(e=>e.id===eid?replacement:e);
 });
 return next===s?s:audit(next,u,'更新知识库来源 '+old.title);
}
export function searchKnowledge(s:Store,u:User,id:string,query:string,avatarId?:number):KnowledgeEntry[]{
 const k=knowledgeFor(s,u).find(x=>x.id===id),q=normalizeKnowledgeText(query);if(!k||!q)return [];
 // A short conversational ending such as “吗/呢/吧” should not prevent an
 // otherwise exact title/content hit (e.g. title “月月睡觉会打呼” vs question
 // “月月睡觉会打呼吗”). Keep this conservative: only retry after removing one
 // trailing particle, and only when a meaningful phrase remains.
 const variants=knowledgeQueryVariants(q);
 const eligible=k.entries.filter(entry=>entry.enabled&&(avatarId===undefined||entry.targetAvatarId===undefined||entry.targetAvatarId===avatarId)&&sourceAllowed(s,u,entry));
 const exact=eligible.map(entry=>({entry,score:knowledgeEntryExactMatchScore(entry,variants)})).filter(item=>item.score>0);
 const ranked=exact.length?exact:eligible.map(entry=>({entry,score:knowledgeEntryFuzzyMatchScore(entry,variants)})).filter(item=>item.score>=.62);
 return ranked
  .sort((a,b)=>b.score-a.score||b.entry.updatedAt.localeCompare(a.entry.updatedAt)).map(({entry})=>entry);
}
/** Ignore punctuation and spacing differences in natural-language questions, while preserving their words. */
function normalizeKnowledgeText(value:string){return value.normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu,'')}
function knowledgeQueryVariants(query:string){
 const variants=[query],withoutQuestionParticle=query.replace(/(?:吗|呢|吧|嘛|么)$/u,'');
 if(withoutQuestionParticle.length>=3&&withoutQuestionParticle!==query)variants.push(withoutQuestionParticle);
 return variants;
}
function characterBigrams(value:string){return new Set(Array.from({length:Math.max(0,value.length-1)},(_,i)=>value.slice(i,i+2)))}
function fuzzyPhraseScore(query:string,candidate:string){
 if(query.length<5||candidate.length<5)return 0;
 const queryPairs=characterBigrams(query);if(!queryPairs.size)return 0;
 const candidatePairs=characterBigrams(candidate);let possibleOverlap=0;
 for(const pair of queryPairs)if(candidatePairs.has(pair))possibleOverlap++;
 if(possibleOverlap/queryPairs.size<.4)return 0;
 let best=0;
 for(const size of [query.length-1,query.length,query.length+1]){
  if(size<5||candidate.length<size)continue;
  for(let start=0;start<=candidate.length-size;start++){
   const pairs=characterBigrams(candidate.slice(start,start+size));let overlap=0;
   for(const pair of queryPairs)if(pairs.has(pair))overlap++;
   const score=2*overlap/(queryPairs.size+pairs.size);if(score>best)best=score;
   if(best>=.999)return 1;
  }
 }
 return best;
}
function knowledgeEntryFields(entry:KnowledgeEntry){
 return [entry.title,...knowledgeSegments(entry).map(section=>section.text),entry.courseName||'',...entry.sourceMaterials].map(normalizeKnowledgeText).filter(Boolean);
}
function knowledgeEntryExactMatchScore(entry:KnowledgeEntry,queries:string[]){
 const fields=knowledgeEntryFields(entry);
 return queries.some(query=>fields.some(field=>field.includes(query)))?1:0;
}
function knowledgeEntryFuzzyMatchScore(entry:KnowledgeEntry,queries:string[]){
 const fields=knowledgeEntryFields(entry);
 let best=0;
 for(const query of queries)for(const field of fields)best=Math.max(best,fuzzyPhraseScore(query,field));
 return best;
}
export function knowledgeSegments(e:KnowledgeEntry){return e.sections||splitKnowledgeSections([{label:'正文',text:e.content}])}
export function recordKnowledgeHits(s:Store,u:User,id:string,query:string,avatarId?:number):Store{
 return recordKnowledgeIds(s,u,id,new Set(searchKnowledge(s,u,id,query,avatarId).map(e=>e.id)));
}
export function recordKnowledgeIds(s:Store,u:User,id:string,hits:Set<string>){
 return hits.size?changeEntries(s,u,id,k=>k.entries.map(e=>hits.has(e.id)?{...e,hitCount:(e.hitCount||0)+1}:e)):s
}
