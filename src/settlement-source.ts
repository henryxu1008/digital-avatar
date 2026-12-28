import {scanSettlements} from './operations-query.ts';
import {commerceSnapshot} from './commerce-index.ts';
import type {ServiceBucket} from './commerce-index.ts';
import {visitCommerce,visitAdminEntries} from './commerce-history.ts';
import type {Store} from './identity.ts';
import type {TokenUsage} from './token-accounting.ts';
import {mediaTaskLabels,type MediaUsage} from './media-billing.ts';
import type {HistorySource} from './history-page.ts';
import {settlementProjection,kindName,settlementMatch,type SettlementRow} from './settlement-records.ts';

export function settlementSummary(buckets:ServiceBucket[],userId:string,admin:boolean){
 let calls=0,paid=0,points=0,share=0,retained=0,issue=false;
 for(const r of buckets){
  if(!admin&&(r.ownerId!==userId||r.buyerId===userId))continue;
  calls+=r.count;paid+=r.paid;points+=r.units;share+=r.share;retained+=r.retained;issue||=r.issue;
 }
 return {calls,paid,points:points/10000,share:share/10000,retained:retained/10000,issue};
}

export function settlementSource(store:Store,userId:string,admin:boolean,range:{start:number;end:number},models:string|undefined,issues:boolean,term:string):HistorySource<SettlementRow>{
 const project=settlementProjection(store);
 const dynamic=admin&&['平台','未记录',...Object.values(mediaTaskLabels),...store.users.map(u=>u.name),...(store.visitorAccounts??[]).map(v=>v.name)]
  .some(name=>name.toLowerCase().includes(term));
 const indexed=term&&!dynamic&&!/\s/.test(term)?term:undefined;
 return async(visit,signal,offset)=>{
  if(commerceSnapshot(store)){
   if(!admin&&(models||issues))return;
   const lane=models?(models===kindName.token?'token':models===kindName.media?'media':'model'):
    issues?'issue':admin?'service':'seller';
   let skip=term?offset:0;
   await scanSettlements(store,userId,lane,range,signal,offset-skip,(e,labels)=>{
    project.labels(labels);
    const r=e.kind==='media'?project.media(e.data as Omit<MediaUsage,'attachment'>):e.kind==='token'?
     project.token(e.data as TokenUsage):project.service(e.data as Parameters<typeof project.service>[0]);
    if(!settlementMatch(r,term,admin))return;
    if(skip){skip--;return}
    return visit(r);
   });
   return;
  }
  const all=range.start===-Infinity&&range.end===Infinity&&!term&&!issues;
  const jump=all&&admin?offset:0;
  offset-=jump;
  function emit(time:string,build:()=>SettlementRow){
   const at=Date.parse(time);
   if(at<range.start)return false;
   if(!Number.isFinite(at)||at>=range.end)return;
   const row=build();
   if(issues&&!row.issue||!settlementMatch(row,term,admin))return;
   if(offset){offset--;return}
   return visit(row);
  }
  if(models){
   if(!admin)return;
   const group=models===kindName.token?'token':models===kindName.media?'media':'model';
   if(group==='media'){
    await visitCommerce(store,userId,'media',raw=>emit(raw.time,()=>project.media(raw)),signal,{mode:'admin',offset:jump,term:indexed});
    return;
   }
   await visitAdminEntries(store,userId,group,e=>{
    if(e.kind==='token'){
     const raw=e.data as TokenUsage;
     return emit(raw.time,()=>project.token(raw));
    }
    const raw=e.data as MediaUsage;
    return emit(raw.time,()=>project.media(raw));
   },signal,jump);
  }else await visitCommerce(store,userId,'service',raw=>{
   if(!admin&&raw.buyerId===userId)return;
   return emit(raw.time,()=>project.service(raw));
  },signal,{mode:admin?'admin':'seller',offset:jump,term:indexed});
 };
}
