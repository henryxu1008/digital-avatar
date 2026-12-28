import {productReference} from './directory-state.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,courseIds,isFull,audit} from './identity.ts';
import type {TrainingProduct} from './training-commerce.ts';
import {hasPricedModels,validModelPointRates} from './model-point-pricing.ts';

export const serviceCategories=['经济学与管理学'] as const;
export type ServiceCategorySetting={name:string;enabled:boolean;parent?:string};
export const serviceCategorySettings=(s:Store):ServiceCategorySetting[]=>
 s.serviceCategoryRevision===1&&s.serviceCategorySettings?s.serviceCategorySettings:serviceCategories.map(name=>({name,enabled:true}));
// Names remain stable product references. Parent links support any depth.
export function serviceCategoryPath(s:Store,name:string):string[]{
 const rows=serviceCategorySettings(s),byName=new Map(rows.map(c=>[c.name,c]));
 const path:string[]=[],seen=new Set<string>();let current:string|undefined=name;
 while(current&&!seen.has(current)){
  seen.add(current);path.unshift(current);
  const row=byName.get(current);if(!row)break;
  current=row.parent;
 }
 return path;
}
export function serviceCategoryTree(s:Store):ServiceCategorySetting[]{
 const rows=serviceCategorySettings(s),children=new Map<string,ServiceCategorySetting[]>();
 for(const row of rows){const key=row.parent||'';children.set(key,[...(children.get(key)||[]),row])}
 const stack=[...(children.get('')||[])].reverse(),result:ServiceCategorySetting[]=[],seen=new Set<string>();
 while(stack.length){const row=stack.pop()!;if(seen.has(row.name))continue;seen.add(row.name);result.push(row);
  stack.push(...[...(children.get(row.name)||[])].reverse());
 }
 return result;
}
export const enabledServiceCategories=(s:Store)=>{
 const enabled=new Set<string>(),result:string[]=[];
 for(const row of serviceCategoryTree(s))if(row.enabled&&(!row.parent||enabled.has(row.parent))){enabled.add(row.name);result.push(row.name)}
 return result;
};
// Include drafts and historical product versions so deleting a category cannot orphan them.
export function serviceCategoryReferences(s:Store,name:string):number{
 return (s.platformServices||[]).filter(p=>p.category===name).length+
  (productReference(s,'category',name)??s.users.reduce((n,u)=>n+(s.personal[u.id]?.trainingProducts||[]).filter(p=>
   p.policy?.category===name||p.versions?.some(v=>v.policy?.category===name)).length,0));
}
export function deleteServiceCategory(s:Store,u:User,name:string):Store{
 const actor=activeUser(s,u.id),settings=serviceCategorySettings(s),item=settings.find(c=>c.name===name);
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!item||settings.some(c=>c.parent===name)||serviceCategoryReferences(s,name)>0)return s;
 return audit({...s,serviceCategorySettings:settings.filter(c=>c.name!==name),serviceCategoryRevision:1},actor,'删除业务分类 '+name);
}
export function updateServiceCategory(s:Store,u:User,name:string,enabled:boolean,create=false,parent?:string):Store{
 const actor=activeUser(s,u.id),settings=serviceCategorySettings(s),value=name.trim();
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!value||value.length>20||['全部','未分类','群聊'].includes(value))return s;
 const old=settings.find(c=>c.name===value);
 if(create&&parent&&!enabledServiceCategories(s).includes(parent))return s;
 if(!create&&enabled&&old?.parent&&!enabledServiceCategories(s).includes(old.parent))return s;
 if(create?!!old:!old)return s;
 if(old?.enabled===enabled)return s;
 const next=create?[...settings,{name:value,enabled,...(parent?{parent}:{})}]:settings.map(c=>c.name===value?{...c,enabled}:c);
 return audit({...s,serviceCategorySettings:next,serviceCategoryRevision:1},actor,(create?'新增':enabled?'启用':'停用')+'业务分类 '+value);
}
export function renameServiceCategory(s:Store,u:User,name:string,newName:string):Store{
 const actor=activeUser(s,u.id),rows=serviceCategorySettings(s),value=newName.trim();
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!rows.some(c=>c.name===name)||!value||value.length>20||
  ['全部','未分类','群聊'].includes(value)||rows.some(c=>c.name===value)||serviceCategoryReferences(s,name)>0)return s;
 return audit({...s,serviceCategoryRevision:1,serviceCategorySettings:rows.map(c=>({...c,name:c.name===name?value:c.name,...(c.parent===name?{parent:value}:{})}))},actor,'重命名业务分类 '+name+' → '+value);
}
export function moveServiceCategory(s:Store,u:User,name:string,direction:-1|1):Store{
 const actor=activeUser(s,u.id),rows=serviceCategorySettings(s),item=rows.find(c=>c.name===name);
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!item)return s;
 const siblings=rows.filter(c=>c.parent===item.parent),index=siblings.findIndex(c=>c.name===name),other=siblings[index+direction];
 if(!other)return s;
 const next=[...rows],a=next.indexOf(item),b=next.indexOf(other);[next[a],next[b]]=[next[b],next[a]];
 return audit({...s,serviceCategoryRevision:1,serviceCategorySettings:next},actor,'调整业务分类顺序 '+name);
}
export function reparentServiceCategory(s:Store,u:User,name:string,parent?:string):Store{
 const actor=activeUser(s,u.id),rows=serviceCategorySettings(s),item=rows.find(c=>c.name===name);
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!item||(item.parent||'')===(parent||''))return s;
 if(parent&&(!enabledServiceCategories(s).includes(parent)||serviceCategoryPath(s,parent).includes(name)))return s;
 const next=rows.map(c=>c.name===name?{...c,parent:parent||undefined}:c);
 return audit({...s,serviceCategorySettings:next,serviceCategoryRevision:1},actor,'调整业务分类上级 '+name);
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
export function serviceCost(p:ServicePolicy,input:number,output:number){const raw=input*Number(p.inputRate)+output*Number(p.outputRate);return raw>0?Math.max(0.0001,Math.round(raw*10)/10000):0}
