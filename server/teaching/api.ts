import {listNotices,saveNotice,acknowledgeNotices,noticeOriginal} from './school-announcements.ts';
import {noticesPath,publication,markReadInput,publicationReceipt,readReceipt,noticePage,pageInput} from '../../shared/school-announcements.ts';
import {fileInfoSchema} from '../../shared/resource-files.ts';
import {preferencesPath,preferenceInput,preferenceView} from '../../shared/school-preferences.ts';
import {ownLanguage} from './personal-preferences.ts';
import {rosterProposalInput,rosterProposalList,rosterProposalReceipt} from '../../shared/roster-proposals.ts';
import {listRosterProposals,saveRosterProposal,rosterReviewer} from './roster-proposals.ts';
import {getCourseGraph,graphVersions} from './knowledge-graph.ts';
import {capabilities,listAvatars,getAvatar,getAvatarReceipt,executeAvatar} from './avatars.ts';
import {teacherTaskInput,teacherTaskList,teacherTaskRow} from '../../shared/teacher-tasks.ts';
import {listTeacherTasks,registerTeacherTask} from './teacher-tasks.ts';
import {readQARequests,saveQARequest} from './course-qa-requests.ts';
import {qaRequestBody,qaRequestPage} from '../../shared/teaching-editions.ts';
import {recordReview,readReviews} from './review-progress.ts';
import {editionBody,editionPage,editionReceipt,reviews as reviewProgressSchema,reviewed,reviewStep} from '../../shared/teaching-editions.ts';
import {readEditions,writeEdition,findEdition,editionFile} from './teaching-editions.ts';
import {registerResourceFiles,downloadResourceFile} from './resource-files.ts';
import {registerResources} from './resource-routes.ts';
import {registerFlashcardPublications} from './flashcard-publication-routes.ts';
import {toolsPath,toolInput,toolAck,toolsData} from '../../shared/school-tools.ts';
import {schoolSandbox,type SandboxChannel} from './school-sandbox.ts';
import {schoolMcpPath,mcpCallInput,mcpCallReceipt} from '../../shared/school-mcp-call.ts';
import {schoolMcpCall,type SchoolMcpProvider} from './school-mcp-calls.ts';
import {readTools,writeTool} from './school-tools.ts';
import {readSelf,writeSelf} from './self-experiments.ts';
import {selfPath,selfSnapshot,selfInput,selfReceipt} from '../../shared/self-experiment-api.ts';
import {registerStudioArchive} from './studio-archive.ts';
import {registerConversations} from './conversation-routes.ts';
import type {Conversations} from './conversation-tasks.ts';
import {registerResourceReview} from './resource-review.ts';
import {
 avatarPath,avatarSchema,avatarListSchema,avatarReceiptSchema,capabilitiesSchema,
 createAvatarSchema,saveAvatarSchema,avatarStateSchema,
} from '../../shared/avatar-api.ts';
import {officialOriginal,executeLibrary,getLibraryGraph,getLibraryReceipt,libraryVersions,listLibraries,type PublicationPolicy} from './library-graph.ts';
import {
 libraryGraphSchema,libraryListSchema,libraryPath,libraryReceiptSchema,libraryScope,libraryVersionsSchema,libraryTag,
 restoreLibrarySchema,saveLibrarySchema,
} from '../../shared/library-api.ts';
import {courseGraphSchema,graphVersionsSchema,saveGraphSchema,restoreGraphSchema} from '../../shared/knowledge-api.ts';
import {OpenAPIHono,createRoute,z} from '@hono/zod-openapi';
import {bodyLimit} from 'hono/body-limit';
import {requestBytes,teachingLimits,teachingBase as prefix} from '../../shared/request-limits.mjs';
import {HTTPException} from 'hono/http-exception';
import type {Pool} from 'pg';
import {TeachingError,experimentAdmin,knowledgeAdmin,creditAdmin,marketAdmin,workspaceAdmin,directoryReader,coursesReader,fail} from './context.ts';
import type {Actor} from './context.ts';
import {schoolDirectoryPage,directoryClasses} from './directory-read.ts';
import {me,listWorks,getWork,study} from './read.ts';
import {listReviewRequests,registerReviewRequest} from './assignment-requests.ts';
import {reviewRequestInput,reviewRequestSchema,reviewRequestsSchema} from '../../shared/assignment-requests.ts';
import {studyRequestQuery} from '../../shared/study-events.ts';
import {alertDecisionSchema,alertsQuery,alertsSchema} from '../../shared/teaching-alerts.ts';
import {alerts} from './alerts.ts';
import {learning,quizHistory,settledCourseChat} from './learning-read.ts';
import {courseChatReceipt} from '../../shared/course-chat-recovery.ts';
import {interventions,intervention} from './intervention-read.ts';
import {experiments,experimentRun,experimentAttachment} from './experiment-read.ts';
import {
 experimentInputs,experimentPaths,experimentRunSchema,experimentsSchema,type ExperimentCommand,type ExperimentKind,
} from '../../shared/experiment-api.ts';
import {execute,getReceipt} from './commands.ts';
import {
 batchSchema,submitSchema,gradeSchema,publishSchema,deadlineSchema,
 meSchema,schoolDirectoryPageSchema,directoryClassesSchema,schoolPermissionSchema,listSchema,workSchema,studySchema,studySummarySchema,studyResponseSchema,receiptSchema,
 learningSchema,quizHistorySchema,askSchema,replySchema,quizSchema,progressSchema,
 interventionsSchema,interventionSchema,interveneSchema,receiveSchema,learnSchema,retestSchema,feedbackSchema,
} from '../../shared/teaching-api.ts';

