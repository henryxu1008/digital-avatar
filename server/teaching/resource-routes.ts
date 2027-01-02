import {createRoute,type OpenAPIHono,z} from '@hono/zod-openapi';
import type {Pool} from 'pg';
import {teachingBase} from '../../shared/request-limits.mjs';
import {
 resourcePath as path,resourceReceiptSchema,resourceKindSchema,resourceInputSchema,resourceStateSchema,
 resourceListSchema,resourceSchema,mountsSchema,mountInputSchema,fragmentsSchema,studioNoteInputSchema,teacherStudioKnowledgeInputSchema,courseDiscussionNoteInput,courseDiscussionNoteView,
} from '../../shared/resource-api.ts';
import {searchModeSchema,searchResultSchema} from '../../shared/resource-search.ts';
import {text} from '../../shared/graph-schemas.ts';
import {type Actor} from './context.ts';
import {inTransaction,lockSchool} from './db.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {downloadResourceFile} from './resource-files.ts';
import {avatarMounts,listResources,resourceDetail,resourceFragments,retrieve,missingResource} from './resource-read.ts';
import {executeResource,resourceReceipt,saveStudioNote,saveTeacherStudioKnowledge,readCourseDiscussionNote,saveCourseDiscussionNote} from './resource-write.ts';

const headers=z.object({'x-teaching-actor':z.string().min(1)});
const write=headers.extend({'idempotency-key':z.uuid()});
const json=<T extends z.ZodType>(schema:T)=>({'application/json':{schema}});
const payload=<T extends z.ZodType>(schema:T)=>({required:true,content:json(schema)});
const error={description:'Request failed',content:json(z.object({error:z.string()}))};
const failures={400:error,401:error,403:error,404:error,409:error,413:error,503:error};
const response=<T extends z.ZodType>(schema:T)=>({200:{description:'Success',content:json(schema)},...failures});
const receipt=response(resourceReceiptSchema);
const asset=path+'/{resourceId}';
const avatar='/avatars/{avatarId}/resources';
const positive=z.coerce.number().int().positive().max(2147483647);
const page=z.object({page:positive.default(1),pageSize:positive.max(100).default(30)});
const params=z.object({resourceId:z.uuid()});
const avatarParams=z.object({avatarId:z.uuid()});
const pinned=z.object({revision:positive});
const list=page.extend({archived:z.enum(['true','false']).default('false'),kind:resourceKindSchema.optional(),q:text.trim().max(120).optional()});
const search=z.object({q:text.trim().min(1).max(240),mode:searchModeSchema.default('hybrid'),limit:positive.max(50).default(10),avatarId:z.uuid().optional(),libraryId:z.uuid().optional()});
type Env={Variables:{actor:Actor}};

