import {randomUUID} from 'node:crypto';
import {createRoute,type OpenAPIHono,z} from '@hono/zod-openapi';
import type {Pool,PoolClient} from 'pg';
import {teachingBase} from '../../shared/request-limits.mjs';
import {studioArchiveInputSchema,studioArchiveReceiptSchema,studioDetailSchema,studioPageSchema,
 type StudioEntry,type StudioDetail,type StudioArchiveInput,type StudioArchiveReceipt} from '../../shared/studio-archive.ts';
import {authorizeCourse,inTransaction,snapshot,type CourseRow} from './db.ts';
import {fail,TeachingError,type Actor} from './context.ts';
import {digest} from './digest.ts';
import {authorizeAgent} from './agent-runtime.ts';
import type {AgentInput} from '../../shared/agent-api.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {assertBatchAccess,findBatch,withdrawnPublication,type BatchRow} from './studio-records.ts';

type Scope={client:PoolClient;actor:Actor;course:CourseRow;policy?:PublicationPolicy};
const owner=({actor,course}:Scope)=>[actor.iss,actor.sub,actor.role,course.course_id];
const owned='iss=$1 AND owner_id=$2 AND owner_role=$3 AND course_id=$4';
const missing=()=>fail(404,'未找到可访问的 Studio 记录。');
const stale=()=>fail(409,'当前版本已变化，请先核对另一设备保存的版本。');

async function source(scope:Scope,key:string){
 const {client,actor,course,policy}=scope;
 const row=await findBatch(client,key);
 if(!row)return missing();
 assertBatchAccess(row,actor,course);
 const {agent,plan}=row.data;
 if(!!agent!==!!plan.grounding)return missing();
 if(agent)await authorizeAgent(client,actor,agent.input,policy,false);
 return row;
}
function batchCitations({data:{agent,plan}}:BatchRow){
 if(agent)return agent.citations.map(({resourceId,revision,title,location,text})=>({resourceId,revision,title,location,quote:text}));
 return plan.sources.map(({material,section,text})=>({title:material,location:section,quote:text}));
}
function summary({data:{plan,steps,error,digest},state,attempt,updated_at}:BatchRow):StudioEntry{
 return {id:plan.id,title:plan.kind+(plan.goal?' · '+plan.goal:''),origin:'batch',revision:0,updatedAt:updated_at.toISOString(),
  progress:{state,saved:steps.length,count:plan.count,attempt,digest,...(state==='failed'?{error:error||'任务中断，请核对原任务。'}:{})}};
}
async function batch(scope:Scope,id:string){
 const key=digest([scope.actor.iss,scope.actor.sub,scope.actor.role,id]);
 const row=await source(scope,key);
 const {plan,events,agent,steps}=row.data;
 // Read the durable result, never replay inference to recreate a missing output.
 return {...summary(row),latest:0,events,tools:agent?.events??[],citations:batchCitations(row),
  template:[plan.kind,row.data.context?.mode,row.data.context?.difficulty,plan.document?.version].filter(Boolean).join(' · '),
  body:row.output?JSON.stringify(row.output,null,2):steps.map(s=>s.text).join('\n')};
}
type Edition={
 id:string;revision:number;title:string;templateId:string;batchKey:string|null;browserId:string|null;materials:string[];
 updatedAt:Date;status:StudioEntry['status']|null;reviewRevision:number|null;latest:number;
};
const columns=`e.work_id AS id,e.revision,e.title,e.template_id AS "templateId",e.batch_key AS "batchKey",
 e.browser_id AS "browserId",e.materials,e.created_at AS "updatedAt",r.status,r.review_revision AS "reviewRevision"`;
const reviewOf=`LEFT JOIN LATERAL (SELECT status,review_revision FROM teaching.studio_reviews
 WHERE work_id=e.work_id AND revision=e.revision ORDER BY review_revision DESC LIMIT 1) r ON true`;
