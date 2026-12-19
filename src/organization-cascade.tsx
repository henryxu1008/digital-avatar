import type {Store} from './identity';
import {organizationParent} from './identity';

function pathFor(store:Store,id:string){
 const path:string[]=[],seen=new Set<string>();let current=store.orgs.find(o=>o.id===id);
 while(current&&!seen.has(current.id)){seen.add(current.id);path.unshift(current.id);const parent=organizationParent(store,current);current=store.orgs.find(o=>o.id===parent)}
 return path;
}
export function OrganizationCascade({store,value,onChange,allowedIds}:{store:Store;value:string;onChange:(id:string)=>void;allowedIds?:string[]}){
 const path=pathFor(store,value),allowed=allowedIds?new Set(allowedIds.flatMap(id=>pathFor(store,id))):null;
 const options=store.orgs.filter(o=>!allowed||allowed.has(o.id));
 const levels:{parent?:string;selected:string}[]=[{selected:path[0]||''}];
 for(let i=0;i<path.length;i++)if(options.some(o=>organizationParent(store,o)===path[i]))levels.push({parent:path[i],selected:path[i+1]||''});
 const names=['一级组织','二级组织','三级组织','四级组织','五级组织'];
 return <div className="class-org-levels">{levels.map(({parent,selected},i)=><label key={parent||'root'} className="class-org-level">
 <span>{i===0?'组织范围':names[i]||'第'+(i+1)+'级组织'}</span>
 <select aria-label={names[i]||'第'+(i+1)+'级组织'} value={selected} onChange={e=>onChange(e.target.value||parent||'')}>
 <option value="">{i===0?'全部组织':'全部下级'}</option>
 {options.filter(o=>(organizationParent(store,o)||undefined)===parent).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}
 </select></label>)}</div>;
}
