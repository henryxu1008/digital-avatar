import type {Store,User} from './identity.ts';
import {activeUser,isFull,saveUser,audit} from './identity.ts';
import {accountRoleEnabled} from './admin-roles.ts';

export type AdminCredential={salt:string;hash:string};
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const bytes=(value:string)=>Uint8Array.from(value.match(/.{2}/g)||[],v=>parseInt(v,16));
async function derive(password:string,salt:string){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 const result=await crypto.subtle.deriveBits({name:'PBKDF2',salt:bytes(salt),iterations:210000,hash:'SHA-256'},key,256);
 return hex(new Uint8Array(result));
}
export async function makeAdminCredential(password:string):Promise<AdminCredential>{
 if(password.length<10||password.length>128)throw Error('密码长度须为 10 至 128 位。');
 const salt=hex(crypto.getRandomValues(new Uint8Array(16)));
 return {salt,hash:await derive(password,salt)};
}
export async function verifyAdminCredential(store:Store,id:string,password:string):Promise<User|undefined>{
 const actor=activeUser(store,id),credential=store.adminCredentials?.[id];
 if(store.school||!actor||actor.role!=='管理端'||!accountRoleEnabled(store,actor)||!credential||!/^([0-9a-f]{2}){16}$/.test(credential.salt)||!/^([0-9a-f]{2}){32}$/.test(credential.hash)||password.length>128)return;
 const hash=await derive(password,credential.salt);
 let diff=0;for(let i=0;i<hash.length;i++)diff|=hash.charCodeAt(i)^credential.hash.charCodeAt(i);
 return diff===0?actor:undefined;
}
export function saveAdminAccount(store:Store,actor:User,input:User,credential?:AdminCredential,create=false):Store{
 const current=activeUser(store,actor.id),old=store.users.find(u=>u.id===input.id);
 if(store.school||!current||!isFull(current)||input.role!=='管理端'||(create?!!old:!old)||create&&!/^A[A-Z0-9-]{2,23}$/.test(input.id)||old&&old.role!=='管理端'||create&&!credential)return store;
 if(credential&&(!/^([0-9a-f]{2}){16}$/.test(credential.salt)||!/^([0-9a-f]{2}){32}$/.test(credential.hash)))return store;
 const next=saveUser(store,current,input);if(next===store)return store;
 return credential?audit({...next,adminCredentials:{...next.adminCredentials,[input.id]:credential}},current,'设置管理员密码 '+input.id):next;
}
