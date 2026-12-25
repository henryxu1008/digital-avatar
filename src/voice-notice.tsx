import {useState} from 'react';
import {AlertCircle,Info,RefreshCw,X} from 'lucide-react';
import {creditsChanged} from './account-credits-client';
import {getLanguage} from './i18n';
import type {VoiceNotice as Notice} from './reply-read-aloud';

export function VoiceNotice({notice,onDismiss}:{notice:Notice;onDismiss:()=>void}){
 const [refreshed,setRefreshed]=useState(false);
 const en=getLanguage()==='en';
 const copy={
  account:en?['Voice credits unavailable','The voice service reports insufficient available credits. Check your account balance and pending usage before retrying.']:['语音积分暂不可用','语音服务报告可用积分不足。请核对账户余额和正在处理的用量后重试。'],
  legacy:en?['Voice account needs checking','The voice service returned an outdated balance message. Refresh your account or contact an administrator if it persists.']:['语音账户需要核对','语音服务返回了旧版积分提示。请刷新账户，若仍出现请联系管理员核对服务端。'],
  busy:en?['Voice service is busy','Another request is being processed or requests are too frequent. Please try again shortly.']:['语音服务繁忙','已有任务正在处理或请求过于频繁，请稍后重试。'],
  playback:en?['Playback needs your permission','Click the read-aloud button again to play the generated audio.']:['请手动播放','浏览器阻止了自动播放，请再次点击朗读以播放已生成的音频。'],
  error:en?['Voice playback unavailable','Please try again or contact your administrator.']:['语音暂时无法播放',notice.message||'请稍后重试或联系管理员。']
 };
 const [title,detail]=copy[notice.kind];
 const Icon=notice.kind==='playback'?Info:AlertCircle;
 return <div className={'voice-notice voice-notice-'+notice.kind} role="status">
  <Icon size={18} aria-hidden="true"/><div className="voice-notice-copy"><strong>{title}</strong><span>{detail}</span>
   {refreshed&&<small>{en?'Refresh requested. Try reading again shortly.':'已请求刷新账户，请稍后重试朗读。'}</small>}
  </div>
  {(notice.kind==='account'||notice.kind==='legacy')&&<button type="button" className="voice-notice-refresh" onClick={()=>{creditsChanged();setRefreshed(true)}}><RefreshCw size={14}/>{en?'Refresh':'刷新账户'}</button>}
  <button type="button" className="voice-notice-close" aria-label={en?'Dismiss notice':'关闭提示'} onClick={onDismiss}><X size={16}/></button>
 </div>;
}
