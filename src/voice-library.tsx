import {useEffect,useRef,useState} from 'react';
import {AudioLines,Mic,Plus,Volume2, Pencil,Trash2} from 'lucide-react';
import {invalidateVoiceSelection,recordingBase64,voiceRequest,voicePriceLabel} from './avatar-voice-client';
import type {VoiceCatalog,VoiceClone} from './avatar-voice-client';
import {recordingWav} from './voice-recording';
import './voice-library.css';

type Guard={current:(()=>boolean)|null};
type Mode={type:'create'|'setup'}|{type:'rename'|'preview';voice:VoiceClone};
const reading='你好，欢迎来到数字分身平台。我会结合课程资料，清晰地解释知识点，陪伴你完成学习计划。';
const message=(e:unknown)=>e instanceof Error?e.message:'声音操作失败，请重试。';

export function VoiceLibraryPanel({leaveGuard}:{leaveGuard:Guard}){
 const [catalog,setCatalog]=useState<VoiceCatalog>(),[voices,setVoices]=useState<VoiceClone[]>([]);
 const [loading,setLoading]=useState(true),[failure,setFailure]=useState(''),[notice,setNotice]=useState('');
 const [mode,setMode]=useState<Mode|null>(null),[name,setName]=useState(''),[text,setText]=useState(reading);
 const [busy,setBusy]=useState(false),[recording,setRecording]=useState(false),[starting,setStarting]=useState(false);
 const [seconds,setSeconds]=useState(0),[sample,setSample]=useState<Blob>(),[sampleUrl,setSampleUrl]=useState(''),[audio,setAudio]=useState('');
 const [keepPreview,setKeepPreview]=useState(false),[extension,setExtension]=useState('wav');
 const [consent,setConsent]=useState(false),[error,setError]=useState('');
 const recorder=useRef<MediaRecorder|null>(null),stream=useRef<MediaStream|null>(null),timer=useRef<ReturnType<typeof setInterval>|null>(null);
 const meter=useRef<AudioContext|null>(null);
 const alive=useRef(true),urls=useRef(new Set<string>()),pending=useRef(false);
 const canceled=useRef(false),cloneRequest=useRef('');
 const dialog=useRef<HTMLElement|null>(null),closeRef=useRef<()=>boolean>(()=>true);
 const makeUrl=(blob:Blob)=>{const u=URL.createObjectURL(blob);urls.current.add(u);return u};
 const revoke=(u:string)=>{if(u){URL.revokeObjectURL(u);urls.current.delete(u)}};
 const stopTracks=()=>{if(timer.current)clearInterval(timer.current);timer.current=null;const context=meter.current;meter.current=null;if(context&&context.state!=='closed')void context.close().catch(()=>{});stream.current?.getTracks().forEach(t=>t.stop());stream.current=null};
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;if(recorder.current?.state==='recording')recorder.current.stop();stopTracks();for(const u of urls.current)URL.revokeObjectURL(u);urls.current.clear()}},[]);
 async function load(){
  setLoading(true);setFailure('');
  try{const c=await voiceRequest<VoiceCatalog>();const l=await voiceRequest<{clones:VoiceClone[]}>({action:'library'});setCatalog(c);setVoices(l.clones);return !!c.cloneEnabled}
  catch(e){setFailure(message(e));setCatalog(undefined);setVoices([]);return false}
  finally{setLoading(false)}
 }
 useEffect(()=>{void load()},[]);
 const reset=()=>{setKeepPreview(false);revoke(sampleUrl);revoke(audio);setSampleUrl('');setAudio('');setSample(undefined);setSeconds(0);setConsent(false);setName('');setText(reading);setError('')};
 const close=()=>{if(busy||recording||starting)return false;
  if((sample||consent||mode?.type==='create'&&name!=='我的声音'||mode?.type==='rename'&&name!==mode.voice.name)&&!window.confirm('放弃尚未保存的修改？'))return false;
  reset();if(mode?.type==='preview')setNotice('');setMode(null);return true};
 closeRef.current=close;
 useEffect(()=>{
  if(!mode)return;
  const previous=document.activeElement as HTMLElement|null;
  const frame=requestAnimationFrame(()=>{const el=dialog.current?.querySelector<HTMLElement>('input:not([type="checkbox"]), textarea');(el||dialog.current?.querySelector<HTMLElement>('button'))?.focus()});
  const keydown=(e:KeyboardEvent)=>{
   if(e.key==='Escape'){e.preventDefault();closeRef.current();return}
   if(e.key!=='Tab'||!dialog.current)return;
   const items=[...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),audio[controls]')];
   if(!items.length)return;
   if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1)?.focus()}
   else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0].focus()}
  };
  document.addEventListener('keydown',keydown);
  return()=>{cancelAnimationFrame(frame);document.removeEventListener('keydown',keydown);previous?.focus()};
 },[mode]);
 useEffect(()=>{if(!mode&&!busy)return;leaveGuard.current=()=>close();return()=>{leaveGuard.current=null}},[mode,busy,recording,starting,sample,consent,name]);
 useEffect(()=>{if(!mode)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[mode]);
 const open=(m:Mode)=>{reset();setNotice('');setName(m.type==='rename'?m.voice.name:m.type==='create'?'我的声音':'');setMode(m)};
 async function generateVoice(blob:Blob,voiceName:string){
  if(pending.current)return;
  pending.current=true;setBusy(true);setError('');
  if(!cloneRequest.current)cloneRequest.current=crypto.randomUUID();
  try{
   const sample=catalog?.cloneFormat==='wav'?await recordingWav(blob):blob;
   const r=await voiceRequest<{points:number}>({action:'library-clone',name:voiceName,mime:sample.type,consent:true,audioBase64:await recordingBase64(sample),requestId:cloneRequest.current});
   invalidateVoiceSelection();reset();setMode(null);setNotice('私人音色已保存，扣除 '+r.points+' 积分。');await load();
  }catch(e){setError(message(e))}
  finally{pending.current=false;setBusy(false)}
 }
 async function start(){
  if(pending.current||!consent||!name.trim()||!catalog?.cloneEnabled)return;
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){setError('当前浏览器不支持录音，请使用 HTTPS 和支持麦克风的浏览器。');return}
  pending.current=true;setStarting(true);setError('');
  try{
   const media=await navigator.mediaDevices.getUserMedia({audio:true});
   if(!alive.current){media.getTracks().forEach(t=>t.stop());return}
   stream.current=media;const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));
   const r=new MediaRecorder(media,mime?{mimeType:mime}:undefined);recorder.current=r;const chunks:BlobPart[]=[];
   const voiceName=name.trim();canceled.current=false;cloneRequest.current='';
   r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
   r.onerror=()=>{stopTracks();setRecording(false);setError('录音失败，请检查麦克风。')};
   r.onstop=()=>{const elapsed=Math.floor((Date.now()-began)/1000);stopTracks();if(!alive.current)return;setRecording(false);
    if(canceled.current)return;
    const blob=new Blob(chunks,{type:r.mimeType.split(';')[0]||'audio/webm'});
    if(!blob.size||blob.size>3*1024*1024){setError('录音为空或超过 3 MB，请重新录制。');return}
    setSeconds(elapsed);setSample(blob);setSampleUrl(makeUrl(blob));
    if(elapsed<(catalog?.cloneFormat==='wav'?10:5)){setError('录音时间过短，请重新录制。');return}
    void generateVoice(blob,voiceName)};
   let analyser:AnalyserNode|undefined,levels:Float32Array<ArrayBuffer>|undefined,lastSpeech=0,voiceFrames=0;
   try{
    const context=new AudioContext();meter.current=context;analyser=context.createAnalyser();analyser.fftSize=1024;
    context.createMediaStreamSource(media).connect(analyser);levels=new Float32Array(analyser.fftSize);
    if(context.state==='suspended')void context.resume().catch(()=>{});
   }catch{ /* Manual stop and the time limit remain available when audio analysis is unsupported. */ }
   revoke(sampleUrl);setSampleUrl('');setSample(undefined);setSeconds(0);const began=Date.now();r.start();setRecording(true);
   timer.current=setInterval(()=>{
    const now=Date.now(),elapsed=Math.floor((now-began)/1000);setSeconds(elapsed);
    if(analyser&&levels){analyser.getFloatTimeDomainData(levels);const rms=Math.sqrt(levels.reduce((sum,v)=>sum+v*v,0)/levels.length);
     if(rms>0.015){voiceFrames++;if(voiceFrames>=2)lastSpeech=now}}
    if((elapsed>=30||elapsed>=(catalog?.cloneFormat==='wav'?10:5)&&lastSpeech>0&&now-lastSpeech>=2500)&&r.state==='recording')r.stop();
   },250);
  }catch(e){stopTracks();setRecording(false);setError(e instanceof DOMException&&e.name==='NotAllowedError'?'请在浏览器中允许麦克风权限。':'无法启动录音，请检查麦克风。')}
  finally{pending.current=false;if(alive.current)setStarting(false)}
 }
 async function submit(){
  if(!mode||pending.current)return;pending.current=true;setBusy(true);setError('');
  try{
   if(mode.type==='rename'&&name.trim()){
    await voiceRequest({action:'library-rename',id:mode.voice.id,expectedName:mode.voice.name,name:name.trim()});
    invalidateVoiceSelection();reset();setMode(null);setNotice('音色名称已更新。');await load();
   }else if(mode.type==='preview'&&text.trim()){
    const r=await voiceRequest<{mime:string;audioBase64:string;points:number}>({action:'library-preview',id:mode.voice.id,text:text.trim(),...(catalog?.privatePreviewRecovery&&keepPreview?{recoverAudio:true}:{}),requestId:crypto.randomUUID()});
    showAudio(r);
    setNotice('试听已生成，扣除 '+r.points+' 积分。');
   }
  }catch(e){setError(message(e))}finally{pending.current=false;setBusy(false)}
 }
 function showAudio(clip:{mime:string;audioBase64:string}){
  if(!['audio/wav','audio/mpeg'].includes(clip.mime)||!clip.audioBase64)throw Error('声音服务未返回可播放的音频。');
  const bytes=Uint8Array.from(atob(clip.audioBase64),c=>c.charCodeAt(0));revoke(audio);
  setAudio(makeUrl(new Blob([bytes],{type:clip.mime})));setExtension(clip.mime==='audio/wav'?'wav':'mp3');
 }
 async function recover(){
  if(mode?.type!=='preview'||pending.current)return;
  pending.current=true;setBusy(true);setError('');setNotice('');revoke(audio);setAudio('');
  try{
   const {preview}=await voiceRequest<{preview:{mime:string;audioBase64:string}|null}>({action:'library-last-preview',id:mode.voice.id});
   if(!preview){setNotice('没有可恢复的试听，或保存时间已过。');return}
   showAudio(preview);setNotice('已取回上次保存的试听，未重新生成或扣费。');
  }catch(e){setError(message(e))}finally{pending.current=false;setBusy(false)}
 }
 async function remove(v:VoiceClone){
  if(pending.current||!window.confirm('永久删除此私人音色？使用它的所有分身将需要重新选择音色。'))return;
  pending.current=true;setBusy(true);setFailure('');setNotice('');
  try{await voiceRequest({action:'library-delete',id:v.id});invalidateVoiceSelection();setNotice('私人音色已删除。');await load()}
  catch(e){setFailure(message(e))}finally{pending.current=false;setBusy(false)}
 }
 const editable=!busy&&!recording&&!starting;
 return <section className="personal-voice-library">
  <div className="heading"><h1>我的声音库</h1><p>保存本人授权的私人音色，可在多个个人分身中选择使用。</p></div>
  <div className="voice-library-toolbar"><div><h2>私人音色 <span>{voices.length}</span></h2><p>仅本人可管理，资源广场不会自动公开。</p></div>
   <button className="primary" disabled={busy||loading} onClick={()=>open({type:catalog?.cloneEnabled?'create':'setup'})}><Plus size={17}/> 创建声音</button></div>
  {loading&&<p role="status">正在加载声音库…</p>}
  {failure&&<div className="voice-notice" role="alert"><span>声音库暂不可用。{failure}</span>{!failure.includes('静态站点')&&<button onClick={()=>void load()}>重试</button>}</div>}
  {notice&&mode?.type!=='preview'&&<p role="status" className="voice-notice">{notice}</p>}
  {!loading&&!failure&&!voices.length&&<div className="voice-library-empty"><AudioLines size={26}/><strong>还没有私人音色</strong><p>{catalog?.cloneEnabled?'录制本人声音后即可保存并复用。':'管理员尚未开放私人音色创建。'}</p></div>}
  <div className="voice-library-grid">{voices.map(v=><article key={v.id} className="voice-library-item">
   <span className="voice-source-icon"><Mic size={20}/></span><div><h3>{v.name}</h3><small>私人音色 · {new Date(v.created).toLocaleDateString('zh-CN')}</small></div>
   <div className="voice-actions"><button disabled={busy} onClick={()=>open({type:'preview',voice:v})}><Volume2 size={15}/> 试听</button>
    <button disabled={busy} onClick={()=>open({type:'rename',voice:v})}><Pencil size={15}/> 重命名</button>
    <button disabled={busy} onClick={()=>void remove(v)}><Trash2 size={15}/> 删除</button></div>
  </article>)}</div>
  {mode&&<div className="voice-library-overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&editable)close()}}>
   <section ref={dialog} className={'voice-library-dialog'+(mode.type==='create'?' voice-create-dialog':'')} role="dialog" aria-modal="true" aria-label={mode.type==='setup'?'声音服务状态':mode.type==='create'?'录制私人音色':mode.type==='rename'?'重命名音色':'试听私人音色'}>
    <div className="voice-library-toolbar"><h2>{mode.type==='setup'?'声音服务状态':mode.type==='create'?'录制私人音色':mode.type==='rename'?'重命名音色':'试听私人音色'}</h2>
     <button aria-label="关闭" disabled={!editable} onClick={()=>close()}>×</button></div>
    {mode.type==='setup'&&<>
     <p role="status">{loading?'正在检查声音服务…':catalog?.cloneEnabled?'声音服务已就绪，可以创建私人音色。':failure?'声音服务尚未连接，暂时无法录制并生成私人音色。':'管理员尚未开放私人音色创建。'}</p>
     {!loading&&!catalog?.cloneEnabled&&<p>请联系管理员在「资源与能力 → 声音库管理」配置支持音色复刻的语音模型。百炼千问 Flash 支持此功能。</p>}
     {!loading&&failure&&!failure.includes('静态站点')&&<div className="voice-actions"><button onClick={()=>void load()}>重新检查</button></div>}
    </>}
    {mode.type==='create'&&<div className="voice-create-content">
     <p className="voice-create-intro">录制本人声音，创建仅自己可用的私人音色。</p>
     <div className="voice-create-grid">
      <div className="voice-create-form">
       <label className="field">音色名称<input maxLength={60} value={name} disabled={!editable||!!sample} onChange={e=>setName(e.target.value)} placeholder="例如：我的教学声音"/></label>
       <label className="voice-consent"><input type="checkbox" checked={consent} disabled={!editable} onChange={e=>setConsent(e.target.checked)}/><span>我确认这是本人声音，同意将录音发送至平台配置的声音服务并生成私人音色。</span></label>
       <p className="voice-create-cost">{catalog?.clonePoints?'成功后扣除 '+catalog.clonePoints+' 积分。':'创建音色费用由平台承担。'}</p>
      </div>
      <div className={'voice-record-studio'+(recording?' is-recording':'')}>
       <div className="voice-studio-head"><span className="voice-studio-icon"><Mic size={19}/></span><div><strong>朗读与录音</strong><small>请在安静环境自然朗读</small></div></div>
       <blockquote>{reading}</blockquote>
       <div className="voice-studio-status" role="status"><span className="voice-status-dot"/>{recording?'正在录音 · '+seconds+' 秒':busy?'正在生成音色':sample?'录音已完成':'建议录制 '+(catalog?.cloneFormat==='wav'?'10':'5')+'–30 秒'}</div>
       <div className="voice-actions voice-studio-actions">{recording?<button className="primary" onClick={()=>recorder.current?.stop()}>停止录音并生成</button>:
        <button className="primary" disabled={busy||starting||!consent||!name.trim()} onClick={()=>void start()}><Mic size={16}/>{starting?'等待麦克风授权…':sample?'重新录音':'开始录音'}</button>}
        {recording&&<button onClick={()=>{canceled.current=true;recorder.current?.stop()}}>取消录音</button>}</div>
       {sampleUrl&&!recording&&<audio controls src={sampleUrl}/>}
       {sample&&seconds<(catalog?.cloneFormat==='wav'?10:5)&&<small>录音时间过短，请重新录制。</small>}
      </div>
     </div>
    </div>}
    {mode.type==='rename'&&<label className="field">音色名称<input maxLength={60} value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label>}
    {mode.type==='preview'&&<><p>当前音色 · {mode.voice.name}</p><label className="field">试听文本<textarea maxLength={500} rows={3} value={text} disabled={busy} onChange={e=>{setText(e.target.value);revoke(audio);setAudio('')}}/></label>
     {catalog?.privatePreviewRecovery&&<><label className="voice-consent"><input type="checkbox" disabled={!editable||!!audio} checked={keepPreview} onChange={e=>setKeepPreview(e.target.checked)}/>将本次试听仅为本人保留 10 分钟，以便断线取回。每个音色仅保留最后一次选择保存的试听。</label><button type="button" disabled={!editable} onClick={()=>void recover()}>取回上次保存的试听</button></>}{audio&&<><audio controls src={audio}/>{catalog?.privatePreviewRecovery&&<a download={'private-preview.'+extension} href={audio}>下载本次试听</a>}</>}</>}
    {error&&<p className="voice-notice" role="alert">{error}</p>}
    {mode.type==='preview'&&notice&&<p role="status">{notice}</p>}
    {busy&&mode.type==='create'&&<p role="status">正在生成并保存私人音色，请稍候…</p>}
    <div className="voice-actions"><button disabled={!editable} onClick={()=>close()}>关闭</button>
     {mode.type==='setup'?(catalog?.cloneEnabled&&<button className="primary" onClick={()=>open({type:'create'})}>继续创建</button>):mode.type==='create'?(sample&&seconds>=(catalog?.cloneFormat==='wav'?10:5)&&error&&<button className="primary" disabled={!editable||!consent||!name.trim()} onClick={()=>void generateVoice(sample,name.trim())}>重试生成</button>):
      <button className="primary" disabled={!editable||(mode.type==='rename'?!name.trim():!text.trim()||!!audio)} onClick={()=>void submit()}>
 {busy?'处理中…':mode.type==='rename'?'保存名称':catalog?'生成试听 · '+voicePriceLabel(catalog):'生成试听'}</button>}</div>
   </section></div>}
 </section>;
}
