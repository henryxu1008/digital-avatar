import {createRoute,type OpenAPIHono,z} from '@hono/zod-openapi';
import type {Pool,PoolClient} from 'pg';
import {teachingBase} from '../../shared/request-limits.mjs';
import {resourceReviewInputSchema,resourceReviewReceiptSchema,resourceReviewSchema,
 type ResourceReviewInput,type ResourceReviewReceipt,type ResourceReviewData} from '../../shared/resource-review.ts';
import {key} from '../../shared/graph-schemas.ts';
import {type Actor,fail} from './context.ts';
import {authorizeCourse,inTransaction} from './db.ts';
import {digest} from './digest.ts';

async function authorize(client:PoolClient,actor:Actor,courseId:number){
 if(actor.role!=='教师端')fail(403,'仅任课教师可核对教务资料。');
 const course=await authorizeCourse(client,actor,courseId);
 if(course.phase!=='进行中')fail(403,'课程未开放资料修订。');
}

async function review(client:PoolClient,actor:Actor,courseId:number,id?:string):Promise<ResourceReviewData>{
 await authorize(client,actor,courseId);
 const {rows:resources}=await client.query<ResourceReviewData['resources'][number]>(`
  SELECT id AS "resourceId",title,version FROM teaching.resources WHERE course_id=$1 AND enabled ORDER BY id`,[courseId]);
 const resourceId=id??resources[0]?.resourceId;
 if(!resourceId)return {resources};
 const {rows:[current]}=await client.query<NonNullable<ResourceReviewData['current']>>(`
  SELECT id AS "resourceId",version,content FROM teaching.resources
  WHERE course_id=$1 AND id=$2 AND enabled`,[courseId,resourceId]);
 if(!current)fail(404,'资料已停用。');
 // A replacement permits review of the teacher's own draft, never a bypass
 // to return a disabled directory version's original body.
 const {rows:[draft]}=await client.query<{revision:number;baseVersion:number;body:string;updatedAt:Date}>(`
  SELECT revision,base_version AS "baseVersion",body,created_at AS "updatedAt"
  FROM teaching.resource_reviews WHERE iss=$1 AND teacher_id=$2 AND course_id=$3 AND resource_id=$4
  ORDER BY revision DESC LIMIT 1`,[actor.iss,actor.sub,courseId,resourceId]);
 return {resources,current,...(draft&&{review:{...draft,updatedAt:draft.updatedAt.toISOString()}})};
}

async function receipt(client:PoolClient,actor:Actor,courseId:number,requestId:string,checksum?:string){
 const {rows:[row]}=await client.query<{resourceId:string;revision:number;digest:string}>(`
  SELECT v.resource_id AS "resourceId",v.revision,v.digest FROM teaching.resource_reviews v
  JOIN teaching.resources r ON (r.course_id,r.id)=(v.course_id,v.resource_id) AND r.enabled
  WHERE v.iss=$1 AND v.teacher_id=$2 AND v.course_id=$3 AND v.request_id=$4`,
  [actor.iss,actor.sub,courseId,requestId]);
 if(!row)return;
 if(checksum&&row.digest!==checksum)fail(409,'该编号已用于另一项修订。');
 return {requestId,resourceId:row.resourceId,revision:row.revision};
}

async function save(client:PoolClient,actor:Actor,courseId:number,requestId:string,input:ResourceReviewInput):Promise<ResourceReviewReceipt>{
 await authorize(client,actor,courseId);
 const checksum=digest({courseId,input});
 const replay=await receipt(client,actor,courseId,requestId,checksum);
 if(replay)return replay;
 // The shared roster lock orders this snapshot against directory imports.
 // The unique next revision arbitrates simultaneous edits from two devices.
 const revision=input.expectedRevision+1;
 const inserted=await client.query(`
  INSERT INTO teaching.resource_reviews(iss,teacher_id,course_id,resource_id,revision,base_version,body,request_id,digest)
  SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9 FROM teaching.resources r
  LEFT JOIN LATERAL (
   SELECT revision,base_version FROM teaching.resource_reviews
    WHERE iss=$1 AND teacher_id=$2 AND course_id=$3 AND resource_id=$4 ORDER BY revision DESC LIMIT 1
  ) old ON true
  WHERE r.course_id=$3 AND r.id=$4 AND r.version=$6 AND r.enabled AND coalesce(old.revision,0)+1=$5
   AND (old.revision IS NULL OR old.base_version=r.version OR $10)
  ON CONFLICT DO NOTHING`,[actor.iss,actor.sub,courseId,input.resourceId,revision,input.baseVersion,input.body,
   requestId,checksum,input.reviewed]);
 if(inserted.rowCount)return {requestId,resourceId:input.resourceId,revision};
 return await receipt(client,actor,courseId,requestId,checksum)??fail(409,'教务资料或修订已变化，请对照后保存。');
}

type Env={Variables:{actor:Actor}};
const path='/courses/{courseId}/resource-reviews';
const params=z.object({courseId:z.coerce.number().int().positive().max(2147483647)});
const headers=z.object({'x-teaching-actor':z.string().min(1)});
const json=<T extends z.ZodType>(schema:T)=>({'application/json':{schema}});
const error={description:'Request failed',content:json(z.object({error:z.string()}))};
const response=<T extends z.ZodType>(schema:T)=>({200:{description:'Success',content:json(schema)},
 400:error,401:error,403:error,404:error,409:error,413:error,503:error});

export function registerResourceReview(app:OpenAPIHono<Env,{},typeof teachingBase>,pool:Pool){
 app.openapi(createRoute({method:'get',path,request:{headers,params,query:z.object({resourceId:key.optional()})},
  responses:response(resourceReviewSchema)}),async c=>{
  const actor=c.get('actor'),{courseId}=c.req.valid('param'),{resourceId}=c.req.valid('query');
  return c.json(resourceReviewSchema.parse(await inTransaction(pool,client=>review(client,actor,courseId,resourceId))),200);
 });
 app.openapi(createRoute({method:'post',path,request:{
  headers:headers.extend({'idempotency-key':z.uuid()}),params,body:{required:true,content:json(resourceReviewInputSchema)},
 },responses:response(resourceReviewReceiptSchema)}),async c=>{
  const actor=c.get('actor'),{courseId}=c.req.valid('param'),id=c.req.valid('header')['idempotency-key'];
  return c.json(await inTransaction(pool,client=>save(client,actor,courseId,id,c.req.valid('json'))),200);
 });
 app.openapi(createRoute({method:'get',path:path+'/receipts/{requestId}',
  request:{headers,params:params.extend({requestId:z.uuid()})},responses:response(resourceReviewReceiptSchema)}),async c=>{
  const actor=c.get('actor'),{courseId,requestId}=c.req.valid('param');
  return c.json(await inTransaction(pool,async client=>{
   await authorize(client,actor,courseId);
   return await receipt(client,actor,courseId,requestId)??fail(404,'修订回执不存在。');
  }),200);
 });
}
