import {useRef,useState} from 'react';
import {Layers3,Plus,Tag,Trash2} from 'lucide-react';
import {canManageAdminPage} from './admin-roles';
import type {Store,User} from './identity';
import {deleteServiceCategory,serviceCategoryReferences,serviceCategorySettings,updateServiceCategory} from './service-policy';

export function ServiceCategoryPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [name,setName]=useState(''),[error,setError]=useState('');
 const input=useRef<HTMLInputElement>(null);
 const settings=serviceCategorySettings(store),enabled=settings.filter(c=>c.enabled).length;
 if(!canManageAdminPage(store,user,'商品管理'))return null;
 function save(value:string,active:boolean,create=false){
  const clean=value.trim();
  if(create&&(!clean||['全部','未分类','群聊'].includes(clean)||settings.some(c=>c.name===clean))){
   setError('请输入未使用的分类名称，且不能使用保留名称。');return;
  }
  if(!active&&!create){
   const count=(store.platformServices||[]).filter(p=>p.published&&p.category===clean).length+store.users.reduce((n,u)=>n+(store.personal[u.id]?.trainingProducts||[]).filter(p=>p.status==='已发布'&&p.policy?.category===clean).length,0);
   if(count&&!window.confirm('该分类关联 '+count+' 件已发布服务。停用后服务仍可使用，新服务不可选择此分类。继续？'))return;
  }
  const next=updateServiceCategory(store,user,clean,active,create);
  if(next===store){if(create)setError('分类未添加，请检查名称。');else notify('分类未更新，请检查启用数量和权限');return}
  setStore(next);if(create){setName('');setError('');input.current?.focus()}
  notify(create?'分类已添加':active?'分类已启用':'分类已停用');
 }
 function remove(value:string){
  if(!window.confirm('确定删除分类“'+value+'”？删除后无法恢复。'))return;
  const next=deleteServiceCategory(store,user,value);
  if(next===store){notify('分类无法删除，请检查服务引用和启用数量');return}
  setStore(next);notify('分类已删除');
 }
 return <section className="service-category-panel" aria-labelledby="service-category-title">
  <div className="service-category-heading">
   <div className="service-category-title"><span className="service-category-icon"><Layers3 size={20} strokeWidth={1.7}/></span><div>
    <h2 id="service-category-title">业务分类</h2><p>统一管理资源广场中可供发布选择的分类。</p>
   </div></div>
   <span className="service-category-count">{enabled} 项启用 · {settings.length} 项分类</span>
  </div>
  <form className="service-category-form" onSubmit={e=>{e.preventDefault();save(name,true,true)}}>
   <label className="field">新增分类
    <input ref={input} required maxLength={20} value={name} placeholder="输入分类名称" aria-invalid={!!error} aria-describedby={error?'service-category-error':undefined} onChange={e=>{setName(e.target.value);setError('')}}/>
   </label>
   <button className="service-category-add" disabled={!name.trim()}><Plus size={16}/> 添加分类</button>
   {error&&<p id="service-category-error" role="alert">{error}</p>}
  </form>
  <div className="service-category-list" aria-label="分类列表">
   <div className="service-category-list-label">分类列表</div>
   {settings.map(c=>{const references=serviceCategoryReferences(store,c.name),blocked=references>0||c.enabled&&enabled===1;return <div className="service-category-row" key={c.name}>
    <span className="service-category-row-icon"><Tag size={17} strokeWidth={1.7}/></span>
    <span className="service-category-name">{c.name}{references>0&&<small>已关联 {references} 项服务</small>}</span>
    <span className={'service-category-status '+(c.enabled?'active':'')}>{c.enabled?'已启用':'已停用'}</span>
    <div className="service-category-actions">
     <button type="button" disabled={c.enabled&&enabled===1} title={c.enabled&&enabled===1?'至少保留一个启用分类':undefined} aria-label={(c.enabled?'停用 ':'启用 ')+c.name} onClick={()=>save(c.name,!c.enabled)}>{c.enabled?'停用':'启用'}</button>
     <button type="button" className="service-category-delete" disabled={blocked} title={references?'分类已关联服务，请停用分类':blocked?'至少保留一个启用分类':'删除分类'} aria-label={'删除 '+c.name} onClick={()=>remove(c.name)}><Trash2 size={14}/> 删除</button>
    </div>
   </div>})}
  </div>
  <p className="service-category-note">至少保留一个启用分类。已关联服务的分类可停用，未关联的分类可删除。</p>
 </section>;
}
