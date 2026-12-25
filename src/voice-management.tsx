import {useEffect,useRef,useState} from 'react';
import {Mic,Plus,Volume2,Trash2,ShieldCheck,Pencil,AudioLines,Play,Pause,Check,Search,X,ChevronRight} from 'lucide-react';
import {invalidateVoiceSelection} from './avatar-voice-client';
import type {Model} from './identity';
import {providers} from './provider-catalog';
import {providerCall} from './provider-storage';
import {mediaModelAvailable} from './media-billing';
import {modelVoiceOptions,type VoiceOption} from './voice-catalog';
import './voice-management.css';

type Preset={id:string;providerId:string;name:string;description:string;enabled:boolean};
type Config={provider:'elevenlabs'|'gateway'|'model';endpoint:string;modelRef?:{id:number;provider:string;name:string};enabled:boolean;cloneEnabled:boolean;
 clonePoints:string;previewPoints:string;presets:Preset[];revision:number;hasKey:boolean;updated:string;actor:string};
type History={revision:number;actor:string;updated:string};
type Draft=Omit<Config,'revision'|'hasKey'|'updated'|'actor'>;
const initial=():Draft=>({provider:'model',endpoint:'',enabled:false,cloneEnabled:false,clonePoints:'0',previewPoints:'0',presets:[]});
const supportsClone=(provider:Draft['provider'],name?:string)=>provider!=='model'||name==='qwen-audio-3.1-tts-flash';
const draftOf=(c:Config|null):Draft=>c?{provider:c.provider,endpoint:c.endpoint,...(c.modelRef?{modelRef:c.modelRef}:{}),enabled:c.enabled,cloneEnabled:c.cloneEnabled,
 clonePoints:c.clonePoints,previewPoints:c.previewPoints,presets:structuredClone(c.presets)}:initial();
