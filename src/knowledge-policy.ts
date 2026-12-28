import type {Store} from './identity.ts';
import {contentBlocked,safetyPolicies} from './content-safety.ts';
import {reference,textId} from './learning-summary.ts';

type Document={title:string;content:string};
const versions=new WeakMap<Store,string>();
export function knowledgePolicyId(store:Store){
 let version=versions.get(store);
 if(!version){
  const rules=(store.safetyRules??[]).filter(r=>r.scope==='公开发布'&&r.enabled).map(r=>[r.term,r.level]);
  version=textId(JSON.stringify([safetyPolicies(store)['公开发布'],rules]));
  versions.set(store,version);
 }
 return version;
}

// A body violation hides the entire public library. A title violation alone
// removes that entry from the catalog without suppressing its siblings.
export function knowledgePolicy(store:Store,entry:Document){
 return {policy:knowledgePolicyId(store),
  blocked:contentBlocked(store,entry.content,'公开发布'),
  catalogBlocked:contentBlocked(store,entry.title+' '+entry.content,'公开发布')};
}

export function knowledgeBlocked(store:Store,entry:Document,catalog=false){
 const ref=reference(entry);
 if(!ref)return contentBlocked(store,catalog?entry.title+' '+entry.content:entry.content,'公开发布');
 // Fail closed until the new policy has been evaluated against the actual body.
 return ref.policy!==knowledgePolicyId(store)||(catalog?ref.catalogBlocked:ref.blocked)!==false;
}
