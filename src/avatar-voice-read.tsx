import {useEffect,useRef,useState} from 'react';
import {previewVoice,previewOfficialVoice,getVoiceSelection,voiceRequest} from './avatar-voice-client';
import type {VoiceChoice,VoiceCatalog} from './avatar-voice-client';

// Private owner-side test playback only. Publishing a private voice is never implicit.
export function AvatarVoiceReadButton({avatarId,presetId,text,service}:{avatarId?:number;presetId?:string;text:string;service?:{id:string;version:string}}){
 const [choice,setChoice]=useState<VoiceChoice>(null),[rate,setRate]=useState<number>(),[unit,setUnit]=useState('次'),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[ready,setReady]=useState(false),[playing,setPlaying]=useState(false),[error,setError]=useState('');
 const audio=useRef<HTMLAudioElement|null>(null),url=useRef(''),controller=useRef<AbortController|null>(null);
 const [filename,saveAs]=useState('');
 const stop=()=>{audio.current?.pause();if(audio.current)audio.current.currentTime=0;
  setPlaying(false)};
 useEffect(()=>{
  const abort=new AbortController();
  setLoading(true);setChoice(null);setRate(undefined);setReady(false);setPlaying(false);setBusy(false);setError('');saveAs('');
  (async()=>{try{
   if(presetId){const catalog=await voiceRequest<VoiceCatalog>(undefined,abort.signal);
    setUnit(catalog.previewUnit==='token'?'Token':catalog.previewUnit==='second'?'秒':'次');
    if(!abort.signal.aborted){if(catalog.enabled!==false&&catalog.presets.some(p=>p.id===presetId)){setChoice({kind:'preset',id:presetId});setRate(catalog.previewPoints)}else setError('官方音色已停用或不可用。')}}
   else if(avatarId!==undefined){const {catalog,list}=await getVoiceSelection(avatarId);
    setUnit(catalog.previewUnit==='token'?'Token':catalog.previewUnit==='second'?'秒':'次');
    if(!abort.signal.aborted){setChoice(list.selectionUnavailable?null:list.selected);setRate(catalog.previewPoints)}}
  }catch(e){if(presetId&&!abort.signal.aborted)setError(e instanceof Error?e.message:'声音服务暂不可用。')}finally{if(!abort.signal.aborted)setLoading(false)}})();
  return()=>{abort.abort();controller.current?.abort();controller.current=null;audio.current?.pause();audio.current=null;
   if(url.current)URL.revokeObjectURL(url.current);url.current='';
  };
 },[avatarId,presetId,text,service?.id,service?.version]);
 async function play(){
  if(playing){stop();return}if(busy||loading)return;setError('');
  if(!choice)return;
  if(audio.current){try{await audio.current.play();setPlaying(true)}catch{setError('音频已生成，请再次点击播放。')}return}
  const abort=new AbortController();controller.current=abort;setBusy(true);
  try{
   const result=presetId?await previewOfficialVoice(presetId,text.slice(0,500),abort.signal,service):
    avatarId!==undefined?await previewVoice(avatarId,choice,text.slice(0,500),abort.signal):undefined;
   if(!result)return;
   if(abort.signal.aborted)return;url.current=URL.createObjectURL(result.blob);
   // Reuse this owner's completed clip. A download must never create a new
   // preview request or turn a marketplace playback into a file export.
   if(!service&&!presetId&&avatarId!==undefined&&['audio/wav','audio/mpeg'].includes(result.blob.type))
    saveAs('avatar-voice.'+(result.blob.type==='audio/wav'?'wav':'mp3'));
   const player=new Audio(url.current);audio.current=player;
   player.onended=()=>stop();player.onerror=()=>{stop();audio.current=null;if(url.current)URL.revokeObjectURL(url.current);url.current='';setReady(false);setError('音频播放失败。')};
   setReady(true);try{await player.play();setPlaying(true)}catch{setError('音频已生成，请点击播放。')}
  }catch(e){if(!abort.signal.aborted)setError(e instanceof Error?e.message:'朗读失败。')}
  finally{if(controller.current===abort)controller.current=null;if(!abort.signal.aborted)setBusy(false)}
 }
 if(!loading&&!choice)return error?<small role="status">{error}</small>:null;
 return <div className="avatar-voice-read"><button type="button" disabled={busy||loading} onClick={()=>void play()}>
   {loading?'加载声音…':busy?'生成中…':playing?'停止朗读':ready?'播放已生成音频':unit==='Token'?'分身朗读 · 按实际 Token 计费':'分身朗读 · '+rate+' 积分 / '+unit}</button>
  {ready&&filename&&url.current&&<a download={filename} href={url.current}>下载</a>}
  {choice&&text.length>500&&<small>仅朗读前 500 字</small>}{error&&<small role="alert">{error}</small>}</div>;
}
