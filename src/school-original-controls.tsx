import {useEffect,useRef,useState} from 'react';
import type {MaterialAsset} from './course-file-meta';
import {readSchoolOriginal,type SchoolOriginal} from './remote-teaching/resource-transfers';
import {actorKey} from './remote-teaching/client';
import {schoolSession} from './school-session';
import {downloadStudioFile} from './studio-download';

export function originalKey(asset?:MaterialAsset){
 const s=asset?.school;
 return s?JSON.stringify([actorKey(s.me),s.courseId,s.resourceId,s.revision,s.official,asset.id,s.file?.sha256]):asset?.id;
}
// Re-read the exact edition, never download the stale blob from an open preview.
export function DownloadSchoolOriginal({asset,source}:{asset:MaterialAsset;source:SchoolOriginal}){
 const request=useRef<AbortController|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>()=>{request.current?.abort()},[]);
 async function download(){
  if(request.current)return;
  const c=request.current=new AbortController(),s=schoolSession?.guardRead(c.signal)??c.signal;
  setBusy(true);setError('');
  try{
   const blob=await readSchoolOriginal(source,asset.id,s);
   s.throwIfAborted();
   downloadStudioFile(blob,source.file?.name??asset.originalName);
  }catch(e){if(!c.signal.aborted)setError('未能核对原件或访问权限，请重新打开资料。')}
  finally{if(!c.signal.aborted)setBusy(false);request.current=null}
 }
 return <><button type="button" onClick={()=>void download()} disabled={busy}>{busy?'正在核对原件…':'下载原件'}</button>{error&&<small role="alert">{error}</small>}</>;
}

