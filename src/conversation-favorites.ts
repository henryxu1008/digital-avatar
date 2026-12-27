import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import {roomsFor} from './discussion-rooms.ts';
import {marketEntries,marketSessions,courseServiceEntry,resolveMarketEntry} from './market-conversations.ts';
import {isPersonalUser} from './personal-access.ts';
import {generalChats,generalKey} from './general-conversation.ts';

export type ConversationTarget={key:string;name:string;kind:'群聊'|'资源商品'|'课程商品'|'历史会话';available:boolean;detail?:string;description?:string;category?:string;image?:string};
export const threadKey=(id:string)=>'thread:'+id;

export function conversationTargets(store:Store,user:User,platform:DiscoverAgent[]):ConversationTarget[]{
 const actor=activeUser(store,user.id);if(!isPersonalUser(actor))return [];
 const rooms:ConversationTarget[]=roomsFor(store,actor,platform).filter(r=>r.valid).map(r=>({key:'room:'+r.id,name:r.name,kind:'群聊',available:true}));
 const entries=marketEntries(store,platform),courses=courseIds(store,actor).flatMap(id=>{const entry=courseServiceEntry(store,actor,id);return entry?[entry]:[]});
 const products:ConversationTarget[]=[...entries.map(p=>({key:p.key,name:p.name,kind:'资源商品' as const,available:true,detail:p.providerName,description:p.intro,category:p.products[0]?.policy?.category,image:p.image})),...courses.map(p=>({key:p.key,name:p.name,kind:'课程商品' as const,available:true,detail:p.providerName,description:p.intro,category:p.products[0]?.policy?.category,image:p.image}))];
 const current=new Set([...rooms,...products].map(t=>t.key));
 const history:ConversationTarget[]=marketSessions(store,{userId:actor.id}).filter(c=>!current.has(c.agentKey)).map(c=>({key:c.agentKey,name:c.historicalProductName||store.serviceUsage?.find(u=>u.sessionId===c.id&&u.buyerId===actor.id)?.productName||'历史资源会话',kind:'历史会话',available:false}));
 const threads:ConversationTarget[]=marketSessions(store,{userId:actor.id}).map(c=>{
  const entry=resolveMarketEntry(store,platform,c.agentKey,{userId:actor.id});
  const productName=entry?.name||c.historicalProductName||store.serviceUsage?.find(u=>u.sessionId===c.id&&u.buyerId===actor.id)?.productName||'历史资源会话';
  return {key:threadKey(c.id),name:c.title||productName,kind:'历史会话',available:!!entry,detail:c.title?productName:entry?.providerName||entry?.kind||'仅历史可读',image:entry?.image};
 });
 const general:ConversationTarget[]=generalChats(store,actor).map(c=>({key:generalKey(c.id),name:c.title,kind:'历史会话',available:true,detail:'智能对话'}));
 return [...rooms,...products,...history,...threads,...general];
}

export function favoriteConversationKeys(store:Store,user:User):string[]{
 const actor=activeUser(store,user.id);if(!isPersonalUser(actor))return [];
 return [...new Set(store.personal[actor.id]?.favoriteConversations||[])];
}

export function toggleFavoriteConversation(store:Store,user:User,platform:DiscoverAgent[],key:string):Store{
 const actor=activeUser(store,user.id);if(!isPersonalUser(actor)||!store.personal[actor.id])return store;
 const keys=favoriteConversationKeys(store,actor);
 if(!keys.includes(key)&&!conversationTargets(store,actor,platform).some(t=>t.key===key))return store;
 const next=keys.includes(key)?keys.filter(k=>k!==key):[key,...keys];
 return {...store,personal:{...store.personal,[actor.id]:{...store.personal[actor.id],favoriteConversations:next}}};
}
