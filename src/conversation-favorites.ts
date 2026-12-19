import type {Store,User} from './identity.ts';
import {activeUser,courseIds} from './identity.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import {roomsFor} from './discussion-rooms.ts';
import {marketEntries,marketSessions,courseServiceEntry} from './market-conversations.ts';
import {isPersonalUser} from './personal-access.ts';

export type ConversationTarget={key:string;name:string;kind:'群聊'|'资源商品'|'课程商品'|'历史会话';available:boolean;detail?:string};

export function conversationTargets(store:Store,user:User,platform:DiscoverAgent[]):ConversationTarget[]{
 const actor=activeUser(store,user.id);if(!isPersonalUser(actor))return [];
 const rooms:ConversationTarget[]=roomsFor(store,actor,platform).filter(r=>r.valid).map(r=>({key:'room:'+r.id,name:r.name,kind:'群聊',available:true}));
 const entries=marketEntries(store,platform),courses=courseIds(store,actor).flatMap(id=>{const entry=courseServiceEntry(store,actor,id);return entry?[entry]:[]});
 const products:ConversationTarget[]=[...entries.map(p=>({key:p.key,name:p.name,kind:'资源商品' as const,available:true,detail:p.providerName||p.kind})),...courses.map(p=>({key:p.key,name:p.name,kind:'课程商品' as const,available:true,detail:p.providerName||p.kind}))];
 const current=new Set([...rooms,...products].map(t=>t.key));
 const history:ConversationTarget[]=marketSessions(store,{userId:actor.id}).filter(c=>!current.has(c.agentKey)).map(c=>({key:c.agentKey,name:store.serviceUsage?.find(u=>u.sessionId===c.id)?.productName||'历史资源会话',kind:'历史会话',available:false}));
 return [...rooms,...products,...history];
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