type Env={Variables:{actor:Actor}};
type Auth=(request:Request)=>Actor;
const json=<S extends z.ZodType>(schema:S)=>({'application/json':{schema}});
const problem={description:'Request failed',content:json(z.object({error:z.string()}))};
const response=<S extends z.ZodType>(schema:S)=>({
 200:{description:'Success',content:json(schema)},
 400:problem,401:problem,403:problem,404:problem,409:problem,413:problem,503:problem,
});
const payload=<S extends z.ZodType>(schema:S)=>({required:true,content:json(schema)});
const headers=z.object({'x-teaching-actor':z.string().min(1)});
const write=headers.extend({'idempotency-key':z.uuid()});
const integer=z.coerce.number().int().positive().max(2147483647);
const courseParams=z.object({courseId:integer});
const workParams=z.object({workId:integer});
const format=z.enum(['1','2']).optional();
const formatHeader=z.object({'x-teaching-format':format});
const formatQuery=z.object({format});
const paperHeaders=headers.extend(formatHeader.shape);
const structured=(query?:string,header?:string)=>(query??header)==='2';
const pageQuery=z.object({page:integer.default(1),pageSize:integer.max(100).default(50)});
const directoryQuery=pageQuery.extend({
 revision:integer.optional(),role:z.enum(['教师端','学生端','管理端','师生']).optional(),
 enabled:z.enum(['true','false']).optional(),permission:schoolPermissionSchema.optional(),
 q:z.string().trim().max(256).refine(s=>!s.includes('\0')).optional()
}).strict();

