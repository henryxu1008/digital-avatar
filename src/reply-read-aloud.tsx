import {useCallback,useEffect,useRef,useState} from 'react';

type Reply={id:string;role:string;text:string};
let speechOwner:symbol|undefined;
let cancelSpeechOwner:(()=>void)|undefined;
export function useReplyReadAloud(messages:Reply[]){
 const owner=useRef(Symbol('reply-reader'));
 const seen=useRef(new Set(messages.map(m=>m.id)));
 const active=useRef<SpeechSynthesisUtterance|undefined>(undefined);
 const [automatic,setAutomatic]=useState(false);
 const [playing,setPlaying]=useState<string>();
 const [notice,setNotice]=useState('');
 const supported=typeof window!=='undefined'&&'speechSynthesis' in window&&'SpeechSynthesisUtterance' in window;
 const stop=useCallback(()=>{
  const utterance=active.current;active.current=undefined;
  if(utterance&&speechOwner===owner.current){speechOwner=undefined;cancelSpeechOwner=undefined;window.speechSynthesis.cancel()}
  setPlaying(undefined);
 },[]);
 const play=useCallback((id:string,text:string)=>{
  if(!supported){setNotice('当前浏览器不支持朗读。');return}
  if(active.current&&speechOwner===owner.current&&playing===id){stop();return}
  const synth=window.speechSynthesis;
  cancelSpeechOwner?.();active.current=undefined;speechOwner=owner.current;cancelSpeechOwner=stop;synth.cancel();
  const utterance=new SpeechSynthesisUtterance(text);
  utterance.lang='zh-CN';
  const voice=synth.getVoices().find(v=>v.lang.toLowerCase().replace('_','-')==='zh-cn');
  if(voice)utterance.voice=voice;
  active.current=utterance;setPlaying(id);setNotice('');
  const finish=()=>{if(active.current!==utterance)return;active.current=undefined;if(speechOwner===owner.current){speechOwner=undefined;cancelSpeechOwner=undefined}setPlaying(undefined)};
  utterance.onend=finish;
  utterance.onerror=e=>{if(active.current!==utterance)return;finish();if(e.error!=='canceled'&&e.error!=='interrupted')setNotice('朗读失败，请检查浏览器的语音设置。')};
  try{synth.speak(utterance)}catch{finish();setNotice('无法启动朗读。')}
 },[supported,playing,stop]);
 useEffect(()=>{
  const fresh=messages.filter(m=>!seen.current.has(m.id));
  for(const m of messages)seen.current.add(m.id);
  if(automatic){const reply=fresh.filter(m=>m.role==='分身'&&m.text.trim()).at(-1);if(reply){
   // A new reply replaces any currently playing utterance.
   if(active.current){active.current=undefined;if(speechOwner===owner.current){speechOwner=undefined;cancelSpeechOwner=undefined;window.speechSynthesis.cancel()}setPlaying(undefined)}
   play(reply.id,reply.text);
  }}
 },[messages,automatic,play]);
 useEffect(()=>()=>{const utterance=active.current;active.current=undefined;if(utterance&&speechOwner===owner.current){speechOwner=undefined;cancelSpeechOwner=undefined;window.speechSynthesis.cancel()}},[]);
 return {supported,automatic,setAutomatic,playing,play,stop,notice};
}
export function SpeakerIcon(){return <svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9h4l5-4v14l-5-4H4zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>}
