import type {Me} from '../shared/teaching-api.ts';
import {schoolSandboxTransport} from './school-sandbox-transport.ts';
import {canonicalJson} from '../shared/canonical-json.ts';
import {reserveOperation,fingerprintOf} from './operation-receipt.ts';
import {requestBody} from '../shared/request-limits.mjs';
import {useEffect,useMemo,useRef,useState} from 'react';
import {executionBackends,loadFilePage,loadExecutionSnapshot,submitExecution,loadVerifiedExecutionFile,readExecutionBytes,cancelExecution,executionTransport} from './execution-service';
import './sandbox-workspace.css';
import type {ExecutionBackend,ExecutionFile,ExecutionReceipt,ExecutionSnapshot} from './execution-service';
export function useExecutionService(principalId:string,transport:typeof fetch=fetch){
 const [snapshot,setSnapshot]=useState<ExecutionSnapshot|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0);
 const [filePages,setFilePages]=useState(1);
 useEffect(()=>{setSnapshot(null);setFilePages(1)},[principalId,transport]);
 const refresh=()=>setRevision(x=>x+1);
 useEffect(()=>{let active=true,timer:ReturnType<typeof setTimeout>|undefined;const controller=new AbortController();
 const load=async()=>{try{const s=await loadExecutionSnapshot(principalId,transport,controller.signal);
 for(let i=1;active&&s.ownedFiles&&s.nextFileCursor&&i<filePages;i++){
  const page=await loadFilePage(principalId,{before:s.nextFileCursor},transport,controller.signal);
  s.ownedFiles.push(...page.ownedFiles);s.nextFileCursor=page.nextFileCursor;
 }
 if(!active)return;setSnapshot(s);setError('');if(s.receipts.some(t=>t.status==='待执行'||t.status==='执行中'))timer=setTimeout(load,2000)}catch(e){if(active){setSnapshot(null);setError(e instanceof Error?e.message:'执行服务不可用')}}finally{if(active)setLoading(false)}};
 setError('');setLoading(true);void load();return()=>{active=false;controller.abort();if(timer)clearTimeout(timer)}},[principalId,revision,transport,filePages]);
 return {snapshot:snapshot?.principalId===principalId?snapshot:null,error,loading,refresh,moreFiles:()=>setFilePages(n=>n+1)};
}
export function ExecutionFileView({file,principalId,notify,transport=fetch,managed=false}:{managed?:boolean;file:ExecutionFile;principalId:string;notify:(s:string)=>void;transport?:typeof fetch}){
 const [busy,setBusy]=useState(false),[preview,setPreview]=useState<string|null>(null),[error,setError]=useState('');
 const live=useRef(false),lock=useRef(false),imageUrl=useRef<string|null>(null);
 const [image,setImage]=useState<string|null>(null);
 const clearImage=()=>{if(imageUrl.current){URL.revokeObjectURL(imageUrl.current);imageUrl.current=null}setImage(null)};
 useEffect(()=>{live.current=true;return()=>{live.current=false;if(imageUrl.current){URL.revokeObjectURL(imageUrl.current);imageUrl.current=null}}},[]);
 const documentFile=/\.(xlsx|pdf|docx|pptx)$/i.test(file.name)&&file.size<=10*1024*1024;
 const textFile=/^(text\/|application\/(?:json|javascript))/.test(file.mime)&&file.size<=1024*1024;
 const imageFile=['image/png','image/jpeg','image/webp','image/gif'].includes(file.mime)&&file.size<=10*1024*1024;
 const read=async(download:boolean)=>{if(lock.current)return;if(!download&&(preview!==null||image!==null)){setPreview(null);clearImage();return}lock.current=true;setBusy(true);setError('');try{const {entry,bytes}=await (managed?readExecutionBytes(file,transport,!download):loadVerifiedExecutionFile(principalId,file.id,transport,!download));if(!live.current)return;if(download){const url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'})),a=document.createElement('a');a.href=url;a.download=entry.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}else if(imageFile&&entry.mime===file.mime){clearImage();const url=URL.createObjectURL(new Blob([bytes],{type:entry.mime}));imageUrl.current=url;setImage(url)}else if(documentFile){
 const {previewChatDocument}=await import('./course-files');
 const sections=await previewChatDocument(new Blob([bytes]),entry.name);
 if(live.current)setPreview(sections.slice(0,15).map(s=>s.label+'\n'+(s.rows?.slice(0,80).map(row=>row.join('\t')).join('\n')||s.text)).join('\n\n').slice(0,40000)||'无可提取的文本，请下载查看。');
 }else if(textFile)setPreview(new TextDecoder().decode(bytes));else throw Error('当前文件不支持在线预览')}catch(e){if(live.current){setPreview(null);clearImage();const message=e instanceof Error?e.message:'读取文件失败';setError(message);notify(message)}}finally{lock.current=false;if(live.current)setBusy(false)}};
 return <><p className="muted">{file.name} · {file.size.toLocaleString()} 字节</p><div className="actions">{(textFile||imageFile||documentFile)&&<button disabled={busy} onClick={()=>void read(false)}>{preview!==null||image!==null?'收起预览':imageFile?'预览图片':documentFile?'预览内容':'预览文本'}</button>}<button disabled={busy} onClick={()=>void read(true)}>{busy?'正在校验…':'下载文件'}</button></div>{error&&<p role="alert">{error}</p>}{preview!==null&&<pre className="note-full-content">{preview||'（空文件）'}</pre>}{image&&<img className="sandbox-preview-image" src={image} alt={file.name} onError={()=>{clearImage();setError('图片无法预览，请下载后查看。')}}/>}</>
}
export function ExecutionReceiptView({receipt,principalId,notify,transport=fetch}:{transport?:typeof fetch;receipt:ExecutionReceipt;principalId:string;notify:(s:string)=>void}){
 return <><p>{receipt.backend} · {receipt.workspace} · {receipt.status}</p><p className="muted">提交：{new Date(receipt.createdAt).toLocaleString('zh-CN')}{receipt.finishedAt?' · 完成：'+new Date(receipt.finishedAt).toLocaleString('zh-CN'):''}</p>{receipt.error&&<p role="alert">{receipt.error}</p>}{receipt.logs.length>0&&<details><summary>执行日志</summary><pre className="note-full-content">{receipt.logs.join('\n')}</pre></details>}{receipt.files.length>0&&<><h3>执行产物</h3>{receipt.files.map(file=><ExecutionFileView key={file.id} file={file} principalId={principalId} notify={notify} transport={transport}/>)}</>}</>
}
const examples:Record<ExecutionBackend,string>={
 JavaScript:'const scores = [80, 90, 100];\nconsole.log(scores.reduce((a, b) => a + b, 0) / scores.length);',
 Python:'scores = [80, 90, 100]\nprint(sum(scores) / len(scores))',
 'Node.js':"const fs = require('node:fs');\nfs.writeFileSync('report.txt', 'Average: 90');\nconsole.log('report.txt');",
 '无头浏览器':"// 示例：仅在授权浏览器沙盒中运行\nawait page.setContent('<h1>Sandbox example</h1>');\nconsole.log(await page.locator('h1').textContent());"
};
const scriptNames:Record<ExecutionBackend,string>={JavaScript:'main.js',Python:'main.py','Node.js':'main.cjs','无头浏览器':'browser.js'};
type Drafts=Partial<Record<ExecutionBackend,string>>;
const pendingKey=(principalId:string,context:string,digest:string)=>'digital-avatar:sandbox-pending:'+encodeURIComponent(principalId)+':'+encodeURIComponent(context)+':'+digest;
function draftKey(principalId:string,context:string){return 'digital-avatar:sandbox-draft:'+encodeURIComponent(principalId)+':'+encodeURIComponent(context)}
function readDrafts(principalId:string,context:string):Drafts{try{const value=JSON.parse(sessionStorage.getItem(draftKey(principalId,context))||'{}');return Object.fromEntries(executionBackends.filter(b=>typeof value?.[b]==='string'&&value[b].length<=20000).map(b=>[b,value[b]]))}catch{return {}}}
type SandboxContext={runId:string;title:string;onBack:()=>void};
export function SandboxPanel({principalId,notify,experiment,school}:{school?:Me;principalId:string;notify:(s:string)=>void;experiment?:SandboxContext}){
 return <SandboxBody school={school} key={JSON.stringify([school?.school,school?.role,principalId,experiment?.runId])} principalId={principalId} notify={notify} experiment={experiment}/>;
}
function SandboxBody({principalId,notify,experiment,school}:{school?:Me;principalId:string;notify:(s:string)=>void;experiment?:SandboxContext}){
 const context=school?JSON.stringify([school.school,school.role,experiment?.runId||'personal']):experiment?.runId||'personal';
 const [tokenDraft,setTokenDraft]=useState(''),[token,setToken]=useState('');
 const transport=useMemo(()=>school?schoolSandboxTransport(school):token?executionTransport(token):fetch,[school,token]),service=useExecutionService(principalId,transport);
 const [backend,setBackend]=useState<ExecutionBackend>('Python'),[workspace,setWorkspace]=useState<ExecutionReceipt['workspace']>('临时实例'),[drafts,setDrafts]=useState<Drafts>(()=>readDrafts(principalId,context)),[busy,setBusy]=useState(false),[detail,setDetail]=useState<string|null>(null),[tab,setTab]=useState<'运行结果'|'运行日志'|'历史记录'>('运行结果'),[query,setQuery]=useState(''),[page,setPage]=useState(1),[draftError,setDraftError]=useState(false),[submitted,setSubmitted]=useState<ExecutionSnapshot|null>(null),[paramsOpen,setParamsOpen]=useState(false),[params,setParams]=useState('{}'),[paramError,setParamError]=useState(''),[actionError,setActionError]=useState(''),[cancelBusy,setCancelBusy]=useState(false);
 const inFlight=useRef(false),live=useRef(false);
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[]);
 const script=drafts[backend]??examples[backend],connected=!!service.snapshot?.backends.includes(backend);
 const snapshot=service.snapshot,capabilities=snapshot?.capabilities,linked=!!experiment&&!!capabilities?.experimentLink,receipts=(snapshot?.receipts||[]).filter(t=>!linked||t.experimentRunId===experiment?.runId).slice().sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),receipt=receipts.find(t=>t.id===detail);
 const [sourceId,pickSource]=useState('');
 const sources=snapshot?.ownedFiles?.filter(f=>f.available)??[];
 const source=workspace==='持久工作区'&&capabilities?.workspaceInputs?sources.find(f=>f.id===sourceId):undefined;
 const needsFile=workspace==='持久工作区'&&!source;
 useEffect(()=>{pickSource('');setWorkspace('临时实例')},[principalId,transport,context]);
 const matches=receipts.filter(t=>[t.id,t.backend,t.status,t.workspace,...t.files.map(f=>f.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const pages=Math.max(1,Math.ceil(matches.length/8)),current=Math.min(page,pages);
 function edit(value:string){const next={...drafts,[backend]:value};setDrafts(next);try{sessionStorage.setItem(draftKey(principalId,context),JSON.stringify(next));setDraftError(false)}catch{setDraftError(true)}}
 const run=async()=>{if(!connected||needsFile||!script.trim()||inFlight.current||service.loading||cancelBusy)return;let parameters:Record<string,unknown>|undefined;
 if(capabilities?.parameters&&(paramsOpen||params.trim()!=='{}')){try{const value=JSON.parse(params);if(!value||typeof value!=='object'||Array.isArray(value)||params.length>8000)throw Error();parameters=value;setParamError('')}catch{setParamError('请输入有效的 JSON 对象（最多 8000 字符）');setParamsOpen(true);return}}
 const input={backend,workspace,script,parameters,...(source?{sourceFileId:source.id,sourceDigest:source.sha256}:{}),experimentRunId:linked?experiment?.runId:undefined};inFlight.current=true;setBusy(true);setActionError('');
 try{
 const started=Date.now(),digest=await fingerprintOf(school?canonicalJson(input):input),storageKey=pendingKey(principalId,context,digest);
 let legacy:string|undefined;
 try{legacy=sessionStorage.getItem(storageKey)??undefined}catch{}
 const intent=await reserveOperation(storageKey,started,legacy);
 if(!live.current)return;
 const result=await submitExecution(principalId,{...input,idempotencyKey:intent.id},transport);
 if(result.submittedTaskId){
  await intent.confirm();
  try{sessionStorage.removeItem(storageKey)}catch{}
 }
 if(!live.current)return;
 const taskId=result.submittedTaskId||null;setSubmitted(result);setDetail(taskId);setTab(taskId?'运行结果':'历史记录');notify(taskId?'执行服务已接收请求，请查看任务回执':'请求已接收，请从历史记录确认对应任务');service.refresh()
 }catch(e){if(live.current){const message=e instanceof Error?e.message:'提交失败，可使用原参数重试';setActionError(message+'。如需重试，请保留原脚本和参数。');notify(message)}}finally{inFlight.current=false;if(live.current)setBusy(false)}};
 const shownReceipt=receipt||(!service.error&&service.loading?submitted?.receipts.find(t=>t.id===detail):undefined);
 const activeTask=shownReceipt&&['待执行','执行中'].includes(shownReceipt.status);
 const canCancel=!!snapshot?.capabilities?.cancel&&!!activeTask;
 const cancel=async()=>{if(!shownReceipt||!canCancel||inFlight.current)return;if(!window.confirm('确定取消本次执行任务？已完成的任务不会被取消。'))return;inFlight.current=true;setCancelBusy(true);setActionError('');try{await cancelExecution(principalId,shownReceipt.id,transport);if(live.current){notify('取消请求已提交，以最新任务状态为准');service.refresh()}}catch(e){if(live.current){const message=e instanceof Error?e.message:'取消任务失败';setActionError(message);notify(message);service.refresh()}}finally{inFlight.current=false;if(live.current)setCancelBusy(false)}};
 async function grant(fileId:string,actor:string,action:string){
  try{
   const path='/api/learning-execution/files/'+encodeURIComponent(fileId)+'/'+action;
   const response=await transport(path,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:requestBody(path,{actor,days:snapshot?.retention})});
   if(!response.ok)throw Error();
   service.refresh();notify('已更新产物');
  }catch{notify('产物操作失败，请刷新后重试')}
 }
 return <div className="sandbox-workspace">
 {school?<p className="muted">{snapshot?.mode==='history'?'执行服务暂不可用，当前只显示已保存的学校回执。':'使用当前校园身份访问沙盒。'}</p>:<details className="profile-panel"><summary>执行服务连接</summary><p className="muted">使用独立执行服务时输入本人令牌。令牌仅在当前页面内存中保留。</p><label className="field">执行服务令牌<input type="password" autoComplete="off" maxLength={512} value={tokenDraft} disabled={busy||cancelBusy} onChange={e=>setTokenDraft(e.target.value)}/></label><div className="actions"><button disabled={busy||cancelBusy||!tokenDraft.trim()} onClick={()=>{setToken(tokenDraft.trim());setTokenDraft('')}}>连接服务</button>{token&&<button disabled={busy||cancelBusy} onClick={()=>{setToken('');setTokenDraft('')}}>断开连接</button>}</div></details>}
 {snapshot?.ownedFiles?.length?<details className="profile-panel"><summary>我的文件与有效期</summary>
 <p>更新有效期或移入回收站会撤销已有授权。到期或删除满 7 天后永久清理。</p>
 {snapshot.ownedFiles.map(f=><div className="actions" key={f.id}><span>{f.name} · {f.trashed!==null?'回收站':new Date(f.expires).toLocaleString()+' 到期'}</span>
 {f.available&&<ExecutionFileView file={f} principalId={principalId} transport={transport} notify={notify}/>}
 {f.trashed!==null?<button onClick={()=>void grant(f.id,'','restore')}>恢复</button>:<>
 <button onClick={()=>{if(confirm('从现在起保留 '+snapshot.retention+' 天并清空授权？'))void grant(f.id,'','renew')}}>更新有效期</button>
 <button onClick={()=>{if(confirm('将文件移入回收站并撤销授权？'))void grant(f.id,'','trash')}}>移入回收站</button></>}</div>)}
 {snapshot.nextFileCursor&&<button disabled={service.loading} onClick={service.moreFiles}>加载更早的文件</button>}</details>:null}
 {snapshot?.capabilities?.storage&&<section className="profile-panel"><div className="actions"><h3>产物授权</h3><button disabled={service.loading} onClick={service.refresh}>刷新申请</button></div>
 <p className="muted">将文件写在脚本的当前目录，成功后自动保存符合策略的文件（最多 16 个，不含子目录）。</p>
 {!snapshot.requests?.length&&<p>暂无查看申请</p>}
 {snapshot.requests?.map(r=><div key={r.fileId+':'+r.actor} className="notice"><b>{r.name} · {r.actor}</b><p>{r.reason}</p>
 <div className="actions">{!r.approved&&<button onClick={()=>void grant(r.fileId,r.actor,'approve')}>允许预览与下载</button>}
 <button onClick={()=>void grant(r.fileId,r.actor,'revoke')}>{r.approved?'撤销授权':'拒绝申请'}</button></div></div>)}</section>}
 {experiment&&<section className="profile-panel sandbox-context"><div><strong>{experiment.title}</strong><p className="muted">{linked?'来自我的实验 · 运行记录按当前实验展示，成果仍需单独提交。':'来自我的实验 · 当前服务未开放实验绑定，历史记录为本人全部执行记录。'}</p></div><button disabled={busy||cancelBusy} onClick={experiment.onBack}>返回实验</button></section>}
 <section className="profile-panel sandbox-toolbar"><div className="sandbox-controls"><label className="field">运行环境<select aria-label="运行环境" value={backend} disabled={busy} onChange={e=>{setBackend(e.target.value as ExecutionBackend);setDetail(null);setTab('运行结果');setParamsOpen(false);setParamError('');setActionError('')}}>{executionBackends.map(b=><option key={b} disabled={!!snapshot&&!snapshot.backends.includes(b)}>{b}</option>)}</select></label><label className="field">工作区类型<select aria-label="工作区类型" value={workspace} disabled={busy} onChange={e=>{setWorkspace(e.target.value as ExecutionReceipt['workspace']);setDetail(null);setTab('运行结果');setActionError('')}}><option>临时实例</option>{capabilities?.workspaceInputs&&<option>持久工作区</option>}</select></label>
 {workspace==='持久工作区'&&<label className="field">工作区输入文件<select aria-label="工作区输入文件" value={source?.id??''} disabled={busy} onChange={e=>pickSource(e.target.value)}>
  <option value="">请选择本人保存的文件版本</option>
  {sources.map(f=><option key={f.id} value={f.id}>{f.name} · {f.sha256.slice(0,10)}</option>)}
 </select><small>在本次临时目录通过 inputs/source 读取副本。新产物独立保存，原件不变。</small></label>}</div><div className="sandbox-run"><span role="status" className="muted">{service.loading?'正在检查执行服务…':connected?'执行环境已连接':service.error||'当前运行环境未开放'}</span>{!service.loading&&!snapshot&&<button disabled={busy} onClick={service.refresh}>重新连接</button>}<button className="primary" disabled={!connected||needsFile||busy||cancelBusy||service.loading||!script.trim()||!!activeTask} onClick={()=>void run()}>{busy?'正在提交…':activeTask?'任务执行中':'运行'}</button></div></section>
 <section className="profile-panel sandbox-editor sandbox-editor-single"><div className="sandbox-main"><div className="sandbox-editor-head"><strong>{scriptNames[backend]}</strong><small role="status" className="muted">{draftError?'草稿未能保存':drafts[backend]===undefined?'示例脚本':'草稿已保存至本会话'}</small></div><textarea className="sandbox-code" aria-label="脚本编辑器" spellCheck={false} maxLength={20000} disabled={busy} value={script} onChange={e=>{edit(e.target.value);setActionError('')}}/><div className="sandbox-editor-head"><small className="muted">{script.length}/20000 · 当前仅编辑脚本草稿，不是服务器文件。</small>{script!==examples[backend]&&<button disabled={busy} onClick={()=>{if(window.confirm('用示例脚本覆盖当前草稿？')){edit(examples[backend]);setActionError('')}}}>恢复示例</button>}</div>
 {capabilities?.parameters&&<div className="sandbox-parameters"><button aria-expanded={paramsOpen} disabled={busy||cancelBusy} onClick={()=>{setParamsOpen(!paramsOpen);setParamError('')}}>{paramsOpen?'收起测试参数':params.trim()!=='{}'?'编辑测试参数（已填写）':'设置测试参数'}</button>{paramsOpen&&<label className="field">测试参数（JSON）<textarea aria-label="测试参数" maxLength={8000} value={params} disabled={busy} onChange={e=>{setParams(e.target.value);setParamError('');setActionError('')}} placeholder='{"name":"example"}'/></label>}{paramError&&<p role="alert">{paramError}</p>}</div>}
 </div></section>
 {actionError&&<p className="notice" role="alert">{actionError}</p>}
 <section className="profile-panel sandbox-results"><div className="knowledge-add-types">{(['运行结果','运行日志','历史记录'] as const).map(t=><button key={t} className={tab===t?'selected':''} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}</div>
 {tab==='历史记录'?<><div className="sandbox-history-toolbar"><input aria-label="搜索执行记录" placeholder="搜索后端、状态或文件名称" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>{snapshot&&!receipts.some(t=>['待执行','执行中'].includes(t.status))&&<button disabled={service.loading||busy||cancelBusy} onClick={service.refresh}>刷新记录</button>}</div><div className="sandbox-table"><table><thead><tr><th>执行环境</th><th>工作区</th><th>状态</th><th>提交时间</th><th>操作</th></tr></thead><tbody>{matches.slice((current-1)*8,current*8).map(t=><tr key={t.id}><td>{t.backend}</td><td>{t.workspace}</td><td>{t.status}</td><td>{new Date(t.createdAt).toLocaleString('zh-CN')}</td><td><button onClick={()=>{setDetail(t.id);setTab('运行结果')}}>查看回执</button></td></tr>)}</tbody></table>{!matches.length&&<p className="empty">{service.error?'执行记录暂不可用':service.loading?'正在读取记录…':'暂无匹配执行记录'}</p>}</div><div className="sandbox-pagination"><small>共 {matches.length} 条 · {current}/{pages} 页</small>{pages>1&&<><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></>}</div></>:shownReceipt?<><p><strong>{shownReceipt.backend} · {shownReceipt.status}</strong> <small className="muted">任务 {shownReceipt.id} · {shownReceipt.workspace}</small></p>{canCancel&&<div className="actions"><button disabled={busy||cancelBusy} onClick={()=>void cancel()}>{cancelBusy?'正在提交取消…':'取消执行'}</button></div>}{shownReceipt.error&&<p role="alert">{shownReceipt.error}</p>}{tab==='运行日志'?<pre className="note-full-content">{shownReceipt.logs.join('\n')||'暂无执行日志'}</pre>:<><p className="muted">提交：{new Date(shownReceipt.createdAt).toLocaleString('zh-CN')}{shownReceipt.finishedAt?' · 完成：'+new Date(shownReceipt.finishedAt).toLocaleString('zh-CN'):''}</p><p>{shownReceipt.status==='已完成'?(experiment?'本次运行已完成，实验验收仍需单独提交。':'本次运行已完成。'):shownReceipt.status==='失败'?'请根据错误及日志修改脚本后重新运行。':shownReceipt.status==='已超时'?'执行已超时，请检查脚本与资源限制后重新运行。':shownReceipt.status==='已取消'?'本次执行已取消，记录已保留。':'等待执行服务返回结果。'}</p></>}</>:<p className="empty">{service.error?'执行服务未连接，暂无可验证的结果。':'运行脚本或从历史记录选择任务查看结果。'}</p>}
 </section>
 {tab!=='历史记录'&&shownReceipt?.files.length? <section className="profile-panel sandbox-artifacts"><h2>本次运行产物</h2><p className="muted">与学习产物共用服务端登记记录，无需重复保存。</p>{shownReceipt.files.map(f=><div key={f.id} className="sandbox-artifact"><ExecutionFileView key={principalId+':'+f.id+':'+f.sha256} file={f} principalId={principalId} notify={notify} transport={transport}/></div>)}</section>:null}
 </div>;
}