export function createTeachingApp(pool:Pool,authenticate:Auth,publicOrigin:string,recoverRewards?:()=>void,publicationCheck?:PublicationPolicy,conversations?:Conversations,schoolMcp?:SchoolMcpProvider,schoolRunner?:SandboxChannel){
 const app=new OpenAPIHono<Env>({defaultHook:result=>{
  if(!result.success)fail(400,'请求参数无效，请核对后重试。');
 }}).basePath(prefix);
 app.onError((error,c)=>{
  if(error instanceof TeachingError)return c.json({error:error.message},error.status as 400|401|403|404|409|503);
  if(error instanceof HTTPException)return c.json({error:'请求格式无效。'},error.status);
  // Do not expose SQL, personal data or connection details to the browser.
  const code='code' in error?String(error.code):error.name;
  console.error('Teaching request failed',c.req.method,code);
  return c.json({error:'教学服务暂不可用，请稍后核对。'},503);
 });
 app.notFound(c=>c.json({error:'教学接口不存在。'},404));
 app.use('*',async(c,next)=>{
  c.header('Cache-Control','no-store');
  c.header('X-Content-Type-Options','nosniff');
  const origin=c.req.header('origin');
  if(origin&&origin!==publicOrigin)fail(403,'请求来源无效。');
  if(c.req.method==='POST'){
   if(!origin&&!c.req.header('authorization'))fail(403,'请求来源无效。');
   const part=/^\/(?:resource-files|workspace-announcements\/uploads)\/[0-9a-f-]{36}\/parts\/\d+$/i.test(c.req.path.slice(prefix.length));
   if(c.req.header('content-type')?.split(';')[0].trim().toLowerCase()!==(part?'application/octet-stream':'application/json'))
    fail(400,part?'请提交二进制分片。':'请提交 JSON 数据。');
  }
  const actor=authenticate(c.req.raw);
  const profile=c.req.method==='GET'&&c.req.path===prefix+'/me'&&c.req.query('workspace')==='upstream'&&workspaceAdmin(actor);
  const noticeSuffix=c.req.path.startsWith(prefix+noticesPath)?c.req.path.slice((prefix+noticesPath).length):null;
  const campusNotice=noticeSuffix!==null&&(c.req.method==='GET'&&(noticeSuffix===''||/^\/uploads\/[0-9a-f-]{36}$/i.test(noticeSuffix)||/^\/[0-9a-f-]{36}\/versions\/[1-9]\d*\/files\/[0-9a-f-]{36}(?:\/content)?$/i.test(noticeSuffix))||
   c.req.method==='POST'&&(noticeSuffix===''||noticeSuffix==='/read'||/^\/uploads(?:\/[0-9a-f-]{36}\/(?:parts\/\d+|cancel))?$/i.test(noticeSuffix)));
  const ownPreference=c.req.path===prefix+preferencesPath&&['GET','POST'].includes(c.req.method);
  const directory=c.req.method==='GET'&&(c.req.path===prefix+'/directory'&&directoryReader(actor)||
   c.req.path===prefix+'/directory/classes'&&coursesReader(actor));
  const rosterReview=rosterReviewer(actor)&&/^\/classes\/[^/]+\/roster-proposals$/.test(c.req.path.slice(prefix.length));
  const toolManager=actor.role==='管理端'&&(
   (actor.permissions?.includes('skills:manage')||actor.permissions?.includes('mcp:manage'))&&c.req.path===prefix+toolsPath||
   actor.permissions?.includes('mcp:manage')&&c.req.path===prefix+schoolMcpPath||
   actor.permissions?.includes('sandbox:manage')&&c.req.path.startsWith(prefix+'/school-sandbox/')||
   actor.permissions?.includes('skills:manage')&&/^\/resource-files(?:\/|$)/.test(c.req.path.slice(prefix.length)));
  if(!campusNotice&&!ownPreference&&!rosterReview&&!toolManager&&!directory&&!profile&&!['教师端','学生端'].includes(actor.role)&&!experimentAdmin(actor)&&!knowledgeAdmin(actor)&&!creditAdmin(actor)&&!marketAdmin(actor)||!Array.isArray(actor.courseIds)||
    !actor.courseIds.every(n=>Number.isSafeInteger(n)&&n>=1&&n<=2147483647))
   fail(403,'缺少教学授权。');
  if(actor.role==='管理端'){
   const path=c.req.path.slice(prefix.length);
   // Credits management grants no library or experiment access.
   const library=knowledgeAdmin(actor)&&(path===libraryPath||path.startsWith(libraryPath+'/')||
    /^\/(?:resources|resource-files)(?:\/|$)/.test(path));
   const experiments=experimentAdmin(actor)&&(path===selfPath||/^\/(?:receipts\/[^/]+|courses\/\d+\/experiments(?:\/.*)?)$/.test(path));
   if(path!=='/me'&&path!=='/capabilities'&&path!=='/openapi.json'&&!library&&!experiments&&!directory&&!toolManager&&!rosterReview&&!ownPreference&&!campusNotice)fail(403,'没有此项教学操作的授权。');
  }
  if(c.req.path!==prefix+'/me'&&c.req.header('x-teaching-actor')!==encodeURIComponent(JSON.stringify([actor.iss,actor.sub,actor.role])))
   fail(403,'登录身份已变化，请重新打开教学页面。');
  c.set('actor',actor);
  await next();
 });
 // A 100-item paper includes options, reference answers and explanations.
 // Keep smaller work commands bounded separately from batch publication.
 const limit=(maxSize:number)=>bodyLimit({maxSize,onError:async c=>{
  // A client may still be uploading when Content-Length triggers rejection.
  // Drain requests within the proxy limit without buffering them so the
  // client gets a definite 413 instead of a reset and an uncertain write.
  const stream=c.req.raw.body;
  if(stream&&!stream.locked&&Number(c.req.header('content-length'))<=teachingLimits.submission+2*1024*1024)
   await stream.pipeTo(new WritableStream());
  return c.json({error:'教学请求过大。'},413);
 }});
 const limits=new Map([...Object.values(teachingLimits),requestBytes(prefix+'/school-sandbox/tasks')].map(bytes=>[bytes,limit(bytes)]));
 const workLimit=limits.get(teachingLimits.work)!;
 app.use('*',(c,next)=>(limits.get(requestBytes(c.req.path))??workLimit)(c,next));
 app.all('/school-sandbox/*',c=>schoolSandbox(pool,c.get('actor'),new URL(c.req.url),c.req.method,c.req.raw,schoolRunner));
 registerResourceFiles(app,pool);
 registerResourceFiles(app,pool,true);
 const noticeMediaPath=noticesPath+'/{id}/versions/{version}/files/{fileId}',mediaParams=z.object({id:z.uuid(),version:integer,fileId:z.uuid()});
 app.openapi(createRoute({method:'get',path:noticeMediaPath,request:{headers,params:mediaParams},responses:response(fileInfoSchema)}),
  async c=>{const {id,version,fileId}=c.req.valid('param');return c.json(await noticeOriginal(pool,c.get('actor'),id,version,fileId),200)});
 app.openapi(createRoute({method:'get',path:noticeMediaPath+'/content',request:{headers,params:mediaParams},
  responses:{200:{description:'Authorized announcement original',content:{'application/octet-stream':{schema:{type:'string',format:'binary'}}}},404:problem,403:problem}}),
  async c=>{const {id,version,fileId}=c.req.valid('param'),a=c.get('actor');
   return downloadResourceFile(c,pool,a,fileId,()=>noticeOriginal(pool,a,id,version,fileId))});
 app.openapi(createRoute({method:'get',path:noticesPath,request:{headers,query:pageInput},responses:response(noticePage)}),
  async c=>c.json(await listNotices(pool,c.get('actor'),c.req.valid('query').page),200));
 app.openapi(createRoute({method:'post',path:noticesPath,request:{headers:write,body:payload(publication)},responses:response(publicationReceipt)}),
  async c=>c.json(await saveNotice(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],c.req.valid('json')),200));
 app.openapi(createRoute({method:'post',path:noticesPath+'/read',request:{headers:write,body:payload(markReadInput)},responses:response(readReceipt)}),
  async c=>c.json(await acknowledgeNotices(pool,c.get('actor'),c.req.valid('json')),200));
 app.openapi(createRoute({method:'get',path:preferencesPath,request:{headers},responses:response(preferenceView)}),
  async c=>c.json(await ownLanguage(pool,c.get('actor')),200));
 app.openapi(createRoute({method:'post',path:preferencesPath,request:{headers:write,body:payload(preferenceInput)},responses:response(preferenceView)}),
  async c=>c.json(await ownLanguage(pool,c.get('actor'),{id:c.req.valid('header')['idempotency-key'],input:c.req.valid('json')}),200));
 const proposalClass=z.object({classId:z.string().min(1).max(128)}),proposalPage=z.object({after:z.uuid().optional()});
 app.openapi(createRoute({method:'get',path:'/classes/{classId}/roster-proposals',request:{headers,params:proposalClass,query:proposalPage},responses:response(rosterProposalList)}),
  async c=>c.json(await listRosterProposals(pool,c.get('actor'),c.req.valid('param'),c.req.valid('query').after),200));
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/roster-proposals',request:{headers,params:courseParams,query:proposalPage},responses:response(rosterProposalList)}),
  async c=>c.json(await listRosterProposals(pool,c.get('actor'),c.req.valid('param'),c.req.valid('query').after),200));
 app.openapi(createRoute({method:'post',path:'/classes/{classId}/roster-proposals',request:{headers:write,params:proposalClass,body:payload(rosterProposalInput)},responses:response(rosterProposalReceipt)}),
  async c=>c.json(await saveRosterProposal(pool,c.get('actor'),c.req.valid('param'),c.req.valid('header')['idempotency-key'],c.req.valid('json')),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/roster-proposals',request:{headers:write,params:courseParams,body:payload(rosterProposalInput)},responses:response(rosterProposalReceipt)}),
  async c=>c.json(await saveRosterProposal(pool,c.get('actor'),c.req.valid('param'),c.req.valid('header')['idempotency-key'],c.req.valid('json')),200));
 registerResources(app,pool,publicationCheck);
 registerFlashcardPublications(app,pool);
 registerStudioArchive(app,pool,publicationCheck);
 registerConversations(app,pool,publicationCheck,conversations);
 registerResourceReview(app,pool);
 app.openapi(createRoute({method:'post',path:schoolMcpPath,request:{headers:write,body:payload(mcpCallInput)},responses:response(mcpCallReceipt)}),
  async c=>c.json(await schoolMcpCall(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],c.req.valid('json'),schoolMcp,publicationCheck),200));
 app.openapi(createRoute({method:'get',path:toolsPath,request:{headers,query:z.strictObject({section:z.enum(['mcp','skill'])})},
  responses:response(toolsData)}),async c=>c.json(await readTools(pool,c.get('actor'),c.req.valid('query').section),200));
 app.openapi(createRoute({method:'post',path:toolsPath,request:{headers:write,body:payload(toolInput)},responses:response(toolAck)}),
  async c=>c.json(await writeTool(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],c.req.valid('json'),publicationCheck),200));
 app.openapi(createRoute({method:'get',path:selfPath,request:{headers},responses:response(selfSnapshot)}),
  async c=>c.json(await readSelf(pool,c.get('actor')),200));
 app.openapi(createRoute({method:'post',path:selfPath,request:{headers:write,body:payload(selfInput)},responses:response(selfReceipt)}),
  async c=>{
   const input=c.req.valid('json');
   const receipt=await writeSelf(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],input);
   if(input.kind==='review'&&input.passed)recoverRewards?.();
   return c.json(receipt,200);
  });
 app.openapi(createRoute({method:'get',path:'/me',request:{headers:formatHeader,query:formatQuery.extend({workspace:z.literal('upstream').optional()})},responses:response(meSchema)}),
  async c=>{
   const workspace=c.req.query('workspace')==='upstream';
   const data=await me(pool,c.get('actor'),structured(c.req.query('format'),c.req.header('x-teaching-format')),workspace);
   if(workspace&&data.role!=='管理端'&&data.courses.length){
    const {rows}=await pool.query<{course_id:number}>("SELECT DISTINCT course_id FROM teaching.course_editions WHERE course_id=ANY($1::int[]) AND kind='material'",[data.courses.map(s=>s.id)]);
    const published=new Set(rows.map(row=>row.course_id));
    for(const s of data.courses)if(published.has(s.id))s.hasCourseFiles=true;
   }
   return c.json(meSchema.parse(workspace?{...data,personalLanguage:true,campusAnnouncements:true,campusAnnouncementMedia:true}:data),200);
  });
 app.openapi(createRoute({method:'get',path:'/directory',request:{headers,query:directoryQuery},responses:response(schoolDirectoryPageSchema)}),
  async c=>c.json(schoolDirectoryPageSchema.parse(await schoolDirectoryPage(pool,c.get('actor'),c.req.valid('query'))),200));
 app.openapi(createRoute({method:'get',path:'/directory/classes',request:{headers,
  query:z.strictObject({after:z.string().max(128).optional(),revision:integer.optional()})},responses:response(directoryClassesSchema)}),
  async c=>c.json(directoryClassesSchema.parse(await directoryClasses(pool,c.get('actor'),c.req.valid('query'))),200));
 const qaPath='/courses/{courseId}/qa-requests' as const;
 app.openapi(createRoute({method:'get',path:qaPath,request:{headers,params:courseParams,query:z.object({after:z.uuid().optional(),reply:z.union([z.literal('summary'),z.uuid()]).optional()})},
  responses:response(qaRequestPage)}),async c=>c.json(qaRequestPage.parse(await readQARequests(pool,c.get('actor'),
   c.req.valid('param').courseId,c.req.valid('query').after,c.req.valid('query').reply)),200));
 app.openapi(createRoute({method:'post',path:qaPath,request:{headers:write,params:courseParams,body:payload(qaRequestBody)},
  responses:response(editionReceipt)}),async c=>c.json(await saveQARequest(pool,c.get('actor'),c.req.valid('param').courseId,
   c.req.valid('header')['idempotency-key'],c.req.valid('json')),200));
 const progressPath='/courses/{courseId}/review-progress' as const;
 app.openapi(createRoute({method:'get',path:progressPath,request:{headers,params:courseParams},responses:response(reviewProgressSchema)}),
  async c=>c.json(reviewProgressSchema.parse(await readReviews(pool,c.get('actor'),c.req.valid('param').courseId)),200));
 app.openapi(createRoute({method:'post',path:progressPath,request:{headers:write,params:courseParams,body:payload(reviewStep)},responses:response(reviewed)}),
  async c=>c.json(reviewed.parse(await recordReview(pool,c.get('actor'),c.req.valid('param').courseId,c.req.valid('header')['idempotency-key'],c.req.valid('json'))),200));
 const editionsPath='/courses/{courseId}/editions' as const;
 app.openapi(createRoute({method:'get',path:editionsPath,request:{headers,params:courseParams,
  query:z.object({kind:z.enum(['quiz','faq','material']),after:z.string().max(128).optional(),catalog:z.literal('1').optional()})},
  responses:response(editionPage)}),async c=>{
  const {kind,after,catalog}=c.req.valid('query');
  return c.json(editionPage.parse(await readEditions(pool,c.get('actor'),c.req.valid('param').courseId,kind,after,catalog==='1')),200);
 });
 app.openapi(createRoute({method:'post',path:editionsPath,request:{headers:write,params:courseParams,body:payload(editionBody)},
  responses:response(editionReceipt)}),async c=>c.json(await writeEdition(pool,c.get('actor'),c.req.valid('param').courseId,
    c.req.valid('header')['idempotency-key'],c.req.valid('json')),200));
 app.openapi(createRoute({method:'get',path:'/edition-receipts/{requestId}',request:{headers,params:z.object({requestId:z.uuid()})},
  responses:response(editionReceipt)}),async c=>c.json(await findEdition(pool,c.get('actor'),c.req.valid('param').requestId),200));
 app.get('/courses/:courseId/editions/:id/:version/:fileId',async c=>{
  const actor=c.get('actor'),{courseId,id,version,fileId}=c.req.param();
  if(!integer.safeParse(courseId).success||!integer.safeParse(version).success||!z.uuid().safeParse(fileId).success)
   fail(404,'资料已失效。');
  return downloadResourceFile(c,pool,actor,fileId,()=>editionFile(pool,actor,+courseId,id,+version,fileId));
 });
 const experimentPath='/courses/{courseId}/experiments' as const;
 app.openapi(createRoute({method:'get',path:experimentPath,
  request:{headers,params:courseParams,query:pageQuery},responses:response(experimentsSchema)}),async c=>{
  const {page,pageSize}=c.req.valid('query');
  return c.json(experimentsSchema.parse(await experiments(pool,c.get('actor'),c.req.valid('param').courseId,page,pageSize)),200);
 });
 const runParams=courseParams.extend({runId:z.uuid()});
 app.openapi(createRoute({method:'get',path:experimentPath+'/runs/{runId}',
  request:{headers,params:runParams},responses:response(experimentRunSchema)}),async c=>{
  const {courseId,runId}=c.req.valid('param');
  return c.json(experimentRunSchema.parse(await experimentRun(pool,c.get('actor'),courseId,runId)),200);
 });
 app.openapi(createRoute({method:'get',path:experimentPath+'/runs/{runId}/attachments/{attachmentId}',
  request:{headers,params:runParams.extend({attachmentId:z.uuid()})},
  responses:{200:{description:'Attachment',content:{'application/octet-stream':{schema:{type:'string',format:'binary'}}}},
   401:problem,403:problem,404:problem,503:problem}}),async c=>{
  const {courseId,runId,attachmentId}=c.req.valid('param');
  const {name,data}=await experimentAttachment(pool,c.get('actor'),courseId,runId,attachmentId);
  c.header('Content-Type','application/octet-stream');
  c.header('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(name).replace(/['()*]/g,
   char=>'%'+char.charCodeAt(0).toString(16).toUpperCase()));
  return c.body(new Uint8Array(data),200);
 });
 for(const kind of Object.keys(experimentPaths) as ExperimentKind[]){
  app.openapi(createRoute({method:'post',path:experimentPath+experimentPaths[kind],
   request:{headers:write,params:courseParams,body:payload(experimentInputs[kind])},responses:response(receiptSchema)}),
   async c=>{
    const command={kind,courseId:c.req.valid('param').courseId,body:c.req.valid('json')} as ExperimentCommand;
    const receipt=await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],command);
    if(command.kind==='expFinalize'&&command.body.passed)recoverRewards?.();
    return c.json(receiptSchema.parse(receipt),200);
   });
 }
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/works',
  request:{headers:paperHeaders,params:courseParams,query:pageQuery.extend({format})},responses:response(listSchema)}),async c=>{
  const {page,pageSize}=c.req.valid('query');
  const data=await listWorks(pool,c.get('actor'),c.req.valid('param').courseId,page,pageSize);
  if(!structured(c.req.query('format'),c.req.header('x-teaching-format')))
   data.items=data.items.map(({kind,paperVersion,...legacy})=>legacy);
  return c.json(listSchema.parse(data),200);
 });
 app.openapi(createRoute({method:'get',path:'/works/{workId}',
  request:{headers:paperHeaders,params:workParams,query:formatQuery},responses:response(workSchema)}),async c=>{
  const modern=structured(c.req.query('format'),c.req.header('x-teaching-format'));
  const work=await getWork(pool,c.get('actor'),c.req.valid('param').workId,modern);
  if(work.paperVersion===2&&!modern)
   fail(409,'这份试卷包含新版题型，请升级教学页面后重新打开。');
  return c.json(workSchema.parse(work),200);
 });
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/chat-receipts/{requestId}',
  request:{headers,params:courseParams.extend({requestId:z.uuid()})},responses:response(courseChatReceipt)}),async c=>{
  const {courseId,requestId}=c.req.valid('param');
  return c.json(await settledCourseChat(pool,c.get('actor'),courseId,requestId),200);
 });
 const tasks='/courses/{courseId}/teacher-tasks';
 app.openapi(createRoute({method:'get',path:tasks,request:{headers,params:courseParams},responses:response(teacherTaskList)}),
  async c=>c.json(teacherTaskList.parse(await listTeacherTasks(pool,c.get('actor'),c.req.valid('param').courseId)),200));
 app.openapi(createRoute({method:'get',path:tasks+'/{requestId}',request:{headers,params:courseParams.extend({requestId:z.uuid()})},responses:response(teacherTaskRow)}),
  async c=>{const {courseId,requestId}=c.req.valid('param');const {items:[row]}=await listTeacherTasks(pool,c.get('actor'),courseId,requestId);
   if(!row)fail(404,'教学资源不存在。');
   return c.json(teacherTaskRow.parse(row),200)});
 app.openapi(createRoute({method:'post',path:tasks,request:{headers:write,params:courseParams,body:payload(teacherTaskInput)},responses:response(teacherTaskRow)}),
  async c=>c.json(teacherTaskRow.parse(await registerTeacherTask(pool,c.get('actor'),c.req.valid('param').courseId,c.req.valid('header')['idempotency-key'],c.req.valid('json'))),200));
 const reviews='/works/{workId}/review-requests';
 app.openapi(createRoute({method:'get',path:reviews,
  request:{headers,params:workParams},responses:response(reviewRequestsSchema)}),
  async c=>c.json(reviewRequestsSchema.parse(await listReviewRequests(pool,c.get('actor'),c.req.valid('param').workId)),200));
 app.openapi(createRoute({method:'post',path:reviews,
  request:{headers:write,params:workParams,body:payload(reviewRequestInput)},responses:response(reviewRequestSchema)}),
  async c=>c.json(reviewRequestSchema.parse(await registerReviewRequest(pool,c.get('actor'),c.req.valid('param').workId,
   c.req.valid('header')['idempotency-key'],c.req.valid('json'))),200));
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/study',
  request:{headers,params:courseParams,query:studyRequestQuery},responses:response(studyResponseSchema)}),async c=>{
   const {view,days,...filters}=c.req.valid('query');
   // Before the explicit view parameter, summary clients sent only days.
   // Timeline clients already sent a page size, scope or timeline filter.
   const filtered=Object.keys(filters).length>0;
   if(view==='summary'&&filtered)fail(400,'学情汇总只能选择统计天数。请切换到明细后再筛选。');
   const actor=c.get('actor'),{courseId}=c.req.valid('param');
   if(!filtered&&view!=='timeline')
    return c.json(studySummarySchema.parse(await study(pool,actor,courseId,days,'summary')),200);
   return c.json(studySchema.parse(await study(pool,actor,courseId,days,filters)),200);
 });
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/alerts',
  request:{headers,params:courseParams,query:alertsQuery},responses:response(alertsSchema)}),
  async c=>c.json(alertsSchema.parse(await alerts(pool,c.get('actor'),c.req.valid('param').courseId,c.req.valid('query'))),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/alerts/decisions',
  request:{headers:write,params:courseParams,body:payload(alertDecisionSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'alertDecision',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/interventions',
  request:{headers:paperHeaders,params:courseParams,query:pageQuery.extend({format,interventionId:z.uuid().optional()})},
  responses:response(interventionsSchema)}),async c=>{
  const {page,pageSize,interventionId}=c.req.valid('query');
  const result=await interventions(pool,c.get('actor'),c.req.valid('param').courseId,page,pageSize,interventionId,
   structured(c.req.query('format'),c.req.header('x-teaching-format')));
  return c.json(interventionsSchema.parse(result),200);
 });
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/interventions/{itemId}',
  request:{headers:paperHeaders,params:courseParams.extend({itemId:z.uuid()}),query:formatQuery},responses:response(interventionSchema)}),async c=>{
  const {courseId,itemId}=c.req.valid('param');
  return c.json(interventionSchema.parse(await intervention(pool,c.get('actor'),courseId,itemId,
   structured(c.req.query('format'),c.req.header('x-teaching-format')))),200);
 });
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/interventions',
  request:{headers:write,params:courseParams,body:payload(interveneSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'intervene',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/interventions/receive',
  request:{headers:write,params:courseParams,body:payload(receiveSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'receive',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/interventions/study',
  request:{headers:write,params:courseParams,body:payload(learnSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'learn',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/interventions/retest',
  request:{headers:write,params:courseParams,body:payload(retestSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'retest',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/interventions/feedback',
  request:{headers:write,params:courseParams,body:payload(feedbackSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'feedback',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/learning',
  request:{headers:paperHeaders,params:courseParams,query:pageQuery.extend({
   format,review:z.literal('1').optional(),questionId:z.uuid().optional(),section:z.enum(['questions','quiz','resources']).optional(),
  })},
  responses:response(learningSchema)}),async c=>{
  const {page,pageSize,questionId,section,review}=c.req.valid('query');
  return c.json(learningSchema.parse(await learning(pool,c.get('actor'),c.req.valid('param').courseId,page,pageSize,questionId,section,
   structured(c.req.query('format'),c.req.header('x-teaching-format')),review==='1')),200);
 });
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/quiz-history',
  request:{headers:paperHeaders,params:courseParams,query:pageQuery.extend({format})},responses:response(quizHistorySchema)}),async c=>{
  const {page,pageSize}=c.req.valid('query');
  return c.json(quizHistorySchema.parse(await quizHistory(pool,c.get('actor'),c.req.valid('param').courseId,page,pageSize,
   structured(c.req.query('format'),c.req.header('x-teaching-format')))),200);
 });
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/questions',
  request:{headers:write,params:courseParams,body:payload(askSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'ask',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/replies',
  request:{headers:write,params:courseParams,body:payload(replySchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'reply',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/quiz-attempts',
  request:{headers:write,params:courseParams,body:payload(quizSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'quiz',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/resource-progress',
  request:{headers:write,params:courseParams,body:payload(progressSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'progress',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'get',path:'/receipts/{requestId}',
  request:{headers,params:z.object({requestId:z.uuid()})},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await getReceipt(pool,c.get('actor'),c.req.valid('param').requestId)),200));
 app.openapi(createRoute({method:'post',path:'/assignment-batches',
  request:{headers:write,body:payload(batchSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'batch',body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/works/{workId}/submissions',
  request:{headers:write,params:workParams,body:payload(submitSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'submit',workId:c.req.valid('param').workId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/works/{workId}/grades',
  request:{headers:write,params:workParams,body:payload(gradeSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'grade',workId:c.req.valid('param').workId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/works/{workId}/publication',
  request:{headers:write,params:workParams,body:payload(publishSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'publish',workId:c.req.valid('param').workId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/assignments/{assignmentId}/deadline',
  request:{headers:write,params:z.object({assignmentId:z.uuid()}),body:payload(deadlineSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'deadline',assignmentId:c.req.valid('param').assignmentId,body:c.req.valid('json')})),200));
 const graph='/courses/{courseId}/knowledge-graph' as const;
 app.openapi(createRoute({method:'get',path:graph,
  request:{headers,params:courseParams},responses:response(courseGraphSchema)}),
  async c=>c.json(courseGraphSchema.parse(await getCourseGraph(pool,c.get('actor'),c.req.valid('param').courseId)),200));
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/knowledge-graph/versions',
  request:{headers,params:courseParams,query:pageQuery},responses:response(graphVersionsSchema)}),async c=>{
  const {page,pageSize}=c.req.valid('query');
  return c.json(graphVersionsSchema.parse(await graphVersions(pool,c.get('actor'),c.req.valid('param').courseId,page,pageSize)),200);
 });
 app.openapi(createRoute({method:'get',path:'/courses/{courseId}/knowledge-graph/versions/{revision}',
  request:{headers,params:courseParams.extend({revision:integer})},responses:response(courseGraphSchema)}),async c=>{
  const {courseId,revision}=c.req.valid('param');
  return c.json(courseGraphSchema.parse(await getCourseGraph(pool,c.get('actor'),courseId,revision)),200);
 });
 app.openapi(createRoute({method:'post',path:graph,
  request:{headers:write,params:courseParams,body:payload(saveGraphSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'graph',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:'/courses/{courseId}/knowledge-graph/restore',
  request:{headers:write,params:courseParams,body:payload(restoreGraphSchema)},responses:response(receiptSchema)}),
  async c=>c.json(receiptSchema.parse(await execute(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'restoreGraph',courseId:c.req.valid('param').courseId,body:c.req.valid('json')})),200));
 const libraryParams=z.object({libraryId:z.uuid()});
 const library=`${libraryPath}/{libraryId}` as const;
 app.openapi(createRoute({method:'get',path:`${library}/originals/{revision}/{fileId}`,
  request:{headers,params:libraryParams.extend({revision:integer,fileId:z.uuid()})},
  responses:{200:{description:'Official original',content:{'application/octet-stream':{schema:{type:'string',format:'binary'}}}},
   400:problem,403:problem,404:problem}}),async c=>{
  const actor=c.get('actor'),{libraryId,revision,fileId}=c.req.valid('param');
  return downloadResourceFile(c,pool,actor,fileId,()=>officialOriginal(pool,actor,libraryId,+revision,fileId));
 });
 app.openapi(createRoute({method:'get',path:libraryPath,
  request:{headers,query:pageQuery.extend({scope:libraryScope})},responses:response(libraryListSchema)}),async c=>{
  const {scope,page,pageSize}=c.req.valid('query');
  return c.json(libraryListSchema.parse(await listLibraries(pool,c.get('actor'),scope,page,pageSize,publicationCheck)),200);
 });
 app.openapi(createRoute({method:'get',path:`${libraryPath}/receipts/{requestId}`,
  request:{headers,params:z.object({requestId:z.uuid()})},responses:response(libraryReceiptSchema)}),
  async c=>c.json(libraryReceiptSchema.parse(await getLibraryReceipt(pool,c.get('actor'),c.req.valid('param').requestId)),200));
 app.openapi(createRoute({method:'get',path:library,
  request:{headers:headers.extend({'if-none-match':z.string().optional()}),params:libraryParams},
  responses:{...response(libraryGraphSchema),304:{description:'Unchanged authorized library'}}}),async c=>{
  // Resolve the account, current visibility and policy even when the client
  // already has this revision open. Never revalidate a withdrawn projection.
  const data=await getLibraryGraph(pool,c.get('actor'),c.req.valid('param').libraryId,undefined,publicationCheck);
  const tag=libraryTag(data);
  c.header('ETag',tag);
  if(c.req.header('if-none-match')===tag)return c.body(null,304);
  return c.json(libraryGraphSchema.parse(data),200);
 });
 app.openapi(createRoute({method:'get',path:`${library}/versions`,
  request:{headers,params:libraryParams,query:pageQuery},responses:response(libraryVersionsSchema)}),async c=>{
  const {page,pageSize}=c.req.valid('query');
  return c.json(libraryVersionsSchema.parse(await libraryVersions(pool,c.get('actor'),c.req.valid('param').libraryId,page,pageSize)),200);
 });
 app.openapi(createRoute({method:'get',path:`${library}/versions/{revision}`,
  request:{headers,params:libraryParams.extend({revision:integer})},responses:response(libraryGraphSchema)}),async c=>{
  const {libraryId,revision}=c.req.valid('param');
  return c.json(libraryGraphSchema.parse(await getLibraryGraph(pool,c.get('actor'),libraryId,revision)),200);
 });
 app.openapi(createRoute({method:'post',path:libraryPath,
  request:{headers:write,body:payload(saveLibrarySchema)},responses:response(libraryReceiptSchema)}),
  async c=>c.json(libraryReceiptSchema.parse(await executeLibrary(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'create',body:c.req.valid('json')},publicationCheck)),200));
 app.openapi(createRoute({method:'post',path:library,
  request:{headers:write,params:libraryParams,body:payload(saveLibrarySchema)},responses:response(libraryReceiptSchema)}),
  async c=>c.json(libraryReceiptSchema.parse(await executeLibrary(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'save',libraryId:c.req.valid('param').libraryId,body:c.req.valid('json')},publicationCheck)),200));
 app.openapi(createRoute({method:'post',path:`${library}/restore`,
  request:{headers:write,params:libraryParams,body:payload(restoreLibrarySchema)},responses:response(libraryReceiptSchema)}),
  async c=>c.json(libraryReceiptSchema.parse(await executeLibrary(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'restore',libraryId:c.req.valid('param').libraryId,body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'get',path:'/capabilities',request:{headers},responses:response(capabilitiesSchema)}),
  async c=>c.json(capabilitiesSchema.parse(await capabilities(pool,c.get('actor'))),200));
 const avatarParams=z.object({avatarId:z.uuid()});
 const avatar=`${avatarPath}/{avatarId}` as const;
 const avatarQuery=pageQuery.extend({pageSize:integer.max(100).default(15),archived:z.enum(['true','false']).default('false')});
 app.openapi(createRoute({method:'get',path:avatarPath,request:{headers,query:avatarQuery},
  responses:response(avatarListSchema)}),async c=>{
  const {archived,page,pageSize}=c.req.valid('query');
  return c.json(avatarListSchema.parse(await listAvatars(pool,c.get('actor'),archived==='true',page,pageSize)),200);
 });
 app.openapi(createRoute({method:'get',path:`${avatarPath}/receipts/{requestId}`,
  request:{headers,params:z.object({requestId:z.uuid()})},responses:response(avatarReceiptSchema)}),
  async c=>c.json(avatarReceiptSchema.parse(await getAvatarReceipt(pool,c.get('actor'),c.req.valid('param').requestId)),200));
 app.openapi(createRoute({method:'get',path:avatar,request:{headers,params:avatarParams},responses:response(avatarSchema)}),
  async c=>c.json(avatarSchema.parse(await getAvatar(pool,c.get('actor'),c.req.valid('param').avatarId)),200));
 app.openapi(createRoute({method:'post',path:avatarPath,request:{headers:write,body:payload(createAvatarSchema)},
  responses:response(avatarReceiptSchema)}),async c=>
  c.json(avatarReceiptSchema.parse(await executeAvatar(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'create',body:c.req.valid('json')})),200));
 app.openapi(createRoute({method:'post',path:avatar,request:{headers:write,params:avatarParams,body:payload(saveAvatarSchema)},
  responses:response(avatarReceiptSchema)}),async c=>
  c.json(avatarReceiptSchema.parse(await executeAvatar(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'save',avatarId:c.req.valid('param').avatarId,body:c.req.valid('json')})),200));
 for(const kind of ['archive','restore'] as const){
  app.openapi(createRoute({method:'post',path:`${avatar}/${kind}`,
   request:{headers:write,params:avatarParams,body:payload(avatarStateSchema)},responses:response(avatarReceiptSchema)}),
   async c=>c.json(avatarReceiptSchema.parse(await executeAvatar(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
    {kind,avatarId:c.req.valid('param').avatarId,body:c.req.valid('json')})),200));
 }
 app.doc31('/openapi.json',{openapi:'3.1.0',info:{title:'Teaching',version:'1.0.0'}});
 return app;
}
