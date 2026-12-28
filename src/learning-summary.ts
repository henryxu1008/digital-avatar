import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import type {LearningArtifact} from './learning-artifacts.ts';
import type {StudioTask} from './studio-tasks.ts';

// These are local read models. They must never be imported as full records,
// used as a substitute for a missing body, or sent to another browser.
export type Reference={space:string;tag:string;owner:string;cards?:number;text?:string;trimmed?:string;
 key?:string;length?:number;preview?:string;studentText?:string;sections?:number;agentText?:string;memoryRestricted?:boolean;teachingResult?:boolean;
 blocked?:boolean;catalogBlocked?:boolean;policy?:string};
export type IndexedRow={id:string;__learningRef?:Reference};
export function reference(row:unknown){
 return (row as IndexedRow|undefined)?.__learningRef;
}
export const textId=(text:string)=>bytesToHex(sha256(new TextEncoder().encode(text)));
export function matchesArtifactText(item:LearningArtifact,text:string,trim=false){
 const ref=reference(item);
 if(!ref||item.content)return trim?item.content.trim()===text.trim():item.content===text;
 return textId(trim?text.trim():text)===(trim?ref.trimmed??ref.text:ref.text);
}
export function artifactCardCount(item:LearningArtifact){
 return reference(item)?.cards??item.studio?.cards.length??0;
}

export function summarize(space:string,key:string,tag:string,value:unknown){
 if(!key.startsWith('artifact:')&&!key.startsWith('task:'))return value;
 const [owner,id]=JSON.parse(key.slice(key.indexOf(':')+1));
 const row=value as IndexedRow;
 if(!row||row.id!==id||typeof owner!=='string'||row.__learningRef)throw Error('学习记录缺失或格式错误，请检查浏览器数据。');
 const ref:Reference={space,tag,owner};
 if(key.startsWith('task:')){
  const task=value as StudioTask;
  // A pending request or a retry needs the complete checkpoint at boot.
  if(task.status!=='已完成'||!task.run?.events?.length)return task;
  return {...task,__learningRef:ref,run:{...task.run,events:[]}};
 }
 const a=value as LearningArtifact;
 if(typeof a.content!=='string')throw Error('学习记录缺失或格式错误，请检查浏览器数据。');
 const content=a.content.trim();
 ref.text=textId(a.content);
 if(content!==a.content)ref.trimmed=textId(content);
 const out={...a,content:'',__learningRef:ref};
 if(a.studio){
  ref.cards=a.studio.cards.length;
  // Preserve the grading index for the synchronous learning reports and
  // answer validation. Source text, slides, cards and explanations stay on disk.
  out.studio={kind:a.studio.kind,cards:[],focus:a.studio.focus,
   quiz:a.studio.quiz?.map(({source,question,answer,options,label})=>({source,question,answer,options,label}))};
 }
 return out;
}
