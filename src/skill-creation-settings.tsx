import {useState} from 'react';
import type {Store,User} from './identity';
import {loadStore} from './identity';
import {canManageAdminPage} from './admin-roles';
import {creationPolicy,creationPolicyIssue,saveCreationPolicy,defaultCreationPolicy,creationContract} from './skill-creation-policy';
import type {CreationPolicy} from './skill-creation-policy';
import {persistEditorStore} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {configuredModel} from './model-connection';
import {modelPointRates} from './model-point-pricing';

type Props={store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void};
export function SkillCreationSettings({store,user,setStore,notify}:Props){
 const policy=creationPolicy(store);
 const [draft,setDraft]=useState<CreationPolicy|null>(null),[examples,setExamples]=useState(''),[error,setError]=useState('');
 const candidate=draft?{...draft,examples:examples.split('\n').map(x=>x.trim()).filter(Boolean)}:null;
 const dirty=!!draft&&JSON.stringify(candidate)!==JSON.stringify(policy);
 function close(){if(dirty&&!window.confirm('放弃未保存的助手配置？'))return;setDraft(null);setError('')}
 const dialogRef=useDialogKeyboard(!!draft,close);
 if(!canManageAdminPage(store,user,'技能管理'))return null;
 function open(){setDraft(structuredClone(policy));setExamples(policy.examples.join('\n'));setError('')}
 function save(){
  if(!candidate)return;
  const issue=creationPolicyIssue(candidate);
  if(issue){setError(issue);return}
  const latest=loadStore();
  if(creationPolicy(latest).revision!==candidate.revision){setError('配置已在其他页面更新，请关闭后重新打开。');return}
  const next=saveCreationPolicy(latest,user,candidate);
  if(next===latest){setError('保存失败，请检查权限和配置。');return}
  try{persistEditorStore(next,latest)}catch(e){setError(e instanceof Error?e.message:'保存失败');return}
  setStore(next);setDraft(null);notify('技能创建助手配置已保存');
 }
 return <section className="cap-surface creation-settings">
  <div className="cap-toolbar"><div><span className="cap-eyebrow">平台工具</span><h2>技能创建助手</h2><p className="muted">统一维护师生使用的技能生成指令、示例和开放范围。生成的技能归创建者本人管理。</p></div>
   <button onClick={open}>配置助手</button></div>
  <div className="creation-settings-meta"><span className={'cap-status '+(policy.enabled?'on':'')}>{policy.enabled?'已启用':'已停用'}</span>
   <span>开放范围 · {policy.roles.join('、')||'未设置'}</span><span>示例 · {policy.examples.length} 条</span><span>版本 · {policy.revision}</span></div>
  {draft&&<div className="overlay"><div ref={dialogRef} className="modal cap-dialog" role="dialog" aria-modal="true" aria-label="技能创建助手配置">
   <div className="modal-head"><h2>技能创建助手配置</h2><button aria-label="关闭" onClick={close}>×</button></div>
   <div className="cap-form">
    <label className="cap-wide"><input type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/> 启用技能创建助手</label>
    <div className="cap-wide"><strong>开放范围</strong><div className="cap-role-checks">{(['教师端','学生端'] as const).map(r=><label key={r}><input type="checkbox" checked={draft.roles.includes(r)} onChange={e=>setDraft({...draft,roles:e.target.checked?[...draft.roles,r]:draft.roles.filter(x=>x!==r)})}/>{r}</label>)}</div></div>
    <label className="field cap-wide">创建与试用模型<select value={draft.modelId??''} onChange={e=>setDraft({...draft,modelId:e.target.value?Number(e.target.value):undefined})}><option value="">跟随平台通用对话路由</option>{store.models.filter(m=>m.enabled&&configuredModel(m)&&!!modelPointRates(store,m.id)).map(m=><option key={m.id} value={m.id}>{m.name} · {m.provider}</option>)}{draft.modelId!==undefined&&!store.models.some(m=>m.id===draft.modelId&&m.enabled&&configuredModel(m)&&!!modelPointRates(store,m.id))&&<option value={draft.modelId}>原模型已失效，请重新选择</option>}</select><small>选择已配置接入和积分费率的模型。云端接口仍需提供调用密钥。</small></label>
    <label className="field cap-wide">助手系统指令<textarea rows={6} maxLength={4000} value={draft.instructions} onChange={e=>setDraft({...draft,instructions:e.target.value})}/><small>用于 AI 生成草稿。平台固定要求 {creationContract} 安全规则仍然适用。</small></label>
    <label className="field cap-wide">指令示例<textarea rows={5} value={examples} onChange={e=>setExamples(e.target.value)}/><small>每行一条，最多 6 条，每条不超过 500 字。师生可点击示例填入描述。</small></label>
    <p className="cap-form-note cap-wide">师生可描述任务、优化草稿、试用并保存。成功调用后按实际 Token 和模型积分费率结算。停用后已保存技能仍可使用。</p>
   </div>
   {error&&<p role="alert" className="cap-error">{error}</p>}
   <div className="modal-actions"><button onClick={()=>{if(window.confirm('将指令和示例恢复为默认值？保存后生效。')){setDraft({...draft,instructions:defaultCreationPolicy.instructions});setExamples(defaultCreationPolicy.examples.join('\n'))}}}>恢复默认指令和示例</button><button onClick={close}>取消</button>
    <button className="primary" disabled={!dirty||!!(candidate&&creationPolicyIssue(candidate))} onClick={save}>保存配置</button></div>
   {candidate&&creationPolicyIssue(candidate)&&<p className="cap-error" role="status">{creationPolicyIssue(candidate)}</p>}
  </div></div>}
 </section>;
}

