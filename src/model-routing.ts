import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
import {classHasTeacher} from './class-teachers.ts';
import {modelConnection,isLocalConnection,validConnection} from './model-connection.ts';
export const routingScenes=['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺','通用对话'] as const;
export type RoutingScene=typeof routingScenes[number];
export type ModelRouting={defaultModelId?:number;scenes:Partial<Record<RoutingScene,number>>;localEndpoints:Record<number,string>;sensitiveCourseIds:number[];allowedUserIds:string[];restrictUsers:boolean;allowCourseWebSearch?:boolean;updatedAt?:string};
export const emptyRouting=():ModelRouting=>({scenes:{},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false});
export function routingFor(s:Store){return s.modelRouting||emptyRouting()}
export function courseWebSearchPolicy(s:Store,courseId:number):{allowed:boolean;reason:string}{
 const r=routingFor(s);
 if(r.sensitiveCourseIds.includes(courseId))return {allowed:false,reason:'敏感课程禁止外网检索'};
 if(!r.allowCourseWebSearch)return {allowed:false,reason:'学校尚未允许课程联网检索'};
 return {allowed:true,reason:'学校已允许课程联网检索'};
}
export function saveRouting(s:Store,u:User,input:ModelRouting,page:'场景路由'|'本地模型'='场景路由'):Store{
 const actor=activeUser(s,u.id);if(!actor||!canManageAdminPage(s,actor,page))return s;
 const existing=routingFor(s);
 input=page==='本地模型'?{...existing,localEndpoints:input.localEndpoints}:{...input,localEndpoints:existing.localEndpoints};
 const valid=(id:number)=>s.models.some(m=>m.id===id&&m.enabled);
 if(input.defaultModelId!==undefined&&!valid(input.defaultModelId))return s;
 if(Object.entries(input.scenes).some(([k,v])=>!routingScenes.includes(k as RoutingScene)||!valid(v)))return s;
 if(Object.entries(input.localEndpoints).some(([id,url])=>!s.models.some(m=>m.id===+id)||!validEndpoint(url)))return s;
 if(input.sensitiveCourseIds.some(id=>!s.courses.some(c=>c.id===id))||input.allowedUserIds.some(id=>!s.users.some(x=>x.id===id&&x.status==='启用'&&['学生端','教师端'].includes(x.role))))return s;
 const next:ModelRouting={...input,sensitiveCourseIds:[...new Set(input.sensitiveCourseIds)],allowedUserIds:[...new Set(input.allowedUserIds)],updatedAt:new Date().toISOString()};
 return audit({...s,modelRouting:next},actor,page==='本地模型'?'更新本地模型配置':'更新模型场景路由');
}
function validEndpoint(v:string){try{const u=new URL(v);return ['http:','https:'].includes(u.protocol)&&!!u.hostname&&!u.username&&!u.password&&!u.search&&!u.hash}catch{return false}}
export function resolveModelRoute(s:Store,u:User,scene:RoutingScene,courseId?:number):{modelId?:number;local:boolean;error?:string}{
 const actor=activeUser(s,u.id),r=routingFor(s),local=courseId!==undefined&&r.sensitiveCourseIds.includes(courseId);
 if(!actor||!['学生端','教师端'].includes(actor.role))return {local,error:'无调用权限'};
 if(courseId!==undefined&&!s.courses.some(c=>c.id===courseId&&s.classes.some(b=>b.id===c.classId&&(actor.role==='教师端'?classHasTeacher(b,actor.id):b.studentIds.includes(actor.id)))))return {local,error:'无课程权限'};
 if(r.restrictUsers&&!r.allowedUserIds.includes(actor.id))return {local,error:'未列入模型调用白名单'};
 const id=r.scenes[scene]??r.defaultModelId;
 if(id===undefined)return {local,error:'尚未配置模型路由'};
 const model=s.models.find(m=>m.id===id&&m.enabled);
 if(!model)return {local,error:'路由模型已停用'};
 const connection=modelConnection(model);
 // Explicit connection settings take precedence over legacy endpoint entries.
 const localModel=connection?isLocalConnection(connection)&&validConnection(connection):
  !!r.localEndpoints[id]&&validConnection({kind:'local-compatible',endpoint:r.localEndpoints[id]});
 if(local&&!localModel)return {local,error:'敏感课程要求本地模型，请配置本地路由'};
 return {modelId:id,local:localModel};
}
