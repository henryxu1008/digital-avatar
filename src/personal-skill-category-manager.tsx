import {useState} from 'react';
import type {Store,User} from './identity';
import {changePersonalSkillCategory,movePersonalSkillCategory,personalSkillCategories} from './personal-skill-categories';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './skill-category-manager.css';

export function PersonalSkillCategoryManager({store,user,onChange,onClose}:{
 store:Store;user:User;onChange:(s:Store,message:string)=>boolean;onClose:()=>void;
}){
 const [name,setName]=useState(''),[editing,setEditing]=useState(''),[error,setError]=useState('');
 const [query,setQuery]=useState('');
 const dirty=editing?name.trim()!==editing:!!name.trim();
 const discard=()=>!dirty||window.confirm('放弃尚未保存的分类名称？');
 const close=()=>{if(discard())onClose()};
 const dialog=useDialogKeyboard(true,close),cats=personalSkillCategories(store,user);
 function submit(){
  const next=changePersonalSkillCategory(store,user,editing?'rename':'add',editing||name, name);
  if(next===store){setError('请输入未使用的分类名称，最多 40 字，不能使用“全部”或“未分类”。');return}
  if(onChange(next,editing?'分类已更新':'分类已添加')){setName('');setEditing('');setError('');setQuery('')}
 }
 return <div className="overlay"><div ref={dialog} className="modal skill-category-dialog" role="dialog" aria-modal="true" aria-label="个人技能分类">
  <div className="modal-head"><div><h2>个人技能分类</h2><p className="muted">仅整理本人创建的技能，不影响平台和其他账号。</p></div><button aria-label="关闭分类管理" onClick={close}>×</button></div>
  <form className="skill-category-form" onSubmit={e=>{e.preventDefault();submit()}}>
   <label className="field">{editing?'编辑分类名称':'新增分类'}<input data-dialog-initial-focus value={name} maxLength={40} onChange={e=>{setName(e.target.value);setError('')}} placeholder="例如：课程备课" required/></label>
   <button className="primary" disabled={!dirty}>{editing?'保存名称':'添加分类'}</button>
   {editing&&<button type="button" onClick={()=>{setName('');setEditing('');setError('')}}>取消编辑</button>}
  </form>
  {error&&<p role="alert" className="consult-error">{error}</p>}
  {(cats.length>8||!!query)&&<label className="field">搜索分类<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="输入分类名称"/></label>}
  {!!query.trim()&&<p className="muted">清除搜索后可调整分类顺序。</p>}
  <div className="skill-category-rows">{cats.filter(c=>c.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map(c=>{
   const count=(store.personal[user.id]?.skills||[]).filter(k=>k.category===c).length;
   const index=cats.indexOf(c);
   return <div className="skill-category-row" key={c}><div><b>{c}</b><small>{count} 项本人技能</small></div>
    <div className="skill-category-actions">
     {cats.length>1&&<><button aria-label={'上移 '+c} disabled={!index||!!query.trim()} onClick={()=>onChange(movePersonalSkillCategory(store,user,c,-1),'分类顺序已更新')}>↑</button>
      <button aria-label={'下移 '+c} disabled={index===cats.length-1||!!query.trim()} onClick={()=>onChange(movePersonalSkillCategory(store,user,c,1),'分类顺序已更新')}>↓</button></>}
     <button disabled={editing===c} onClick={()=>{if(discard()){setEditing(c);setName(c);setError('')}}}>编辑</button>
     {!count&&<button onClick={()=>{if((editing===c||discard())&&window.confirm('删除分类“'+c+'”？')&&onChange(changePersonalSkillCategory(store,user,'delete',c),'分类已删除')&&editing===c){setEditing('');setName('')}}}>删除</button>}
    </div></div>
  })}{!cats.length&&<p className="muted">暂无个人分类，可先添加常用分类。</p>}{!!cats.length&&!!query.trim()&&!cats.some(c=>c.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))&&<p className="muted">没有匹配的分类。</p>}</div>
  <p className="muted">改名会同步本人技能。有关联技能的分类需先调整技能分类才能删除。</p>
  <div className="modal-actions"><button onClick={close}>完成</button></div>
 </div></div>;
}
