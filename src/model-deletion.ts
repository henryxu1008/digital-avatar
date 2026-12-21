import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';
import {canManageAdminPage} from './admin-roles.ts';
import {routingScenes} from './model-routing.ts';
import {smartGroups,smartGroupLabels} from './smart-model-routing.ts';
import {routedCapabilities,capabilityLabels} from './capability-routing.ts';

export function modelReferences(s:Store,id:number):string[]{
 const refs:string[]=[];
 const agents=(s.platformAgents||[]).filter(a=>a.modelId===id);
 for(const a of agents)refs.push('平台智能体 · '+a.name);
 for(const p of s.platformServices||[])if(agents.some(a=>a.id===p.agentId))refs.push('平台服务 · '+p.name+(p.published?'（已发布）':'（草稿）'));
 const r=s.modelRouting;
 if(r?.defaultModelId===id)refs.push('场景路由 · 默认模型');
 for(const scene of routingScenes)if(r?.scenes[scene]===id)refs.push('场景路由 · '+scene);
 if(r?.failover?.modelIds.includes(id))refs.push('模型分配 · 备用模型');
 if(r?.smartRouting)for(const group of smartGroups)if(r.smartRouting[group].includes(id))refs.push('智能选择 · '+smartGroupLabels[group]);
 for(const task of routedCapabilities)if(r?.capabilityRoutes?.[task]?.includes(id))refs.push('能力分配 · '+capabilityLabels[task]);
 for(const [courseId,modelId] of Object.entries(r?.courseModels||{}))if(modelId===id)refs.push('课程分配 · '+(s.courses.find(c=>c.id===+courseId)?.name||courseId));
 for(const [productId,modelId] of Object.entries(r?.productModels||{}))if(modelId===id)refs.push('服务分配 · '+(s.platformServices?.find(p=>p.id===productId)?.name||productId));
 return refs;
}
export function removeModel(s:Store,u:User,id:number):Store{
 const actor=activeUser(s,u.id),model=s.models.find(m=>m.id===id);
 if(!actor||!model||!canManageAdminPage(s,actor,'模型管理')||modelReferences(s,id).length)return s;
 const routing=s.modelRouting;
 const localEndpoints={...routing?.localEndpoints};delete localEndpoints[id];
 return audit({...s,models:s.models.filter(m=>m.id!==id),
  nextModelId:Math.max(s.nextModelId||1,...s.models.map(m=>m.id+1)),
  ...(routing?{modelRouting:{...routing,localEndpoints}}:{})},actor,'删除模型 '+model.name);
}
