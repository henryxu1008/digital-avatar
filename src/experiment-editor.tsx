import type {RefObject} from 'react';
import type {OfficialExperimentStatus,ExperimentVersion} from './experiments';

export type ExperimentEditorDraft={
 lifecycle?:OfficialExperimentStatus;id?:string;courseId?:number;title:string;references:string;guide:string;
 acceptance:string;enabled:boolean;teacherOnly?:boolean;rewardPoints?:number;teacherRewardPoints?:number;selfStudentRewardPoints?:number;selfTeacherRewardPoints?:number;openRewardPoints?:number;openClaimLimit?:number;claimLimit?:number;studentsPerTeacher?:number;
};

type Props={
 draft:ExperimentEditorDraft;onChange:(draft:ExperimentEditorDraft)=>void;
 teacher:boolean;official?:boolean;versions?:ExperimentVersion[];claimUsed:number;openClaimUsed:number;courses:{id:number;label:string}[];rewardValid:boolean;
 dialogRef:RefObject<HTMLDivElement|null>;onClose:()=>void;onSave:(status?:OfficialExperimentStatus)=>void;onArchive?:()=>void;onDelete?:()=>void;
};

export function ExperimentEditor({draft,onChange,teacher,official,versions,claimUsed,openClaimUsed,courses,rewardValid,dialogRef,onClose,onSave,onArchive,onDelete}:Props){
 const patch=(value:Partial<ExperimentEditorDraft>)=>onChange({...draft,...value});
 const missing=[!draft.title.trim(),!draft.references.trim(),!draft.guide.trim(),!draft.acceptance.trim()].filter(Boolean).length;
 const validPoints=(n:number)=>Number.isFinite(n)&&n>=0&&n<=1000000&&Math.round(n*10000)/10000===n;
 const validCount=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
 const rulesValid=teacher?true:draft.teacherOnly?[draft.rewardPoints??0,draft.teacherRewardPoints??0].every(validPoints)&&[draft.claimLimit??0,draft.studentsPerTeacher??0].every(validCount):validPoints(draft.openRewardPoints??0)&&validCount(draft.openClaimLimit??0);
 const claimValid=!draft.teacherOnly||!draft.claimLimit||draft.claimLimit>=claimUsed;
 const openLimitValid=!draft.openClaimLimit||draft.openClaimLimit>=openClaimUsed;
 const ready=!missing&&(teacher||draft.teacherOnly?rewardValid:true)&&rulesValid&&claimValid&&(!!draft.teacherOnly||openLimitValid);
 return <div className="overlay" onClick={onClose}>
  <div ref={dialogRef} className="modal experiment-editor-wide" role="dialog" aria-modal="true" aria-label="配置实验项目" onClick={e=>e.stopPropagation()}>
   <form noValidate onSubmit={e=>{e.preventDefault();if(ready)onSave(official?(draft.lifecycle||'草稿'):undefined)}}>
    <div className="ee-header">
     <div><div className="ee-eyebrow">实验项目库</div><h2 id="experiment-editor-title">{draft.id?'编辑实验项目':'新增实验项目'}</h2><p>{official?'编写官方模板，发布后供教师安排或按权限开放自主练习。':'先保存实验项目，安排时可直接选择学生，也可关联课程并设置截止日期。'}</p></div>
     <button type="button" className="ee-close" aria-label="关闭项目编辑" onClick={onClose}>×</button>
    </div>
    <div className="ee-body">
     <section className="ee-section">
      <h3><span>01</span> 基本信息</h3>
      <div className={'ee-basics'+(teacher&&draft.courseId?' ee-with-course':'')}>
       <label className="ee-field"><span>项目名称 <b>*</b></span><input data-dialog-initial-focus aria-label="项目名称" aria-required="true" maxLength={100} placeholder="例如：知识库资料入库实验" value={draft.title} onChange={e=>patch({title:e.target.value})}/></label>
       {teacher&&draft.courseId!==undefined&&<div className="ee-field"><span>原关联课程</span><small>{courses.find(c=>c.id===draft.courseId)?.label||'课程授权已失效'}</small></div>}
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
      {!teacher&&<div className="ee-setting ee-switch-setting">
       <label className="ee-switch"><input type="checkbox" role="switch" checked={!!draft.teacherOnly} onChange={e=>patch({teacherOnly:e.target.checked})}/><span>仅教师安排</span></label>
       <small>{draft.teacherOnly?'教师领取后安排学生，学生不能自主领取。':'教师和学生均可自主领取，每人每项目仅限一次。'}</small>
      </div>}
      {teacher&&<div className="ee-setting"><label className="ee-field"><span>学生完成奖励 <i>选填</i></span>
       <input type="number" aria-label="完成奖励积分" min="0" max="1000000" step="0.0001" placeholder="0" value={draft.rewardPoints??''} aria-invalid={!rewardValid} onChange={e=>patch({rewardPoints:e.target.value===''?undefined:Number(e.target.value)})}/>
      </label><small>验收通过后由发布教师余额支付。0 表示无奖励。</small>{!rewardValid&&<small role="alert" className="ee-error">请输入 0 至 1000000，最多四位小数。</small>}</div>}
      {!teacher&&draft.teacherOnly&&<>
       <div className="ee-setting"><label className="ee-field"><span>每位学生奖励</span><input type="number" aria-label="每位学生奖励积分" min="0" max="1000000" step="0.0001" placeholder="0" value={draft.rewardPoints??''} onChange={e=>patch({rewardPoints:Number(e.target.value)})}/></label><small>学生通过教师初验和平台终验后发放一次。0 表示无奖励。</small></div>
       <div className="ee-setting"><label className="ee-field"><span>教师指导奖励</span><input type="number" aria-label="教师指导奖励积分" min="0" max="1000000" step="0.0001" placeholder="0" value={draft.teacherRewardPoints??''} onChange={e=>patch({teacherRewardPoints:Number(e.target.value)})}/></label><small>该教师安排的全部学生终验通过后，平台一次性发放。</small></div>
       <div className="ee-setting"><label className="ee-field"><span>教师领取次数上限</span><input type="number" aria-label="教师领取次数上限" min="0" max="1000000" step="1" placeholder="不限" value={draft.claimLimit||''} onChange={e=>patch({claimLimit:Number(e.target.value)})}/></label><small>每位教师限领一次，留空表示不限。已领取 {claimUsed} 次。</small>{!claimValid&&<small role="alert" className="ee-error">上限不能低于已领取次数。</small>}</div>
       <div className="ee-setting"><label className="ee-field"><span>每位教师可选学生上限</span><input type="number" aria-label="每位教师可选学生上限" min="0" max="1000000" step="1" placeholder="不限" value={draft.studentsPerTeacher||''} onChange={e=>patch({studentsPerTeacher:Number(e.target.value)})}/></label><small>限制每次安排的学生人数，留空表示不限。</small></div>
      </>}
      {!teacher&&!draft.teacherOnly&&<>
       <div className="ee-setting"><label className="ee-field"><span>完成奖励积分</span><input type="number" aria-label="完成奖励积分" min="0" max="1000000" step="0.0001" placeholder="0" value={draft.openRewardPoints??''} onChange={e=>patch({openRewardPoints:Number(e.target.value)})}/></label><small>师生统一奖励，平台终验通过后发放一次。0 表示无奖励。</small></div>
       <div className="ee-setting"><label className="ee-field"><span>总领取次数</span><input type="number" aria-label="总领取次数" min="0" max="1000000" step="1" placeholder="不限" value={draft.openClaimLimit||''} onChange={e=>patch({openClaimLimit:Number(e.target.value)})}/></label><small>师生共用名额，每人只能领取一次。留空表示不限。已领取 {openClaimUsed} 次。</small>{!openLimitValid&&<small role="alert" className="ee-error">上限不能低于已领取次数。</small>}</div>
      </>}
      {!rulesValid&&<small role="alert" className="ee-error">请填写有效的积分和整数名额。</small>}
      {teacher&&<div className="ee-setting ee-switch-setting"><label className="ee-switch"><input type="checkbox" role="switch" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/><span>允许安排实验</span></label><small>关闭后不再供新安排选用，已有实验记录保留。</small></div>}
      {!teacher&&!official&&draft.id&&<div className="ee-setting ee-switch-setting"><label className="ee-switch"><input type="checkbox" role="switch" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/><span>启用项目</span></label><small>{draft.enabled?'停用后停止新安排和自主练习，已有记录保留。':'已停用，已有实验记录保留。'}</small></div>}
     </section>
     {official&&draft.lifecycle==='已发布'&&<p className="ee-publish-note">保存修改会生成新的发布版本，仅影响后续安排和新练习。</p>}
     {official&&!!versions?.length&&<section className="ee-section"><h3>发布版本记录</h3>{[...versions].reverse().map(v=><details className="ee-version" key={v.version}><summary>版本 {v.version} · {new Date(v.publishedAt).toLocaleString('zh-CN')}</summary><p>{v.title}</p><p>参考资料　{v.references}</p><p>实验指导　{v.guide}</p><p>验收标准　{v.acceptance}</p><p>{v.teacherOnly?'仅教师安排 · 安排学生 '+v.rewardPoints+' 积分 · 教师指导 '+v.teacherRewardPoints+' 积分':'师生自主领取 · 完成奖励 '+(v.openRewardPoints??(v.selfStudentRewardPoints||v.selfTeacherRewardPoints||0))+' 积分 · 总领取 '+(v.openClaimLimit||'不限')+' 次'}</p></details>)}</section>}
    </div>
    <div className="ee-footer">
     <div className="ee-footer-note" aria-live="polite">{official&&draft.lifecycle==='草稿'?'草稿仅需填写项目名称即可保存':missing?('还有 '+missing+' 项必填内容待填写'):(teacher||draft.teacherOnly)&&!rewardValid||!rulesValid||!claimValid||(!draft.teacherOnly&&!openLimitValid)?'请检查奖励积分和领取名额':'必填内容已完成'}</div>
     <div className="ee-actions">{onDelete&&<button type="button" className="ee-archive" onClick={onDelete}>删除草稿</button>}{onArchive&&<button type="button" className="ee-archive" onClick={onArchive}>归档项目</button>}
      <button type="button" onClick={onClose}>取消</button>
      {official&&draft.lifecycle!=='已发布'?<>
       <button type="button" disabled={!draft.title.trim()||(teacher||draft.teacherOnly)&&!rewardValid||!rulesValid||!claimValid||(!draft.teacherOnly&&!openLimitValid)||(draft.lifecycle==='已下架'&&!ready)} onClick={()=>onSave(draft.lifecycle==='已下架'?'已下架':'草稿')}>{draft.lifecycle==='已下架'?'保存修改':'保存草稿'}</button>
       <button type="button" className="primary" disabled={!ready} onClick={()=>onSave('已发布')}>{draft.lifecycle==='已下架'?'重新发布':'发布项目'}</button>
      </>:<button type="submit" className="primary" disabled={!ready}>保存项目</button>}
     </div>
    </div>
   </form>
  </div>
 </div>;
}
