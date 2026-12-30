import {useMemo} from 'react';
import type {Store} from './identity';
import type {MediaUsage} from './media-billing';
import {HistoryReadStatus,useHistoryRead} from './history-list';
import {buyerService,visitCommerce} from './commerce-history';
import {mediaTotal} from './commerce-index';

export function useMediaPage(store:Store,principal:string,page:number,size:number,enabled:boolean,course?:number,library?:Set<number>){
 const total=enabled?mediaTotal(store,principal,course,library):0;
 const pages=Math.max(1,Math.ceil(total/size)),current=Math.min(page,pages);
 const courses=library&&JSON.stringify([...library]);
 const request=useMemo(()=>!enabled||!total?undefined:async(signal:AbortSignal)=>{
  const rows:MediaUsage[]=[],scope=courses&&new Set<number>(JSON.parse(courses));
  const offset=(current-1)*size;
  let skip=scope||course!==undefined?offset:0;
  await visitCommerce(store,principal,'media',row=>{
   if(scope&&(row.productId||row.courseId!==undefined&&!scope.has(row.courseId))||course!==undefined&&row.courseId!==course)return;
   if(skip){skip--;return}
   if(rows.push(row)===size)return false;
  },signal,{offset:offset-skip});
  return rows;
 },[enabled,total,store,principal,courses,course,current,size]);
 const result=useHistoryRead(request);
 return {rows:result.data??[],total,pages,current,status:result.loading||result.failed?<HistoryReadStatus {...result}/>:null};
}

import {marketWorkspace,workspaceCharges} from './market-workspace-data';
export function ServiceReceipt({store,principal,id,compact}:{store:Store;principal:string;id:string;compact?:boolean}){
 const view=marketWorkspace(store);
 const request=useMemo(()=>async()=>view?undefined:buyerService(store,principal,id),[store,principal,id,view]);
 const result=useHistoryRead(request),usage=result.data;
 const row=view&&workspaceCharges(view,principal).find(row=>row.id===id);
 if(!usage&&!row)return result.failed?<HistoryReadStatus {...result}/>:null;
 return <><small className="muted">{row?row.points.toFixed(4)+' 积分':usage&&((usage.estimated?'演示估算':'供应商用量')+' · 输入 '+usage.inputTokens+' / 输出 '+usage.outputTokens+' Token · '+(usage.freeReason||usage.points.toFixed(4)+' 积分'))}</small>
  {!compact&&usage?.fallbackFrom&&<small className="muted">已从 {usage.fallbackFrom} 切换至 {usage.modelProvider} · {usage.modelName} · {usage.fallbackReason}</small>}</>;
}
