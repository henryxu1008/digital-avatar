import {Volume2,VolumeX,ChevronDown,Check,Headphones} from 'lucide-react';
import {useEffect,useRef} from 'react';
import type {useReplyReadAloud} from './reply-read-aloud';
import {translate as t} from './i18n';
import './conversation-voice-controls.css';

type Reader=ReturnType<typeof useReplyReadAloud>;
export function ConversationVoiceControls({reader,lockedVoice=false,avatarVoice=false}:{reader:Reader;lockedVoice?:boolean;avatarVoice?:boolean}){
 const {supported,automatic,setAutomatic,voices,voiceId,setVoiceId,stop,play,playing,loading,catalogError,reload}=reader;
 const selected=voices.find(v=>v.id===voiceId);
 const menu=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{if(reader.notice&&menu.current)menu.current.open=false},[reader.notice]);
 useEffect(()=>{
  const close=(e:PointerEvent)=>{if(menu.current?.open&&!menu.current.contains(e.target as Node))menu.current.open=false};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&menu.current?.open){menu.current.open=false;menu.current.querySelector('summary')?.focus()}};
  document.addEventListener('pointerdown',close);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape)};
 },[]);
 if(avatarVoice)return <div className="conversation-voice-controls is-avatar-voice">
  <button type="button" className="conversation-voice-toggle" aria-pressed={automatic} aria-label={t(automatic?'关闭声音':'开启声音')}
   title={!supported&&!automatic?t('该分身尚未配置可播放声音'):undefined} disabled={!supported&&!automatic}
   onClick={()=>{if(automatic)stop();setAutomatic(!automatic)}}>
   {automatic?<Volume2 size={16}/>:<VolumeX size={16}/>} {t(automatic?'关闭声音':'开启声音')}
  </button>
 </div>;
 if(lockedVoice)return <div className="conversation-voice-controls is-locked">
  <button type="button" className="conversation-voice-toggle" role="switch" aria-checked={automatic}
   disabled={!supported&&!automatic} onClick={()=>{if(automatic)stop();setAutomatic(!automatic)}}>
   <span>{t('自动朗读')}</span><span className="voice-switch-track" aria-hidden="true"><span/></span>
  </button>
 </div>;
 return <div className="conversation-voice-controls">
  <button type="button" className="conversation-voice-toggle" aria-pressed={automatic} disabled={!supported&&!automatic}
   onClick={()=>{if(automatic)stop();setAutomatic(!automatic)}}>
   {automatic?<Volume2 size={16}/>:<VolumeX size={16}/>} {t(automatic?'关闭语音播放':'开启语音播放')}
  </button>
  {lockedVoice?<span className="muted">{selected?.name||t('挂载音色暂不可用')}</span>:<details ref={menu} className="conversation-voice-menu">
   <summary><ChevronDown size={14}/>{selected?.name||t('官方声音库')}</summary>
   <div className="conversation-voice-popover">
    {loading?<small role="status">{t('正在加载官方音色…')}</small>:voices.length?<>
     <div className="conversation-voice-popover-heading"><strong>{t('选择声音')}</strong><small>{t('用于朗读对话回复')}</small></div>
     <div className="conversation-voice-options" role="radiogroup" aria-label={t('选择声音')}>
      {voices.map(v=><button key={v.id} type="button" role="radio" aria-checked={voiceId===v.id}
       className={voiceId===v.id?'is-selected':''} onClick={()=>{if(voiceId!==v.id){stop();setVoiceId(v.id)}}}>
       <span className="conversation-voice-option-icon" aria-hidden="true"><Volume2 size={15}/></span>
       <span className="conversation-voice-option-copy"><b>{v.name}</b><small>{v.description||t('官方音色')}</small></span>
       {voiceId===v.id&&<Check size={16} className="conversation-voice-option-check" aria-hidden="true"/>}
      </button>)}
     </div>
     <button type="button" className="conversation-voice-preview" onClick={()=>play('voice-preview',t('你好，欢迎使用智能对话。'))}>
      <Headphones size={15}/>{t(playing==='voice-preview'?'停止朗读':'试听当前声音')}
     </button>
    </>:<><small role="status">{catalogError||t('暂无可用官方音色，请联系管理员。')}</small>
     <button type="button" onClick={reload}>{t('重新加载')}</button></>}
   </div>
  </details>}
 </div>;
}
