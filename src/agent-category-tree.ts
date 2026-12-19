import type {Store,User} from './identity.ts';
import type {AgentKind,DiscoverAgent} from './agent-directory.ts';
export type CategoryNode={id:string;kind:AgentKind;parentId:string|null;name:string;sort:number;enabled:boolean};
export const kinds:AgentKind[]=['教师分身','学生分身','我的分身','智能体'];
export const categoryId=(kind:AgentKind,names:string[])=>kind+':'+names.map(encodeURIComponent).join('/');
const platformChildren:Record<string,{parent:string;leaf:string}>={code:{parent:'工程实训',leaf:'编程开发'},prompt:{parent:'工程实训',leaf:'智能体开发'},finance:{parent:'专业学习',leaf:'金融知识'},study:{parent:'学习工具',leaf:'学习规划'},writing:{parent:'学习工具',leaf:'学术写作'}};
function admin(s:Store,u:User){return s.users.some(a=>a.id===u.id&&a.role==='管理端'&&a.access==='完整管理'&&a.status==='启用')}
export function platformPath(s:Store,a:DiscoverAgent){if(a.courseId!==undefined)return ['课程助教'];const parent=s.agentCategories?.[a.id]||a.category,child=platformChildren[a.id];return child&&parent===child.parent?[parent,child.leaf]:[parent]}
export function ownerPath(s:Store,u:User){return [s.orgs.find(o=>o.id===u.orgId)?.name||'未配置院系',u.major||'未配置专业']}
export function defaultTree(s:Store,platform:DiscoverAgent[]):CategoryNode[]{
 const nodes:CategoryNode[]=[];
 function add(kind:AgentKind,path:string[]){let parentId:string|null=null;for(let i=0;i<path.length;i++){const id=categoryId(kind,path.slice(0,i+1));if(!nodes.some(n=>n.id===id))nodes.push({id,kind,parentId,name:path[i],sort:nodes.filter(n=>n.kind===kind&&n.parentId===parentId).length,enabled:true});parentId=id}}
 for(const u of s.users.filter(u=>u.status==='启用'&&['教师端','学生端'].includes(u.role)))add(u.role==='教师端'?'教师分身':'学生分身',ownerPath(s,u));
 add('我的分身',['主分身']);add('我的分身',['其他分身']);
 for(const a of platform.filter(a=>a.courseId===undefined))add('智能体',platformPath(s,a));
 if(s.courses.length){add('智能体',['课程助教']);const id=categoryId('智能体',['课程助教']);nodes.find(n=>n.id===id)!.name='课程专属商品'}
 return nodes;
}
export function categoryTree(s:Store,platform:DiscoverAgent[]){const stored=s.agentCategoryTree;if(!stored)return defaultTree(s,platform);const legacyId=categoryId('智能体',['课程助教']);const nodes=stored.map(n=>n.id===legacyId&&n.name==='课程助教'?{...n,name:'课程专属商品'}:n);const id=categoryId('智能体',['课程助教']);if(!s.courses.length||nodes.some(n=>n.id===id)||s.courseAssistantCategoryInitialized)return nodes;return [...nodes,{id,kind:'智能体' as const,parentId:null,name:'课程专属商品',sort:nodes.filter(n=>n.kind==='智能体'&&n.parentId===null).length,enabled:true}]}
export function childrenOf(nodes:CategoryNode[],kind:string,parentId:string|null){return nodes.filter(n=>n.kind===kind&&n.parentId===parentId&&n.enabled).sort((a,b)=>a.sort-b.sort||a.name.localeCompare(b.name,'zh-CN'))}
export function categoryTrail(nodes:CategoryNode[],id:string,kind:AgentKind,allowDisabled=false):CategoryNode[]{
 const result:CategoryNode[]=[];const seen=new Set<string>();let current=nodes.find(n=>n.id===id);
 while(current){if(seen.has(current.id)||current.kind!==kind||(!allowDisabled&&!current.enabled))return [];seen.add(current.id);result.unshift(current);if(current.parentId===null)return result;current=nodes.find(n=>n.id===current!.parentId)}
 return [];
}
export function selectedTrail(nodes:CategoryNode[],kind:string,path:string[]){let parent:string|null=null;const result:string[]=[];for(const id of path){const n=childrenOf(nodes,kind,parent).find(x=>x.id===id);if(!n)break;result.push(id);parent=id}return result}
export function assignedTrail(s:Store,nodes:CategoryNode[],kind:AgentKind,key:string,defaultPath:string[]){const explicit=s.agentCategoryBindings?.[key];if(explicit!==undefined)return explicit?categoryTrail(nodes,explicit,kind):[];for(let i=defaultPath.length;i>0;i--){const path=categoryTrail(nodes,categoryId(kind,defaultPath.slice(0,i)),kind);if(path.length)return path}return []}
export function saveCategoryNode(s:Store,u:User,platform:DiscoverAgent[],input:{id?:string;kind:AgentKind;parentId:string|null;name:string;sort:number;enabled:boolean}):Store{
 if(!admin(s,u)||!kinds.includes(input.kind)||!input.name.trim()||input.name.trim()==='全部'||input.name.trim().length>40||!Number.isInteger(input.sort)||input.sort<0)return s;
 const nodes=categoryTree(s,platform),old=input.id?nodes.find(n=>n.id===input.id):undefined;
 if(input.id&&(!old||old.kind!==input.kind))return s;
 if(input.parentId){const parent=categoryTrail(nodes,input.parentId,input.kind,true);if(!parent.length||parent.some(n=>n.id===input.id))return s}
 if(nodes.some(n=>n.kind===input.kind&&n.parentId===input.parentId&&n.id!==input.id&&n.name===input.name.trim()))return s;
 const row:CategoryNode={id:old?.id||crypto.randomUUID(),kind:input.kind,parentId:input.parentId,name:input.name.trim(),sort:input.sort,enabled:input.enabled};
 return {...s,courseAssistantCategoryInitialized:true,agentCategoryTree:old?nodes.map(n=>n.id===old.id?row:n):[...nodes,row]};
}
export function deleteCategoryNode(s:Store,u:User,platform:DiscoverAgent[],id:string,usedIds:string[]):Store{
 if(!admin(s,u))return s;const nodes=categoryTree(s,platform);
 if(!nodes.some(n=>n.id===id)||nodes.some(n=>n.parentId===id)||usedIds.includes(id)||Object.values(s.agentCategoryBindings||{}).includes(id))return s;
 return {...s,courseAssistantCategoryInitialized:true,agentCategoryTree:nodes.filter(n=>n.id!==id)};
}
export function bindCategory(s:Store,u:User,platform:DiscoverAgent[],target:{key:string;kind:AgentKind},id:string):Store{
 if(!admin(s,u)||target.kind==='我的分身')return s;
 const allowed=target.kind==='智能体'?(platform.some(a=>a.courseId===undefined&&a.id===target.key)||s.courses.some(c=>'course-assistant-'+c.id===target.key)):s.users.some(owner=>owner.status==='启用'&&owner.role===(target.kind==='教师分身'?'教师端':'学生端')&&(s.personal[owner.id]?.avatars||[]).some(a=>a.visibility==='公开'&&target.key==='shared-'+owner.id+'-'+a.id));
 if(!allowed||id&&!categoryTrail(categoryTree(s,platform),id,target.kind,true).length)return s;
 return {...s,courseAssistantCategoryInitialized:true,agentCategoryTree:categoryTree(s,platform),agentCategoryBindings:{...s.agentCategoryBindings,[target.key]:id}};
}
export function treeOptions(nodes:CategoryNode[],kind:AgentKind){return nodes.filter(n=>n.kind===kind).map(n=>({id:n.id,label:categoryTrail(nodes,n.id,kind,true).map(x=>x.name).join(' / ')+(n.enabled?'':'（停用）')})).filter(n=>n.label).sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'))}
