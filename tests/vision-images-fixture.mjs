import sharp from 'sharp';
import {crc32} from 'node:zlib';
import {deflateSync} from 'node:zlib';

const picture={create:{width:1,height:1,channels:3,background:{r:191,g:39,b:48}}};
export const png=await sharp(picture).png().toBuffer();
export const jpeg=await sharp({create:{...picture.create,width:2,height:3}}).jpeg().toBuffer();
export const webp=await sharp({create:{...picture.create,width:10,height:8}}).webp().toBuffer();
export const animatedWebp=await sharp(Buffer.from([255,0,0,0,0,255]),{raw:{width:1,height:2,channels:3,pageHeight:1}})
 .webp({loop:0,delay:[100,100]}).toBuffer();
export const badCrcPng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jKy0AAAAASUVORK5CYII=','base64');

function chunk(type,data){
 const name=Buffer.from(type),header=Buffer.alloc(4),checksum=Buffer.alloc(4);
 header.writeUInt32BE(data.length);checksum.writeUInt32BE(crc32(Buffer.concat([name,data])));
 return Buffer.concat([header,name,data,checksum]);
}
const signature=Buffer.from('89504e470d0a1a0a','hex'),end=chunk('IEND',Buffer.alloc(0));
const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=2;
const ihdr=chunk('IHDR',header);
const compressed=colour=>deflateSync(Buffer.from([0,...colour]));
export const badPixelsPng=Buffer.concat([signature,ihdr,chunk('IDAT',Buffer.from([1,2,3,4])),end]);
// Two known 1x1 frames with valid chunk CRC and APNG sequence numbers.
const control=Buffer.alloc(8);control.writeUInt32BE(2);
const frame=sequence=>{const data=Buffer.alloc(26);
 data.writeUInt32BE(sequence);data.writeUInt32BE(1,4);data.writeUInt32BE(1,8);data.writeUInt16BE(1,20);data.writeUInt16BE(10,22);
 return chunk('fcTL',data)};
const seq=Buffer.alloc(4);seq.writeUInt32BE(2);
export const animatedPng=Buffer.concat([signature,ihdr,chunk('acTL',control),frame(0),chunk('IDAT',compressed([255,0,0])),
 frame(1),chunk('fdAT',Buffer.concat([seq,compressed([0,0,255])])),end]);
