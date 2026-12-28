import type {Store} from './identity.ts';
import {knowledgeBlocked} from './knowledge-policy.ts';
import {officialKnowledgeIssue} from './official-knowledge.ts';
import {contentBlocked} from './content-safety.ts';

// Return only information intended for the public, read-only catalog.
export function publicOfficialKnowledge(store:Store){
 return (store.officialKnowledge||[])
  .filter(k=>!officialKnowledgeIssue(store,[k.id],true)&&!contentBlocked(store,k.name+' '+k.intro,'公开发布'))
  .map(k=>({
   id:k.id,name:k.name,intro:k.intro,updatedAt:k.updatedAt,
   entries:k.entries.filter(e=>e.enabled&&!knowledgeBlocked(store,e,true)).map(e=>({id:e.id,title:e.title,content:e.content,updatedAt:e.updatedAt}))
  }));
}
