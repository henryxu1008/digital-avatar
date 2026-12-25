import {useEffect,useRef,useState} from 'react';
import {readProfilePhoto,validProfilePhoto} from './profile-photo';
import {translate} from './i18n';

export function ProfilePhoto({photo,name,className='personal-profile-avatar'}:{photo?:string;name:string;className?:string}){
 return <span className={className} aria-hidden="true">{photo&&validProfilePhoto(photo)?<img src={photo} alt="" style={{display:'block',width:'100%',height:'100%',objectFit:'cover'}}/>:name.slice(0,1)}</span>;
}
export function ProfilePhotoField({photo,name,onChange,onBusy}:{photo?:string;name:string;onChange:(v:string)=>void;onBusy:(v:boolean)=>void}){
 const input=useRef<HTMLInputElement>(null),request=useRef(0);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>()=>{request.current++},[]);
 async function choose(file:File){
  const id=++request.current;setError('');setBusy(true);onBusy(true);
  try{const value=await readProfilePhoto(file);if(id===request.current)onChange(value)}
  catch(e){if(id===request.current)setError(e instanceof Error?e.message:'图片读取失败。')}
  finally{if(id===request.current){setBusy(false);onBusy(false)}}
 }
 function remove(){request.current++;setBusy(false);onBusy(false);setError('');onChange('')}
 return <div className="profile-photo-field">
  <ProfilePhoto photo={photo} name={name}/>
  <div><b>{translate('个人头像')}</b><p className="muted">{translate('JPG、PNG、WebP，最大 5 MB，自动居中裁剪。')}</p>
   <div className="profile-photo-actions">
    <button type="button" disabled={busy} onClick={()=>input.current?.click()}>{translate(busy?'正在处理…':photo?'更换头像':'上传头像')}</button>
    {photo&&<button type="button" onClick={remove}>{translate('移除头像')}</button>}
   </div>
   <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" aria-label={translate('上传头像文件')} hidden onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void choose(file)}}/>
   {error&&<small role="alert">{translate(error)}</small>}
  </div>
 </div>;
}
