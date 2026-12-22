import type {RefObject} from 'react';

export type ExperimentEditorDraft={
 id?:string;courseId?:number;title:string;references:string;guide:string;
 acceptance:string;enabled:boolean;teacherOnly?:boolean;rewardPoints?:number;teacherRewardPoints?:number;claimLimit?:number;studentsPerTeacher?:number;
};

type Props={
 draft:ExperimentEditorDraft;onChange:(draft:ExperimentEditorDraft)=>void;
 teacher:boolean;courses:{id:number;label:string}[];rewardValid:boolean;claimUsed:number;
 dialogRef:RefObject<HTMLDivElement|null>;onClose:()=>void;onSave:()=>void;onArchive?:()=>void;
};

export function ExperimentEditor({draft,onChange,teacher,courses,rewardValid,claimUsed,dialogRef,onClose,onSave,onArchive}:Props){
 const patch=(value:Partial<ExperimentEditorDraft>)=>onChange({...draft,...value});
 const missing=[!draft.title.trim(),!draft.references.trim(),!draft.guide.trim(),!draft.acceptance.trim()].filter(Boolean).length;
 const rulesValid=[draft.teacherRewardPoints??0].every(n=>Number.isFinite(n)&&n>=0&&n<=1000000&&Math.round(n*10000)/10000===n)&&[draft.claimLimit??0,draft.studentsPerTeacher??0].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000);
 const claimValid=!draft.claimLimit||draft.claimLimit>=claimUsed;
 const ready=!missing&&rewardValid&&rulesValid&&claimValid;
 return <div className="overlay" onClick={onClose}>
  <div ref={dialogRef} className="modal experiment-editor-wide" role="dialog" aria-modal="true" aria-label="配置实验项目" onClick={e=>e.stopPropagation()}>
   <form noValidate onSubmit={e=>{e.preventDefault();if(ready)onSave()}}>
    <div className="ee-header">
     <div><div className="ee-eyebrow">实验项目库</div><h2 id="experiment-editor-title">{draft.id?'编辑实验项目':'新增实验项目'}</h2><p>管理员发布后，教师可领取并选择参与学生。教师个人项目可自行安排。</p></div>
     <button type="button" className="ee-close" aria-label="关闭项目编辑" onClick={onClose}>×</button>
    </div>
    <div className="ee-body">
     <section className="ee-section">
      <h3><span>01</span> 基本信息</h3>
      <div className={'ee-basics'+(teacher&&draft.courseId?' ee-with-course':'')}>
       <label className="ee-field"><span>项目名称 <b>*</b></span><input data-dialog-initial-focus aria-label="项目名称" aria-required="true" maxLength={100} placeholder="例如：知识库资料入库实验" value={draft.title} onChange={e=>patch({title:e.target.value})}/></label>
       {teacher&&draft.courseId!==undefined&&<label className="ee-field"><span>原关联课程</span><select aria-label="原关联课程" disabled value={draft.courseId||''} onChange={e=>patch({courseId:e.target.value?Number(e.target.value):undefined})}>
        <option value="">请选择课程</option>{courses.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
       </select></label>}
      </div>
     </section>
     <section className="ee-section">
      <h3><span>02</span> 实验内容</h3>
      <div className="ee-content-grid">
       <label className="ee-field ee-guide"><span>实验指导 <b>*</b></span><small>按顺序写清操作步骤和需要记录的结果。</small>
        <textarea aria-label="实验指导" aria-required="true" maxLength={4000} placeholder={'1. 准备实验环境与资料\n2. 执行操作并记录结果\n3. 整理提交成果'} value={draft.guide} onChange={e=>patch({guide:e.target.value})}/>
        <em>{draft.guide.length}/4000</em>
       </label>
       <div className="ee-side">
        <label className="ee-field"><span>参考资料 <b>*</b></span><small>填写教材章节、数据来源或资料名称。</small>
         <textarea aria-label="参考资料" aria-required="true" maxLength={4000} placeholder="例如：教材第 3 章、课程提供的样例数据" value={draft.references} onChange={e=>patch({references:e.target.value})}/><em>{draft.references.length}/4000</em>
        </label>
        <label className="ee-field"><span>验收标准 <b>*</b></span><small>说明提交内容与可核验的通过条件。</small>
         <textarea aria-label="验收标准" aria-required="true" maxLength={4000} placeholder="例如：提交操作记录，说明索引结果并附验证结论" value={draft.acceptance} onChange={e=>patch({acceptance:e.target.value})}/><em>{draft.acceptance.length}/4000</em>
        </label>
       </div>
      </div>
     </section>
     <section className="ee-settings">
      <div className="ee-setting"><label className="ee-field"><span> {teacher?'学生完成奖励':'每位学生奖励'} <i>选填</i></span>
       <input type="number" aria-label={teacher?"完成奖励积分":"每位学生奖励积分"} min="0" max="1000000" step="0.0001" placeholder="0" value={draft.rewardPoints??''} aria-invalid={!rewardValid} onChange={e=>patch({rewardPoints:e.target.value===''?undefined:Number(e.target.value)})}/>
      </label><small> {teacher?'验收通过后由发布教师余额支付。':'学生经教师验收通过后由平台发放一次；自主练习不发奖励。'} 0 表示无奖励。</small>
      {!rewardValid&&<small role="alert" className="ee-error">请输入 0 至 1000000，最多四位小数。</small>}</div>
      {!teacher&&<>
       <div className="ee-setting"><label className="ee-field"><span>每位教师奖励积分</span><input type="number" aria-label="每位教师奖励积分" min="0" max="1000000" step="0.0001" placeholder="0" value={draft.teacherRewardPoints??''} onChange={e=>patch({teacherRewardPoints:Number(e.target.value)})}/></label><small>该教师安排的全部学生通过验收后，平台一次性发放。</small></div>
       <div className="ee-setting"><label className="ee-field"><span>教师领取次数上限</span><input type="number" aria-label="教师领取次数上限" min="0" max="1000000" step="1" placeholder="不限" value={draft.claimLimit||''} onChange={e=>patch({claimLimit:Number(e.target.value)})}/></label><small>每位教师限领一次，留空表示不限。已领取 {claimUsed} 次。</small>{!claimValid&&<small role="alert" className="ee-error">上限不能低于已领取次数。</small>}</div>
       <div className="ee-setting"><label className="ee-field"><span>每位教师可选学生上限</span><input type="number" aria-label="每位教师可选学生上限" min="0" max="1000000" step="1" placeholder="不限" value={draft.studentsPerTeacher||''} onChange={e=>patch({studentsPerTeacher:Number(e.target.value)})}/></label><small>限制每次领取可指定的人数，留空表示不限。</small></div>
       {!rulesValid&&<small role="alert" className="ee-error">请填写有效的积分和整数名额。</small>}
      </>}
      {teacher?<div className="ee-setting ee-switch-setting"><label className="ee-switch"><input type="checkbox" role="switch" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/><span>允许安排实验</span></label>
       <small>关闭后不再供新安排选用，已有实验记录保留。</small>
      </div>:<div className="ee-setting ee-switch-setting">
       <label className="ee-switch"><input type="checkbox" role="switch" checked={!!draft.teacherOnly} onChange={e=>patch({teacherOnly:e.target.checked})}/><span>仅教师安排</span></label>
       <small>{draft.teacherOnly?'教师可安排给学生，学生不能自行开始新练习。已开始的自主练习可继续。':'教师可安排给学生，学生也可自主开始练习。'}</small>
       {draft.id&&<label className="ee-switch"><input type="checkbox" role="switch" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/><span>启用项目</span></label>}
       {draft.id&&<small>{draft.enabled?"停用后停止新安排和自主练习，已有记录保留。":"已停用，已有实验记录保留。"}</small>}
      </div>}
     </section>
    </div>
    <div className="ee-footer">
     <div className="ee-footer-note" aria-live="polite">{missing?('还有 '+missing+' 项必填内容待填写'):!rewardValid||!rulesValid||!claimValid?'请检查积分和名额':'必填内容已完成'}</div>
     <div className="ee-actions">{onArchive&&<button type="button" className="ee-archive" onClick={onArchive}>归档项目</button>}
      <button type="button" onClick={onClose}>取消</button><button type="submit" className="primary" disabled={!ready}>{!teacher&&!draft.id?"发布项目":"保存项目"}</button>
     </div>
    </div>
   </form>
  </div>
 </div>;
}