export function registerResources(app:OpenAPIHono<Env,{},typeof teachingBase>,pool:Pool,policy?:PublicationPolicy){
 app.openapi(createRoute({method:'get',path,request:{headers,query:list},responses:response(resourceListSchema)}),async c=>{
  const {page,pageSize,archived,kind,q}=c.req.valid('query');
  return c.json(resourceListSchema.parse(await listResources(pool,c.get('actor'),page,pageSize,
   {archived:archived==='true',kind,q},policy)),200);
 });
 app.openapi(createRoute({method:'get',path:path+'/search',request:{headers,query:search},responses:response(searchResultSchema)}),async c=>{
  const {q,mode,limit,avatarId,libraryId}=c.req.valid('query');
  return c.json(searchResultSchema.parse(await retrieve(pool,c.get('actor'),q,mode,limit,avatarId,policy,libraryId)),200);
 });
 app.openapi(createRoute({method:'get',path:path+'/receipts/{requestId}',request:{headers,params:z.object({requestId:z.uuid()})},
  responses:receipt}),async c=>c.json(await resourceReceipt(pool,c.get('actor'),c.req.valid('param').requestId),200));
 app.openapi(createRoute({method:'get',path:asset,request:{headers,params,query:pinned.partial()},responses:response(resourceSchema)}),
  async c=>c.json(resourceSchema.parse(await resourceDetail(pool,c.get('actor'),c.req.valid('param').resourceId,policy,
   c.req.valid('query').revision)),200));
 app.openapi(createRoute({method:'get',path:asset+'/fragments',request:{headers,params,query:page.extend(pinned.partial().shape)},
  responses:response(fragmentsSchema)}),async c=>{
  const {revision,page,pageSize}=c.req.valid('query');
  return c.json(fragmentsSchema.parse(await resourceFragments(pool,c.get('actor'),c.req.valid('param').resourceId,
   revision,page,pageSize,policy)),200);
 });
 app.openapi(createRoute({method:'get',path:asset+'/content',request:{headers,params,query:pinned},
  responses:{200:{description:'Authorized immutable original',content:{
   'application/octet-stream':{schema:{type:'string' as const,format:'binary'}}}},...failures}}),async c=>{
  const actor=c.get('actor'),id=c.req.valid('param').resourceId,{revision}=c.req.valid('query');
  const check=async()=>{
   const item=await resourceDetail(pool,actor,id,policy,revision);
   if(!item.file||!item.available&&!item.canEdit)return missingResource();
   return item.file;
  };
  return downloadResourceFile(c,pool,actor,(await check()).fileId,check);
 });
 const discussionNote=path+'/course-note/{courseId}/{discussionId}';
 const discussionNoteParams=z.object({courseId:positive,discussionId:z.uuid()});
 app.openapi(createRoute({method:'get',path:discussionNote,request:{headers,params:discussionNoteParams},responses:response(courseDiscussionNoteView)}),
  async c=>{const {courseId,discussionId}=c.req.valid('param');return c.json(await readCourseDiscussionNote(pool,c.get('actor'),courseId,discussionId),200)});
 app.openapi(createRoute({method:'post',path:discussionNote,request:{headers:write,params:discussionNoteParams,body:payload(courseDiscussionNoteInput)},responses:receipt}),
  async c=>{const {courseId,discussionId}=c.req.valid('param'),body=c.req.valid('json');
   if(discussionId!==body.source.discussionId)return c.json({error:'课程答疑来源不一致。'},400);
   return c.json(await saveCourseDiscussionNote(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],courseId,body),200)});
 app.openapi(createRoute({method:'post',path:path+'/studio-note',request:{headers:write,body:payload(studioNoteInputSchema)},responses:receipt}),
  async c=>c.json(await saveStudioNote(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],c.req.valid('json')),200));
 app.openapi(createRoute({method:'post',path:path+'/teacher-studio-knowledge',request:{headers:write,body:payload(teacherStudioKnowledgeInputSchema)},responses:receipt}),
  async c=>c.json(await saveTeacherStudioKnowledge(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],c.req.valid('json'),policy),200));
 app.openapi(createRoute({method:'post',path,request:{headers:write,body:payload(resourceInputSchema)},responses:receipt}),
  async c=>c.json(await executeResource(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'resource',body:c.req.valid('json')},policy),200));
 for(const op of ['archive','restore'] as const){
  app.openapi(createRoute({method:'post',path:asset+'/'+op,request:{headers:write,params,body:payload(resourceStateSchema)},responses:receipt}),
   async c=>c.json(await executeResource(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
    {kind:op==='archive'?'resourceArchive':'resourceRestore',resourceId:c.req.valid('param').resourceId,body:c.req.valid('json')},policy),200));
 }
 app.openapi(createRoute({method:'get',path:avatar,request:{headers,params:avatarParams},responses:response(mountsSchema)}),
  async c=>c.json(mountsSchema.parse(await inTransaction(pool,async client=>{
   const actor=c.get('actor');
   await lockSchool(client,actor);
   return avatarMounts(client,actor,c.req.valid('param').avatarId,policy);
  })),200));
 app.openapi(createRoute({method:'post',path:avatar,request:{headers:write,params:avatarParams,body:payload(mountInputSchema)},responses:receipt}),
  async c=>c.json(await executeResource(pool,c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'mount',avatarId:c.req.valid('param').avatarId,body:c.req.valid('json')},policy),200));
}
