import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {sensitiveMemory} from './avatar-memory.ts';

export type OfficialInteractionMemory={
 id:string;serviceId:string;serviceName:string;participantId:string;participantName:string;title:string;content:string;sourceRefs:string[];turns:number;createdAt:string;updatedAt:string;enabled:boolean;
};
const clean=(value:string,limit:number)=>value.replace(/\s+/g,' ').trim().slice(0,limit);
function shortAnswer(value:string){
 const text=value.replace(/```[\s\S]*?```/g,' ').replace(/<[^>]*>/g,' ').replace(/^\s{0,3}#{1,6}\s+/gm,'').replace(/^\s*[-*•]\s+/gm,'').replace(/\s+/g,' ').trim();
 return clean(text.split(/(?<=[。！？.!?])\s*/).filter(Boolean).slice(0,2).join(' '),240);
}
function explicitSignal(value:string){
 const match=clean(value,600).match(/(?:我(?:目前|现在|正在|希望|喜欢|偏好|习惯|计划|目标是|不太理解|不懂|容易|需要|更想要|更喜欢)|请以后|以后请|之后请)[^。！？!?]{2,100}/);
 return match?clean(match[0],120):'';
}
export function officialInteractionMemoriesFor(s:Store,serviceId:string,participantId:string):OfficialInteractionMemory[]{
 const service=s.platformServices?.find(item=>item.id===serviceId&&item.published),agent=service&&s.platformAgents?.find(item=>item.id===service.agentId);
 if(!service||!agent?.interactionMemoryEnabled)return [];
 return (s.officialInteractionMemories||[]).filter(item=>item.enabled&&item.serviceId===serviceId&&item.participantId===participantId).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,3);
}
export function captureOfficialInteractionMemory(s:Store,serviceId:string,participantId:string,participantName:string,sourceRef:string,question:string,answer:string):Store{
 const service=s.platformServices?.find(item=>item.id===serviceId&&item.published),agent=service&&s.platformAgents?.find(item=>item.id===service.agentId);
 if(!service||!agent?.interactionMemoryEnabled||!participantId||!participantName||!sourceRef.trim()||!question.trim()||sensitiveMemory(question+' '+answer))return s;
 const rows=s.officialInteractionMemories||[];if(rows.some(item=>(item.sourceRefs||[]).includes(sourceRef)))return s;
 const old=rows.find(item=>item.serviceId===serviceId&&item.participantId===participantId),topic=clean(question.replace(/^#+\s*/,'').replace(/^\s*[-*•]\s*/,''),120),signal=explicitSignal(question),summary=shortAnswer(answer);
 const turn=[['互动要点：'+topic,signal?'明确表达：'+signal:'',summary?'回应摘要：'+summary:''].filter(Boolean).join('\n')];
 const history=old?.content.split('\n').slice(-20)||[],content=[...history,...turn].join('\n').slice(-4000),now=new Date().toISOString();
 const next:OfficialInteractionMemory=old?{...old,serviceName:service.name,participantName,content,sourceRefs:[...old.sourceRefs,sourceRef].slice(-500),turns:old.turns+1,updatedAt:now,enabled:true}:{id:crypto.randomUUID(),serviceId,serviceName:service.name,participantId,participantName,title:participantName+' · 互动记忆',content,sourceRefs:[sourceRef],turns:1,createdAt:now,updatedAt:now,enabled:true};
 return {...s,officialInteractionMemories:old?rows.map(item=>item.id===old.id?next:item):[next,...rows]};
}
export function governOfficialInteractionMemory(s:Store,u:User,id:string,action:'view'|'delete'|'edit',reason:string,patch?:{title:string;content:string}):Store{
 const actor=activeUser(s,u.id),old=(s.officialInteractionMemories||[]).find(item=>item.id===id),why=reason.trim();
 if(!actor||!canManageAdminPage(s,actor,'记忆治理')||!old||!why||why.length>200)return s;
 let next=s;
 if(action==='delete')next={...s,officialInteractionMemories:(s.officialInteractionMemories||[]).filter(item=>item.id!==id)};
 if(action==='edit'){
  const title=patch?.title.trim()||'',content=patch?.content.trim()||'';
  if(!patch||!title||title.length>120||!content||content.length>4000||sensitiveMemory(title+' '+content))return s;
  next={...s,officialInteractionMemories:(s.officialInteractionMemories||[]).map(item=>item.id===id?{...item,title,content,updatedAt:new Date().toISOString()}:item)};
 }
 return audit(next,actor,'官方分身记忆治理 '+action+' / '+old.serviceId+' / '+old.participantId+' / '+id+' / '+why);
}
