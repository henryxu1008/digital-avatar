import {unzipSync} from 'fflate';
import {verifyDocxParts} from './school-docx-opc.ts';

// The layout renderer reads the whole ZIP (including graphics); the existing
// text index reads just selected XML. Exceeding these presentation limits
// must not prevent downloading the authorized original or reading its index.
const MiB=1024*1024;
const maxPixels=16_000_000;
function pixels(b:Uint8Array,mime:string):number{
 const v=new DataView(b.buffer,b.byteOffset,b.byteLength);
 if(mime==='image/png'&&b.length>=24&&v.getUint32(0)===0x89504e47&&v.getUint32(4)===0x0d0a1a0a&&v.getUint32(12)===0x49484452)return v.getUint32(16)*v.getUint32(20);
 if(mime!=='image/jpeg'||b.length<4||b[0]!==255||b[1]!==216)return 0;
 for(let p=2;p+4<b.length;){
  if(b[p++]!==255)return 0;while(b[p]===255)p++;
  const m=b[p++];if(m===217||m===218||p+2>b.length)return 0;
  if(m===1||m>=208&&m<=215)continue;
  const n=v.getUint16(p);
  if(n<2||p+n>b.length)return 0;
  if(m>=192&&m<=207&&![196,200,204].includes(m))return n>=8?v.getUint16(p+3)*v.getUint16(p+5):0;
  p+=n;
 }
 return 0;
}
export function checkDocxLayoutPackage(bytes:Uint8Array){
 if(!bytes.length||bytes.length>12*MiB)throw Error('size');
 let count=0,total=0,area=0,parts=new Set<string>();
 const files=unzipSync(bytes,{filter:f=>{
  if(++count>600||f.originalSize>8*MiB||(total+=f.originalSize)>32*MiB)throw Error('size');
  const name=f.name.toLowerCase();
  if(parts.has(name)||/[\\?#:%]/.test(name)||name.startsWith('/')||name.split('/').some(x=>x==='..'||x==='.'))throw Error('part');
  parts.add(name);
  if(/^word\/(?:embeddings|activex|fonts)\//.test(name)||name.endsWith('vbaproject.bin'))throw Error('embedded object');
  return !name.endsWith('/');
 }});
 if(!parts.has('word/document.xml')||!parts.has('[content_types].xml')||!parts.has('_rels/.rels'))throw Error('missing package parts');
 verifyDocxParts(files,(b,mime)=>{const n=pixels(b,mime);if(!n||n>maxPixels||(area+=n)>24_000_000)throw Error('image size')});
}
