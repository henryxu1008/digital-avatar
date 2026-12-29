import {createOutlineSampler,outlineSnapshot,type OutlineSamplerOptions,type OutlineSourceFile} from './studio-outline-sources.ts';

export type OutlineWork=
 | {op:'start';options:OutlineSamplerOptions}
 | {op:'prefix';text:string}
 | {op:'add';file:OutlineSourceFile;last:boolean}
 | {op:'finish';preview:boolean};

// One worker belongs to one read. Reassemble one material before sampling:
// a transport boundary must never split a bookmark, a quota or a citation.
const scope=self as unknown as {onmessage:(e:MessageEvent<OutlineWork>)=>void;postMessage:(value:unknown)=>void};
let sampler:ReturnType<typeof createOutlineSampler>;
let sections:OutlineSourceFile['sections']=[];
let prefix='';
scope.onmessage=({data})=>{
 try{
  if(data.op==='start')sampler=createOutlineSampler(data.options);
  else if(data.op==='prefix')prefix+=data.text;
  else if(data.op==='add'){
   if(prefix){
    data.file.sections[0].text=prefix+data.file.sections[0].text;
    prefix='';
   }
   for(const section of data.file.sections)sections.push(section);
   if(data.last){
    sampler.add({...data.file,sections});
    sections=[];
   }
  }else{
   scope.postMessage(outlineSnapshot(sampler,data.preview));
   return;
  }
  scope.postMessage(null);
 }catch(error){
  scope.postMessage({error:error instanceof Error?error.message:String(error)});
 }
};
