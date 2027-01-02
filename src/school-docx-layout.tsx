import {useEffect,useRef,useState} from 'react';
import type {MaterialAsset} from './course-file-meta';
import type {SchoolOriginal} from './remote-teaching/resource-transfers';
import {readSchoolOriginal} from './remote-teaching/resource-transfers';
import {schoolSession} from './school-session';
import {checkDocxLayoutPackage} from './school-docx-package';

export function SchoolDocxLayout({asset,source,zoom,onClose}:{asset:MaterialAsset;source:SchoolOriginal;zoom:number;onClose:()=>void}){
 const dismiss=useRef(onClose);dismiss.current=onClose;
 const frame=useRef<HTMLIFrameElement>(null),port=useRef<MessagePort|null>(null),lastZoom=useRef(zoom);
 const [html,setHtml]=useState(''),[state,setState]=useState<'loading'|'ready'|'error'>('loading');
 const start=useRef<(()=>void)|null>(null);
 useEffect(()=>{
  const controller=new AbortController(),signal=schoolSession?.guardRead(controller.signal)??controller.signal;
  let timeout=0,disposed=false;
  const close=()=>{clearTimeout(timeout);start.current=null;port.current?.close();port.current=null};
  const fail=()=>{close();if(!disposed){setHtml('');setState('error')}};
  signal.addEventListener('abort',fail,{once:true});
  void (async()=>{
   try{
    if(asset.size>12*1024*1024)throw Error('size');
    const [blob,{docxSandbox}]=await Promise.all([readSchoolOriginal(source,asset.id,signal),import('./school-docx-sandbox')]);
    signal.throwIfAborted();
    const bytes=await blob.arrayBuffer();checkDocxLayoutPackage(new Uint8Array(bytes));signal.throwIfAborted();
    let started=false;
    start.current=()=>{
     if(started||signal.aborted||!frame.current?.contentWindow)return;
     started=true;
     const ch=new MessageChannel();port.current=ch.port1;
     ch.port1.onmessage=({data})=>{
      if(signal.aborted)return;
      if(data?.close===true){dismiss.current();return}
      if(data?.ready===true){ch.port1.postMessage({bytes,zoom:lastZoom.current},[bytes]);return}
      if(data?.ok===true){clearTimeout(timeout);setState('ready')}
      else fail();
     };
     ch.port1.start();frame.current.contentWindow.postMessage('open-docx','*',[ch.port2]);
    };
    setHtml(docxSandbox());timeout=window.setTimeout(fail,30000);
   }catch{fail()}
  })();
  return ()=>{disposed=true;signal.removeEventListener('abort',fail);controller.abort();close()};
 },[asset.id,source.resourceId,source.revision]); // Parent keys on the complete school identity.
 useEffect(()=>{lastZoom.current=zoom;port.current?.postMessage({zoom})},[zoom]);
 return <div className="school-docx-layout" aria-busy={state==='loading'}>
 {state==='error'?<p role="status">此文件无法进行本地版式预览。可查看提取文本或下载原件。</p>:<>
 <p className="document-preview-note" role="status">{state==='loading'?'正在本机生成版式预览…':'本地 Word 兼容预览；字体和分页可能与原应用不同。'}</p>
 {html&&<iframe title="Word 版式预览" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={html} ref={frame} onLoad={()=>start.current?.()}/>}</>}
 </div>;
}

