import {useRef,useState} from 'react';
import type {Course,Store,User,CourseTeachingPlanInput} from './identity';
import {classesFor,courseIds,courseTeachingLinkIssue} from './identity';
import {coursePhase,courseReminder,validTeachingDates} from './course-lifecycle';
import {confirmMuteCourseReminder} from './course-lifecycle-dialog';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {organizationPath} from './organization-tree';
import './course-teaching-plans.css';

type Props={store:Store;user:User;course:Course;onClose:()=>void;onSave:(plans:CourseTeachingPlanInput[])=>Promise<boolean>;onUnlink:(id:number)=>Promise<boolean>;onView:(id:number)=>void;onSnooze:(id:number)=>void;onReminder:(id:number,kind:'开课'|'结课',muted:boolean)=>void};
export function CourseTeachingPlansDialog({store,user,course,onClose,onSave,onUnlink,onView,onSnooze,onReminder}:Props){
 const classes=classesFor(store,user),authorized=new Set(courseIds(store,user)),group=course.courseGroupId?store.courses.filter(c=>c.courseGroupId===course.courseGroupId&&(!store.school||c.semester===course.semester)&&authorized.has(c.id)&&!c.teachingCancellation):[course];
 const [plans,setPlans]=useState<Record<string,CourseTeachingPlanInput>>(()=>Object.fromEntries((course.courseGroupId?group:[]).filter(c=>classes.some(b=>b.id===c.classId)).map(c=>[c.classId,{classId:c.classId,start:c.teachingStartDate||'',end:c.teachingEndDate||''}])));
 const initial=useRef(JSON.stringify(plans));
 const initialSchool=useRef(store.school);
 const snapshot=useRef({groupId:course.courseGroupId||null,members:Object.fromEntries((course.courseGroupId?store.courses.filter(c=>c.courseGroupId===course.courseGroupId&&!c.teachingCancellation&&classes.some(b=>b.id===c.classId)):group).map(c=>[c.classId,{id:c.id,start:c.teachingStartDate||'',end:c.teachingEndDate||''}])),links:Object.fromEntries(store.courses.filter(c=>classes.some(b=>b.id===c.classId)).map(c=>[c.id,{start:c.teachingStartDate||'',end:c.teachingEndDate||''}]))});
 const [query,setQuery]=useState(''),[error,setError]=useState(''),[selectedOnly,setSelectedOnly]=useState(false);
 const dirty=JSON.stringify(plans)!==initial.current;
 const [saving,setSaving]=useState(false);
 const commit=async(action:()=>Promise<boolean>,message:string)=>{
  if(saving)return;
  setSaving(true);setError('');
  try{
   if(await action())onClose();
   else setError(message);
  }catch(e){setError(e instanceof Error&&e.message?e.message:message)}
  finally{setSaving(false)}
 };
 const close=()=>{if(saving)return;if(JSON.stringify(plans)!==initial.current&&!window.confirm('教学计划尚未保存，确认放弃修改？'))return;onClose()};
 const ref=useDialogKeyboard(true,close);
 const update=(id:string,key:'start'|'end',value:string)=>{setError('');setPlans(p=>({...p,[id]:{...p[id],[key]:value}}))};
 const select=(id:string)=>{setError('');setPlans(p=>{const next={...p};if(next[id])delete next[id];else {const member=group.find(c=>c.classId===id);next[id]={classId:id,start:member?.teachingStartDate||'',end:member?.teachingEndDate||''}}return next})};
 const existing=(id:string)=>group.find(c=>c.classId===id);
 const conflictFor=(id:string)=>store.courses.find(x=>x.classId===id&&x.name===course.name&&!group.some(g=>g.id===x.id));
 const linkIssue=(c:Course)=>courseTeachingLinkIssue(store,user,course,c);
 const link=(id:string,c:Course)=>{setError('');setPlans(p=>{const next={...p};if(next[id])delete next[id];else next[id]={classId:id,start:c.teachingStartDate||'',end:c.teachingEndDate||'',existingCourseId:c.id};return next})};
 const unlink=(c:Course)=>{if(!window.confirm('解除后该班不再显示此课程，学生将无法访问。原有资料、作业和学情保留，重新关联后可恢复。确认解除？'))return;void commit(()=>onUnlink(c.id),'解除失败，请检查课程授权。')};
 const available=classes.filter(c=>(!store.school||existing(c.id))&&(!selectedOnly||!!plans[c.id])&&[c.name,c.id,organizationPath(store,c.orgId)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const submit=()=>{if(!course.courseGroupId&&!plans[course.classId]){setError('请先勾选当前课程所属班级，再保存关联。');return}const invalid=Object.values(plans).find(p=>!validTeachingDates(p.start,p.end));if(invalid){setQuery('');setSelectedOnly(true);setError((classes.find(c=>c.id===invalid.classId)?.name||invalid.classId)+' 的计划结课不能早于开课，请检查日期。');return}
  if(Object.values(plans).some(p=>p.existingCourseId!==undefined)&&!window.confirm('关联后你将获得所选班级这门课程的授课权限，课程简介将与当前课程同步。原有资料、作业、学情和状态会保留。确认关联？'))return;
  const before=JSON.parse(initial.current) as Record<string,CourseTeachingPlanInput>;
  const changes=Object.values(plans).filter(p=>JSON.stringify(p)!==JSON.stringify(before[p.classId])).map(p=>{const m=snapshot.current.members[p.classId],l=p.existingCourseId!==undefined?snapshot.current.links[p.existingCourseId]:undefined;return {...p,expected:{groupId:snapshot.current.groupId,courseId:m?.id??null,...(initialSchool.current?{revision:initialSchool.current.courses.find(section=>section.id===m?.id)?.plan?.revision??0}:{}),start:m?.start||'',end:m?.end||'',...(l?{linkedStart:l.start,linkedEnd:l.end}:{})}}});
  void commit(()=>onSave(changes),'保存失败，课程计划或授权可能已变更。请取消后重新打开核对。')};
 return <div className="overlay" onClick={close}><div className="modal teaching-plans-dialog" inert={saving} aria-busy={saving} ref={ref} role="dialog" aria-modal="true" aria-label="班级教学计划" onClick={e=>e.stopPropagation()}>
  <div className="teaching-plans-head"><div><h2>班级教学计划</h2><p>{course.name} · 按班级设置教学日期</p></div><button aria-label="关闭" onClick={close}>×</button></div>
  <div className="teaching-plans-body"><div className="teaching-plans-intro">{store.school?'班级关联由教务维护，各班独立设置计划日期。':'勾选并保存后，班级才关联本课程。各班独立设置计划日期。'}</div>
   <div className="teaching-plans-filters"><label className="teaching-plans-search">搜索授权班级<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="输入班级名称、编号或组织"/></label><button aria-pressed={selectedOnly} onClick={()=>{setSelectedOnly(v=>!v);setQuery('')}}>{selectedOnly?'查看全部':'仅看已选'}（{Object.keys(plans).length}）</button></div>
   <div className="teaching-plans-list">{available.map(c=>{const plan=plans[c.id],member=existing(c.id),conflict=!member?conflictFor(c.id):undefined;return <section className={'teaching-plan-row'+(plan?' is-selected':'')} key={c.id}>
    <div className="teaching-plan-identity">
    <label className="teaching-plan-choice"><input type="checkbox" checked={!!plan} disabled={!!store.school||!!member&&!!course.courseGroupId||!!conflict&&!!linkIssue(conflict)} onChange={()=>conflict?link(c.id,conflict):select(c.id)}/><strong>{c.name}</strong><small>{c.id}</small>{member&&course.courseGroupId&&<em>{coursePhase(member)}</em>}{member&&!course.courseGroupId&&<em>待确认班级关联</em>}{conflict&&<em>{linkIssue(conflict)|| (plan?'将关联已有课程':'可勾选关联本班课程')}</em>}</label>
    <div className="teaching-plan-org">{organizationPath(store,c.orgId)||'组织未配置'}</div>
    {(member||conflict)&&<div className="teaching-plan-org">{[ (member||conflict)?.academicYear,(member||conflict)?.semester ].filter(Boolean).join(' · ')||'学年学期未设置'}</div>}
    </div>
    {plan&&<div className="teaching-plan-schedule">
    {plan&&<div className="teaching-plan-dates"><label>计划开课<input type="date" value={plan.start} onChange={e=>update(c.id,'start',e.target.value)}/></label><label>计划结课<input type="date" value={plan.end} min={plan.start||undefined} onChange={e=>update(c.id,'end',e.target.value)}/></label></div>}
    {plan&&!member&&!conflict&&<label className="teaching-plan-start-now"><input type="checkbox" checked={!!plan.startNow} onChange={e=>{setError('');setPlans(p=>({...p,[c.id]:{...p[c.id],startNow:e.target.checked}}))}}/>创建该班课程后立即开课</label>}
    </div>}
    {member&&course.courseGroupId&&<div className="teaching-plan-row-actions"><button disabled={dirty} title={dirty?'请先保存或放弃当前修改':undefined} onClick={()=>{onClose();onView(member.id)}}>查看本班课程</button><button disabled={!!store.school||dirty} title={store.school?'班级关联由教务维护':dirty?'请先保存或放弃当前修改':undefined} onClick={()=>unlink(member)}>解除关联</button>
     {courseReminder(member)&&<><button disabled={dirty} onClick={()=>onSnooze(member.id)}>明天提醒</button><button disabled={dirty} onClick={()=>{const kind=coursePhase(member)==='未开始'?'开课':'结课';confirmMuteCourseReminder(kind,()=>onReminder(member.id,kind,true))}}>不再提醒</button></>}
     {member.teachingReminderMuted?.map(kind=><button key={kind} disabled={dirty} onClick={()=>onReminder(member.id,kind,false)}>恢复{kind}提醒</button>)}
    </div>}
   </section>})}{!available.length&&<p>没有匹配的授权班级。</p>}</div>
   <p className="teaching-plans-note">资料关联班级在上传资料时选择。关联已有课程会保留该班记录。各班作业、学情及积分预算独立维护。{dirty&&' 请先保存或取消修改，再操作提醒或课程。'}</p>
   {error&&<p role="alert">{error}</p>}
  </div><div className="teaching-plans-footer"><small>已选 {Object.keys(plans).length} 个班级</small><button onClick={close}>取消</button><button className="teacher-course-primary" disabled={!dirty} onClick={submit}>保存教学计划</button></div>
 </div></div>;
}
