import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
import {classHasTeacher} from './class-teachers.ts';
import {modelConnection,isLocalConnection,validConnection,configuredModel} from './model-connection.ts';
import {supportsText} from './model-capabilities.ts';
import {smartGroups,smartModelEligible,smartDecision,supportsVision,automaticTextModels} from './smart-model-routing.ts';
import type {SmartRouting} from './smart-model-routing.ts';
import {capabilityRouteIssues,pruneCapabilityRoutes,capabilityCandidates} from './capability-routing.ts';
import type {CapabilityRoutes} from './capability-routing.ts';
export const routingScenes=['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺','通用对话'] as const;
export type RoutingScene=typeof routingScenes[number];
export type ModelRouting={defaultModelId?:number;scenes:Partial<Record<RoutingScene,number>>;localEndpoints:Record<number,string>;sensitiveCourseIds:number[];allowedUserIds:string[];restrictUsers:boolean;allowCourseWebSearch?:boolean;updatedAt?:string;
 smartRouting?:SmartRouting;
 automaticRouting?:boolean;
 capabilityRoutes?:CapabilityRoutes;
 courseModels?:Record<number,number>;productModels?:Record<string,number>;failover?:{enabled:boolean;modelIds:number[];timeoutSeconds:number;platformProducts:boolean}};
