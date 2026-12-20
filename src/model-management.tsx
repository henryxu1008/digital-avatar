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
import {modelInputs,modelOutputs,declaredTasks,validCapabilities,mediaDescription,supportsText,taskLabels} from './model-capabilities';
import {ModelCapabilityEditor} from './model-capability-editor';
import type {CapabilityDraft} from './model-capability-editor';
import {validModelPointRates,validProviderCosts} from './model-point-pricing';
import {mediaTasks,mediaTaskLabels,mediaUnits,validMediaBilling} from './media-billing';
import type {MediaBilling,MediaTask} from './media-billing';
import {PricingCalculatorPanel} from './pricing-calculator-ui';
import type {PricingCalculator} from './pricing-calculator';
import {calculatePricing,defaultPricingCalculator,matchesPricing,pricingInputKey} from './pricing-calculator';

const blank=():ModelConnection=>({kind:'cloud-compatible',endpoint:''});
export function ModelManagement({store,user,setStore,notify}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [editing,setEditing]=useState<number|'new'|null>(null),[provider,setProvider]=useState(''),[name,setName]=useState(''),[connection,setConnection]=useState<ModelConnection>(blank);
 const [capabilities,setCapabilities]=useState<CapabilityDraft>({inputs:['text'],outputs:['text'],tasks:['chat'],features:[]});
 const [pointRates,setPointRates]=useState({inputRate:'',outputRate:''});
 const [providerCosts,setProviderCosts]=useState({input:'',output:''});
 const [calculator,setCalculator]=useState<PricingCalculator|undefined>();
 const [media,setMedia]=useState<MediaBilling|undefined>();
 const [testing,setTesting]=useState<number|null>(null),[key,setKey]=useState(''),[question,setQuestion]=useState('你好，请介绍一下你的能力。'),[result,setResult]=useState(''),[busy,setBusy]=useState(false);
 const [deleting,setDeleting]=useState<number|null>(null);
 const [disabling,setDisabling]=useState<number|null>(null),[reviewUpdate,setReviewUpdate]=useState(false);
 const [query,setQuery]=useState(''),[scope,setScope]=useState('all'),[statusFilter,setStatusFilter]=useState('all'),[page,setPage]=useState(1);
 const [checks,setChecks]=useState<Record<number,{snapshot:string;ok:boolean;time:string}>>({});
 const abort=useRef<AbortController|undefined>(undefined);
 const testSnapshot=useRef('');
 const connectionDrafts=useRef<Partial<Record<ConnectionKind,ModelConnection>>>({});
 const editSnapshot=useRef({original:'',draft:''});
 const calculatorBaseline=useRef(''),lastAppliedCalculator=useRef('');
 const showing=editing!==null||testing!==null||deleting!==null||disabling!==null;
 const close=()=>{abort.current?.abort();setEditing(null);setTesting(null);setDeleting(null);setDisabling(null);setReviewUpdate(false);setKey('');setResult('');setBusy(false)};
 function dismiss(){
  if(editing!==null&&JSON.stringify([provider,name,connection,capabilities,pointRates,providerCosts,media,calculator])!==editSnapshot.current.draft&&!window.confirm('放弃尚未保存的模型修改？'))return;
  close();
 }
 const dialog=useDialogKeyboard(showing,dismiss);
 useEffect(()=>()=>abort.current?.abort(),[]);
 const authorized=()=>{const actor=activeUser(store,user.id);return actor&&canManageAdminPage(store,actor,'模型管理')?actor:undefined};
 function edit(m?:Model){
  const p=m?.provider||'',n=m?.name||'',c=m?modelConnection(m)||blank():blank();
  connectionDrafts.current={[c.kind]:c};
  const caps:CapabilityDraft=m?{inputs:modelInputs(m),outputs:modelOutputs(m),tasks:declaredTasks(m),features:m.features||[],contextWindow:m.contextWindow}:{inputs:['text'],outputs:['text'],tasks:['chat'],features:[]};
  const rates=m?.pointRates||{inputRate:'',outputRate:''};
  const costs=m?.providerCosts?{input:String(m.providerCosts.input),output:String(m.providerCosts.output)}:{input:'',output:''};
  const local=isLocalConnection(c);
  const initialCalculator={...defaultPricingCalculator(),...(m?.providerCosts&&!local?{currency:'CNY' as const,externalInput:String(m.providerCosts.input),externalOutput:String(m.providerCosts.output)}:{}),...m?.pricingCalculator};
  calculatorBaseline.current=pricingInputKey(initialCalculator,local);lastAppliedCalculator.current='';
  editSnapshot.current={original:m?JSON.stringify(m):'',draft:JSON.stringify([p,n,c,caps,rates,costs,m?.mediaBilling,m?.pricingCalculator])};
  setCalculator(m?.pricingCalculator);
  setMedia(m?.mediaBilling);
  setProviderCosts(costs);
  setPointRates(rates);
  setCapabilities(caps);
  setProvider(p);setName(n);setConnection(c);setEditing(m?.id??'new');setResult('');
 }
 function switchProtocol(kind:ConnectionKind){
  connectionDrafts.current[connection.kind]=connection;
  setConnection(connectionDrafts.current[kind]||(kind==='grsai'?{kind,region:'domestic'}:{kind,endpoint:''}));
  setReviewUpdate(false);setResult('');
 }
 function save(confirmed=false){
  const actor=authorized();if(!actor)return;
  const textEnabled=supportsText(capabilities);
  const cleanMedia=media&&capabilities.tasks.some(t=>mediaTasks.includes(t as MediaTask))?{...media,endpoint:media.endpoint.trim().replace(/\/+$/,''),rates:Object.fromEntries(Object.entries(media.rates).filter(([t,r])=>capabilities.tasks.includes(t as MediaTask)&&!!r))}:undefined;
  if(!provider.trim()||provider.trim().length>80||!validModelName(name.trim())||textEnabled&&!validConnection(connection)||!validCapabilities(capabilities)){setResult('请填写供应商、有效模型标识及对应能力的接入地址。');return}
  if(cleanMedia&&!validMediaBilling(capabilities,cleanMedia)){setResult('请填写有效的媒体接口地址和所选用途的正数积分费率。');return}
  if(!textEnabled&&!cleanMedia&&capabilities.tasks.some(t=>mediaTasks.includes(t as MediaTask))){setResult('媒体模型须配置媒体调用接口和费率后保存。');return}
  const rates={inputRate:pointRates.inputRate.trim(),outputRate:pointRates.outputRate.trim()};
  if((rates.inputRate||rates.outputRate)&&!validModelPointRates(rates)){setResult('请同时填写有效的输入和输出积分费率，或全部留空。');return}
  const costs={input:Number(providerCosts.input),output:Number(providerCosts.output)};
  if((providerCosts.input!==''||providerCosts.output!=='')&&(!providerCosts.input||!providerCosts.output||!validProviderCosts(costs))){setResult('供应商成本须同时填写非负数字，或全部留空。');return}
  if(textEnabled&&connection.kind==='grsai'&&provider.trim().toLowerCase()!=='grsai'){setResult('已有专用接口须保留对应供应商。也可选择通用接入方式。');return}
  if(textEnabled&&connection.kind==='grsai'&&!validGrsaiModel(name.trim())){setResult('Grsai 模型标识无效。');return}
  if(textEnabled&&connection.kind==='gemini'&&name.includes('/')){setResult('请填写 Gemini 模型 ID，不包含 models/ 前缀。');return}
  const clean:ModelConnection=connection.kind==='grsai'?{kind:'grsai',region:connection.region||'domestic',transport:connection.transport||'direct',...(connection.transport==='proxy'?{endpoint:connection.endpoint?.trim()}: {})}:{kind:connection.kind,endpoint:connection.endpoint?.trim().replace(/\/+$/,'')};
  if(textEnabled&&!validConnection(clean)){setResult('接入地址无效。');return}
  if(store.models.some(m=>{const c=modelConnection(m);return m.id!==editing&&m.provider.trim().toLowerCase()===provider.trim().toLowerCase()&&m.name===name.trim()&&!!c&&connectionIdentity(c)===connectionIdentity(clean)})){setResult('该供应商、模型标识和接入地址的配置已存在。');return}
  const old=store.models.find(m=>m.id===editing);
  if(typeof editing==='number'&&!old){setResult('模型已被删除，请关闭窗口后重新操作。');return}
  if(old&&JSON.stringify(old)!==editSnapshot.current.original){setResult('模型已在其他页面更新，请关闭窗口后重新打开配置。');return}
  if(old&&!confirmed&&modelReferences(store,old.id).length&&
   (old.name!==name.trim()||old.provider!==provider.trim()||JSON.stringify(modelConnection(old))!==JSON.stringify(clean)||JSON.stringify({inputs:modelInputs(old),outputs:modelOutputs(old),tasks:declaredTasks(old),features:old.features||[],contextWindow:old.contextWindow})!==JSON.stringify(capabilities))){
   setReviewUpdate(true);setResult('');return;
  }
  const warnings:string[]=[];
  if(old&&JSON.stringify(old.pointRates||{inputRate:'',outputRate:''})!==JSON.stringify(rates))warnings.push('模型积分费率已修改，后续按模型计费的商品将使用新费率。');
  if(old&&JSON.stringify(old.mediaBilling)!==JSON.stringify(cleanMedia))warnings.push('媒体接口或费率已修改，将影响后续媒体生成。');
  if(textEnabled&&calculator&&pricingInputKey(calculator,isLocalConnection(connection))!==(lastAppliedCalculator.current||calculatorBaseline.current)&&
   !matchesPricing(calculatePricing(calculator,isLocalConnection(connection)),rates,providerCosts))warnings.push('计算器参数已修改，建议值尚未应用。继续保存将使用当前填写的费率和成本。');
  if(warnings.length&&!window.confirm(warnings.join('\n')+'\n确定保存？'))return;
  const id=old?.id??Math.max(store.nextModelId||1,...store.models.map(m=>m.id+1));
  const model:Model={id,provider:provider.trim(),name:name.trim(),enabled:(old?.enabled??true)&&(textEnabled||!!cleanMedia),...(textEnabled?{connection:clean}:{}),...capabilities,...(cleanMedia?{mediaBilling:cleanMedia}:{}),...(rates.inputRate?{pointRates:rates}:{}),...(providerCosts.input!==''&&providerCosts.output!==''?{providerCosts:costs}:{}),...(calculator?{pricingCalculator:calculator}:{})};
  setStore(audit({...store,...(!old?{nextModelId:id+1}:{}),models:old?store.models.map(m=>m.id===old.id?model:m):[...store.models,model]},actor,(old?'更新':'新增')+'模型 '+model.name));
  setQuery('');setScope('all');setStatusFilter('all');setPage(Math.floor((old?store.models.findIndex(m=>m.id===id):store.models.length)/12)+1);
  close();notify('模型配置已保存。');
 }
 function toggle(m:Model,confirmed=false){
  const actor=authorized();if(!actor)return;
  if(m.enabled&&!confirmed){setDisabling(m.id);return}
  if(!m.enabled&&!configuredModel(m)&&!validMediaBilling(m,m.mediaBilling)){notify('请先完成模型接入配置。');return}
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
 <table><thead><tr><th>模型标识</th><th>供应商</th><th>接入类型</th><th>接口协议</th><th>状态</th><th>操作</th></tr></thead><tbody>{filtered.slice((currentPage-1)*12,currentPage*12).map(m=>{const c=modelConnection(m),ready=configuredModel(m)||validMediaBilling(m,m.mediaBilling),check=checks[m.id];return <tr key={m.id}><td>{m.name}<small className="muted" style={{display:'block'}}>{declaredTasks(m).map(t=>taskLabels[t]).join('、')||'未登记用途'}</small><small className="muted" style={{display:'block'}}>{mediaDescription(m)}</small><small className="muted" style={{display:"block"}}>{supportsText(m)&&(m.pointRates?"积分 / 1000 Token · 输入 "+m.pointRates.inputRate+" / 输出 "+m.pointRates.outputRate:"文本积分费率未配置")}{m.mediaBilling&&Object.entries(m.mediaBilling.rates).map(([t,r])=><span key={t} style={{display:"block"}}>{mediaTaskLabels[t as MediaTask]} · {r} 积分 / {mediaUnits[t as MediaTask]}</span>)}</small></td><td>{m.provider}</td><td>{c?(isLocalConnection(c)?'本地接口':'外部接口'):m.mediaBilling?(m.mediaBilling.scope==='local'?'本地接口':'外部接口'):'—'}</td><td>{c?connectionLabels[c.kind]:m.mediaBilling?m.mediaBilling.protocol==='gateway'?'媒体任务网关':m.mediaBilling.protocol==='openai-image'?'兼容图片生成':'兼容语音合成':'—'}</td><td>{!ready&&!supportsText(m)?'待能力适配':!ready?'待配置':m.enabled?'已启用':'已停用'}{check&&check.snapshot===JSON.stringify(m)&&<small className="muted" style={{display:'block'}}>{check.ok?'本页测试通过':'本页测试失败'} · {check.time}</small>}</td><td><div className="actions"><button onClick={()=>edit(m)}>配置</button>{configuredModel(m)&&<button onClick={()=>{testSnapshot.current=JSON.stringify(m);setTesting(m.id);setQuestion('你好，请介绍一下你的能力。');setResult('');setKey('')}}>测试</button>}{(ready||m.enabled)&&<button onClick={()=>toggle(m)}>{m.enabled?'停用':'启用'}</button>}<button onClick={()=>{setDeleting(m.id);setResult('')}}>删除</button></div></td></tr>})}</tbody></table>
 {!filtered.length&&<p className="empty">{store.models.length?'没有符合筛选条件的模型。':'暂无模型，请新增模型。'}</p>}
 {!!filtered.length&&<div className="points-pagination"><span>共 {filtered.length} 个模型{pages>1&&(' · 第 '+currentPage+'/'+pages+' 页')}</span>{pages>1&&<><button disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>上一页</button><button disabled={currentPage>=pages} onClick={()=>setPage(currentPage+1)}>下一页</button></>}</div>}
 {showing&&<div className="overlay" onClick={dismiss}><div className={'modal '+(editing!==null?'model-config-modal':'')} ref={dialog} role="dialog" aria-modal="true" aria-label={disabling!==null?'停用模型':deleting!==null?'删除模型':editing!==null?'模型配置':'测试模型'} onClick={e=>e.stopPropagation()}>
 <div className="modal-head"><h2>{disabling!==null?'停用模型':deleting!==null?'删除模型':editing==='new'?'新增模型':editing!==null?'配置模型':'测试模型'}</h2><button onClick={dismiss} aria-label="关闭">×</button></div>
 {disabling!==null?<><p>确定停用模型「{disableModel?.name||'已移除模型'}」？</p>
 <p className="muted">停用后，使用此模型的服务将无法继续调用。</p>
 {!!disableRefs.length&&<ul>{disableRefs.map((ref,i)=><li key={i}>{ref}</li>)}</ul>}
 <div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!disableModel?.enabled} onClick={()=>disableModel&&toggle(disableModel,true)}>确认停用</button></div></>:deleting!==null?<><p>确定删除模型「{deleteModel?.name||'已移除模型'}」？</p>
 {references.length?<><p role="alert">此模型仍被以下配置引用，请先更换模型。</p><ul>{references.map(ref=><li key={ref}>{ref}</li>)}</ul></>:<p className="muted">删除后无法恢复，相关连接配置也将移除。</p>}
 {result&&<p role="alert">{result}</p>}<div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!!references.length||!deleteModel} onClick={confirmDelete}>确认删除</button></div></>:editing!==null?<form onChange={()=>{setReviewUpdate(false);setResult('')}} onSubmit={e=>{e.preventDefault();save()}}>
 <div className="model-config-body"><label className="field">供应商或部署方<input required maxLength={80} value={provider} placeholder="填写供应商或部署单位名称" onChange={e=>setProvider(e.target.value)}/></label>
 <label className="field">模型标识<input required maxLength={150} value={name} placeholder="服务端使用的模型 ID" onChange={e=>setName(e.target.value)}/></label>
 <ModelCapabilityEditor value={capabilities} onChange={next=>{setCapabilities(next);if(media&&
  (media.protocol==='openai-image'&&!next.tasks.includes('image-generation')||media.protocol==='openai-speech'&&!next.tasks.includes('speech-synthesis')))setMedia({...media,protocol:'gateway'})}}/>
 {capabilities.tasks.some(t=>mediaTasks.includes(t as MediaTask))&&<fieldset className="model-point-fields"><legend>媒体调用与计费</legend>
  <label className="source"><input type="checkbox" checked={!!media} onChange={e=>setMedia(e.target.checked?{scope:'external',protocol:'gateway',endpoint:'',rates:{}}:undefined)}/>启用媒体调用</label>
  {media&&<><label className="field">接入类型<select value={media.scope} onChange={e=>setMedia({...media,scope:e.target.value as MediaBilling['scope']})}><option value="external">外部接口</option><option value="local">本地接口</option></select></label>
   <label className="field">媒体接口协议<select value={media.protocol} onChange={e=>{const protocol=e.target.value as MediaBilling['protocol'];setMedia({...media,protocol,...(protocol==='openai-speech'?{voice:media.voice||'alloy'}:{}),rates:protocol==='openai-image'?{'image-generation':media.rates['image-generation']}:protocol==='openai-speech'?{'speech-synthesis':media.rates['speech-synthesis']}:media.rates})}}><option value="gateway">媒体任务网关</option>{capabilities.tasks.includes('image-generation')&&<option value="openai-image">OpenAI 兼容图片生成</option>}{capabilities.tasks.includes('speech-synthesis')&&<option value="openai-speech">OpenAI 兼容语音合成</option>}</select></label>
   {media.protocol==='openai-speech'&&<label className="field">音色标识<input required value={media.voice||''} placeholder="例如 alloy" onChange={e=>setMedia({...media,voice:e.target.value})}/></label>}
   <label className="field">媒体接口基础地址<input required type="url" value={media.endpoint} placeholder={media.scope==='local'?'http://localhost:8000':'https://api.example.com/v1'} onChange={e=>setMedia({...media,endpoint:e.target.value})}/></label>
   <p className="muted">{media.protocol==='gateway'?'网关须实现 POST /jobs 和 GET /jobs/{id}，协议见模型接入文档。':media.protocol==='openai-image'?'自动追加 /images/generations，服务须返回 b64_json。':'自动追加 /audio/speech，服务须支持 WAV 输出。超出用户选择的时长时不扣平台积分，供应商仍可能收费。'}</p>
   {mediaTasks.filter(t=>capabilities.tasks.includes(t)&&(media.protocol!=='openai-image'||t==='image-generation')&&(media.protocol!=='openai-speech'||t==='speech-synthesis')).map(t=><label className="field" key={t}>{mediaTaskLabels[t]}（积分 / {mediaUnits[t]}）<input inputMode="decimal" value={media.rates[t]||''} placeholder="填写正数费率" onChange={e=>setMedia({...media,rates:{...media.rates,[t]:e.target.value}})}/></label>)}
   <p className="muted">图片按张计费，音频和视频按实际返回的整秒数计费。至少填写一项费率。</p></>}
 </fieldset>}
 {supportsText(capabilities)&&<><fieldset className="model-point-fields"><legend>积分计费</legend><p className="muted">供采用模型费率的商品使用。两项均可留空，表示尚未配置。</p>
 <div className="training-form-grid">{(['inputRate','outputRate'] as const).map(field=><label className="field" key={field}>{field==='inputRate'?'输入':'输出'}费率（积分 / 1000 Token）<input inputMode="decimal" value={pointRates[field]} placeholder="例如 0.1" onChange={e=>setPointRates({...pointRates,[field]:e.target.value})}/></label>)}</div></fieldset>
 <fieldset className="model-point-fields"><legend>供应商成本</legend><p className="muted">可选。填写人民币成本或折算后的人民币成本，用于智能选模，不参与积分扣费。</p>
 <div className="training-form-grid">{(['input','output'] as const).map(field=><label className="field" key={field}>{field==='input'?'输入':'输出'}成本（元 / 百万 Token）<input type="number" min="0" step="any" value={providerCosts[field]} placeholder="未填写" onChange={e=>setProviderCosts({...providerCosts,[field]:e.target.value})}/></label>)}</div></fieldset>
 <PricingCalculatorPanel local={isLocalConnection(connection)} value={calculator} costs={providerCosts.input!==''&&providerCosts.output!==''&&validProviderCosts({input:Number(providerCosts.input),output:Number(providerCosts.output)})?{input:Number(providerCosts.input),output:Number(providerCosts.output)}:undefined} rates={pointRates} currentCosts={providerCosts} onChange={(next,previous)=>{if(!calculator)calculatorBaseline.current=pricingInputKey(previous,isLocalConnection(connection));setCalculator(next)}} onApply={(r,draft)=>{lastAppliedCalculator.current=pricingInputKey(draft,isLocalConnection(connection));setPointRates(r.rates);setProviderCosts({input:String(r.costs.input),output:String(r.costs.output)});setResult('')}}/></>}
 {supportsText(capabilities)&&<><label className="field">接入类型<select value={connectionScope(connection)} onChange={e=>switchProtocol(e.target.value==='local'?'local-compatible':'cloud-compatible')}><option value="external">外部接口</option><option value="local">本地接口</option></select></label>
 <label className="field">接口协议<select value={connection.kind} onChange={e=>switchProtocol(e.target.value as ConnectionKind)}>{connectionKinds.filter(k=>k==='grsai'?typeof editing==='number'&&modelConnection(store.models.find(m=>m.id===editing)||{provider:''})?.kind==='grsai':connectionScope({kind:k})===connectionScope(connection)).map(k=><option key={k} value={k}>{connectionLabels[k]}</option>)}</select></label>
 {connection.kind==='grsai'?<><label className="field">Grsai 节点<select value={connection.region||'domestic'} onChange={e=>setConnection({...connection,region:e.target.value as GrsaiRegion})}><option value="domestic">国内节点</option><option value="global">全球节点</option></select></label>
 <label className="field">连接通道<select value={connection.transport||'direct'} onChange={e=>setConnection({...connection,transport:e.target.value as 'direct'|'proxy',endpoint:'/api/grsai'})}><option value="direct">浏览器直连</option><option value="proxy">服务端代理</option></select></label>
 {connection.transport==='proxy'&&<label className="field">代理地址<input required value={connection.endpoint||''} onChange={e=>setConnection({...connection,endpoint:e.target.value})} placeholder="https://服务域名/api/grsai"/><small className="muted">静态站点须填写已部署的可信代理地址。</small></label>}</>:
 <label className="field">{connection.kind==='ollama'?'Ollama 服务地址':'接口基础地址'}<input required type="url" value={connection.endpoint||''} placeholder={connection.kind==='ollama'?'http://localhost:11434':isLocalConnection(connection)?'http://localhost:8000/v1':'https://api.example.com/v1'} onChange={e=>setConnection({...connection,endpoint:e.target.value})}/><small className="muted">{connection.kind==='ollama'?'自动请求 /api/chat。':connection.kind==='anthropic'?'自动追加 /messages。':connection.kind==='gemini'?'填写版本基础地址，自动追加模型路径。':'自动追加 /chat/completions。'}{isLocalConnection(connection)?' 使用本机或内网地址。':' 外部地址须使用 HTTPS。'}</small></label>}
 {connection.kind!=='grsai'&&!!connection.endpoint&&!validConnection(connection)&&<p role="alert">请填写有效的{isLocalConnection(connection)?'本机或内网':'HTTPS'}基础地址。地址不能包含密钥、查询参数或完整请求路径。</p>}
 </>}
 <p className="muted">配置仅保存连接信息，密钥在调用时临时填写。浏览器调用需要服务允许跨域访问。</p>
 {result&&<p role="alert">{result}</p>}
 {reviewUpdate&&<div role="alert"><p>修改将影响以下引用，连接地址变更后请求会发送到新地址。</p><ul>{updateRefs.map((ref,i)=><li key={i}>{ref}</li>)}</ul></div>}</div>
 <div className="modal-actions">{reviewUpdate?<><button type="button" onClick={()=>setReviewUpdate(false)}>返回修改</button><button className="primary" type="button" onClick={()=>save(true)}>确认修改</button></>:<><button type="button" onClick={dismiss}>取消</button><button className="primary" type="submit">保存模型</button></>}</div>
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
