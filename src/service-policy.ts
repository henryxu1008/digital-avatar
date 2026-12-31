import {productReference} from './directory-state.ts';
import {tokenUsageUnits} from '../shared/token-points.mjs';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,isFull,audit} from './identity.ts';
import type {TrainingProduct} from './training-commerce.ts';
import {hasPricedModels,validModelPointRates} from './model-point-pricing.ts';

import {categoryTree,categoryPath,enabledCategories,applyCategoryChange,serviceCategories,type ServiceCategorySetting,type CategoryChange} from '../shared/service-categories.ts';
import {marketWorkspace} from './market-workspace-data.ts';
export {serviceCategories,type ServiceCategorySetting};
export const serviceCategorySettings=(s:Store):ServiceCategorySetting[]=>
 s.serviceCategoryRevision===1&&s.serviceCategorySettings?s.serviceCategorySettings:serviceCategories.map(name=>({name,enabled:true}));
export const serviceCategoryPath=(s:Store,name:string)=>categoryPath(serviceCategorySettings(s),name);
export const serviceCategoryTree=(s:Store)=>categoryTree(serviceCategorySettings(s));
export const enabledServiceCategories=(s:Store)=>enabledCategories(serviceCategorySettings(s));
// Include drafts and historical product versions so deleting a category cannot orphan them.
export function serviceCategoryReferences(s:Store,name:string):number{
 const official=marketWorkspace(s)?.state.categories;
 if(official)return official.references?.find(r=>r.name===name)?.count??0;
 return (s.platformServices||[]).filter(p=>p.category===name).length+
  (productReference(s,'category',name)??s.users.reduce((n,u)=>n+(s.personal[u.id]?.trainingProducts||[]).filter(p=>
   p.policy?.category===name||p.versions?.some(v=>v.policy?.category===name)).length,0));
}
function change(s:Store,u:User,input:CategoryChange,message:string){
 const actor=activeUser(s,u.id);
 if(!actor||!canManageAdminPage(s,actor,'商品管理'))return s;
 const next=applyCategoryChange(serviceCategorySettings(s),input,name=>serviceCategoryReferences(s,name)>0);
 return next?audit({...s,serviceCategorySettings:next,serviceCategoryRevision:1},actor,message):s;
}
export function deleteServiceCategory(s:Store,u:User,name:string){
 return change(s,u,{kind:'remove',name},'删除业务分类 '+name);
}
export function updateServiceCategory(s:Store,u:User,name:string,enabled:boolean,create=false,parent?:string){
 return change(s,u,create?{kind:'add',name,enabled,parent}:{kind:'toggle',name,enabled},(create?'新增':enabled?'启用':'停用')+'业务分类 '+name.trim());
}
export function renameServiceCategory(s:Store,u:User,name:string,value:string){
 return change(s,u,{kind:'rename',name,value},'重命名业务分类 '+name+' → '+value.trim());
}
export function moveServiceCategory(s:Store,u:User,name:string,direction:-1|1){
 return change(s,u,{kind:'move',name,direction},'调整业务分类顺序 '+name);
}
export function reparentServiceCategory(s:Store,u:User,name:string,parent?:string){
 return change(s,u,{kind:'parent',name,parent},'调整业务分类上级 '+name);
}
export type ServicePolicy={category:string;inputRate:string;outputRate:string;freeCourseIds:number[];courseId?:number;pricingMode?:'model'|'product'|'markup';multiplier?:string};
export type ServiceUsage={id:string;sessionId:string;productId:string;productName:string;version:string;ownerId:string;buyerId:string;inputRate:string;outputRate:string;inputTokens:number;outputTokens:number;points:number;basePoints?:number;pricingMultiplier?:string;freeReason?:string;commission?:number;authorShare?:number;platformRetained?:number;commissionRate?:number;commissionVersion?:string;courseId?:number;learningMode?:string;assistantConfig?:{welcome:string;thinking:boolean;search:boolean;guidance:string};time:string;estimated:boolean;modelProvider?:string;modelName?:string;fallbackFrom?:string;fallbackReason?:string;requestMs?:number};
export const validTokenRate=(v:string)=>/^\d{1,4}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0;
export const validMarkupMultiplier=(v?:string)=>!!v&&/^\d{1,3}(?:\.\d{1,4})?$/.test(v)&&Number(v)>=1&&Number(v)<=100;
export const usesModelRates=(p?:Pick<ServicePolicy,'pricingMode'>)=>p?.pricingMode==='model'||p?.pricingMode==='markup';
export function validServicePolicy(s:Store,u:User,p:ServicePolicy,allowDisabled=false){
 const actor=activeUser(s,u.id),rate=validTokenRate;
 const categoryValid=allowDisabled?!!p.category&&p.category.length<=20:enabledServiceCategories(s).includes(p.category);
 if(!actor||!['教师端','学生端'].includes(actor.role)||!categoryValid||(usesModelRates(p)?!hasPricedModels(s)||p.pricingMode==='markup'&&!validMarkupMultiplier(p.multiplier):!rate(p.inputRate)||!rate(p.outputRate)))return false;
 const allowed=actor.role==='教师端'?courseIds(s,actor):[];
 return Array.isArray(p.freeCourseIds)&&p.freeCourseIds.every(id=>allowed.includes(id))&&(p.courseId===undefined||allowed.includes(p.courseId));
}
export function serviceFreeReason(s:Store,buyerId:string,ownerId:string,p:TrainingProduct):string|undefined{
 return undefined;
}
// The local prototype has no model usage receipt. This estimate is explicitly labelled in the UI.
export function estimateTokens(text:string){return Math.max(1,Math.ceil(Array.from(text).length/2))}
export function serviceCost(p:ServicePolicy,input:number,output:number){return tokenUsageUnits(p,input,output)/10000}
