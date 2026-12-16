import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import {notesFor} from './learning-notes.ts';
import {artifactsFor} from './learning-artifacts.ts';
export type KnowledgeEntry={id:string;title:string;content:string;sourceType:'手工文本'|'学习笔记'|'学习产物';sourceId?:string;courseName?:string;sourceMaterials:string[];enabled:boolean;createdAt:string;updatedAt:string};
export type PersonalKnowledge={id:string;avatarId:number;name:string;intro:string;entries:KnowledgeEntry[];createdAt:string;updatedAt:string};
export function knowledgeFor(s:Store,u:User):PersonalKnowledge[]{
 const actor=activeUser(s,u.id);return actor?.role==='学生端'?s.personal[actor.id]?.knowledgeBases||[]:[];
}
function own(s:Store,u:User){const actor=activeUser(s,u.id);return actor?.role==='学生端'?s.personal[actor.id]:undefined}
function write(s:Store,u:User,bases:PersonalKnowledge[]):Store{
 const p=own(s,u);return p?{...s,personal:{...s.personal,[u.id]:{...p,knowledgeBases:bases}}}:s;
}
export function saveKnowledge(s:Store,u:User,input:{id?:string;avatarId:number;name:string;intro:string}):Store{
 const p=own(s,u),all=knowledgeFor(s,u),old=all.find(k=>k.id===input.id),name=input.name.trim(),intro=input.intro.trim();
 if(!p||!p.avatars.some(a=>a.id===input.avatarId)||input.id&&!old||old&&old.avatarId!==input.avatarId||!name||name.length>80||intro.length>500||all.some(k=>k.avatarId===input.avatarId&&k.id!==input.id))return s;
 const now=new Date().toISOString(),item:PersonalKnowledge={id:old?.id||crypto.randomUUID(),avatarId:input.avatarId,name,intro,entries:old?.entries||[],createdAt:old?.createdAt||now,updatedAt:now};
 return write(s,u,old?all.map(k=>k.id===item.id?item:k):[item,...all]);
}
export function removeKnowledge(s:Store,u:User,id:string):Store{
 const all=knowledgeFor(s,u);return all.some(k=>k.id===id)?write(s,u,all.filter(k=>k.id!==id)):s;
}
export function knowledgeSources(s:Store,u:User){
 return [...notesFor(s,u).map(n=>({sourceType:'学习笔记' as const,sourceId:n.id,title:n.title,content:n.content,courseName:n.courseName,sourceMaterials:n.material?[n.material]:[]})),...artifactsFor(s,u).map(a=>({sourceType:'学习产物' as const,sourceId:a.id,title:a.title,content:a.content,courseName:a.courseName,sourceMaterials:a.materials}))];
}
function changeEntries(s:Store,u:User,id:string,fn:(k:PersonalKnowledge)=>KnowledgeEntry[]|null):Store{
 const p=own(s,u),all=knowledgeFor(s,u),k=all.find(x=>x.id===id);
 if(!p||!k||!p.avatars.some(a=>a.id===k.avatarId))return s;
 const entries=fn(k);if(!entries)return s;return write(s,u,all.map(x=>x.id===id?{...x,entries,updatedAt:new Date().toISOString()}:x));
}
export function addKnowledgeEntry(s:Store,u:User,id:string,input:{sourceType:KnowledgeEntry['sourceType'];sourceId?:string;title?:string;content?:string}):Store{
 return changeEntries(s,u,id,k=>{
  const source=input.sourceType==='手工文本'?{sourceType:'手工文本' as const,title:input.title||'',content:input.content||'',sourceMaterials:[],sourceId:undefined,courseName:undefined}:knowledgeSources(s,u).find(x=>x.sourceType===input.sourceType&&x.sourceId===input.sourceId);
  if(!source)return null;const title=source.title.trim(),content=source.content.trim();
  if(!title||title.length>120||!content||content.length>100000||k.entries.some(e=>e.sourceType===source.sourceType&&e.sourceId===source.sourceId&&e.title===title&&e.content===content))return null;
  const now=new Date().toISOString();return [{...source,id:crypto.randomUUID(),title,content,sourceMaterials:[...source.sourceMaterials],enabled:true,createdAt:now,updatedAt:now},...k.entries];
 });
}
export function setKnowledgeEntryEnabled(s:Store,u:User,id:string,entryId:string,enabled:boolean):Store{
 return changeEntries(s,u,id,k=>k.entries.some(e=>e.id===entryId&&e.enabled!==enabled)?k.entries.map(e=>e.id===entryId?{...e,enabled,updatedAt:new Date().toISOString()}:e):null);
}
export function removeKnowledgeEntry(s:Store,u:User,id:string,entryId:string):Store{
 return changeEntries(s,u,id,k=>k.entries.some(e=>e.id===entryId)?k.entries.filter(e=>e.id!==entryId):null);
}
export function searchKnowledge(s:Store,u:User,id:string,query:string):KnowledgeEntry[]{
 const p=own(s,u),k=knowledgeFor(s,u).find(x=>x.id===id),q=query.trim().toLowerCase();
 if(!p||!k||!p.avatars.some(a=>a.id===k.avatarId)||!q)return [];
 return k.entries.filter(e=>e.enabled&&[e.title,e.content,e.courseName,...e.sourceMaterials].join(' ').toLowerCase().includes(q));
}
