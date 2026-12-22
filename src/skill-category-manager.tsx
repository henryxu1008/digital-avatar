import {useRef,useState} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {persistEditorStore} from './local-persistence';
import type {Store,User} from './identity';
import {addSkillCategory,deleteSkillCategory,moveSkillCategory,renameSkillCategory,setSkillCategoryEnabled,skillCategoryReferences,skillCategorySettings} from './skill-categories';
import './skill-category-manager.css';

export function SkillCategoryManager({store,user,setStore,notify,onClose}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;onClose:()=>void}){
 const [name,setName]=useState(''),[editing,setEditing]=useState(''),[error,setError]=useState('');
 const close=()=>{if((name.trim()||editing)&&!window.confirm('放弃尚未保存的分类名称？'))return;onClose()};
 const dialog=useDialogKeyboard(true,close),input=useRef<HTMLInputElement>(null);
 const rows=skillCategorySettings(store);
 function reset(){setName('');setEditing('');setError('')}
 function commit(next:Store,message:string){
  if(next===store){setError('操作未完成，请检查名称、引用和权限。');return false}
  try{persistEditorStore(next,store);setStore(next);notify(message);setError('');return true}
  catch(e){setError(e instanceof Error?e.message:'保存失败');return false}
 }
 function submit(){
  const next=editing?renameSkillCategory(store,user,editing,name):addSkillCategory(store,user,name);
  if(commit(next,editing?'分类名称已更新':'分类已添加')){reset();input.current?.focus()}
 }
 function remove(value:string){
  if(window.confirm('确定删除技能分类“'+value+'”？')&&commit(deleteSkillCategory(store,user,value),'分类已删除')&&editing===value)reset();
 }
 return <div className="overlay"><div ref={dialog} className="modal skill-category-dialog" role="dialog" aria-modal="true" aria-label="技能分类管理">
  <div className="modal-head"><div><h2>技能分类管理</h2><p className="muted">自定义分类名称和顺序，供师生技能库使用。</p></div><button aria-label="关闭分类管理" onClick={close}>×</button></div>
  <form className="skill-category-form" onSubmit={e=>{e.preventDefault();submit()}}>
   <label className="field">{editing?'编辑分类名称':'新增分类'}<input ref={input} data-dialog-initial-focus maxLength={40} value={name} onChange={e=>{setName(e.target.value);setError('')}} placeholder="输入分类名称" required/></label>
   <button className="primary" disabled={!name.trim()||name.trim()===editing}>{editing?'保存名称':'添加分类'}</button>
   {editing&&<button type="button" onClick={reset}>取消编辑</button>}
  </form>
  {error&&<p role="alert" className="consult-error">{error}</p>}
  <div className="skill-category-rows">{rows.map((c,i)=>{
   const refs=skillCategoryReferences(store,c.name);
   return <div className="skill-category-row" key={c.name}><div><b>{c.name}</b><small>{c.enabled?'已启用':'已停用'} · 关联 {refs} 项技能</small></div>
    <div className="skill-category-actions">
     <button aria-label={'上移 '+c.name} disabled={!i} onClick={()=>commit(moveSkillCategory(store,user,c.name,-1),'顺序已更新')}>↑</button>
     <button aria-label={'下移 '+c.name} disabled={i===rows.length-1} onClick={()=>commit(moveSkillCategory(store,user,c.name,1),'顺序已更新')}>↓</button>
     <button onClick={()=>{setEditing(c.name);setName(c.name);setError('');input.current?.focus()}}>编辑</button>
     <button onClick={()=>commit(setSkillCategoryEnabled(store,user,c.name,!c.enabled),c.enabled?'分类已停用':'分类已启用')}>{c.enabled?'停用':'启用'}</button>
     <button disabled={!!refs} title={refs?'分类仍有关联技能':'删除分类'} onClick={()=>remove(c.name)}>删除</button>
    </div></div>;
  })}{!rows.length&&<p className="muted">暂无分类，请先添加。</p>}</div>
  <p className="muted">改名会同步关联技能。停用后已有技能仍可使用，新发布需选择启用分类。有关联的分类不可删除。</p>
  <div className="modal-actions"><button onClick={close}>完成</button></div>
 </div></div>;
}
