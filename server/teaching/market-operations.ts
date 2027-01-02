import {validateConsultation} from '../../shared/consultation-input.ts';
import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {createCommerceLab,placeLabOrder,confirmLabOrder,finishLabOrder,reconcileLab,type CommerceLab} from '../../src/commerce-lab.ts';
import {fail,TeachingError,type Actor} from './context.ts';
import {inTransaction,rosterCourseIds} from './db.ts';
import {digest} from './digest.ts';
import {business,businessQuery} from './market-business.ts';
import {dispatch,newDispatch,deskHandlers,checkDispatch} from './support-desk.ts';
import {marketActor} from './market-actor.ts';
import type {Principal} from './market-policy.ts';

type Scope='browse'|'lead'|'invoke';
type Services={
 oidc?:boolean;
 visible:(c:PoolClient,actor:Principal,id:string,version:number)=>Promise<{id:string;version:number;ownerId:string;name:string;courseId?:number}>;
 checkText:(text:string,c:PoolClient)=>void|Promise<void>;
};
export const liveVisitorSession=`s.expires_at>clock_timestamp() AND s.instance_started=pg_postmaster_start_time()
 AND s.database_oid=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND s.relation_oid='teaching.market_visitor_sessions'::regclass::oid`;
export async function visitorByReference(c:PoolClient,iss:string,ref:string){
 const {rows:[v]}=await c.query<{id:string;permissions:string[];exp:string}>(`
  SELECT v.id,v.permissions,floor(extract(epoch FROM s.expires_at))::bigint AS exp
  FROM teaching.market_visitors v JOIN teaching.market_visitor_sessions s ON s.iss=v.iss AND s.visitor_id=v.id
  WHERE s.iss=$1 AND s.digest=$2 AND ${liveVisitorSession} AND 'browse'=ANY(v.permissions)
   FOR SHARE OF v,s`,[iss,ref]);
 if(v)return {iss,sub:v.id,role:'访客端' as const,courseIds:[] as number[],permissions:v.permissions,visitorRef:ref,exp:Number(v.exp)};
}
export async function verifyVisitor(c:PoolClient,actor:{iss:string;sub:string;visitorRef?:string},scope:Scope){
 const current=actor.visitorRef&&await visitorByReference(c,actor.iss,actor.visitorRef);
 if(!current||current.sub!==actor.sub||!current.permissions.includes(scope))fail(403,'访客权限不足或登录已失效。');
 return current;
}

const id=z.uuid(),version=z.number().int().positive().max(2147483647);
const text=z.string().trim().min(1).max(2000).refine(s=>!s.includes('\0'));
const product={productId:z.string().min(1).max(160).refine(s=>!s.includes('\0')),version};
const offset=z.number().int().min(0).max(1000000).default(0);
const inquiry=z.strictObject({name:z.string().trim().max(40),contactType:z.enum(['微信','手机号','电子邮箱']),
 contact:z.string().trim().min(1).max(160),consent:z.literal(true),source:z.enum(['智能服务卡片','分享链接'])});
const form=z.strictObject({type:z.enum(['反馈','申诉','在线咨询','预约报修']),
 subject:z.string().trim().min(1).max(100).refine(s=>!s.includes('\0')),courseId:version.optional(),
 review:z.strictObject(product).optional(),workId:z.string().min(1).max(160).refine(s=>!s.includes('\0')).optional()});
