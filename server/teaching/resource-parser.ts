import {fork} from 'node:child_process';
import {once} from 'node:events';
import {extname} from 'node:path';
import {maxFileBytes} from '../../shared/resource-files.ts';
import type {Fragment,ParseStatus} from '../../shared/resource-search.ts';
export {splitText} from './resource-parser-text.ts';

type Source={name:string;size:number;bytes:Uint8Array|AsyncIterable<Uint8Array>};
export type ParsedResource={status:ParseStatus;parser:string;fragments:Fragment[]};
const parsers:Record<string,string>={
 pdf:'pdfjs-4.10.38-v1',docx:'office-xml-v1',pptx:'office-xml-v1',xlsx:'office-xml-v1',
 txt:'utf8-v1',md:'utf8-v1',csv:'utf8-v1',json:'utf8-v1',mp4:'mp4box-2.6.0-v1',srt:'captions-v1',vtt:'captions-v1',
};
const mib=1024*1024;
export async function parseResource({name,size,bytes}:Source):Promise<ParsedResource>{
 const kind=extname(name).slice(1).toLowerCase();
 const parser=Object.hasOwn(parsers,kind)?parsers[kind]:'none';
 const result=(status:ParseStatus,fragments:Fragment[]=[]):ParsedResource=>({status,parser,fragments});
 if(!Number.isSafeInteger(size)||size<1)return result('failed');
 if(parser==='none'||size>maxFileBytes||size>64*mib&&kind==='pdf'||
  size>4*mib&&['txt','md','json','csv','srt','vtt'].includes(kind))return result('unsupported');
 // Separate heap, bounded lifetime, no application credentials or parser logs.
 // Only actual bytes cross this boundary, never file paths or object URLs.
 // PDF.js may load native canvas bindings. Give each parser a real process:
 // a worker-thread native failure would otherwise end the teaching server.
 const worker=fork(new URL('./resource-parser-worker.ts',import.meta.url),[kind,String(size)],{
  stdio:['pipe','ignore','ignore','ipc'],windowsHide:true,env:{},
  execArgv:['--experimental-strip-types','--max-old-space-size=192','--max-semi-space-size=16'],
 });
 const abort=new AbortController();
 const input=worker.stdin!;
 // Include a bounded transfer allowance for streamed media and presentations.
 // A 500 MB object should not share the deadline of a one-page text note.
 const timeout=setTimeout(()=>{abort.abort();worker.kill()},15_000+Math.ceil(size/mib)*250);
 worker.on('error',()=>abort.abort());
 worker.once('exit',()=>abort.abort());
 input.on('error',()=>abort.abort());
 const message=once(worker,'message',{signal:abort.signal}).then(([v])=>v as ParsedResource,()=>undefined);
 try{
  let actual=0;
  const source=bytes instanceof Uint8Array?[bytes]:bytes;
  for await(const part of source){
   actual+=part.byteLength;
   if(actual>size)return result('failed');
   for(let offset=0;offset<part.length;offset+=mib){
    if(abort.signal.aborted)return result('failed');
    if(!input.write(Buffer.from(part.subarray(offset,offset+mib)))){
     await once(input,'drain',{signal:abort.signal}).catch(()=>{});
    }
   }
  }
  if(actual!==size)return result('failed');
  input.end();
  const parsed=await message;
  return parsed?result(parsed.status,parsed.fragments):result('failed');
 }finally{
  clearTimeout(timeout);abort.abort();
  if(worker.exitCode===null&&worker.signalCode===null)worker.kill();
 }
}
