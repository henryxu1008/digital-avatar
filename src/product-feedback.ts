import {serviceProductUsed} from './commerce-index.ts';
import {canManageAdminPage} from './admin-roles.ts';
import type {Store,User} from './identity.ts';
import {activeUser,isFull,audit} from './identity.ts';
import {principalKey} from './market-conversations.ts';
import type {MarketPrincipal} from './market-conversations.ts';
export type ProductFeedback={id:string;ownerId:string;productId:string;buyerId:string;rating:number;comment:string;resolution?:string;updatedAt:string};
export function saveProductFeedback(s:Store,p:MarketPrincipal,ownerId:string,productId:string,rating:number,comment:string):Store{
 const buyerId=principalKey(s,p),text=comment.trim();
 if(!buyerId||!Number.isInteger(rating)||rating<1||rating>5||!text||text.length>1000||!serviceProductUsed(s,ownerId,productId,buyerId))return s;
 const all=s.productFeedback||[],old=all.find(x=>x.buyerId===buyerId&&x.ownerId===ownerId&&x.productId===productId);
 const item:ProductFeedback={id:old?.id||crypto.randomUUID(),ownerId,productId,buyerId,rating,comment:text,updatedAt:new Date().toISOString()};
 return {...s,productFeedback:old?all.map(x=>x.id===old.id?item:x):[item,...all]};
}
export function resolveProductFeedback(s:Store,u:User,id:string,resolution:string):Store{
 const actor=activeUser(s,u.id),text=resolution.trim();
 if(!actor||!canManageAdminPage(s,actor,'商品管理')||!text||text.length>1000||!s.productFeedback?.some(x=>x.id===id))return s;
 return audit({...s,productFeedback:s.productFeedback.map(x=>x.id===id?{...x,resolution:text}:x)},actor,'处理服务评价 '+id);
}
