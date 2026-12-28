import type {Store} from './identity.ts';
import {activeUser} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {knowledgeFor,knowledgeSourceIssue} from './personal-knowledge.ts';
import {publicOfficialKnowledge} from './official-knowledge-browse.ts';
import {readKnowledgeModel} from './knowledge-model.ts';
import type {KnowledgeScope} from './knowledge-model.ts';
import {readResource} from './resource-reader.ts';
import {libraryGraph} from './knowledge-library-data.ts';

import type {KnowledgeGraph} from './knowledge-graph-data.ts';
export {graphNeighborhood,type GraphNode,type GraphEdge,type KnowledgeGraph} from './knowledge-graph-data.ts';
export type BaseScope=Exclude<KnowledgeScope,{scope:'course'}>;

// Filter before segmenting. Even term frequencies must only reflect visible documents.
function visibleBase(store:Store,scope:BaseScope){
 if(scope.scope==='public')return publicOfficialKnowledge(store).find(b=>b.id===scope.baseId);
 const actor=activeUser(store,scope.user.id);
 if(!actor)return;
 if(scope.scope==='management'){
  if(!canManageAdminPage(store,actor,'知识库治理'))return;
  const base=store.officialKnowledge?.find(b=>b.id===scope.baseId&&b.enabled);
  return base&&{...base,entries:base.entries.filter(e=>e.enabled)};
 }
 const base=knowledgeFor(store,actor).find(b=>b.id===scope.baseId);
 return base&&{...base,entries:base.entries.filter(e=>e.enabled&&!knowledgeSourceIssue(store,actor,e))};
}

export function knowledgeBaseGraph(store:Store,scope:BaseScope):KnowledgeGraph{
 const base=visibleBase(store,scope);
 return base?libraryGraph(base,readKnowledgeModel(store,scope)):{nodes:[],edges:[]};
}

// Only the graph dialog needs excerpts. The public catalog strips private
// fields, so resolve the allowed ids against the corresponding original rows.
export async function loadKnowledgeBaseGraph(store:Store,scope:BaseScope,signal:AbortSignal):Promise<KnowledgeGraph>{
 const base=visibleBase(store,scope);
 if(!base)return {nodes:[],edges:[]};
 const ids=new Set(base.entries.map(e=>e.id));
 const rows=scope.scope==='personal'?knowledgeFor(store,scope.user):store.officialKnowledge;
 const source=rows?.find(b=>b.id===scope.baseId);
 const entries:{id:string;title:string;content:string}[]=[];
 for(const row of source?.entries??[]){
  signal.throwIfAborted();
  if(!ids.has(row.id))continue;
  const {id,title,content}=await readResource(store,row);
  entries.push({id,title,content:content.slice(0,2048)});
 }
 signal.throwIfAborted();
 return libraryGraph({...base,entries},readKnowledgeModel(store,scope));
}
