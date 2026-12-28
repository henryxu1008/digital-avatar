import {useMemo} from 'react';
import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import type {MarketEntry} from './market-conversations.ts';
import {reference} from './learning-summary.ts';
import {readResource,searchResourceIds} from './resource-reader.ts';
import {memorySession,recallCandidates,recallCourseMemory,recallOwnServiceMemory,type AvatarMemory} from './avatar-memory.ts';
import {useRead} from './artifact-reader.ts';

function bodies(store:Store,rows:AvatarMemory[]){
 return rows.some(reference)?Promise.all(rows.map(m=>readResource(store,m))):rows;
}

export function useMemoryPage(store:Store,user:User,rows:AvatarMemory[]){
 const ids=JSON.stringify(rows.map(m=>m.id));
 const request=useMemo(()=>rows.some(reference)?()=>Promise.all(rows.map(m=>readResource(store,m))):undefined,
  [store,user.id,ids]);
 const {data,...state}=useRead(request);
 return {rows:request?data??[]:rows,...state};
}

// The originating session, avatar settings and scope filter the postings before
// any body is read. This short-lived projection is for testAvatar only.
export async function withTestMemories(store:Store,user:User,avatarId:number,query:string):Promise<Store>{
 if(!query.trim())return store;
 const rows=recallCandidates(store,user,avatarId,memorySession(store,user,avatarId));
 if(!rows.some(reference))return store;
 const ids=await searchResourceIds(store,rows,query);
 const memories=await bodies(store,rows.filter(m=>ids.has(m.id)).slice(0,3));
 const p=store.personal[user.id];
 return {...store,personal:{...store.personal,[user.id]:{...p,memories}}};
}

export function marketMemory(store:Store,buyerId:string,entry:MarketEntry,sessionId?:string,courseId=entry.products[0]?.policy?.courseId){
 const buyer=activeUser(store,buyerId);
 if(!buyer)return [];
 const rows=courseId===undefined?recallOwnServiceMemory(store,buyerId,entry.ownerId,entry.avatarId,sessionId):
  recallCourseMemory(store,buyer,courseId);
 return bodies(store,rows);
}

// The next state can include newly distilled points or a changed suppression
// flag. Only the currently eligible three bodies are required for the reply.
export function courseMemoryBodies(store:Store,user:User,courseId:number,projected=store){
 return bodies(store,recallCourseMemory(projected,user,courseId));
}
