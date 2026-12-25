import {useCallback,useEffect,useRef,useState} from 'react';
import {previewOfficialVoice,previewVoice,getVoiceSelection,voiceRequest,VoiceServiceError,reviewVoiceSelection,previewReviewVoice} from './avatar-voice-client';
import {creditsChanged} from './account-credits-client';
import type {VoiceCatalog,VoiceChoice} from './avatar-voice-client';

type Reply={id:string;role:string;text:string};
export type VoiceNotice={kind:'account'|'legacy'|'busy'|'playback'|'error';message?:string};
function voiceNotice(error:unknown):VoiceNotice{
 if(error instanceof VoiceServiceError){
  if(error.legacyBalance)return {kind:'legacy'};
  if(error.status===402)return {kind:'account'};
  if(error.status===423||error.status===429)return {kind:'busy'};
 }
 return {kind:'error',message:error instanceof Error?error.message:undefined};
}
let cancelSpeechOwner:(()=>void)|undefined;

// The official preview endpoint accepts at most 500 characters per request.
function speechParts(text:string){
 const parts:string[]=[];
 let rest=text.trim();
 while(rest.length>500){
  const head=rest.slice(0,500);
  const boundary=Math.max(...['。','！','？','\n','. ','! ','? '].map(mark=>head.lastIndexOf(mark)));
  const end=boundary>=250?boundary+1:500;
  parts.push(rest.slice(0,end));rest=rest.slice(end).trimStart();
 }
 if(rest)parts.push(rest);
 return parts;
}

