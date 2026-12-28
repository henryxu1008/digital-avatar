import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import {activeCourseAvatar} from './course-avatar-link.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import {mountedKnowledge} from './personal-avatar.ts';
import {knowledgeFor,courseKnowledgeSourceAllowed,knowledgeSegments,type KnowledgeEntry} from './personal-knowledge.ts';
import {officialDocuments,officialTerms,type OfficialKnowledgeEntry} from './official-knowledge.ts';
import {knowledgeGraphSourceKey} from './avatar-knowledge-graph.ts';
import {rankDocument,type KnowledgeMatch} from './knowledge-rank.ts';
import {resourceCandidates,readResource} from './resource-reader.ts';
import {courseKnowledgeTerms} from './student-ai-qa.ts';

const readings=new WeakMap<Store,Store>();
// The returned Store is a short-lived read view, never persisted. We keep
// only bounded top matching bodies and graph-selected source bodies, while
// all other knowledge rows remain compact references.
export async function readCourseKnowledge(store:Store,user:User,courseId:number,q:string,signal?:AbortSignal,previewAvatarId?:number){
 const actor=activeUser(store,user.id);
 if(previewAvatarId!==undefined&&(actor?.role!=='教师端'||avatarBlocked(store,actor.id,previewAvatarId)))return store;
 const link=previewAvatarId!==undefined&&actor?{ownerId:actor.id,avatarId:previewAvatarId}:activeCourseAvatar(store,courseId);
 if(!actor||!courseIds(store,actor).includes(courseId)||!link)return store;
 const teacher=activeUser(store,link.ownerId),avatar=store.personal[link.ownerId]?.avatars.find(a=>a.id===link.avatarId);
 if(!teacher||!avatar)return store;
 const words=courseKnowledgeTerms(q),score=(text:string)=>words.reduce((n,w)=>n+Number(text.toLowerCase().includes(w)),0);
 const graph=avatar.knowledgeGraph,graphKeys=new Set(graph?.status==='已启用'?((graph.sourceKeys??[]).slice(0,24)):[]);
 const personal=mountedKnowledge(store,teacher,avatar.id).flatMap(base=>base.entries.filter(entry=>entry.enabled&&
  (entry.targetAvatarId===undefined||entry.targetAvatarId===avatar.id)&&courseKnowledgeSourceAllowed(store,teacher,entry,courseId))
  .map(entry=>({baseId:base.id,name:base.name,entry})));
 const official=officialDocuments(store,avatar.officialKnowledgeIds??[],false);
 const personalTop:{row:KnowledgeEntry;score:number}[]=[];
 const personalBodies=new Map<KnowledgeEntry,KnowledgeEntry>(),officialBodies=new Map<OfficialKnowledgeEntry,OfficialKnowledgeEntry>();
 const personalCandidates=await resourceCandidates(store,personal.map(d=>d.entry),words,signal);
 for(const {baseId,name,entry} of personal){
  signal?.throwIfAborted();
  const graphSelected=graphKeys.has(knowledgeGraphSourceKey('personal:'+baseId,entry.id));
  if(!personalCandidates.has(entry.id)&&!graphSelected&&!score(name))continue;
  const body=await readResource(store,entry);
  if(graphSelected)personalBodies.set(entry,body);
  const relevance=Math.max(0,...knowledgeSegments(body).filter(s=>s.text.trim()).map(s=>score(name+' '+entry.title+' '+s.label+' '+s.text)));
  if(relevance){
   personalTop.push({row:entry,score:relevance});personalTop.sort((a,b)=>b.score-a.score);
   personalBodies.set(entry,body);
   const dropped=personalTop.length>8?personalTop.pop():undefined;
   if(dropped&&!personal.some(doc=>doc.entry===dropped.row&&graphKeys.has(knowledgeGraphSourceKey('personal:'+doc.baseId,dropped.row.id))))personalBodies.delete(dropped.row);
  }
 }
 const terms=officialTerms(q),officialCandidates=await resourceCandidates(store,official.map(d=>d.entry),terms,signal),best:KnowledgeMatch[]=[];
 const selectedOfficial=new Set<OfficialKnowledgeEntry>();
 for(const doc of official){
  signal?.throwIfAborted();
  const entry=doc.entry,graphSelected=graphKeys.has(knowledgeGraphSourceKey('official:'+doc.baseId,entry.id));
  if(!officialCandidates.has(entry.id)&&!graphSelected)continue;
  const body=await readResource(store,entry);
  if(graphSelected)selectedOfficial.add(entry);
  rankDocument(best,{...doc,entry:body},terms);
  officialBodies.set(entry,body);
  for(const row of officialBodies.keys())if(!selectedOfficial.has(row)&&!best.some(hit=>hit.entryId===row.id&&official.some(d=>d.entry===row&&d.baseId===hit.baseId)))officialBodies.delete(row);
 }
 if(!personalBodies.size&&!officialBodies.size)return store;
 const p=store.personal[teacher.id],knowledgeBases=knowledgeFor(store,teacher).map(base=>({...base,entries:base.entries.map(e=>personalBodies.get(e)??e)}));
 const officialKnowledge=(store.officialKnowledge??[]).map(base=>({...base,entries:base.entries.map(e=>officialBodies.get(e)??e)}));
 const result={...store,personal:{...store.personal,[teacher.id]:{...p,knowledgeBases}},officialKnowledge};
 readings.set(result,store);
 return result;
}
// Existing reducers still verify the exact full citations. Strip the
// temporary knowledge projection from their result before any persistence.
export function finishCourseKnowledge(original:Store,read:Store,next:Store){
 if(read===original)return next;
 if(readings.get(read)!==original)throw Error('知识来源版本发生变化，请重新发送。');
 if(next===read)return original;
 const personal={...next.personal};
 for(const [owner,row] of Object.entries(personal)){
  const prior=original.personal[owner];
  if(prior&&row.knowledgeBases!==prior.knowledgeBases)personal[owner]={...row,knowledgeBases:prior.knowledgeBases};
 }
 return {...next,personal,officialKnowledge:original.officialKnowledge};
}