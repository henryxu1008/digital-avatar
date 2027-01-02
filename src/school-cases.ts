import {useEffect,useRef,useState} from 'react';
import {z} from 'zod';
import type {Store,User,Lead,LeadStatus} from './identity.ts';
import type {FeedbackCase} from './feedback-cases.ts';
import type {SupportTicket} from './service-linkage.ts';
import {marketRequest,MarketError} from './service-market-client.ts';
import {reservePurchase,PendingPurchase,finishPurchase} from './market-purchase.ts';
import {actorKey} from './remote-teaching/client.ts';

const form=z.object({type:z.enum(['反馈','申诉','在线咨询','预约报修']),subject:z.string(),
 courseId:z.number().optional(),resolved:z.boolean().optional(),workId:z.string().optional(),
 review:z.object({productId:z.string(),version:z.number()}).optional(),
 decision:z.object({name:z.string(),reason:z.string().nullish()}).optional()});
const inquiry=z.object({name:z.string(),contact:z.string(),contactType:z.enum(['微信','手机号','电子邮箱']),
 source:z.enum(['智能服务卡片','分享链接']),consent:z.literal(true),completed:z.boolean().optional()});
const record=z.object({id:z.uuid(),revision:z.int().positive(),body:z.string(),status:z.string(),kind:z.string(),
 ownerId:z.string().optional(),createdAt:z.string(),updatedAt:z.string(),mine:z.boolean(),actions:z.array(z.string()),
 productId:z.string().nullish(),productName:z.string().nullish(),version:z.number().nullish(),inquiry:inquiry.optional(),form:form.optional(),lastNote:z.string().nullish()});
type RecordRow=z.infer<typeof record>;
const history=z.object({events:z.array(z.object({createdAt:z.string(),revision:z.number(),state:z.string(),
 action:z.string(),mine:z.boolean(),note:z.string()})),more:z.boolean()});
const receipt=z.object({targetId:z.uuid(),revision:z.int().positive(),state:z.string()});
export async function readCases(user:User,kind:'lead'|'ticket'|'appeal',signal:AbortSignal){
 const rows=new Map<string,RecordRow>();
 for(let offset=0;;offset+=30){
  const data=await marketRequest({actorId:user.id,action:'ops-list',offset},undefined,signal);
  for(const item of data.items){
   if(item.kind!==kind||item.public||kind==='lead'&&item.mine||kind!=='lead'&&!item.form)continue;
   const row=record.parse(item);
   rows.set(row.id,row);
  }
  if(!data.more)return [...rows.values()];
 }
}
async function audit(user:User,row:RecordRow,signal:AbortSignal){
 const events=[];
 for(let offset=0;;offset+=30){
  const page=history.parse(await marketRequest({actorId:user.id,action:'ops-history',id:row.id,offset},undefined,signal));
  events.push(...page.events);
  if(!page.more)break;
 }
 if(events[0]?.revision!==row.revision||new Set(events.map(e=>e.revision)).size!==row.revision)
  throw new Error('记录已在其他设备更新，请刷新后核对。');
 return events.reverse().filter(e=>e.note);
}

export async function caseWrite(store:Store,body:Record<string,unknown>,visitor?:string){
 const me=store.school;
 const scope=JSON.stringify(['school-case',visitor??actorKey(me!),body.id??body.kind,body.productId,body.expectedRevision??0]);
 const request={actorId:visitor??me!.userId,...body};
 const pending=await reservePurchase(scope,request).catch(async e=>{
  if(!(e instanceof PendingPurchase))throw e;
  const data=await marketRequest({action:'ops-receipt',actorId:request.actorId,lookup:e.requestId},visitor?'/api/market/public':undefined);
  z.object({receipt:receipt.nullable()}).parse(data);
  await finishPurchase(scope,e.requestId);
  throw e; // Require a deliberate resubmission after checking the original outcome.
 });
 const send=()=>marketRequest({...request,requestId:pending.id},visitor?'/api/market/public':undefined);
 try{
  // After a lost response replay the exact command. The market journal
  // validates the digest and rechecks access before returning its receipt.
  const response=await send().catch(e=>{
   if(e instanceof MarketError&&e.status<500)throw e;
   return send();
  });
  const result=receipt.parse(response);
  if(body.id&&body.id!==result.targetId||result.revision!==Number(body.expectedRevision??0)+1)
   throw Error('服务回执不一致。');
  await pending.complete();
  return result;
 }catch(e){
  if(e instanceof MarketError&&[400,403,404,409,422].includes(e.status))await pending.complete();
  throw e;
 }
}