export function useReplyReadAloud(messages:Reply[],options?:{scope?:string;preferenceKey?:string;newlyCreatedScope?:string;avatarId?:number;reviewVoice?:{ownerId:string;avatarId:number};publishedVoice?:{presetId:string;service:{id:string;version:string}};disabled?:boolean}){
 const seen=useRef(new Set(messages.map(m=>m.id)));
 const scope=useRef(options?.scope);
 const job=useRef<AbortController|null>(null);
 const audio=useRef<HTMLAudioElement|null>(null);
 const url=useRef('');
 const playingRef=useRef<string|undefined>(undefined);
 const blockedId=useRef<string|undefined>(undefined);
 const [automatic,setAutomatic]=useState(false);
 const [playing,setPlaying]=useState<string>();
 const [notice,setNotice]=useState<VoiceNotice|null>(null);
 const dismissNotice=useCallback(()=>setNotice(null),[]);
 const [catalog,setCatalog]=useState<VoiceCatalog>();
 const [catalogError,setCatalogError]=useState('');
 const [loading,setLoading]=useState(true);
 const [voiceId,setVoiceId]=useState(()=>{try{return options?.preferenceKey?localStorage.getItem('official-reply-voice:'+options.preferenceKey)||'':''}catch{return ''}});
 const voices=catalog?.enabled===false?[]:catalog?.presets||[];
 const publishedPreset=options?.publishedVoice?.presetId,publishedId=options?.publishedVoice?.service.id,publishedVersion=options?.publishedVoice?.service.version;
 const [avatarChoice,setAvatarChoice]=useState<VoiceChoice>(null);
 const [avatarVoiceName,setAvatarVoiceName]=useState('');
 const [reviewAvailable,setReviewAvailable]=useState(false);
 const reviewOwner=options?.reviewVoice?.ownerId,reviewAvatar=options?.reviewVoice?.avatarId;
 const supported=reviewOwner!==undefined?reviewAvailable:options?.avatarId!==undefined?!!avatarChoice:voices.some(v=>v.id===voiceId);
 const [revision,setRevision]=useState(0);
 const reload=useCallback(()=>setRevision(n=>n+1),[]);
 useEffect(()=>{
  if(options?.disabled){setLoading(false);return}
  const abort=new AbortController();setLoading(true);setCatalogError('');setCatalog(undefined);
  setReviewAvailable(false);setAvatarVoiceName('');
  if(reviewOwner!==undefined&&reviewAvatar!==undefined){
   void reviewVoiceSelection(reviewOwner,reviewAvatar,abort.signal).then(result=>{
    if(!abort.signal.aborted){setReviewAvailable(result.available);setAvatarVoiceName(result.name||'已关联声音')}
   }).catch(e=>{if(!abort.signal.aborted)setCatalogError(e instanceof Error?e.message:'声音服务暂不可用。')})
    .finally(()=>{if(!abort.signal.aborted)setLoading(false)});
   return()=>abort.abort();
  }
  const load=options?.avatarId!==undefined?getVoiceSelection(options.avatarId).then(({catalog:c,list})=>{
   if(abort.signal.aborted)return c;
   const choice=list.selectionUnavailable?null:list.selected;
   setAvatarChoice(choice);
   setAvatarVoiceName(choice?.kind==='clone'?list.clones.find(v=>v.id===choice.id)?.name||'已关联声音':c.presets.find(v=>v.id===choice?.id)?.name||'已关联声音');
   return c;
  }):voiceRequest<VoiceCatalog>(undefined,abort.signal);
  load.then(c=>{
   if(abort.signal.aborted)return;
   setCatalog(c);
   setVoiceId(old=>publishedPreset?(c.enabled!==false&&c.presets.some(v=>v.id===publishedPreset)?publishedPreset:''):c.enabled!==false&&c.presets.some(v=>v.id===old)?old:c.enabled!==false?c.presets[0]?.id||'':'');
  }).catch(e=>{if(!abort.signal.aborted)setCatalogError(e instanceof Error?e.message:'声音服务暂不可用。')})
   .finally(()=>{if(!abort.signal.aborted)setLoading(false)});
  return()=>abort.abort();
 },[revision,options?.avatarId,reviewOwner,reviewAvatar,publishedPreset,options?.disabled]);
 useEffect(()=>{try{if(options?.preferenceKey&&catalog)localStorage.setItem('official-reply-voice:'+options.preferenceKey,voiceId)}catch{}},[voiceId,options?.preferenceKey,catalog]);
 const stop=useCallback(()=>{
  job.current?.abort();job.current=null;
  if(audio.current){audio.current.pause();audio.current.onended=null;audio.current.onerror=null;audio.current=null}
  if(url.current){URL.revokeObjectURL(url.current);url.current=''}
  if(cancelSpeechOwner===stop)cancelSpeechOwner=undefined;
  playingRef.current=undefined;blockedId.current=undefined;setPlaying(undefined);
 },[]);
 const play=useCallback((id:string,text:string)=>{
  if(playingRef.current===id){stop();return}
  if(!supported||!text.trim()){setNotice({kind:'error',message:'请先选择可用的官方音色。'});return}
  if(blockedId.current===id&&audio.current){
   const player=audio.current;
   blockedId.current=undefined;playingRef.current=id;setPlaying(id);setNotice(null);
   void player.play().catch(()=>{if(audio.current===player){blockedId.current=id;playingRef.current=undefined;setPlaying(undefined);setNotice({kind:'playback'})}});
   return;
  }
  cancelSpeechOwner?.();stop();
  const controller=new AbortController();job.current=controller;cancelSpeechOwner=stop;
  playingRef.current=id;setPlaying(id);setNotice(null);
  const parts=speechParts(text);
  const run=async(index:number)=>{
   if(controller.signal.aborted)return;
   if(index>=parts.length){stop();return}
   try{
    const result=reviewOwner!==undefined&&reviewAvatar!==undefined?await previewReviewVoice(reviewOwner,reviewAvatar,parts[index],controller.signal):options?.avatarId!==undefined&&avatarChoice?await previewVoice(options.avatarId,avatarChoice,parts[index],controller.signal):await previewOfficialVoice(voiceId,parts[index],controller.signal,publishedId&&publishedVersion?{id:publishedId,version:publishedVersion}:undefined);
    if(controller.signal.aborted)return;
    if(url.current)URL.revokeObjectURL(url.current);
    url.current=URL.createObjectURL(result.blob);
    const player=new Audio(url.current);audio.current=player;
    player.onended=()=>void run(index+1);
    player.onerror=()=>{stop();setNotice({kind:'error',message:'音频播放失败，请重试。'})};
    try{await player.play()}catch{
     if(!controller.signal.aborted){
      blockedId.current=id;playingRef.current=undefined;setPlaying(undefined);
      setNotice({kind:'playback'});
     }
    }
   }catch(e){if(!controller.signal.aborted){stop();if(e instanceof VoiceServiceError&&e.status===402)creditsChanged();setNotice(voiceNotice(e))}}
  };
  void run(0);
 },[supported,voiceId,stop,options?.avatarId,avatarChoice,reviewOwner,reviewAvatar,publishedId,publishedVersion]);
 useEffect(()=>{
  if(scope.current!==options?.scope){
   scope.current=options?.scope;seen.current=new Set();setNotice(null);
   if(options?.scope!==options?.newlyCreatedScope){for(const m of messages)seen.current.add(m.id);stop();return}
  }
  const fresh=messages.filter(m=>!seen.current.has(m.id));
  for(const m of messages)seen.current.add(m.id);
  if(automatic&&supported){
   const reply=fresh.filter(m=>(m.role==='分身'||m.role==='assistant')&&m.text.trim()).at(-1);
   if(reply){stop();play(reply.id,reply.text)}
  }
 },[messages,automatic,supported,play,stop,options?.scope,options?.newlyCreatedScope]);
 useEffect(()=>()=>stop(),[stop]);
 useEffect(()=>{if(!supported&&automatic)setAutomatic(false)},[supported,automatic]);
 return {avatarVoiceName,supported,automatic,setAutomatic,playing,play,stop,notice,dismissNotice,voices,voiceId,setVoiceId,loading,catalog,catalogError,reload};
}
export function SpeakerIcon(){return <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9h4l5-4v14l-5-4H4zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>}
