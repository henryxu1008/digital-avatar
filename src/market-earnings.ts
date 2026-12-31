import type {HistorySource} from './history-page.ts';
import type {SettlementRow} from './settlement-records.ts';
import {marketRequest} from './service-market-client.ts';

type Range={start:number;end:number};
const status={accrued:'已计提，待结算',pending:'待复核',approved:'复核通过，到账待核对',rejected:'未通过，待重新结算',paid:'已到账',none:'无分成'};
type Row={settlement?:keyof typeof status;version?:number}&Pick<SettlementRow,'time'|'title'|'id'|'ownerId'|'model'|'share'|'buyerId'|'points'|'retained'>;
const query=(actorId:string,admin:boolean,{start,end}:Range)=>({action:'earnings',actorId,admin,
 start:Number.isFinite(start)?start:undefined,end:Number.isFinite(end)?end:Date.now()+1});

export async function earningsTotals(actorId:string,admin:boolean,range:Range,signal:AbortSignal){
 const {summary}=await marketRequest(query(actorId,admin,range),'/api/market',signal);
 if(!Number.isSafeInteger(summary?.calls)||!Number.isFinite(summary?.share))throw Error('收益核对失败。');
 const {calls,paid,points,share,retained}=summary;
 return {calls,paid,points:points??0,share,retained:retained??0,issue:false,token:0,media:0,model:0,issues:0};
}
export function earningsSource(actorId:string,admin:boolean,range:Range,term:string):HistorySource<SettlementRow>{
 const request={...query(actorId,admin,range),term};
 return async(visit,signal,offset)=>{
  for(;;){
   const {rows}:{rows:Row[]}=await marketRequest({...request,offset},'/api/market',signal);
   signal.throwIfAborted();
   for(const r of rows){
    if(visit({...r,kind:'service',owner:r.ownerId,model:r.model??'',buyerId:r.buyerId??'',
     actor:r.buyerId??'服务用户',points:r.points??0,fields:[['记录编号',r.id+(r.settlement?' · v'+r.version+' · '+status[r.settlement]:'')]]})===false)return;
   }
   if(rows.length<100)return;
   offset+=rows.length;
  }
 };
}
