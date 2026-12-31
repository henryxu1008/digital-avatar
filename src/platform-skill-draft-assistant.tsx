import {useEffect,useState} from 'react';
import type {Store,User} from './identity';
import {directInstructionDraft,parseInstructionDraft} from './skill-creation';
import type {InstructionDraft} from './skill-creation';
import {contentBlocked} from './content-safety';
import {canManageAdminPage} from './admin-roles';
import {managedSkillStatus} from './managed-skill-client';
import type {ManagedSkillStatus} from './managed-skill-client';
import {useManagedSkillGeneration} from './use-managed-skill-generation';
import {SkillEditorIcon} from './skill-editor-icon';

export type AssistantActivity={dirty:boolean;busy:boolean};
type Props={store:Store;user:User;startOpen?:boolean;initialRequest?:string;onApply:(d:InstructionDraft)=>boolean;
 onActivityChange:(state:AssistantActivity)=>void};
export function PlatformSkillDraftAssistant({store,user,startOpen=false,initialRequest='',onApply,onActivityChange}:Props){
 const [expanded,setExpanded]=useState(startOpen),[request,setRequest]=useState(initialRequest);
 const [preview,setPreview]=useState<InstructionDraft|null>(null);
 const [status,setStatus]=useState<ManagedSkillStatus|null>(null),[error,setError]=useState('');
 const generation=useManagedSkillGeneration(store.school?JSON.stringify([store.school.school,user.role,user.id]):user.id),{busy,pending}=generation;
 const [refresh,setRefresh]=useState(0);
 const dirty=!!request.trim()||!!preview||!!pending;
 useEffect(()=>{onActivityChange({dirty,busy})},[dirty,busy,onActivityChange]);
 useEffect(()=>{
  if(!expanded)return;const abort=new AbortController();
  managedSkillStatus(abort.signal).then(setStatus).catch(e=>{if(!abort.signal.aborted)setError(e.message)});
  return()=>abort.abort();
 },[expanded,refresh]);
 useEffect(()=>{if(generation.configurationChanged)setRefresh(x=>x+1)},[generation.configurationChanged]);
 function apply(){if(preview&&onApply(preview)){setExpanded(false);setRequest('');setError('');setPreview(null)}}
 function direct(){
  if(preview&&!window.confirm('按原指令生成将替换当前预览，是否继续？'))return;
  try{if(contentBlocked(store,request,'对话输入'))throw Error('指令未通过内容安全规则。');
   setPreview(directInstructionDraft(request));setError('');
  }catch(e){setError(e instanceof Error?e.message:'无法创建草稿。')}
 }
 function receive(result:import('./managed-skill-client').ManagedSkillResult){
  if(contentBlocked(store,result.text,'对话输出'))throw Error('草稿未通过内容安全规则。');
  setPreview(parseInstructionDraft(result.text));
 }
 async function generate(){
  if(busy||pending||!status?.config||!status.canManage||!request.trim())return;
  if(contentBlocked(store,request,'对话输入')){setError('指令未通过内容安全规则。');return}
  if(preview&&!window.confirm('重新生成将替换当前预览，是否继续？'))return;
  setError('');
  await generation.generate(request,status.config.revision,receive);
 }
 return <div className="cap-wide cap-draft-assistant">
  {!startOpen&&<button type="button" className={'skill-source-card '+(expanded?'active':'')} aria-label="技能创建助手" aria-expanded={expanded} disabled={busy} onClick={()=>{setExpanded(!expanded);setError('')}}>
   <span className="skill-source-icon"><SkillEditorIcon kind="spark"/></span>
   <span><strong>技能创建助手</strong><small>{!expanded&&dirty?'有尚未填入的草稿':'描述任务，由平台模型整理技能草稿'}</small></span>
   <span className="skill-source-chevron" aria-hidden="true">{expanded?'⌃':'›'}</span>
  </button>}
  {expanded&&<div className="cap-draft-body">
   <p className="muted">描述任务，生成名称、用途和执行说明。确认后可继续编辑，保存后才会发布到目录。</p>
   <label className="field">技能创建指令<textarea maxLength={4000} rows={4} disabled={busy||!!pending} value={request} onChange={e=>{setRequest(e.target.value);setPreview(null);setError('')}} placeholder="例如：根据课程知识点生成练习题，并附参考答案和解析。"/></label>
   {status?.config&&status.canManage?<p className="muted">平台自动选择模型 · {status.config.model}。管理端不扣账户积分。</p>:<p className="muted">平台模型尚未就绪，或当前服务端会话没有管理权限。可按原指令生成草稿。</p>}
   {error&&<p role="alert" className="cap-error">{error}</p>}
   {generation.message&&<p role="status" className="muted">{generation.message}</p>}
   {preview&&<div className="cap-draft-preview"><strong>草稿预览 · {preview.name}</strong><p>{preview.description}</p><p>{preview.instruction}</p>
    {!!preview.files?.length&&<details><summary>辅助文件 · {preview.files.length} 个</summary>{preview.files.map(f=><div key={f.path}><strong>{f.path}</strong><pre>{f.content}</pre></div>)}</details>}
    <button type="button" className="primary" disabled={busy||!!pending} onClick={apply}>填入技能表单</button></div>}
   <div className="cap-toolbar"><button type="button" disabled={busy||!!pending||!request.trim()} onClick={direct}>按原指令生成草稿</button>
    {busy?<button type="button" onClick={generation.stop}>停止等待</button>:pending?<><button type="button" onClick={()=>void generation.check(receive)}>查询本次结果</button><button type="button" onClick={generation.dismiss}>结束查询</button></>:
     <button type="button" className="primary" disabled={!status?.config||!status.canManage||!request.trim()} onClick={()=>void generate()}>AI 生成草稿</button>}</div>
  </div>}
 </div>;
}
