import type {Classroom,Store} from './identity';
import {AcademicYearField,AuthorizedClassesField} from './course-form-fields';
import './course-editor-fields.css';

type Props={
 mode:'create'|'edit';store:Store;classes:Classroom[];draft:Record<string,string>;
 change:(key:string,value:string)=>void;className?:string;shared?:boolean;sharedLocked?:boolean;
};

export function CourseEditorFields({mode,store,classes,draft,change,className,shared,sharedLocked}:Props){
 const basic=<>
  <label className="field">课程名称<input maxLength={80} placeholder="输入课程名称" value={draft.name||''} onChange={e=>change('name',e.target.value)}/></label>
  <div className="course-editor-pair">
   <AcademicYearField value={draft.academicYear||''} onChange={v=>change('academicYear',v)}/>
   <label className="field">学期<select aria-label="学期" value={draft.semester||''} onChange={e=>change('semester',e.target.value)}><option value="">请选择</option><option>第一学期</option><option>第二学期</option></select></label>
  </div>
  <label className="field">课程简介<textarea maxLength={500} placeholder="介绍课程内容、学习目标及实践方向" value={draft.intro||''} onChange={e=>change('intro',e.target.value)}/>
   <small className="course-editor-counter">{(draft.intro||'').length}/500 字</small>
  </label>
 </>;
 return <>
  <p className="course-editor-intro">{mode==='create'?'请选择这门课程实际授课的班级。默认不勾选，创建后可继续调整。':'当前班级 · '+(className||'班级不可用')}</p>
  <div className="course-editor-grid">
   <section className="course-editor-section">
    <h3>课程基本信息</h3>
    {mode==='edit'&&shared&&<p className="course-editor-hint">名称和简介同步至关联班级，学年学期仅修改本班。{sharedLocked?'当前缺少部分班级授权，无法修改共同信息。':'修改共同信息需要全部关联班级授权。'}</p>}
    <fieldset className="course-editor-basic" disabled={sharedLocked}>{basic}</fieldset>
    {mode==='edit'&&<p className="course-editor-hint">保存后同步学生课程卡片及课程详情。</p>}
   </section>
   <section className="course-editor-section course-editor-plan">
    <h3>{mode==='create'?'关联班级':'本班教学计划'}</h3>
    {mode==='create'?<>
     <AuthorizedClassesField store={store} classes={classes} value={JSON.parse(draft.classIds||'[]')} onChange={v=>change('classIds',JSON.stringify(v))}/>
     <label className="course-start-now"><input type="checkbox" checked={draft.startNow==='true'} onChange={e=>change('startNow',String(e.target.checked))}/><span><strong>创建后立即开课</strong><small>所选班级进入进行中。未勾选可稍后手动开课。</small></span></label>
     <p className="course-editor-hint">仅关联主动勾选的班级。班级授课教师可维护本班已关联课程。</p>
    </>:<>
     <div className="course-editor-status"><span>教学状态</span><strong>{draft.teachingStatus||'未开始'}</strong></div>
     <p className="course-editor-hint">开课、结课或重新开课请在课程管理中操作。</p>
     <label className="field">计划开课日期（选填）<input type="date" value={draft.teachingStartDate||''} onChange={e=>change('teachingStartDate',e.target.value)}/></label>
     <label className="field">计划结课日期（选填）<input type="date" min={draft.teachingStartDate||undefined} value={draft.teachingEndDate||''} onChange={e=>change('teachingEndDate',e.target.value)}/></label>
     <p className="course-editor-hint">日期用于提醒，教学状态由教师确认调整。</p>
    </>}
   </section>
  </div>
 </>;
}
