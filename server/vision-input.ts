import {imageSize} from 'image-size';
import {createHash} from 'node:crypto';
import {maxConversationImageBytes,maxConversationImageEdge,type VisionMime,type VisionDescriptor,type VisionImage} from '../shared/conversation-vision.ts';
import {fail} from './teaching/context.ts';

// These are decoded dimensions and signatures, not caller MIME labels.
// No pixel analysis or OCR is performed here. The original stays unchanged.
export function describeVisionImage(bytes:Buffer,mime:VisionMime):VisionDescriptor{
 if(!bytes.length||bytes.length>maxConversationImageBytes)fail(400,'图片输入最多允许 5 MB，请缩小图片后重试。');
 const size=(()=>{try{return imageSize(bytes)}catch{return fail(400,'图片原件无法读取，请检查文件格式。')}})();
 const typed='image/'+(size.type==='jpg'?'jpeg':size.type);
 // Do not forward a header-only/trailing-data file as a verified image.
 const terminated=mime==='image/png'?bytes.length>=45&&bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082','hex')):
  mime==='image/jpeg'?bytes.length>=4&&bytes.subarray(-2).equals(Buffer.from('ffd9','hex')):
  mime==='image/webp'&&bytes.length>=20&&bytes.readUInt32LE(4)===bytes.length-8;
 if(typed!==mime||!terminated||!Number.isSafeInteger(size.width)||!Number.isSafeInteger(size.height)||
  size.width! < 1||size.height! < 1||size.width! > maxConversationImageEdge||size.height! > maxConversationImageEdge)
  fail(400,'图片类型、尺寸或原件完整性不符，请使用 PNG、JPEG 或 WebP 图片，长宽均不超过 4096 像素。');
 return {sha256:createHash('sha256').update(bytes).digest('hex'),size:bytes.length,mime,width:size.width!,height:size.height!};
}
export function sameVisionDescriptor(left:unknown,right:VisionDescriptor):boolean{
 if(!left||typeof left!=='object'||Array.isArray(left))return false;
 const value=left as Record<string,unknown>;
 return Object.keys(value).length===5&&Object.entries(right).every(([key,field])=>value[key]===field);
}
// Callers cannot supply an image URL or negotiate a MIME type against the
// descriptor bound to the original task digest. Recheck the temporary bytes
// at the sole in-process gateway adapter as an independent assertion.
export function verifyVisionTransport(image:VisionImage,descriptor:unknown){
 if(!image||typeof image.base64!=='string'||image.base64.length>Math.ceil(maxConversationImageBytes/3)*4)
  fail(400,'图片输入未通过原件校验。');
 const data=Buffer.from(image.base64,'base64');
 const {base64:_,...fields}=image,actual=describeVisionImage(data,image.mime);
 if(data.toString('base64')!==image.base64||!sameVisionDescriptor(descriptor,actual)||!sameVisionDescriptor(fields,actual))
  fail(400,'图片输入与原任务原件不一致。');
 return image;
}
