import type {Store} from './identity.ts';
import {organizationStatus} from './identity.ts';

// New selections must have a complete, enabled path to the root.
export function selectableProfileOrganizations(store:Store):string[]{
 const byId=new Map(store.orgs.map(o=>[o.id,o])),valid=new Map<string,boolean>();
 function enabled(id:string){
  const path:string[]=[],seen=new Set<string>();let current:string|undefined=id,result=false;
  while(current){
   if(valid.has(current)){result=valid.get(current)!;break}
   if(seen.has(current))break;
   seen.add(current);path.push(current);
   const org=byId.get(current);
   if(!org||organizationStatus(org)!=='启用')break;
   if(current==='O00'){result=true;break}
   current=org.parentId||(byId.has('O00')?'O00':undefined);
  }
  for(const item of path)valid.set(item,result);
  return result;
 }
 return store.orgs.filter(o=>enabled(o.id)).map(o=>o.id);
}
export function validProfileOrganizationChange(store:Store,currentId:string,nextId:string){
 return nextId===currentId||selectableProfileOrganizations(store).includes(nextId);
}
