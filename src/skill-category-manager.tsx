import {saveCategories} from './school-tools';
import {useRef,useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {persistEditorStore} from './local-persistence';
import type {Store,User} from './identity';
import {addSkillCategory,deleteSkillCategory,moveSkillCategory,renameSkillCategory,setSkillCategoryEnabled,skillCategoryReferences,skillCategorySettings} from './skill-categories';
import './skill-category-manager.css';

export function SkillCategoryManager({store,user,setStore,notify,onClose}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;onClose:()=>void}){
 const [name,setName]=useState(''),[editing,setEditing]=useState(''),[error,setError]=useState('');
 const [query,setQuery]=useState('');
 const dirty=editing?name.trim()!==editing:!!name.trim();
 const discard=()=>!dirty||window.confirm('放弃尚未保存的分类名称？');
 const close=()=>{if(discard())onClose()};
 const dialog=useDialogKeyboard(true,close),input=useRef<HTMLInputElement>(null);
 const rows=skillCategorySettings(store);
 const visible=rows.filter(c=>c.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 function reset(){setName('');setEditing('');setError('')}
 async function commit(next:Store,message:string){
  if(next===store){setError('操作未完成，请检查名称、引用和权限。');return false}
  try{if(store.school)setStore(await saveCategories(store,next));else{persistEditorStore(next,store);setStore(next)}notify(message);setError('');return true}
  catch(e){setError(e instanceof Error?e.message:'保存失败');return false}
 }
 async function submit(){
  const value=name.trim();
  if(!value||['全部','全部分类'].includes(value)||rows.some(c=>c.name.toLocaleLowerCase()===value.toLocaleLowerCase()&&c.name!==editing)){
   setError('请输入未使用的分类名称，不能使用“全部”或“全部分类”。');input.current?.focus();return;
  }
  const next=editing?renameSkillCategory(store,user,editing,name):addSkillCategory(store,user,name);
  if(await commit(next,editing?'分类名称已更新':'分类已添加')){reset();setQuery('');input.current?.focus()}
 }
 async function remove(value:string){
  if(window.confirm('确定删除技能分类“'+value+'”？')&&await commit(deleteSkillCategory(store,user,value),'分类已删除')&&editing===value)reset();
 }
 function startEdit(value:string){
  if(value===editing)return;
  if(!discard())return;
  setEditing(value);setName(value);setError('');input.current?.focus();
 }
 function toggle(value:string,enabled:boolean){
  const refs=skillCategoryReferences(store,value);
  if(!enabled&&refs&&!window.confirm('此分类关联 '+refs+' 项技能或历史版本。停用后已有技能仍可使用，新发布不能选择此分类。继续？'))return;
  commit(setSkillCategoryEnabled(store,user,value,enabled),enabled?'分类已启用':'分类已停用');
 }
 return <div className="overlay"><div ref={dialog} className="modal skill-category-dialog" role="dialog" aria-modal="true" aria-label="技能分类管理">
  <div className="modal-head"><div><h2>技能分类管理</h2><p className="muted">自定义分类名称和顺序，供师生技能库使用。</p></div><button aria-label="关闭分类管理" onClick={close}>×</button></div>
  <form className="skill-category-form" onSubmit={e=>{e.preventDefault();submit()}}>
   <label className="field">{editing?'编辑分类名称':'新增分类'}<input ref={input} data-dialog-initial-focus maxLength={40} value={name} onChange={e=>{setName(e.target.value);setError('')}} placeholder="输入分类名称" required/></label>
   <button className="primary" disabled={!name.trim()||name.trim()===editing}>{editing?'保存名称':'添加分类'}</button>
   {editing&&<button type="button" onClick={reset}>取消编辑</button>}
  </form>
  {error&&<p role="alert" className="consult-error">{error}</p>}
  {(rows.length>8||!!query)&&<label className="field">搜索分类<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="输入分类名称"/></label>}
  {!!query.trim()&&<p className="muted">清除搜索后可调整分类顺序。</p>}
  <div className="skill-category-rows">{visible.map(c=>{
   const i=rows.findIndex(r=>r.name===c.name);
   const refs=skillCategoryReferences(store,c.name);
   return <div className="skill-category-row" key={c.name}><div><b>{c.name}</b><small>{c.enabled?'已启用':'已停用'} · 关联 {refs} 项技能</small></div>
    <div className="skill-category-actions">
     {rows.length>1&&<><button aria-label={'上移 '+c.name} title={query?'清除搜索后调整顺序':'上移'} disabled={!i||!!query.trim()} onClick={()=>commit(moveSkillCategory(store,user,c.name,-1),'顺序已更新')}>↑</button>
     <button aria-label={'下移 '+c.name} title={query?'清除搜索后调整顺序':'下移'} disabled={i===rows.length-1||!!query.trim()} onClick={()=>commit(moveSkillCategory(store,user,c.name,1),'顺序已更新')}>↓</button></>}
     <button aria-label={'编辑 '+c.name} disabled={editing===c.name} onClick={()=>startEdit(c.name)}>编辑</button>
     <button aria-label={(c.enabled?'停用 ':'启用 ')+c.name} onClick={()=>toggle(c.name,!c.enabled)}>{c.enabled?'停用':'启用'}</button>
     {!refs&&<button aria-label={'删除 '+c.name} onClick={()=>remove(c.name)}>删除</button>}
    </div></div>;
  })}{!visible.length&&<p className="muted">{query?'没有匹配的分类。':'暂无分类，请先添加。'}</p>}</div>
  <p className="muted">改名会同步关联技能。停用后已有技能仍可使用，新发布需选择启用分类。有关联的分类不可删除。</p>
  <div className="modal-actions"><button onClick={close}>完成</button></div>
 </div></div>;
}
