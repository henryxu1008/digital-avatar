import {useState,useRef,useEffect} from 'react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Course,Store,User} from './identity';
import {avatarBlocked} from './avatar-moderation';
import {personalitySnapshot} from './avatar-personality';
import './course-avatar-dialog.css';

export function CourseAvatarDialog({store,user,courses,initial,onClose,onLink}:{store:Store;user:User;courses:Course[];initial:number;onClose:()=>void;onLink:(ids:number[],avatarId:number|null)=>boolean}){
 const [selected,setSelected]=useState<number[]>([initial]);
 const course=courses.find(c=>c.id===initial);
 const [choice,setChoice]=useState<number|null|undefined>(course?.courseAvatar?.ownerId===user.id?course.courseAvatar.avatarId:undefined);
 const [error,setError]=useState('');
 const ref=useDialogKeyboard(true,onClose);
 const avatars=(store.personal[user.id]?.avatars||[]).filter(a=>!avatarBlocked(store,user.id,a.id));
 const chosen=avatars.find(a=>a.id===choice);
 const unchanged=choice===undefined||!selected.length||selected.every(id=>{const current=courses.find(c=>c.id===id)?.courseAvatar;
  return choice===null?!current:!!chosen&&current?.ownerId===user.id&&current.avatarId===choice&&current.personality.version===personalitySnapshot(chosen).version});
 const all=useRef<HTMLInputElement>(null);
 useEffect(()=>{if(all.current)all.current.indeterminate=selected.length>0&&selected.length<courses.length},[selected,courses.length]);
 const toggle=(id:number,checked:boolean)=>{setSelected(old=>checked?[...new Set([...old,id])]:old.filter(x=>x!==id));setError('')};
 const save=()=>{if(choice===undefined)return;if(onLink(selected,choice))onClose();else setError('关联未保存，请检查课程权限和分身状态。')};
 return <div className="overlay" onClick={onClose}><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="关联课程分身" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><h2>关联课程分身</h2><button type="button" aria-label="关闭" onClick={onClose}>×</button></div>
  <p className="muted">直接使用本人分身辅助课程答疑，无需发布到资源广场。关联按班级保存。</p>
  <fieldset className="course-avatar-classes"><legend>授课班级</legend>
   {courses.length>1&&<label className="course-avatar-select-all"><input ref={all} type="checkbox" checked={selected.length===courses.length} onChange={e=>setSelected(e.target.checked?courses.map(c=>c.id):[])}/>全选 <small>已选 {selected.length} / {courses.length}</small></label>}
   <div className="course-avatar-class-list">{courses.map(c=><label key={c.id} className={selected.includes(c.id)?'selected':''}>
    <input type="checkbox" checked={selected.includes(c.id)} onChange={e=>toggle(c.id,e.target.checked)}/>
    <span>{store.classes.find(b=>b.id===c.classId)?.name||c.classId}</span>
    <small>{c.courseAvatar?.name||'未关联'}</small>
   </label>)}</div>
  </fieldset>
  <label className="field">教师分身<select value={choice===undefined?'':choice===null?'unlink':choice} onChange={e=>setChoice(e.target.value==='unlink'?null:e.target.value?Number(e.target.value):undefined)}>
   <option value="">请选择教师分身</option><option value="unlink">解除所选班级关联</option>{avatars.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
  </select></label>
  {!avatars.length&&<p className="muted">暂无可用分身，请先在「我的分身」创建。</p>}
  {choice!==null&&choice!==undefined&&<p className="muted">{avatars.find(a=>a.id===choice)?.intro||'使用该分身的身份设定与沟通风格。'}</p>}
  {error&&<p role="alert">{error}</p>}
  <div className="modal-actions"><button onClick={onClose}>取消</button><button className="primary" disabled={unchanged||choice!==null&&!chosen} onClick={save}>保存关联</button></div>
 </div></div>;
}
