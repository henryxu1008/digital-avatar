import {useEffect,useState} from 'react';
import type {Store} from './identity.ts';
import {directoryState} from './directory-state.ts';
import {selectProductWindow} from './local-persistence.ts';
import type {ProductWindow} from './product-records.ts';

// One scoped view owns the seller profiles and knowledge grants it needs.
// The repository serializes switches with pending edits and rejects stale reads.
export function useProductPage(store:Store,request?:ProductWindow){
 const scope=directoryState(store),meta=scope?.productPage;
 const wanted=meta&&request&&JSON.stringify(request);
 const current=meta&&JSON.stringify(scope?.products);
 const pending=!!wanted&&wanted!==current;
 const [failed,setFailed]=useState('');
 useEffect(()=>{
  if(!pending||!wanted)return;
  let alive=true;
  setFailed('');
  const timer=setTimeout(()=>{
   void Promise.resolve().then(()=>selectProductWindow(JSON.parse(wanted))).catch(()=>{if(alive)setFailed(wanted)});
  },request?.query?160:0);
  return ()=>{alive=false;clearTimeout(timer)};
 },[pending,wanted,current,request?.query,store]);
 return {paged:!!meta,page:pending?undefined:meta,pending,failed:pending&&failed===wanted};
}
export function ProductPages({page,total,onPage,size=20}:{page:number;total:number;onPage:(value:number)=>void;size?:number}){
 const pages=Math.max(1,Math.ceil(total/size));
 useEffect(()=>{if(page>pages)onPage(pages)},[page,pages,onPage]);
 return pages>1?<div className="sw-pages"><button type="button" disabled={page<=1} onClick={()=>onPage(page-1)}>上一页</button><span>{page}/{pages}</span><button type="button" disabled={page>=pages} onClick={()=>onPage(page+1)}>下一页</button></div>:null;
}
export function useProductPicker(store:Store,keys:string[],query:string,category:string){
 const [page,setPage]=useState(1);
 useEffect(()=>setPage(1),[query,category]);
 const {page:meta,pending}=useProductPage(store,{kind:'market',keys:keys.filter(k=>k.startsWith('service:')&&!k.startsWith('service:platform:')).slice(-32),
  page,query,category:category==='全部'?undefined:category});
 const includes=(key:string)=>!meta||!key.startsWith('service:')||key.startsWith('service:platform:')||meta.keys.includes(key);
 return {includes,pending,meta,pages:meta&&<ProductPages page={page} onPage={setPage} total={meta.total}/>};
}
