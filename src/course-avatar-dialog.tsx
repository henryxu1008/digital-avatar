import {useState,useRef,useEffect,useMemo} from 'react';
import {useRead} from './artifact-reader';
import {useDialogKeyboard} from './use-dialog-keyboard';
import type {Course,Store,User} from './identity';
import {avatarBlocked} from './avatar-moderation';
import {activeCourseAvatar} from './course-avatar-link';
import {personalitySnapshot} from './avatar-personality';
import {mountedKnowledge} from './personal-avatar';
import {knowledgeEntryAllowed,courseKnowledgeSourceAllowed} from './personal-knowledge';
import {skillsFor} from './student-skills';
import {isInstructionSkill} from './grsai-skill-text';
import './course-avatar-dialog.css';
export function CourseAvatarDialog({store,user,courses,initial,onClose,onLink}:{store:Store;user:User;courses:Course[];initial:number;onClose:()=>void;onLink:(changes:{courseId:number;avatarId:number|null}[],defaultAvatarId?:number)=>boolean}){
 const course=courses.find(c=>c.id===initial);
 const avatars=(store.personal[user.id]?.avatars||[]).filter(a=>!avatarBlocked(store,user.id,a.id));
 const savedDefault=store.personal[user.id]?.defaultCourseAvatarId;
 const initialChoice=avatars.some(a=>a.id===savedDefault)?savedDefault:course?.courseAvatar?.ownerId===user.id?course.courseAvatar.avatarId:undefined;
 const [choice,setChoice]=useState<number|undefined>(initialChoice);
 const [selected,setSelected]=useState<number[]>(()=>initialChoice===undefined?[]:courses.filter(c=>c.courseAvatar?.ownerId===user.id&&c.courseAvatar.avatarId===initialChoice).map(c=>c.id));
 const [error,setError]=useState('');
 const ref=useDialogKeyboard(true,onClose);
 const chosen=avatars.find(a=>a.id===choice);
 const knowledge=chosen?mountedKnowledge(store,user,chosen.id):[];
 const usableEntries=knowledge.flatMap(base=>base.entries.filter(entry=>entry.enabled&&(entry.targetAvatarId===undefined||entry.targetAvatarId===chosen?.id)&&courseKnowledgeSourceAllowed(store,user,entry,initial)&&knowledgeEntryAllowed(store,user,base.id,entry.id)).map(entry=>({base,entry})));
 const publicOfficial=chosen?(store.officialKnowledge||[]).filter(base=>chosen.officialKnowledgeIds?.includes(base.id)&&base.enabled&&base.visibility==='公开使用'):[];
 const usableOfficialEntries=publicOfficial.flatMap(base=>base.entries.filter(entry=>entry.enabled).map(entry=>({base,entry})));
 const avatarSkills=chosen?skillsFor(store,user).filter(skill=>skill.enabled&&skill.avatarIds.includes(chosen.id)):[];
 const promptSkills=avatarSkills.filter(isInstructionSkill);
  const changes:{courseId:number;avatarId:number|null}[]=choice===undefined||!chosen?[]:courses.flatMap<{courseId:number;avatarId:number|null}>(c=>{const current=c.courseAvatar,matches=current?.ownerId===user.id&&current.avatarId===choice;
   if(selected.includes(c.id))return matches&&current?.personality.version===personalitySnapshot(chosen).version?[]:[{courseId:c.id,avatarId:choice as number}];
   return matches?[{courseId:c.id,avatarId:null}]:[];
 });
 const unchanged=!changes.length&&choice===savedDefault;
 const all=useRef<HTMLInputElement>(null);
 useEffect(()=>{if(all.current)all.current.indeterminate=selected.length>0&&selected.length<courses.length},[selected,courses.length]);
 const toggle=(id:number,checked:boolean)=>{setSelected(old=>checked?[...new Set([...old,id])]:old.filter(x=>x!==id));setError('')};
 const save=()=>{if(unchanged)return;if(onLink(changes,choice))onClose();else setError('默认分身或班级关联未保存，请检查课程权限和分身状态。')};
 return <div className="overlay" onClick={onClose}><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="关联课程分身" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><h2>关联课程分身</h2><button type="button" aria-label="关闭" onClick={onClose}>×</button></div>
  <p className="muted">选择班级并保存后，课程分身立即参与这些班级的课程答疑。未选班级保持原状；无需发布到资源广场。</p>
  <fieldset className="course-avatar-classes"><legend>授课班级（可选）</legend>
   {courses.length>1&&<label className="course-avatar-select-all"><input ref={all} type="checkbox" checked={selected.length===courses.length} onChange={e=>setSelected(e.target.checked?courses.map(c=>c.id):[])}/>全选 <small>已选 {selected.length} / {courses.length}</small></label>}
   <div className="course-avatar-class-list">{courses.map(c=><label key={c.id} className={selected.includes(c.id)?'selected':''}>
    <input type="checkbox" checked={selected.includes(c.id)} onChange={e=>toggle(c.id,e.target.checked)}/>
    <span>{store.classes.find(b=>b.id===c.classId)?.name||c.classId}</span>
    <small>{activeCourseAvatar(store,c.id)?.name||'未关联'}</small>
   </label>)}</div>
  </fieldset>
  <label className="field">默认教师分身<select value={choice===undefined?'':choice} onChange={e=>{const next=e.target.value?Number(e.target.value):undefined;setChoice(next);setSelected(next===undefined?[]:courses.filter(c=>c.courseAvatar?.ownerId===user.id&&c.courseAvatar.avatarId===next).map(c=>c.id))}}>
   <option value="">请选择教师分身</option>{avatars.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
  </select></label>
  <p className="muted" role="status">{choice!==undefined&&choice===savedDefault&&!changes.length?'当前分身已经保存为默认分身，无需重复保存。班级关联仍是可选项，勾选班级后才会在对应班级的 AI 学习工作台启用。':'选择分身后可单独保存为默认分身，不必勾选班级。勾选班级是另一项设置，用于控制该班级的 AI 学习工作台是否启用分身。'}</p>
  {!avatars.length&&<p className="muted">暂无可用分身，请先在「我的分身」创建。</p>}
  {choice!==undefined&&chosen&&<>
   <section className="course-avatar-mounted-summary" aria-label="分身已挂载内容">
    <header><div><strong>分身已挂载内容</strong><small>保存关联后自动用于所选课程，不需要在这里重复添加</small></div><span>自动沿用</span></header>
    <div className="course-avatar-mounted-grid">
     <article><b>个人知识库</b><strong>{knowledge.length} 个挂载库 · {usableEntries.length} 条可用资料</strong>{knowledge.length>0&&<small>{knowledge.map(base=>base.name).join('、')}</small>}</article>
     <article><b>公开官方知识库</b><strong>{publicOfficial.length} 个挂载库 · {usableOfficialEntries.length} 条可用资料</strong>{publicOfficial.length>0&&<small>{publicOfficial.map(base=>base.name).join('、')}</small>}</article>
     <article><b>会话指令技能</b><strong>{promptSkills.length} 项已启用</strong>{promptSkills.length>0&&<small>{promptSkills.map(skill=>skill.name).join('、')}</small>}</article>
    </div>
    <p>分身当前已挂载、启用且对课程有权限的内容会自动带入；需要增删挂载时，请到「我的分身」管理。</p>
   </section>
  </>}
  {error&&<p role="alert">{error}</p>}
  <div className="modal-actions"><button onClick={onClose}>取消</button><button className="primary" disabled={unchanged||choice!==undefined&&!chosen} onClick={save}>{unchanged&&choice!==undefined&&choice===savedDefault?'默认分身已保存':changes.length?'保存关联':choice===undefined&&savedDefault!==undefined?'清除默认分身':'保存默认分身'}</button></div>
 </div></div>;
}