const open={action:z.literal('ops-open'),requestId:id};
const update=z.strictObject({
 action:z.literal('ops-update'),requestId:id,id,expectedRevision:version,
 decision:z.enum(['publish','reject','follow','close','reply','withdraw','confirm','reopen']),
 note:text.optional(),taskId:id.optional(),resolved:z.boolean().optional(),completed:z.literal(true).optional(),desk:dispatch.optional()
});
const schema=z.union([
 businessQuery,z.strictObject({action:z.literal('ops-ticket-events')}),z.strictObject({action:z.literal('ops-ticket-handlers')}),z.strictObject({action:z.literal('ops-ticket-count')}),
 z.strictObject({action:z.literal('ops-ticket-board'),offset}),z.strictObject({action:z.literal('ops-visit'),visitId:id,...product,source:z.enum(['分享链接','资源广场'])}),
 z.strictObject({action:z.literal('ops-list'),offset,...product}),
 z.strictObject({action:z.literal('ops-list'),offset}),
 z.strictObject({action:z.literal('ops-history'),id,offset}),
 z.strictObject({action:z.literal('ops-origins'),productId:product.productId.optional()}),
 z.strictObject({action:z.literal('ops-receipt'),lookup:id}),
 z.strictObject({action:z.literal('ops-visitors'),offset}),
 z.strictObject({action:z.literal('ops-health'),offset}),
 z.strictObject({action:z.literal('ops-ack'),requestId:id,sampledAt:z.iso.datetime(),note:text}),
 z.strictObject({action:z.literal('ops-access'),requestId:id,visitorId:z.string().regex(/^visitor-[0-9a-f-]{36}$/),
  expectedRevision:version,permissions:z.array(z.enum(['browse','lead','invoke'])).max(3),note:text}),
 z.strictObject({...open,kind:z.enum(['appeal','ticket']),body:text,form:form.optional(),desk:newDispatch.optional()}),
 z.strictObject({...open,kind:z.literal('announcement'),body:text}),
 z.strictObject({...open,kind:z.literal('lead'),...product,body:text,inquiry:inquiry.optional()}),
 z.strictObject({...open,kind:z.literal('work'),...product,taskId:id,body:text}),
 z.strictObject({...open,kind:z.literal('review'),...product,taskId:id,stars:z.number().int().min(1).max(5),body:text}),
 z.strictObject({...open,kind:z.literal('training'),...product,priceUnits:z.number().int().min(1).max(1000000)}),
 update
]);
type Input=z.infer<typeof schema>;
type Mutation=Extract<Input,{requestId:string}>;
type Row={
 id:string;kind:Extract<Input,{action:'ops-open'}>['kind'];owner_id:string;owner_role:string;
 product_id:string|null;version:number|null;status:string;revision:number;body:string;
 created_at:Date;form:(z.infer<typeof form>&{resolved?:boolean;priority?:string;trace?:string})|null;last_note?:string;product_name?:string;
 task_id:string|null;stars:number|null;assignee:string|null;updated_at:Date;lab:CommerceLab|null;
};
const limit=30;
const missing=()=>fail(404,'运营记录不存在或不可访问。');
const stale=()=>fail(409,'记录已在其他设备更新，请刷新后核对。');
const permission=(a:Principal,p:string)=>a.role==='管理端'&&!!a.permissions?.includes(p);
const operates=(a:Principal)=>permission(a,'products:operate');
const monitors=(a:Principal)=>permission(a,'ops:read');
const owns=(a:Principal,r:Row)=>a.sub===r.owner_id&&a.role===r.owner_role;
const isPublic=(r:Row)=>['review','work','announcement'].includes(r.kind);
const scopeFor=(kind:string):Scope=>['review','work','training'].includes(kind)?'invoke':'lead';

