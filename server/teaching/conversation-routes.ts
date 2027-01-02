import {createRoute,type OpenAPIHono,z} from '@hono/zod-openapi';
import type {Pool} from 'pg';
import {teachingBase} from '../../shared/request-limits.mjs';
import {
 roomsPath as path,tasksPath,roomsSchema,conversationSchema,conversationModelsSchema,conversationReceiptSchema,
 conversationTaskSchema,conversationImageModelsSchema,roomPreferenceSchema,sendMessageSchema,createRoomSchema,changeParticipantsSchema,
} from '../../shared/conversation-api.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {taskSession} from './school-sessions.ts';
import {type Actor} from './context.ts';
import {inTransaction,lockSchool} from './db.ts';
import {listRooms,readRoom,writeRoom,conversationReceipt,type Write} from './conversations.ts';
import {readTask,type Conversations} from './conversation-tasks.ts';

import {isPersonalStudioRole,personalStudioPath,personalCommand,personalList,personalDetail} from '../../shared/personal-studio.ts';
import {listPersonalStudio,personalStudioItem} from './personal-studio.ts';
const headers=z.object({'x-teaching-actor':z.string().min(1)});
const write=headers.extend({'idempotency-key':z.uuid()});
const json=<T extends z.ZodType>(schema:T)=>({'application/json':{schema}});
const payload=<T extends z.ZodType>(schema:T)=>({required:true,content:json(schema)});
const error={description:'Request failed',content:json(z.object({error:z.string()}))};
const response=<T extends z.ZodType>(schema:T)=>({200:{description:'Success',content:json(schema)},
 400:error,401:error,403:error,404:error,409:error,413:error,503:error});
const params=z.object({id:z.uuid()});
const cursor=z.coerce.number().int().positive().max(2147483647);
const receipt=response(conversationReceiptSchema);
type Env={Variables:{actor:Actor}};
export function registerConversations(app:OpenAPIHono<Env,{},typeof teachingBase>,pool:Pool,
 policy?:PublicationPolicy,service?:Conversations){
 async function save(a:Actor,key:string,cmd:Write){
  const result=await writeRoom(pool,a,key,cmd,policy,!!service?.config.enabled&&a.iss===service.config.issuer);
  if(result.taskId)service?.kick();
  return result;
 }
 app.openapi(createRoute({method:'post',path:personalStudioPath,request:{headers:write,body:payload(personalCommand)},responses:receipt}),
  async c=>c.json(await save(c.get('actor'),c.req.valid('header')['idempotency-key'],{kind:'personalStudio',body:c.req.valid('json')}),200));
 app.openapi(createRoute({method:'get',path:personalStudioPath,request:{headers,query:z.object({page:cursor.default(1)})},responses:response(personalList)}),
  async c=>c.json(await listPersonalStudio(pool,c.get('actor'),c.req.valid('query').page),200));
 app.openapi(createRoute({method:'get',path:personalStudioPath+'/models',request:{headers},responses:response(conversationModelsSchema)}),
  async c=>{const a=c.get('actor');await inTransaction(pool,async client=>lockSchool(client,a));
   const cfg=service?.config;
   const items=isPersonalStudioRole(a.role)&&cfg?.enabled&&cfg.issuer===a.iss?await cfg.gateway.models(a,'通用对话'):[];
   return c.json(conversationModelsSchema.parse({items}),200);
  });
 app.openapi(createRoute({method:'get',path:personalStudioPath+'/{id}',request:{headers,params},responses:response(personalDetail)}),
  async c=>c.json(await personalStudioItem(pool,c.get('actor'),c.req.valid('param').id),200));
 app.openapi(createRoute({method:'post',path:personalStudioPath+'/{id}/remove',request:{headers:write,params,body:payload(z.strictObject({}))},responses:response(personalDetail)}),
  async c=>c.json(await personalStudioItem(pool,c.get('actor'),c.req.valid('param').id,true),200));
 app.openapi(createRoute({method:'get',path,request:{headers,query:z.object({page:cursor.default(1)})},responses:response(roomsSchema)}),
  async c=>c.json(roomsSchema.parse(await listRooms(pool,c.get('actor'),c.req.valid('query').page)),200));
 app.openapi(createRoute({method:'get',path:path+'/image-models',request:{headers},responses:response(conversationImageModelsSchema)}),
  async c=>{
   const a=c.get('actor'),cfg=service?.config;
   await inTransaction(pool,client=>lockSchool(client,a));
   const items=taskSession(a)&&cfg?.enabled&&cfg.issuer===a.iss&&cfg.gateway.imageModels&&await cfg.allowed()?await cfg.gateway.imageModels(a):[];
   return c.json(conversationImageModelsSchema.parse({items}),200);
  });
 app.openapi(createRoute({method:'get',path:path+'/models',request:{headers,query:z.strictObject({input:z.literal('image').optional()})},responses:response(conversationModelsSchema)}),
  async c=>{
   const a=c.get('actor');
   await inTransaction(pool,client=>lockSchool(client,a));
   const config=service?.config;
   const input=c.req.valid('query').input;
   const items=(!input||taskSession(a))&&config?.enabled&&config.issuer===a.iss?await config.gateway.models(a,input?'通用对话':undefined,input):[];
   return c.json(conversationModelsSchema.parse({items}),200);
  });
 app.openapi(createRoute({method:'get',path:path+'/receipts/{id}',request:{headers,params},responses:receipt}),
  async c=>c.json(await conversationReceipt(pool,c.get('actor'),c.req.valid('param').id),200));
 app.openapi(createRoute({method:'get',path:path+'/{id}',request:{headers,params,query:z.object({before:cursor.optional()})},responses:response(conversationSchema)}),
  async c=>c.json(conversationSchema.parse(await readRoom(pool,c.get('actor'),c.req.valid('param').id,policy,c.req.valid('query').before)),200));
 app.openapi(createRoute({method:'get',path:tasksPath+'/{id}',request:{headers,params,
  query:z.object({after:z.coerce.number().int().min(0).max(2147483647).default(0)})},responses:response(conversationTaskSchema)}),
  async c=>c.json(conversationTaskSchema.parse(await readTask(pool,c.get('actor'),c.req.valid('param').id,c.req.valid('query').after,policy)),200));
 app.openapi(createRoute({method:'post',path,request:{headers:write,body:payload(createRoomSchema)},responses:receipt}),
  async c=>c.json(await save(c.get('actor'),c.req.valid('header')['idempotency-key'],{kind:'create',body:c.req.valid('json')}),200));
 app.openapi(createRoute({method:'post',path:path+'/{id}/messages',request:{headers:write,params,body:payload(sendMessageSchema)},responses:receipt}),
  async c=>c.json(await save(c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'send',id:c.req.valid('param').id,body:c.req.valid('json')}),200));
 app.openapi(createRoute({method:'post',path:path+'/{id}/preferences',request:{headers:write,params,body:payload(roomPreferenceSchema)},responses:receipt}),
  async c=>c.json(await save(c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'preferences',id:c.req.valid('param').id,body:c.req.valid('json')}),200));
 app.openapi(createRoute({method:'post',path:path+'/{id}/participants',request:{headers:write,params,body:payload(changeParticipantsSchema)},responses:receipt}),
  async c=>c.json(await save(c.get('actor'),c.req.valid('header')['idempotency-key'],
   {kind:'participants',id:c.req.valid('param').id,body:c.req.valid('json')}),200));
}
