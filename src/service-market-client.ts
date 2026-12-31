import {get,update} from 'idb-keyval';
import {teachingDrafts} from './remote-teaching/draft-store.ts';
import {schoolFetch} from './school-session.ts';
import type {ConversationTask} from '../shared/conversation-api.ts';
import type {Share} from './service-market-route.ts';

export type MarketActor={sub:string;role:string;permissions:string[]};
export type MarketAvatar={avatarId:string;avatarRevision:number;mountRevision:number;name:string};
export type MarketModel={modelId:number;model:string;revision:number;inputRate:string;outputRate:string};
export type MarketProduct=Share&{
 capabilityNotice?:string;category?:string;revision:number;name:string;description:string;ownerId:string;ownerRole?:string;updatedAt?:string;
 state:'pending'|'rejected'|'publishing'|'live'|'withdrawn';
 audience:'public'|'campus'|'course';courseId?:number;reason?:string;allowOpen:boolean;
 avatarName:string;avatarId?:string;avatarRevision?:number;mountRevision?:number;resources?:string[];
 modelId:number;model:string;modelRevision:number;inputRate:string;outputRate:string;commissionRate:number;
};
export type MarketCall=Share&{
 requestId:string;taskId:string;conversationId:string;revision:number;
 question:string;status:ConversationTask['status'];points?:number|null;
};
export type MarketTask=ConversationTask&{answer?:string;conversationId:string;revision:number;question:string};
export type SettlementPreview=Share&{ownerId:string;units:number;count:number;digest:string};
export type SettlementBatch=SettlementPreview&{
 batch:string;proposer?:string;reviewer?:string;attempt?:string;createdAt:string;
 status:'pending'|'approved'|'rejected'|'paid';
};
export type MarketState={
 actor?:MarketActor;items:MarketProduct[];mine:MarketProduct[];reviews:MarketProduct[];paused:boolean;allowOpen:boolean;
 models:MarketModel[];avatars:MarketAvatar[];calls:MarketCall[];
 earnings:Array<Share&{name:string;ownerId:string;chargedUnits:number;authorUnits:number;platformUnits:number;count:number}>;
 settlements?:{enabled:boolean;previews:SettlementPreview[];batches:SettlementBatch[]};
};
export type MarketCommand=Record<string,unknown>&{action:'invoke'|'submit'|'approve'|'withdraw'|'reject'|`ops-${string}`|
 'settlement-propose'|'settlement-approve'|'settlement-reject'|'settlement-retry'};
export type Attempt=MarketCommand&{requestId:string;actorId:string};

export class MarketError extends Error{
 readonly status:number;
 readonly code?:string;
 constructor(status:number,message:string,code?:string){super(message);this.status=status;this.code=code}
}
export async function marketRequest(body:Record<string,unknown>,url='/api/market',signal?:AbortSignal){
 const send=url==='/api/market/public'||url==='/api/market/visitor'?fetch:schoolFetch;
 const timeout=AbortSignal.timeout(25000);
 const response=await send(url,{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
  headers:{'Content-Type':'application/json',Accept:'application/json'},
  body:JSON.stringify(body),signal:signal?AbortSignal.any([signal,timeout]):timeout});
 const data=await response.json().catch(()=>undefined);
 if(!response.ok)throw new MarketError(response.status,
  typeof data?.error==='string'?data.error:data?.message||'服务请求失败',data?.code);
 if(!data||typeof data!=='object')throw new MarketError(502,'服务响应无效');
 return data;
}

// Reserve the command in IndexedDB before dispatch. A concurrent tab can only
// observe or retry that exact attempt. A delayed ACK cannot erase its successor.
export function pendingMarketAttempt(scope:string){
 return get<Attempt>(scope,teachingDrafts);
}
export async function reserveMarketAttempt(scope:string,body:Attempt){
 let reserved=false;
 await update<Attempt>(scope,row=>{
  if(!row){reserved=true;return body}
  if(row.requestId===body.requestId)reserved=true;
  return row;
 },teachingDrafts);
 return reserved;
}
export async function finishMarketAttempt(scope:string,requestId:string){
 await update<Attempt|undefined>(scope,row=>row?.requestId===requestId?undefined:row,teachingDrafts);
}
