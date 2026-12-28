import {promisifyRequest} from 'idb-keyval';
import {resourceText,resourceId} from './resource-body.ts';
import {chatSearchText} from './chat-records.ts';
import {commerceSearchText} from './commerce-index.ts';
import type {Entry,HistoryRows} from './history-storage.ts';

// Substring queries (including Chinese) must not depend on token boundaries.
// Use distinct adjacent UTF-16 pairs, then verify against the original. The
// overflow bucket bounds the cost even for a very large, diverse document.
export function grams(text:string,limit:number){
 const terms=new Set<string>(),normalized=text.toLowerCase();
 for(let i=0;i<normalized.length;i++){
  terms.add(normalized.slice(i,i+2));
  if(terms.size>limit)return [''];
 }
 return [...terms];
}
export function documentId(key:string){
 if(key.startsWith('doc-'))return resourceId(key);
 if(!/^(artifact|chat-general|chat-market|chat-body):/.test(key))return;
 const [owner,a,b]=JSON.parse(key.slice(key.indexOf(':')+1));
 return {owner,kind:key.startsWith('chat-body:')?a:key.startsWith('artifact:')?'artifact':key.slice(5,key.indexOf(':')),
  id:key.startsWith('chat-body:')?b:a};
}
export function indexDocument(table:IDBObjectStore,space:string,key:string,value:unknown){
 const doc=documentId(key);
 if(!doc)return;
 const text=key.startsWith('doc-')?resourceText(value):doc.kind==='artifact'?(value as {content:string}).content:chatSearchText(key,value);
 if(!text)return;
 const terms=grams(text,512);
 table.put(terms,[space,3,'terms',key]);
 for(const gram of terms)table.put(true,[space,3,'doc',doc.kind,doc.owner,gram,doc.id,key]);
}
export async function removeDocument(table:IDBObjectStore,space:string,key:string){
 const doc=documentId(key);
 if(!doc)return;
 const reverse=[space,3,'terms',key];
 const terms=await promisifyRequest<string[]|undefined>(table.get(reverse));
 for(const gram of terms??[])table.delete([space,3,'doc',doc.kind,doc.owner,gram,doc.id,key]);
 table.delete(reverse);
}
export function historyText(e:Entry){
 if(e.kind==='ledger')return (e.data as HistoryRows['ledger']).reason??'';
 if(e.kind==='media'||e.kind==='service'||e.kind==='visitor')return commerceSearchText(e.kind,e.data);
 return '';
}
export function indexEntry(table:IDBObjectStore,space:string,e:Entry){
 const terms=grams(historyText(e),64);
 for(const gram of terms)table.put(true,[space,3,'history',e.kind,e.owner,gram,-e.time,-e.sequence,e.position]);
}
