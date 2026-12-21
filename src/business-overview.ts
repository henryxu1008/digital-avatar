import type {Store,User} from './identity.ts';
import {activeUser} from './identity.ts';
import {isPersonalUser} from './personal-access.ts';
import {ownLeads} from './consultation.ts';
import {productsFor,ordersFor} from './training-commerce.ts';

export function weekRange(offset=0,now=new Date()){
 const start=new Date(now);start.setHours(0,0,0,0);start.setDate(start.getDate()-(start.getDay()+6)%7+offset*7);
 const end=new Date(start);end.setDate(end.getDate()+7);return {start,end};
}

export function businessOverview(s:Store,u:User,start?:Date,end?:Date){
 const actor=activeUser(s,u.id),allowed=isPersonalUser(actor);
 const inRange=(v:string)=>{const n=Date.parse(v);return Number.isFinite(n)&&(!start||n>=start.getTime())&&(!end||n<end.getTime())};
 const owned=allowed?productsFor(s,actor).filter(p=>p.policy&&p.policy.courseId===undefined):[];
 // Retain previously published products for historical reporting after withdrawal.
 const products=owned.filter(p=>p.status==='已发布'||p.status==='已下架'||p.versions?.some(v=>v.status==='已发布'));
 const ids=new Set(products.map(p=>p.id));
 const visits=allowed?(s.pageVisits||[]).filter(v=>v.ownerId===actor.id&&!!v.productId&&ids.has(v.productId)&&inRange(v.time)):[];
 const allLeads=allowed?ownLeads(s,actor).filter(l=>!!l.productId&&ids.has(l.productId)):[];
 const leads=allLeads.filter(l=>inRange(l.createdAt)),pendingLeads=allLeads.filter(l=>l.status==='待跟进');
 const orders=allowed?ordersFor(s,actor).filter(o=>o.sellerId===actor.id&&ids.has(o.productId)&&inRange(o.createdAt)):[];
 const usage=allowed?(s.serviceUsage||[]).filter(x=>x.ownerId===actor.id&&x.courseId===undefined&&ids.has(x.productId)&&x.buyerId!==actor.id&&inRange(x.time)):[];
 const revenue=Math.round(usage.reduce((n,x)=>n+(x.authorShare??0),0)*10000)/10000;
 const users=new Set(usage.map(x=>x.buyerId).filter(Boolean)).size;
 const rows=products.map(product=>{
  const productVisits=visits.filter(v=>v.productId===product.id),productUsage=usage.filter(x=>x.productId===product.id),productLeads=leads.filter(l=>l.productId===product.id),productOrders=orders.filter(o=>o.productId===product.id);
  return {product,visits:productVisits,usage:productUsage,leads:productLeads,orders:productOrders,users:new Set(productUsage.map(x=>x.buyerId).filter(Boolean)).size,revenue:Math.round(productUsage.reduce((n,x)=>n+(x.authorShare??0),0)*10000)/10000};
 });
 return {products,rows,visits,leads,pendingLeads,orders,usage,revenue,users,delivered:orders.filter(o=>o.status==='已交付').length,refunded:orders.filter(o=>o.status==='已退款').length};
}
