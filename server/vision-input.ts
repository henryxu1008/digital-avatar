import {imageSize} from 'image-size';
import {createHash} from 'node:crypto';
import {crc32} from 'node:zlib';
import {maxConversationImageBytes,maxConversationImageEdge,type VisionMime,type VisionDescriptor,type VisionImage} from '../shared/conversation-vision.ts';
import {fail} from './teaching/context.ts';

const invalid=()=>fail(400,'图片类型、尺寸或原件完整性不符，请使用静态 PNG、JPEG 或 WebP 图片，长宽均不超过 4096 像素。');
// Check container framing before decoding. In particular, libvips can read the
// first PNG frame and ignore APNG chunks. No incomplete/trailing/animated
// container is an acceptable single picture, even if a browser tolerates it.
function singlePng(bytes:Buffer){
 if(!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return false;
 let pos=8,header=false,content=false;
 while(pos+12<=bytes.length){
  const length=bytes.readUInt32BE(pos),end=pos+8+length;
  if(end+4>bytes.length)return false;
  const type=bytes.toString('ascii',pos+4,pos+8);
  if(crc32(bytes.subarray(pos+4,end))!==bytes.readUInt32BE(end)||['acTL','fcTL','fdAT'].includes(type))return false;
  if(!header){if(type!=='IHDR'||length!==13)return false;header=true}
  else if(type==='IHDR')return false;
  if(type==='IDAT'&&length>0)content=true;
  if(type==='IEND')return header&&content&&length===0&&end+4===bytes.length;
  pos=end+4;
 }
 return false;
}
function singleWebp(bytes:Buffer){
 if(bytes.length<20||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP'||bytes.readUInt32LE(4)!==bytes.length-8)return false;
 let pos=12,frames=0;
 while(pos+8<=bytes.length){
  const type=bytes.toString('ascii',pos,pos+4),length=bytes.readUInt32LE(pos+4),end=pos+8+length;
  if(end+(length%2)>bytes.length||['ANIM','ANMF'].includes(type)||type==='VP8X'&&(length!==10||!!(bytes[pos+8]&2)))return false;
  if(type==='VP8 '||type==='VP8L')frames++;
  pos=end+(length%2);
 }
 return frames===1&&pos===bytes.length;
}
// JPEG marker envelopes only; the mature decoder below still validates every
// pixel. The scan parser skips stuffed FF bytes and restart markers, permitting
// progressive JPEG while rejecting another image or arbitrary trailing data.
function singleJpeg(bytes:Buffer){
 if(bytes.length<4||bytes.readUInt16BE(0)!==0xffd8)return false;
 let pos=2,scan=false,frames=0,scans=0;
 while(pos<bytes.length){
  if(scan){pos=bytes.indexOf(0xff,pos);if(pos<0)return false}
  if(bytes[pos++]!==0xff)return false;
  while(pos<bytes.length&&bytes[pos]===0xff)pos++;
  if(pos>=bytes.length)return false;
  const marker=bytes[pos++];
  if(scan&&(marker===0||marker>=0xd0&&marker<=0xd7))continue;
  scan=false;
  if(marker===0xd9)return pos===bytes.length&&frames===1&&scans>0;
  if(marker===0xd8||marker===0||marker===1||marker>=0xd0&&marker<=0xd7||pos+2>bytes.length)return false;
  const length=bytes.readUInt16BE(pos);
  if(length<2||pos+length>bytes.length)return false;
  if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))frames++;
  if(marker===0xda){scans++;scan=true}
  pos+=length;
 }
 return false;
}
async function decodeOriginal(bytes:Buffer,mime:VisionMime,width:number,height:number){
 // Lazy import keeps the existing ordinary text paths independent of the
 // platform-native decoder. Do not cache private decoded image data.
 const sharp=await import('sharp').then(mod=>mod.default).catch(()=>fail(503,'校园图片校验组件暂不可用。'));
 sharp.cache(false);sharp.concurrency(1);
 try{
  const decoder=sharp(bytes,{failOn:'warning',limitInputPixels:maxConversationImageEdge**2,sequentialRead:true,animated:false}).timeout({seconds:10});
  const meta=await decoder.metadata();
  if('image/'+meta.format!==mime||meta.width!==width||meta.height!==height||(meta.pages??1)!==1)return invalid();
  const {data,info}=await decoder.raw({depth:'uchar'}).toBuffer({resolveWithObject:true});
  if(info.width!==width||info.height!==height||info.channels<1||info.channels>4||data.length!==width*height*info.channels)return invalid();
 }catch{return invalid()}
}

// Prove the actual original bytes have one decodable bounded image, never
// OCR or a re-encoded substitute. The provider receives those original bytes.
export async function describeVisionImage(bytes:Buffer,mime:VisionMime):Promise<VisionDescriptor>{
 if(!bytes.length||bytes.length>maxConversationImageBytes)fail(400,'图片输入最多允许 5 MB，请缩小图片后重试。');
 const size=(()=>{try{return imageSize(bytes)}catch{return invalid()}})();
 const typed='image/'+(size.type==='jpg'?'jpeg':size.type),width=size.width!,height=size.height!;
 if(typed!==mime||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
  width>maxConversationImageEdge||height>maxConversationImageEdge)return invalid();
 const framed=mime==='image/png'?singlePng(bytes):mime==='image/jpeg'?singleJpeg(bytes):mime==='image/webp'&&singleWebp(bytes);
 if(!framed)return invalid();
 await decodeOriginal(bytes,mime,width,height);
 return {sha256:createHash('sha256').update(bytes).digest('hex'),size:bytes.length,mime,width,height};
}
export function sameVisionDescriptor(left:unknown,right:VisionDescriptor):boolean{
 if(!left||typeof left!=='object'||Array.isArray(left))return false;
 const value=left as Record<string,unknown>;
 return Object.keys(value).length===5&&Object.entries(right).every(([key,field])=>value[key]===field);
}

// Independent check of the raw original at the sole in-process gateway
// boundary: no caller URL or MIME override, no hash-less image substitution.
export async function verifyVisionTransport(image:VisionImage,descriptor:unknown){
 if(!image||typeof image.base64!=='string'||image.base64.length>Math.ceil(maxConversationImageBytes/3)*4)
  fail(400,'图片输入未通过原件校验。');
 const data=Buffer.from(image.base64,'base64'),{base64:_,...fields}=image,actual=await describeVisionImage(data,image.mime);
 if(data.toString('base64')!==image.base64||!sameVisionDescriptor(descriptor,actual)||!sameVisionDescriptor(fields,actual))
  fail(400,'图片输入与原任务原件不一致。');
 return image;
}
// Reserve from decoded image dimensions, not network/base64 byte length.
// This is a deliberately conservative pixel-grid estimate plus fixed framing;
// model-specific supplier token counts are authoritative only in the receipt.
export function estimateVisionInputTokens(image:VisionDescriptor){
 return Math.ceil(image.width/16)*Math.ceil(image.height/16)+1024;
}