const endpoint=import.meta.env.VITE_VOICE_MANAGEMENT_URL||'/api/voice-management';
function VoiceWaveform({id}:{id:string}){
 const seed=[...id].reduce((n,c)=>(n*31+c.charCodeAt(0))>>>0,17);
 return <svg className="voice-waveform" viewBox="0 0 320 64" preserveAspectRatio="none" aria-hidden="true">
  {Array.from({length:64},(_,i)=>{
   const envelope=Math.sin(Math.PI*(i+1)/65);
   const variation=(Math.sin(i*1.71+seed%97)*.5+.5)*.62+(Math.sin(i*.43+seed%31)*.5+.5)*.38;
   const height=3+envelope*variation*53;
   return <line key={i} x1={i*5+2} x2={i*5+2} y1={32-height/2} y2={32+height/2} stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity={.38+envelope*.6}/>;
  })}
 </svg>;
}
async function call<T>(body?:unknown,signal?:AbortSignal):Promise<T>{
 if(import.meta.env.VITE_STATIC_PREVIEW==='true'&&!import.meta.env.VITE_VOICE_MANAGEMENT_URL)throw Error('静态站点尚未接入声音管理服务，请部署服务端网关。');
 let r:Response;try{r=await fetch(endpoint,{method:body?'POST':'GET',credentials:'include',cache:'no-store',
  headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,
  signal:signal?AbortSignal.any([signal,AbortSignal.timeout(105000)]):AbortSignal.timeout(105000)})}catch{throw Error('无法连接声音管理服务。')}
 let data;try{data=await r.json()}catch{throw Error('声音管理服务响应无效，请检查部署。')}
 if(!r.ok)throw Object.assign(Error(data.error||'声音管理服务暂不可用。'),{status:r.status});return data as T;
}
export async function getAdminVoicePresets(signal?:AbortSignal){
 const r=await call<{config:Config|null}> (undefined,signal);
 return {enabled:!!r.config?.enabled,presets:(r.config?.presets||[]).filter(p=>p.enabled).map(({id,name,description})=>({id,name,description}))};
}
export function VoiceManagement({leaveGuard,models,owner}:{leaveGuard:{current:(()=>boolean)|null};models:Model[];owner:string}){
 const [config,setConfig]=useState<Config|null>(null),[draft,setDraft]=useState<Draft>(initial),[history,setHistory]=useState<History[]>([]);
 const [key,setKey]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[connected,setConnected]=useState(false);
 const [privateCount,setPrivateCount]=useState(0),[reloadNeeded,setReloadNeeded]=useState(false);
 const [testId,setTestId]=useState(''),[audio,setAudio]=useState('');const audioRef=useRef('');
 const [playingId,setPlayingId]=useState(''),[loadingPreview,setLoadingPreview]=useState(''),[previewUrl,setPreviewUrl]=useState('');
 const previewAudio=useRef<HTMLAudioElement>(null),previewAbort=useRef<AbortController|null>(null),previewObject=useRef('');
 function stopPreview(){previewAbort.current?.abort();previewAbort.current=null;previewAudio.current?.pause();
  if(previewObject.current)URL.revokeObjectURL(previewObject.current);previewObject.current='';setPreviewUrl('');setPlayingId('');setLoadingPreview('')}
 useEffect(()=>()=>{previewAbort.current?.abort();if(previewObject.current)URL.revokeObjectURL(previewObject.current)},[]);
 async function previewPreset(p:Preset){
  if(playingId===p.id||loadingPreview===p.id){stopPreview();return}
  if(!config||busy)return;
  stopPreview();setError('');setNotice('');
  if(!window.confirm('试听会调用语音供应商，可能产生费用。管理端不扣账户积分。继续试听？'))return;
  const abort=new AbortController();previewAbort.current=abort;setLoadingPreview(p.id);
  try{
   const r=await call<{mime:string;audioBase64:string}>(p.enabled?{action:'test',id:p.id}:
    {action:'test-draft',id:p.id,config:draftOf(config),key:''},abort.signal);
   if(abort.signal.aborted)return;
   const bytes=Uint8Array.from(atob(r.audioBase64),c=>c.charCodeAt(0));
   previewObject.current=URL.createObjectURL(new Blob([bytes],{type:r.mime}));setPreviewUrl(previewObject.current);setPlayingId(p.id);
  }catch(e){if(!abort.signal.aborted)setError(e instanceof Error?e.message:'试听失败，请重试。')}
  finally{if(previewAbort.current===abort){previewAbort.current=null;setLoadingPreview('')}}
 }
 useEffect(()=>{if(previewUrl&&previewAudio.current){void previewAudio.current.play().catch(()=>{/* Controls allow manual playback when autoplay is blocked. */})}},[previewUrl]);
 const [editingId,setEditingId]=useState('');
 const [tab,setTab]=useState<'voices'|'channel'|'confirm'>('channel');
 const [search,setSearch]=useState('');
 const [tested,setTested]=useState('');
 const [modalOpen,setModalOpen]=useState(false);
 const [manualVoice,setManualVoice]=useState(false);
 const dialogRef=useRef<HTMLDialogElement>(null),baseline=useRef(''),returnFocus=useRef<HTMLElement|null>(null);
 const [available,setAvailable]=useState<{providerId:string;name:string;description:string}[]>([]);
 useEffect(()=>{setAvailable([])},[draft.provider,draft.endpoint]);
 const [savedProviders,setSavedProviders]=useState<string[]>([]),[providerStatus,setProviderStatus]=useState<'loading'|'ready'|'error'>('loading');
 useEffect(()=>{let active=true;providerCall<{saved:{name:string}[]}>(owner,'status').then(r=>{
  if(active){setSavedProviders(r.saved.map(p=>p.name));setProviderStatus('ready')}
 }).catch(()=>{if(active)setProviderStatus('error')});return()=>{active=false}},[owner]);
 const speechModels=models.filter(m=>mediaModelAvailable(m,'speech-synthesis')&&['openai-speech','qwen-audio-tts'].includes(m.mediaBilling?.protocol||'')&&
  providers.some(p=>p.name===m.provider&&p.kind==='cloud-compatible'&&p.endpoint===m.mediaBilling?.endpoint.replace(/\/+$/,'')&&savedProviders.includes(p.name)));
 function optionsFor(model:Model|undefined):VoiceOption[]{
  if(!model)return [];
  const options=modelVoiceOptions(model.name,model.provider);
  const defaultId=model.mediaBilling?.voice;
  if(defaultId){
   const index=options.findIndex(v=>v.id===defaultId);
   const preferred=index>=0?options.splice(index,1)[0]:{id:defaultId,name:'模型默认音色',description:''};
   options.unshift(preferred);
  }
  return options;
 }
 const currentModel=speechModels.find(m=>m.id===draft.modelRef?.id);
 const voiceOptions=draft.provider==='model'?optionsFor(currentModel):sameChannelCatalog();
 function sameChannelCatalog():VoiceOption[]{
  return available.map(v=>({id:v.providerId,name:v.name,description:v.description}));
 }
 const existingVoice=!!selectedPresetFromConfig();
 function selectedPresetFromConfig(){return config?.presets.find(p=>p.id===editingId)}
 function firstUnused(options:VoiceOption[],presets:Preset[],id:string){
  return options.find(v=>!presets.some(p=>p.id!==id&&p.providerId===v.id));
 }
 function selectModel(value:string){
  const ref=value?JSON.parse(value) as NonNullable<Draft['modelRef']>:undefined;
  const options=optionsFor(speechModels.find(m=>m.id===ref?.id));
  const voice=firstUnused(options,draft.presets,editingId);
  const oldName=optionsFor(currentModel).find(v=>v.id===selected?.providerId)?.name;
  patch({modelRef:ref,cloneEnabled:!!ref&&supportsClone('model',ref.name),clonePoints:'0',presets:draft.presets.map(p=>p.id===editingId&&!existingVoice?
   {...p,providerId:voice?.id||'',name:!p.name||p.name===oldName?voice?.name||'':p.name}:p)});
  setManualVoice(!options.length);
  setKey('');
 }
 const dirty=JSON.stringify(draft)!==JSON.stringify(draftOf(config))||!!key;
 const clearAudio=()=>{if(audioRef.current)URL.revokeObjectURL(audioRef.current);audioRef.current='';setAudio('')};
 const apply=(r:{config:Config|null;history?:History[]})=>{setConfig(r.config);setDraft(draftOf(r.config));setKey('');if(r.history)setHistory(r.history);setTestId(r.config?.presets.find(p=>p.enabled)?.id||'')};
 async function load(){setLoading(true);setConnected(false);setError('');setReloadNeeded(false);try{const r=await call<{config:Config|null;history:History[];privateCount:number}>();apply(r);setPrivateCount(r.privateCount||0);setAvailable([]);setConnected(true)}catch(e){setError(e instanceof Error?e.message:'加载失败。');setReloadNeeded(true)}finally{setLoading(false)}}
 useEffect(()=>{void load();return()=>{if(audioRef.current)URL.revokeObjectURL(audioRef.current)}},[]);
 useEffect(()=>{leaveGuard.current=()=>{if(busy)return false;return !dirty||window.confirm('离开并放弃未保存的声音配置？')};
  return()=>{leaveGuard.current=null}},[dirty,busy,leaveGuard]);
 useEffect(()=>{if(!dirty&&!busy)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[dirty,busy]);
 const patch=(p:Partial<Draft>)=>{setDraft(d=>({...d,...p}));setNotice('')};
 const updatePreset=(id:string,p:Partial<Preset>)=>patch({presets:draft.presets.map(x=>x.id===id?{...x,...p}:x)});
 const selected=draft.presets.find(p=>p.id===editingId);
 function openVoice(id?:string){
  stopPreview();
  returnFocus.current=document.activeElement as HTMLElement;
  const next=draftOf(config),newId=id||crypto.randomUUID();
  if(!id){
   next.presets.push({id:newId,name:'',providerId:'',description:'',enabled:true});
   if(!config){next.enabled=true;const m=[...speechModels].sort((a,b)=>a.id-b.id)[0];
    if(m)next.modelRef={id:m.id,provider:m.provider,name:m.name}}
  }
  if(!id&&next.provider==='model'){
   const options=optionsFor(speechModels.find(m=>m.id===next.modelRef?.id));
   const voice=firstUnused(options,next.presets,newId);
   if(voice)Object.assign(next.presets.find(p=>p.id===newId)!,{providerId:voice.id,name:voice.name});
  }
  next.cloneEnabled=supportsClone(next.provider,next.modelRef?.name)&&
   (next.provider!=='model'||!!next.modelRef);
  if(next.provider==='model')next.clonePoints='0';
  const current=next.presets.find(p=>p.id===newId)!;
  const options=next.provider==='model'?optionsFor(speechModels.find(m=>m.id===next.modelRef?.id)):[];
  setManualVoice(!options.length||!!id&&!options.some(v=>v.id===current.providerId));
  baseline.current=JSON.stringify(next);setDraft(next);setKey('');setEditingId(newId);setTestId(newId);
  setTab('channel');setError('');setNotice('');setModalOpen(true);
 }
 function finishModal(){
  setModalOpen(false);setEditingId('');setKey('');clearAudio();setTested('');
  requestAnimationFrame(()=>returnFocus.current?.focus());
 }
 function closeModal(){
  if(busy)return;
  if((JSON.stringify(draft)!==baseline.current||key)&&!window.confirm('放弃本次未保存的修改？'))return;
  setDraft(draftOf(config));setError('');setNotice('');finishModal();
 }
 useEffect(()=>{
  if(modalOpen&&!dialogRef.current?.open)dialogRef.current?.showModal();
 },[modalOpen]);
 async function removeVoice(){
  if(!config||!editingId||!window.confirm('移除此音色？保存后已选择该音色的分身可能无法继续使用。'))return;
  const next=draftOf(config);next.presets=next.presets.filter(p=>p.id!==editingId);
  if(!next.presets.some(p=>p.enabled)&&!next.cloneEnabled)next.enabled=false;
  setBusy(true);setError('');
  try{
   apply(await call<{config:Config;history:History[]}>({action:'save',config:next,key:'',revision:config.revision}));
   invalidateVoiceSelection();finishModal();setNotice('音色已移除。');
  }catch(e){setError(e instanceof Error?e.message:'移除失败。')}
  finally{setBusy(false)}
 }
 const sameChannel=config?.provider===draft.provider&&(draft.provider==='model'?JSON.stringify(config?.modelRef)===JSON.stringify(draft.modelRef):
  draft.provider==='elevenlabs'||config?.endpoint===draft.endpoint.trim().replace(/\/+$/,''));
 const oldChannelEntries=!!config&&!sameChannel&&draft.presets.some(p=>config.presets.some(old=>old.id===p.id));
 async function save(){
  setError('');setNotice('');setReloadNeeded(false);
  if(draft.provider==='model'&&!speechModels.some(m=>m.provider===draft.modelRef?.provider&&m.name===draft.modelRef?.name)){setError('请选择已启用且已在服务端保存密钥的语音合成模型。');return}
  if(draft.provider!=='model'&&!sameChannel&&!key.trim()){setError('新渠道需要填写 API Key。');return}
  if(oldChannelEntries){setError('切换渠道后请先移除旧渠道音色，再添加新渠道音色。');return}
  if(![...(draft.provider==='model'?[]:[draft.previewPoints])].every(v=>/^\d{1,5}(?:\.\d{1,4})?$/.test(v)&&+v>0)){setError('请填写大于 0 且最多 4 位小数的积分费率。');return}
  if(draft.presets.some(p=>!p.name.trim()||!p.providerId.trim())){setError('请填写每个预制音色的名称和渠道音色 ID。');return}
  if(new Set(draft.presets.map(p=>p.providerId.trim())).size!==draft.presets.length){setError('渠道音色 ID 不能重复。');return}
  if(draft.enabled&&!draft.presets.some(p=>p.enabled)){setError('请至少启用一个音色。');return}
  if(draft.enabled&&dirty&&tested!==previewFingerprint){setError('请先完成当前配置的音色试听。');setTab('channel');return}
  const rotate=privateCount>0&&!!key.trim();
  if(rotate&&!window.confirm('已有私人音色。请确认新密钥属于同一渠道账户，否则已有音色可能无法使用。继续保存？'))return;
  setBusy(true);try{apply(await call<{config:Config;history:History[]}>({action:'save',config:draft,key,revision:config?.revision||0,confirmKeyRotation:rotate}));invalidateVoiceSelection();setAvailable([]);finishModal();setNotice('声音库配置已保存，师生端将读取最新开放范围。')}
  catch(e){setError(e instanceof Error?e.message:'保存失败。');setReloadNeeded(!(e instanceof Error)||!('status' in e)||e.status===409||Number(e.status)>=500)}finally{setBusy(false)}
 }
 async function loadAvailable(){
  setBusy(true);setError('');setNotice('');try{const r=await call<{voices:typeof available}>({action:'catalog'});
   setAvailable(r.voices);
   const v=firstUnused(r.voices.map(x=>({id:x.providerId,name:x.name,description:x.description})),draft.presets,editingId);
   if(v&&selected&&!existingVoice){setManualVoice(false);updatePreset(selected.id,{providerId:v.id,name:selected.name||v.name,description:selected.description||v.description})}
   if(!r.voices.length)setNotice('渠道暂无可导入的官方音色。');
  }
  catch(e){setError(e instanceof Error?e.message:'获取渠道音色失败。')}finally{setBusy(false)}
 }
 const previewFingerprint=JSON.stringify([draft.provider,draft.endpoint,draft.modelRef,selected?.providerId,key,testId]);
 useEffect(()=>{
  if(!draft.presets.some(p=>p.id===testId))setTestId(draft.presets.find(p=>p.enabled)?.id||draft.presets[0]?.id||'');
 },[draft.presets,testId]);
 useEffect(()=>{setTested('');if(audioRef.current)URL.revokeObjectURL(audioRef.current);audioRef.current='';setAudio('')},[previewFingerprint]);
 async function test(){if(!testId||!window.confirm('试听会调用供应商，可能产生费用。管理端不扣账户积分。继续测试？'))return;
  setBusy(true);setError('');setNotice('');clearAudio();try{const r=await call<{mime:string;audioBase64:string}>({action:'test-draft',id:testId,config:draft,key});
   const bytes=Uint8Array.from(atob(r.audioBase64),c=>c.charCodeAt(0));audioRef.current=URL.createObjectURL(new Blob([bytes],{type:r.mime}));setAudio(audioRef.current);setTested(previewFingerprint);setNotice('试听生成成功。')}
  catch(e){setError(e instanceof Error?e.message:'测试失败。')}finally{setBusy(false)}}
 function navigate(next:'voices'|'channel'|'confirm'){
  if(busy)return;
  const order=['channel','voices','confirm'];
  if(order.indexOf(next)>0&&(!selected?.providerId.trim()||draft.provider==='model'&&!draft.modelRef||
    draft.provider==='gateway'&&!draft.endpoint.trim()||draft.provider!=='model'&&!sameChannel&&!key.trim())){
   setError('请先完成渠道和音色 ID 配置。');setTab('channel');return;
  }
  if(order.indexOf(next)>0&&oldChannelEntries){setError('当前音色库共用已保存渠道，请选择原渠道。');setTab('channel');return}
  if(order.indexOf(next)>0&&tested!==previewFingerprint){setError('请先生成当前音色的试听。');setTab('channel');return}
  if(next==='confirm'&&!selected?.name.trim()){setError('请填写音色名称。');setTab('voices');return}
  setError('');setNotice('');setTab(next);
 }
 return <div className="voice-admin">
  <div className="voice-admin-intro"><h1>声音库管理</h1><p>管理官方音色及其服务渠道。</p></div>
  <div className="voice-admin-head"><span className={'voice-admin-status '+(config?.enabled?'on':'')}>{config?.enabled?'官方音色已开放':'官方音色未开放'}</span>
   {connected&&<button disabled={busy||loading||modalOpen} onClick={()=>void load()}>刷新配置</button>}</div>
  {loading&&<p role="status">正在加载配置…</p>}
  {!modalOpen&&error&&<div role="alert" className="voice-notice">{error} {reloadNeeded&&<button onClick={()=>void load()}>重新加载</button>}</div>}
  {!modalOpen&&notice&&<p role="status" className="voice-notice">{notice}</p>}
  {!loading&&connected&&<>
   <section className="voice-admin-card voice-library">
    <div className="voice-admin-row"><div className="voice-section-title"><span className="voice-section-icon"><Volume2 size={19}/></span><div><h2>官方音色 <span className="voice-count">{config?.presets.length||0}</span></h2><p>试听、编辑和管理平台开放的音色。</p></div></div>
     <div className="voice-library-tools">{!!config?.presets.length&&<label className="voice-search"><Search size={16}/><input aria-label="搜索音色" placeholder="搜索名称或音色 ID" value={search} onChange={e=>setSearch(e.target.value)}/></label>}
     <button className="primary" disabled={busy||(config?.presets.length||0)>=100} onClick={()=>openVoice()}><Plus size={16}/> 添加音色</button></div></div>
    {!config?.presets.length&&<div className="voice-library-empty"><span className="voice-wave"><AudioLines size={20}/></span><strong>暂无官方音色</strong><p>添加音色后，可在弹窗内配置渠道并试听。</p></div>}
    <div className="voice-preset-grid">{config?.presets.filter(p=>(p.name+' '+p.providerId).toLowerCase().includes(search.toLowerCase())).map(p=>
     <article className="voice-admin-preset" key={p.id}><div className="voice-preset-top"><VoiceWaveform id={p.id}/><span className={'voice-preset-state '+(p.enabled?'on':'')}>{p.enabled?'已启用':'已停用'}</span></div>
      <div className="voice-preset-content"><strong>{p.name}</strong><span className="voice-preset-id" title={p.providerId}>{p.providerId}</span><p className="voice-preset-description">{p.description||'暂无音色说明'}</p></div>
      <div className="voice-preset-actions"><button className="voice-preview-button" disabled={busy} onClick={()=>void previewPreset(p)}>
       {loadingPreview===p.id?'取消生成':playingId===p.id?<><Pause size={15}/> 停止</>:<><Play size={15}/> 试听</>}</button>
       <button className="voice-edit-button" onClick={()=>openVoice(p.id)}><Pencil size={14}/> 编辑</button></div>
      {playingId===p.id&&previewUrl&&<audio ref={previewAudio} className="voice-card-audio" controls src={previewUrl} onEnded={stopPreview}/>}</article>)}</div>
    {!!config?.presets.length&&!config.presets.some(p=>(p.name+' '+p.providerId).toLowerCase().includes(search.toLowerCase()))&&<p className="voice-empty">没有匹配的音色。</p>}
   </section>
   {!!history.length&&<details className="voice-admin-card"><summary>配置变更记录</summary>{history.map(h=><p key={h.revision}>版本 {h.revision} · {h.actor} · {new Date(h.updated).toLocaleString('zh-CN')}</p>)}</details>}
  </>}
  {modalOpen&&<dialog ref={dialogRef} className="voice-dialog" aria-labelledby="voice-dialog-title" onCancel={e=>{e.preventDefault();closeModal()}}>
   <div className="voice-dialog-shell">
    <div className="voice-dialog-header"><div className="voice-section-title"><span className="voice-section-icon"><AudioLines size={20}/></span><div><h2 id="voice-dialog-title">{config?.presets.some(p=>p.id===editingId)?'编辑音色':'添加音色'}</h2><p>完成配置与试听后保存到声音库。</p></div></div>
     <button className="voice-close" aria-label="关闭弹窗" disabled={busy} onClick={closeModal}><X size={19}/></button></div>
    <div className="voice-tabs" aria-label="音色配置步骤">
     {([['channel','渠道与试听'],['voices','基本信息'],['confirm','确认保存']] as const).map(([id,label],i)=>
      <button key={id} className={tab===id?'current':''} aria-current={tab===id?'step':undefined} disabled={busy} onClick={()=>navigate(id)}><span>{String(i+1).padStart(2,'0')}</span>{label}</button>)}
    </div>
    <div className="voice-dialog-body">
     {error&&<p role="alert" className="voice-notice">{error}</p>}
     {notice&&<p role="status" className="voice-notice">{notice}</p>}
     {tab==='voices'&&selected&&<div className="voice-dialog-fields">
      <div className="voice-dialog-section"><h3>音色信息</h3><p>为音色设置易于识别的名称。</p></div>
      <label className="field">音色名称<input autoFocus maxLength={80} value={selected.name} onChange={e=>updatePreset(selected.id,{name:e.target.value})} placeholder="例如：清爽女生"/></label>
      <label className="field">音色说明 <small>选填</small><textarea maxLength={300} value={selected.description} onChange={e=>updatePreset(selected.id,{description:e.target.value})} placeholder="例如：清晰自然，适合课程讲解" rows={3}/></label>
      <label className="voice-admin-check"><input type="checkbox" checked={selected.enabled} onChange={e=>updatePreset(selected.id,{enabled:e.target.checked})}/> 开放此音色</label>
     </div>}
     {tab==='channel'&&selected&&<div className="voice-channel-layout">
      <div className="voice-channel-fields voice-dialog-fields">
      <div className="voice-dialog-section"><h3>服务渠道</h3><p>使用模型管理中的语音模型，或配置独立渠道。</p></div>
      {!!config?.presets.length&&<p className="voice-notice">当前声音库共用一个渠道。更换渠道会影响已有音色。</p>}
      <fieldset disabled={busy} className="voice-admin-fields">
       <label className="field">声音服务渠道<select value={draft.provider} disabled={!!config&&privateCount>0} onChange={e=>{const provider=e.target.value as Draft['provider'];patch({provider,endpoint:'',modelRef:undefined,cloneEnabled:provider!=='model',clonePoints:'0',previewPoints:provider==='model'?'0':'',presets:draft.presets.map(p=>p.id===editingId&&!existingVoice?{...p,providerId:''}:p)});setKey('');setManualVoice(true)}}><option value="model">模型管理中的语音模型</option><option value="elevenlabs">ElevenLabs</option><option value="gateway">兼容声音网关</option></select></label>
       {draft.provider==='model'&&<label className="field">语音合成模型<select value={draft.modelRef?JSON.stringify(draft.modelRef):''} onChange={e=>selectModel(e.target.value)}><option value="">选择已启用的语音模型</option>{speechModels.map(m=><option key={m.id} value={JSON.stringify({id:m.id,provider:m.provider,name:m.name})}>{m.name} · {m.provider}</option>)}</select></label>}
       {draft.provider==='gateway'&&<label className="field">网关基础地址<input value={draft.endpoint} onChange={e=>{patch({endpoint:e.target.value});setKey('')}} placeholder="https://voice.example.com"/></label>}
       {draft.provider!=='model'&&<label className="field">渠道 API Key<input type="password" autoComplete="new-password" value={key} onChange={e=>setKey(e.target.value)} placeholder={sameChannel&&config?.hasKey?'已配置，留空保留':'请输入渠道密钥'}/></label>}
       {draft.provider!=='model'&&<label className="field">语音试听费率 / 次<input inputMode="decimal" value={draft.previewPoints} onChange={e=>patch({previewPoints:e.target.value})} placeholder="积分"/></label>}
       {voiceOptions.length>0&&!manualVoice?<label className="field voice-id-field">渠道音色 ID
        <select value={selected.providerId} disabled={existingVoice} onChange={e=>{
         const v=voiceOptions.find(x=>x.id===e.target.value);
         const previous=voiceOptions.find(x=>x.id===selected.providerId);
         if(v)updatePreset(selected.id,{providerId:v.id,name:!selected.name||selected.name===previous?.name?v.name:selected.name,
          description:!selected.description||selected.description===previous?.description?v.description:selected.description});
        }}>
         <option value="">选择渠道音色</option>
         {voiceOptions.map(v=><option key={v.id} value={v.id} disabled={draft.presets.some(p=>p.id!==selected.id&&p.providerId===v.id)}>
          {v.name} · {v.id}{draft.presets.some(p=>p.id!==selected.id&&p.providerId===v.id)?'（已加入）':''}
         </option>)}
        </select></label>:
        <label className="field voice-id-field">渠道音色 ID<input value={selected.providerId} readOnly={existingVoice} maxLength={120} onChange={e=>updatePreset(selected.id,{providerId:e.target.value})} placeholder="填写供应商提供的音色 ID"/></label>}
      </fieldset>
      {!!voiceOptions.length&&!existingVoice&&<button type="button" className="voice-text-action" onClick={()=>{
       if(manualVoice){const v=firstUnused(voiceOptions,draft.presets,selected.id);updatePreset(selected.id,{providerId:v?.id||''})}
       setManualVoice(!manualVoice);
      }}>{manualVoice?'从音色目录选择':'手动输入 ID'}</button>}
      {voiceOptions.length>0&&!manualVoice&&<p className="voice-field-help">{voiceOptions.find(v=>v.id===selected.providerId)?.description||'选择音色后即可试听。'}</p>}
      <label className="voice-admin-check"><input type="checkbox" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/> 开放官方音色</label>
      {draft.provider==='model'&&<p>{providerStatus==='error'?'无法读取供应商配置。':!speechModels.length?'暂无可用语音模型，请先在模型管理配置。':'密钥与积分费率自动复用模型管理配置。'}</p>}
      {oldChannelEntries&&<p className="voice-notice">当前选择与已保存渠道不同。请使用原渠道，以免影响已有音色。</p>}
      {draft.provider!=='model'&&sameChannel&&config&&!config.presets.some(p=>p.id===selected.id)&&<div className="voice-import">
       <button onClick={()=>void loadAvailable()} disabled={busy}>获取渠道音色</button>
      </div>}
      {supportsClone(draft.provider,draft.modelRef?.name)&&<p className="voice-field-help">师生默认可创建私人音色，录音需本人授权。{draft.provider==='model'?'创建费用由平台承担，合成按模型 Token 费率结算。':''}</p>}
      </div>
      <div className="voice-audition"><div className="voice-dialog-section"><h3>音色试听</h3><p>试听将调用供应商，可能产生费用。</p></div>
       <div className="voice-audition-selection"><AudioLines size={18}/><span>{voiceOptions.find(v=>v.id===selected.providerId)?.name||selected.providerId||'请先选择音色'}</span></div>
       <button className="primary" disabled={busy||!selected.providerId||draft.provider==='model'&&!draft.modelRef||
        draft.provider==='gateway'&&!draft.endpoint.trim()||draft.provider!=='model'&&!sameChannel&&!key.trim()||oldChannelEntries} onClick={()=>void test()}><Play size={15}/> {busy?'生成中…':audio?'重新生成':'生成试听'}</button>
       {audio&&<audio controls src={audio}/>}</div>
     </div>}
     {tab==='confirm'&&<div className="voice-dialog-fields">
      <div className="voice-dialog-section"><h3>确认音色配置</h3><p>保存后更新声音库。</p></div>
      <dl className="voice-review"><div><dt>音色名称</dt><dd>{selected?.name||'—'}</dd></div>
       <div><dt>音色 ID</dt><dd>{selected?.providerId||'—'}</dd></div>
       <div><dt>服务渠道</dt><dd>{draft.modelRef?.name|| (draft.provider==='elevenlabs'?'ElevenLabs':'兼容声音网关')}</dd></div>
       <div><dt>开放状态</dt><dd>{selected?.enabled?'开放':'停用'}</dd></div>
       <div><dt>试听状态</dt><dd>{tested===previewFingerprint?'已完成':'未试听'}</dd></div></dl>
     </div>}
    </div>
    <div className="voice-dialog-footer">
     {config?.presets.some(p=>p.id===editingId)&&<button className="voice-delete" disabled={busy} onClick={()=>void removeVoice()}><Trash2 size={15}/> 移除</button>}
     <span className="voice-footer-spacer"/>
     <button disabled={busy} onClick={closeModal}>取消</button>
     {tab==='channel'&&<button className="primary" disabled={busy||tested!==previewFingerprint} onClick={()=>navigate('voices')}>填写基本信息 <ChevronRight size={16}/></button>}
     {tab==='voices'&&<><button onClick={()=>navigate('channel')}>上一步</button><button className="primary" onClick={()=>navigate('confirm')}>确认配置 <ChevronRight size={16}/></button></>}
     {tab==='confirm'&&<><button onClick={()=>navigate('voices')}>上一步</button><button className="primary" disabled={busy||!dirty||reloadNeeded} onClick={()=>void save()}>{busy?'保存中…':'保存音色'}</button></>}
    </div>
   </div>
  </dialog>}
 </div>;
}
