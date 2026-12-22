import {useEffect,useRef,useState} from 'react';
import {previewVoice,getVoiceSelection} from './avatar-voice-client';
import type {VoiceChoice} from './avatar-voice-client';

// Private owner-side test playback only. Publishing a private voice is never implicit.
export function AvatarVoiceReadButton({avatarId,text}:{avatarId:number;text:string}){
 const [choice,setChoice]=useState<VoiceChoice>(null),[rate,setRate]=useState<number>(),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[ready,setReady]=useState(false),[playing,setPlaying]=useState(false),[error,setError]=useState('');
 const audio=useRef<HTMLAudioElement|null>(null),url=useRef(''),controller=useRef<AbortController|null>(null),speech=useRef<SpeechSynthesisUtterance|null>(null);
 const stop=()=>{audio.current?.pause();if(audio.current)audio.current.currentTime=0;
  if(speech.current&&'speechSynthesis' in window)window.speechSynthesis.cancel();speech.current=null;setPlaying(false)};
 useEffect(()=>{
  const abort=new AbortController();
  setLoading(true);setChoice(null);setRate(undefined);setReady(false);setPlaying(false);setBusy(false);setError('');
  (async()=>{try{const {catalog,list}=await getVoiceSelection(avatarId);
   if(!abort.signal.aborted){setChoice(list.selectionUnavailable?null:list.selected);setRate(catalog.previewPoints)}
  }catch{/* The browser voice remains available when the managed service is offline. */}finally{if(!abort.signal.aborted)setLoading(false)}})();
  return()=>{abort.abort();controller.current?.abort();controller.current=null;audio.current?.pause();audio.current=null;
   if(url.current)URL.revokeObjectURL(url.current);url.current='';
   if(speech.current&&'speechSynthesis' in window)window.speechSynthesis.cancel();speech.current=null};
 },[avatarId,text]);
 async function play(){
  if(playing){stop();return}if(busy||loading)return;setError('');
  if(!choice){
   if(!('speechSynthesis' in window)){setError('当前浏览器不支持朗读。');return}
   const utterance=new SpeechSynthesisUtterance(text);utterance.lang='zh-CN';speech.current=utterance;
   utterance.onend=utterance.onerror=()=>{speech.current=null;setPlaying(false)};
   window.speechSynthesis.speak(utterance);setPlaying(true);return;
  }
  if(audio.current){try{await audio.current.play();setPlaying(true)}catch{setError('音频已生成，请再次点击播放。')}return}
  const abort=new AbortController();controller.current=abort;setBusy(true);
  try{
   const result=await previewVoice(avatarId,choice,text.slice(0,500),abort.signal);
   if(abort.signal.aborted)return;url.current=URL.createObjectURL(result.blob);
   const player=new Audio(url.current);audio.current=player;
   player.onended=()=>stop();player.onerror=()=>{stop();audio.current=null;if(url.current)URL.revokeObjectURL(url.current);url.current='';setReady(false);setError('音频播放失败。')};
   setReady(true);try{await player.play();setPlaying(true)}catch{setError('音频已生成，请点击播放。')}
  }catch(e){if(!abort.signal.aborted)setError(e instanceof Error?e.message:'朗读失败。')}
  finally{if(controller.current===abort)controller.current=null;if(!abort.signal.aborted)setBusy(false)}
 }
 return <div className="avatar-voice-read"><button type="button" disabled={busy||loading} onClick={()=>void play()}>
  {loading?'加载声音…':busy?'生成中…':playing?'停止朗读':ready?'播放已生成音频':choice?'分身朗读 · '+rate+' 积分':'浏览器朗读'}</button>
  {choice&&text.length>500&&<small>仅朗读前 500 字</small>}{error&&<small role="alert">{error}</small>}</div>;
}
