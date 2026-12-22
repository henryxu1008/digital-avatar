import {useEffect,useRef,useState} from 'react';
import {AudioLines,ChevronDown,Headphones,Mic,Volume2,Library,UserRound,Monitor,Check} from 'lucide-react';
import {previewVoice,recordingBase64,voiceRequest,invalidateVoiceSelection} from './avatar-voice-client';
import type {VoiceCatalog,VoiceChoice,VoiceList} from './avatar-voice-client';
import './avatar-voice-settings.css';

const reading='你好，欢迎来到数字分身平台。我会认真倾听你的问题，结合课程资料，清晰地解释知识点，并陪伴你完成学习计划。';
const key=(v:VoiceChoice)=>v?v.kind+':'+v.id:'default';
type VoiceSource='official'|'personal'|'browser';
const sourceOf=(v:VoiceChoice):VoiceSource=>v?.kind==='preset'?'official':v?.kind==='clone'?'personal':'browser';
const mimeTypes=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'];
export function AvatarVoiceSettings({avatarId,guard}:{avatarId:number;guard:{current:(()=>boolean)|null}}){
 const [catalog,setCatalog]=useState<VoiceCatalog>(),[list,setList]=useState<VoiceList>(),[choice,setChoice]=useState<VoiceChoice>(null);
 const [error,setError]=useState(''),[loadError,setLoadError]=useState(''),[notice,setNotice]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 const [recording,setRecording]=useState(false),[starting,setStarting]=useState(false),[seconds,setSeconds]=useState(0),[sample,setSample]=useState<Blob>(),[sampleUrl,setSampleUrl]=useState('');
 const [consent,setConsent]=useState(false),[name,setName]=useState(''),[text,setText]=useState(reading),[audioUrl,setAudioUrl]=useState('');
 const [speaking,setSpeaking]=useState(false);
 const [recordPanel,setRecordPanel]=useState(false);
 const [source,setSource]=useState<VoiceSource>('official');
 const recorder=useRef<MediaRecorder|null>(null),stream=useRef<MediaStream|null>(null),timer=useRef<ReturnType<typeof setInterval>|null>(null);
 const utterance=useRef<SpeechSynthesisUtterance|null>(null);
 const urls=useRef(new Set<string>()),alive=useRef(true),request=useRef<AbortController|null>(null),startingRef=useRef(false);
 const [reload,setReload]=useState(0);
 const urlFor=(blob:Blob)=>{const url=URL.createObjectURL(blob);urls.current.add(url);return url};
 const revoke=(url:string)=>{if(url){URL.revokeObjectURL(url);urls.current.delete(url)}};
 const stopTracks=()=>{if(timer.current)clearInterval(timer.current);timer.current=null;stream.current?.getTracks().forEach(t=>t.stop());stream.current=null};
 const stopSpeech=()=>{if(utterance.current&&'speechSynthesis' in window)window.speechSynthesis.cancel();utterance.current=null;setSpeaking(false)};
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;request.current?.abort();if(utterance.current&&'speechSynthesis' in window)window.speechSynthesis.cancel();utterance.current=null;if(recorder.current?.state==='recording')recorder.current.stop();stopTracks();for(const url of urls.current)URL.revokeObjectURL(url);urls.current.clear()}},[]);
 useEffect(()=>{
  const controller=new AbortController();setLoading(true);setError('');setLoadError('');setCatalog(undefined);setList(undefined);
  (async()=>{try{
   const c=await voiceRequest<VoiceCatalog>(undefined,controller.signal);
   const l=await voiceRequest<VoiceList>({action:'list',avatarId},controller.signal);
   if(!controller.signal.aborted){setCatalog(c);setList(l);setChoice(l.selected);setSource(l.selected?sourceOf(l.selected):'official')}
  }catch(e){if(!controller.signal.aborted)setLoadError(e instanceof Error?e.message:'加载声音失败。')}
  finally{if(!controller.signal.aborted)setLoading(false)}})();
  return()=>controller.abort();
 },[avatarId,reload]);
 const changed=key(choice)!==key(list?.selected||null);
 const hasDraft=changed||!!sample||!!name.trim()||recording||starting;
 useEffect(()=>{
  guard.current=()=>{if(busy){setNotice('声音任务正在处理，请等待完成。');return false}
   return !hasDraft||window.confirm('放弃尚未保存的声音设置和录音？')};
  return()=>{guard.current=null};
 },[guard,busy,hasDraft]);
 useEffect(()=>{if(!hasDraft&&!busy)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};
  window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[hasDraft,busy]);
 const clearSample=()=>{revoke(sampleUrl);setSampleUrl('');setSample(undefined);setSeconds(0);setConsent(false)};
 async function start(){
  if(startingRef.current)return;
  setError('');setNotice('');
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){setError('当前浏览器不支持录音，请使用支持麦克风的 HTTPS 页面。');return}
  startingRef.current=true;setStarting(true);
  try{
   const media=await navigator.mediaDevices.getUserMedia({audio:true});
   if(!alive.current){media.getTracks().forEach(t=>t.stop());return}
   stream.current=media;const mime=mimeTypes.find(t=>MediaRecorder.isTypeSupported(t));
   const r=new MediaRecorder(media,mime?{mimeType:mime}:undefined);recorder.current=r;const chunks:BlobPart[]=[];
   r.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
   r.onerror=()=>{stopTracks();setRecording(false);setError('录音失败，请检查麦克风。')};
   r.onstop=()=>{stopTracks();if(!alive.current)return;setRecording(false);
    const blob=new Blob(chunks,{type:r.mimeType.split(';')[0]||'audio/webm'});
    if(blob.size>3*1024*1024){setError('录音超过 3 MB，请缩短录音。');return}
    if(blob.size){setSample(blob);setSampleUrl(urlFor(blob))}};
   clearSample();setSeconds(0);r.start();setRecording(true);
   const started=Date.now();timer.current=setInterval(()=>{
    const elapsed=Math.floor((Date.now()-started)/1000);setSeconds(elapsed);
    if(elapsed>=30&&r.state==='recording')r.stop();
   },250);
  }catch(e){stopTracks();setRecording(false);if(alive.current)setError(e instanceof DOMException&&e.name==='NotAllowedError'?'麦克风权限未开启，请在浏览器设置中授权。':'无法启动麦克风，请检查设备和 HTTPS 连接。')}
  finally{startingRef.current=false;if(alive.current)setStarting(false)}
 }
 async function run(fn:(signal:AbortSignal)=>Promise<void>){
  if(request.current)return;const controller=new AbortController();request.current=controller;setBusy(true);setError('');setNotice('');
  try{await fn(controller.signal)}catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:'操作失败。')}
  finally{request.current=null;if(alive.current)setBusy(false)}
 }
 const clone=()=>run(async signal=>{
  if(!sample||!consent||!name.trim()||!catalog)return;
  const result=await voiceRequest<{id:string;name:string;created:string;points:number}>({
   action:'clone',avatarId,name:name.trim(),consent:true,mime:sample.type,audioBase64:await recordingBase64(sample),requestId:crypto.randomUUID()
  },signal);
  invalidateVoiceSelection();setList(old=>old?{...old,clones:[result,...old.clones]}:old);changeChoice({kind:'clone',id:result.id});
  clearSample();setName('');setNotice('声音已创建，扣除 '+result.points+' 积分。保存选择后用于当前分身。');
 });
 const save=()=>run(async signal=>{
  const result=await voiceRequest<{selected:VoiceChoice}>({action:'select',avatarId,...(choice||{kind:'default'})},signal);
  invalidateVoiceSelection();setList(old=>old?{...old,selected:result.selected,selectionUnavailable:false}:old);setNotice('分身声音设置已保存。');
 });
 const preview=()=>run(async signal=>{
  if(!choice||!text.trim())return;
  const result=await previewVoice(avatarId,choice,text.trim(),signal);
  revoke(audioUrl);setAudioUrl(urlFor(result.blob));setNotice('预览已生成，扣除 '+result.points+' 积分。');
 });
 const remove=(id:string)=>{if(!window.confirm('删除此私人音色？删除后无法恢复，关联选择将重置。'))return;
  void run(async signal=>{
   await voiceRequest({action:'delete',avatarId,id},signal);
   invalidateVoiceSelection();
   setList(old=>old?{clones:old.clones.filter(v=>v.id!==id),selected:old.selected?.kind==='clone'&&old.selected.id===id?null:old.selected}:old);
   if(choice?.kind==='clone'&&choice.id===id)changeChoice(null);
   revoke(audioUrl);setAudioUrl('');setNotice('私人音色已删除。');
  });
 };
 const changeChoice=(v:VoiceChoice)=>{stopSpeech();setChoice(v);setSource(sourceOf(v));revoke(audioUrl);setAudioUrl('');setNotice('')};
 const browseSource=(next:VoiceSource)=>{
  if(next===source)return;
  if(recordPanel&&(sample||name.trim())&&!window.confirm('切换来源将清除尚未提交的录音和名称，继续？'))return;
  if(recordPanel){clearSample();setName('');setRecordPanel(false)}
  if(next==='browser'&&catalog)changeChoice(null);else setSource(next);
 };
 function browserPreview(){
  if(speaking){stopSpeech();return}
  if(!('speechSynthesis' in window)||!('SpeechSynthesisUtterance' in window)){setError('当前浏览器不支持本地朗读。');return}
  const u=new SpeechSynthesisUtterance(text.trim());u.lang='zh-CN';utterance.current=u;
  u.onend=()=>{if(utterance.current===u){utterance.current=null;setSpeaking(false)}};
  u.onerror=()=>{if(utterance.current===u){utterance.current=null;setSpeaking(false);setError('浏览器朗读失败，请检查语音设置。')}};
  try{window.speechSynthesis.speak(u);setSpeaking(true)}catch{utterance.current=null;setError('无法启动浏览器朗读。')}
 }
 const locked=busy||recording||starting;
 const validChoice=!!choice&&(choice.kind==='preset'?catalog?.presets.some(p=>p.id===choice.id):list?.clones.some(p=>p.id===choice.id));
 const chosenName=choice?.kind==='preset'?catalog?.presets.find(p=>p.id===choice.id)?.name:
  choice?.kind==='clone'?list?.clones.find(p=>p.id===choice.id)?.name:'默认浏览器朗读';
 const sources=[{id:'official' as const,label:'官方音色',detail:'平台提供的预制声音',Icon:Library},
  {id:'personal' as const,label:'我的声音',detail:'录制本人声音',Icon:UserRound},
  {id:'browser' as const,label:'浏览器朗读',detail:'使用浏览器语音，免费',Icon:Monitor}];
 return <section className="avatar-voice-settings">
  <div className="voice-intro"><span className="voice-intro-icon"><AudioLines size={22}/></span>
   <div><h2>声音设置</h2><p>选择当前分身的声音来源，试听后保存。</p></div></div>
  {loading&&<p className="voice-notice" role="status">正在加载声音配置…</p>}
  {!loading&&!catalog&&<div className="voice-notice" role="status"><span>{loadError.includes('静态站点')?'声音服务尚未接入':'声音服务暂不可用'}，当前可使用浏览器朗读。</span>
   {!loadError.includes('静态站点')&&<button onClick={()=>setReload(v=>v+1)}>重试连接</button>}</div>}
  {catalog?.enabled===false&&<p className="voice-notice" role="status">声音服务已停用。浏览器朗读仍可使用，已有私人音色可删除。</p>}
  {list?.selectionUnavailable&&catalog?.enabled!==false&&<p className="voice-notice" role="status">原选音色已停用或移除，请重新选择并保存音色。</p>}
  {error&&<div role="alert" className="voice-notice">{error}</div>}
  {notice&&<p role="status" className="voice-notice">{notice}</p>}
  <div className="voice-source-heading"><h3>声音来源</h3><p>选择一种来源查看可用音色。</p></div>
  <div className="voice-sources" aria-label="声音来源">
   {sources.map(({id,label,detail,Icon})=><button key={id} type="button" className={'voice-source '+(source===id?'is-selected':'')}
    aria-pressed={source===id} disabled={locked} onClick={()=>browseSource(id)}>
    <span className="voice-source-icon"><Icon size={20}/></span><span><strong>{label}</strong><small>{detail}</small></span>
    {source===id&&<Check className="voice-source-check" size={16}/>}</button>)}
  </div>
  <div className="voice-workspace">
   <section className="voice-card voice-selection"><div className="voice-card-title"><div><h3>{source==='official'?'官方音色':source==='personal'?'我的声音':'浏览器朗读'}</h3>
    <p>{source==='official'?'从平台开放的音色中选择。':source==='personal'?'私人音色仅供本人当前分身使用。':'使用浏览器语音，不扣平台积分。'}</p></div></div>
    <fieldset disabled={locked}><legend className="sr-only">可用音色</legend>
     {source==='browser'&&<label className="voice-option"><input type="radio" name="voice-choice" checked={!choice} disabled={!catalog} onChange={()=>changeChoice(null)}/>
      <span className="voice-option-icon"><Volume2 size={18}/></span><span className="voice-option-copy"><strong>默认浏览器朗读</strong><small>浏览器语音 · 不扣积分</small></span></label>}
     {source==='official'&&catalog?.presets.map(p=><label className="voice-option" key={p.id}><input type="radio" disabled={catalog.enabled===false} name="voice-choice" checked={key(choice)==='preset:'+p.id} onChange={()=>changeChoice({kind:'preset',id:p.id})}/>
      <span className="voice-option-icon"><AudioLines size={18}/></span><span className="voice-option-copy"><strong>{p.name}</strong><small>官方音色{p.description?' · '+p.description:''}</small></span></label>)}
     {source==='personal'&&list?.clones.map(v=><div className="voice-private" key={v.id}><label className="voice-option"><input type="radio" disabled={catalog?.enabled===false} name="voice-choice" checked={key(choice)==='clone:'+v.id} onChange={()=>changeChoice({kind:'clone',id:v.id})}/>
      <span className="voice-option-icon"><Mic size={18}/></span><span className="voice-option-copy"><strong>{v.name}</strong><small>私人音色</small></span></label><button disabled={locked} onClick={()=>remove(v.id)}>删除</button></div>)}
    </fieldset>
    {source==='official'&&!catalog?.presets.length&&<div className="voice-empty">{loading?'正在加载官方音色…':!catalog||catalog.enabled===false?'官方音色暂不可用，请联系管理员启用声音服务。':'管理员尚未开放官方音色。'}</div>}
    {source==='personal'&&!list?.clones.length&&<div className="voice-empty">{!catalog||catalog.enabled===false?'声音服务未启用，暂时无法创建私人音色。':'还没有私人音色。'}</div>}
    {changed&&<div className="voice-actions"><button className="primary" disabled={!catalog||locked||!!choice&&!validChoice} onClick={()=>void save()}>保存音色</button>
     <button disabled={locked} onClick={()=>changeChoice(list?.selected||null)}>取消修改</button></div>}
    {source==='personal'&&catalog?.enabled!==false&&catalog?.cloneEnabled&&<button className="voice-expand" aria-expanded={recordPanel} disabled={locked} onClick={()=>{
     if(recordPanel&&(sample||name.trim())&&!window.confirm('关闭并清除未提交的录音和名称？'))return;
     if(recordPanel){clearSample();setName('')}setRecordPanel(v=>!v);
    }}><Mic size={17}/> 录制私人音色 <ChevronDown size={16} className={recordPanel?'is-open':''}/></button>}
   </section>
   <section className="voice-card voice-preview"><div className="voice-card-title"><span className="voice-option-icon"><Headphones size={18}/></span>
    <div><h3>试听</h3><p>当前选择 · {chosenName||'音色已失效'}</p></div></div>
    <label className="field">试听文本<textarea rows={3} maxLength={500} disabled={locked} value={text} onChange={e=>{stopSpeech();setText(e.target.value);revoke(audioUrl);setAudioUrl('');setNotice('')}}/></label>
    {choice?<button className="primary" disabled={locked||catalog?.enabled===false||!validChoice||!text.trim()} onClick={()=>void preview()}>{catalog?'生成试听 · '+catalog.previewPoints+' 积分':'生成试听'}</button>:
     <button className="primary" disabled={locked||!text.trim()} onClick={browserPreview}>{speaking?'停止朗读':'浏览器朗读 · 不扣积分'}</button>}
    {audioUrl&&<audio controls src={audioUrl}/>}
    {choice&&<small>生成成功后扣除所示积分。</small>}
   </section>
  </div>
  {source==='personal'&&recordPanel&&catalog?.cloneEnabled&&catalog.enabled!==false&&<section className="voice-card voice-record"><h3>录制私人音色</h3>
   <p>请本人在安静环境朗读下方文字，录制 5 至 30 秒。</p><blockquote>{reading}</blockquote>
   <div className="voice-actions">{recording?<button onClick={()=>{if(recorder.current?.state==='recording')recorder.current.stop()}}>停止录音 · {seconds}s</button>:
    <button disabled={busy||starting} onClick={()=>void start()}>{starting?'等待麦克风授权…':sample?'重新录音':'开始录音'}</button>}
    {sample&&!recording&&<button disabled={busy} onClick={clearSample}>清除录音</button>}</div>
   {sampleUrl&&!recording&&<audio controls src={sampleUrl}/>}
   <label className="field">音色名称<input maxLength={60} value={name} disabled={busy} onChange={e=>setName(e.target.value)} placeholder="例如：我的教学声音"/></label>
   <label className="voice-consent"><input type="checkbox" checked={consent} disabled={busy||recording} onChange={e=>setConsent(e.target.checked)}/>我确认这是本人声音，并同意将录音发送至平台配置的声音服务生成私人音色。</label>
   <div className="voice-actions"><button className="primary" disabled={busy||recording||!sample||seconds<5||!consent||!name.trim()} onClick={()=>void clone()}>
    {busy?'处理中…':'生成私人音色 · '+catalog.clonePoints+' 积分'}</button></div>
   {sample&&seconds<5&&<small>录音至少需要 5 秒，请重新录制。</small>}
  </section>}
 </section>;
}
