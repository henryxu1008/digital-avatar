import {createRoute,type OpenAPIHono,z} from '@hono/zod-openapi';
import type {Pool} from 'pg';
import {teachingBase} from '../../shared/request-limits.mjs';
import {teacherFlashcardsPath,sharedFlashcardsPath,flashcardSourceQuery,flashcardDraftInput,flashcardDraft,flashcardState,flashcardPublicationInput,flashcardReceipt,studentFlashcardList,studentFlashcard} from '../../shared/flashcard-publication.ts';
import {readFlashcardDraft,editFlashcardDraft,publishFlashcard,listSharedFlashcards,readSharedFlashcard} from './flashcard-publication.ts';
import type {Actor} from './context.ts';
const headers=z.object({'x-teaching-actor':z.string().min(1)}),write=headers.extend({'idempotency-key':z.uuid()});
const json=<T extends z.ZodType>(schema:T)=>({'application/json':{schema}});
const payload=<T extends z.ZodType>(schema:T)=>({required:true,content:json(schema)});
const error={description:'Request failed',content:json(z.object({error:z.string()}))};
const response=<T extends z.ZodType>(schema:T)=>({200:{description:'Success',content:json(schema)},400:error,401:error,403:error,404:error,409:error,413:error,503:error});
const params=z.object({id:z.uuid()}),counter=z.coerce.number().int().positive().max(2147483647);
export function registerFlashcardPublications(app:OpenAPIHono<{Variables:{actor:Actor}},{},typeof teachingBase>,pool:Pool){
 const teacherPath=`${teacherFlashcardsPath}/{id}` as const;
 app.openapi(createRoute({method:'get',path:teacherPath,request:{headers,params,query:flashcardSourceQuery},responses:response(flashcardState)}),async c=>{
  const a=c.get('actor'),id=c.req.valid('param').id,{courseId,digest}=c.req.valid('query');
  return c.json(flashcardState.parse(await readFlashcardDraft(pool,a,id,courseId&&digest?{kind:'course',courseId,digest}:{kind:'personal'})),200);
 });
 app.openapi(createRoute({method:'post',path:teacherPath+'/draft',request:{headers:write,params,body:payload(flashcardDraftInput)},responses:response(flashcardDraft)}),
  async c=>c.json(flashcardDraft.parse(await editFlashcardDraft(pool,c.get('actor'),c.req.valid('param').id,c.req.valid('json'))),200));
 app.openapi(createRoute({method:'post',path:teacherPath+'/publication',request:{headers:write,params,body:payload(flashcardPublicationInput)},responses:response(flashcardReceipt)}),
  async c=>c.json(flashcardReceipt.parse(await publishFlashcard(pool,c.get('actor'),c.req.valid('param').id,c.req.valid('header')['idempotency-key'],c.req.valid('json'))),200));
 app.openapi(createRoute({method:'get',path:sharedFlashcardsPath,request:{headers,query:z.object({page:counter.default(1),courseId:counter.optional(),q:z.string().trim().max(200).default('')})},responses:response(studentFlashcardList)}),
  async c=>c.json(studentFlashcardList.parse(await listSharedFlashcards(pool,c.get('actor'),c.req.valid('query').page,c.req.valid('query').courseId,c.req.valid('query').q)),200));
 app.openapi(createRoute({method:'get',path:sharedFlashcardsPath+'/{id}',request:{headers,params,query:z.object({version:counter})},responses:response(studentFlashcard)}),
  async c=>c.json(studentFlashcard.parse(await readSharedFlashcard(pool,c.get('actor'),c.req.valid('param').id,c.req.valid('query').version)),200));
}
