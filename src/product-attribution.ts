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
 return {...s,pageVisits:[{id:visitId,ownerId,avatarId,productId,time:new Date().toISOString()},...(s.pageVisits||[])]};
}

export function recordMarketplaceEntry(s:Store,entry:MarketEntry|undefined,viewerId?:string):Store{
 if(!entry?.key.startsWith('service:')||!entry.ownerId||entry.avatarId===undefined||!entry.products[0])return s;
 return recordProductVisit(s,entry.ownerId,entry.products[0].id,entry.avatarId,crypto.randomUUID(),viewerId);
}
