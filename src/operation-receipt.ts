import {get,update} from 'idb-keyval';
import {teachingDrafts} from './remote-teaching/draft-store.ts';

type Operation={id:string;confirmed?:number};
const token=/^[A-Za-z0-9_-]{1,100}$/;
export const readPending=async(scope:string,storage=teachingDrafts)=>{
 const row=await get<Operation>(scope,storage);
 return row&&!row.confirmed&&token.test(row.id)?row.id:undefined;
};
// Serialize intent selection before submitting a remote operation. Keep no
// prompts, script, parameters, tokens or provider response in this journal.
export async function reserveOperation(scope:string,started=Date.now(),legacy?:string,storage=teachingDrafts){
 let id:string=legacy&&token.test(legacy)?legacy:crypto.randomUUID(),prior=false;
 await update<Operation>(scope,old=>{
  if(old&&(!old.confirmed||old.confirmed>=started)){
   if(!token.test(old.id))throw Error('原请求记录无效。');
   id=old.id;prior=true;return old;
  }
  return {id};
 },storage);
 return {id,prior,confirm:()=>confirmOperation(scope,id,storage)};
}
export function confirmOperation(scope:string,id:string,storage=teachingDrafts){
 return update<Operation|undefined>(scope,old=>old?.id===id?{id,confirmed:Date.now()}:old,storage);
}
export async function fingerprintOf(value:unknown){
 const bytes=new TextEncoder().encode(JSON.stringify(value));
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');
}
