import {promisifyRequest} from 'idb-keyval';
import type {Store} from './identity.ts';
import {historyContext} from './local-persistence.ts';
import {StoreConflict,useTable} from './history-storage.ts';
import {chatSearchText} from './chat-records.ts';
import {documentId} from './search-records.ts';
import type {Cell} from './learning-database.ts';

// Postings give candidates only. Check the current identity and revision
// before and after reading the sources. Never return an unverified message.
async function candidates(store:Store,kind:'artifact'|'general'|'market',owner:string,term:string,signal?:AbortSignal){
 const ctx=historyContext(store),query=term.trim().toLowerCase();
 signal?.throwIfAborted();
 if(!ctx||!owner||!(ctx.actor===owner||kind==='market'&&ctx.visitor&&owner==='visitor:'+ctx.visitor))throw new StoreConflict();
 ctx.check();
 const matches=new Set<string>();
 if(!query)return matches;
 await useTable('readonly',async table=>{
  const head=await promisifyRequest(table.get([ctx.space]));
  if(head?.sequence!==ctx.sequence)throw new StoreConflict();
  const prefix=[ctx.space,3,'doc',kind,owner];
  for(const gram of [query.slice(-2),'']){
   const low=[...prefix,gram],upper=gram.length===1?[...prefix,gram+'\uffff',[]]:[...low,[]];
   let range=IDBKeyRange.bound(low,upper,false,true);
   for(;;){
    signal?.throwIfAborted();ctx.check();
    const batch=await promisifyRequest(table.getAllKeys(range,32)) as IDBValidKey[][];
    await Promise.all(batch.map(async posting=>{
     const [id,key]=posting.slice(-2) as string[];
     const doc=documentId(key);
     if(doc?.id!==id||doc?.owner!==owner||doc?.kind!==kind)throw new StoreConflict();
     if(matches.has(id))return;
     if(kind!=='artifact'){
      const cell=await promisifyRequest<Cell>(table.get([ctx.space,key]));
      if(cell?.key!==key)throw new StoreConflict();
      if(!chatSearchText(key,cell.value).toLowerCase().includes(query))return;
     }
     matches.add(id);
    }));
    if(batch.length<32)break;
    range=IDBKeyRange.bound(batch.at(-1)!,upper,true,true);
   }
  }
 });
 signal?.throwIfAborted();ctx.check();
 return matches;
}
export function searchChats(store:Store,kind:'general'|'market',owner:string,term:string,signal?:AbortSignal){
 return candidates(store,kind,owner,term,signal);
}
export function artifactCandidates(store:Store,owner:string,term:string,signal?:AbortSignal){
 return candidates(store,'artifact',owner,term,signal);
}