export const emptyRouting=():ModelRouting=>({scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false});
export function routingFor(s:Store){return s.modelRouting||{...emptyRouting(),automaticRouting:true}}
export function pruneRoutingReferences(s:Store,r:ModelRouting):ModelRouting{
 const usable=(id:number)=>s.models.some(m=>m.id===id&&m.enabled&&configuredModel(m)&&supportsText(m));
 const smart=r.smartRouting?{...r.smartRouting,...Object.fromEntries(smartGroups.map(g=>[g,r.smartRouting![g].filter(id=>s.models.some(m=>m.id===id&&smartModelEligible(m,g)))]))}:undefined;
 if(smart?.prices){const ids=new Set(smartGroups.flatMap(g=>smart[g]));smart.prices=Object.fromEntries(Object.entries(smart.prices).filter(([id])=>ids.has(+id)&&Number.isFinite(smart.prices![+id].input)&&Number.isFinite(smart.prices![+id].output)&&smart.prices![+id].input!>=0&&smart.prices![+id].output!>=0))}
 return {...r,defaultModelId:r.defaultModelId!==undefined&&usable(r.defaultModelId)?r.defaultModelId:undefined,
  ...(r.capabilityRoutes?{capabilityRoutes:pruneCapabilityRoutes(s,r.capabilityRoutes)}:{}),
  ...(smart?{smartRouting:smart}:{}),
  scenes:Object.fromEntries(Object.entries(r.scenes).filter(([scene,id])=>routingScenes.includes(scene as RoutingScene)&&usable(id))),
  courseModels:Object.fromEntries(Object.entries(r.courseModels||{}).filter(([id,m])=>s.courses.some(c=>c.id===+id)&&usable(m))),
  productModels:Object.fromEntries(Object.entries(r.productModels||{}).filter(([id,m])=>s.platformServices?.some(p=>p.id===id)&&usable(m))),
  ...(r.failover?{failover:{...r.failover,modelIds:r.failover.modelIds.filter(usable),enabled:r.failover.enabled&&r.failover.modelIds.some(usable)}}:{}),
  sensitiveCourseIds:r.sensitiveCourseIds.filter(id=>s.courses.some(c=>c.id===id)),
  allowedUserIds:r.allowedUserIds.filter(id=>s.users.some(u=>u.id===id&&u.status==='启用'&&['学生端','教师端'].includes(u.role)))};
}
export function routingReferenceIssues(s:Store,r:ModelRouting):string[]{
 const usable=(id:number)=>s.models.some(m=>m.id===id&&m.enabled&&configuredModel(m)&&supportsText(m));
 const issues:string[]=r.automaticRouting?[]:[...capabilityRouteIssues(s,r.capabilityRoutes)];
 if(!r.automaticRouting){
 if(r.smartRouting?.enabled&&!smartGroups.some(g=>r.smartRouting![g].length))issues.push('启用智能选择前请至少配置一组模型');
 if(r.smartRouting?.enabled&&r.smartRouting.preferLowCost&&Object.values(r.smartRouting.prices||{}).some(p=>!Number.isFinite(p.input)||!Number.isFinite(p.output)||p.input!<0||p.output!<0))
  issues.push('模型费用须同时填写有效的输入和输出单价，或清空该模型单价');
 if(r.smartRouting&&smartGroups.some(group=>{
  const ids=r.smartRouting![group];
  return ids.some(id=>!s.models.some(m=>m.id===id&&smartModelEligible(m,group)))||new Set(ids).size!==ids.length;
 }))issues.push('智能选择中存在不适用或重复的模型');
 if(r.defaultModelId!==undefined&&!usable(r.defaultModelId))issues.push('默认模型已停用、删除或配置失效');
 for(const [scene,id] of Object.entries(r.scenes))if(!routingScenes.includes(scene as RoutingScene)||!usable(id))issues.push(scene+' 的模型已失效');
 if(r.failover?.modelIds.some(id=>!usable(id)))issues.push('备用模型已失效');
 }
 if(Object.entries(r.courseModels||{}).some(([id,m])=>!s.courses.some(c=>c.id===+id)||!usable(m)))issues.push('课程分配中存在失效引用');
 if(Object.entries(r.productModels||{}).some(([id,m])=>!s.platformServices?.some(p=>p.id===id)||!usable(m)))issues.push('服务分配中存在失效引用');
 if(r.sensitiveCourseIds.some(id=>!s.courses.some(c=>c.id===id)))issues.push('敏感课程中存在已删除课程');
 if(r.allowedUserIds.some(id=>!s.users.some(u=>u.id===id&&u.status==='启用'&&['学生端','教师端'].includes(u.role))))issues.push('白名单中存在已停用或无调用资格的用户');
 return issues;
}
export function courseWebSearchPolicy(s:Store,courseId:number):{allowed:boolean;reason:string}{
 const r=routingFor(s);
 if(r.sensitiveCourseIds.includes(courseId))return {allowed:false,reason:'敏感课程禁止外网检索'};
 if(!r.allowCourseWebSearch)return {allowed:false,reason:'学校尚未允许课程联网检索'};
 return {allowed:true,reason:'学校已允许课程联网检索'};
}
export function saveRouting(s:Store,u:User,input:ModelRouting,page:'场景路由'|'本地模型'='场景路由'):Store{
 if(page==='本地模型')return s;
 const actor=activeUser(s,u.id);if(!actor||!canManageAdminPage(s,actor,page))return s;
 const existing=routingFor(s);
 input={...input,localEndpoints:existing.localEndpoints};
 const valid=(id:number)=>s.models.some(m=>m.id===id&&m.enabled&&configuredModel(m));
 if(!input.automaticRouting&&input.defaultModelId!==undefined&&!valid(input.defaultModelId))return s;
 if(!input.automaticRouting&&Object.entries(input.scenes).some(([k,v])=>!routingScenes.includes(k as RoutingScene)||!valid(v)))return s;
 if(routingReferenceIssues(s,input).length)return s;
 if(!input.automaticRouting&&input.failover&&(![15,30,60].includes(input.failover.timeoutSeconds)||input.failover.enabled&&!input.failover.modelIds.length||input.failover.modelIds.length>3||new Set(input.failover.modelIds).size!==input.failover.modelIds.length))return s;
 if(input.restrictUsers&&!input.allowedUserIds.length)return s;
 if(input.sensitiveCourseIds.some(id=>!s.courses.some(c=>c.id===id))||input.allowedUserIds.some(id=>!s.users.some(x=>x.id===id&&x.status==='启用'&&['学生端','教师端'].includes(x.role))))return s;
 const next:ModelRouting={...input,sensitiveCourseIds:[...new Set(input.sensitiveCourseIds)],allowedUserIds:[...new Set(input.allowedUserIds)],updatedAt:new Date().toISOString()};
 return audit({...s,modelRouting:next},actor,'更新模型场景路由');
}
export function resolveModelRoute(s:Store,u:User,scene:RoutingScene,courseId?:number,requirePointRates=false):{modelId?:number;local:boolean;error?:string}{
 const actor=activeUser(s,u.id),r=routingFor(s),local=courseId!==undefined&&r.sensitiveCourseIds.includes(courseId);
 if(!actor||!['学生端','教师端'].includes(actor.role))return {local,error:'无调用权限'};
 if(courseId!==undefined&&!s.courses.some(c=>c.id===courseId&&s.classes.some(b=>b.id===c.classId&&(actor.role==='教师端'?classHasTeacher(b,actor.id):b.studentIds.includes(actor.id)))))return {local,error:'无课程权限'};
 if(r.restrictUsers&&!r.allowedUserIds.includes(actor.id))return {local,error:'未列入模型调用白名单'};
 const pinned=courseId===undefined?undefined:r.courseModels?.[courseId];
 const id=pinned??(r.automaticRouting?automaticTextModels(s,'general',local,requirePointRates,r.smartRouting?.preferLowCost??true)[0]?.id:r.scenes[scene]??r.defaultModelId);
 if(id===undefined)return {local,error:'尚未配置模型路由'};
 const model=s.models.find(m=>m.id===id&&m.enabled);
 if(!model)return {local,error:'路由模型已停用'};
 if(!supportsText(model))return {local,error:'路由模型不支持文本对话'};
 if(!configuredModel(model))return {local,error:'路由模型尚未完成接入配置'};
 const connection=modelConnection(model);
 // Explicit connection settings take precedence over legacy endpoint entries.
 const localModel=connection?isLocalConnection(connection)&&validConnection(connection):
  !!r.localEndpoints[id]&&validConnection({kind:'local-compatible',endpoint:r.localEndpoints[id]});
 if(local&&!localModel)return {local,error:'敏感课程要求本地模型，请配置本地路由'};
 return {modelId:id,local:localModel};
}

