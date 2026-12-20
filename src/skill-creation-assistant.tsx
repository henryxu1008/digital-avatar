import {useEffect,useRef,useState} from 'react';
import type {Store,User} from './identity';
import {modelConnection,isLocalConnection,requestModelConnection} from './model-connection';
import {creationMessages,refinementMessages,skillTestMessages,directInstructionDraft,parseInstructionDraft,instructionSkillInput} from './skill-creation';
import {creationBillingQuote,authorizeCreation} from './skill-creation-billing';
import type {CreationAuthorization} from './skill-creation-billing';
import type {GrsaiMessage,GrsaiResult} from './grsai-client';
import type {InstructionDraft} from './skill-creation';
import {creationAllowed,creationPolicy,creationModelRoute} from './skill-creation-policy';
import type {SkillInput} from './student-skills';

type Props={store:Store;user:User;onClose:()=>void;onSave:(draft:SkillInput)=>string;
 onCharge:(auth:CreationAuthorization,messages:GrsaiMessage[],result:GrsaiResult)=>{error?:string;points?:number};
 onNavigate:(page:string)=>void;
 leaveGuard?:{current:(()=>boolean)|null}};
export function SkillCreationAssistant({store,user,onClose,onSave,onCharge,onNavigate,leaveGuard}:Props){
 const [request,setRequest]=useState(''),[draft,setDraft]=useState<InstructionDraft|null>(null);
 const [draftRequest,setDraftRequest]=useState('');
 const [showDraft,setShowDraft]=useState(false);
 const [key,setKey]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[source,setSource]=useState('');
 const controller=useRef<AbortController|null>(null),saved=useRef(false);
 const chargeRef=useRef(onCharge);chargeRef.current=onCharge;
 const [charged,setCharged]=useState<number|null>(null);
 const [copyStatus,setCopyStatus]=useState(''),[copyFallback,setCopyFallback]=useState(false);
 const [revision,setRevision]=useState(''),[testInput,setTestInput]=useState(''),[testResult,setTestResult]=useState('');
 const [operation,setOperation]=useState<'refine'|'test'|null>(null);
 const route=creationModelRoute(store,user);
 const model=store.models.find(m=>m.id===route.modelId),connection=model&&modelConnection(model);
 const needsKey=!!connection&&!isLocalConnection(connection);
 const policy=creationPolicy(store),allowed=creationAllowed(store,user.id);
 const messages=creationMessages(request,policy),quote=creationBillingQuote(store,user.id,messages);
 const recentUsage=(store.skillCreationUsage||[]).filter(r=>r.userId===user.id).slice(0,5);
 const sameDraft=!!draft&&request.trim()===draftRequest;
 const dirty=!!request.trim()||!!draft;
 useEffect(()=>()=>controller.current?.abort(),[]);
 useEffect(()=>{setCopyStatus('');setCopyFallback(false)},[draft]);
 useEffect(()=>{if(showDraft)document.querySelector<HTMLElement>('.skill-creator [data-skill-focus]')?.focus()},[showDraft]);
 useEffect(()=>{
  if(!dirty)return;
  const before=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};
  window.addEventListener('beforeunload',before);
  return()=>window.removeEventListener('beforeunload',before);
 },[dirty]);
 useEffect(()=>{
  if(!dirty||!leaveGuard)return;
  const guard=()=>saved.current||window.confirm('放弃尚未保存的技能草稿？');
  leaveGuard.current=guard;
  return()=>{if(leaveGuard.current===guard)leaveGuard.current=null};
 },[dirty,leaveGuard]);
 function close(){if(dirty&&!saved.current&&!window.confirm('放弃尚未保存的技能草稿？已发生的 AI 扣费不会退回。'))return;controller.current?.abort();onClose()}
 function navigate(page:string){
  if(dirty&&!window.confirm('离开将放弃当前草稿。已发生的 AI 扣费不会退回，是否继续？'))return;
  controller.current?.abort();if(leaveGuard)leaveGuard.current=null;onClose();onNavigate(page);
 }
 function replaceDraft(){return !draft||window.confirm('重新生成将覆盖当前草稿。AI 生成成功后会再次扣费，是否继续？')}
 function direct(){if(draft&&!window.confirm('按原指令创建将覆盖当前草稿，是否继续？'))return;try{setDraft(directInstructionDraft(request));setDraftRequest(request.trim());setShowDraft(true);setSource('原指令草稿');setError('')}catch(e){setError(e instanceof Error?e.message:'无法创建草稿')}}
 async function generate(){
  if(!request.trim()){setError('请先描述希望技能完成的任务。');return}
  if(!model||!connection||needsKey&&!key.trim()){setError('请先配置可用的通用对话模型及 API Key。');return}
  const auth=authorizeCreation(store,user.id,messages);
  if(!auth){setError(quote.error||'指令未通过安全规则，或模型计费配置不可用。');return}
  if(!replaceDraft())return;
  const abort=new AbortController();controller.current=abort;setBusy(true);setError('');
  try{
   const result=await requestModelConnection(connection,model.name,key,messages,abort.signal,true);
   if(!abort.signal.aborted){
    const parsed=parseInstructionDraft(result.text);
    const receipt=chargeRef.current(auth,messages,result);
    if(receipt.error)throw Error(receipt.error);
    setCharged(receipt.points??null);setDraft(parsed);setDraftRequest(request.trim());setShowDraft(true);setSource('AI 生成草稿');
   }
  }catch(e){if(!abort.signal.aborted)setError(e instanceof Error?e.message:'生成失败，请重试。')}
  finally{if(controller.current===abort){controller.current=null;setBusy(false)}}
 }
 function save(){
  if(!draft)return;
  if(!creationAllowed(store,user.id)){setError('助手权限已变更，请关闭后重新打开。');return}
  const issue=onSave(instructionSkillInput(draft));
  if(issue)setError(issue);else saved.current=true;
 }
 async function runDraftAction(action:'refine'|'test'){
  if(!draft||busy)return;
  const input=(action==='refine'?revision:testInput).trim();
  if(!input){setError(action==='refine'?'请填写希望如何修改。':'请填写测试输入。');return}
  if(!model||!connection||needsKey&&!key.trim()){setError('请配置可用模型并填写所需 API Key。');return}
  const payload=action==='refine'?refinementMessages(draft,input,policy):skillTestMessages(draft,input,policy);
  const auth=authorizeCreation(store,user.id,payload),estimate=creationBillingQuote(store,user.id,payload);
  if(!auth){setError(estimate.error||'请求未通过安全或计费检查。');return}
  const abort=new AbortController();controller.current=abort;setBusy(true);setOperation(action);setError('');
  try{
   const result=await requestModelConnection(connection,model.name,key,payload,abort.signal,true);
   if(abort.signal.aborted)return;
   const updated=action==='refine'?parseInstructionDraft(result.text):null;
   const receipt=chargeRef.current(auth,payload,result);
   if(receipt.error)throw Error(receipt.error);
   if(updated){setDraft({...updated,files:updated.files||draft.files});setSource('AI 优化草稿');setRevision('');setTestResult('')}
   else setTestResult(result.text);
   setCharged(receipt.points??null);
  }catch(e){if(!abort.signal.aborted)setError(e instanceof Error?e.message:'操作失败，请重试。')}
  finally{if(controller.current===abort){controller.current=null;setBusy(false);setOperation(null)}}
 }
 async function copyDraft(){
  if(!draft)return;
  const json=JSON.stringify(draft,null,2);
  try{if(!navigator.clipboard)throw Error();await navigator.clipboard.writeText(json);setCopyStatus('草稿已复制。可在管理端新增内置技能时导入。');setCopyFallback(false)}
  catch{setCopyFallback(true);setCopyStatus('请手动复制下方草稿内容。')}
 }
 if(!allowed)return <div className="overlay"><section className="modal skill-modal" role="dialog" aria-modal="true" aria-label="技能创建助手"><p role="alert">技能创建助手已停用或开放范围已变更。</p><button aria-label="关闭技能创建助手" onClick={close}>关闭</button></section></div>;
 return <div className="overlay"><section className="modal knowledge-wide-modal skill-modal skill-creator" role="dialog" aria-modal="true" aria-label="技能创建助手">
  <div className="modal-head"><div><span className="creator-eyebrow">指令技能</span><h2>技能创建助手</h2></div><button aria-label="关闭技能创建助手" onClick={close}>×</button></div>
  <p className="creator-intro">将任务描述整理为可重复使用的指令技能。保存后，在分身的能力配置中选择使用。</p>
  <div className="creator-steps" aria-label="创建步骤"><span className={!showDraft?'active':''}><b>01</b> 描述任务</span><span className={showDraft?'active':''}><b>02</b> 检查草稿</span><span><b>03</b> 保存技能</span></div>
  {!showDraft||!draft?<div className="creator-body">
   <label className="field">技能创建指令<textarea data-skill-focus rows={6} maxLength={4000} disabled={busy} value={request} onChange={e=>{setRequest(e.target.value);setError('')}} placeholder="例如：创建一个练习题生成技能。根据用户提供的知识点和难度生成题目，每题附答案与解析。未提供知识点时先询问。"/><small>说明使用场景、需要的信息和期望结果。技能可在后续对话中重复使用。</small></label>
   {policy.examples.length>0&&<div className="creator-example-list"><span>试用示例</span>{policy.examples.map((ex,i)=><button key={i} disabled={busy} title={ex} onClick={()=>{if(!request.trim()||request===ex||window.confirm('用示例替换当前描述？')){setRequest(ex);setError('')}}}>{ex}</button>)}</div>}
   {model&&connection?<><p className="muted">生成模型：{model.name}。成功生成草稿后按实际 Token 扣除共享积分。停止等待或生成失败不扣平台积分，供应商仍可能收取接口费用。</p>
    {quote.rates&&<p className="notice">输入 {quote.rates.inputRate} / 输出 {quote.rates.outputRate} 积分 / 1000 Token。预估 {quote.estimate?.toFixed(4)} 积分，可用 {quote.balance?.toFixed(4)} 积分。预估按 1024 输出 Token 计算，实际以供应商用量为准。</p>}
    {request.trim()&&quote.error&&<p className="notice" role="status">{quote.error}</p>}
    {needsKey&&<label className="field">模型 API Key（仅本次使用）<input type="password" autoComplete="off" value={key} disabled={busy} onChange={e=>setKey(e.target.value)}/></label>}</>:<p className="muted">尚无可用的通用对话模型，可先按原指令创建草稿。{quote.error}</p>}
   <details className="creator-usage"><summary>费用与创建用量</summary>
    <p className="muted">仅 AI 生成草稿会使用模型积分。手动修改和保存不扣积分。</p>
    {recentUsage.length?<ul>{recentUsage.map(r=><li key={r.id}><span>{r.modelName} · {new Date(r.time).toLocaleString('zh-CN')}</span><strong>{r.points.toFixed(4)} 积分</strong></li>)}</ul>:<p className="muted">暂无 AI 技能创建记录。</p>}
    <div className="creator-examples"><button disabled={busy} onClick={()=>navigate(user.role==='学生端'?'实验积分':'个人积分')}>查看积分</button><button disabled={busy} onClick={()=>navigate('订单管理')}>查看创建用量</button></div>
   </details>
  </div>:<div className="creator-body">
   <p className="creator-result-note">{source} · {source==='原指令草稿'?'内容来自原文，请改写为可重复使用的执行说明。':'请核对任务和输出要求。'}{source==='AI 生成草稿'&&charged!==null&&' 已扣 '+charged.toFixed(4)+' 积分。'}</p>
   <label className="field">技能名称<input data-skill-focus disabled={busy} maxLength={80} value={draft.name} onChange={e=>{setDraft({...draft,name:e.target.value});setTestResult('');setError('')}}/></label>
   <label className="field">技能用途<textarea disabled={busy} maxLength={500} value={draft.description} onChange={e=>{setDraft({...draft,description:e.target.value});setTestResult('');setError('')}}/></label>
   <label className="field">执行指令<textarea disabled={busy} rows={7} maxLength={4000} value={draft.instruction} onChange={e=>{setDraft({...draft,instruction:e.target.value});setTestResult('');setError('')}}/><small>描述模型在使用此技能时如何处理任务及输出结果。</small></label>
   {!!draft.files?.length&&<details className="creator-package-files"><summary>辅助文件 · {draft.files.length} 个</summary>{draft.files.map((f,i)=><label className="field" key={f.path}>{f.path}<textarea rows={4} value={f.content} disabled={busy} onChange={e=>{setDraft({...draft,files:draft.files!.map((x,j)=>i===j?{...x,content:e.target.value}:x)});setTestResult('')}}/></label>)}</details>}
   {model&&connection&&<div className="creator-draft-tools">
    {needsKey&&<label className="field">模型 API Key（仅本次使用）<input type="password" autoComplete="off" disabled={busy} value={key} onChange={e=>setKey(e.target.value)}/></label>}
    <label className="field">告诉助手如何改进<textarea rows={2} maxLength={1000} disabled={busy} value={revision} onChange={e=>setRevision(e.target.value)} placeholder="例如：增加难度选项，答案放在最后"/></label>
    <button type="button" disabled={busy||!revision.trim()||!draft.name.trim()||!draft.description.trim()||!draft.instruction.trim()} onClick={()=>void runDraftAction('refine')}>{operation==='refine'?'正在优化…':'AI 优化草稿'}</button>
    <label className="field">试用输入<textarea rows={2} maxLength={2000} disabled={busy} value={testInput} onChange={e=>{setTestInput(e.target.value);setTestResult('')}} placeholder="输入一个真实任务，查看技能效果"/></label>
    <button type="button" disabled={busy||!testInput.trim()||!draft.name.trim()||!draft.description.trim()||!draft.instruction.trim()} onClick={()=>void runDraftAction('test')}>{operation==='test'?'正在试用…':'试用技能'}</button>
    <small>AI 优化和试用按模型实际 Token 扣除共享积分。试用仅生成文本。</small>
    {testResult&&<div className="creator-test-result" role="status"><strong>试用结果</strong><pre>{testResult}</pre></div>}
   </div>}
   <div className="creator-examples"><button type="button" onClick={()=>void copyDraft()}>复制草稿</button><small>可供管理员导入平台技能目录。</small></div>
   {copyStatus&&<p className="muted" role="status">{copyStatus}</p>}
   {copyFallback&&<label className="field">草稿 JSON<textarea readOnly rows={5} value={JSON.stringify(draft,null,2)} onFocus={e=>e.target.select()}/></label>}
  </div>}
  {error&&<p className="notice" role="alert">{error}</p>}
  {!showDraft&&draft&&request.trim()!==draftRequest&&<p className="notice" role="status">任务描述已修改。请重新生成或按原指令创建，以使用最新描述。</p>}
  <div className="modal-actions">{showDraft&&draft?<>{busy?<button onClick={()=>{controller.current?.abort();setError('已停止等待，本次不扣平台积分。')}}>停止等待</button>:<><button onClick={()=>{setShowDraft(false);setError('')}}>返回修改描述</button><button className="primary" onClick={save}>保存技能</button></>}</>:<>
   {sameDraft&&<button className="primary" disabled={busy} onClick={()=>{setShowDraft(true);setError('')}}>继续编辑草稿</button>}
   {!sameDraft&&<button className={!model||!connection?'primary':''} disabled={busy||!request.trim()} onClick={direct}>按原指令创建</button>}
   {busy?<button onClick={()=>{controller.current?.abort();setError('已停止等待，本次不扣平台积分。供应商仍可能收取接口费用。')}}>停止等待</button>:model&&connection&&<button className={sameDraft?'':'primary'} disabled={!request.trim()||quote.modelId===undefined||needsKey&&!key.trim()} onClick={generate}>{draft?'重新生成草稿':'AI 生成草稿'}</button>}
  </>}</div>
 </section></div>
}
