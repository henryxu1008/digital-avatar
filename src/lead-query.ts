import {promisifyRequest as read} from 'idb-keyval';
import {schoolLeads,schoolLeadDetail,caseWrite} from './school-cases.ts';
import {followLead} from './consultation.ts';
import type {User,Store,Lead,LeadStatus} from './identity.ts';
import {activityRow,activityKey,activityChange} from './activity-records.ts';
import {commitActivity,currentProject,flushLearningWrites,historyContext} from './local-persistence.ts';
import {useTable,StoreConflict} from './history-storage.ts';
import {patchFor,type Cell} from './learning-database.ts';
import {readHistoryPage} from './history-page.ts';
import {batches,readOperations} from './operations-query.ts';
import {leadRange,ops,requestKey,span} from './operations-projection.ts';

export async function receiptFor(ownerId:string,productId:string|undefined,requestId:string,avatarId=0){
 await flushLearningWrites();
 const store=currentProject(),ctx=historyContext(store);
 if(!ctx)return store.leads?.find(r=>r.ownerId===ownerId&&r.productId===productId&&(!!productId||r.avatarId===avatarId)&&r.requestId===requestId)?.id;
 const id=await useTable('readonly',table=>read<string|undefined>(table.get(requestKey(ctx.space,{ownerId,productId,requestId,avatarId}))));
 ctx.check();
 return id;
}

export async function leadPage(store:Store,user:User,filters:{source:string;status:string;term:string;page:number},signal:AbortSignal){
 if(store.school)return schoolLeads(user,filters,signal);
 return readOperations(store,user.id,'author',signal,async(table,space,check)=>{
  const {term,page}=filters;
  const by=(s:string)=>s==='全部'?'':s;
  const bounds=span(leadRange(space,user.id,by(filters.source),by(filters.status)));
  const [total,pending,following,waiting,won,completed,closed]=await Promise.all(
   ['','待跟进','跟进中','待成交','已成交','已完成','已关闭'].map(status=>read(table.count(span(leadRange(space,user.id,'',status))))));
  const counts={total,pending,following,waiting,won,completed,closed};
  const sources:[string,string][]=[];
  await batches(table,span([space,ops,'source',user.id]),check,async(_,keys)=>{
   const names=await Promise.all(keys.map(k=>read<string>(table.get([space,ops,'source-name',user.id,k.at(-1)!]))));
   keys.forEach((k,i)=>sources.push([String(k.at(-1)),names[i]]));
  });
  const count=term?undefined:await read(table.count(bounds));
  const list=await readHistoryPage<Lead>(async(visit,_signal,offset)=>{
   await batches<Lead>(table,bounds,check,async summaries=>{
    const rows=term?await Promise.all(summaries.map(async item=>{
     const cell=await read<Cell>(table.get([space,activityKey('leads',item.id)]));
     return activityRow<'leads'>(cell).row;
    })):summaries;
    for(const row of rows){
     if(row.ownerId!==user.id)throw new StoreConflict();
     if(term&&![row.name,row.need,row.productName||row.avatarName,row.contact,row.id].join(' ').includes(term))continue;
     if(visit({...row,need:'',followups:[]})===false)return false;
    }
   },offset,15);
  },page,count,signal);
  return {counts,sources,list};
 });
}
export function leadDetail(store:Store,user:User,id:string,signal:AbortSignal){
 if(store.school)return schoolLeadDetail(user,id,signal);
 return readOperations(store,user.id,'author',signal,async(table,space)=>{
  const cell=await read<Cell|undefined>(table.get([space,activityKey('leads',id)]));
  if(!cell)return;
  const {row}=activityRow<'leads'>(cell);
  return row.ownerId===user.id?{row,cell}:undefined;
 });
}
export async function updateLead(store:Store,user:User,cell:Cell,status:LeadStatus,note:string){
 if(store.school){
  await caseWrite(store,{action:'ops-update',id:cell.key,expectedRevision:Number(cell.tag),
   decision:status==='跟进中'?'follow':'close',note:note.trim(),...(status==='已完成'?{completed:true}:{})});
  return;
 }
 const ctx=historyContext(store),{row,rank}=activityRow<'leads'>(cell);
 if(!ctx||ctx.actor!==user.id||row.ownerId!==user.id)throw new StoreConflict();
 ctx.check();
 const scoped={...store,leads:[row]};
 const next=followLead(scoped,user,row.id,status,note);
 if(next===scoped||!next.leads?.length)throw new StoreConflict();
 const patch=patchFor([activityChange('leads',next.leads[0],rank)],new Map([[cell.key,cell]]));
 await commitActivity(store,patch);
}