// Service output is eligible only when the *server* has an order for this exact
// buyer and approved SKU. A submitted work must be an actual excerpt.
async function proof(c:PoolClient,a:Principal,productId:string,v:number,task:string,kind:string,excerpt?:string){
 const {rows:[source]}=await c.query(`SELECT t.status,EXISTS (
    SELECT 1 FROM teaching.conversation_messages m
    WHERE m.iss=t.iss AND m.room_id=t.room_id AND m.task_id=t.id AND m.role='assistant'
     AND strpos(m.body,$7)>0) AS matches
   FROM teaching.market_calls x JOIN teaching.conversation_tasks t ON x.iss=t.iss AND x.task_id=t.id
   WHERE x.iss=$1 AND x.product_id=$2 AND x.version=$3 AND x.task_id=$4 AND x.buyer_id=$5 AND x.buyer_role=$6
    AND x.channel=$8 FOR SHARE OF t`,[a.iss,productId,v,task,a.sub,a.role,excerpt??'',a.role==='访客端'?'visitor':'site']);
 if(!source||kind!=='training'&&source.status!=='completed'||kind==='work'&&!source.matches)
  fail(403,'请选择本人已完成的服务记录，作品须摘录原始交付内容。');
 return source.status as string;
}
async function seller(c:PoolClient,a:Principal,r:Row){
 if(r.kind!=='lead'||a.role==='访客端')return false;
 const result=await c.query(`SELECT 1 FROM teaching.market_products
  WHERE iss=$1 AND id=$2 AND version=$3 AND state='live' AND owner_id=$4 AND owner_role=$5 FOR SHARE`,
  [a.iss,r.product_id,r.version,a.sub,a.role]);
 return !!result.rowCount;
}
function actions(a:Principal,r:Row,manages:boolean){
 const mine=owns(a,r),result:string[]=[];
 if(mine&&['pending','published','open','following','quoted'].includes(r.status))result.push('withdraw');
 if(mine&&r.kind==='training'&&r.status==='quoted')result.push('confirm');
 if(isPublic(r)&&operates(a)&&!mine){
  if(r.status==='pending')result.push('publish');
  if(['pending','published'].includes(r.status))result.push('reject');
 }
 if(['open','following'].includes(r.status)){
  if(manages)result.push('follow','close');
  if(mine)result.push('reply');
  if(mine&&r.kind==='ticket'&&r.form?.resolved)result.push('close');
 }
 if(manages&&r.kind==='ticket'&&r.form&&(r.status==='closed'||r.status==='following'&&r.form.resolved))result.push('reopen');
 return result;
}
function privateItem(a:Principal,r:Row,manages:boolean){
 return {id:r.id,kind:r.kind,body:r.body,status:r.status,revision:r.revision,stars:r.stars,updatedAt:r.updated_at,
  ...(['ticket','appeal'].includes(r.kind)?{form:r.form?Object.fromEntries(Object.entries(r.form).filter(([k])=>manages||!['priority','trace'].includes(k))):{type:r.kind==='ticket'?'在线咨询':'申诉',subject:r.body.slice(0,100)},
   ...(r.kind==='ticket'&&manages?{handlerId:r.assignee}:{}),createdAt:r.created_at,ownerId:r.owner_id,lastNote:r.last_note}:{}),
  ...(r.kind==='lead'?{createdAt:r.created_at,productName:r.product_name,inquiry:r.form??undefined}:{}),
  productId:r.product_id,version:r.version,mine:owns(a,r),assigned:!!r.assignee,
  lab:r.lab,taskId:r.kind==='training'?r.task_id:undefined,actions:actions(a,r,manages)};
}
function event(targetId:string,revision:number,state:string){return {targetId,revision,state}}
type Receipt=ReturnType<typeof event>;
async function record(c:PoolClient,a:Pick<Principal,'iss'|'sub'> & {role:string},requestId:string,hash:string,action:string,item:Receipt,note='',desk?:z.infer<typeof dispatch>){
 await c.query(`INSERT INTO teaching.market_events(iss,request_id,actor,role,digest,action,target_id,revision,state,note,ticket_dispatch)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
  [a.iss,requestId,a.sub,a.role,hash,action,item.targetId,item.revision,item.state,note,desk?{handlerId:desk.handlerId,priority:desk.priority}:null]);
}

async function list(c:PoolClient,a:Principal,input:Extract<Input,{action:'ops-list'}>,svc:Services){
 const detail='productId' in input?input:undefined;
 const product=detail&&await svc.visible(c,a,detail.productId,detail.version);
 const operator=operates(a);
 // Never project a third-party ticket, pending review, contact or moderator
 // note into the public feed. Recheck author access after moderation as well.
 const {rows}=await c.query<Row>(`SELECT r.*,
   (SELECT note FROM teaching.market_events e WHERE e.iss=r.iss AND e.target_id=r.id::text AND note<>'' ORDER BY revision DESC LIMIT 1) AS last_note,
   (SELECT name FROM teaching.market_versions v WHERE v.iss=r.iss AND v.product_id=r.product_id AND v.version=r.version) AS product_name
   FROM teaching.market_cases r
  LEFT JOIN teaching.market_products p ON p.iss=r.iss AND p.id=r.product_id AND p.version=r.version
  WHERE r.iss=$1 AND (
   ($5::text IS NOT NULL AND r.product_id=$5 AND r.version=$6) OR
   ($5 IS NULL AND ($4 OR (r.owner_id=$2 AND r.owner_role=$3) OR r.kind='announcement' OR
    (r.kind='lead' AND p.owner_id=$2 AND p.owner_role=$3 AND p.state='live'))))
  AND ($4 OR (r.owner_id=$2 AND r.owner_role=$3) OR
   (r.kind='lead' AND p.owner_id=$2 AND p.owner_role=$3 AND p.state='live') OR
   (r.kind IN ('review','work','announcement') AND r.status='published' AND (
    EXISTS(SELECT 1 FROM teaching.accounts a WHERE a.iss=r.iss AND a.id=r.owner_id AND a.role=r.owner_role AND a.enabled)
    OR (r.owner_role='访客端' AND EXISTS(SELECT 1 FROM teaching.market_visitors v WHERE v.iss=r.iss AND v.id=r.owner_id AND 'invoke'=ANY(v.permissions))))))
  ORDER BY r.created_at DESC,r.id OFFSET $7 LIMIT $8`,
  [a.iss,a.sub,a.role,operator,detail?.productId??null,detail?.version??null,input.offset,limit+1]);
 const items=[];
 for(const r of rows.slice(0,limit)){
  const mine=owns(a,r);
  if(a.role==='访客端'&&mine&&!a.permissions?.includes(scopeFor(r.kind)))continue;
  if(mine||operator){
   if(mine&&!detail&&r.kind==='work'){
    try{await svc.visible(c,a,r.product_id!,r.version!)}
    catch(error){
     if(error instanceof TeachingError&&[403,404,409,410].includes(error.status))continue;
     throw error;
    }
   }
   items.push(privateItem(a,r,operator));
  }
  else if(r.kind==='lead'){
   try{
    if(!detail)await svc.visible(c,a,r.product_id!,r.version!);
    items.push(privateItem(a,r,true));
   }catch(error){
    if(!(error instanceof TeachingError&&[403,404,409,410].includes(error.status)))throw error;
   }
  }else{
   try{
    await sourceAuthor(c,a,r,svc,product?.courseId);
    await svc.checkText(r.body,c);
   }catch(error){
    if(!(error instanceof Error&&'status' in error&&Number(error.status)<500))throw error;
    continue;
   }
   items.push({id:r.id,kind:r.kind,body:r.body,status:r.status,stars:r.stars,updatedAt:r.updated_at,actions:[],public:true});
  }
 }
 const calls=detail&&(a.role!=='访客端'||a.permissions?.includes('invoke'))?(await c.query(`SELECT x.task_id AS "taskId",x.created_at AS "createdAt",t.status
  FROM teaching.market_calls x JOIN teaching.conversation_tasks t ON x.task_id=t.id
  WHERE x.iss=$1 AND x.buyer_id=$2 AND x.buyer_role=$3 AND x.product_id=$4 AND x.version=$5
  AND x.channel=$6 ORDER BY x.created_at DESC LIMIT 50`,[a.iss,a.sub,a.role,detail.productId,detail.version,a.role==='访客端'?'visitor':'site'])).rows:[];
 // Use the same weekly window for an operator and for the seller. Never expose
 // the rest of the school's activity through an owner's statistics.
 const report=!detail&&a.role!=='访客端'?(await c.query(`
  WITH products AS (SELECT id FROM teaching.market_products WHERE iss=$1 AND ($4 OR (owner_id=$2 AND owner_role=$3))),
   leads AS (SELECT status FROM teaching.market_cases WHERE iss=$1 AND product_id IN (SELECT id FROM products)
    AND kind='lead' AND created_at>=now()-interval '7 days')
  SELECT (SELECT count(*)::int FROM leads) AS leads,(SELECT count(*)::int FROM leads WHERE status='closed') AS closed,
   count(*)::int AS calls,count(*) FILTER(WHERE t.status='completed')::int AS completed,
   CASE WHEN $5 THEN coalesce(sum(m.author_units),0)::text END AS "authorUnits"
   FROM teaching.market_calls x JOIN teaching.conversation_tasks t ON x.task_id=t.id
   LEFT JOIN teaching.market_accruals m ON x.task_id=m.task_id AND x.iss=m.iss
   WHERE x.iss=$1 AND x.product_id IN (SELECT id FROM products) AND x.created_at>=now()-interval '7 days'`,
   [a.iss,a.sub,a.role,operator,!operator||permission(a,'credits:manage')])).rows[0]:undefined;
 return {items,calls,report,more:rows.length>limit};
}

async function caseAccess(c:PoolClient,a:Principal,id:string,svc:Services,lock=false){
 const {rows:[r]}=await c.query<Row>('SELECT * FROM teaching.market_cases WHERE iss=$1 AND id=$2'+(lock?' FOR UPDATE':' FOR SHARE'),[a.iss,id]);
 if(!r)return missing();
 if(a.role==='访客端'&&!a.permissions?.includes(scopeFor(r.kind)))return missing();
 const mine=owns(a,r);
 let manages=operates(a);
 if(!mine&&!manages){
  if(!await seller(c,a,r))return missing();
  await svc.visible(c,a,r.product_id!,r.version!);
  manages=true;
 }
 return {r,manages};
}
async function history(c:PoolClient,a:Principal,input:Extract<Input,{action:'ops-history'}>,svc:Services){
 const {r,manages}=await caseAccess(c,a,input.id,svc);
 const {rows}=await c.query(`SELECT action,revision,state,note,created_at AS "createdAt",actor=$3 AND role=$4 AS mine,
   CASE WHEN $7 THEN actor END AS "actorId", CASE WHEN $7 THEN ticket_dispatch END AS dispatch
   FROM teaching.market_events WHERE iss=$1 AND target_id=$2 ORDER BY revision DESC OFFSET $5 LIMIT $6`,
   [a.iss,input.id,a.sub,a.role,input.offset,limit+1,r.kind==='ticket'&&manages]);
 return {events:rows.slice(0,limit),more:rows.length>limit};
}
async function access(c:PoolClient,a:Principal,input:Extract<Mutation,{action:'ops-access'}>){
 const {permissions,visitorId}=input;
 if(new Set(permissions).size!==permissions.length||permissions.length&&!permissions.includes('browse'))
  fail(400,'留资和调用需要浏览权限。');
 const {rows:[v]}=await c.query(`SELECT revision,permissions FROM teaching.market_visitors WHERE iss=$1 AND id=$2 FOR UPDATE`,[a.iss,visitorId]);
 if(!v)return missing();
 if(input.expectedRevision!==v.revision)return stale();
 await c.query(`UPDATE teaching.market_visitors SET permissions=$3,revision=revision+1,updated_at=clock_timestamp()
  WHERE iss=$1 AND id=$2`,[a.iss,visitorId,permissions]);
 // Previously queued calls carry a one-way session reference. Revocation
 // destroys it, so a subsequent grant can never resurrect the old call.
 if(v.permissions.some((scope:string)=>!permissions.includes(scope as Scope)))
  await c.query('DELETE FROM teaching.market_visitor_sessions WHERE iss=$1 AND visitor_id=$2',[a.iss,visitorId]);
 return event(visitorId,v.revision+1,permissions.join(',')||'disabled');
}
async function create(c:PoolClient,a:Principal,input:Extract<Mutation,{action:'ops-open'}>,svc:Services){
 const {kind}=input;
 if(kind==='announcement'&&!operates(a))fail(403,'缺少公告发布权限。');
 if(a.role==='访客端'&&!a.permissions?.includes(scopeFor(kind)))fail(403,'访客权限不足。');
 const product='productId' in input?await svc.visible(c,a,input.productId,input.version):undefined;
 const task='taskId' in input?input.taskId:null;
 if(kind==='review'||kind==='work'){
  if(product!.ownerId===a.sub)fail(403,'不能为自己的商品发布消费评价或买家作品。');
  await proof(c,a,input.productId,input.version,input.taskId,kind,input.body);
 }
 const inquiryData='inquiry' in input?input.inquiry:undefined;
 if(inquiryData&&input.kind==='lead'){
  const error=validateConsultation({...inquiryData,need:input.body,requestId:input.requestId});
  if(error)fail(400,error);
  if(product?.ownerId===a.sub)fail(403,'不能提交自己的服务。');
  if(inquiryData.name)await svc.checkText(inquiryData.name,c);
 }
 const metadata='form' in input?input.form:undefined;
 const desk='desk' in input?input.desk:undefined;
 if(desk){if(kind!=='ticket'||!metadata)fail(400,'调度信息仅用于正式工单');await checkDispatch(c,a,desk)}
 let origin={};
 if(metadata){
  if((!desk&&!['教师端','学生端'].includes(a.role))||(kind==='appeal')!==['反馈','申诉'].includes(metadata.type))fail(403,'此项申请不可用。');
  if(metadata.courseId&&(kind!=='ticket'||!(await rosterCourseIds(c,a as Actor)).includes(metadata.courseId)))return missing();
  if(metadata.review||metadata.workId){
   if(metadata.type!=='申诉'||metadata.review&&metadata.workId)fail(400,'请核对申诉来源。');
   if(metadata.review){
    const {productId,version}=metadata.review;
    const {rows:[decision]}=await c.query(`SELECT v.name,d.reason,d.revision
     FROM teaching.market_decisions d JOIN teaching.market_versions v USING(iss,product_id,version)
     JOIN teaching.market_products p ON p.iss=d.iss AND p.id=d.product_id
     WHERE d.iss=$1 AND d.product_id=$2 AND d.version=$3 AND p.owner_id=$4 AND p.owner_role=$5 AND d.action='reject'`,
     [a.iss,productId,version,a.sub,a.role]);
    if(!decision)return missing();
    origin={decision};
   }else{
    const {rows:[work]}=await c.query(`SELECT revision,snapshot_id AS "snapshotId" FROM teaching.community_publications
     WHERE iss=$1 AND id=$2 AND owner=$3 FOR SHARE`,[a.iss,metadata.workId,a.sub]);
    if(!work)return missing();
    origin={work};
   }
  }
  await svc.checkText(metadata.subject,c);
 }
 const id=randomUUID();
 const body=kind==='training'?product!.name:input.body;
 await svc.checkText(body,c);
 const lab=kind==='training'?placeLabOrder(createCommerceLab(),id,input.priceUnits):null;
 const status=kind==='training'?'quoted':kind==='ticket'||kind==='lead'||kind==='appeal'?'open':'pending';
 const added=await c.query(`INSERT INTO teaching.market_cases
  (iss,id,kind,owner_id,owner_role,product_id,version,task_id,stars,body,status,lab,form,assignee)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING`,
  [a.iss,id,kind,a.sub,a.role,product?.id??null,product?.version??null,task,kind==='review'?input.stars:null,body,status,lab,metadata?{...metadata,...origin,...(desk?{priority:desk.priority,trace:desk.trace}:{} )}:inquiryData??null,desk?.handlerId??null]);
 if(!added.rowCount)fail(409,'该服务记录已提交过同类内容。');
 return event(id,1,status);
}

// A moderator may decide a submission but cannot use that power to join a
// course. Validate its author against the current roster and source scope.
async function sourceAuthor(c:PoolClient,reader:Principal,r:Row,svc:Services,courseId?:number){
 if(r.owner_role==='访客端'){
  const current=await c.query(`SELECT 1 FROM teaching.market_visitors
   WHERE iss=$1 AND id=$2 AND 'invoke'=ANY(permissions) FOR SHARE`,[reader.iss,r.owner_id]);
  if(!current.rowCount||courseId)fail(403,'作品作者权限已失效。');
  // Visitors can publish excerpts only for public products.
  return reader;
 }
 const operator=r.kind==='announcement'?'products:operate':undefined;
 const author=await marketActor(c,{iss:reader.iss,sub:r.owner_id,role:r.owner_role as Actor['role'],
  permissions:operator?[operator]:[],courseIds:[]},operator,svc.oidc);
 if(courseId||!operator){
  author.courseIds=await rosterCourseIds(c,author);
  if(courseId&&!author.courseIds.includes(courseId))fail(403,'作品作者已退出课程。');
 }
 return author;
}
async function change(c:PoolClient,a:Principal,input:z.infer<typeof update>,svc:Services){
 const {r,manages}=await caseAccess(c,a,input.id,svc,true);
 if(input.expectedRevision!==r.revision)return stale();
 const {decision,note,desk}=input;
 if(desk&&r.kind==='ticket'&&!r.form)r.form={type:'在线咨询',subject:r.body.slice(0,100)};
 if(desk){if(r.kind!=='ticket'||!['follow','close','reopen'].includes(decision))fail(400,'调度信息仅用于受理工单');await checkDispatch(c,a,desk)}
 if(decision==='reopen'&&!desk)fail(400,'重新打开需要接单人和说明');
 if(input.completed&&(r.kind!=='lead'||decision!=='close'||r.status!=='following'))return stale();
 if(input.resolved!==undefined&&(!r.form||r.kind!=='ticket'||decision!=='follow'||r.status!=='following'))return stale();
 if(r.kind==='ticket'&&r.form&&((decision==='close'&&(!(owns(a,r)||desk&&manages)||!r.form.resolved))||(decision==='reply'&&r.status!=='following')||(decision==='follow'&&r.form.resolved)))return stale();
 if(!actions(a,r,manages).includes(decision))fail(403,'当前状态或角色不允许此操作。');
 if(['reject','follow','close','reply','reopen'].includes(decision)&&!note)fail(400,'请填写处理说明。');
 if((decision==='confirm')!==!!input.taskId)fail(400,'确认实训订单时请选择服务调用记录。');
 if(decision==='publish'){
  await svc.checkText(r.body,c);
  const author=await sourceAuthor(c,a,r,svc);
  if(r.product_id)await svc.visible(c,author,r.product_id,r.version!);
 }
 const state={publish:'published',reject:'rejected',withdraw:'withdrawn',confirm:'running',
  reply:r.status,follow:'following',reopen:'following',close:'closed'}[decision];
 let lab=r.lab;
 if(decision==='confirm'){
  await svc.visible(c,a,r.product_id!,r.version!);
  await proof(c,a,r.product_id!,r.version!,input.taskId!,'training');
  lab=confirmLabOrder(lab!,r.id);
  if(!reconcileLab(lab)||lab.orders[0].status!=='执行中')fail(409,'实训订单无法确认。');
 }
 const assignee=desk?.handlerId??(manages&&['follow','close'].includes(decision)?a.sub:r.assignee);
 const nextForm=input.completed&&r.form?{...r.form,completed:true}:r.kind==='ticket'&&r.form?{...r.form,...(desk?{priority:desk.priority}:{}),resolved:decision==='close'||!!input.resolved}:r.form;
 await c.query(`UPDATE teaching.market_cases SET revision=revision+1,status=$3,assignee=$4,updated_at=clock_timestamp(),
  task_id=$5,lab=$6,form=$7 WHERE iss=$1 AND id=$2`,[a.iss,r.id,state,assignee,input.taskId??r.task_id,lab,nextForm])
  .catch(error=>{if(error.code==='23505')fail(409,'该服务记录已关联实训订单。');throw error});
 return event(r.id,r.revision+1,input.completed?'completed':input.resolved?'resolved':state);
}

const alerts='(blocked+uncertain+delivery+overdue)>0';
async function acknowledge(c:PoolClient,a:Principal,input:Extract<Mutation,{action:'ops-ack'}>){
 const {rows:[sample]}=await c.query(`SELECT sampled_at FROM teaching.market_health
  WHERE iss=$1 AND sampled_at=$2 AND ${alerts}`,[a.iss,input.sampledAt]);
 if(!sample)return missing();
 const target='health:'+sample.sampled_at.toISOString();
 if((await c.query('SELECT 1 FROM teaching.market_events WHERE iss=$1 AND target_id=$2',[a.iss,target])).rowCount)return stale();
 return event(target,1,'acknowledged');
}
async function mutate(c:PoolClient,a:Principal,input:Mutation,svc:Services){
 const {action,requestId}=input;
 const checksum=digest(input);
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['ops',a.iss,a.role,a.sub,requestId])]);
 const {rows:[previous]}=await c.query(`SELECT target_id AS "targetId",revision,state,digest FROM teaching.market_events
   WHERE iss=$1 AND actor=$2 AND role=$3 AND request_id=$4`,[a.iss,a.sub,a.role,requestId]);
 if(previous){
  if('desk' in input&&input.desk&&!operates(a))fail(403,'需要工单受理权限');
  if(previous.digest!==checksum)fail(409,'请求编号已用于其他操作。');
  if(action==='ops-open'||action==='ops-update')await caseAccess(c,a,previous.targetId,svc);
  return event(previous.targetId,previous.revision,previous.state);
 }
 if('note' in input&&input.note)await svc.checkText(input.note,c);
 const item=action==='ops-access'?await access(c,a,input):
  action==='ops-open'?await create(c,a,input,svc):
  action==='ops-update'?await change(c,a,input,svc):await acknowledge(c,a,input);
 const eventName=action==='ops-update'?input.decision:action==='ops-open'?input.kind:action;
 await record(c,a,requestId,checksum,eventName,item,'note' in input?input.note:'','desk' in input?input.desk:undefined)
  .catch(error=>{if(error.code==='23505')return stale();throw error});
 return item;
}

export async function marketOperations(pool:Pool,actor:Principal,body:unknown,svc:Services){
 const parsed=schema.safeParse(body);
 if(!parsed.success)fail(400,'请检查运营请求格式。');
 const input=parsed.data;
 return inTransaction(pool,async c=>{
  const a=actor.role==='访客端'?await verifyVisitor(c,actor,'browse'):await marketActor(c,actor,undefined,svc.oidc);
  if((input.action==='ops-visitors'||input.action==='ops-access')&&!operates(a))fail(403,'缺少访客管理权限。');
  if((input.action==='ops-health'||input.action==='ops-ack')&&!monitors(a))fail(403,'缺少运维查看权限。');
  if(input.action==='ops-ack'&&!operates(a))fail(403,'确认告警还需要运营处置权限。');
  switch(input.action){
   case 'ops-ticket-events':{
    if(!monitors(a))fail(403,'需要运维查看权限。');
    const {rows}=await c.query(`SELECT e.target_id AS "targetId",e.revision,e.action,e.state,e.created_at AS "createdAt"
     FROM teaching.market_events e JOIN teaching.market_cases r ON r.iss=e.iss AND r.id::text=e.target_id
     WHERE e.iss=$1 AND r.kind='ticket' ORDER BY e.created_at DESC,e.request_id DESC LIMIT 100`,[a.iss]);
    return {events:rows};
   }
   case 'ops-ticket-handlers':
   case 'ops-ticket-count':
   case 'ops-ticket-board':{
    if(!operates(a))fail(403,'需要工单受理权限。');
    if(input.action==='ops-ticket-handlers')return {handlers:await deskHandlers(c,a)};
    if(input.action==='ops-ticket-count')return (await c.query(`SELECT count(*)::int AS count FROM teaching.market_cases
     WHERE iss=$1 AND kind='ticket' AND status IN ('open','following') AND (form->>'resolved') IS DISTINCT FROM 'true'`,[a.iss])).rows[0];
    const {rows}=await c.query<Row>(`SELECT * FROM teaching.market_cases WHERE iss=$1 AND kind='ticket'
     ORDER BY created_at DESC,id OFFSET $2 LIMIT $3`,[a.iss,input.offset,limit+1]);
    return {items:rows.slice(0,limit).map(r=>privateItem(a,r,true)),more:rows.length>limit};
   }
   case 'ops-business':return business(c,a,input);
   case 'ops-visit':{
    const product=await svc.visible(c,a,input.productId,input.version);
    if(product.ownerId!==a.sub)await c.query(`INSERT INTO teaching.market_visits(iss,visit_id,product_id,version,source)
     VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[a.iss,input.visitId,product.id,product.version,input.source]);
    return {recorded:product.ownerId!==a.sub};
   }
   case 'ops-list':return list(c,a,input,svc);
   case 'ops-history':return history(c,a,input,svc);
   case 'ops-receipt':{
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['ops',a.iss,a.role,a.sub,input.lookup])]);
    const {rows:[previous]}=await c.query(`SELECT target_id AS "targetId",revision,state FROM teaching.market_events
     WHERE iss=$1 AND actor=$2 AND role=$3 AND request_id=$4`,[a.iss,a.sub,a.role,input.lookup]);
    if(!previous||!id.safeParse(previous.targetId).success)return {receipt:null};
    await caseAccess(c,a,previous.targetId,svc);
    return {receipt:previous};
   }
   case 'ops-origins':{
    if(!['教师端','学生端'].includes(a.role))return missing();
    if(!input.productId)return {works:(await c.query(`SELECT id,coalesce(data->>'title',id) AS title
     FROM teaching.community_publications WHERE iss=$1 AND owner=$2 ORDER BY seq DESC`,[a.iss,a.sub])).rows};
    return {reviews:(await c.query(`SELECT d.version,d.reason,v.name,v.description,d.created_at AS "updatedAt",v.spec->>'inputRate' AS price
     FROM teaching.market_decisions d JOIN teaching.market_versions v USING(iss,product_id,version)
     JOIN teaching.market_products p ON p.iss=d.iss AND p.id=d.product_id
     WHERE d.iss=$1 AND d.product_id=$2 AND p.owner_id=$3 AND p.owner_role=$4 AND d.action='reject'
      AND (d.version<p.version OR p.state<>'rejected') ORDER BY d.version DESC`,[a.iss,input.productId,a.sub,a.role])).rows};
   }
   case 'ops-visitors':{
    const {rows}=await c.query(`SELECT v.id,v.permissions,v.revision,v.updated_at AS "updatedAt",
     (SELECT note FROM teaching.market_events e WHERE e.iss=v.iss AND e.target_id=v.id AND e.revision=v.revision) AS reason
     FROM teaching.market_visitors v WHERE v.iss=$1 ORDER BY v.updated_at DESC,v.id OFFSET $2 LIMIT $3`,[a.iss,input.offset,limit+1]);
    return {visitors:rows.slice(0,limit),more:rows.length>limit};
   }
   case 'ops-health':{
    const {rows}=await c.query(`SELECT h.sampled_at AS "sampledAt",h.blocked,h.uncertain,h.delivery,h.overdue,
      e.note AS acknowledgement FROM teaching.market_health h LEFT JOIN teaching.market_events e
      ON e.iss=h.iss AND e.target_id='health:'||to_char(h.sampled_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      WHERE h.iss=$1 ORDER BY h.sampled_at DESC OFFSET $2 LIMIT $3`,[a.iss,input.offset,limit+1]);
    return {samples:rows.slice(0,limit),more:rows.length>limit};
   }
   default:return mutate(c,a,input,svc);
  }
 });
}

