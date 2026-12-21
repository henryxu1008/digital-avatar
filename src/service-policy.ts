import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,isFull,audit} from './identity.ts';
import type {TrainingProduct} from './training-commerce.ts';
import {hasPricedModels,validModelPointRates} from './model-point-pricing.ts';

export const serviceCategories=['经济学与管理学'] as const;
export type ServiceCategorySetting={name:string;enabled:boolean};
export const serviceCategorySettings=(s:Store):ServiceCategorySetting[]=>
 s.serviceCategoryRevision===1&&s.serviceCategorySettings?s.serviceCategorySettings:serviceCategories.map(name=>({name,enabled:true}));
export const enabledServiceCategories=(s:Store)=>serviceCategorySettings(s).filter(c=>c.enabled).map(c=>c.name);
// Include drafts and historical product versions so deleting a category cannot orphan them.
export function serviceCategoryReferences(s:Store,name:string):number{
 return (s.platformServices||[]).filter(p=>p.category===name).length+
  s.users.reduce((n,u)=>n+(s.personal[u.id]?.trainingProducts||[]).filter(p=>
   p.policy?.category===name||p.versions?.some(v=>v.policy?.category===name)).length,0);
}
export function deleteServiceCategory(s:Store,u:User,name:string):Store{
 const actor=activeUser(s,u.id),settings=serviceCategorySettings(s),item=settings.find(c=>c.name===name);
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!item||serviceCategoryReferences(s,name)>0||
  item.enabled&&!settings.some(c=>c.name!==name&&c.enabled))return s;
 return audit({...s,serviceCategorySettings:settings.filter(c=>c.name!==name),serviceCategoryRevision:1},actor,'删除业务分类 '+name);
}
export function updateServiceCategory(s:Store,u:User,name:string,enabled:boolean,create=false):Store{
 const actor=activeUser(s,u.id),settings=serviceCategorySettings(s),value=name.trim();
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!value||value.length>20||['全部','未分类','群聊'].includes(value))return s;
 const old=settings.find(c=>c.name===value);
 if(create?!!old:!old)return s;
 if(!enabled&&!settings.some(c=>c.name!==value&&c.enabled))return s;
 if(old?.enabled===enabled)return s;
 const next=create?[...settings,{name:value,enabled}]:settings.map(c=>c.name===value?{...c,enabled}:c);
 return audit({...s,serviceCategorySettings:next,serviceCategoryRevision:1},actor,(create?'新增':enabled?'启用':'停用')+'业务分类 '+value);
}
export type ServicePolicy={category:string;inputRate:string;outputRate:string;freeCourseIds:number[];courseId?:number;pricingMode?:'model'|'product'};
export type ServiceUsage={id:string;sessionId:string;productId:string;productName:string;version:string;ownerId:string;buyerId:string;inputRate:string;outputRate:string;inputTokens:number;outputTokens:number;points:number;freeReason?:string;commission?:number;authorShare?:number;platformRetained?:number;commissionRate?:number;commissionVersion?:string;courseId?:number;learningMode?:string;assistantConfig?:{welcome:string;thinking:boolean;search:boolean;guidance:string};time:string;estimated:boolean;modelProvider?:string;modelName?:string;fallbackFrom?:string;fallbackReason?:string;requestMs?:number};
export const validTokenRate=(v:string)=>/^\d{1,4}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0;
export function validServicePolicy(s:Store,u:User,p:ServicePolicy,allowDisabled=false){
 const actor=activeUser(s,u.id),rate=validTokenRate;
 const categoryValid=allowDisabled?!!p.category&&p.category.length<=20:enabledServiceCategories(s).includes(p.category);
 if(!actor||!['教师端','学生端'].includes(actor.role)||!categoryValid||(p.pricingMode==='model'?!hasPricedModels(s):!rate(p.inputRate)||!rate(p.outputRate)))return false;
 const allowed=actor.role==='教师端'?courseIds(s,actor):[];
 return Array.isArray(p.freeCourseIds)&&p.freeCourseIds.every(id=>allowed.includes(id))&&(p.courseId===undefined||allowed.includes(p.courseId));
}
export function serviceFreeReason(s:Store,buyerId:string,ownerId:string,p:TrainingProduct):string|undefined{
 return undefined;
}
// The local prototype has no model usage receipt. This estimate is explicitly labelled in the UI.
export function estimateTokens(text:string){return Math.max(1,Math.ceil(Array.from(text).length/2))}
export function serviceCost(p:ServicePolicy,input:number,output:number){const raw=input*Number(p.inputRate)+output*Number(p.outputRate);return raw>0?Math.max(0.0001,Math.round(raw*10)/10000):0}
