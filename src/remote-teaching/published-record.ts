import {publishedId} from '../../shared/published-id.ts';
import {publicationSchema} from '../../shared/graph-review.ts';
import {buildPatch,type LessonPatch} from '../../shared/studio-patch.mjs';
import equal from 'fast-deep-equal';
import {courseGraphSchema,graphPath,type CourseGraph} from '../../shared/knowledge-api.ts';
import {documentPlanIssue,studioPlanInput,type StudioPlan,type StudioRecord} from '../../shared/studio-batch.mjs';
import type {Me} from '../../shared/teaching-api.ts';
import {courseAIGateway,CourseConnectionError,CourseGatewayError,studioProgress,waitForAccount,type CourseAIConfig} from '../course-ai-gateway.ts';
import {checkStudioRecord,studioHash} from '../studio-record.ts';
import type {publishedSample} from '../studio-publication.ts';
import {request} from './client.ts';

type Sample=ReturnType<typeof publishedSample>;
export type DocumentKind='思维导图'|'课件PPT'|'教学讲解'|'分层讲解';
// All three deck variants have their own published IDs and restore checks.
export const lessonKind=(kind:DocumentKind)=>kind==='教学讲解'||kind==='分层讲解';
const planKind=(kind:DocumentKind)=>lessonKind(kind)?'课件PPT':kind;
const remote={sameOrigin:true};
export const planId=(me:Me,source:CourseGraph,sample:Sample,kind:DocumentKind)=>
 publishedId(me.school,me.userId,me.role,source.courseId,source.model.revision,
  sample.coverage.course!.digest,sample.coverage.course!.part,kind);

export function publicationPlan(me:Me,source:CourseGraph,sample:Sample,kind:DocumentKind,model:CourseAIConfig,prior?:StudioRecord,goal=''):StudioPlan{
 const reuse=kind==='课件PPT'&&prior?.plan.kind==='思维导图'&&prior.state==='completed'&&
  prior.plan.id===planId(me,source,sample,'思维导图')?prior.artifact?.output:undefined;
 const layered=kind==='分层讲解';
 const plan:StudioPlan={id:planId(me,source,sample,kind),courseId:source.courseId,kind:planKind(kind),
  count:layered?sample.sources.length+2:1,goal:reuse?prior!.plan.goal:goal.trim(),avoidQuestion:'',
  modelId:model.modelId,revision:model.revision,sources:sample.sources,
  document:{version:2,mode:'课后复习',difficulty:'综合',coverage:sample.coverage,
   ...(lessonKind(kind)?{teaching:1}:{}),...(layered?{layered:1}:{}),
   ...(reuse?.outline?{outline:reuse.outline,...(reuse.semantic?{semantic:reuse.semantic}:{})}:{})}};
 const issue=documentPlanIssue(plan);
 if(issue)throw Error(issue);
 return plan;
}

export async function currentPublication(me:Me,source:CourseGraph,signal:AbortSignal){
 const latest=await request(graphPath(source.courseId),courseGraphSchema,me,signal);
 if(latest.courseId!==source.courseId||latest.model.revision!==source.model.revision||
  !latest.studio||!equal(latest.studio,source.studio)||!equal(latest.exclusions,source.exclusions))
  throw Error('知识图谱已更新，请重新打开后编辑。');
}

export type PatchPreview={patch:LessonPatch;goal:string};
export async function previewChanges(me:Me,source:CourseGraph,sample:Sample,kind:DocumentKind,
 model:CourseAIConfig,signal:AbortSignal,prior?:StudioRecord):Promise<PatchPreview>{
 if(lessonKind(kind))throw Error('教学讲解不支持局部修订。');
 const revision=source.model.revision,part=sample.coverage.course!.part;
 const previous=await courseAIGateway<{record:StudioRecord;chapters:unknown}>('course-ai-studio-batch',{
  op:'previous',courseId:source.courseId,ownerId:me.userId,revision,kind,part
 },signal,remote);
 const window=previous.record?.plan?.document?.coverage.course;
 if(!window||window.part!==part||!source.studio)throw Error('云端生成记录与原任务不匹配。');
 const id=publishedId(me.school,me.userId,me.role,source.courseId,revision-1,window.digest,part,kind);
 const record=await checkStudioRecord(previous.record,id,source.courseId);
 const plan=publicationPlan(me,source,sample,kind,model,prior,record.plan.goal);
 const chapters=publicationSchema.shape.catalogue.parse(previous.chapters);
 const patch=buildPatch(record,chapters,source.studio.catalogue,plan,revision);
 if(!patch||documentPlanIssue({...plan,document:{...plan.document!,patch}}))
  throw Error('没有可安全局部更新的章节组合，请核对分册、学习目标和章节结构。');
 return {patch,goal:record.plan.goal};
}

type PublicationIntent=
 |{model:CourseAIConfig;prior?:StudioRecord;retry?:number;digest?:string;goal?:string;preview?:PatchPreview}
 |{archive:string;retry:number;preview?:never};

