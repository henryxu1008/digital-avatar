import type {Avatar} from './identity.ts';
import type {Me} from '../shared/teaching-api.ts';
import {avatarSchema,avatarPath,portraitMaxBytes,portraitMime,type PrivateAvatar} from '../shared/avatar-api.ts';
import {fileStatusSchema,resourceFilesPath} from '../shared/resource-files.ts';
import {validProfilePhoto} from './profile-photo.ts';
import {request,TeachingError} from './remote-teaching/client.ts';
import {readOwnedOriginal} from './remote-teaching/resource-transfers.ts';
import {uploadOriginal} from './school-assets.ts';

// Only the original owner-facing list and editor need a preview. Keep it out
// of serializable Store data, market drafts, model inputs and operation logs.
const previews=new WeakMap<NonNullable<Avatar['school']>,string>();
export const portraitOf=(a:Avatar)=>a.school?previews.get(a.school):a.image;

export async function loadPortrait(me:Me,row:PrivateAvatar,avatar:Avatar,signal:AbortSignal){
 const {imageFileId,avatarId,revision}=row;
 if(!imageFileId||!avatar.school)return;
 const file=await request(resourceFilesPath+'/'+imageFileId,fileStatusSchema,me,signal);
 const mime=portraitMime(file.name);
 if(file.status!=='ready'||file.fileId!==imageFileId||file.purpose!=='avatar'||!mime||file.size>portraitMaxBytes)
  throw new TeachingError(409,'头像原件已变化，请重新打开。');
 const blob=await readOwnedOriginal(me,file,signal);
 const value=await new Promise<string>((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(String(reader.result));
  reader.onerror=()=>reject(reader.error);
  reader.readAsDataURL(blob.slice(0,blob.size,mime));
 });
 const current=await request(avatarPath+'/'+avatarId,avatarSchema,me,signal);
 if(!validProfilePhoto(value)||current.avatarId!==avatarId||current.revision!==revision||current.imageFileId!==imageFileId)
  throw new TeachingError(409,'头像原件已变化，请重新打开。');
 signal.throwIfAborted();
 previews.set(avatar.school,value);
}

export async function uploadPortrait(me:Me,image:string,signal:AbortSignal){
 if(!validProfilePhoto(image))throw Error('请重新选择分身头像。');
 const mime=image.slice(5,image.indexOf(';'));
 const bytes=Uint8Array.from(atob(image.slice(image.indexOf(',')+1)),ch=>ch.charCodeAt(0));
 const file=new File([bytes],'portrait.'+mime.slice(6),{type:mime});
 return (await uploadOriginal(me,file,'avatar',signal)).fileId;
}