// Uses saved policy only. This preview never sends a model request.
export function previewConversationRoute(s:Store,u:User,scene:RoutingScene,request:{text:string;hasImage:boolean},courseId?:number){
 const r=routingFor(s),base=resolveModelRoute(s,u,scene,courseId);
 if(base.error&&['无调用权限','无课程权限','未列入模型调用白名单'].includes(base.error))return {error:base.error};
 const pinnedId=courseId===undefined?undefined:r.courseModels?.[courseId];
 const fallbackId=r.scenes[scene]??r.defaultModelId;
 const localOnly=courseId!==undefined&&r.sensitiveCourseIds.includes(courseId);
 const visionId=request.hasImage?capabilityCandidates(s,r.capabilityRoutes,'vision',localOnly)[0]?.id:undefined;
 const decision=smartDecision(s,r.smartRouting,request,{pinnedId,fallbackId,localOnly,visionId,automatic:r.automaticRouting});
 if(decision.error)return {error:decision.error};
 if(decision.source!=='smart'&&decision.source!=='automatic'&&decision.source!=='capability'&&base.error)return {error:base.error};
 const model=s.models.find(m=>m.id===decision.modelId&&m.enabled&&configuredModel(m));
 if(!model||localOnly&&!isLocalConnection(modelConnection(model))||request.hasImage&&!supportsVision(model))return {error:'没有符合本轮要求的模型。'};
 return {modelId:model.id,local:isLocalConnection(modelConnection(model)),source:decision.source,group:decision.group,fallbackToGeneral:decision.fallbackToGeneral};
}