// The same personal, versioned ID is used on both devices, even after a
// response is lost or the model configuration changes. An ordinary read
// never creates a task or retries a failed provider request.
export async function publishedRecord(me:Me,source:CourseGraph,sample:Sample,kind:DocumentKind,signal:AbortSignal,
 intent?:PublicationIntent){
 if(lessonKind(kind)&&intent?.preview)throw Error('教学讲解不支持局部修订。');
 const id=planId(me,source,sample,kind),scope={courseId:source.courseId,ownerId:me.userId,id};
 const call=<T>(body:object)=>courseAIGateway<T>('course-ai-studio-batch',{...scope,...body},signal,remote);
 const read=async()=>{
  const record=await checkStudioRecord(await call<StudioRecord>({op:'restore'}),id,source.courseId);
  if(record.plan.kind!==planKind(kind)||(record.plan.document?.teaching===1)!==lessonKind(kind)||
    (record.plan.document?.layered===1)!==(kind==='分层讲解')||
    !equal(record.plan.document?.coverage,sample.coverage)||!equal(record.plan.sources,sample.sources))
   throw Error('云端生成记录与原任务不匹配。');
  return record;
 };
 let record:StudioRecord|undefined;
 try{record=await read()}catch(e){
  if(!(e instanceof CourseGatewayError&&e.status===404))throw e;
 }
 if(intent){
  if(!record&&'model' in intent&&intent.retry===undefined){
   const plan=publicationPlan(me,source,sample,kind,intent.model,intent.prior,intent.preview?.goal??intent.goal);
   if(intent.preview){
    plan.document!.patch=intent.preview.patch;
    if(plan.goal!==intent.preview.goal||intent.preview.patch.revision!==source.model.revision||documentPlanIssue(plan))
     throw Error('局部修订与本册教材不匹配');
   }
   const digest=await studioHash(studioPlanInput(plan));
   await currentPublication(me,source,signal);
   await call({op:'submit',plan,digest,context:{batchId:id,mode:plan.document!.mode,difficulty:plan.document!.difficulty}});
  }else if(record?.state==='failed'&&record.attempt===intent.retry){
   // The last receipt may survive an interrupted archive. Verify the full
   // prefix again before permitting recovery without an active model.
   if('archive' in intent){
    if(kind!=='分层讲解'||record.digest!==intent.archive||record.steps.length!==record.plan.count)
     throw Error('云端生成记录与原任务不匹配。');
   }else if(intent.digest&&record.digest!==intent.digest)throw Error('云端生成记录与原任务不匹配。');
   else if(record.plan.modelId!==intent.model.modelId||record.plan.revision!==intent.model.revision)
    throw Error('原任务的模型版本已变更，请核对生成记录。');
   await currentPublication(me,source,signal);
   await call({op:'resume',attempt:intent.retry,digest:record.digest});
  }else return record;
  record=await read();
 }
 return record;
}

export async function watchPublication(me:Me,source:CourseGraph,sample:Sample,kind:DocumentKind,signal:AbortSignal,
 update:(r:StudioRecord|undefined,progress?:number)=>void,intent?:PublicationIntent){
 const layered=kind==='分层讲解';
 let failures=0,digest:string|undefined,interruption:Error|undefined;
 // A reconnect or a terminal frame always reads a verified snapshot. Even
 // a lost submit or resume reply must never cause a second write.
 restore:while(!signal.aborted){
  try{
   const record=await publishedRecord(me,source,sample,kind,signal,intent);
   intent=undefined;
   if(signal.aborted)return;
   if(!record&&interruption)throw interruption;
   if(digest&&record?.digest!==digest)throw Error('云端生成记录与原任务不匹配。');
   update(record);
   if(!record||record.state==='completed'||record.state==='failed')return;
   digest=record.digest;
   const params={id:record.id,digest,ownerId:me.userId,courseId:source.courseId,from:layered?record.steps.length:0};
   for(let i=0;!signal.aborted;i++){
    const started=Date.now();
    for await(const view of studioProgress(params,signal,remote)){
     if(signal.aborted)return;
     if(view.id!==record.id||view.digest!==digest)throw Error('云端生成记录与原任务不匹配。');
     if(view.state==='completed'||view.state==='failed')continue restore;
     // Stream cursors only advance the progress indicator. Never expose a
     // document or count credits from an unverified stream of receipts.
     if(layered){
      if(view.from!==params.from||!Array.isArray(view.steps)||view.from+view.steps.length>record.plan.count)
       throw Error('云端生成记录与原任务不匹配。');
      params.from+=view.steps.length;
      if(view.steps.length||Date.now()-started>=15000)failures=0;
     }
     if(view.state==='waiting'||view.state==='running')update({...record,state:view.state},layered?params.from:undefined);
    }
    if(i>=90)throw Error('进度连接中断，请从生成记录核对原任务。');
    await waitForAccount(Math.min(5000,1000+i*250),signal);
   }
  }catch(e){
   if(signal.aborted)return;
   if(!layered||!(e instanceof CourseConnectionError||e instanceof CourseGatewayError&&[502,503,504].includes(e.status))||
     ++failures>6)throw e;
   intent=undefined;interruption=e;
   await waitForAccount(Math.min(8000,300*2**(failures-1)),signal);
  }
 }
}
