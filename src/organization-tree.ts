import type {Store,Org} from './identity.ts';
import {organizationParent} from './identity.ts';

export function organizationPathItems(store:Store,id:string):Org[]{
 const path:Org[]=[],seen=new Set<string>();let current=store.orgs.find(o=>o.id===id);
 while(current&&!seen.has(current.id)){seen.add(current.id);path.unshift(current);const parent=organizationParent(store,current);current=store.orgs.find(o=>o.id===parent)}
 return path;
}
export function organizationPath(store:Store,id:string){return organizationPathItems(store,id).map(o=>o.name).join(' / ')}
export function organizationTreeRows(store:Store):{org:Org;depth:number;parentId?:string}[]{
 const rows:{org:Org;depth:number;parentId?:string}[]=[],seen=new Set<string>();
 const children=new Map<string|undefined,Org[]>();
 for(const org of store.orgs){const parent=organizationParent(store,org),siblings=children.get(parent)||[];siblings.push(org);children.set(parent,siblings)}
 function visit(start:Org,depth:number){
  const stack=[{org:start,depth}];
  while(stack.length){const row=stack.pop()!;if(seen.has(row.org.id))continue;seen.add(row.org.id);
   rows.push({...row,parentId:organizationParent(store,row.org)});
   const next=children.get(row.org.id)||[];for(let i=next.length-1;i>=0;i--)stack.push({org:next[i],depth:row.depth+1});
  }
 }
 (children.get(undefined)||[]).forEach(o=>visit(o,0));
 store.orgs.forEach(o=>{if(!seen.has(o.id))visit(o,0)});
 return rows;
}
