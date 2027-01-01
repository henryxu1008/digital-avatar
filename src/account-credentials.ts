import type {Store,User} from './identity.ts';
import {activeUser,audit} from './identity.ts';

export type AccountCredential={salt:string;hash:string};
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const bytes=(value:string)=>Uint8Array.from(value.match(/.{2}/g)||[],v=>parseInt(v,16));
async function derive(password:string,salt:string){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 const result=await crypto.subtle.deriveBits({name:'PBKDF2',salt:bytes(salt),iterations:210000,hash:'SHA-256'},key,256);
 return hex(new Uint8Array(result));
}
export async function makeAccountCredential(password:string):Promise<AccountCredential>{
 if(password.length<10||password.length>128)throw Error('密码长度须为 10 至 128 位。');
 const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
 return {salt,hash:await derive(password,salt)};
}
export async function verifyAccountCredential(credential:AccountCredential|undefined,password:string){
 if(!credential||!/^([0-9a-f]{2}){16}$/.test(credential.salt)||!/^([0-9a-f]{2}){32}$/.test(credential.hash)||password.length>128)return false;
 const hash=await derive(password,credential.salt);let diff=0;
 for(let i=0;i<hash.length;i++)diff|=hash.charCodeAt(i)^credential.hash.charCodeAt(i);
 return diff===0;
}
export function saveOwnAccountCredential(store:Store,user:User,credential:AccountCredential):Store{
 const actor=activeUser(store,user.id);
 if(store.school||!actor||actor.role==='管理端'||!/^([0-9a-f]{2}){16}$/.test(credential.salt)||!/^([0-9a-f]{2}){32}$/.test(credential.hash))return store;
 return audit({...store,accountCredentials:{...store.accountCredentials,[actor.id]:credential}},actor,'更新登录密码');
}
