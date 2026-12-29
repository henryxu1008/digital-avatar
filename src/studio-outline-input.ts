import type {Course,Store,User} from './identity';
import type {StudioTask} from './studio-tasks';
import type {OutlineInput} from '../shared/studio-outline.mjs';
import {hasOutlineEvidence,outlineInputIssue} from '../shared/studio-outline.mjs';
import {loadCourseChapterSections,loadCourseSections} from './course-files';
import {createOutlineSampler,outlineSnapshot,type OutlineSamplerOptions,type OutlineSourceFile} from './studio-outline-sources';
import type {OutlineWork} from './studio-outline-worker';
import {artifactsFor} from './learning-artifacts';
import {loadArtifactBody} from './artifact-reader';
import {textId} from './learning-summary';
import {isOutlineKind,outlineScope,reusableOutline} from './studio-outline';
import {studioTasksFor} from './studio-tasks';
import {applyReviewedCourse} from './studio-reviewed-course';

type Snapshot=ReturnType<typeof outlineSnapshot>;
type OutlineSample=Snapshot['sample'];
export const courseIndexLimit=1000;
async function exchange(worker:Worker,job:OutlineWork,signal:AbortSignal){
 signal.throwIfAborted();
 let timer:ReturnType<typeof setTimeout>|undefined,abort=()=>{};
 try{
  return await new Promise<Snapshot|null>((resolve,reject)=>{
   const fail=()=>reject(Error('资料读取失败，请核对原文后重试。'));
   abort=()=>reject(signal.reason);
   signal.addEventListener('abort',abort,{once:true});
   worker.onmessage=({data})=>data?.error?reject(Error(data.error)):resolve(data);
   worker.onerror=e=>{e.preventDefault();fail()};
   worker.onmessageerror=fail;
   if(job.op==='start')timer=setTimeout(fail,10_000);
   worker.postMessage(job);
  });
 }finally{
  clearTimeout(timer);
  signal.removeEventListener('abort',abort);
  worker.onmessage=worker.onerror=worker.onmessageerror=null;
 }
}

async function startWorker(options:OutlineSamplerOptions,signal:AbortSignal){
 if(typeof Worker==='undefined')return;
 let worker:Worker|undefined;
 try{
  worker=new Worker(new URL('./studio-outline-worker.ts',import.meta.url),{type:'module'});
  await exchange(worker,{op:'start',options},signal);
  return worker;
 }catch{
  worker?.terminate();
  // A blocked module worker can use the cooperative sampler before any
  // materials have been sent. Never restart a cancelled or partial scan.
  signal.throwIfAborted();
 }
}

// Send only the chapter fields used by the sampler (not spreadsheet rows).
// One outstanding batch bounds serialization work and permits cancellation.
async function sendFile(worker:Worker,file:OutlineSourceFile,signal:AbortSignal){
 const {sections,name,assetId}=file;
 const batchLimit=262_144;
 let start=0;
 do{
  const batch:OutlineSourceFile['sections']=[];
  let units=0;
  while(start<sections.length&&batch.length<256){
   const {label,chapter,chapterId}=sections[start];
   let text=sections[start].text;
   if(batch.length&&units+text.length>batchLimit)break;
   // A Word file without styled headings can be a single very long body.
   while(text.length>batchLimit){
    await exchange(worker,{op:'prefix',text:text.slice(0,batchLimit)},signal);
    text=text.slice(batchLimit);
   }
   start++;
   batch.push({label,text,chapter,chapterId});
   units+=text.length;
  }
  await exchange(worker,{op:'add',file:{name,assetId,sections:batch},last:start===sections.length},signal);
 }while(start<sections.length);
}

// Read one file at a time. The confirmation dialog retains the local index
// and coverage, and the runner rechecks asset IDs and the preview digest.
async function collectOutline(course:Course,materials:string[],signal:AbortSignal,options:OutlineSamplerOptions,versions?:Record<string,string>){
 let sampler:ReturnType<typeof createOutlineSampler>|undefined,worker:Worker|undefined;
 const preview=versions===undefined;
 const stop=()=>{worker?.terminate();worker=undefined};
 signal.addEventListener('abort',stop,{once:true});
 try{
  for(const name of materials){
   signal.throwIfAborted();
   const asset=course.materialAssets?.[name];
   if(!asset||versions&&asset.id!==versions[name])throw Error('资料已变更：'+name);
   const sections=options.legacy?await loadCourseSections(asset):await loadCourseChapterSections(asset,signal);
   signal.throwIfAborted();
   if(!sampler&&!worker){
    if(options.course&&(materials.length>1||sections.length>=64||sections.reduce((n,s)=>n+s.text.length,0)>=32_768))
     worker=await startWorker(options,signal);
    if(!worker)sampler=createOutlineSampler(options);
   }
   const file={name,assetId:asset.id,sections};
   if(worker)await sendFile(worker,file,signal);
   else if(options.course)await sampler!.addAsync(file,signal);
   else sampler!.add(file);
  }
  signal.throwIfAborted();
  if(!worker)return outlineSnapshot(sampler??createOutlineSampler(options),preview);
  return (await exchange(worker,{op:'finish',preview},signal))!;
 }finally{
  signal.removeEventListener('abort',stop);
  stop();
 }
}

