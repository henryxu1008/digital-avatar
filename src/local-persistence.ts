import {STORE_KEY} from './identity.ts';
import type {Store} from './identity.ts';

export function validStoredData(raw:string|null){
 if(raw===null)return true;
 try{const data=JSON.parse(raw);return !!data&&['users','orgs','classes','courses','works','models','notices','audits'].every(k=>Array.isArray(data[k]))&&!!data.personal&&typeof data.personal==='object'&&!Array.isArray(data.personal)
  &&data.users.every((u:unknown)=>!!u&&typeof u==='object'&&typeof (u as {id?:unknown}).id==='string'&&typeof (u as {role?:unknown}).role==='string')
  &&Object.values(data.personal).every((p:unknown)=>{if(!p||typeof p!=='object')return false;const v=p as {points?:unknown;ledger?:unknown;avatars?:unknown};return typeof v.points==='number'&&Number.isFinite(v.points)&&Array.isArray(v.ledger)&&Array.isArray(v.avatars)});
 }catch{return false}
}
export function inspectLocalStorage(storage:Pick<Storage,'getItem'>):'invalid'|'unavailable'|null{
 try{return validStoredData(storage.getItem(STORE_KEY))?null:'invalid'}catch{return 'unavailable'}
}
export function persistStore(storage:Pick<Storage,'setItem'>,store:Store){
 try{storage.setItem(STORE_KEY,JSON.stringify(store));return true}catch{return false}
}
