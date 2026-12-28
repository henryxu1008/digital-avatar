import type {Store,User} from './identity.ts';
import {mountedKnowledge,ownAvatar} from './personal-avatar.ts';
import {avatarBlocked} from './avatar-moderation.ts';
import {knowledgeSourceIssue} from './personal-knowledge.ts';
import {officialKnowledgeIssue} from './official-knowledge.ts';
import {knowledgeBlocked} from './knowledge-policy.ts';
import {reference} from './learning-summary.ts';
import {readResource,requireCurrentResourceRead} from './resource-reader.ts';
import {knowledgeGraphSourceKey,type KnowledgeGraphSource} from './avatar-knowledge-graph.ts';
import {currentProject,isCurrentStore} from './local-persistence.ts';

export function avatarGraphRows(store:Store,user:User,id:number){
 const avatar=ownAvatar(store,user,id);
 if(!avatar||avatarBlocked(store,user.id,id))return [];
 const personal=mountedKnowledge(store,user,id).map(b=>({id:'personal:'+b.id,name:b.name,entries:b.entries.filter(e=>e.enabled&&
  (e.targetAvatarId===undefined||e.targetAvatarId===id)&&!knowledgeSourceIssue(store,user,e))}));
 const official=(store.officialKnowledge??[]).filter(b=>avatar.officialKnowledgeIds?.includes(b.id)&&!officialKnowledgeIssue(store,[b.id],true))
  .map(b=>({id:'official:'+b.id,name:b.name,entries:b.entries.filter(e=>e.enabled&&!knowledgeBlocked(store,e,true))}));
 return [...personal,...official];
}
function toGraph(row:ReturnType<typeof avatarGraphRows>[number]['entries'][number]){
 return {id:row.id,title:row.title,content:row.content,enabled:row.enabled,updatedAt:row.updatedAt,sections:row.sections};
}
export function avatarGraphSources(store:Store,user:User,id:number):KnowledgeGraphSource[]{
 return avatarGraphRows(store,user,id).map(b=>({...b,entries:b.entries.map(toGraph)}));
}
export async function readAvatarGraphSources(store:Store,user:User,id:number,chosen:KnowledgeGraphSource[]){
 const keys=new Set(chosen.flatMap(b=>b.entries.filter(e=>e.enabled).map(e=>knowledgeGraphSourceKey(b.id,e.id))));
 if(!keys.size||keys.size>24)throw Error('请选择 1–24 份有效资料。');
 const selection=(s:Store)=>avatarGraphRows(s,user,id).map(b=>({...b,entries:b.entries.filter(e=>keys.has(knowledgeGraphSourceKey(b.id,e.id)))})).filter(b=>b.entries.length);
 const stamp=(rows:ReturnType<typeof selection>)=>JSON.stringify(rows.map(b=>[b.id,b.name,b.entries.map(e=>[e.id,e.title,e.updatedAt,reference(e)?.tag])]));
 const selected=selection(store),before=stamp(selected);
 if(selected.reduce((n,b)=>n+b.entries.length,0)!==keys.size)throw Error('选中的知识库或资料已失效。');
 const verify=async()=>{
  await requireCurrentResourceRead(store,user);
  if(!isCurrentStore(store)||stamp(selection(currentProject()))!==before)throw Error('知识资料或权限发生变化，请重新选择后生成。');
 };
 await verify();
 const sources:KnowledgeGraphSource[]=[];
 for(const base of selected){
  const entries=[];
  for(const row of base.entries){const full=await readResource(store,row);entries.push(toGraph(full))}
  sources.push({...base,entries});
 }
 await verify();
 return {sources,verify};
}