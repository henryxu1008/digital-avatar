import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {preferencesPath,preferenceView} from '../shared/school-preferences';
import type {Me} from '../shared/teaching-api';
import {request,TeachingError} from './remote-teaching/client';
import {applyDefaultLanguage,translate,type Language} from './i18n';

type Controls={busy:boolean;error:string;choose:(language:Language)=>void;refresh:()=>void};
const context=createContext<Controls|null>(null);
export const useSchoolLanguage=()=>useContext(context);
export function SchoolLanguage({me,children}:{me:Me;children:ReactNode}){
 const current=useRef(me);current.current=me;
 const controller=useRef<AbortController|null>(null),seq=useRef(0),locked=useRef(false);
 const [v,set]=useState<{revision?:number;busy:boolean;error:string}>({busy:true,error:''});
 const read=useCallback(async()=>{
  const c=controller.current;if(!c||c.signal.aborted||locked.current)return;
  if(!current.current.personalLanguage)return;
  const n=++seq.current;
  try{
   const data=await request(preferencesPath,preferenceView,current.current,c.signal);
   if(n===seq.current&&!c.signal.aborted){applyDefaultLanguage(data.language??'zh',true);set({revision:data.revision,busy:false,error:''})}
  }catch{if(n===seq.current&&!c.signal.aborted)set({busy:false,error:'无法读取校园语言偏好'})}
 },[]);
 useLayoutEffect(()=>{
  const c=new AbortController();controller.current=c;applyDefaultLanguage('zh',true);
  return ()=>{++seq.current;c.abort();controller.current=null;applyDefaultLanguage('zh',true)};
 },[read]);
 useEffect(()=>{if(!me.personalLanguage)return;void read();window.addEventListener('focus',read);window.addEventListener('online',read);
  return ()=>{window.removeEventListener('focus',read);window.removeEventListener('online',read)}},[read,!!me.personalLanguage]);
 async function choose(language:Language){
  const c=controller.current;if(!c||c.signal.aborted||locked.current||v.revision===undefined)return;
  locked.current=true;++seq.current;set({...v,busy:true,error:''});
  try{
   const data=await request(preferencesPath,preferenceView,current.current,c.signal,{id:crypto.randomUUID(),command:{kind:'personalLanguage',body:{expectedRevision:v.revision,language}}});
   if(!c.signal.aborted){applyDefaultLanguage(data.language??'zh',true);set({revision:data.revision,busy:false,error:''})}
  }catch(e){if(!c.signal.aborted)set({busy:false,error:e instanceof TeachingError&&e.status===409?'偏好已在其他设备变更，请刷新':'保存结果未确认，请刷新核对'})}
  finally{locked.current=false}
 }
 // Older school servers support only a session-local language; never persist it into another user's browser profile.
 const controls=me.personalLanguage?{busy:v.busy,error:translate(v.error),choose,refresh:read}:{busy:false,error:'',choose:(language:Language)=>applyDefaultLanguage(language,true),refresh:()=>{}};
 return <context.Provider value={controls}>{children}</context.Provider>;
}
