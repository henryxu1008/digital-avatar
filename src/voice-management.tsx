import {useEffect,useRef,useState} from 'react';
import {Mic,Plus,Volume2,Trash2,ShieldCheck} from 'lucide-react';
import {invalidateVoiceSelection} from './avatar-voice-client';
import './voice-management.css';

type Preset={id:string;providerId:string;name:string;description:string;enabled:boolean};
type Config={provider:'elevenlabs'|'gateway';endpoint:string;enabled:boolean;cloneEnabled:boolean;
 clonePoints:string;previewPoints:string;presets:Preset[];revision:number;hasKey:boolean;updated:string;actor:string};
type History={revision:number;actor:string;updated:string};
type Draft=Omit<Config,'revision'|'hasKey'|'updated'|'actor'>;
const initial=():Draft=>({provider:'elevenlabs',endpoint:'',enabled:false,cloneEnabled:true,clonePoints:'',previewPoints:'',presets:[]});
const draftOf=(c:Config|null):Draft=>c?{provider:c.provider,endpoint:c.endpoint,enabled:c.enabled,cloneEnabled:c.cloneEnabled,
 clonePoints:c.clonePoints,previewPoints:c.previewPoints,presets:structuredClone(c.presets)}:initial();
const endpoint=import.meta.env.VITE_VOICE_MANAGEMENT_URL||'/api/voice-management';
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
export function VoiceManagement({leaveGuard}:{leaveGuard:{current:(()=>boolean)|null}}){
 const [config,setConfig]=useState<Config|null>(null),[draft,setDraft]=useState<Draft>(initial),[history,setHistory]=useState<History[]>([]);
 const [key,setKey]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[connected,setConnected]=useState(false);
 const [privateCount,setPrivateCount]=useState(0),[reloadNeeded,setReloadNeeded]=useState(false);
 const [testId,setTestId]=useState(''),[audio,setAudio]=useState('');const audioRef=useRef('');
 const [available,setAvailable]=useState<{providerId:string;name:string;description:string}[]>([]),[availableId,setAvailableId]=useState('');
 const dirty=JSON.stringify(draft)!==JSON.stringify(draftOf(config))||!!key;
 const clearAudio=()=>{if(audioRef.current)URL.revokeObjectURL(audioRef.current);audioRef.current='';setAudio('')};
 const apply=(r:{config:Config|null;history?:History[]})=>{setConfig(r.config);setDraft(draftOf(r.config));setKey('');if(r.history)setHistory(r.history);setTestId(r.config?.presets.find(p=>p.enabled)?.id||'')};
 async function load(){setLoading(true);setConnected(false);setError('');setReloadNeeded(false);try{const r=await call<{config:Config|null;history:History[];privateCount:number}>();apply(r);setPrivateCount(r.privateCount||0);setAvailable([]);setAvailableId('');setConnected(true)}catch(e){setError(e instanceof Error?e.message:'加载失败。');setReloadNeeded(true)}finally{setLoading(false)}}
 useEffect(()=>{void load();return()=>{if(audioRef.current)URL.revokeObjectURL(audioRef.current)}},[]);
 useEffect(()=>{leaveGuard.current=()=>{if(busy)return false;return !dirty||window.confirm('离开并放弃未保存的声音配置？')};
  return()=>{leaveGuard.current=null}},[dirty,busy,leaveGuard]);
 useEffect(()=>{if(!dirty&&!busy)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[dirty,busy]);
 const patch=(p:Partial<Draft>)=>{setDraft(d=>({...d,...p}));setNotice('')};
 const updatePreset=(id:string,p:Partial<Preset>)=>patch({presets:draft.presets.map(x=>x.id===id?{...x,...p}:x)});
 const sameChannel=config?.provider===draft.provider&&(draft.provider==='elevenlabs'||config?.endpoint===draft.endpoint.trim().replace(/\/+$/,''));
 const oldChannelEntries=!!config&&!sameChannel&&draft.presets.some(p=>config.presets.some(old=>old.id===p.id));
 async function save(){
  setError('');setNotice('');setReloadNeeded(false);
  if(!sameChannel&&!key.trim()){setError('新渠道需要填写 API Key。');return}
  if(oldChannelEntries){setError('切换渠道后请先移除旧渠道音色，再添加新渠道音色。');return}
  if(![draft.clonePoints,draft.previewPoints].every(v=>/^\d{1,5}(?:\.\d{1,4})?$/.test(v)&&+v>0)){setError('请填写大于 0 且最多 4 位小数的积分费率。');return}
  if(draft.presets.some(p=>!p.name.trim()||!p.providerId.trim())){setError('请填写每个预制音色的名称和渠道音色 ID。');return}
  if(new Set(draft.presets.map(p=>p.providerId.trim())).size!==draft.presets.length){setError('渠道音色 ID 不能重复。');return}
  const rotate=privateCount>0&&!!key.trim();
  if(rotate&&!window.confirm('已有私人音色。请确认新密钥属于同一渠道账户，否则已有音色可能无法使用。继续保存？'))return;
  setBusy(true);try{apply(await call<{config:Config;history:History[]}>({action:'save',config:draft,key,revision:config?.revision||0,confirmKeyRotation:rotate}));invalidateVoiceSelection();clearAudio();setAvailable([]);setAvailableId('');setNotice('声音库配置已保存，师生端将读取最新开放范围。')}
  catch(e){setError(e instanceof Error?e.message:'保存失败。');setReloadNeeded(!(e instanceof Error)||!('status' in e)||e.status===409||Number(e.status)>=500)}finally{setBusy(false)}
 }
 async function loadAvailable(){
  setBusy(true);setError('');setNotice('');try{const r=await call<{voices:typeof available}>({action:'catalog'});
   setAvailable(r.voices);setAvailableId(r.voices[0]?.providerId||'');if(!r.voices.length)setNotice('渠道暂无可导入的官方音色。')}
  catch(e){setError(e instanceof Error?e.message:'获取渠道音色失败。')}finally{setBusy(false)}
 }
 async function test(){if(!testId||!window.confirm('将调用已保存的声音渠道，供应商可能收费。管理端不扣共享积分。继续测试？'))return;
  setBusy(true);setError('');setNotice('');clearAudio();try{const r=await call<{mime:string;audioBase64:string}>({action:'test',id:testId});
   const bytes=Uint8Array.from(atob(r.audioBase64),c=>c.charCodeAt(0));audioRef.current=URL.createObjectURL(new Blob([bytes],{type:r.mime}));setAudio(audioRef.current);setNotice('渠道测试成功，请播放试听。')}
  catch(e){setError(e instanceof Error?e.message:'测试失败。')}finally{setBusy(false)}}
 return <div className="voice-admin"><div className="heading voice-admin-intro"><h1>声音库管理</h1><p>配置平台声音渠道、官方预制音色及师生使用费率。</p></div><div className="voice-admin-head">
  <span className={'voice-admin-status '+(config?.enabled?'on':'')}>{config?.enabled?'服务已启用':'服务未启用'}</span>
  {connected&&<button disabled={busy||loading} onClick={()=>{if(!dirty||window.confirm('刷新将放弃未保存的修改，继续？')){clearAudio();void load()}}}>刷新配置</button>}</div>
  {loading&&<p role="status">正在加载配置…</p>}
  {error&&<div role="alert" className="voice-notice">{error} {reloadNeeded&&<button disabled={busy||loading} onClick={()=>{if(!dirty||window.confirm('重新加载会放弃当前修改，继续？'))void load()}}>重新加载</button>}</div>}
  {notice&&<p role="status" className="voice-notice">{notice}</p>}
  {!loading&&connected&&<><section className="voice-admin-card"><h2><ShieldCheck size={19}/> 渠道配置</h2><p>密钥仅在服务端加密保存，师生无法查看。</p>
   {privateCount>0&&<p className="voice-notice">已有 {privateCount} 个私人音色。渠道切换前需先由用户处理已有音色，更新密钥时请确认属于同一渠道账户。</p>}
   <fieldset disabled={busy} className="voice-admin-fields">
    <label className="field">声音服务渠道<select disabled={!!config&&privateCount>0} value={draft.provider} onChange={e=>{patch({provider:e.target.value as Draft['provider'],endpoint:''});setKey('')}}><option value="elevenlabs">ElevenLabs</option><option value="gateway">兼容声音网关</option></select></label>
    {draft.provider==='gateway'&&<label className="field">网关基础地址<input disabled={!!config&&privateCount>0} value={draft.endpoint} onChange={e=>{patch({endpoint:e.target.value});setKey('')}} placeholder="https://voice.example.com"/></label>}
    <label className="field">渠道 API Key<input type="password" autoComplete="new-password" value={key} onChange={e=>setKey(e.target.value)} placeholder={sameChannel&&config?.hasKey?'已配置，留空保留':'请输入渠道密钥'}/></label>
    <label className="voice-admin-check"><input type="checkbox" checked={draft.enabled} onChange={e=>patch({enabled:e.target.checked})}/> 启用声音服务</label>
    <label className="voice-admin-check"><input type="checkbox" checked={draft.cloneEnabled} onChange={e=>patch({cloneEnabled:e.target.checked})}/> 允许师生授权生成私人音色</label>
   </fieldset></section>
   <section className="voice-admin-card"><div className="voice-admin-row"><div><h2><Volume2 size={19}/> 官方预制音色</h2><p>填写渠道提供的真实音色 ID，启用后师生可选择。</p></div>
    <button disabled={busy||draft.presets.length>=100} onClick={()=>patch({presets:[...draft.presets,{id:crypto.randomUUID(),name:'',providerId:'',description:'',enabled:true}]})}><Plus size={16}/> 添加音色</button></div>
    <div className="voice-admin-row"><button disabled={busy||!config||dirty} onClick={()=>void loadAvailable()}>获取渠道官方音色</button>
     {!!available.length&&<><select aria-label="渠道官方音色" value={availableId} onChange={e=>setAvailableId(e.target.value)}>{available.map(v=><option key={v.providerId} value={v.providerId}>{v.name}</option>)}</select>
      <button disabled={busy||!sameChannel||!!key||draft.presets.length>=100||draft.presets.some(p=>p.providerId===availableId)} onClick={()=>{const v=available.find(x=>x.providerId===availableId);if(v)patch({presets:[...draft.presets,{...v,id:crypto.randomUUID(),enabled:true}]})}}>加入目录</button></>}</div>
    {oldChannelEntries&&<div className="voice-notice">旧音色属于原渠道。切换渠道需移除旧音色后重新添加。 <button disabled={busy} onClick={()=>{if(window.confirm('移除原渠道的音色目录？保存后原选择将失效。'))patch({presets:draft.presets.filter(p=>!config?.presets.some(old=>old.id===p.id))})}}>移除旧渠道音色</button></div>}
    {!draft.presets.length&&<p className="muted">暂无预制音色，添加后保存即可开放。</p>}
    {draft.presets.map((p,i)=><div className="voice-admin-preset" key={p.id}><div className="voice-admin-fields">
     <label className="field">音色名称<input maxLength={80} value={p.name} onChange={e=>updatePreset(p.id,{name:e.target.value})}/></label>
     <label className="field">渠道音色 ID<input maxLength={120} value={p.providerId} readOnly={!!config?.presets.some(old=>old.id===p.id)} onChange={e=>updatePreset(p.id,{providerId:e.target.value})}/></label>
     <label className="field">音色说明<input maxLength={300} value={p.description} onChange={e=>updatePreset(p.id,{description:e.target.value})} placeholder="例如：清晰自然，适合授课"/></label>
     <label className="voice-admin-check"><input type="checkbox" checked={p.enabled} onChange={e=>updatePreset(p.id,{enabled:e.target.checked})}/> 启用</label></div>
     <button disabled={busy} aria-label={'删除音色 '+(i+1)} onClick={()=>{if(window.confirm('从官方目录移除此音色？已选择此音色的分身将无法继续使用它。'))patch({presets:draft.presets.filter(x=>x.id!==p.id)})}}><Trash2 size={16}/> 移除</button></div>)}
   </section>
   <section className="voice-admin-card"><h2><Mic size={19}/> 积分费率</h2><p>成功生成私人音色或试听时按次扣除共享积分。</p>
    <div className="voice-admin-fields"><label className="field">私人音色生成 / 次<input inputMode="decimal" value={draft.clonePoints} onChange={e=>patch({clonePoints:e.target.value})} placeholder="例如 2"/></label>
     <label className="field">语音试听 / 次<input inputMode="decimal" value={draft.previewPoints} onChange={e=>patch({previewPoints:e.target.value})} placeholder="例如 0.1"/></label></div>
   </section>
   <div className="voice-admin-row"><span className="muted">{dirty?'有未保存的修改':config?'版本 '+config.revision+' · '+new Date(config.updated).toLocaleString('zh-CN'):'尚未保存配置'}</span>
    <div className="actions"><button disabled={!dirty||busy} onClick={()=>{if(window.confirm('放弃未保存的修改？')){if(reloadNeeded){void load();return}setDraft(draftOf(config));setKey('');setError('')}}}>取消修改</button>
     <button className="primary" disabled={!dirty||busy||reloadNeeded} onClick={()=>void save()}>{busy?'处理中…':'保存配置'}</button></div></div>
   <section className="voice-admin-card"><h2>渠道试听测试</h2><p>使用已保存的启用音色测试。管理端不扣平台积分，供应商可能收费。</p>
    <div className="voice-admin-row"><select aria-label="测试音色" value={testId} onChange={e=>{setTestId(e.target.value);clearAudio()}} disabled={busy||!config}>
     <option value="">选择已保存的音色</option>{config?.presets.filter(p=>p.enabled).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
     <button disabled={busy||!testId} onClick={()=>void test()}>测试已保存音色</button></div>{audio&&<audio controls src={audio}/>}</section>
   {!!history.length&&<details className="voice-admin-card"><summary>配置变更记录</summary>{history.map(h=><p key={h.revision}>版本 {h.revision} · {h.actor} · {new Date(h.updated).toLocaleString('zh-CN')}</p>)}</details>}
  </>}
 </div>;
}
