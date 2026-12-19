import type {Store} from './identity';
import type {VisitorAccount} from './market-conversations';
import type {VisitorCredential} from './visitor-auth';
import {validProfilePhoto} from './profile-photo.ts';

export function updateVisitorProfile(store:Store,id:string,expected:VisitorAccount,change:{name?:string;profilePhoto?:string;credential?:VisitorCredential}):Store{
 const visitor=store.visitorAccounts?.find(v=>v.id===id&&v.status!=='停用');
 if(!visitor||expected.id!==id)return store;
 if(change.name!==undefined&&(visitor.name!==expected.name||!change.name.trim()||change.name.trim().length>40))return store;
 if(change.profilePhoto!==undefined&&(!validProfilePhoto(change.profilePhoto)||(visitor.profilePhoto||'')!==(expected.profilePhoto||'')))return store;
 if(change.credential&&(visitor.credential?.hash!==expected.credential?.hash||visitor.credential?.email!==expected.credential?.email||
  store.visitorAccounts?.some(v=>v.id!==id&&v.credential?.email.toLowerCase()===change.credential!.email.toLowerCase())))return store;
 return {...store,visitorAccounts:store.visitorAccounts!.map(v=>v.id===id?{...v,
  ...(change.name!==undefined?{name:change.name.trim()}:{}),
  ...(change.profilePhoto!==undefined?{profilePhoto:change.profilePhoto||undefined}:{}),
  ...(change.credential?{credential:change.credential}:{})
 }:v)};
}
