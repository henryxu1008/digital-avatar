import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {defaultCreationPolicy} from './skill-creation-policy';
import {directInstructionDraft,parseInstructionDraft,instructionSkillInput} from './skill-creation';
import type {InstructionDraft} from './skill-creation';
import type {SkillInput} from './student-skills';
import {managedSkillStatus,quoteManagedSkill,staticSkillPreview} from './managed-skill-client';
import type {ManagedSkillStatus} from './managed-skill-client';
import {useManagedSkillGeneration} from './use-managed-skill-generation';
import {useDialogKeyboard} from './use-dialog-keyboard';

type Props={store:Store;user:User;onClose:()=>void;onSave:(draft:SkillInput)=>string;
 onNavigate:(page:string)=>void;leaveGuard?:{current:(()=>boolean)|null}};
export function SkillCreationAssistant({store,user,onClose,onSave,onNavigate,leaveGuard}:Props){
 const [request,setRequest]=useState(''),[draft,setDraft]=useState<InstructionDraft|null>(null);
 const [draftRequest,setDraftRequest]=useState(''),[showDraft,setShowDraft]=useState(false);
 const [status,setStatus]=useState<ManagedSkillStatus|null>(null),[loading,setLoading]=useState(true);
 const [refresh,setRefresh]=useState(0),[connectionError,setConnectionError]=useState('');
 const [quote,setQuote]=useState<{estimate:number;balance:number|null}|null>(null),[quoteError,setQuoteError]=useState(''),[quoteRefresh,setQuoteRefresh]=useState(0);
 const [error,setError]=useState(''),[charged,setCharged]=useState<number|null>(null);
 const [copyStatus,setCopyStatus]=useState(''),[copyFallback,setCopyFallback]=useState(false);
 const generation=useManagedSkillGeneration(user.id),saved=useRef(false);
 const {busy,pending}=generation;
 const dirty=!!request.trim()||!!draft||!!pending;
 useEffect(()=>{
  const abort=new AbortController();
  setLoading(true);setConnectionError('');
  managedSkillStatus(abort.signal).then(setStatus).catch(e=>{if(!abort.signal.aborted){setStatus(null);setConnectionError(e.message)}}).finally(()=>{if(!abort.signal.aborted)setLoading(false)});
  return()=>abort.abort();
 },[refresh]);
 useEffect(()=>{
  if(!dirty)return;
  const before=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};
  window.addEventListener('beforeunload',before);return()=>window.removeEventListener('beforeunload',before);
 },[dirty]);
 useEffect(()=>{
  if(!dirty||!leaveGuard)return;
  const guard=()=>saved.current||window.confirm('放弃尚未保存的技能草稿？');
  leaveGuard.current=guard;return()=>{if(leaveGuard.current===guard)leaveGuard.current=null};
 },[dirty,leaveGuard]);
 const config=status?.config,allowed=!!store.personal[user.id]&&(user.role==='教师端'||user.role==='学生端');
 const remoteAllowed=!!config&&config.policy.enabled&&(user.role==='教师端'||user.role==='学生端')&&config.policy.roles.includes(user.role);
 useEffect(()=>{if(generation.configurationChanged)setRefresh(x=>x+1)},[generation.configurationChanged]);
 useEffect(()=>{
  setQuote(null);setQuoteError('');
  if(!remoteAllowed||!request.trim()||showDraft||busy||pending)return;
  const abort=new AbortController();
  const timer=window.setTimeout(()=>{
   quoteManagedSkill(request,abort.signal).then(q=>{
    if(q.revision!==config?.revision){setRefresh(x=>x+1);return}
    setQuote(q);
   }).catch(e=>{if(!abort.signal.aborted)setQuoteError(e.message)});
  },400);
  return()=>{window.clearTimeout(timer);abort.abort()};
 },[remoteAllowed,request,showDraft,busy,pending,quoteRefresh,config?.revision]);
 function close(){if(dirty&&!saved.current&&!window.confirm(pending?'本次请求可能仍在处理或已结算。关闭后请到用量记录核对。继续关闭？':'放弃尚未保存的技能草稿？已结算的积分不会退回。'))return;generation.stop();onClose()}
 const dialogRef=useDialogKeyboard(true,close);
 function navigate(page:string){if(dirty&&!window.confirm('离开将放弃当前草稿，是否继续？'))return;
  generation.stop();if(leaveGuard)leaveGuard.current=null;onClose();onNavigate(page)}
 function direct(){if(draft&&!window.confirm('按原指令创建将覆盖当前草稿，是否继续？'))return;
  try{setDraft(directInstructionDraft(request));setDraftRequest(request.trim());setShowDraft(true);setCharged(null);setError('')}catch(e){setError(e instanceof Error?e.message:'无法创建草稿')}}
 function receive(result:import('./managed-skill-client').ManagedSkillResult){
  const parsed=parseInstructionDraft(result.text);
  setCharged(result.points);setDraft(parsed);setDraftRequest(request.trim());setShowDraft(true);
  // A recovered receipt may already be reflected in the balance fetched on reopening.
  void managedSkillStatus().then(setStatus).catch(()=>{});
 }
 async function generate(){
  if(!remoteAllowed||!config||!request.trim()||busy||pending||!quote||quote.balance!==null&&quote.balance<quote.estimate)return;
  if(draft&&!window.confirm('重新生成将覆盖当前草稿，并按实际用量再次扣费。是否继续？'))return;
  setError('');
  await generation.generate(request,config.revision,receive);
 }
 function save(){if(!draft||!allowed)return;const issue=onSave(instructionSkillInput(draft));if(issue)setError(issue);else saved.current=true}
 async function copyDraft(){
  if(!draft)return;
  try{await navigator.clipboard.writeText(JSON.stringify(draft,null,2));setCopyStatus('草稿已复制，可由管理员导入。');setCopyFallback(false)}
  catch{setCopyFallback(true);setCopyStatus('请手动复制下方草稿内容。')}
 }
 if(!allowed)return <div className="overlay"><div ref={dialogRef} className="modal skill-modal" role="dialog" aria-modal="true" aria-label="技能创建助手"><p role="alert">当前账号无法使用技能创建助手。</p><button onClick={close}>关闭</button></div></div>;
 return <div className="overlay"><div ref={dialogRef} className="modal knowledge-wide-modal skill-modal skill-creator" role="dialog" aria-modal="true" aria-label="技能创建助手">
  <div className="modal-head"><div><span className="creator-eyebrow">指令技能</span><h2>技能创建助手</h2></div><button aria-label="关闭技能创建助手" onClick={close}>×</button></div>
  <p className="muted">描述任务，由平台自动选择模型生成草稿。检查并保存后，可在分身能力配置中使用。</p>
  <div className="creator-steps"><span className={!showDraft?'active':''}>01 描述任务</span><span className={showDraft?'active':''}>02 检查草稿</span><span>03 保存技能</span></div>
  {!showDraft||!draft?<div className="creator-body">
   <label className="field">技能创建指令<textarea rows={6} maxLength={4000} disabled={busy||!!pending} value={request} onChange={e=>{setRequest(e.target.value);setError('')}} placeholder="例如：为公共经济学课堂创建练习题生成技能，按知识点生成题目、答案和解析。"/></label>
   {(config?.policy.examples||defaultCreationPolicy.examples).length>0&&<div className="creator-examples"><span>试用示例</span>{(config?.policy.examples||defaultCreationPolicy.examples).map((ex,i)=><button key={i} disabled={busy||!!pending} onClick={()=>{if(!request.trim()||request===ex||window.confirm('用示例替换当前描述？'))setRequest(ex)}}>{'示例 '+(i+1)}</button>)}</div>}
   {loading?<p className="muted">正在读取平台模型配置…</p>:remoteAllowed&&config?<p className="notice">平台自动选择模型 · {config.model}。输入 {config.inputRate} / 输出 {config.outputRate} 积分 / 1000 Token，按实际用量结算。{status?.balance!=null&&'共享积分余额 '+status.balance.toFixed(4)+'。'}生成前会临时预留预计积分，结算后返还剩余部分。</p>:<p className="notice">{connectionError||'平台技能服务尚未配置或当前账号未开放 AI 生成，请联系管理员。'} 你仍可填写任务描述，点击“按原指令创建”后编辑并保存技能。</p>}
   {connectionError&&!staticSkillPreview&&<button disabled={busy} onClick={()=>setRefresh(x=>x+1)}>重新连接</button>}
   {remoteAllowed&&!!request.trim()&&!busy&&!pending&&<p className="muted" role="status">
    {quoteError?<>预估失败：{quoteError} <button onClick={()=>setQuoteRefresh(x=>x+1)}>重新估算</button></>:
     !quote?'正在估算预留积分…':quote.balance!==null&&quote.balance<quote.estimate?
      <>共享积分不足，预计需预留 {quote.estimate.toFixed(4)} 积分。 <button onClick={()=>setQuoteRefresh(x=>x+1)}>刷新余额</button></>:
      '预计预留 '+quote.estimate.toFixed(4)+' 积分，实际扣费以生成用量为准。'}
   </p>}
  </div>:<div className="creator-body">
   <p className="notice">{charged===null?'原指令草稿':'AI 生成草稿 · 已扣 '+charged.toFixed(4)+' 积分'} · 请核对后保存。</p>
   <label className="field">技能名称<input maxLength={80} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
   <label className="field">技能用途<textarea maxLength={500} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
   <label className="field">执行指令<textarea rows={7} maxLength={4000} value={draft.instruction} onChange={e=>setDraft({...draft,instruction:e.target.value})}/></label>
   {!!draft.files?.length&&<details className="creator-package-files"><summary>辅助文件 · {draft.files.length} 个</summary>{draft.files.map((f,i)=><label className="field" key={f.path}>{f.path}<textarea aria-label={'辅助文件 '+f.path} rows={4} value={f.content} onChange={e=>setDraft({...draft,files:draft.files!.map((x,j)=>i===j?{...x,content:e.target.value}:x)})}/></label>)}</details>}
   <div className="creator-examples"><button type="button" onClick={()=>void copyDraft()}>复制草稿</button><small>可供管理员导入平台技能目录。</small></div>
   {copyStatus&&<p role="status">{copyStatus}</p>}
   {copyFallback&&<label className="field">草稿 JSON<textarea readOnly rows={5} value={JSON.stringify(draft,null,2)} onFocus={e=>e.target.select()}/></label>}
  </div>}
  {error&&<p className="notice" role="alert">{error}</p>}
  {generation.message&&<p className="notice" role="status">{generation.message}</p>}
  {!showDraft&&draft&&request.trim()!==draftRequest&&<p className="notice">任务描述已修改，请重新生成或按原指令创建。</p>}
  {!showDraft&&<div className="creator-examples">{!staticSkillPreview&&<button disabled={busy} onClick={()=>navigate('订单管理')}>查看创建用量</button>}</div>}
  <div className="modal-actions">{showDraft&&draft?<><button onClick={()=>{setShowDraft(false);setError('')}}>返回修改描述</button><button className="primary" onClick={save}>保存技能</button></>:<>
   {draft&&<button disabled={busy||!!pending||request.trim()!==draftRequest} onClick={()=>setShowDraft(true)}>继续编辑草稿</button>}
   <button disabled={busy||!!pending||!request.trim()} onClick={direct}>按原指令创建</button>
   {busy?<button onClick={generation.stop}>停止等待</button>:pending?<><button onClick={()=>void generation.check(receive)}>查询本次结果</button><button onClick={generation.dismiss}>结束查询</button></>:<button className="primary" disabled={!remoteAllowed||!request.trim()||!quote||quote.balance!==null&&quote.balance<quote.estimate} onClick={()=>void generate()}>{draft?'重新生成草稿':'AI 生成草稿'}</button>}
  </>}</div>
 </div></div>;
}
