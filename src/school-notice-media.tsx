import {useEffect,useState} from 'react';
import {noticeMime,type NoticeFile} from '../shared/school-notice-media';
import {noticesPath} from '../shared/school-announcements';
import {fileInfoSchema} from '../shared/resource-files';
import type {Me} from '../shared/teaching-api';
import {actorKey,base,request} from './remote-teaching/client';
import {checksum} from './remote-teaching/resource-transfers';
import {schoolFetch,schoolSession} from './school-session';

export type NoticeSource={me:Me;id:string;version:number};
export function SchoolNoticeMedia({source,file}:{source:NoticeSource;file:NoticeFile}){
 const {me,id,version}=source,actor=actorKey(me),key=[actor,id,version,file.id,file.sha256].join('|');
 const [open,setOpen]=useState(''),[view,setView]=useState({key:'',url:'',error:''});
 useEffect(()=>{
  if(open!==key)return;
  const controller=new AbortController(),guard=schoolSession?.guardRead(controller.signal)??controller.signal;
  const signal=AbortSignal.any([guard,AbortSignal.timeout(90000)]);
  let objectUrl='',alive=true;
  function retire(){controller.abort();if(objectUrl){URL.revokeObjectURL(objectUrl);objectUrl=''}if(alive){setOpen('');setView({key:'',url:'',error:''})}}
  function hidden(){if(document.hidden)retire()}
  guard.addEventListener('abort',retire);document.addEventListener('visibilitychange',hidden);
  const path=noticesPath+'/'+id+'/versions/'+version+'/files/'+file.id;
  const verify=async()=>{
   const f=await request(path,fileInfoSchema,me,guard);
   if(f.fileId!==file.id||f.name!==file.name||f.size!==file.size||f.sha256!==file.sha256||f.purpose!=='announcement')throw Error('公告附件已变更。');
  };
  let checking=false;
  const recheck=()=>{if(!alive||!objectUrl||checking)return;checking=true;void verify().catch(retire).finally(()=>{checking=false})};
  const timer=setInterval(recheck,30000);window.addEventListener('focus',recheck);window.addEventListener('school-authority-checked',recheck);
  void (async()=>{
   const r=await schoolFetch(base+path+'/content',{headers:{'X-Teaching-Actor':actor},cache:'no-store',redirect:'error',credentials:'same-origin',signal});
   if(!r.ok)throw Error('此版本的公告附件不可用。');
   const blob=await r.blob();
   if(blob.size!==file.size||await checksum(blob,signal)!==file.sha256)throw Error('公告附件校验失败。');
   await verify();signal.throwIfAborted();
   if(!alive||document.hidden)return;
   objectUrl=URL.createObjectURL(blob.slice(0,blob.size,noticeMime(file.name)));setView({key,url:objectUrl,error:''});
  })().catch(e=>{if(alive&&!guard.aborted)setView({key,url:'',error:e instanceof Error?e.message:'公告附件暂不可用。'})});
  return ()=>{alive=false;window.removeEventListener('focus',recheck);window.removeEventListener('school-authority-checked',recheck);clearInterval(timer);guard.removeEventListener('abort',retire);document.removeEventListener('visibilitychange',hidden);controller.abort();retire()};
 },[open,key]);
 const url=open===key&&view.key===key?view.url:'';
 return <div className="announcement-media-view"><button type="button" onClick={()=>{setView({key:'',url:'',error:''});setOpen(open===key?'':key)}}>{open===key?'收起附件':'查看附件'}：{file.name}</button>
  {open===key&&!url&&<small role="status">{view.key===key&&view.error||'正在核对附件…'}</small>}
  {url&&(file.kind==='image'?<img src={url} alt={file.name}/>:file.kind==='audio'?<audio src={url} controls preload="metadata" aria-label={file.name}/>:<video src={url} controls playsInline preload="metadata" aria-label={file.name}/>)}
 </div>;
}
