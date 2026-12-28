import {promisifyRequest} from 'idb-keyval';
import type {Store,Ledger} from './identity.ts';
import type {TokenUsage} from './token-accounting.ts';
import {buildLedgerIndex,extendLedgerIndex,applyWalletRow} from './ledger-index.ts';
import {tokenIndex} from './account-records.ts';
import type {Cell} from './learning-database.ts';
import {StoreConflict,writeHistory} from './history-storage.ts';

export type Legacy={space:string;sequence:number;cells:Map<string,Cell>;overlay:Set<string>};
// A legacy order vector is a single IDB value. Keep its primitive IDs but
// never retain the ledger/token objects beyond the current page.
export async function importLegacyRows(table:IDBObjectStore,space:string,store:Store,legacy:Legacy,put:(cell:Cell)=>void){
 const {cells,overlay}=legacy;
 if((await promisifyRequest(table.get([legacy.space])))?.sequence!==legacy.sequence)throw new StoreConflict();
 async function get(key:string){
  const cell=overlay.has(key)?cells.get(key):await promisifyRequest<Cell>(table.get([legacy.space,key]));
  if(!cell||cell.key!==key||!cell.tag)throw new StoreConflict();
  return cell.value;
 }
 for(const owner of Object.keys(store.personal)){
  const suffix=JSON.stringify([owner]),ids=cells.get('ledgers:'+suffix)?.value as number[];
  if(!Array.isArray(ids))throw new StoreConflict();
  const counts=new Map<number,number>();
  let index=buildLedgerIndex([]);
  let reorder=false;
  for(let end=ids.length;end>0;){
   const start=Math.max(0,end-64);
   if(start&&ids[start-1]===ids[start])reorder=true;
   const keys:string[]=[];
   for(let i=end-1;i>=start;i--){
    if(i&&ids[i-1]<ids[i])reorder=true;
    const seen=counts.get(ids[i])??0;
    keys.unshift('ledger:'+JSON.stringify([owner,ids[i],seen]));
    counts.set(ids[i],seen+1);
   }
   const rows=await Promise.all(keys.map(get)) as Ledger[];
   if(rows.some((r,i)=>r?.id!==ids[start+i]))throw new StoreConflict();
   index=extendLedgerIndex(index,rows);
   await writeHistory(table,space,0,{owner,kind:'ledger',rows,positions:rows.map((_,i)=>start+i)},true);
   end=start;
  }
  // The legacy fingerprint follows input order, but attribution follows
  // stable ascending timestamps. A split tie must not reverse wallet debits.
  if(reorder){
   index.unitsByKind=buildLedgerIndex([]).unitsByKind;
   const order=ids.map((_,i)=>i).sort((a,b)=>ids[a]-ids[b]);
   for(let at=0;at<order.length;at+=64){
    const rows=await Promise.all(order.slice(at,at+64).map(i=>{
     const occurrence=counts.get(ids[i])!-1;
     counts.set(ids[i],occurrence);
     return get('ledger:'+JSON.stringify([owner,ids[i],occurrence]));
    }));
    for(const row of rows)applyWalletRow(index,row as Ledger);
   }
  }
  put({key:'bank:'+suffix,tag:space,value:index});
 }
 const ids=cells.get('usage:[]')?.value as string[]|null;
 if(ids===null)return;
 if(!Array.isArray(ids))throw new StoreConflict();
 const totals=new Map<string,ReturnType<typeof tokenIndex>>();
 for(let start=0;start<ids.length;start+=64){
  const rows=await Promise.all(ids.slice(start,start+64).map(id=>get('token:'+JSON.stringify([id])))) as TokenUsage[];
  const owners=new Map<string,{rows:TokenUsage[];positions:number[]}>();
  rows.forEach((r,i)=>{
   if(r?.id!==ids[start+i])throw new StoreConflict();
   if(!owners.has(r.userId))owners.set(r.userId,{rows:[],positions:[]});
   const group=owners.get(r.userId)!;
   group.rows.push(r);group.positions.push(start+i);
  });
  for(const [owner,g] of owners){
   totals.set(owner,tokenIndex(totals.get(owner),g.rows));
   await writeHistory(table,space,0,{owner,kind:'token',...g},true);
  }
  await promisifyRequest(table.count([space]));
 }
 for(const [id,value] of totals)put({key:'tokens:'+JSON.stringify([id]),tag:space,value});
}