// The same asset can fall back from PDF bookmarks to page numbers on a
// later read. Bind both the excerpts and the range the user confirmed.
function previewDigest({sources,coverage}:OutlineSample){
 return textId(JSON.stringify([sources,coverage]));
}
function digestSources({sources,coverage}:OutlineSample){
 return textId(JSON.stringify(coverage.course?[sources,coverage.course]:sources));
}

// The first v2 sampler did not include private inferred reading suggestions.
// Recreate just that projection from the current authorized scan. Never use
// a saved index or digest as the source of the replacement course window.
function beforeInferred({sources,coverage,courseIndex}:OutlineSample):OutlineSample|undefined{
 const {course}=coverage;
 if(course?.version!==2||!courseIndex||!Array.isArray(courseIndex.inferred)||course.digest!==textId(JSON.stringify(courseIndex)))return;
 const {inferred,...index}=courseIndex;
 return {sources,courseIndex:index,coverage:{...coverage,course:{...course,digest:textId(JSON.stringify(index))}}};
}

function confirmedSample(task:StudioTask,sample:OutlineSample){
 const preview=task.outlinePreviewDigest;
 const matches=(s:OutlineSample)=>preview!==undefined?previewDigest(s)===preview:
  !task.pendingOutline||task.pendingOutline.sourceDigest===digestSources(s);
 if(matches(sample))return sample;
 const previous=task.courseVersion===2?beforeInferred(sample):undefined;
 if(previous&&matches(previous))return previous;
 if(preview!==undefined)throw Error('预览后的资料已变更，请重新确认生成范围。');
 throw Error('任务资料已变更，请核对原生成记录。');
}

// A past decision must never be counted as a new passage from the textbook.
// The teacher compares the raw index against a separate, editable draft.
export async function readReviewIndex(course:Course,materials:string[],signal:AbortSignal){
 const {sample}=await collectOutline(course,materials,signal,{part:0,course:true,semantic:true});
 return sample.courseIndex;
}

export async function previewOutline(course:Course,materials:string[],signal:AbortSignal,part:number){
 const {sample:raw,ranges}=await collectOutline(course,materials,signal,{part,course:true,semantic:true});
 const sample=applyReviewedCourse(course,raw);
 const {sources,coverage}=sample;
 // Do not put the names of unselected chapters into the saved plan or request.
 return {coverage,courseIndex:sample.courseIndex,digest:previewDigest(sample),canCite:hasOutlineEvidence(sources),ranges};
}

export async function sampleOutline(course:Course,task:StudioTask,signal:AbortSignal){
 // Old tasks can already have a paid receipt for the former extraction and
 // sampling protocol. Never change that protocol while recovering a task.
 const options=task.outlinePart===undefined?{legacy:true}:{part:task.outlinePart,course:!!task.courseVersion,semantic:task.courseVersion===2};
 const {sample}=await collectOutline(course,task.materials,signal,options,task.versions);
 if(!task.useCourseReview||task.pendingOutline&&!task.pendingOutline.courseIndex)return sample;
 return applyReviewedCourse(course,sample,task.pendingOutline?.courseIndex);
}

export async function prepareOutline(store:Store,user:User,task:StudioTask,scan:OutlineSample){
 if(!isOutlineKind(task.kind)||task.templateVersion!==2)throw Error('生成模板不匹配。');
 const sample=confirmedSample(task,scan);
 const {sources,coverage}=sample;
 if((coverage.selection?.part??0)!==(task.outlinePart??0))throw Error('任务资料已变更，请核对原生成记录。');
 if(!sources.length)throw Error('所选资料没有可提取文本，请更换资料。');
 const sourceDigest=digestSources(sample);
 const input:OutlineInput={question:'生成'+task.kind,kind:task.kind,outlineVersion:2,
  mode:task.mode,goal:task.goal,difficulty:task.difficulty,sources,...(coverage.course?{course:coverage.course}:{})};
 const scope=outlineScope(user,task);
 if(scope!==task.outlineScope)throw Error('当前账号或资料已变更，请使用原任务所属账号核对。');
 if(task.pendingOutline){
  if(task.pendingOutline.scope!==scope||task.pendingOutline.sourceDigest!==sourceDigest)
   throw Error('任务资料已变更，请核对原生成记录。');
  if(task.pendingOutline.outline)input.outline=task.pendingOutline.outline;
  if(task.pendingOutline.semantic)input.semantic=task.pendingOutline.semantic;
 }else{
  const from=reusableOutline(user,task,studioTasksFor(store,user));
  if(from){
   const summary=artifactsFor(store,user).find(a=>a.id===from);
   if(!summary)throw Error('原知识大纲已不可用，请刷新核对。');
   const body=await loadArtifactBody(store,user,summary);
   const previous=task.courseVersion===2&&body.studio?.outline&&body.studio.sourceDigest!==sourceDigest?
    beforeInferred(sample):undefined;
   if(body.studio?.outline&&(body.studio.sourceDigest===sourceDigest||previous&&body.studio.sourceDigest===digestSources(previous))){
    input.outline=body.studio.outline;
    if(body.studio.semantic)input.semantic=body.studio.semantic;
   }
  }
 }
 const issue=outlineInputIssue(input);
 if(issue)throw Error(issue+'，请核对资料与生成要求。');
 const courseIndex=sample.courseIndex&&sample.courseIndex.chapters.length<=courseIndexLimit?sample.courseIndex:undefined;
 return {input,coverage,sourceDigest,scope,courseIndex};
}
