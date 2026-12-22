import type {Store} from './identity';
import {enabledServiceCategories,serviceCategoryPath,serviceCategorySettings} from './service-policy';

/** Store the selected category name for compatibility with existing services. */
export function ServiceCategorySelect({store,value,onChange,label='业务分类'}:{
 store:Store;value:string;onChange:(value:string)=>void;label?:string;
}){
 const rows=serviceCategorySettings(store),enabled=enabledServiceCategories(store);
 const path=serviceCategoryPath(store,value),root=enabled.includes(value)?path[0]:'';
 const roots=rows.filter(c=>!c.parent&&enabled.includes(c.name));
 const children=rows.filter(c=>c.parent===root&&enabled.includes(c.name));
 return <>
  <label className="field">{label}<select required value={root} onChange={e=>onChange(e.target.value)}>
   <option value="">请选择一级分类</option>
   {roots.map(c=><option key={c.name} value={c.name}>{c.name}</option>)}
  </select></label>
  {children.length>0&&<label className="field">二级分类（选填）<select value={path.length===2&&root===path[0]?value:''} onChange={e=>onChange(e.target.value||root)}>
   <option value="">不细分</option>{children.map(c=><option key={c.name} value={c.name}>{c.name}</option>)}
  </select></label>}
 </>;
}
