import type {Store} from './identity';
import {enabledServiceCategories,serviceCategoryPath,serviceCategorySettings} from './service-policy';

/** Product references use the stable, globally unique category name. */
export function ServiceCategorySelect({store,value,onChange,label='业务分类'}:{
 store:Store;value:string;onChange:(value:string)=>void;label?:string;
}){
 const rows=serviceCategorySettings(store),enabled=new Set(enabledServiceCategories(store));
 const path=enabled.has(value)?serviceCategoryPath(store,value):[];
 const levels:{parent:string;selected:string;options:string[]}[]=[];
 let parent='';
 while(true){
  const options=rows.filter(c=>(c.parent||'')===parent&&enabled.has(c.name)).map(c=>c.name);
  if(!options.length)break;
  const selected=path[levels.length]||'';
  levels.push({parent,selected,options});
  if(!selected)break;
  parent=selected;
 }
 return <>
  {levels.map((level,i)=><label className="field" key={level.parent||'root'}>{i===0?label:'第 '+(i+1)+' 级分类（选填）'}
   <select required={i===0} value={level.selected} onChange={e=>onChange(e.target.value||level.parent)}>
    <option value="">{i===0?'请选择分类':'不再细分'}</option>
    {level.options.map(c=><option key={c} value={c}>{c}</option>)}
   </select>
  </label>)}
  {!levels.length&&<p className="muted">暂无可用分类，请联系管理员添加。</p>}
 </>;
}
