import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {digest} from '../server/teaching/digest.ts';

// Read exports only. Never open another account's IndexedDB, import an
// identity, post a credit or include raw keys/filenames in an audit report.
const requireRecord=value=>{if(!value)throw Error('Archive shape or checksum mismatch')};
const header='{"format":"digital-avatar-v4","records":[';
const frames=new Set(['row','chat','file-end','bytes','courseFile','course-info','course-bytes',
 'course-section','course-text','course-end','asset']);
export async function archiveManifest(file){
 const input=createReadStream(file,{encoding:'utf8'});
 const hash=createHash('sha256'),logical=createHash('sha256');
 const groups=new Map(),files=new Map();
 let active;
 function reference(meta,source){
  if(!meta)return;
  const file=files.get(meta.id);
  requireRecord(file&&file.name===meta.name&&file.type===meta.type&&file.size===meta.size);
  if(source?.version===meta.id)source.version=file.key;
  meta.id=file.key;
 }
 let space,version,count=0,closed=false,ended=false,missing=0,first=true;
 try{
  for await(const line of createInterface({input,crlfDelay:Infinity})){
   requireRecord(!closed&&line.length<=128*1024*1024);
   if(first){requireRecord(line===header);first=false;hash.update(line+'\n');continue}
   if(ended){requireRecord(line===']}');closed=true;continue}
   if(!line.endsWith(',')){
    const end=JSON.parse(line);
    requireRecord(Array.isArray(end)&&end.length===3&&end[0]==='end'&&count===end[1]&&hash.digest('hex')===end[2]);
    ended=true;continue;
   }
   hash.update(line+'\n');
   const row=JSON.parse(line.slice(0,-1));
   requireRecord(Array.isArray(row)&&row.length===3);
   const [tag,key,value]=row;
   if(!count){
    const root=JSON.parse(key);
    space=root.__learning?.space;
    version=root.__learning?.version;
    requireRecord(tag==='root'&&typeof space==='string'&&space&&version===8);
    root.__learning.space='@space';
    row[1]=root;
   }else{
    requireRecord(frames.has(tag));
    // Restoring into an empty profile assigns new upload IDs. Verify the
    // original wire hash (it includes the old ID) before comparing by
    // ordinal. Only rewrite typed references owned by the archive codec.
    requireRecord(!active||tag==='bytes'||tag==='file-end');
    if(tag==='chat'){
     const {id,name,type,size}=key;
     requireRecord(typeof id==='string'&&id&&!files.has(id)&&['file','missing'].includes(value));
     const ordinal=files.size;
     files.set(id,{name,type,size,key:ordinal});
     key.id=ordinal;
     if(value==='file')active={id,size,bytes:0,hash:createHash('sha256').update(JSON.stringify([id,name,type,size]))};
    }
    if(tag==='bytes'||tag==='file-end'){
     requireRecord(active&&key===active.id);
     row[1]=files.get(key).key;
     if(tag==='bytes'){
      const bytes=Buffer.from(value,'base64');
      requireRecord(bytes.toString('base64')===value);
      active.hash.update(bytes);active.bytes+=bytes.length;
     }else{
      requireRecord(active.bytes===active.size&&active.hash.digest('hex')===value);
      row[2]=active.bytes;active=undefined;
     }
    }
    if(tag==='row'){
     requireRecord(Array.isArray(key)&&key[0]===space);
     key[0]='@space';
     const name=String(key[1]);
     const ref=value?.value?.__learningRef;
     if(ref){
      requireRecord(/^(doc-[^:]+|artifact|task):/.test(name)&&ref.space===space);
      ref.space='@space';
     }
     if(name.startsWith('doc-note:'))for(const file of value?.value?.attachments??[])reference(file);
     const item=key[1]===1&&value?.kind==='media'?value.data:name.startsWith('chat-body:')?value?.value:undefined;
     reference(item?.attachment);
     reference(item?.courseSource?.attachment,item?.courseSource);
    }
    if((tag==='chat'||tag==='courseFile')&&value==='missing')missing++;
   }
   const g=groups.get(tag)??{count:0,hash:createHash('sha256')};
   const id=digest(row);
   logical.update(id);g.hash.update(id);g.count++;
   groups.set(tag,g);count++;
  }
 }finally{input.destroy()}
 requireRecord(closed&&!active&&count>0&&version===8);
 return {version,count,missing,digest:logical.digest('hex'),
  groups:Object.fromEntries([...groups].map(([k,g])=>[k,{count:g.count,digest:g.hash.digest('hex')}]))};
}
export async function compareArchives(before,after){
 const a=await archiveManifest(before),b=await archiveManifest(after);
 const different=[...new Set([...Object.keys(a.groups),...Object.keys(b.groups)])]
  .filter(key=>a.groups[key]?.digest!==b.groups[key]?.digest);
 return {version:a.version,source:a.count,restored:b.count,missing:a.missing,missingAfter:b.missing,
  exact:a.count===b.count&&a.digest===b.digest,different,digest:a.digest,
  counts:Object.fromEntries(Object.entries(a.groups).map(([key,g])=>[key,g.count]))};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{
  if(process.argv.length!==4)throw Error();
  const report=await compareArchives(process.argv[2],process.argv[3]);
  console.log(JSON.stringify(report));
  if(!report.exact||report.missing||report.missingAfter)process.exitCode=1;
 }catch{console.error('Supply two intact v8 project exports for comparison.');process.exitCode=1}
}
