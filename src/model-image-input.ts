import type {ModelImage} from './model-connection.ts';
export const isImageAttachment=(file?:File|null)=>!!file&&/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);
export function modelImageIssue(file?:File|null):string|undefined{
 if(!file||!isImageAttachment(file))return;
 if(!/\.(png|jpe?g|webp)$/i.test(file.name))return '图片理解支持 PNG、JPEG 和 WebP，请转换图片后重试。';
 if(file.size>5*1024*1024)return '图片模型输入限 5 MB，请缩小图片后重试。';
}
export async function readModelImage(file:File):Promise<ModelImage>{
 const issue=modelImageIssue(file);if(issue)throw Error(issue);
 const bytes=new Uint8Array(await file.arrayBuffer());
 const mime=bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47?'image/png':
  bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff?'image/jpeg':
  String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP'?'image/webp':undefined;
 if(!mime)throw Error('图片理解支持 PNG、JPEG 和 WebP，请转换图片后重试。');
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return {mime,base64:btoa(binary)};
}
