import {useRef,useState} from 'react';
import {Layers3,Plus,Tag,Trash2} from 'lucide-react';
import {canManageAdminPage} from './admin-roles';
import type {Store,User} from './identity';
import {deleteServiceCategory,enabledServiceCategories,moveServiceCategory,renameServiceCategory,serviceCategoryReferences,serviceCategorySettings,updateServiceCategory} from './service-policy';

export function ServiceCategoryPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [name,setName]=useState(''),[parent,setParent]=useState(''),[editing,setEditing]=useState(''),[error,setError]=useState('');
 const input=useRef<HTMLInputElement>(null);
 const rows=serviceCategorySettings(store),roots=rows.filter(c=>!c.parent),enabled=enabledServiceCategories(store);
 if(!canManageAdminPage(store,user,'商品管理'))return null;
 function reset(){setName('');setParent('');setEditing('');setError('')}
 function startChild(root:string){reset();setParent(root);input.current?.focus()}
 function edit(value:string){reset();setEditing(value);setName(value);input.current?.focus()}
 function submit(){
  const value=name.trim();
  const next=editing?renameServiceCategory(store,user,editing,value):updateServiceCategory(store,user,value,true,true,parent||undefined);
  if(next===store){setError('名称须唯一且不超过 20 字；已关联服务的分类不可改名。');return}
  setStore(next);notify(editing?'分类名称已更新':'分类已添加');reset();input.current?.focus();
 }
 function toggle(value:string,active:boolean){
  const children=rows.filter(c=>c.parent===value);
  const count=[value,...children.map(c=>c.name)].reduce((n,c)=>n+serviceCategoryReferences(store,c),0);
  if(!active&&count&&!window.confirm('该分类及其下级关联 '+count+' 项服务。停用后已有服务仍可使用，新发布不可选择。继续？'))return;
  const next=updateServiceCategory(store,user,value,active);
  if(next===store){notify('请先启用上级分类');return}
  setStore(next);notify(active?'分类已启用':'分类已停用');
 }
 function remove(value:string){
  if(!window.confirm('确定删除分类“'+value+'”？'))return;
  const next=deleteServiceCategory(store,user,value);
  if(next===store){notify('请先移除下级分类或服务关联');return}
  setStore(next);if(editing===value||parent===value)reset();notify('分类已删除');
 }
 function move(value:string,direction:-1|1){
  const next=moveServiceCategory(store,user,value,direction);
  if(next!==store){setStore(next);notify('分类顺序已更新')}
 }
 function row(c:typeof rows[number]){
  const refs=serviceCategoryReferences(store,c.name),children=rows.filter(x=>x.parent===c.name),siblings=rows.filter(x=>x.parent===c.parent),index=siblings.findIndex(x=>x.name===c.name);
  const inherited=!!c.parent&&!enabled.includes(c.parent);
  return <div className={'service-category-row'+(c.parent?' service-category-child':'')} key={c.name}>
   <span className="service-category-row-icon"><Tag size={16}/></span>
   <span className="service-category-name">{c.name}<small>{c.parent?'二级分类':'一级分类'}{refs?' · 已关联 '+refs+' 项服务':''}{children.length?' · '+children.length+' 个子分类':''}</small></span>
   <span className={'service-category-status '+(c.enabled&&!inherited?'active':'')}>{inherited?'上级已停用':c.enabled?'已启用':'已停用'}</span>
   <div className="service-category-actions">
    {siblings.length>1&&<><button type="button" disabled={!index} aria-label={'上移 '+c.name} onClick={()=>move(c.name,-1)}>↑</button><button type="button" disabled={index===siblings.length-1} aria-label={'下移 '+c.name} onClick={()=>move(c.name,1)}>↓</button></>}
    {!c.parent&&<button type="button" disabled={!c.enabled} onClick={()=>startChild(c.name)}>添加子分类</button>}
    <button type="button" disabled={refs>0} title={refs?'已关联服务，名称不可修改':'修改分类名称'} onClick={()=>edit(c.name)}>编辑</button>
    <button type="button" aria-label={(c.enabled?'停用 ':'启用 ')+c.name} disabled={inherited} onClick={()=>toggle(c.name,!c.enabled)}>{c.enabled?'停用':'启用'}</button>
    <button type="button" aria-label={'删除 '+c.name} className="service-category-delete" disabled={refs>0||children.length>0} title={children.length?'请先删除子分类':refs?'已关联服务，无法删除':'删除分类'} onClick={()=>remove(c.name)}><Trash2 size={14}/> 删除</button>
   </div>
  </div>;
 }
 return <section className="service-category-panel" aria-labelledby="service-category-title">
  <div className="service-category-heading"><div className="service-category-title"><span className="service-category-icon"><Layers3 size={20}/></span><div>
   <h2 id="service-category-title">业务分类</h2><p>按一级与可选的二级分类整理资源广场。</p>
  </div></div><span className="service-category-count">{enabled.length} 项启用 · {roots.length} 个一级分类</span></div>
  <form className="service-category-form" onSubmit={e=>{e.preventDefault();submit()}}>
   {!editing&&<label className="field">上级分类<select value={parent} onChange={e=>setParent(e.target.value)}>
    <option value="">无（新增一级分类）</option>{roots.filter(c=>c.enabled).map(c=><option key={c.name}>{c.name}</option>)}
   </select></label>}
   <label className="field">{editing?'编辑分类名称':parent?'新增子分类':'新增分类'}
    <input ref={input} required maxLength={20} value={name} placeholder="输入分类名称" aria-invalid={!!error} onChange={e=>{setName(e.target.value);setError('')}}/>
   </label>
   <button className="service-category-add" disabled={!name.trim()}>{!editing&&<Plus size={16}/>} {editing?'保存名称':parent?'添加子分类':'添加分类'}</button>
   {(editing||parent)&&<button type="button" onClick={reset}>取消</button>}
   {error&&<p role="alert">请输入未使用的分类名称。{error}</p>}
  </form>
  <div className="service-category-list"><div className="service-category-list-label">分类列表</div>
   {roots.map(root=><div key={root.name}>{row(root)}{rows.filter(c=>c.parent===root.name).map(row)}</div>)}
   {!roots.length&&<p className="service-category-note">暂无分类，请先添加一级分类。</p>}
  </div>
  <p className="service-category-note">{!enabled.length&&'当前没有启用分类。'}二级分类可选。停用上级后，其子分类也不可用于新发布。已关联服务的分类可停用，无法改名或删除。</p>
 </section>;
}