// Only an actual P3 terminal status completes the simulated order. No client
// supplied success flag and no path from this worker to a payment provider.
export async function recoverMarketOperations(pool:Pool,issuer:string){
 return inTransaction(pool,async c=>{
  const {rows}=await c.query<Row&{outcome:string}>(`SELECT r.*,t.status AS outcome
   FROM teaching.market_cases r JOIN teaching.conversation_tasks t ON t.iss=r.iss AND t.id=r.task_id
   WHERE r.iss=$1 AND r.kind='training' AND r.status='running' AND t.status IN ('completed','failed','revoked')
   ORDER BY r.updated_at,r.id LIMIT 100 FOR UPDATE OF r SKIP LOCKED`,[issuer]);
  for(const r of rows){
   const success=r.outcome==='completed',status=success?'delivered':'refunded';
   const lab=finishLabOrder(r.lab!,r.id,success);
   if(!reconcileLab(lab))fail(409,'实训订单账本不平。');
   await c.query(`UPDATE teaching.market_cases SET status=$3,lab=$4,updated_at=clock_timestamp(),revision=revision+1
     WHERE iss=$1 AND id=$2`,[issuer,r.id,status,lab]);
   await record(c,{iss:issuer,sub:'market-training',role:'system'},randomUUID(),digest([r.id,r.task_id,r.outcome]),
    'settle',event(r.id,r.revision+1,status));
  }
  const {rows:[sample]}=await c.query(`WITH tick AS (
    SELECT date_trunc('minute',now()) AS ts WHERE EXISTS(SELECT 1 FROM teaching.schools WHERE iss=$1)
    AND NOT EXISTS(SELECT 1 FROM teaching.market_health WHERE iss=$1 AND sampled_at=date_trunc('minute',now())))
   INSERT INTO teaching.market_health(iss,sampled_at,blocked,uncertain,delivery,overdue)
   SELECT $1,tick.ts,
   (SELECT count(*) FROM teaching.conversation_tasks t JOIN teaching.market_calls x ON t.id=x.task_id
     WHERE t.iss=$1 AND t.status IN ('queued','running') AND t.created_at<tick.ts-interval '5 minutes'),
   (SELECT count(*) FROM teaching.conversation_tasks t JOIN teaching.market_calls x ON t.id=x.task_id
     WHERE t.iss=$1 AND t.status='uncertain'),
   (SELECT count(*) FROM teaching.market_deliveries d WHERE d.iss=$1 AND d.delivered_at IS NULL
     AND NOT EXISTS(SELECT FROM teaching.market_products p WHERE p.iss=d.iss AND p.id=d.product_id AND p.revision>d.revision)
     AND (attempts>=3 OR due_at<tick.ts-interval '5 minutes')),
   (SELECT count(*) FROM teaching.market_cases WHERE iss=$1 AND status IN ('pending','open','following','running') AND updated_at<tick.ts-interval '24 hours')
    FROM tick ON CONFLICT DO NOTHING RETURNING blocked,uncertain,delivery,overdue`,[issuer]);
  await c.query(`DELETE FROM teaching.market_visitor_sessions WHERE iss=$1 AND expires_at<=clock_timestamp()`,[issuer]);
  return {settled:rows.length,sample,alerts:sample?sample.blocked+sample.uncertain+sample.delivery+sample.overdue:0};
 });
}
