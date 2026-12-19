export const PROFILE_PHOTO_MAX_BYTES=5*1024*1024;
export function validProfilePhoto(value:string|undefined){
 return !value||value.length<=300000&&/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
export function profilePhotoFileIssue(file:Pick<File,'type'|'size'|'name'>){
 if(!['image/jpeg','image/png','image/webp'].includes(file.type)||! /\.(jpe?g|png|webp)$/i.test(file.name))return '请选择 JPG、PNG 或 WebP 图片。';
 if(!file.size||file.size>PROFILE_PHOTO_MAX_BYTES)return '头像图片须为非空文件，大小不超过 5 MB。';
}
export async function readProfilePhoto(file:File):Promise<string>{
 const issue=profilePhotoFileIssue(file);if(issue)throw new Error(issue);
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();
  await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error('图片无法读取，请重新选择。'));image.src=url});
  if(!image.naturalWidth||!image.naturalHeight)throw new Error('图片尺寸无效。');
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('当前浏览器无法处理图片。');
  const size=Math.min(image.naturalWidth,image.naturalHeight);
  ctx.drawImage(image,(image.naturalWidth-size)/2,(image.naturalHeight-size)/2,size,size,0,0,256,256);
  const value=canvas.toDataURL('image/webp',0.85);
  if(!validProfilePhoto(value))throw new Error('图片处理失败，请换一张图片。');
  return value;
 }finally{URL.revokeObjectURL(url)}
}
