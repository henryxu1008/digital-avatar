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

export function organizationDisplayRows(store:Store,expanded:Set<string>,query:string,status:string){
 const rows=organizationTreeRows(store),term=query.trim().toLowerCase(),searching=!!term||status!=='全部';
 const matching=new Set<string>(),included=new Set<string>(),ancestors:typeof rows=[];
 const prepared=rows.map(row=>{
  ancestors.length=row.depth;ancestors.push(row);
  const path=ancestors.map(r=>r.org.name).join(' / ');
  const isMatch=(status==='全部'||(row.org.status||'启用')===status)&&(!term||[row.org.id,path].join(' ').toLowerCase().includes(term));
  if(isMatch){
   matching.add(row.org.id);for(const ancestor of ancestors)included.add(ancestor.org.id);
  }
  return {...row,path,isMatch};
 });
 const visible:typeof prepared=[],openAtDepth:boolean[]=[];
 for(const row of prepared){
  const visibleParent=row.depth===0||openAtDepth[row.depth-1];
  const show=visibleParent&&(searching?included.has(row.org.id):true);
  if(show)visible.push(row);
  openAtDepth[row.depth]=show&&(searching||expanded.has(row.org.id));
  openAtDepth.length=row.depth+1;
 }
 return {rows:visible,matchCount:matching.size,searching};
}
