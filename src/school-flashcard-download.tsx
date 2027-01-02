import {useLayoutEffect,useRef,useState} from 'react';
import equal from 'fast-deep-equal';
import {schoolSession} from './school-session';
import {prepareFlashcardsPdf} from './studio-flashcard-export';
import {downloadStudioFile} from './studio-download';
import type {LearningArtifact} from './learning-artifacts';

/** Only a private, currently selected detail can provide this callback.
 * Re-read its authorized immutable contents after file creation, then release
 * the download while this detail and the same school session are still live. */
export function SchoolFlashcardDownload({scope,read,notify}:{scope:string;read:(signal:AbortSignal)=>Promise<LearningArtifact>;notify:(message:string)=>void}){
 const [busy,setBusy]=useState(false),flight=useRef<AbortController|null>(null);
 useLayoutEffect(()=>{setBusy(false);return ()=>{flight.current?.abort();flight.current=null}},[scope]);
 async function save(){
  if(flight.current)return;
  const ctl=flight.current=new AbortController(),session=schoolSession;
  setBusy(true);
  try{
   if(!session?.active)throw Error('成果已不可访问，请重新登录。');
   const signal=session.guardRead(AbortSignal.any([ctl.signal,AbortSignal.timeout(40000)]));
   const assertCurrent=()=>{signal.throwIfAborted();if(!session.active||session.expires<=Date.now())throw Error('校园会话已失效。')};
   assertCurrent();const item=await read(signal);assertCurrent();
   const {file,filename}=prepareFlashcardsPdf(item);
   assertCurrent();const current=await read(signal);assertCurrent();
   if(!equal(item,current))throw Error('闪卡已变更，请重新打开成果。');
   downloadStudioFile(file,filename);
  }catch(e){if(!ctl.signal.aborted)notify(e instanceof Error&&e.name!=='AbortError'?e.message:'未能核对原成果，未下载文件。')}
  finally{if(flight.current===ctl){flight.current=null;if(!ctl.signal.aborted)setBusy(false)}}
 }
 return <button type="button" disabled={busy} onClick={()=>void save()}>{busy?'正在准备文件…':'下载 PDF'}</button>;
}
