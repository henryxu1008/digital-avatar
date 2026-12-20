import type {Model,Store} from './identity.ts';
import {configuredModel,isLocalConnection,modelConnection} from './model-connection.ts';
import {supportsVision} from './smart-model-routing.ts';
import {mediaTasks,mediaModelAvailable} from './media-billing.ts';
import type {MediaTask} from './media-billing.ts';
import {automaticRoutingEnabled} from './routing-mode.ts';
import {mediaRoleAllowed} from './media-channel.ts';

export const routedCapabilities=['vision',...mediaTasks] as const;
export type RoutedCapability=typeof routedCapabilities[number];
export type CapabilityRoutes=Partial<Record<RoutedCapability,number[]>>;
export const capabilityLabels:Record<RoutedCapability,string>={vision:'图片理解','image-generation':'图片生成','speech-synthesis':'语音合成','video-generation':'视频生成'};
export function capabilityEligible(m:Model,task:RoutedCapability,localOnly=false){
 if(!m.enabled)return false;
 if(task==='vision')return configuredModel(m)&&supportsVision(m)&&(!localOnly||isLocalConnection(modelConnection(m)));
 return mediaModelAvailable(m,task)&&(!localOnly||m.mediaBilling?.scope==='local');
}
export function capabilityCandidates(s:Store,routes:CapabilityRoutes|undefined,task:RoutedCapability,localOnly=false):Model[]{
 return [...new Set(routes?.[task]||[])].flatMap(id=>{
  const m=s.models.find(x=>x.id===id);
  return m&&capabilityEligible(m,task,localOnly)?[m]:[];
 });
}
export function capabilityRouteIssues(s:Store,routes?:CapabilityRoutes):string[]{
 if(!routes)return [];
 return Object.entries(routes).flatMap(([key,ids])=>{
  if(!routedCapabilities.includes(key as RoutedCapability)||!Array.isArray(ids))return ['存在无效的能力路由'];
  const task=key as RoutedCapability;
  return ids.length>4||new Set(ids).size!==ids.length||ids.some(id=>!s.models.some(m=>m.id===id&&capabilityEligible(m,task)))
   ?[capabilityLabels[task]+'的模型已失效、重复或不适用']:[];
 });
}
export function pruneCapabilityRoutes(s:Store,routes:CapabilityRoutes):CapabilityRoutes{
 return Object.fromEntries(routedCapabilities.map(task=>[task,capabilityCandidates(s,routes,task).slice(0,4).map(m=>m.id)]).filter(([,ids])=>ids.length));
}
export function automaticMediaModels(s:Store,task:MediaTask,role?:string):Model[]{
 return s.models.filter(m=>mediaModelAvailable(m,task)&&(!role||mediaRoleAllowed(m.mediaBilling?.roles,role)))
  .sort((a,b)=>Number(a.mediaBilling!.rates[task])-Number(b.mediaBilling!.rates[task])||a.id-b.id);
}
export function mediaRouteModel(s:Store,task:MediaTask,role?:string):Model|undefined{
 const allowed=(m:Model)=>!role||mediaRoleAllowed(m.mediaBilling?.roles,role);
 if(automaticRoutingEnabled(s))return automaticMediaModels(s,task,role)[0];
 const routes=s.modelRouting?.capabilityRoutes;
 return capabilityCandidates(s,routes,task).find(allowed)||(!routes?.[task]?.length?s.models.find(m=>mediaModelAvailable(m,task)&&allowed(m)):undefined);
}
