import {update} from 'idb-keyval';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import type {Me} from '../shared/teaching-api.ts';
import {teachingDrafts} from './remote-teaching/draft-store.ts';

type Claim={id:string;done?:number};
export function operationKey(me:Me,kind:string,payload:unknown){
 // No media, prompt text or credentials in the browser ledger.
 const digest=bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(payload))));
 return JSON.stringify(['school-paid-v1',me.school,me.role,me.userId,kind,digest]);
}
export async function reserveAction(key:string,proposed:string,storage=teachingDrafts){
 const started=Date.now();
 let current!:Claim;
 await update<Claim>(key,prior=>current=prior&&(!prior.done||prior.done>=started)?prior:{id:proposed},storage);
 return current.id;
}
export function confirmAction(key:string,id:string,storage=teachingDrafts){
 return update<Claim|undefined>(key,prior=>prior?.id===id&&!prior.done?{id,done:Date.now()}:prior,storage);
}
