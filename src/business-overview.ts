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
 const leads=allowed?ownLeads(s,actor).filter(l=>inRange(l.createdAt)):[];
 const pendingLeads=allowed?ownLeads(s,actor).filter(l=>l.status==='待跟进'):[];
 const visits=allowed?(s.pageVisits||[]).filter(v=>v.ownerId===actor.id&&inRange(v.time)):[];
 // The business dashboard measures sales. Purchases remain visible in order management.
 const orders=allowed?ordersFor(s,actor).filter(o=>(!o.sellerId||o.sellerId===actor.id)&&inRange(o.createdAt)):[];
 const products=allowed?productsFor(s,actor):[];
 const usage=allowed?(s.serviceUsage||[]).filter(x=>x.ownerId===actor.id&&inRange(x.time)):[];
 const revenue=Math.round(usage.reduce((n,x)=>n+(x.authorShare??x.points),0)*10000)/10000;
 const avatars=allowed?s.personal[actor.id]?.avatars||[]:[];
 const ids=new Set([...visits.map(v=>v.avatarId),...leads.map(l=>l.avatarId)]);
 const sources=[...ids].map(id=>({id,name:avatars.find(a=>a.id===id)?.name||leads.find(l=>l.avatarId===id)?.avatarName||'已删除分身',visits:visits.filter(v=>v.avatarId===id).length,leads:leads.filter(l=>l.avatarId===id).length}));
 return {leads,pendingLeads,visits,orders,products,usage,revenue,sources,pending:leads.filter(l=>l.status==='待跟进').length,following:leads.filter(l=>l.status==='跟进中').length,delivered:orders.filter(o=>o.status==='已交付').length,refunded:orders.filter(o=>o.status==='已退款').length};
}