async function authorizeEdition(scope:Scope,row:Edition){
 if(!row.materials.every(name=>scope.course.materials.includes(name)))return missing();
 const derived=row.batchKey?await source(scope,row.batchKey):undefined;
 const item:StudioEntry={id:row.id,revision:row.revision,title:row.title,origin:row.browserId?'browser':'manual',
  updatedAt:row.updatedAt.toISOString(),...(derived?{batchId:derived.data.plan.id}:{}),
  ...(row.status?{status:row.status,reviewRevision:row.reviewRevision!}:{})};
 return {item,derived};
}
async function edition(scope:Scope,id:string,revision?:number){
 const {rows:[row]}=await scope.client.query<Edition>(`SELECT ${columns},
  (SELECT max(revision) FROM teaching.studio_editions WHERE work_id=e.work_id) AS latest
  FROM teaching.studio_editions e ${reviewOf} WHERE ${owned} AND e.work_id=$5 AND ($6::integer IS NULL OR e.revision=$6)
  ORDER BY e.revision DESC LIMIT 1`,[...owner(scope),id,revision]);
 if(!row)return missing();
 return {...await authorizeEdition(scope,row),row};
}
async function detail(scope:Scope,id:string,revision?:number):Promise<StudioDetail>{
 const {row,item,derived}=await edition(scope,id,revision);
 const {rows:[content]}=await scope.client.query<{body:string;template:string}>(`SELECT body,description AS template
  FROM teaching.studio_editions JOIN teaching.studio_templates USING(template_id)
  WHERE work_id=$1 AND revision=$2`,[id,row.revision]);
 const citations=derived?batchCitations(derived):(await scope.client.query<StudioDetail['citations'][number]>(
  'SELECT title,location,quote FROM teaching.studio_citations WHERE work_id=$1 AND revision=$2 ORDER BY ordinal',[id,row.revision])).rows;
 return {...item,...content,latest:row.latest,citations,events:[],tools:[]};
}
const size=15;
type JobSummary={id:string;input:AgentInput|null;grounded:boolean;title:string;updatedAt:Date;
 progress:NonNullable<StudioEntry['progress']>};
async function jobSummary(scope:Scope,{id,input,grounded,title,updatedAt,progress}:JobSummary):Promise<StudioEntry>{
 if(grounded!==!!input)return missing();
 if(input)await authorizeAgent(scope.client,scope.actor,input,scope.policy,false);
 return {id,origin:'batch',title,revision:0,updatedAt:updatedAt.toISOString(),progress};
}
async function list(scope:Scope,queue:boolean,page:number){
 const {client}=scope,items:StudioEntry[]=[];
 // Select metadata only. Suppress withdrawn entries before computing public
 // pages, using the same authorizer as details, receipts and derived versions.
 for(let offset=0,skip=(page-1)*size;;offset+=32){
  const params=[...owner(scope),offset];
  const {rows}=queue?await client.query<JobSummary>(`SELECT task_id AS id,data#>'{agent,input}' AS input,
   (data->'plan' ? 'grounding') AS grounded,
   concat_ws(' · ',data#>>'{plan,kind}',nullif(data#>>'{plan,goal}','')) AS title,updated_at AS "updatedAt",
   jsonb_strip_nulls(jsonb_build_object('state',state,'count',data#>'{plan,count}','attempt',attempt,
    'digest',data->>'digest','saved',jsonb_array_length(data->'steps'),
    'error',CASE WHEN state='failed' THEN data->>'error' END)) AS progress
   FROM teaching.studio_batches b WHERE ${owned} AND materials <@ $6::text[] AND NOT ${withdrawnPublication}
   ORDER BY created_at DESC,task_id DESC LIMIT 32 OFFSET $5`,[...params,scope.course.materials]):
   await client.query<Edition>(`SELECT ${columns} FROM (
    SELECT DISTINCT ON(work_id) work_id,title,template_id,batch_key,browser_id,revision,materials,created_at
    FROM teaching.studio_editions WHERE ${owned} ORDER BY work_id,revision DESC
   ) e ${reviewOf} ORDER BY e.created_at DESC,e.work_id DESC LIMIT 32 OFFSET $5`,params);
  for(const row of rows){
   try{
    const item='progress' in row?await jobSummary(scope,row):(await authorizeEdition(scope,row)).item;
    if(skip){skip--;continue}
    if(items.length===size)return {items,more:true};
    items.push(item);
   }catch(e){if(!(e instanceof TeachingError&&[403,404,409].includes(e.status)))throw e}
  }
  if(rows.length<32)return {items,more:false};
 }
}

