import {activeUser} from './identity.ts';
import type {Store} from './identity.ts';
import {productsFor,trainingPublishIssue} from './training-commerce.ts';
import type {MarketEntry} from './market-conversations.ts';

// Public marketplace products only. Course services and private shares have separate scopes.
export function publishedMarketplaceProduct(s:Store,ownerId:string,productId:string,avatarId:number){
 const owner=activeUser(s,ownerId);
 if(!owner)return;
 const product=productsFor(s,owner).find(p=>p.id===productId&&p.avatarId===avatarId&&p.status==='已发布'&&p.policy&&p.policy.courseId===undefined);
 return product&&!trainingPublishIssue(s,owner,product,true)?product:undefined;
}

export function recordProductVisit(s:Store,ownerId:string,productId:string,avatarId:number,visitId:string,viewerId?:string):Store{
 if(viewerId===ownerId||!visitId||!publishedMarketplaceProduct(s,ownerId,productId,avatarId)||(s.pageVisits||[]).some(v=>v.id===visitId))return s;
 return {...s,pageVisits:[{id:visitId,ownerId,avatarId,productId,source:'资源广场',time:new Date().toISOString()},...(s.pageVisits||[])]};
}

export function recordMarketplaceEntry(s:Store,entry:MarketEntry|undefined,viewerId?:string):Store{
 if(!entry?.key.startsWith('service:')||!entry.ownerId||entry.avatarId===undefined||!entry.products[0])return s;
 return recordProductVisit(s,entry.ownerId,entry.products[0].id,entry.avatarId,crypto.randomUUID(),viewerId);
}


export const serviceShareHash=(key:string)=>'#/service/'+encodeURIComponent(key);
export function parseServiceShare(hash:string):string|null{
 if(!hash.startsWith('#/service/'))return null;
 try{return decodeURIComponent(hash.slice(10))||null}catch{return null}
}
export function recordSharedServiceVisit(s:Store,entry:MarketEntry|undefined,id:string,viewerId?:string):Store{
 if(!entry?.ownerId||entry.avatarId===undefined||!entry.key.startsWith('service:')||viewerId===entry.ownerId||!id||(s.pageVisits||[]).some(v=>v.id===id))return s;
 const product=publishedMarketplaceProduct(s,entry.ownerId,entry.products[0]?.id,entry.avatarId);
 if(!product)return s;
 return {...s,pageVisits:[{id,ownerId:entry.ownerId,avatarId:entry.avatarId,productId:product.id,productName:product.name,source:'分享链接',time:new Date().toISOString()},...(s.pageVisits||[])]};
}