export function useSchoolCases(base:Store,user:User,kind:'ticket'|'appeal',selected:string,notify:(s:string)=>void){
 const [view,set]=useState<{rows:RecordRow[];tickets:SupportTicket[];cases:FeedbackCase[]}>(),[epoch,reload]=useState(0);
 const busy=useRef(false),me=base.school;
 const opened=useRef<{id:string;revision:number}|undefined>(undefined);
 useEffect(()=>{
  const row=view?.rows.find(r=>r.id===selected);
  if(!selected)opened.current=undefined;
  else if(row&&opened.current?.id!==selected)opened.current={id:selected,revision:row.revision};
 },[selected,view]);
 useEffect(()=>{
  if(!me)return;
  const controller=new AbortController(),{signal}=controller;
  const refresh=()=>reload(n=>n+1);
  const read=async()=>{
   const rows=await readCases(user,kind,signal),tickets:SupportTicket[]=[],cases:FeedbackCase[]=[];
   for(const r of rows){
    const {type,subject,courseId,resolved}=r.form!;
    const {id,body,createdAt,ownerId}=r;
    if(!ownerId)continue;
    if(type==='反馈'||type==='申诉')cases.push({id,kind:type,ownerId,subject,content:body,createdAt,
     workId:r.form?.workId,productId:r.form?.review?.productId,productVersion:r.form?.review?.version.toString(),
     productName:r.form?.decision?.name,reviewNote:r.form?.decision?.reason??undefined,
     status:r.status==='closed'?'已答复':r.status==='following'?'处理中':'待处理',reply:r.lastNote||undefined,handledAt:r.updatedAt});
    else tickets.push({id,kind:type,ownerId,requestId:id,subject,description:body,courseId,createdAt,
     status:r.status==='closed'||r.status==='withdrawn'?'已关闭':resolved?'已解决':r.status==='following'?'处理中':'待受理',
     updates:selected!==id?[]:(await audit(user,r,signal)).map(e=>({
      actorId:e.mine===r.mine?ownerId:'',message:e.note,time:e.createdAt,
      status:e.state==='closed'?'已关闭':e.state==='resolved'?'已解决':'处理中'}))});
   }
   if(!signal.aborted)set({rows,tickets,cases});
  };
  void read().catch(e=>{if(!signal.aborted){set(undefined);notify(e.message)}});
  window.addEventListener('online',refresh);
  window.addEventListener('pageshow',refresh);
  return ()=>{controller.abort();window.removeEventListener('online',refresh);window.removeEventListener('pageshow',refresh)};
 },[me,kind,selected,epoch]);
 const store=me?{...base,feedbackCases:view?.cases??[],supportTickets:view?.tickets??[]}:base;
 const commit=async(next:Store)=>{
  if(!me||busy.current)return false;
  busy.current=true;
  try{
   const ticket=next.supportTickets?.find(t=>!store.supportTickets?.includes(t));
   const feedback=next.feedbackCases?.find(t=>!store.feedbackCases?.includes(t));
   const value=ticket??feedback;
   if(!value)throw Error('请检查处理内容与权限');
   const before=view?.rows.find(r=>r.id===value.id);
   if(selected===value.id&&(!before||opened.current?.id!==before.id||opened.current.revision!==before.revision))
    throw Error('记录已在其他设备更新，请刷新后核对。');
   if(!before){
    await caseWrite(store,{action:'ops-open',kind,body:ticket?.description??feedback?.content,
     form:{type:value.kind,subject:value.subject,courseId:ticket?.courseId,workId:feedback?.workId,
      review:feedback?.productId?{productId:feedback.productId,version:Number(feedback.productVersion)}:undefined}});
   }else{
    const decision=feedback?feedback.status==='已答复'?'close':'follow':before.mine?
     ticket?.status==='已关闭'?'close':'reply':'follow';
    await caseWrite(store,{action:'ops-update',id:before.id,expectedRevision:before.revision,
     decision,note:feedback?.reply??ticket?.updates.at(-1)?.message,
     ...(ticket?.status==='已解决'?{resolved:true}:{})});
   }
   return true;
  }catch(e){notify(e instanceof Error?e.message:'服务请求失败');return false}
  finally{busy.current=false;reload(n=>n+1)}
 };
 return {store,commit};
}

