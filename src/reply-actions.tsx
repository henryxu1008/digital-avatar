import {useEffect,useRef,useState} from 'react';
import {SpeakerIcon} from './reply-read-aloud';
import {AvatarVoiceReadButton} from './avatar-voice-read';

async function copyText(text:string){
 if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(text);return}catch{/* Try the local selection fallback. */}}
 const previous=document.activeElement as HTMLElement|null;
 const field=document.createElement('textarea');field.value=text;field.readOnly=true;
 field.style.cssText='position:fixed;left:-9999px;top:0';
 document.body.appendChild(field);field.select();
 try{if(!document.execCommand('copy'))throw Error('复制失败')}
 finally{field.remove();previous?.focus()}
}
export function ReplyActions({id,text,playing,supported,onPlay,voiceAvatarId,officialVoiceId,voiceService,hideVoice,managedPlayback,voiceUnavailable}:{id:string;text:string;playing?:string;supported:boolean;onPlay:(id:string,text:string)=>void;voiceAvatarId?:number;officialVoiceId?:string;voiceService?:{id:string;version:string};hideVoice?:boolean;managedPlayback?:boolean;voiceUnavailable?:boolean}){
 const [status,setStatus]=useState('');
 const timer=useRef<number|undefined>(undefined);
 useEffect(()=>()=>window.clearTimeout(timer.current),[]);
 async function copy(){
  window.clearTimeout(timer.current);
  try{await copyText(text);setStatus('已复制')}
  catch{setStatus('复制失败，请选中回复内容手动复制。')}
  timer.current=window.setTimeout(()=>setStatus(''),4000);
 }
 return <div className="market-reply-actions">
  {hideVoice?null:voiceUnavailable?<button type="button" className="market-read-button" disabled title="该服务尚未挂载可公开播放的音色"><SpeakerIcon/>语音暂不可用</button>:officialVoiceId&&!managedPlayback?<AvatarVoiceReadButton presetId={officialVoiceId} text={text} service={voiceService}/>:voiceAvatarId!==undefined?<AvatarVoiceReadButton avatarId={voiceAvatarId} text={text}/>:<button type="button" className="market-read-button" disabled={!supported} title={!supported?'当前浏览器不支持朗读':undefined} onClick={()=>onPlay(id,text)}><SpeakerIcon/>{playing===id?'停止朗读':'朗读'}</button>}
  <button type="button" className="market-copy-button" onClick={()=>void copy()}><svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>复制</button>
  {status&&<small role="status">{status}</small>}
 </div>;
}
