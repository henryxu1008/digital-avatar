import type {Store,User} from './identity.ts';
import {categoryTree,assignedTrail,ownerPath,platformPath} from './agent-category-tree.ts';
export type AgentKind='教师分身'|'学生分身'|'我的分身'|'智能体';
export type DiscoverAgent={id:string;name:string;category:string;intro:string;tags:string[];glyph:string;tone:string;subtitle?:string;courseId?:number;image?:string;kind?:AgentKind;ownerId?:string;avatarId?:number;categoryIds?:string[];categoryLabels?:string[]};
export const directoryCategories=['全部','教师分身','学生分身','我的分身','智能体'];
function buildDirectory(s:Store,userId:string|null,platform:DiscoverAgent[]):DiscoverAgent[]{
 const nodes=categoryTree(s,platform),result:DiscoverAgent[]=[];
 for(const owner of s.users){if(owner.status!=='启用'||!['学生端','教师端'].includes(owner.role))continue;
 const own=owner.id===userId;const org=s.orgs.find(o=>o.id===owner.orgId)?.name;
 (s.personal[owner.id]?.avatars||[]).forEach((a,i)=>{if(!own&&a.visibility!=='公开')return;
 const kind:AgentKind=own?'我的分身':owner.role==='教师端'?'教师分身':'学生分身';
 const category=own?(i===0?'主分身':'其他分身'):(owner.major||org||'未配置');
 const id=own?'personal-'+a.id:'shared-'+owner.id+'-'+a.id;
 const trail=assignedTrail(s,nodes,kind,id,own?[category]:ownerPath(s,owner));
 result.push({id,name:a.name,kind,category,intro:a.intro,tags:[category],glyph:a.name.slice(0,1),tone:kind==='教师分身'?'blue':'violet',subtitle:own?category:owner.name+' · '+(a.identity||category),ownerId:owner.id,avatarId:a.id,categoryIds:trail.map(n=>n.id),categoryLabels:trail.map(n=>n.name)});
 });
 }
 return [...result,...platform.filter(a=>a.courseId===undefined).map(a=>{const trail=assignedTrail(s,nodes,'智能体',a.id,platformPath(s,a));return {...a,category:s.agentCategories?.[a.id]||a.category,kind:'智能体' as const,categoryIds:trail.map(n=>n.id),categoryLabels:trail.map(n=>n.name)}})];
}
export function directoryFor(s:Store,user:User,platform:DiscoverAgent[]):DiscoverAgent[]{
 const actor=s.users.find(u=>u.id===user.id&&u.status==='启用'&&['学生端','教师端'].includes(u.role));return actor?buildDirectory(s,actor.id,platform):[];
}
export function adminDirectory(s:Store,user:User,platform:DiscoverAgent[]){return s.users.some(u=>u.id===user.id&&u.status==='启用'&&u.role==='管理端'&&u.access==='完整管理')?buildDirectory(s,null,platform):[]}
export function filterTreeDirectory(agents:DiscoverAgent[],kind:string,path:string[],query:string){return agents.filter(a=>(kind==='全部'||a.kind===kind)&&(kind==='全部'||path.every((id,i)=>a.categoryIds?.[i]===id))&&[a.name,a.subtitle||'',a.intro,a.category,...a.tags,...(a.categoryLabels||[])].join(' ').toLowerCase().includes(query.trim().toLowerCase()))}
export function subcategories(agents:DiscoverAgent[],kind:string){return kind==='全部'?[]:[...new Set(agents.filter(a=>a.kind===kind).map(a=>a.category))]}
export function filterDirectory(agents:DiscoverAgent[],kind:string,sub:string,query:string){return agents.filter(a=>(kind==='全部'||a.kind===kind)&&(kind==='全部'||sub==='全部'||a.category===sub)&&[a.name,a.subtitle||'',a.intro,a.category,...a.tags].join(' ').toLowerCase().includes(query.trim().toLowerCase()))}
export type AgentGroup={id:string;memberIds:string[];createdAt:string;messages:{q:string;time:string}[]};
export function createAgentGroup(agents:DiscoverAgent[],ids:string[]):AgentGroup|undefined{
 const memberIds=[...new Set(ids)];if(memberIds.length<2||memberIds.some(id=>!agents.some(a=>a.id===id)))return;
 return {id:crypto.randomUUID(),memberIds,createdAt:new Date().toISOString(),messages:[]};
}
export function authorizedGroup(agents:DiscoverAgent[],group:AgentGroup){return group.memberIds.length>=2&&group.memberIds.every(id=>agents.some(a=>a.id===id))}

export function setAgentCategory(s:Store,user:User,platform:DiscoverAgent[],agentId:string,category:string):Store{
 const actor=s.users.find(u=>u.id===user.id&&u.status==='启用'&&u.role==='管理端'&&u.access==='完整管理');
 const value=category.trim();
 if(!actor||!platform.some(a=>a.id===agentId&&a.courseId===undefined)||!value||value.length>30||value==='全部')return s;
 return {...s,agentCategories:{...s.agentCategories,[agentId]:value}};
}
