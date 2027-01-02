import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {liveRuntimeValues} from './runtime-settings';

function attachmentSize(bytes:number){return bytes<1024?bytes+' B':bytes<1024*1024?(bytes/1024).toFixed(1)+' KB':(bytes/(1024*1024)).toFixed(1)+' MB'}
function attachmentLabel(name:string){
 const match=name.match(/^(课程图片|学习图片)\s*-\s*[\da-f]{8}-[\da-f-]{27,}\.([a-z\d]+)$/i);
 return match?`${match[1]}.${match[2].toLowerCase()}`:name;
}
export type ChatAttachment={id:string;name:string;size:number;type:string};
const allowed=/\.(png|jpe?g|gif|webp|bmp|pdf|docx?|pptx?|xlsx?|csv|txt|md|zip|rar|7z|mp3|wav|m4a|mp4|mov)$/i;
export function attachmentIssue(file:File,limit=liveRuntimeValues().attachmentLimitMB):string|undefined{
 if(!allowed.test(file.name)||file.name.length>200||!file.size||file.size>limit*1024*1024)return '请选择支持的非空图片、文档、音视频或压缩包，文件名最多 200 字，单个文件不超过 '+limit+' MB。';
}
function database():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{
 const request=indexedDB.open('digital-avatar-chat-files',1);
 request.onupgradeneeded=()=>request.result.createObjectStore('files');
 request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
})}
async function access<T>(mode:IDBTransactionMode,op:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
 const db=await database();return new Promise((resolve,reject)=>{
  const tx=db.transaction('files',mode),req=op(tx.objectStore('files'));let value:T;
  req.onsuccess=()=>{value=req.result};tx.oncomplete=()=>{db.close();resolve(value)};
  tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||new Error('附件存储失败'))};
 });
}
export async function storeChatAttachment(file:File,limit=liveRuntimeValues().attachmentLimitMB):Promise<ChatAttachment>{
 const issue=attachmentIssue(file,limit);if(issue)throw new Error(issue);
 const item={id:crypto.randomUUID(),name:file.name,size:file.size,type:file.type};
 await access('readwrite',s=>s.put(file,item.id));return item;
}
export async function removeChatAttachment(id:string){await access('readwrite',s=>s.delete(id))}
export async function copyChatAttachment(attachment:ChatAttachment,limit=liveRuntimeValues().attachmentLimitMB):Promise<ChatAttachment>{
 const blob=await access<Blob|undefined>('readonly',s=>s.get(attachment.id));
 if(!blob)throw new Error('原图片附件已不在当前浏览器中，请重新生成图片。');
 return storeChatAttachment(new File([blob],attachment.name,{type:attachment.type||blob.type}),limit);
}
export function PendingAttachment({file,onRemove,disabled=false}:{file:File;onRemove:()=>void;disabled?:boolean}){
 const [url,setUrl]=useState('');
 useEffect(()=>{
  if(!/\.(png|jpe?g|gif|webp|bmp)$/i.test(file.name))return;
  const next=URL.createObjectURL(file);setUrl(next);return()=>{URL.revokeObjectURL(next);setUrl('')};
 },[file]);
 return <div className="pending-attachment">
  {url&&<img src={url} alt="待发送图片预览"/>}
  <span>待发送 · {file.name} · {attachmentSize(file.size)}</span>
  <button type="button" disabled={disabled} onClick={onRemove}>移除</button>
 </div>;
}
export function AttachmentView({attachment,autoPreview=false,managePreview=false,standalonePreview=false}:{attachment:ChatAttachment;autoPreview?:boolean;managePreview?:boolean;standalonePreview?:boolean}){
 const [url,setUrl]=useState(''),[error,setError]=useState('');const live=useRef(''),active=useRef(true),loading=useRef(false);
 const [opening,setOpening]=useState(false);
 const blobRef=useRef<Blob|null>(null),[preview,setPreview]=useState<string|null>(null),[previewing,setPreviewing]=useState(false);
 const [imageZoom,setImageZoom]=useState(false);
 const isImage=/\.(png|jpe?g|gif|webp|bmp)$/i.test(attachment.name),label=attachmentLabel(attachment.name);
 useEffect(()=>{active.current=true;return()=>{active.current=false;if(live.current)URL.revokeObjectURL(live.current)}},[]);
 async function open(){
  if(url||loading.current)return;loading.current=true;setOpening(true);
  try{const blob=await access<Blob|undefined>('readonly',s=>s.get(attachment.id));
   if(!active.current)return;
   if(!blob){setError('附件不在当前浏览器中。');return}
   blobRef.current=blob;const next=URL.createObjectURL(blob);live.current=next;setUrl(next);setError('');
  }catch{if(active.current)setError('附件读取失败。')}finally{loading.current=false;if(active.current)setOpening(false)}
 }
 function hidePreview(){
  if(live.current)URL.revokeObjectURL(live.current);
  live.current='';blobRef.current=null;setUrl('');setPreview(null);setError('');
 }
 useEffect(()=>{if(!autoPreview)return;void(async()=>{await open();if(/\.(docx|pptx|xlsx|txt|md|csv)$/i.test(attachment.name))await previewDocument()})()},[autoPreview,attachment.id]);
 useEffect(()=>{
  if(!imageZoom)return;
  const onKeyDown=(event:KeyboardEvent)=>{if(event.key==='Escape')setImageZoom(false)};
  window.addEventListener('keydown',onKeyDown);
  return()=>window.removeEventListener('keydown',onKeyDown);
 },[imageZoom]);
 async function previewDocument(){
  if(preview!==null){setPreview(null);return}
  if(!blobRef.current||previewing)return;
  setPreviewing(true);setError('');
  try{
   const blob=blobRef.current;
   const content=/\.(txt|md|csv)$/i.test(attachment.name)?await blob.text():
    (await (await import('./course-files')).previewChatDocument(blob,attachment.name)).map(s=>s.label+'\n'+s.text).join('\n\n');
   if(active.current)setPreview(content.trim()?content.slice(0,12000)+(content.length>12000?'\n（预览已截断）':''):'未提取到文本，请下载查看原文件。');
  }catch{if(active.current)setError('无法解析此文档，请下载查看。')}
  finally{if(active.current)setPreviewing(false)}
 }
 return <div className="chat-attachment">{!standalonePreview&&(url||managePreview?<span>{label} · {attachmentSize(attachment.size)}</span>:<button type="button" onClick={open}>{label} · {attachmentSize(attachment.size)}</button>)}
  {managePreview&&!standalonePreview&&<button type="button" aria-expanded={!!url} disabled={opening} onClick={()=>url?hidePreview():void open()}>{opening?'正在读取…':url?'收起预览':'预览'}</button>}
  {url&&<>
   {isImage&&<button type="button" className="chat-attachment-image-trigger" onClick={()=>setImageZoom(true)} aria-label={`放大查看${label}`}><img src={url} alt={label}/><span>点击放大</span></button>}
   {/\.pdf$/i.test(attachment.name)&&<iframe title={attachment.name} src={url+'#toolbar=0&navpanes=0&scrollbar=0&view=FitH'}/>}
   {/\.(mp3|wav|m4a)$/i.test(attachment.name)&&<audio controls preload="metadata" src={url} aria-label={attachment.name}/>}
   {/\.(mp4|mov)$/i.test(attachment.name)&&<video controls preload="metadata" src={url} aria-label={attachment.name}/>}
   {/\.(docx|pptx|xlsx|txt|md|csv)$/i.test(attachment.name)&&<button type="button" onClick={()=>void previewDocument()} disabled={previewing}>{previewing?'正在读取…':preview!==null?'收起预览':'预览文档文本'}</button>}
   {preview!==null&&<pre className="attachment-text-preview">{preview}</pre>}
   <a href={url} download={label}>下载附件</a></>}
  {imageZoom&&url&&typeof document!=='undefined'&&createPortal(<div className="chat-image-lightbox" role="dialog" aria-modal="true" aria-label={`${label}预览`} onClick={event=>{if(event.target===event.currentTarget)setImageZoom(false)}}><button type="button" className="chat-image-lightbox-close" autoFocus onClick={()=>setImageZoom(false)} aria-label="关闭图片预览">×</button><img src={url} alt={label}/><span>{label} · {attachmentSize(attachment.size)}</span></div>,document.body)}
  {error&&<small role="alert">{error}</small>}</div>;
}
