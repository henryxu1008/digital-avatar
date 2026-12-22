import {ExperimentDialogHeader} from './experiment-dialog-header';
import {useState} from 'react';
import type {Store,User} from './identity';
import {experimentEligibleStudents,independentExperimentStudents,experimentRosterIssue,updateExperimentRoster} from './experiments';
import {useDialogKeyboard} from './use-dialog-keyboard';

export function ExperimentRosterDialog({store,user,id,onClose,onSave}:{store:Store;user:User;id:string;onClose:()=>void;onSave:(next:Store)=>void}){
 const assignment=store.experimentAssignments?.find(a=>a.id===id);
 const original=(store.experimentRuns||[]).filter(r=>r.assignmentId===id).map(r=>r.studentId);
 const [selected,setSelected]=useState(original),[query,setQuery]=useState(''),[onlySelected,setOnlySelected]=useState(false);
 const changed=JSON.stringify([...selected].sort())!==JSON.stringify([...original].sort());
 const close=()=>{if(!changed||window.confirm('名单尚未保存，确定放弃修改？'))onClose()};
 const ref=useDialogKeyboard(true,close);
 const eligible=assignment?(assignment.courseId===undefined?independentExperimentStudents(store,user):experimentEligibleStudents(store,assignment.courseId)):[];
 const unavailable=selected.filter(id=>!eligible.some(u=>u.id===id));
 const visible=eligible.filter(u=>(!onlySelected||selected.includes(u.id))&&[u.name,u.id,u.studentNumber,u.phone].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const issue=experimentRosterIssue(store,user,id,selected);
 const limit=assignment?.studentLimit;
 const toggle=(id:string,checked:boolean)=>setSelected(prev=>checked?[...new Set([...prev,id])]:prev.filter(x=>x!==id));
 return <div className="overlay" onClick={close}><div ref={ref} className="modal experiment-modal experiment-dialog" role="dialog" aria-modal="true" aria-label="调整参与名单" onClick={e=>e.stopPropagation()}>
  <ExperimentDialogHeader title="调整参与名单" subtitle={assignment?.title} onClose={close}/><div className="experiment-dialog-body experiment-dialog-grid"><div className="experiment-dialog-main"><section className="experiment-participants">
   <div className="experiment-participants-head"><strong>已选 {selected.length} 人{limit?' / '+limit+' 人':''}</strong><button type="button" disabled={!selected.length} onClick={()=>setSelected([])}>清空</button></div>
   <input data-dialog-initial-focus aria-label="搜索参与学生" placeholder="搜索姓名、学号、账号或手机号" value={query} onChange={e=>setQuery(e.target.value)}/>
   <label className="experiment-selected-filter"><input type="checkbox" checked={onlySelected} onChange={e=>setOnlySelected(e.target.checked)}/> 仅显示已选</label>
   {unavailable.map(id=><p key={id}>已失去授权的学生 {store.users.find(u=>u.id===id)?.name||id} <button onClick={()=>toggle(id,false)}>移除</button></p>)}
   <div className="experiment-participants-list">{visible.map(u=><label key={u.id}><input type="checkbox" checked={selected.includes(u.id)} disabled={!selected.includes(u.id)&&limit!==undefined&&selected.length>=limit} onChange={e=>toggle(u.id,e.target.checked)}/><span>{u.name} <small>{u.studentNumber||u.id}</small></span></label>)}</div>
   {!visible.length&&<p className="muted">没有匹配的学生。</p>}
  </section></div><aside className="experiment-dialog-aside"><h3>调整说明</h3><p className="experiment-dialog-note">仅可在学生开始实验前调整。保存后同步学生任务，已有记录保留。</p></aside></div>
  {changed&&issue&&<p role="alert" className="experiment-reward-warning">{issue}</p>}
  <div className="modal-actions experiment-dialog-actions"><button onClick={close}>取消</button><button className="primary" disabled={!changed||!!issue} onClick={()=>{const next=updateExperimentRoster(store,user,id,selected);if(next!==store)onSave(next)}}>保存名单</button></div>
 </div></div>;
}
