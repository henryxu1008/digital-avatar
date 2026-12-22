import {useEffect,useState} from 'react';
import {voiceRequest} from './avatar-voice-client';
import type {VoiceCatalog,VoiceChoice,VoiceClone} from './avatar-voice-client';

export function PersonalCreateVoice({choice,onChange,recordAfter,onRecordAfter}:{choice:VoiceChoice;onChange:(v:VoiceChoice)=>void;recordAfter:boolean;onRecordAfter:(v:boolean)=>void}){
 const [catalog,setCatalog]=useState<VoiceCatalog>(),[clones,setClones]=useState<VoiceClone[]>([]),[error,setError]=useState(''),[attempt,retry]=useState(0);
 useEffect(()=>{
  const abort=new AbortController();setError('');setCatalog(undefined);setClones([]);
  (async()=>{try{const c=await voiceRequest<VoiceCatalog>(undefined,abort.signal);
   const l=await voiceRequest<{clones:VoiceClone[]}>({action:'library'},abort.signal);
   if(!abort.signal.aborted){setCatalog(c);setClones(l.clones)}
  }catch(e){if(!abort.signal.aborted)setError(e instanceof Error?e.message:'声音服务暂不可用。')}})();
  return()=>abort.abort();
 },[attempt]);
 const value=choice?choice.kind+':'+choice.id:'';
 const change=(v:string)=>{const split=v.indexOf(':');onChange(split<0?null:{kind:v.slice(0,split) as 'preset'|'clone',id:v.slice(split+1)});onRecordAfter(false)};
 return <section><p>选择平台提供的官方音色，或使用本人声音库中的私人音色。也可以创建分身后录制新音色。</p>
  <label className="field">分身音色<select value={value} disabled={!catalog||catalog.enabled===false||recordAfter} onChange={e=>change(e.target.value)}>
   <option value="">暂不设置</option>
   {!!catalog?.presets.length&&<optgroup label="官方音色">{catalog.presets.map(v=><option key={v.id} value={'preset:'+v.id}>{v.name}</option>)}</optgroup>}
   {!!clones.length&&<optgroup label="我的声音">{clones.map(v=><option key={v.id} value={'clone:'+v.id}>{v.name}</option>)}</optgroup>}
  </select></label>
  {!catalog&&!error&&<p role="status" className="muted">正在加载声音库…</p>}
  {error&&<p role="status" className="muted">{error} <button type="button" onClick={()=>retry(n=>n+1)}>重试</button></p>}
  {catalog?.enabled===false&&<p className="muted">声音服务已停用，可先创建分身。</p>}
  {catalog?.enabled!==false&&!catalog?.presets.length&&catalog&&<p className="muted">暂无官方音色。</p>}
  {catalog?.enabled!==false&&catalog?.cloneEnabled&&<label><input type="checkbox" checked={recordAfter} onChange={e=>{onRecordAfter(e.target.checked);if(e.target.checked)onChange(null)}}/> 创建后录制新的私人音色</label>}
 </section>;
}
