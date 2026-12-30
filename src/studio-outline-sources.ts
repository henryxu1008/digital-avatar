import type {OutlineCoverage,StudioSource} from '../shared/studio-batch.mjs';
import type {ChapterSection} from './course-file-chapters';
import {createCoursePlan} from './studio-course-plan.ts';
import {coursePartSize,type CourseIndex} from '../shared/studio-course.mjs';
import {outlineChapters} from './studio-chapters.ts';
export type {OutlineCoverage} from '../shared/studio-batch.mjs';

export type OutlineSourceFile={name:string;assetId:string;sections:ChapterSection[]};
export type OutlineSamplerOptions={part?:number;legacy?:boolean;course?:boolean;semantic?:boolean};
type Chunk=Pick<StudioSource,'section'|'text'>;

export const outlinePartSize=coursePartSize;
const budget=outlinePartSize,chunkSize=700;
const sentences=typeof Intl.Segmenter==='function'?new Intl.Segmenter('zh',{granularity:'sentence'}):undefined;
function safeEnd(text:string,end:number){
 return end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1])?end-1:end;
}
export function* chunks(text:string,legacy:boolean){
 for(let start=0;start<text.length;){
  let end=Math.min(text.length,start+chunkSize);
  if(end<text.length){
   // Inspect a bounded window even when the document is one long paragraph.
   const boundary=sentences?.segment(text.slice(start,end+2)).containing(chunkSize)?.index;
   // A chapter's opening may be its only excerpt. Prefer a full introductory
   // sentence over appending part of a very long paragraph to it.
   if(boundary&&(boundary>=chunkSize/2||
    !legacy&&!start&&boundary>=32&&/[。！？.!?][”’"')）]*\s*$/.test(text.slice(0,boundary))))end=start+boundary;
   end=safeEnd(text,end);
  }
  const excerpt=text.slice(start,end).trim();
  if(excerpt)yield excerpt;
  start=end;
 }
}
function spread<T>(rows:T[],count:number):T[]{
 if(!count)return [];
 if(count>=rows.length)return rows;
 if(count===1)return [rows[Math.floor(rows.length/2)]];
 return Array.from({length:count},(_,i)=>rows[Math.round(i*(rows.length-1)/(count-1))]);
}

export function chapterLabel(label:string,used:Map<string,number>){
 const base=label.slice(0,safeEnd(label,150));
 let name=base,n=used.get(base)??1;
 while(used.has(name)){
  const suffix='（'+(++n)+'）';
  name=base.slice(0,safeEnd(base,150-suffix.length))+suffix;
 }
 used.set(base,n);
 used.set(name,1);
 return name;
}
// Round-robin allocation, starting with the least represented files/chapters.
function allocate(capacities:number[],limit:number,counts=capacities.map(()=>0)){
 let remaining=limit-counts.reduce((sum,n)=>sum+n,0);
 for(let n=1;n<=limit&&remaining;n++)for(let i=0;i<capacities.length&&remaining;i++){
  if(counts[i]<n&&n<=capacities[i]){counts[i]++;remaining--}
 }
 return counts;
}
function sample(groups:Chunk[][],limit:number){
 const selected=spread(groups,limit);
 const counts=allocate(selected.map(group=>group.length),limit);
 // A single excerpt starts at the chapter opening (not mid-sentence).
 // With more room include both ends and spread the rest across the chapter.
 return selected.flatMap((group,i)=>counts[i]===1?[group[0]]:spread(group,counts[i]));
}

export function createOutlineSampler({part=0,legacy=false,course=false,semantic=false}:OutlineSamplerOptions={}){
 const planner=(course||semantic)&&!legacy?createCoursePlan(semantic):undefined;
 const samples:{material:string;totalChunks:number;chapters:number;byQuota:Chunk[][]}[]=[];
 const ranges:{first:string;last:string}[]=[];
 let sectionCount=0,nonempty=0,available=0;
 function* scan(file:OutlineSourceFile){
  // Identical excerpts in different materials have independent provenance.
  // Within a material, deduplicate before assigning ANY part boundaries.
  const unique=new Set<string>(),labels=new Map<string,number>(),groups:Chunk[][]=[];
  const firstRange=Math.floor(available/budget);
  let totalChunks=0,capacity=0;
  for(const {label,texts} of outlineChapters(file.sections,legacy)){
   yield;
   const excerpts:string[]=[];
   if(planner)unique.clear(); // Preserve a repeated chapter as a review, not a gap.
   let nonblank=false;
   for(const text of texts){
    const value=text.trim();
    if(!value)continue;
    nonblank=true;
    for(const excerpt of chunks(value,legacy)){
     totalChunks++;
     if(totalChunks%64===0)yield;
     if(unique.has(excerpt))continue;
     unique.add(excerpt);
     excerpts.push(excerpt);
    }
   }
   if(nonblank)sectionCount++;
   if(!excerpts.length)continue;
   if(legacy){
    // Old retries spread a flat list of unique chunks, ignoring chapter IDs.
    const section=label.slice(0,safeEnd(label,150));
    for(const text of excerpts)groups.push([{section,text}]);
   }else{
    const section=chapterLabel(label,labels);
    const index=available++,volume=Math.floor(index/budget);
    planner?.add(file.name,section,texts,excerpts,!part||part===volume+1);
    const title=file.name+' · '+section;
    if(index%budget===0)ranges.push({first:title,last:title});
    else ranges[volume].last=title;
    if(part&&part!==volume+1)continue;
    groups.push(excerpts.map(text=>({section,text})));
   }
   capacity+=excerpts.length;
  }
  // A heading can be a substring of a very large Word document. Detach
  // boundary labels along with the short lists of possible samples below.
  for(let i=firstRange;i<ranges.length;i++)ranges[i]=structuredClone(ranges[i]);
  // Final quotas depend on later files. Keep exact positions for each possible
  // quota, detached from this file, so a smaller quota never takes a prefix.
  const limit=Math.min(capacity,Math.max(1,budget-nonempty));
  const byQuota=Array.from({length:limit+1},(_,n)=>sample(groups,n));
  samples.push({material:file.name,totalChunks,chapters:groups.length,byQuota:structuredClone(byQuota)});
  if(groups.length)nonempty++;
 }
 function add(file:OutlineSourceFile){
  const steps=scan(file);
  while(!steps.next().done){/* synchronous consumers and the dedicated worker */}
 }
 // Keep the same ordering and quotas when a browser blocks worker startup.
 // The caller discards the whole sampler if the read is interrupted.
 async function addAsync(file:OutlineSourceFile,signal:AbortSignal){
  signal.throwIfAborted();
  let deadline=performance.now()+12;
  for(const _ of scan(file)){
   if(performance.now()<deadline)continue;
   await new Promise<void>(resolve=>setTimeout(resolve,0));
   signal.throwIfAborted();
   deadline=performance.now()+12;
  }
 }
 function result():{sources:StudioSource[];coverage:OutlineCoverage;courseIndex?:CourseIndex}{
  if(!Number.isSafeInteger(part)||part<0||part>ranges.length)
   throw new RangeError('所选分册超出资料范围，请重新选择。');
  const eligible=spread(samples.filter(file=>file.chapters),budget);
  // First cover distinct chapters across all materials, then reassign spare
  // slots to additional excerpts, without leaving the selected volume.
  const counts=allocate(eligible.map(file=>file.chapters),budget);
  allocate(eligible.map(file=>file.byQuota.length-1),budget,counts);
  const quotas=new Map(eligible.map((file,i)=>[file,counts[i]]));
  const sources:StudioSource[]=[];
  const files=samples.map(file=>{
   const {material,totalChunks,byQuota}=file,selected=byQuota[quotas.get(file)??0];
   for(const chunk of selected)sources.push({id:'D'+(sources.length+1),material,...chunk});
   return {material,totalChunks,sentChunks:selected.length,sections:[...new Set(selected.map(c=>c.section))]};
  });
  const outline=available>budget||semantic&&available>0?planner?.finish(sources,part):undefined;
  return {sources,...(outline?{courseIndex:outline.courseIndex}:{}),coverage:{files,sectionCount,
   ...(outline?{course:outline.course}:{}),totalChunks:files.reduce((sum,f)=>sum+f.totalChunks,0),sentChunks:sources.length,
   ...(available>budget?{selection:{available,part}}:{})}};
 }
 return {add,addAsync,result,ranges:()=>structuredClone(ranges)};
}

export function outlineSnapshot(sampler:ReturnType<typeof createOutlineSampler>,preview:boolean){
 const sample=sampler.result();
 return {sample,ranges:preview&&sample.coverage.selection?sampler.ranges():[]};
}
