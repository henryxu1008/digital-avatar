import {serviceProductUsed} from './commerce-index.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
import type {DiscoverAgent} from './agent-directory.ts';
import {enabledServiceCategories,validTokenRate} from './service-policy.ts';
import {contentBlocked} from './content-safety.ts';
import {hasPricedModels} from './model-point-pricing.ts';
export type PlatformService={id:string;agentId:string;name:string;description:string;category:string;inputRate:string;outputRate:string;pricingMode?:'model'|'product';published:boolean;version:string};
export function savePlatformService(s:Store,u:User,agents:DiscoverAgent[],d:Omit<PlatformService,'id'|'version'|'published'>&{id?:string},publish:boolean):Store{
 const actor=activeUser(s,u.id),old=s.platformServices?.find(x=>x.id===d.id);
 const rate=validTokenRate;
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||d.id&&!old||!d.name.trim()||d.name.trim().length>80||d.description.length>1000)return s;
 if((d.agentId||publish)&&!agents.some(a=>a.id===d.agentId&&!a.ownerId&&a.courseId===undefined))return s;
 if((d.category||publish)&&!enabledServiceCategories(s).includes(d.category)||
  (d.pricingMode==='model'?publish&&!hasPricedModels(s):((d.inputRate||publish)&&!rate(d.inputRate)||(d.outputRate||publish)&&!rate(d.outputRate)))||publish&&!d.description.trim())return s;
 if(publish&&contentBlocked(s,d.name+' '+d.description,'公开发布'))return s;
 if((s.platformServices||[]).some(x=>x.id!==d.id&&x.name.toLocaleLowerCase()===d.name.trim().toLocaleLowerCase()))return s;
 const item:PlatformService={...d,name:d.name.trim(),description:d.description.trim(),id:old?.id||crypto.randomUUID(),version:crypto.randomUUID(),published:publish};
 return audit({...s,platformServices:old?(s.platformServices||[]).map(x=>x.id===old.id?item:x):[item,...(s.platformServices||[])]},actor,(publish?'发布':'保存')+'平台服务 '+item.name);
}
export function removePlatformService(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id),item=s.platformServices?.find(x=>x.id===id);
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!item||item.published||serviceProductUsed(s,'platform',id))return s;
 const services=(s.platformServices||[]).filter(x=>x.id!==id);
 const agents=services.some(x=>x.agentId===item.agentId)?s.platformAgents:(s.platformAgents||[]).filter(a=>a.id!==item.agentId);
 return audit({...s,platformServices:services,platformAgents:agents},actor,'删除未使用的平台服务 '+item.name);
}
export function unpublishPlatformService(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id);if(!actor||!canManageAdminPage(s,actor,'商品管理')||!s.platformServices?.some(x=>x.id===id&&x.published))return s;
 return audit({...s,platformServices:s.platformServices.map(x=>x.id===id?{...x,published:false,version:crypto.randomUUID()}:x)},actor,'下架平台服务 '+id);
}
