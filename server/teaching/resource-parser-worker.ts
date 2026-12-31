import {Unzip,UnzipInflate} from 'fflate';
import {DOMParser,type Document,type Element} from '@xmldom/xmldom';
import {appendText,ParseLimit,splitText} from './resource-parser-text.ts';
import type {Fragment,ParseStatus} from '../../shared/resource-search.ts';

const kind=process.argv[2],size=Number(process.argv[3]);
const mib=1024*1024;
const decode=(data:Uint8Array)=>new TextDecoder('utf-8',{fatal:true}).decode(data);
const out:Fragment[]=[];
const add=(location:string,text:string)=>appendText(out,location,text);
const bytes=async(maxBytes:number)=>{
 if(size>maxBytes)throw new ParseLimit();
 const data=new Uint8Array(size);
 let offset=0;
 for await(const part of process.stdin){data.set(part,offset);offset+=part.length}
 if(offset!==size)throw Error('Incomplete input');
 return data;
};

async function pdf():Promise<ParseStatus>{
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:await bytes(64*mib),enableXfa:false,isEvalSupported:false,
  useWorkerFetch:false,disableAutoFetch:true,useSystemFonts:false,verbosity:0,stopAtErrors:true});
 try{
  const doc=await task.promise;
  if(doc.numPages>2000)throw new ParseLimit();
  for(let i=1;i<=doc.numPages;i++){
   const page=await doc.getPage(i);
   const content=await page.getTextContent();
   const text=content.items.map(x=>'str' in x?x.str+(x.hasEOL?'\n':' '):'').join('').trim();
   add('第 '+i+' 页',text);page.cleanup();
  }
  return out.length?'ready':'ocr';
 }finally{await task.destroy()}
}

// Read only text-bearing Office members. Ignore scripts, remote relationships
// and embedded media. Bound decompressed XML, including streaming ZIP entries
// that omit originalSize in their local header.
const members={
 docx:/^word\/document\.xml$/,
 pptx:/^ppt\/slides\/slide\d+\.xml$/,
 xlsx:/^xl\/(?:sharedStrings|worksheets\/sheet\d+)\.xml$/,
};
const all=(node:Element|Document,name:string)=>Array.from(node.getElementsByTagNameNS('*',name));
const textOf=(node:Element,name='t')=>all(node,name).map(n=>n.textContent||'').join('');
async function office(match:RegExp){
 const files=new Map<string,Buffer[]>();
 let total=0,entries=0;
 const zip=new Unzip(file=>{
  if(++entries>20_000)throw new ParseLimit();
  if(!match.test(file.name))return;
  if(files.has(file.name))throw Error('Ambiguous Office content');
  if(files.size>=2048||(file.originalSize??0)>24*mib-total)throw new ParseLimit();
  const parts:Buffer[]=[];
  files.set(file.name,parts);
  file.ondata=(error,chunk)=>{
   if(error)throw error;
   total+=chunk.byteLength;
   if(total>24*mib)throw new ParseLimit();
   parts.push(Buffer.from(chunk));
  };
  file.start();
 });
 zip.register(UnzipInflate);
 for await(const part of process.stdin){
  for(let i=0;i<part.length;i+=16384)zip.push(part.subarray(i,i+16384));
 }
 zip.push(new Uint8Array(),true);
 function read(name:string){
  const xml=decode(Buffer.concat(files.get(name)!));
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Document types are disabled');
  return new DOMParser({onError(){throw Error('Invalid Office XML')}}).parseFromString(xml,'application/xml');
 }
 const filesInOrder=Array.from(files.keys()).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
 const strings=files.has('xl/sharedStrings.xml')?all(read('xl/sharedStrings.xml'),'si').map(n=>textOf(n)):[];
 for(const name of filesInOrder){
  if(name==='xl/sharedStrings.xml')continue;
  const document=read(name);
  if(kind==='docx'){
   for(const [i,p] of all(document,'p').entries())add('第 '+(i+1)+' 段',textOf(p));
  }else if(kind==='pptx'){
   const id=name.match(/slide(\d+)\.xml$/)![1];
   add('幻灯片 '+id,all(document,'p').map(n=>textOf(n)).join('\n'));
  }else{
   for(const [i,row] of all(document,'row').entries()){
    const cells=all(row,'c').map(c=>{
     const value=textOf(c,'v');
     if(c.getAttribute('t')==='s')return strings[Number(value)]??'';
     return c.getAttribute('t')==='inlineStr'?textOf(c):value;
    });
    const rowId=row.getAttribute('r')||String(i+1);
    if(!/^\d{1,8}$/.test(rowId))throw Error('Invalid row');
    add('工作表 '+name.match(/sheet(\d+)\.xml$/)![1]+' · 第 '+rowId+' 行',cells.join(' | '));
   }
  }
 }
}

// MP4Box reads timing information without decoding media payloads. The media
// marker is never treated as a transcript or returned in full-text search.
async function media():Promise<ParseStatus>{
 const {createFile,MP4BoxBuffer}=await import('mp4box');
 const movie=createFile(false);
 let invalid=false,offset=0,next=0;
 movie.onError=()=>{invalid=true};
 movie.onReady=info=>{
  const seconds=info.duration/info.timescale;
  if(!Number.isFinite(seconds)||seconds<0||!info.tracks.length){invalid=true;return}
  add('0–'+seconds.toFixed(3)+' 秒','MP4 · 视频轨 '+info.videoTracks.length+' · 音轨 '+info.audioTracks.length);
 };
 for await(const part of process.stdin){
  const skip=Math.max(0,next-offset);
  if(!invalid&&!out.length&&skip<part.length){
   const buffer=new MP4BoxBuffer(part.length-skip);
   new Uint8Array(buffer).set(part.subarray(skip));
   buffer.fileStart=offset+skip;
   next=movie.appendBuffer(buffer);
  }
  offset+=part.length;
 }
 movie.flush();
 return !invalid&&out.length?'media':'failed';
}

async function parse():Promise<ParseStatus>{
 if(kind==='pdf')return pdf();
 if(kind==='mp4')return media();
 if(Object.hasOwn(members,kind))await office(members[kind as keyof typeof members]);
 else{
  const text=decode(await bytes(4*mib));
  if(kind==='vtt'||kind==='srt'){
   for(const block of text.replace(/\r\n?/g,'\n').split(/\n\s*\n/)){
    const cue=block.match(/^((?:\d{2,}:)?\d\d:\d\d[.,]\d{3})\s+-->\s+((?:\d{2,}:)?\d\d:\d\d[.,]\d{3})[^\n]*\n([\s\S]*)/m);
    if(cue)add(cue[1]+'–'+cue[2],cue[3]);
   }
  }else{
   if(kind==='json')JSON.parse(text);
   out.push(...splitText(text));
  }
 }
 return out.length?'ready':'failed';
}
try{
 const status=await parse();
 process.send!({status,fragments:status==='failed'?[]:out});
}catch(error){
 process.send!({status:error instanceof ParseLimit?'unsupported':'failed',fragments:[]});
}
