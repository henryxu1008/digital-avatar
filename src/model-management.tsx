import {useEffect,useRef,useState} from 'react';
import type {Model,Store,User} from './identity';
import {activeUser,audit} from './identity';
import {canManageAdminPage} from './admin-roles';
import {connectionKinds,connectionLabels,connectionScope,isLocalConnection,modelConnection,configuredModel,connectionIdentity,modelDestination,validConnection,validModelName,testModelConnection} from './model-connection';
import type {ConnectionKind,ModelConnection} from './model-connection';
import {exportGrsaiProducts} from './grsai-products';
import {validGrsaiModel} from './grsai-client';
import type {GrsaiRegion} from './grsai-client';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {modelReferences,removeModel} from './model-deletion';
import {modelMedia,mediaLabels,modelInputs,modelOutputs,mediaDescription,supportsText} from './model-capabilities';
import type {ModelMedia} from './model-capabilities';

const blank=():ModelConnection=>({kind:'cloud-compatible',endpoint:''});
export function ModelManagement({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [editing,setEditing]=useState<number|'new'|null>(null),[provider,setProvider]=useState(''),[name,setName]=useState(''),[connection,setConnection]=useState<ModelConnection>(blank);
 const [inputs,setInputs]=useState<ModelMedia[]>(['text']),[outputs,setOutputs]=useState<ModelMedia[]>(['text']);
 const [testing,setTesting]=useState<number|null>(null),[key,setKey]=useState(''),[question,setQuestion]=useState('你好，请介绍一下你的能力。'),[result,setResult]=useState(''),[busy,setBusy]=useState(false);
 const [deleting,setDeleting]=useState<number|null>(null);
 const [disabling,setDisabling]=useState<number|null>(null),[reviewUpdate,setReviewUpdate]=useState(false);
 const [query,setQuery]=useState(''),[scope,setScope]=useState('all'),[statusFilter,setStatusFilter]=useState('all'),[page,setPage]=useState(1);
 const [checks,setChecks]=useState<Record<number,{snapshot:string;ok:boolean;time:string}>>({});
 const abort=useRef<AbortController|undefined>(undefined);
 const testSnapshot=useRef('');
 const connectionDrafts=useRef<Partial<Record<ConnectionKind,ModelConnection>>>({});
 const editSnapshot=useRef({original:'',draft:''});
 const showing=editing!==null||testing!==null||deleting!==null||disabling!==null;
 const close=()=>{abort.current?.abort();setEditing(null);setTesting(null);setDeleting(null);setDisabling(null);setReviewUpdate(false);setKey('');setResult('');setBusy(false)};
 function dismiss(){
  if(editing!==null&&JSON.stringify([provider,name,connection,inputs,outputs])!==editSnapshot.current.draft&&!window.confirm('放弃尚未保存的模型修改？'))return;
  close();
 }
 const dialog=useDialogKeyboard(showing,dismiss);
 useEffect(()=>()=>abort.current?.abort(),[]);
 const authorized=()=>{const actor=activeUser(store,user.id);return actor&&canManageAdminPage(store,actor,'模型管理')?actor:undefined};
 function edit(m?:Model){
  const p=m?.provider||'',n=m?.name||'',c=m?modelConnection(m)||blank():blank();
  connectionDrafts.current={[c.kind]:c};
  const i=m?modelInputs(m):['text'] as ModelMedia[],o=m?modelOutputs(m):['text'] as ModelMedia[];
  editSnapshot.current={original:m?JSON.stringify(m):'',draft:JSON.stringify([p,n,c,i,o])};
  setInputs(i);setOutputs(o);
  setProvider(p);setName(n);setConnection(c);setEditing(m?.id??'new');setResult('');
 }
 function switchProtocol(kind:ConnectionKind){
  connectionDrafts.current[connection.kind]=connection;
  setConnection(connectionDrafts.current[kind]||(kind==='grsai'?{kind,region:'domestic'}:{kind,endpoint:''}));
  setReviewUpdate(false);setResult('');
 }
 function save(confirmed=false){
  const actor=authorized();if(!actor)return;
  if(!provider.trim()||provider.trim().length>80||!validModelName(name.trim())||!validConnection(connection)||!inputs.length||!outputs.length){setResult('请填写供应商、有效模型标识、接入地址及输入输出能力。');return}
  if(connection.kind==='grsai'&&provider.trim().toLowerCase()!=='grsai'){setResult('已有专用接口须保留对应供应商。也可选择通用接入方式。');return}
  if(connection.kind==='grsai'&&!validGrsaiModel(name.trim())){setResult('Grsai 模型标识仅支持字母、数字、点、下划线、冒号和连字符，长度不超过 100。');return}
  if(connection.kind==='gemini'&&name.includes('/')){setResult('请填写 Gemini 模型 ID，不包含 models/ 前缀。');return}
  const clean:ModelConnection=connection.kind==='grsai'?{kind:'grsai',region:connection.region||'domestic',transport:connection.transport||'direct',...(connection.transport==='proxy'?{endpoint:connection.endpoint?.trim()}: {})}:{kind:connection.kind,endpoint:connection.endpoint?.trim().replace(/\/+$/,'')};
  if(!validConnection(clean)){setResult('接入地址无效。');return}
  if(store.models.some(m=>{const c=modelConnection(m);return m.id!==editing&&m.provider.trim().toLowerCase()===provider.trim().toLowerCase()&&m.name===name.trim()&&!!c&&connectionIdentity(c)===connectionIdentity(clean)})){setResult('该供应商、模型标识和接入地址的配置已存在。');return}
  const old=store.models.find(m=>m.id===editing);
  if(typeof editing==='number'&&!old){setResult('模型已被删除，请关闭窗口后重新操作。');return}
  if(old&&JSON.stringify(old)!==editSnapshot.current.original){setResult('模型已在其他页面更新，请关闭窗口后重新打开配置。');return}
  if(old&&!confirmed&&modelReferences(store,old.id).length&&
   (old.name!==name.trim()||old.provider!==provider.trim()||JSON.stringify(modelConnection(old))!==JSON.stringify(clean)||JSON.stringify(modelInputs(old))!==JSON.stringify(inputs)||JSON.stringify(modelOutputs(old))!==JSON.stringify(outputs))){
   setReviewUpdate(true);setResult('');return;
  }
  const id=old?.id??Math.max(store.nextModelId||1,...store.models.map(m=>m.id+1));
  const model:Model={id,provider:provider.trim(),name:name.trim(),enabled:(old?.enabled??true)&&inputs.includes('text')&&outputs.includes('text'),connection:clean,inputs,outputs};
  setStore(audit({...store,...(!old?{nextModelId:id+1}:{}),models:old?store.models.map(m=>m.id===old.id?model:m):[...store.models,model]},actor,(old?'更新':'新增')+'模型 '+model.name));
  setQuery('');setScope('all');setStatusFilter('all');setPage(Math.floor((old?store.models.findIndex(m=>m.id===id):store.models.length)/12)+1);
  close();notify('模型配置已保存。');
 }
 function toggle(m:Model,confirmed=false){
  const actor=authorized();if(!actor)return;
  if(m.enabled&&!confirmed){setDisabling(m.id);return}
  if(!m.enabled&&!configuredModel(m)){notify('请先完成模型接入配置。');return}
  setStore(audit({...store,models:store.models.map(x=>x.id===m.id?{...x,enabled:!x.enabled}:x)},actor,(m.enabled?'停用':'启用')+'模型 '+m.name));
  if(confirmed)close();notify(m.enabled?'模型已停用。':'模型已启用。');
 }
 function confirmDelete(){
  if(deleting===null||!authorized())return;
  const next=removeModel(store,user,deleting);
  if(next===store){setResult('删除失败，请先解除模型引用并检查权限。');return}
  setStore(next);close();notify('模型已删除。');
 }
 async function test(){
  const m=store.models.find(x=>x.id===testing),c=m&&modelConnection(m);if(!m||!c||busy||!authorized())return;
  if(JSON.stringify(m)!==testSnapshot.current){setKey('');setResult('模型配置已变更，请关闭后重新打开测试。');return}
  const controller=new AbortController();abort.current=controller;setBusy(true);setResult('');
  try{const r=await testModelConnection(c,m.name,key,question,controller.signal);if(!controller.signal.aborted){setResult(r.text+'\n模型 · '+r.model);setChecks(d=>({...d,[m.id]:{snapshot:JSON.stringify(m),ok:true,time:new Date().toLocaleTimeString()}}))}}
  catch(e){if(!controller.signal.aborted){setResult(e instanceof Error?e.message:'测试失败。');setChecks(d=>({...d,[m.id]:{snapshot:JSON.stringify(m),ok:false,time:new Date().toLocaleTimeString()}}))}}
  finally{if(!controller.signal.aborted)setBusy(false)}
 }
 const current=store.models.find(m=>m.id===testing),currentConnection=current&&modelConnection(current);
 const testChanged=testing!==null&&(!current||JSON.stringify(current)!==testSnapshot.current);
 useEffect(()=>{if(testChanged){abort.current?.abort();setKey('');setResult('');setBusy(false)}},[testChanged]);
 const deleteModel=store.models.find(m=>m.id===deleting),references=deleting===null?[]:modelReferences(store,deleting);
 const disableModel=store.models.find(m=>m.id===disabling),disableRefs=disabling===null?[]:modelReferences(store,disabling);
 const updateRefs=typeof editing==='number'?modelReferences(store,editing):[];
 const filtered=store.models.filter(m=>{
  const c=modelConnection(m),ready=configuredModel(m);
  return (scope==='all'||!!c&&connectionScope(c)===scope)&&
   (statusFilter==='all'||statusFilter==='pending'&&!ready||statusFilter==='enabled'&&ready&&m.enabled||statusFilter==='disabled'&&ready&&!m.enabled)&&
   [m.name,m.provider,c?connectionLabels[c.kind]:''].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 });
 const pages=Math.max(1,Math.ceil(filtered.length/12)),currentPage=Math.min(page,pages);
 const resetFilters=()=>{setQuery('');setScope('all');setStatusFilter('all');setPage(1)};
 return <section className="table-wrap"><div className="course-list-toolbar"><div><h2>模型目录</h2><p className="muted">为每个模型配置接入方式，保存后可测试连接。</p></div><button className="primary" onClick={()=>edit()}>＋ 新增模型</button></div>
 <div className="course-filters"><input aria-label="搜索模型" placeholder="搜索模型或供应商" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
 <select aria-label="接入类型筛选" value={scope} onChange={e=>{setScope(e.target.value);setPage(1)}}><option value="all">全部接入类型</option><option value="external">外部接口</option><option value="local">本地接口</option></select>
 <select aria-label="模型状态筛选" value={statusFilter} onChange={e=>{setStatusFilter(e.target.value);setPage(1)}}><option value="all">全部状态</option><option value="pending">待配置</option><option value="enabled">已启用</option><option value="disabled">已停用</option></select>
 {(query||scope!=='all'||statusFilter!=='all')&&<button onClick={resetFilters}>清除筛选</button>}</div>
 <table><thead><tr><th>模型标识</th><th>供应商</th><th>接入类型</th><th>接口协议</th><th>状态</th><th>操作</th></tr></thead><tbody>{filtered.slice((currentPage-1)*12,currentPage*12).map(m=>{const c=modelConnection(m),ready=configuredModel(m),check=checks[m.id];return <tr key={m.id}><td>{m.name}<small className="muted" style={{display:'block'}}>{mediaDescription(m)}</small></td><td>{m.provider}</td><td>{c?(isLocalConnection(c)?'本地接口':'外部接口'):'—'}</td><td>{c?connectionLabels[c.kind]:'—'}</td><td>{!supportsText(m)?'待能力适配':!ready?'待配置':m.enabled?'已启用':'已停用'}{check&&check.snapshot===JSON.stringify(m)&&<small className="muted" style={{display:'block'}}>{check.ok?'本页测试通过':'本页测试失败'} · {check.time}</small>}</td><td><div className="actions"><button onClick={()=>edit(m)}>配置</button>{ready&&<button onClick={()=>{testSnapshot.current=JSON.stringify(m);setTesting(m.id);setQuestion('你好，请介绍一下你的能力。');setResult('');setKey('')}}>测试</button>}{(ready||m.enabled)&&<button onClick={()=>toggle(m)}>{m.enabled?'停用':'启用'}</button>}<button onClick={()=>{setDeleting(m.id);setResult('')}}>删除</button></div></td></tr>})}</tbody></table>
 {!filtered.length&&<p className="empty">{store.models.length?'没有符合筛选条件的模型。':'暂无模型，请新增模型。'}</p>}
 {!!filtered.length&&<div className="points-pagination"><span>共 {filtered.length} 个模型{pages>1&&(' · 第 '+currentPage+'/'+pages+' 页')}</span>{pages>1&&<><button disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>上一页</button><button disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>下一页</button></>}</div>}
 {showing&&<div className="overlay" onClick={dismiss}><div className="modal" ref={dialog} role="dialog" aria-modal="true" aria-label={disabling!==null?'停用模型':deleting!==null?'删除模型':editing!==null?'模型配置':'测试模型'} onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><h2>{disabling!==null?'停用模型':deleting!==null?'删除模型':editing==='new'?'新增模型':editing!==null?'配置模型':'测试模型'}</h2><button onClick={dismiss} aria-label="关闭">×</button></div>
 {disabling!==null?<><p>确定停用模型「{disableModel?.name||'已移除模型'}」？</p>
 <p className="muted">停用后，使用此模型的服务将无法继续调用。</p>
 {!!disableRefs.length&&<ul>{disableRefs.map((ref,i)=><li key={i}>{ref}</li>)}</ul>}
 <div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!disableModel?.enabled} onClick={()=>disableModel&&toggle(disableModel,true)}>确认停用</button></div></>:deleting!==null?<><p>确定删除模型「{deleteModel?.name||'已移除模型'}」？</p>
 {references.length?<><p role="alert">此模型仍被以下配置引用，请先更换模型。</p><ul>{references.map(ref=><li key={ref}>{ref}</li>)}</ul></>:<p className="muted">删除后无法恢复，相关连接配置也将移除。</p>}
 {result&&<p role="alert">{result}</p>}<div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!!references.length||!deleteModel} onClick={confirmDelete}>确认删除</button></div></>:editing!==null?<form onChange={()=>{setReviewUpdate(false);setResult('')}} onSubmit={e=>{e.preventDefault();save()}}>
 <label className="field">供应商或部署方<input required maxLength={80} value={provider} placeholder="填写供应商或部署单位名称" onChange={e=>setProvider(e.target.value)}/></label>
 <label className="field">模型标识<input required maxLength={150} value={name} placeholder="服务端使用的模型 ID" onChange={e=>setName(e.target.value)}/></label>
 <fieldset><legend>模型能力</legend><p className="muted">按服务实际支持的能力选择，可多选。多模态输入和输出分别配置。</p>
 {([['输入能力',inputs,setInputs],['输出能力',outputs,setOutputs]] as const).map(([label,values,setValues])=><div key={label}><strong>{label}</strong><div className="actions">{modelMedia.map(media=><label className="source" key={media}><input type="checkbox" checked={values.includes(media)} onChange={e=>setValues(modelMedia.filter(x=>x===media?e.target.checked:values.includes(x)))}/>{mediaLabels[media]}</label>)}</div></div>)}
 <small className="muted">当前实际调用支持文本输入与文本输出。图片、视频能力可登记，调用仍需对应接口适配。</small></fieldset>
 <label className="field">接入类型<select value={connectionScope(connection)} onChange={e=>switchProtocol(e.target.value==='local'?'local-compatible':'cloud-compatible')}><option value="external">外部接口</option><option value="local">本地接口</option></select></label>
 <label className="field">接口协议<select value={connection.kind} onChange={e=>switchProtocol(e.target.value as ConnectionKind)}>{connectionKinds.filter(k=>k==='grsai'?typeof editing==='number'&&modelConnection(store.models.find(m=>m.id===editing)||{provider:''})?.kind==='grsai':connectionScope({kind:k})===connectionScope(connection)).map(k=><option key={k} value={k}>{connectionLabels[k]}</option>)}</select></label>
 {connection.kind==='grsai'?<><label className="field">Grsai 节点<select value={connection.region||'domestic'} onChange={e=>setConnection({...connection,region:e.target.value as GrsaiRegion})}><option value="domestic">国内节点</option><option value="global">全球节点</option></select></label>
 <label className="field">连接通道<select value={connection.transport||'direct'} onChange={e=>setConnection({...connection,transport:e.target.value as 'direct'|'proxy',endpoint:'/api/grsai'})}><option value="direct">浏览器直连</option><option value="proxy">服务端代理</option></select></label>
 {connection.transport==='proxy'&&<label className="field">代理地址<input required value={connection.endpoint||''} onChange={e=>setConnection({...connection,endpoint:e.target.value})} placeholder="https://服务域名/api/grsai"/><small className="muted">静态站点须填写已部署的可信代理地址。</small></label>}</>:
 <label className="field">{connection.kind==='ollama'?'Ollama 服务地址':'接口基础地址'}<input required type="url" value={connection.endpoint||''} placeholder={connection.kind==='ollama'?'http://localhost:11434':isLocalConnection(connection)?'http://localhost:8000/v1':'https://api.example.com/v1'} onChange={e=>setConnection({...connection,endpoint:e.target.value})}/><small className="muted">{connection.kind==='ollama'?'自动请求 /api/chat。':connection.kind==='anthropic'?'自动追加 /messages。':connection.kind==='gemini'?'填写版本基础地址，自动追加模型路径。':'自动追加 /chat/completions。'}{isLocalConnection(connection)?' 使用本机或内网地址。':' 外部地址须使用 HTTPS。'}</small></label>}
 {connection.kind!=='grsai'&&!!connection.endpoint&&!validConnection(connection)&&<p role="alert">请填写有效的{isLocalConnection(connection)?'本机或内网':'HTTPS'}基础地址。地址不能包含密钥、查询参数或完整请求路径。</p>}
 <p className="muted">配置仅保存连接信息，密钥在测试时临时填写。浏览器测试需要服务允许跨域访问。</p>
 {result&&<p role="alert">{result}</p>}
 {reviewUpdate&&<div role="alert"><p>修改将影响以下引用，连接地址变更后请求会发送到新地址。</p><ul>{updateRefs.map((ref,i)=><li key={i}>{ref}</li>)}</ul></div>}
 <div className="modal-actions"><button type="button" onClick={dismiss}>取消</button>{reviewUpdate?<><button type="button" onClick={()=>setReviewUpdate(false)}>返回修改</button><button className="primary" type="button" onClick={()=>save(true)}>确认修改</button></>:<button className="primary" type="submit">保存模型</button>}</div>
 </form>:current&&currentConnection?<form onSubmit={e=>{e.preventDefault();void test()}}>
 <p>{current.name} · {connectionLabels[currentConnection.kind]}</p>
 <p className="muted">请求地址 · {modelDestination(currentConnection,current.name)}</p>
 <p className="muted">{isLocalConnection(currentConnection)?'请求将从当前浏览器发送至配置的本地服务。localhost 指当前设备。HTTPS 页面可能无法访问 HTTP 服务。':currentConnection.transport==='proxy'?'测试将通过配置的代理发送密钥，可能产生费用。请确认代理可信。':'测试会向配置的云端发送问题和密钥，可能产生费用。请使用限额测试密钥。'}</p>
 {busy&&<p className="muted">停止等待后，服务仍可能已处理请求并计费。</p>}
 {testChanged&&<p role="alert">模型配置已变更。请关闭窗口并重新测试。</p>}
 <label className="field">API Key{isLocalConnection(currentConnection)?'（可选）':''}<input type="password" autoComplete="off" disabled={busy||testChanged} required={!isLocalConnection(currentConnection)} value={key} onChange={e=>{setKey(e.target.value);setResult('')}}/></label>
 <label className="field">测试问题<textarea required disabled={busy||testChanged} maxLength={2000} value={question} onChange={e=>{setQuestion(e.target.value);setResult('')}}/></label>
 {result&&<pre role="status" style={{whiteSpace:'pre-wrap'}}>{result}</pre>}
 <div className="modal-actions"><button type="button" onClick={close}>{busy?'停止并关闭':'关闭'}</button><button type="submit" className="primary" disabled={busy||testChanged||!question.trim()||!isLocalConnection(currentConnection)&&!key.trim()}>{busy?'测试中…':'发送测试'}</button></div>
 </form>:<><p role="alert">模型已删除或接入配置已失效。</p><div className="modal-actions"><button onClick={close}>关闭</button></div></>}</div></div>}
 </section>
}

export function GrsaiExportPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [region,setRegion]=useState<GrsaiRegion>('domestic');
 if(!exportGrsaiProducts(store,user,region)?.length)return null;
 function download(){const products=exportGrsaiProducts(store,user,region);if(!products)return;if(!products.length){notify('暂无符合条件的 Grsai 商品。');return}
  if(!window.confirm('导出文件包含商品提示词和知识内容，请仅交给可信运维人员。继续？'))return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(products,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='grsai-products.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  setStore(audit(store,user,'导出 Grsai 商用商品配置'));notify('已导出商品配置。');
 }
 return <section className="table-wrap"><h2>Grsai 商用商品导出</h2><label className="field">旧模型默认节点<select value={region} onChange={e=>setRegion(e.target.value as GrsaiRegion)}><option value="domestic">国内节点</option><option value="global">全球节点</option></select></label><button onClick={download}>导出商用商品配置</button></section>
}
