import {checksum} from './remote-teaching/resource-transfers.ts';

const ids=new WeakMap<File,string>(),hashes=new WeakMap<File,Promise<string>>();
let nextId=0;
// Object keys distinguish different files even with identical visible metadata.
export function knowledgeFileKey(file:File){
 let id=ids.get(file);if(!id){id=String(++nextId);ids.set(file,id)}return id;
}
export function knowledgeFileHash(file:File){
 let hash=hashes.get(file);if(!hash){hash=checksum(file,new AbortController().signal).catch(e=>{hashes.delete(file);throw e});hashes.set(file,hash)}return hash;
}
export async function mergeKnowledgeFiles(kept:File[],incoming:File[],problem:(f:File)=>string){
 const seen=new Set<string>(),files:File[]=[];let duplicates=0;
 for(const file of [...kept,...incoming]){
  // Keep invalid selections visible for ordinary validation, not in the
  // original-hash set. A failed read never aliases a different file.
  let key='object:'+knowledgeFileKey(file);
  if(!problem(file))try{key='sha256:'+await knowledgeFileHash(file)}catch{}
  if(seen.has(key))duplicates++;else{seen.add(key);files.push(file)}
 }
 return {files,duplicates};
}
