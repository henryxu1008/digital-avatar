import {useState,useEffect} from 'react';
import {z} from 'zod';
import {marketRequest} from './service-market-client';
import type {Store} from './identity';
import type {SupportTicket} from './service-linkage';
import {caseWrite} from './school-cases';
import {actorKey} from './remote-teaching/client';

export type DeskTicket=SupportTicket&{revision:number;withdrawn:boolean};
const iso=z.iso.datetime({offset:true}), handler=z.object({id:z.string(),name:z.string()});
const row=z.object({id:z.uuid(),revision:z.int().positive(),ownerId:z.string(),handlerId:z.string().nullish(),
 createdAt:iso,body:z.string(),status:z.enum(['open','following','closed','withdrawn']),
 form:z.object({type:z.enum(['在线咨询','预约报修']),subject:z.string(),courseId:z.int().optional(),
  resolved:z.boolean().optional(),priority:z.enum(['普通','紧急','低']).optional(),trace:z.string().optional()})});
const page=z.object({items:z.array(row),more:z.boolean()});
const audit=z.object({events:z.array(z.object({createdAt:iso,actorId:z.string(),revision:z.int().positive(),state:z.string(),note:z.string(),
 dispatch:z.object({handlerId:z.string(),priority:z.string()}).nullable()})),more:z.boolean()});
export const deskStatus=(state:string,resolved=false):SupportTicket['status']=>
 state==='closed'||state==='withdrawn'?'已关闭':state==='resolved'||resolved?'已解决':state==='following'?'处理中':'待受理';
export async function deskTickets(actorId:string,signal:AbortSignal){
 const rows=new Map<string,DeskTicket>();
 for(let offset=0;;offset+=30){
  const data=page.parse(await marketRequest({action:'ops-ticket-board',actorId,offset},undefined,signal));
  for(const r of data.items)rows.set(r.id,{id:r.id,requestId:r.id,revision:r.revision,ownerId:r.ownerId,handlerId:r.handlerId??undefined,
   createdAt:r.createdAt,description:r.body,subject:r.form.subject,kind:r.form.type,courseId:r.form.courseId,status:deskStatus(r.status,r.form.resolved),
   priority:r.form.priority,trace:r.form.trace,withdrawn:r.status==='withdrawn',updates:[]});
  if(!data.more)return [...rows.values()];
 }
}
export async function deskDetails(actorId:string,t:DeskTicket,signal:AbortSignal){
 const events=[];
 for(let offset=0;;offset+=30){
  const data=audit.parse(await marketRequest({action:'ops-history',actorId,id:t.id,offset},undefined,signal));
  events.push(...data.events);if(!data.more)break;
 }
 if(events.length!==t.revision||events.some((r,i)=>r.revision!==t.revision-i))throw Error('工单已在其他设备更新，请关闭后刷新。');
 return events.reverse();
}
export async function deskSave(s:Store,t:DeskTicket|undefined,title:string,body:string,priority:string,handlerId:string,trace:string,status:SupportTicket['status']){
 const desk={priority,handlerId};
 if(!t)return caseWrite(s,{action:'ops-open',kind:'ticket',form:{type:'预约报修',subject:title},desk:{...desk,trace:trace||undefined},body});
 return caseWrite(s,{action:'ops-update',id:t.id,expectedRevision:t.revision,note:body,desk,
  decision:status==='已关闭'?'close':t.status==='已关闭'||t.status==='已解决'?'reopen':'follow',
  ...(status==='已解决'?{resolved:true}:{})});
}
export const deskHandlers=(actorId:string,signal:AbortSignal)=>marketRequest({actorId,action:'ops-ticket-handlers'},undefined,signal)
 .then(v=>z.object({handlers:z.array(handler)}).parse(v).handlers);
export const deskCount=(actorId:string,signal:AbortSignal)=>marketRequest({actorId,action:'ops-ticket-count'},undefined,signal)
 .then(v=>z.object({count:z.int().nonnegative()}).parse(v).count);
export function useDeskRead<T>(s:Store,enabled:boolean,source:(id:string,signal:AbortSignal)=>Promise<T>,revision=0){
 const key=s.school&&enabled?actorKey(s.school):'',id=s.school?.userId??'';
 const [v,set]=useState<{key:string;source:typeof source;revision:number;data?:T;error?:string}>();
 useEffect(()=>{
  if(!key)return;
  const c=new AbortController();let latest=0;
  const request=()=>{const n=++latest;source(id,c.signal).then(data=>{if(!c.signal.aborted&&latest===n)set({key,source,revision,data})})
   .catch(e=>{if(!c.signal.aborted&&latest===n)set({key,source,revision,error:e instanceof Error?e.message:'工单服务不可用'})})};
  request();window.addEventListener('online',request);window.addEventListener('focus',request);
  return ()=>{c.abort();window.removeEventListener('online',request);window.removeEventListener('focus',request)};
 },[key,id,source,revision]);
 return key&&v?.key===key&&v.source===source&&v.revision===revision?v:undefined;
}
