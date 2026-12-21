import {canManageAdminPage} from './admin-roles';
import {useState} from 'react';
import type {Store,User} from './identity';
import {isFull} from './identity';
import {serviceCategorySettings,updateServiceCategory} from './service-policy';

export function ServiceCategoryPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [name,setName]=useState('');
 const settings=serviceCategorySettings(store),lastEnabled=settings.filter(c=>c.enabled).length===1;
 if(!canManageAdminPage(store,user,'商品管理'))return null;
 function save(value:string,enabled:boolean,create=false){
  if(!enabled&&!create){const count=(store.platformServices||[]).filter(p=>p.published&&p.category===value).length+store.users.reduce((n,u)=>n+(store.personal[u.id]?.trainingProducts||[]).filter(p=>p.status==='已发布'&&p.policy?.category===value).length,0);if(count&&!window.confirm('该分类关联 '+count+' 件已发布服务。停用后服务仍可使用，新服务不可选择此分类。继续？'))return}
  const next=updateServiceCategory(store,user,value,enabled,create);
  if(next===store){notify('分类未更新，请检查名称是否重复或是否仍有启用分类');return}
  setStore(next);if(create)setName('');notify('业务分类已更新');
 }
 return <section className="training-table"><h2>业务分类管理</h2>
  <p className="muted">启用的分类供平台、教师和学生发布服务时选择。停用后保留已有服务及历史记录。</p>
  <div className="actions">{settings.map(c=><button key={c.name} type="button" disabled={c.enabled&&lastEnabled} title={c.enabled&&lastEnabled?'至少保留一个启用分类':undefined} onClick={()=>save(c.name,!c.enabled)} aria-label={(c.enabled?'停用 ':'启用 ')+c.name}>{c.name} · {c.enabled?'停用':'启用'}</button>)}</div>
  {lastEnabled&&<p className="muted">至少保留一个启用分类，添加或启用其他分类后可停用当前分类。</p>}
  <form className="course-list-toolbar" onSubmit={e=>{e.preventDefault();save(name,true,true)}}>
   <label className="field">新增分类<input required maxLength={20} value={name} onChange={e=>setName(e.target.value)} placeholder="输入分类名称"/></label>
   <button className="primary" disabled={!name.trim()}>添加分类</button>
  </form>
 </section>;
}
