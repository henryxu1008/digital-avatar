import {useEffect,useRef,useState} from 'react';
import {readProfilePhoto} from './profile-photo';

export function AvatarImageField({image,name,onImage,onBusy}:{image?:string;name:string;onImage:(image?:string)=>void;onBusy:(busy:boolean)=>void}){
 const input=useRef<HTMLInputElement>(null),request=useRef(0);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>()=>{request.current++;onBusy(false)},[onBusy]);
 async function choose(file:File){
  const id=++request.current;setBusy(true);onBusy(true);setError('');
  try{const value=await readProfilePhoto(file);if(id===request.current)onImage(value)}
  catch(e){if(id===request.current)setError(e instanceof Error?e.message:'图片读取失败，请重新选择。')}
  finally{if(id===request.current){setBusy(false);onBusy(false)}}
 }
 function reset(){request.current++;setBusy(false);onBusy(false);setError('');onImage(undefined)}
 return <div className="avatar-image-field">
  <div className="personal-avatar-face">{image?<img src={image} alt="分身头像预览"/>:<span>{name.trim().slice(0,1)||'AI'}</span>}</div>
  <div><b>分身形象</b><div className="actions">
   <button type="button" disabled={busy} onClick={()=>input.current?.click()}>{busy?'正在处理…':image?'更换头像':'上传头像'}</button>
   {image&&<button type="button" onClick={reset}>使用默认头像</button>}
   <input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp" aria-label="上传分身头像文件" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void choose(file)}}/>
  </div><small className="muted">JPG、PNG、WebP，最大 5 MB，自动居中裁剪。</small>
  {error&&<p role="alert" className="consult-error">{error}</p>}</div>
 </div>;
}
