import {useMemo} from 'react';
import type {Store} from './identity.ts';
import type {MarketEntry,ServiceRetrieval} from './market-conversations.ts';
import {marketMemory} from './memory-reader.ts';
import {marketDocuments,readMarketMatch} from './knowledge-reader.ts';
import {reference} from './learning-summary.ts';
import {useRead} from './artifact-reader.ts';

// Only a single excerpt and the currently authorized memories travel from
// pricing to the actual request and receipt. Nothing is attached to Store.
export async function readServiceRetrieval(store:Store,entry:MarketEntry,buyerId:string,input:string,sessionId?:string,signal?:AbortSignal,groupPrompt?:string):Promise<ServiceRetrieval>{
 const [knowledge,memories]=await Promise.all([
  readMarketMatch(store,entry,input,signal),groupPrompt?[]:marketMemory(store,buyerId,entry,sessionId)
 ]);
 signal?.throwIfAborted();
 return {buyerId,...groupPrompt?{groupQuestion:input.trim()}:{},input:(groupPrompt??input).trim(),entryKey:entry.key,version:entry.products[0]?.updatedAt,knowledge,memories,sessionId};
}

export function useServiceRetrieval(store:Store,entry:MarketEntry|undefined,buyerId:string,input:string,sessionId?:string,groupPrompt?:string){
 const read=useMemo(()=>{
  if(!entry||!input.trim())return;
  const memories=store.personal[buyerId]?.memories;
  if(!groupPrompt&&!memories?.some(reference)&&!marketDocuments(store,entry).some(d=>reference(d.entry)))return;
  return (signal:AbortSignal)=>readServiceRetrieval(store,entry,buyerId,input,sessionId,signal,groupPrompt);
 },[store,entry?.key,entry?.products[0]?.updatedAt,buyerId,input,sessionId,groupPrompt]);
 return useRead(read);
}
