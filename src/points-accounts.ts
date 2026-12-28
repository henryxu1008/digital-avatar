import {promisifyRequest} from 'idb-keyval';
import {type Store,type User,emptyPersonal} from './identity.ts';
import {StoreConflict} from './history-storage.ts';
import {directoryEntry,dirKey} from './directory-index.ts';
import {accountChanges} from './account-records.ts';
import type {Cell} from './learning-database.ts';
import {ledgerView,type LedgerIndex} from './ledger-index.ts';
import type {Change} from './learning-records.ts';

// A transaction-local view, never mounted in React. Existing users may lack a
// profile in older imports. Seed their first account only on a successful grant.
export async function readWallets(table:IDBObjectStore,space:string,store:Store,ids:Iterable<string>){
 const cells=new Map<string,Cell>(),users=new Map(store.users.map(u=>[u.id,u])),personal={...store.personal};
 const owners=[...new Set(ids)];
 const read=async(key:string)=>{
  const cell=await promisifyRequest<Cell|undefined>(table.get([space,key]));
  if(cell){
   if(cell.key!==key||!cell.tag)throw new StoreConflict();
   cells.set(key,cell);
  }
  return cell;
 };
 for(let i=0;i<owners.length;i+=64)await Promise.all(owners.slice(i,i+64).map(async id=>{
  const suffix=JSON.stringify([id]);
  const [user,wallet,bank]=await Promise.all([read(dirKey('users',id)),read('wallet:'+suffix),read('bank:'+suffix)]);
  if(!user){users.delete(id);delete personal[id];return}
  users.set(id,directoryEntry(user).row as User);
  if(!wallet&&!bank){delete personal[id];return}
  const index=bank?.value as LedgerIndex;
  if(typeof wallet?.value!=='number'||!Number.isFinite(wallet.value)||!Number.isSafeInteger(index?.count))throw new StoreConflict();
  personal[id]={...(Object.hasOwn(personal,id)?personal[id]:emptyPersonal()),points:wallet.value,ledger:ledgerView(index)};
 }));
 return {view:{...store,personal,users:Array.from(users.values())},cells};
}
export function walletChanges(before:Store,after:Store,cells:Map<string,Cell>):Change[]{
 const prev:Store['personal']={},next:Store['personal']={};
 for(const [id,p] of Object.entries(after.personal)){
  const prior=before.personal[id];
  if(prior===p)continue;
  if(!cells.has(dirKey('users',id)))throw new StoreConflict();
  if(prior)prev[id]=prior;
  next[id]=p;
 }
 // Newly created accounts also need the standard directory, chat and
 // resource settings rows. Omitting those breaks portable backups and login.
 return accountChanges({...before,personal:prev},{...before,personal:next},cells);
}
