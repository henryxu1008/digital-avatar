import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {canManageAdminPage} from './admin-roles';
import {managedSkillStatus,configureManagedSkill,testManagedSkill,managedSkillConfigHistory,ManagedSkillError,staticSkillPreview} from './managed-skill-client';
import type {ManagedSkillStatus,ManagedSkillConfig,ManagedSkillConfigChange} from './managed-skill-client';
import {defaultCreationPolicy} from './skill-creation-policy';
import {useDialogKeyboard} from './use-dialog-keyboard';

type Config=Omit<ManagedSkillConfig,'hasKey'|'revision'>;
function channelAddress(c:Config){
 if(c.kind==='grsai')return c.endpoint.includes('grsaiapi.com')?'https://grsaiapi.com/v1':'https://grsai.dakka.com.cn/v1';
 try{return new URL(c.endpoint.trim()).href.replace(/\/+$/,'')}catch{return c.endpoint.trim().replace(/\/+$/,'')}
}
const initial=():Config=>({kind:'cloud-compatible',endpoint:'',model:'',inputRate:'',outputRate:'',
 policy:{enabled:true,roles:['教师端','学生端'],instructions:defaultCreationPolicy.instructions,examples:[...defaultCreationPolicy.examples]}});
export function SkillCreationSettings({store,user,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [status,setStatus]=useState<ManagedSkillStatus|null>(null),[error,setError]=useState('');
 const [draft,setDraft]=useState<Config|null>(null),[key,setKey]=useState(''),[examples,setExamples]=useState(''),[busy,setBusy]=useState(false);
 const [clearKey,setClearKey]=useState(false);
 const [testing,setTesting]=useState(false),[testResult,setTestResult]=useState('');
 const [conflict,setConflict]=useState(false);
 const [historyOpen,setHistoryOpen]=useState(false),[history,setHistory]=useState<ManagedSkillConfigChange[]>([]);
 const [historyError,setHistoryError]=useState(''),[historyLoading,setHistoryLoading]=useState(false),[historyRefresh,setHistoryRefresh]=useState(0);
 const allowed=canManageAdminPage(store,user,'技能管理');
 const [refresh,setRefresh]=useState(0);
 useEffect(()=>{if(!allowed)return;const abort=new AbortController();
  setError('');
  managedSkillStatus(abort.signal).then(setStatus).catch(e=>{if(!abort.signal.aborted)setError(e.message)});
  return()=>abort.abort();
 },[allowed,refresh]);
 useEffect(()=>{
  if(!allowed||!status?.canManage||!historyOpen)return;
  const abort=new AbortController();setHistoryLoading(true);setHistoryError('');
  managedSkillConfigHistory(abort.signal).then(r=>setHistory(r.history))
   .catch(e=>{if(!abort.signal.aborted)setHistoryError(e.message)})
   .finally(()=>{if(!abort.signal.aborted)setHistoryLoading(false)});
  return()=>abort.abort();
 },[allowed,status?.canManage,historyOpen,historyRefresh]);
 function currentConfig():Config|null{const c=status?.config;return c?{kind:c.kind,endpoint:c.endpoint,model:c.model,inputRate:c.inputRate,outputRate:c.outputRate,policy:c.policy}:null}
 function candidate(){return draft?{...draft,policy:{...draft.policy,examples:examples.split('\n').map(x=>x.trim()).filter(Boolean)}}:null}
 function canKeepKey(c:Config){const old=currentConfig();return !!status?.config?.hasKey&&!!old&&old.kind===c.kind&&channelAddress(old)===channelAddress(c)}
 function issue(c:Config|null){
  if(!c)return '请填写配置。';
  if(!/^[-\w.:/]{1,150}$/.test(c.model.trim()))return '请填写有效的模型标识。';
  if(c.kind!=='grsai'){
   try{const u=new URL(c.endpoint);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)throw Error()}
   catch{return '请填写有效的接口基础地址。'}
  }
  if(![c.inputRate,c.outputRate].every(x=>/^\d{1,4}(?:\.\d{1,4})?$/.test(x)&&Number(x)>0))return '输入和输出费率须为大于 0 的数字，最多 4 位小数。';
  if(c.policy.enabled&&!c.policy.roles.length)return '启用时至少选择一个开放范围。';
  if(!c.policy.instructions.trim())return '请填写助手指令。';
  if(c.policy.examples.length>6||c.policy.examples.some(x=>x.length>500))return '示例最多 6 条，每条不超过 500 字。';
  if(!['local-compatible','ollama'].includes(c.kind)&&!key.trim()&&!canKeepKey(c))return '新渠道需要填写 API Key。';
  return '';
 }
 function close(){if(busy)return;const next=candidate();
  if(draft&&(key||JSON.stringify(next)!==JSON.stringify(currentConfig()||initial()))&&!window.confirm('关闭并放弃当前未保存配置？'))return;
  setDraft(null);setKey('');setClearKey(false);setError('')}
 const ref=useDialogKeyboard(!!draft,close);
 if(!allowed)return null;
 function open(c=status?.config){const next:Config=c?{kind:c.kind,endpoint:c.endpoint,model:c.model,inputRate:c.inputRate,outputRate:c.outputRate,policy:structuredClone(c.policy)}:initial();
  setDraft(next);setExamples(next.policy.examples.join('\n'));setKey('');setClearKey(false);setError('');setConflict(false)}
 async function save(){
  if(!draft||busy)return;
  const config=candidate();const problem=issue(config);
  if(!config||problem){setError(problem);return}
  setBusy(true);setError('');
  try{const result=await configureManagedSkill({...config,model:config.model.trim(),endpoint:config.endpoint.trim()},key,status?.config?.revision||0,clearKey&&canKeepKey(config));setStatus(s=>({config:result.config,canManage:true,balance:s?.balance??null}));setDraft(null);setKey('');setClearKey(false);setTestResult('');setHistoryRefresh(x=>x+1);notify('平台技能生成配置已保存')}
  catch(e){setError(e instanceof Error?e.message:'保存失败。');setConflict(e instanceof ManagedSkillError&&e.status===409)}finally{setBusy(false)}
 }
 async function reload(){
  if(busy||!window.confirm('重新载入最新配置将放弃当前修改和已输入的密钥，继续？'))return;
  setBusy(true);
  try{const latest=await managedSkillStatus();setStatus(latest);open(latest.config)}
  catch(e){setError(e instanceof Error?e.message:'重新载入失败。')}finally{setBusy(false)}
 }
 async function test(){
  if(testing||!status?.config||!window.confirm('将使用已保存配置调用模型。供应商可能收取接口费用，管理端不扣共享积分。继续测试？'))return;
  setTesting(true);setTestResult('');
  try{const r=await testManagedSkill();setTestResult('连接成功 · '+r.model+' · 输入 '+r.inputTokens+' / 输出 '+r.outputTokens+' Token')}
  catch(e){setTestResult(e instanceof Error?e.message:'测试失败。')}finally{setTesting(false)}
 }
 return <section className="cap-surface creation-settings">
  <div className="cap-toolbar"><div><span className="cap-eyebrow">平台工具</span><h2>技能创建助手</h2><p className="muted">统一配置模型、积分费率和师生开放范围。师生使用时无需填写密钥。</p></div>
   <div className="cap-toolbar">{status?.config&&status.canManage&&<button disabled={testing} onClick={()=>void test()}>{testing?'测试中…':'测试已保存配置'}</button>}
    <button disabled={!status?.canManage||testing} onClick={()=>open()}>配置助手</button></div></div>
  {status?.config?<div className="creation-settings-meta"><span className="cap-status on">{status.config.policy.enabled?'已启用':'已停用'}</span><span>模型 · {status.config.model}</span><span>输入 {status.config.inputRate} / 输出 {status.config.outputRate} 积分 / 1000 Token</span></div>:
   <p className="muted">{error|| (status?'尚未配置平台生成模型。':'正在连接平台技能服务…')}</p>}
  {status&&!status.canManage&&<p className="muted">当前服务端会话没有技能管理权限。</p>}
  {error&&!draft&&!staticSkillPreview&&<button onClick={()=>setRefresh(x=>x+1)}>重新连接</button>}
  {testResult&&<p className="muted" role="status">{testResult}</p>}
  {status?.canManage&&<details className="cap-usage-guide" onToggle={e=>setHistoryOpen(e.currentTarget.open)}>
   <summary>配置变更记录</summary>
   <p className="muted">最近 50 次配置变更，密钥内容不会显示。</p>
   {historyError&&<p role="alert">{historyError}</p>}
   <button disabled={historyLoading} onClick={()=>setHistoryRefresh(x=>x+1)}>{historyLoading?'加载中…':'刷新记录'}</button>
   {!historyLoading&&!historyError&&!history.length&&<p className="muted">暂无配置变更记录。</p>}
   {history.length>0&&<div className="table-wrap"><table><thead><tr><th>版本</th><th>操作人</th><th>模型</th><th>输入 / 输出积分费率</th><th>时间</th></tr></thead>
    <tbody>{history.map(h=><tr key={h.revision}><td>{h.revision}</td><td>{h.actor}</td><td>{h.model}</td><td>{h.inputRate} / {h.outputRate}</td><td>{new Date(h.time).toLocaleString('zh-CN')}</td></tr>)}</tbody></table></div>}
  </details>}
  {draft&&<div className="overlay"><div ref={ref} className="modal cap-dialog" role="dialog" aria-modal="true" aria-label="技能创建助手配置">
   <div className="modal-head"><h2>平台技能生成配置</h2><button aria-label="关闭" disabled={busy} onClick={close}>×</button></div>
   <fieldset className="cap-form" disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}>
    <label className="field">接口协议<select value={draft.kind} disabled={busy} onChange={e=>{setKey('');setClearKey(false);setDraft({...draft,kind:e.target.value as Config['kind'],endpoint:''});setError('')}}>
     <option value="cloud-compatible">OpenAI 兼容协议</option><option value="local-compatible">本地 OpenAI 兼容协议</option>
     <option value="anthropic">Anthropic</option><option value="gemini">Gemini</option><option value="ollama">Ollama</option><option value="grsai">Grsai</option>
    </select></label>
    <label className="field">模型标识<input value={draft.model} onChange={e=>setDraft({...draft,model:e.target.value})} placeholder="填写供应商提供的模型 ID"/></label>
    {draft.kind==='grsai'?<label className="field">渠道区域<select value={draft.endpoint.includes('grsaiapi.com')?'global':'domestic'} onChange={e=>{setKey('');setClearKey(false);setDraft({...draft,endpoint:e.target.value==='global'?'https://grsaiapi.com/v1':'https://grsai.dakka.com.cn/v1'})}}><option value="domestic">国内</option><option value="global">国际</option></select></label>:
    <label className="field cap-wide">基础地址<input value={draft.endpoint} onChange={e=>{setKey('');setClearKey(false);setDraft({...draft,endpoint:e.target.value})}} placeholder="https://api.example.com/v1"/><small>填写基础地址，系统按协议追加请求路径。</small></label>}
    <label className="field cap-wide">模型 API Key<input type="password" autoComplete="new-password" disabled={busy||clearKey} value={key} onChange={e=>setKey(e.target.value)} placeholder={canKeepKey(draft)?'已配置，留空保留密钥':['local-compatible','ollama'].includes(draft.kind)?'本地渠道选填':'新渠道必填'}/><small>密钥由服务端加密保存，师生不可查看。</small></label>
    {['local-compatible','ollama'].includes(draft.kind)&&canKeepKey(draft)&&<label className="cap-wide"><input type="checkbox" checked={clearKey} onChange={e=>{setClearKey(e.target.checked);setKey('')}}/> 保存时移除已存密钥</label>}
    <label className="field">输入积分 / 1000 Token<input value={draft.inputRate} onChange={e=>setDraft({...draft,inputRate:e.target.value})}/></label>
    <label className="field">输出积分 / 1000 Token<input value={draft.outputRate} onChange={e=>setDraft({...draft,outputRate:e.target.value})}/></label>
    <label className="cap-wide"><input type="checkbox" checked={draft.policy.enabled} onChange={e=>setDraft({...draft,policy:{...draft.policy,enabled:e.target.checked}})}/> 启用师生技能创建</label>
    <div className="cap-wide"><strong>开放范围</strong><div className="cap-role-checks">{(['教师端','学生端'] as const).map(r=><label key={r}><input type="checkbox" checked={draft.policy.roles.includes(r)} onChange={e=>setDraft({...draft,policy:{...draft.policy,roles:e.target.checked?[...draft.policy.roles,r]:draft.policy.roles.filter(x=>x!==r)}})}/>{r}</label>)}</div></div>
    <label className="field cap-wide">助手指令<textarea rows={4} maxLength={4000} value={draft.policy.instructions} onChange={e=>setDraft({...draft,policy:{...draft.policy,instructions:e.target.value}})}/></label>
    <label className="field cap-wide">示例（每行一条）<textarea rows={3} value={examples} onChange={e=>setExamples(e.target.value)}/></label>
   </fieldset>
   {error&&<p role="alert" className="cap-error">{error}</p>}
   <div className="modal-actions">{conflict&&<button disabled={busy} onClick={()=>void reload()}>重新载入配置</button>}<button disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy||conflict} onClick={()=>void save()}>{busy?'处理中…':'保存平台配置'}</button></div>
  </div></div>}
 </section>;
}
