import equal from 'fast-deep-equal';
import {validate as isUUID,version as uuidVersion} from 'uuid';
import type {PoolClient} from 'pg';
import {chapterKey,projectReviewModel,reviewedPrerequisites,reviewedRecaps,type Catalogue,type StudioPublication} from '../../shared/graph-review.ts';
import type {KnowledgeModel} from '../../shared/knowledge-model.ts';
import type {CourseWindow} from '../../shared/studio-course.mjs';
import {publishedId,publishedKind} from '../../shared/published-id.ts';
import {buildPatch} from '../../shared/studio-patch.mjs';
import {isDocumentPlan,type StudioBatchOutput,type StudioPlan,type StudioRecord} from '../../shared/studio-batch.mjs';
import {fail,TeachingError,type Actor} from './context.ts';
import type {CourseRow} from './db.ts';
import {accessibleCatalogue,currentTeachingReview} from './graph-review.ts';
import {latestRevision,loadGraph} from './knowledge-graph.ts';
import {assertBatchAccess,batchRecord,publishedRecord,withdrawnPublication,type BatchRow,type Task} from './studio-records.ts';

type Search={revision:number;kind:'思维导图'|'课件PPT';part:number;previous?:string};
type Verify=(data:Task)=>StudioBatchOutput;
type Match={record:StudioRecord;chapters:Catalogue;catalogue:Catalogue};

function matches(actor:Actor,revision:number,plan:StudioPlan,catalogue:Catalogue){
 const window=plan.document?.coverage.course;
 const kind=publishedKind(plan.kind,plan.document?.teaching,plan.document?.layered);
 if(!kind||!window||window.version!==2||window.total!==catalogue.length||window.ids.length!==plan.sources.length||
    plan.id!==publishedId(actor.iss,actor.sub,actor.role,plan.courseId,revision,window.digest,window.part,kind))return;
 const selected=window.ids.map(id=>catalogue[id-1]);
 if(selected.every((row,i)=>{
  const source=plan.sources[i];
  return row&&row.material===source.material&&row.section===source.section&&row.focus===source.text;
 }))return selected;
}

// The index digest is supplied by the client. Verify the approved chapter
// order against this revision before paying, even when every quote matches.
export function preservesReview(window:CourseWindow,data:StudioPublication,model:KnowledgeModel){
 const ids=new Map(data.catalogue.map((c,i)=>[chapterKey(c),i+1]));
 const points=data.review.points.map(p=>({id:p.id,
  chapters:p.sources.map(s=>ids.get(chapterKey(s))!).sort((a,b)=>a-b)}));
 const recaps=reviewedRecaps(points),selected=new Set(window.ids);
 const revisit=recaps.map(([,to])=>to).filter(id=>selected.has(id)).sort((a,b)=>a-b);
 if(!equal(window.revisit??[],revisit))return false;
 const required=new Set(window.links.filter(([, ,kind])=>kind==='requires').map(([a,b])=>a+'/'+b));
 // The window can truncate links to other volumes, never local links.
 const {relations}=projectReviewModel(model,data.review);
 for(const [a,b] of [...recaps,...reviewedPrerequisites(points,relations)])
  if(selected.has(a)&&selected.has(b)&&!required.has(a+'/'+b))return false;
 for(const {from,to,kind} of data.review.declined){
  const a=ids.get(chapterKey(from)),b=ids.get(chapterKey(to));
  if(kind==='infer'&&required.has(a+'/'+b)&&!recaps.some(([first,next])=>first===a&&next===b))return false;
 }
 return true;
}

