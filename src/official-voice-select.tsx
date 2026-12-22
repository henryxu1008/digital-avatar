import {useEffect,useState} from 'react';
import {getAdminVoicePresets} from './voice-management';
import type {VoicePreset} from './avatar-voice-client';

export function OfficialVoiceSelect({value,onChange}:{value?:string;onChange:(id?:string)=>void}){
 const [catalog,setCatalog]=useState<{enabled:boolean;presets:VoicePreset[]}>(),[error,setError]=useState(''),[attempt,retry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();setError('');setCatalog(undefined);
  getAdminVoicePresets(controller.signal).then(c=>{if(!controller.signal.aborted)setCatalog(c)})
   .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'声音服务暂不可用。')});
  return()=>controller.abort();
 },[attempt]);
 const missing=!!value&&!!catalog&&(!catalog.enabled||!catalog.presets.some(p=>p.id===value));
 return <section><h3>分身声音</h3><p className="muted">选择声音库管理中已启用的官方音色。官方分身不使用师生的私人音色。</p>
  <label className="field">官方音色<select aria-label="官方音色" value={value||''} disabled={!catalog?.enabled&&!value}
   onChange={e=>onChange(e.target.value||undefined)}>
   <option value="">不指定官方音色</option>
   {value&&!catalog?.presets.some(p=>p.id===value)&&<option value={value}>原选音色{missing?'已失效':'（加载中）'}</option>}
   {catalog?.enabled&&catalog.presets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
  </select></label>
  {!catalog&&!error&&<p role="status" className="muted">正在加载官方音色…</p>}
  {error&&<p role="status" className="muted">{error} <button type="button" onClick={()=>retry(n=>n+1)}>重试</button></p>}
  {catalog&&!catalog.enabled&&<p className="muted">请先在声音库管理中启用声音服务。</p>}
  {catalog?.enabled&&!catalog.presets.length&&<p className="muted">暂无启用的官方音色，请在声音库管理中添加。</p>}
  {missing&&<p role="status" className="muted">原选音色不可用，请重新选择或清除。</p>}
 </section>;
}
