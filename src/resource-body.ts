import {reference,textId,type Reference} from './learning-summary.ts';
import type {LearningNote} from './learning-notes.ts';
import type {KnowledgeEntry} from './personal-knowledge.ts';
import type {Cell} from './learning-database.ts';

type Document=Omit<LearningNote,'sections'>&KnowledgeEntry;
export const officialOwner='@official';
export const recordKey=(kind:string,...ids:(string|number)[])=>'doc-'+kind+':'+JSON.stringify(ids);
export const tupleOf=(k:string)=>JSON.parse(k.slice(k.indexOf(':')+1)) as string[];
export function resourceId(key:string){
 if(!/^doc-(note|memory|entry|official):/.test(key))return;
 const ids=tupleOf(key),kind=key.slice(0,key.indexOf(':'));
 const library=kind==='doc-entry'||kind==='doc-official';
 if(ids.length!==(library?3:2)||ids.some(i=>typeof i!=='string'||!i)||kind==='doc-official'&&ids[0]!==officialOwner)
  throw Error('学习记录缺失或格式错误，请检查浏览器数据。');
 return {owner:ids[0],kind,id:ids.at(-1)!,library};
}

// Titles live in the directory. Only body fields need posting updates.
// Keep note locations in the directory, unlike parsed knowledge sections.
export function resourceText(value:unknown){
 const v=value as Document;
 return [v.content,
  ...v.sections?.map(s=>'text' in s?s.label+'\n'+s.text:'')??[]].filter(Boolean).join('\n');
}
export function documentSummary(space:string,{key,tag,value}:Cell,policy?:object){
 const doc=resourceId(key)!,row=value as Document;
 if(!doc||row.id!==doc.id||typeof row.content!=='string'||reference(row))throw Error('学习记录缺失或格式错误，请检查浏览器数据。');
 const {content,chatSnapshot,agentSnapshot,...rest}=row;
 const ref:Reference={space,key,tag,owner:doc.owner,text:textId(content),length:content.length,...policy};
 const trim=content.trim();
 ref.trimmed=trim===content?ref.text:textId(trim);
 if(doc.kind==='doc-note')ref.preview=trim.slice(0,80);
 if(doc.kind==='doc-note'&&row.publishedForStudents===true)ref.studentText=content.slice(0,6000);
 if(doc.library)ref.sections=row.sections?.filter(s=>s.text?.trim()).length??0;
 if(agentSnapshot)ref.agentText=textId(JSON.stringify([agentSnapshot.q,agentSnapshot.a]));
 if(chatSnapshot?.teachingResult)ref.teachingResult=true;
 if(chatSnapshot||agentSnapshot)ref.memoryRestricted=!!(chatSnapshot?.a?.includes('【本人课程学习记忆】')||agentSnapshot?.a?.includes('【本人课程学习记忆】'));
 return {...rest,content:'',__learningRef:ref,
  ...(doc.kind==='doc-memory'&&Reflect.get(row,'source')==='学习记录'&&!Reflect.get(row,'learningPoint')?{learningPoint:content.replace(/^需复习：/,'')}:{}),
  ...(doc.library&&row.sections?{sections:[]}:{}),
  ...(chatSnapshot?{chatSnapshot:{time:chatSnapshot.time,courseId:chatSnapshot.courseId,mode:chatSnapshot.mode,
   sources:chatSnapshot.sources,sourceVersions:chatSnapshot.sourceVersions,studyInsightKind:chatSnapshot.studyInsightKind,q:'',a:''}}:{}),
  ...(agentSnapshot?{agentSnapshot:{index:agentSnapshot.index,agentId:agentSnapshot.agentId,courseId:agentSnapshot.courseId,
   reusable:agentSnapshot.reusable,q:'',a:''}}:{})};
}

// A metadata-only change has its own revision. Overlay the current directory
// fields without replacing text, immutable provenance or parsed sections.
export function joinResource<T extends {id:string}>(row:T,cell:Cell|undefined):T{
 const ref=reference(row),doc=ref?.key&&resourceId(ref.key);
 const full=cell?.value as Document;
 if(!ref||!doc||cell?.tag!==ref.tag||cell.key!==ref.key||doc.id!==row.id||full?.id!==row.id||reference(full)||typeof full.content!=='string')
  throw Error('学习记录缺失或格式错误，请检查浏览器数据。');
 const {__learningRef,__resourceRank,...meta}=row as T&{__learningRef?:Reference;__resourceRank?:number};
 const learning=doc.kind==='doc-memory'&&Reflect.get(full,'source')==='学习记录';
 return {...meta,content:full.content,...(doc.library&&full.sections?{sections:full.sections}:{}),
  ...(learning?{learningPoint:Reflect.get(full,'learningPoint')||full.content.replace(/^需复习：/,'')}:{}),
  ...(full.chatSnapshot?{chatSnapshot:full.chatSnapshot}:{}),...(full.agentSnapshot?{agentSnapshot:full.agentSnapshot}:{})} as unknown as T;
}
