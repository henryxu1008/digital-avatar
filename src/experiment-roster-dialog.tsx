import {useScheduleConflict} from './experiment-reader';
import {experimentContext} from './experiment-context';
import {ExperimentDialogHeader} from './experiment-dialog-header';
import {ProfilePhoto} from './profile-photo-field';
import {useEffect,useState} from 'react';
import type {Store,User} from './identity';
import {experimentClassOptions,experimentEligibleStudents,independentExperimentStudents,experimentRunRosterLocked,experimentRosterIssue,updateExperimentRoster} from './experiments';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function ExperimentRosterDialog({store,user,id,onClose,onSave}:{store:Store;user:User;id:string;onClose:()=>void;onSave:(next:Store)=>void}){
 const assignment=store.experimentAssignments?.find(a=>a.id===id);
 const original=(store.experimentRuns||[]).filter(r=>r.assignmentId===id).map(r=>r.studentId);
 const [selected,setSelected]=useState(original),[query,setQuery]=useState(''),[onlySelected,setOnlySelected]=useState(false),[visibleLimit,setVisibleLimit]=useState(50);
 useEffect(()=>setVisibleLimit(50),[query,onlySelected]);
 const locked=new Set((store.experimentRuns||[]).filter(r=>r.assignmentId===id&&(experimentContext(store)?.locked.has(r.id)||experimentRunRosterLocked(r))).map(r=>r.studentId));
 const changed=JSON.stringify([...selected].sort())!==JSON.stringify([...original].sort());
 const close=()=>{if(!changed||window.confirm('名单尚未保存，确定放弃修改？'))onClose()};
 const ref=useDialogKeyboard(true,close);
 const groups=assignment?.classIds?experimentClassOptions(store,user,assignment.courseId).filter(g=>assignment.classIds!.includes(g.id)):[];
 const eligible=assignment?(assignment.classIds?[...new Map(groups.flatMap(g=>g.students).map(u=>[u.id,u])).values()]:assignment.courseId===undefined?independentExperimentStudents(store,user):experimentEligibleStudents(store,assignment.courseId)):[];
 const unavailable=selected.filter(id=>!eligible.some(u=>u.id===id));
 const visible=eligible.filter(u=>(!onlySelected||selected.includes(u.id))&&[u.name,u.id,u.studentNumber,u.phone].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const duplicate=useScheduleConflict(store,user,changed&&assignment?{
  templateId:assignment.templateId,date:assignment.dueDate,members:selected.filter(id=>!original.includes(id)).map(id=>({
   id,courseId:groups.find(g=>g.students.some(u=>u.id===id))?.courseId??assignment.courseId
  }))
 }:undefined);
 const issue=duplicate?'部分学生已有相同项目和截止日期的安排。':experimentRosterIssue(store,user,id,selected);
 const limit=assignment?.studentLimit;
 const willSettle=changed&&!!assignment?.platformRewards&&!!assignment.teacherRewardPoints&&selected.length>0&&selected.every(id=>(store.experimentRuns||[]).some(r=>r.assignmentId===assignment.id&&r.studentId===id&&r.status==='已验收'));
 const toggle=(id:string,checked:boolean)=>{if(!checked&&locked.has(id))return;setSelected(prev=>checked?[...new Set([...prev,id])]:prev.filter(x=>x!==id))};
 return <div className="overlay" onClick={close}><div ref={ref} className="modal experiment-modal experiment-dialog" role="dialog" aria-modal="true" aria-label="调整参与名单" onClick={e=>e.stopPropagation()}>
  <ExperimentDialogHeader title="调整参与名单" subtitle={assignment?.title} onClose={close}/><div className="experiment-dialog-body experiment-dialog-grid"><div className="experiment-dialog-main"><section className="experiment-participants">
   <div className="experiment-participants-head"><strong>已选 {selected.length} 人{limit?' / '+limit+' 人':''}</strong>{changed&&<button type="button" onClick={()=>setSelected(original)}>恢复原名单</button>}<button type="button" disabled={!selected.some(id=>!locked.has(id))} onClick={()=>setSelected(selected.filter(id=>locked.has(id)))}>清除可移除项</button></div>
   <input data-dialog-initial-focus aria-label="搜索参与学生" placeholder="搜索姓名、学号、账号或手机号" value={query} onChange={e=>setQuery(e.target.value)}/>
   <label className="experiment-selected-filter"><input type="checkbox" checked={onlySelected} onChange={e=>setOnlySelected(e.target.checked)}/> 仅显示已选</label>
   {unavailable.map(id=><p key={id}>已失去授权的学生 {store.users.find(u=>u.id===id)?.name||id} {locked.has(id)?<small>已有记录，保留任务</small>:<button onClick={()=>toggle(id,false)}>移除</button>}</p>)}
   <div className="experiment-participants-list">{(groups.length?groups:[{id:'all',label:'',students:eligible}]).map(g=>{const members=visible.slice(0,visibleLimit).filter(u=>g.students.some(x=>x.id===u.id));return members.length>0&&<div key={g.id} className="experiment-roster-group">{g.label&&<h4>{g.label}</h4>}{members.map(u=><label key={u.id}><input type="checkbox" checked={selected.includes(u.id)} disabled={locked.has(u.id)||!selected.includes(u.id)&&limit!==undefined&&selected.length>=limit} onChange={e=>toggle(u.id,e.target.checked)}/><ProfilePhoto className="experiment-person-avatar" photo={u.profilePhoto} name={u.name}/><span>{u.name} <small>{u.studentNumber||u.id}{locked.has(u.id)?' · 已有记录':''}</small></span></label>)}</div>})}{visible.length>visibleLimit&&<button onClick={()=>setVisibleLimit(n=>n+50)}>显示更多（{visibleLimit}/{visible.length}）</button>}</div>
   {!visible.length&&<p className="muted">没有匹配的学生。</p>}
  </section></div><aside className="experiment-dialog-aside"><h3>调整说明</h3><p className="experiment-dialog-note">截止前可添加授权学生。已有学习、答疑或成果记录的任务不可移除。</p>{willSettle&&<p className="experiment-dialog-note">保存后剩余学生均已验收，将结算教师指导奖励。</p>}</aside></div>
  {changed&&<p className="experiment-form-hint">新增 {selected.filter(id=>!original.includes(id)).length} 人 · 移除 {original.filter(id=>!selected.includes(id)).length} 人</p>}
  {changed&&!!assignment?.rewardPoints&&<p className="experiment-form-hint">学生奖励预计 {Math.round(selected.filter(id=>!(store.experimentRuns||[]).some(r=>r.assignmentId===assignment.id&&r.studentId===id&&r.status==='已验收')).length*assignment.rewardPoints*10000)/10000} 积分，终验通过后结算。</p>}
  {changed&&issue&&<p role="alert" className="experiment-reward-warning">{issue}</p>}
  <div className="modal-actions experiment-dialog-actions"><button onClick={close}>取消</button><button className="primary" disabled={!changed||!!issue} onClick={()=>{if(original.some(id=>!selected.includes(id))&&!window.confirm('移除后，未开始学生的对应任务将撤销。确定保存名单？'))return;const next=updateExperimentRoster(store,user,id,selected);if(next!==store)onSave(next)}}>保存名单</button></div>
 </div></div>;
}