const leadStatus=(state:string):LeadStatus=>state==='completed'?'已完成':state==='following'?'跟进中':state==='closed'||state==='withdrawn'?'已关闭':'待跟进';
type CampusLead=Lead&{schoolRevision:number};
function leadRow(row:RecordRow,user:User):CampusLead{
 const {id,productName,productId,version,body,createdAt,status,revision,inquiry:info}=row;
 if(!info||!productId||!version)throw new Error('服务响应无效');
 return {id,requestId:id,ownerId:user.id,avatarId:0,avatarName:productName??productId,
  productName:productName??productId,productId,productVersion:String(version),name:info.name,need:body,
  source:info.source,createdAt,consentAt:createdAt,contactType:info.contactType,contact:info.contact,
  status:info.completed?'已完成':leadStatus(status),schoolRevision:revision,followups:[]};
}
export async function schoolLeads(user:User,filters:{source:string;status:string;term:string;page:number},signal:AbortSignal){
 const all=(await readCases(user,'lead',signal)).filter(r=>r.inquiry).map(r=>leadRow(r,user));
 const count=(state:LeadStatus)=>all.filter(r=>r.status===state).length;
 const sources=Array.from(new Map(all.map(r=>[r.productId!,r.productName!])));
 const found=all.filter(r=>(filters.source==='全部'||r.productId===filters.source)&&
  (filters.status==='全部'||r.status===filters.status)&&[r.name,r.need,r.productName,r.contact,r.id].join(' ').includes(filters.term));
 const total=found.length,pages=Math.max(1,Math.ceil(total/15)),current=Math.min(filters.page,pages);
 return {counts:{total:all.length,pending:count('待跟进'),following:count('跟进中'),waiting:0,won:0,completed:count('已完成'),closed:count('已关闭')},
  sources,list:{total,current,pages,rows:found.slice((current-1)*15,current*15)}};
}
export async function schoolLeadDetail(user:User,id:string,signal:AbortSignal){
 const current=(await readCases(user,'lead',signal)).find(r=>r.id===id);
 if(!current)return;
 const row=leadRow(current,user);
 row.followups=(await audit(user,current,signal)).map(e=>({id:String(e.revision),time:e.createdAt,note:e.note,status:leadStatus(e.state)}));
 return {row,cell:{key:id,tag:String(current.revision),value:row}};
}

export function countMarketVisit(view:import('./market-workspace-data.ts').Workspace|undefined,productId:string,version:string,source:'分享链接'|'资源广场'){
 const actor=view?.state.actor;
 if(!view||!actor)return;
 const body={action:'ops-visit',actorId:actor.sub,productId,version:Number(version),visitId:crypto.randomUUID(),source};
 const send=()=>marketRequest(body,view.visitor?'/api/market/public':undefined);
 void send().catch(e=>{if(!(e instanceof MarketError)||e.status>=500)return send()}).catch(()=>{});
}

const origins=z.object({works:z.array(z.object({id:z.string(),title:z.string()})).default([]),
 reviews:z.array(z.object({version:z.number(),reason:z.string().nullish(),name:z.string(),description:z.string(),
  updatedAt:z.string(),price:z.string().nullish()})).default([])});
export function useAppealOrigins(store:Store,user:User,productId?:string){
 const me=store.school;
 const [result,set]=useState<{key:string;data:z.infer<typeof origins>}>();
 const key=me?JSON.stringify([actorKey(me),productId]):'';
 useEffect(()=>{
  if(!me||user.role==='管理端'||productId==='')return;
  const controller=new AbortController(),{signal}=controller;
  marketRequest({action:'ops-origins',actorId:user.id,productId},undefined,signal).then(json=>{
   if(!signal.aborted)set({key,data:origins.parse(json)});
  }).catch(()=>{if(!signal.aborted)set(undefined)});
  return ()=>controller.abort();
 },[key,me]);
 return result?.key===key?result.data:undefined;
}
