import {useState} from 'react';
import {ClipboardCheck,FileText,Layers3,MessageSquareText} from 'lucide-react';
import {MANAGEMENT_PAGE_SIZE,ManagementPagination,managementPageSlice} from './management-pagination';
import type {ExperimentAttachment} from './experiments';
import type {experimentEvidenceOptions} from './learning-artifacts';
import {ExperimentAttachmentPicker} from './experiment-attachment-controls';
import './experiment-submission-fields.css';

type Fields={result:string;artifactIds:string[];files:File[];retained:ExperimentAttachment[]};
export function ExperimentSubmissionFields({value,onChange,acceptance,feedback,options}:{value:Fields;onChange:(patch:Partial<Fields>)=>void;acceptance:string;feedback?:string;options:ReturnType<typeof experimentEvidenceOptions>}){
 const [page,setPage]=useState(0),[query,setQuery]=useState('');
 const term=query.trim().toLowerCase();
 const rows=term?options.filter(a=>[a.title,a.kind,a.courseName].join(' ').toLowerCase().includes(term)):options;
 const paged=options.length>MANAGEMENT_PAGE_SIZE||!!query;
 const missing=value.artifactIds.some(id=>!options.some(a=>a.id===id));
 return <div className="experiment-dialog-body experiment-submission-fields">
  <div className="experiment-submission-form">
   <section className="experiment-submission-section">
    <h3><MessageSquareText size={18}/> 操作记录与成果说明</h3>
    <label className="experiment-submission-label"><span>描述完成过程、测试结果和需要说明的问题。</span>
     <textarea data-dialog-initial-focus aria-label="操作记录与成果说明" maxLength={10000} placeholder="填写实验步骤、结果和总结…" value={value.result} onChange={e=>onChange({result:e.target.value})}/>
     <small>{value.result.length}/10000</small>
    </label>
   </section>
   <ExperimentAttachmentPicker files={value.files} retained={value.retained} onFiles={files=>onChange({files})} onRetained={retained=>onChange({retained})}/>
   <section className="experiment-submission-section">
    <h3><Layers3 size={18}/> 关联学习产物 <em>选填</em></h3>
    <p>最多选择 5 项有权访问的产物。所选内容快照将提供给授课教师。</p>
    {paged&&<label className="field"><input type="search" aria-label="搜索标题、课程或内容类型" placeholder="搜索标题、课程或内容类型" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>}
    {(paged||missing)&&<div className="actions"><span>已选 {value.artifactIds.length} / 5</span><button type="button" disabled={!value.artifactIds.length} onClick={()=>onChange({artifactIds:[]})}>清空</button></div>}
    {rows.length?<div key={page} className="experiment-submission-options">{managementPageSlice(rows,page).map(a=><label key={a.id}><input type="checkbox" checked={value.artifactIds.includes(a.id)} disabled={!value.artifactIds.includes(a.id)&&value.artifactIds.length>=5} onChange={e=>onChange({artifactIds:e.target.checked?[...value.artifactIds,a.id]:value.artifactIds.filter(id=>id!==a.id)})}/><span>{a.title} · {a.kind}{a.taskId?' · 有任务记录':''}</span></label>)}</div>:<div className="experiment-submission-empty">{term?'没有匹配的内容':'暂无可关联产物'}</div>}
    <ManagementPagination page={page} total={rows.length} onChange={setPage}/>
   </section>
  </div>
  <div className="experiment-submission-reference" role="complementary" aria-label="验收参考">
   <section><h3><ClipboardCheck size={18}/> 验收标准</h3><p className="experiment-submission-criteria">{acceptance}</p></section>
   {feedback&&<section><h3><FileText size={18}/> 上次教师反馈</h3><p className="experiment-submission-criteria">{feedback}</p></section>}
   <section className="experiment-submission-tip"><h3>提交说明</h3><p>文字说明与附件至少提供一项。提交后由授课教师初验，请确认内容可供教师和平台验收人员查看。</p></section>
  </div>
 </div>;
}