async function receipt(scope:Scope,requestId:string,checksum?:string){
 const {rows:[row]}=await scope.client.query<{digest:string;workId:string;revision:number;reviewRevision:number|null}>(
  `SELECT digest,work_id AS "workId",revision,review_revision AS "reviewRevision" FROM teaching.studio_receipts
   WHERE ${owned} AND request_id=$5`,[...owner(scope),requestId]);
 if(!row)return;
 if(checksum&&checksum!==row.digest)fail(409,'请求编号已用于其他作品操作。');
 await edition(scope,row.workId,row.revision);
 return {requestId,workId:row.workId,revision:row.revision,...(row.reviewRevision?{reviewRevision:row.reviewRevision}:{})};
}
async function append(scope:Scope,input:StudioArchiveInput,requestId:string):Promise<StudioArchiveReceipt>{
 const {client,course}=scope;
 if(input.kind==='review'){
  const {workId,revision,status}=input;
  const {item}=await edition(scope,workId,revision);
  if((item.reviewRevision??0)!==input.expectedRevision)return stale();
  const reviewRevision=input.expectedRevision+1;
  const inserted=await client.query(`INSERT INTO teaching.studio_reviews(work_id,revision,review_revision,status)
   VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,[workId,revision,reviewRevision,status]);
  if(!inserted.rowCount)return stale();
  return {requestId,workId,revision,reviewRevision};
 }
 let workId=randomUUID() as string,revision=1,batchKey:string|undefined,materials:string[]=[];
 if(input.kind==='browser'){
  const {rows:[existing]}=await client.query<{id:string}>(`SELECT work_id AS id FROM teaching.studio_editions
   WHERE ${owned} AND browser_id=$5`,[...owner(scope),input.sourceId]);
  if(existing){
   const prior=await detail(scope,existing.id,1);
   const {title,body,template,citations}=input;
   const original=(await edition(scope,existing.id,1)).row;
   if(digest({title,body,template,citations,materials:input.materials})!==digest({title:prior.title,
    body:prior.body,template:prior.template,citations:prior.citations,materials:original.materials}))
    fail(409,'同一来源已有不同内容，请在原记录上编辑。');
   return {requestId,workId:existing.id,revision:1};
  }
  materials=input.materials;
  if(!materials.every(name=>course.materials.includes(name)))return missing();
 }else if(input.workId){
  if(input.batchId)fail(400,'编辑时不能更换原任务。');
  workId=input.workId;
  const {row}=await edition(scope,workId);
  if(input.expectedRevision!==row.revision)return stale();
  revision=row.revision+1;
  batchKey=row.batchKey??undefined;
  materials=row.materials;
 }else{
  if(input.expectedRevision)return stale();
  if(input.batchId){
   batchKey=digest([scope.actor.iss,scope.actor.sub,scope.actor.role,input.batchId]);
   const row=await source(scope,batchKey);
   if(!row.output)fail(409,'请等待后台任务完成。');
  }
 }
 const templateId=randomUUID();
 await client.query('INSERT INTO teaching.studio_templates(template_id,description) VALUES($1,$2)',[templateId,input.template]);
 const written=await client.query(`INSERT INTO teaching.studio_editions
  (iss,owner_id,owner_role,course_id,work_id,revision,title,body,template_id,browser_id,materials,batch_key)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
  [...owner(scope),workId,revision,input.title,input.body,templateId,input.kind==='browser'?input.sourceId:null,materials,batchKey]);
 if(!written.rowCount)return stale();
 if(input.kind==='browser'&&input.citations.length)
  await client.query(`INSERT INTO teaching.studio_citations(work_id,revision,ordinal,title,location,quote)
   SELECT $1,$2,n,f->>'title',f->>'location',f->>'quote' FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY x(f,n)`,
   [workId,revision,JSON.stringify(input.citations)]);
 else if(revision>1)await client.query(`INSERT INTO teaching.studio_citations
  SELECT work_id,$2,ordinal,title,location,quote FROM teaching.studio_citations WHERE work_id=$1 AND revision=$2-1`,
  [workId,revision]);
 return {requestId,workId,revision};
}
async function save(scope:Scope,id:string,input:StudioArchiveInput){
 const {client}=scope;
 const checksum=digest(input);
 await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['studio',...owner(scope),id])]);
 const replay=await receipt(scope,id,checksum);
 if(replay)return replay;
 if(scope.course.phase!=='进行中')fail(409,'课程已结束，作品仅供查阅。');
 const result=await append(scope,input,id);
 await client.query(`INSERT INTO teaching.studio_receipts
  (iss,owner_id,owner_role,course_id,request_id,digest,work_id,revision,review_revision)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[...owner(scope),id,checksum,result.workId,result.revision,result.reviewRevision]);
 return result;
}

type Env={Variables:{actor:Actor}};
const path='/courses/{courseId}/studio';
const params=z.object({courseId:z.coerce.number().int().positive().max(2147483647)});
const headers=z.object({'x-teaching-actor':z.string().min(1)});
const json=<T extends z.ZodType>(schema:T)=>({'application/json':{schema}});
const error={description:'Request failed',content:json(z.object({error:z.string()}))};
const response=<T extends z.ZodType>(schema:T)=>({200:{description:'Success',content:json(schema)},
 400:error,401:error,403:error,404:error,409:error,413:error,503:error});
const tab=z.enum(['batch','work']);
export function registerStudioArchive(app:OpenAPIHono<Env,{},typeof teachingBase>,pool:Pool,policy?:PublicationPolicy){
 function use<T>(actor:Actor,courseId:number,run:(scope:Scope)=>Promise<T>,write=false){
  const txn=write?inTransaction:snapshot;
  return txn(pool,async client=>{
   const course=await authorizeCourse(client,actor,courseId,write);
   return run({actor,client,course,policy});
  });
 }
 app.openapi(createRoute({method:'get',path,request:{headers,params,query:z.object({
  tab,page:z.coerce.number().int().min(1).max(10000).default(1)})},
  responses:response(studioPageSchema)}),async c=>{
  const {tab,page}=c.req.valid('query');
  return c.json(studioPageSchema.parse(await use(c.get('actor'),c.req.valid('param').courseId,
   scope=>list(scope,tab==='batch',page))),200);
 });
 app.openapi(createRoute({method:'get',path:path+'/entry/{tab}/{id}',request:{headers,params:params.extend({tab,id:z.uuid()}),
  query:z.object({revision:z.coerce.number().int().positive().optional()})},responses:response(studioDetailSchema)}),async c=>{
  const {tab,id,courseId}=c.req.valid('param'),{revision}=c.req.valid('query');
  return c.json(studioDetailSchema.parse(await use<StudioDetail>(c.get('actor'),courseId,scope=>
   tab==='batch'?batch(scope,id):detail(scope,id,revision))),200);
 });
 app.openapi(createRoute({method:'post',path,request:{headers:headers.extend({'idempotency-key':z.uuid()}),params,
  body:{required:true,content:json(studioArchiveInputSchema)}},responses:response(studioArchiveReceiptSchema)}),async c=>{
  const requestId=c.req.valid('header')['idempotency-key'];
  return c.json(await use(c.get('actor'),c.req.valid('param').courseId,
   scope=>save(scope,requestId,c.req.valid('json')),true),200);
 });
 app.openapi(createRoute({method:'get',path:path+'/receipts/{requestId}',
  request:{headers,params:params.extend({requestId:z.uuid()})},responses:response(studioArchiveReceiptSchema)}),async c=>{
  const {courseId,requestId}=c.req.valid('param');
  const result=await use(c.get('actor'),courseId,scope=>receipt(scope,requestId));
  if(!result)return missing();
  return c.json(result,200);
 });
}
