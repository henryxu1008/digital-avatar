import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {knowledgeFor,knowledgeSourceIssue,knowledgeSegments,type KnowledgeEntry} from './personal-knowledge.ts';
import {officialDocuments,officialTerms} from './official-knowledge.ts';
import {productDocuments,productTerms} from './product-knowledge.ts';
import {rankDocument,type KnowledgeDocument,type KnowledgeMatch} from './knowledge-rank.ts';
import type {MarketEntry} from './market-conversations.ts';
import {mountedKnowledge,ownAvatar} from './personal-avatar.ts';
import {readResource,searchResourceIds,resourceCandidates} from './resource-reader.ts';

export function searchEntries(store:Store,user:User,baseId:string,query:string,avatarId?:number,signal?:AbortSignal){
 const base=knowledgeFor(store,user).find(b=>b.id===baseId),q=query.trim().toLowerCase();
 if(!base||!q)return Promise.resolve(new Set<string>());
 const entries=base.entries.filter(e=>e.enabled&&(avatarId===undefined||e.targetAvatarId===undefined||e.targetAvatarId===avatarId)&&!knowledgeSourceIssue(store,user,e));
 return searchResourceIds(store,entries,q,signal).then(ids=>{
  for(const e of entries)if([e.courseName,...e.sourceMaterials].join(' ').toLowerCase().includes(q))ids.add(e.id);
  return ids;
 });
}

async function rankMatches(store:Store,docs:KnowledgeDocument[],terms:string[],signal?:AbortSignal,query=''){
 const best:KnowledgeMatch[]=[];
 if(!docs.length||!terms.length)return best;
 // The index is a candidate filter. Verify each body once across all terms.
 const candidates=await resourceCandidates(store,docs.map(d=>d.entry),terms,signal);
 for(const doc of docs){
  signal?.throwIfAborted();
  if(!candidates.has(doc.entry.id))continue;
  rankDocument(best,{...doc,entry:await readResource(store,doc.entry)},terms,query);
 }
 signal?.throwIfAborted();
 return best;
}
export function readOfficialMatches(store:Store,ids:string[],query:string,user?:User,signal?:AbortSignal){
 const actor=user&&activeUser(store,user.id);
 return rankMatches(store,officialDocuments(store,ids,!!actor&&canManageAdminPage(store,actor,'知识库治理')),officialTerms(query),signal);
}
export function marketDocuments(store:Store,entry:MarketEntry){
 const product=entry.products[0];
 if(!product)return [];
 if(entry.ownerId)return productDocuments(store,entry.ownerId,product);
 const agent=store.platformAgents?.find(a=>a.id===product.skillId);
 return officialDocuments(store,agent?.knowledgeIds??[],false);
}
export function readMarketMatch(store:Store,entry:MarketEntry,query:string,signal?:AbortSignal){
 return rankMatches(store,marketDocuments(store,entry),entry.ownerId?productTerms(query):officialTerms(query),signal,entry.ownerId?query:'').then(matches=>matches[0]);
}

export function matchingSegment(entry:KnowledgeEntry,query:string){
 return knowledgeSegments(entry).find(s=>s.text.toLowerCase().includes(query.trim().toLowerCase()));
}
export async function readAvatarKnowledge(store:Store,user:User,id:number,query:string,signal?:AbortSignal){
 const avatar=ownAvatar(store,user,id);
 if(!avatar)throw Error('分身权限已变更。');
 const hits:{name:string;title:string;label:string;content:string}[]=[];
 for(const base of mountedKnowledge(store,user,id)){
  const ids=await searchEntries(store,user,base.id,query,id,signal);
  for(const entry of base.entries){
   if(!ids.has(entry.id))continue;
   const row=await readResource(store,entry),segment=matchingSegment(row,query);
   hits.push({name:base.name,title:entry.title,label:segment?.label||'资料正文',content:(segment?.text||row.content).slice(0,500)});
   if(hits.length===3)break;
  }
  if(hits.length===3)break;
 }
 const official=await readOfficialMatches(store,avatar.officialKnowledgeIds??[],query,undefined,signal);
 hits.push(...official.map(h=>({name:'官方知识库',title:h.label,label:'检索片段',content:h.text.slice(0,500)})));
 return hits;
}
