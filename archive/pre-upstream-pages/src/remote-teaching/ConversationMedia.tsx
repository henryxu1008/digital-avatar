import {useEffect,useRef,useState} from 'react';
import {roomsPath,conversationSchema,type Message} from '../../shared/conversation-api.ts';
import {resourcePath,resourceSchema,type ResourcePin} from '../../shared/resource-api.ts';
import {schoolSession} from '../school-session.ts';
import type {Session} from './ResourceChoices';
import {readResourceBlob} from './resource-transfers.ts';
import {request,errorMessage,TeachingError,actorKey} from './client.ts';

type Props={session:Session;message:Message;conversationId:string;before?:number};
const formats:Record<string,string>={
 jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',wav:'audio/wav',mp3:'audio/mpeg',
};
type Preview={name:string;type:string;url:string};
const stale=()=>new TeachingError(409,'消息或附件已变化，请核对最新版本。');
async function currentMessage({session,message,conversationId,before}:Props,signal:AbortSignal){
 const data=await request(roomsPath+'/'+conversationId+(before?'?before='+before:''),conversationSchema,session.me,signal);
 const current=data.messages.find(m=>m.seq===message.seq);
 if(data.room.conversationId!==conversationId||!current||current.redacted||current.role!==message.role||
    current.authorId!==message.authorId||current.text!==message.text)throw stale();
 return current;
}

function AttachmentMedia(props:Props){
 const {session,message}=props;
 const [preview,show]=useState<Preview>();
 const [error,report]=useState(''),[busy,lock]=useState(false);
 const active=useRef<AbortController|null>(null);
 const url=useRef('');
 function close(){
  active.current?.abort();active.current=null;
  if(url.current)URL.revokeObjectURL(url.current);
  url.current='';
  show(undefined);lock(false);report('');
 }
 useEffect(()=>close,[]);
 async function open(pin:ResourcePin){
  close();
  const controller=new AbortController();
  active.current=controller;
  const signal=schoolSession?.guardRead(controller.signal)??controller.signal;
  signal.addEventListener('abort',()=>{if(active.current===controller&&!controller.signal.aborted)close()},{once:true});
  lock(true);
  try{
   const item=await request(resourcePath+'/'+pin.resourceId,resourceSchema,session.me,signal);
   if(!item.available||!item.file||item.resourceId!==pin.resourceId||item.revision!==pin.revision)throw stale();
   const name=item.file.name,ext=name.slice(name.lastIndexOf('.')+1).toLowerCase();
   if(!Object.hasOwn(formats,ext)||item.file.size>25*1024*1024)
    throw new TeachingError(400,'支持预览 25 MiB 以内的图片和 MP3、WAV 音频。其他附件请下载查看。');
   const blob=await readResourceBlob(session.me,item,item.file,signal);
   const current=await currentMessage(props,signal);
   if(!current.attachments.some(p=>p.resourceId===pin.resourceId&&p.revision===pin.revision))throw stale();
   signal.throwIfAborted();
   const type=formats[ext];
   url.current=URL.createObjectURL(blob.slice(0,blob.size,type));
   show({name,type,url:url.current});
  }catch(error){if(!signal.aborted)report(errorMessage(error))}
  finally{if(!signal.aborted)lock(false)}
 }
 return <>
  <div className="rt-row">
   {message.attachments.map((pin,i)=><button key={pin.resourceId} type="button" disabled={busy}
    onClick={()=>void open(pin)}>预览图片或音频 {i+1}</button>)}
   {(preview||busy)&&<button type="button" onClick={close}>关闭媒体预览</button>}
  </div>
  {preview&&(preview.type.startsWith('image/')?
   <img src={preview.url} alt={preview.name} style={{maxWidth:'100%',maxHeight:'40vh',objectFit:'contain'}}/>:
   <audio controls preload="metadata" src={preview.url} aria-label={preview.name} style={{maxWidth:'100%'}}/>)}
  {error&&<small role="alert">{error}</small>}
 </>;
}

// Campus voice pins are user-chosen aliases. Never route them to a private
// clone, a different voice, a charged preview service or a remote engine.
function LocalVoice(props:Props){
 const [playing,play]=useState(false),[error,report]=useState('');
 const active=useRef<AbortController|null>(null);
 const speech=useRef<SpeechSynthesisUtterance|undefined>(undefined);
 function stop(){
  active.current?.abort();active.current=null;
  if(speech.current){
   speech.current.onend=null;speech.current.onerror=null;speech.current=undefined;
   window.speechSynthesis.cancel();
  }
  play(false);
 }
 useEffect(()=>stop,[]);
 async function read(){
  if(active.current){stop();return}
  const controller=new AbortController();
  active.current=controller;
  const signal=schoolSession?.guardRead(controller.signal)??controller.signal;
  signal.addEventListener('abort',()=>{if(active.current===controller&&!controller.signal.aborted)stop()},{once:true});
  play(true);report('');
  try{
   const current=await currentMessage(props,signal);
   signal.throwIfAborted();
   const voice=current.voice,selected=props.message.voice;
   if(!voice||!selected||voice.resourceId!==selected.resourceId||voice.revision!==selected.revision||
     voice.alias!==selected.alias)throw stale();
   const system=window.speechSynthesis;
   const options=system?.getVoices().filter(v=>v.localService&&(v.voiceURI===voice.alias||v.name===voice.alias));
   if(!options||options.length!==1)throw new TeachingError(409,'本机没有唯一匹配的离线音色，请核对音色别名。');
   if(system.speaking||system.pending)throw new TeachingError(409,'请先停止其他朗读。');
   const utterance=new SpeechSynthesisUtterance(current.text);
   utterance.voice=options[0];utterance.lang=options[0].lang;
   utterance.onend=()=>{speech.current=undefined;stop()};
   utterance.onerror=()=>{speech.current=undefined;stop();report('本机朗读失败。')};
   speech.current=utterance;
   system.speak(utterance);
  }catch(e){if(!signal.aborted){stop();report(errorMessage(e))}}
 }
 return <>
  <button type="button" onClick={()=>void read()}>{playing?'停止朗读':'本机离线朗读'}</button>
  {error&&<small role="alert">{error}</small>}
 </>;
}

export default function ConversationMedia(props:Props){
 const {session,message,conversationId}=props;
 if(message.redacted||!message.attachments.length&&!message.voice)return null;
 const id=actorKey(session.me)+conversationId+message.seq;
 return <>
  {!!message.attachments.length&&<AttachmentMedia key={id+JSON.stringify(message.attachments)} {...props}/>}
  {message.voice&&message.role==='assistant'&&<LocalVoice key={id+JSON.stringify(message.voice)} {...props}/>}
 </>;
}