// Called inside an authorized course snapshot or an admission transaction.
// The previous document is private. A public graph version alone gives no
// right to read its history, another user's work, or even an unsampled chapter.
export async function previousDocument(client:PoolClient,actor:Actor,course:CourseRow,
 search:Search,verify:Verify):Promise<Match|undefined>{
 const {revision,kind,part,previous}=search,id=course.course_id;
 if(revision<2||revision!==await latestRevision(client,id))return;
 const catalogue=await accessibleCatalogue(client,course,revision);
 if(!catalogue.length)return;
 const before=await accessibleCatalogue(client,course,revision-1);
 if(!before.length)return;
 // Filter out private v4 work before the 20-record window. The version
 // nibble alone is not authoritative: matches checks the complete ID below.
 const {rows}=await client.query<BatchRow&{task_id:string}>(`
  SELECT task_id,data,state,attempt,created_at,updated_at,output FROM teaching.studio_batches b
  WHERE iss=$1 AND owner_id=$2 AND owner_role=$3 AND course_id=$4 AND materials <@ $5::text[]
   AND ${publishedRecord} AND NOT ${withdrawnPublication} AND state='completed' AND data#>>'{plan,kind}'=$6
   AND data#>'{plan,document,teaching}' IS NULL AND data#>'{plan,document,layered}' IS NULL
   AND data#>>'{plan,document,coverage,course,part}'=$7
   AND ($8::text IS NULL OR task_id=$8)
  ORDER BY created_at DESC,task_id DESC LIMIT 20`,
 [actor.iss,actor.sub,actor.role,id,course.materials,kind,String(part),previous??null]);
 for(const row of rows){
  const {plan}=row.data;
  if(row.task_id!==plan.id||plan.kind!==kind||plan.document?.coverage.course?.part!==part)continue;
  const chapters=matches(actor,revision-1,plan,before);
  if(!chapters)continue;
  assertBatchAccess(row,actor,course);
  try{
   if(!equal(verify(row.data),row.output))continue;
  }catch(error){
   if(error instanceof TeachingError&&error.status===409)continue;
   throw error;
  }
  return {record:batchRecord(row),chapters,catalogue};
 }
}

// The workbench assigns random v4 IDs to private plans. The published
// reader already binds the graph revision into its deterministic v5 ID.
// Preserve that wire format for queued jobs and their original receipts.
export function isPublicationPlan(plan:StudioPlan):plan is StudioPlan&{
 kind:Search['kind'];document:NonNullable<StudioPlan['document']>
}{
 return isDocumentPlan(plan)&&(!!plan.document?.patch||!!plan.document?.teaching||
  plan.document?.coverage?.course?.version===2&&isUUID(plan.id)&&uuidVersion(plan.id)===5);
}

export async function checkPublicationPlan(client:PoolClient,actor:Actor,course:CourseRow,
 plan:StudioPlan,verify:Verify){
 if(!isPublicationPlan(plan))return;
 const {teaching,patch,coverage:{course:window}}=plan.document;
 // Serialize the final version check with both graph writes and restores.
 // authorizeCourse has already locked the school against roster changes.
 await client.query('SELECT course_id FROM teaching.courses WHERE course_id=$1 FOR SHARE',[course.course_id]);
 if(teaching){
  const current=await latestRevision(client,course.course_id);
  if(!current||!window||patch||plan.kind!=='课件PPT')fail(409,'生成任务与请求摘要不匹配。');
  const {model}=await loadGraph(client,course.course_id,current);
  const data=await currentTeachingReview(client,course,model);
  if(!data||!matches(actor,current,plan,data.catalogue)||!preservesReview(window,data,model))
   fail(409,'生成任务与请求摘要不匹配。');
  return;
 }
 if(!patch){
  const revision=await latestRevision(client,course.course_id);
  if(!matches(actor,revision,plan,await accessibleCatalogue(client,course,revision)))
   fail(409,'知识图谱已更新，请重新打开后编辑。');
  return;
 }
 const {revision,previous,digest}=patch;
 const prior=window&&await previousDocument(client,actor,course,{revision,previous,kind:plan.kind,part:window.part},verify);
 if(!prior||prior.record.digest!==digest||prior.record.plan.goal!==plan.goal||
    !matches(actor,revision,plan,prior.catalogue)||
    !equal(buildPatch(prior.record,prior.chapters,prior.catalogue,plan,revision),patch))
  fail(409,'生成任务与请求摘要不匹配。');
}
