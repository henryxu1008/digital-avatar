import {useEffect,useLayoutEffect,useState,useSyncExternalStore,type ReactNode} from 'react';
import type {Store} from './identity';
import {safetyPolicies} from './content-safety';
import './chat-stream-preview.css';

// Only the pending bubble subscribes. Deltas never reach the conversation,
// billing, speech or Markdown paths, and don't re-render the whole workspace.
function createPreview(){
 let text='',frame:number|undefined;
 const listeners=new Set<()=>void>();
 function publish(){frame=undefined;for(const listener of listeners)listener()}
 return {
  subscribe(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener)}},
  snapshot:()=>text,
  onDelta(delta:string){
   text+=delta;
   if(frame===undefined)frame=requestAnimationFrame(publish);
  },
  clear(){
   if(frame!==undefined)cancelAnimationFrame(frame);
   text='';publish();
  }
 };
}
export function useChatPreview(){
 const [stream]=useState(createPreview);
 useEffect(()=>stream.clear,[stream]);
 return stream;
}

export function ChatStreamPreview({stream,store,className='',onUpdate,children}:{
 stream:ReturnType<typeof useChatPreview>;store:Store;className?:string;onUpdate?:()=>void;children?:ReactNode;
}){
 const text=useSyncExternalStore(stream.subscribe,stream.snapshot,stream.snapshot);
 // A blocked term may span fragments. When this client filters output, wait
 // for the existing full-answer check before exposing any of the text.
 const filtered=store.safetyRules?.some(rule=>rule.enabled&&rule.scope==='对话输出')&&safetyPolicies(store)['对话输出'].enabled;
 const preview=filtered?'':text;
 useLayoutEffect(()=>{if(preview)onUpdate?.()},[preview]);
 return preview?<div className={className} aria-busy="true" aria-live="off" translate="no"><span className="chat-stream-preview">{preview}</span></div>:<>{children}</>;
}
