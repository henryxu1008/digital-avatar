import {useRef,useState,type CSSProperties} from 'react';
import {Layers3,Plus,Tag,Trash2} from 'lucide-react';
import type {CategoryChange} from '../shared/service-categories';
import {marketEnabled} from './service-market-route';
import {marketWorkspace} from './market-workspace-data';
import {publishCategory} from './upstream-publication';
import {canManageAdminPage} from './admin-roles';
import type {Store,User} from './identity';
import {deleteServiceCategory,enabledServiceCategories,moveServiceCategory,reparentServiceCategory,renameServiceCategory,serviceCategoryPath,serviceCategoryReferences,serviceCategoryTree,updateServiceCategory} from './service-policy';

export function ServiceCategoryPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [name,setName]=useState(''),[parent,setParent]=useState(''),[editing,setEditing]=useState(''),[error,setError]=useState(''),[moving,setMoving]=useState(''),[newParent,setNewParent]=useState('');
 const input=useRef<HTMLInputElement>(null);
 const revision=marketWorkspace(store)?.state.categories?.revision;
 const opened=useRef<number|undefined>(undefined);
 const [pending,setPending]=useState(false);
 const remember=()=>{opened.current??=revision};
 async function persist(next:Store,change:CategoryChange,success:string,editing=false){
  if(!marketEnabled){setStore(next);notify(success);return true}
  if(pending)return false;
  setPending(true);
  try{
   await publishCategory(store,user.id,editing?opened.current:revision,change);
   notify(success);return true;
  }catch(e){
   const message=e instanceof Error?e.message:'分类未保存，请核对后重试。';
   if(editing)setError(message);
   notify(message);return false;
  }finally{setPending(false)}
 }
 const rows=serviceCategoryTree(store),enabled=enabledServiceCategories(store),active=new Set(enabled);
 const paths=new Map(rows.map(c=>[c.name,serviceCategoryPath(store,c.name)]));
 if(!canManageAdminPage(store,user,'商品管理'))return null;
 function reset(){opened.current=undefined;setName('');setParent('');setEditing('');setError('');setMoving('');setNewParent('')}
 function startChild(value:string){reset();remember();setParent(value);input.current?.focus()}
 function edit(value:string){reset();remember();setEditing(value);setName(value);input.current?.focus()}
 async function submit(){
  const value=name.trim();
  const next=editing?renameServiceCategory(store,user,editing,value):updateServiceCategory(store,user,value,true,true,parent||undefined);
  if(next===store){setError('请输入未使用且不超过 20 字的名称，已关联服务的分类不可改名。');return}
  const change:CategoryChange=editing?{kind:'rename',name:editing,value}:{kind:'add',name:value,enabled:true,parent:parent||undefined};
  if(await persist(next,change,editing?'分类名称已更新':'分类已添加',true)){reset();input.current?.focus()}
 }
 function toggle(value:string,enabledNow:boolean){
  const descendants=rows.filter(c=>paths.get(c.name)?.includes(value));
  const count=descendants.reduce((n,c)=>n+serviceCategoryReferences(store,c.name),0);
  if(!enabledNow&&count&&!window.confirm('该分类及下级关联 '+count+' 项服务。停用后已有服务仍可使用，新发布不可选择。继续？'))return;
  const next=updateServiceCategory(store,user,value,enabledNow);
  if(next===store){notify('请先启用上级分类');return}
  void persist(next,{kind:'toggle',name:value,enabled:enabledNow},enabledNow?'分类已启用':'分类已停用');
 }
 async function remove(value:string){
  if(!window.confirm('确定删除分类“'+value+'”？'))return;
  const next=deleteServiceCategory(store,user,value);
  if(next===store){notify('请先移除下级分类或服务关联');return}
  if(await persist(next,{kind:'remove',name:value},'分类已删除')&&(editing===value||parent===value))reset();
 }
 function startMove(value:string){reset();remember();setMoving(value);setNewParent(rows.find(c=>c.name===value)?.parent||'')}
 async function saveParent(){
  const next=reparentServiceCategory(store,user,moving,newParent||undefined);
  if(next===store){setError('请选择有效且不同的上级分类。');return}
  if(await persist(next,{kind:'parent',name:moving,parent:newParent||undefined},'分类上级已更新',true))reset();
 }
 function move(value:string,direction:-1|1){
  const next=moveServiceCategory(store,user,value,direction);
  if(next!==store)void persist(next,{kind:'move',name:value,direction},'分类顺序已更新')
 }
 function row(c:typeof rows[number]){
  const path=paths.get(c.name)||[c.name],depth=path.length-1,refs=serviceCategoryReferences(store,c.name);
  const children=rows.filter(x=>x.parent===c.name),siblings=rows.filter(x=>x.parent===c.parent),index=siblings.findIndex(x=>x.name===c.name);
  const inherited=!!c.parent&&!active.has(c.parent);
  return <div className={'service-category-row'+(depth?' service-category-child':'')} key={c.name}
   style={{'--category-depth':Math.min(depth,8)} as CSSProperties} title={path.join(' / ')}>
   <span className="service-category-row-icon">{depth?<Tag size={16}/>:<Layers3 size={18}/>}</span>
   <span className="service-category-name"><strong>{c.name}</strong><small><span>第 {depth+1} 级</span>{children.length>0&&<span>{children.length} 个子分类</span>}{refs>0&&<span>关联 {refs} 项服务</span>}</small>
    {depth>1&&<small className="service-category-path">{path.join(' / ')}</small>}</span>
   <span className={'service-category-status '+(active.has(c.name)?'active':'')}>{inherited?'上级已停用':c.enabled?'已启用':'已停用'}</span>
   <div className="service-category-actions">
    {siblings.length>1&&<><button type="button" disabled={!index} aria-label={'上移 '+c.name} onClick={()=>move(c.name,-1)}>↑</button><button type="button" disabled={index===siblings.length-1} aria-label={'下移 '+c.name} onClick={()=>move(c.name,1)}>↓</button></>}
    <button type="button" disabled={!active.has(c.name)} onClick={()=>startChild(c.name)}>添加子分类</button>
    <button type="button" onClick={()=>startMove(c.name)}>调整上级</button>
    <button type="button" disabled={refs>0} title={refs?'已关联服务，名称不可修改':'修改分类名称'} onClick={()=>edit(c.name)}>编辑</button>
    <button type="button" aria-label={(c.enabled?'停用 ':'启用 ')+c.name} disabled={inherited} onClick={()=>toggle(c.name,!c.enabled)}>{c.enabled?'停用':'启用'}</button>
    <button type="button" aria-label={'删除 '+c.name} className="service-category-delete" disabled={refs>0||children.length>0} title={children.length?'请先删除子分类':refs?'已关联服务，无法删除':'删除分类'} onClick={()=>remove(c.name)}><Trash2 size={14}/> 删除</button>
   </div>
  </div>;
 }
 return <section className="service-category-panel" inert={pending||marketEnabled&&revision===undefined} aria-busy={pending} aria-labelledby="service-category-title">
  <div className="service-category-heading"><div className="service-category-title"><span className="service-category-icon"><Layers3 size={20}/></span><div>
   <h2 id="service-category-title">业务分类</h2><p>按业务需要逐级添加分类，层级数量不限。</p>
  </div></div><span className="service-category-count">{enabled.length} 项启用 · {rows.filter(c=>!c.parent).length} 个一级分类</span></div>
  {moving?<form className="service-category-form" onSubmit={e=>{e.preventDefault();saveParent()}}>
   <label className="field">调整“{moving}”的上级<select value={newParent} onChange={e=>{setNewParent(e.target.value);setError('')}}>
    <option value="">无（作为一级分类）</option>{rows.filter(c=>active.has(c.name)&&!paths.get(c.name)?.includes(moving)).map(c=><option key={c.name} value={c.name}>{paths.get(c.name)?.join(' / ')}</option>)}
   </select></label><button disabled={newParent===(rows.find(c=>c.name===moving)?.parent||'')}>保存上级</button><button type="button" onClick={reset}>取消</button>{error&&<p role="alert">{error}</p>}
  </form>:<form className="service-category-form" onSubmit={e=>{e.preventDefault();submit()}}>
   {!editing&&<label className="field">上级分类<select value={parent} onChange={e=>{remember();setParent(e.target.value)}}>
    <option value="">无（新增一级分类）</option>{rows.filter(c=>active.has(c.name)).map(c=><option key={c.name} value={c.name}>{paths.get(c.name)?.join(' / ')}</option>)}
   </select></label>}
   <label className="field">{editing?'编辑分类名称':parent?'新增子分类':'新增分类'}
    <input ref={input} required maxLength={20} value={name} placeholder="输入分类名称" aria-invalid={!!error} onChange={e=>{remember();setName(e.target.value);setError('')}}/>
   </label>
   <button className="service-category-add" disabled={!name.trim()}>{!editing&&<Plus size={16}/>} {editing?'保存名称':parent?'添加子分类':'添加分类'}</button>
   {(editing||parent)&&<button type="button" onClick={reset}>取消</button>}
   {error&&<p role="alert">{error}</p>}
  </form>}
  <div className="service-category-list"><div className="service-category-list-label">分类列表</div>
   {rows.map(row)}
   {!rows.length&&<p className="service-category-note">暂无分类，请先添加一级分类。</p>}
  </div>
  <p className="service-category-note">{!enabled.length&&'当前没有启用分类。'}停用上级后，其下级不可用于新发布。已关联服务的分类可停用，无法改名或删除。</p>
 </section>;
}
