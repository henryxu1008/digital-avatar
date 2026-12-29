import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {fail} from './context.ts';
import {inTransaction,snapshot} from './db.ts';

const account=z.string().regex(/^[-A-Za-z0-9_.:]{1,128}$/);
const ticket=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/);
const code=z.string().regex(/^[a-z][a-z0-9_.:-]{0,63}$/);
const event=z.strictObject({
 action:code,accountId:account.optional(),revision:z.int().positive().max(2147483647).optional(),
 ticket:ticket.optional(),count:z.int().nonnegative().max(2147483647).optional(),
 changes:z.array(code).max(64).optional()
});
export type SchoolAuditEvent=z.infer<typeof event>;

// Only pass the client from the transaction making the change. Keep database
// roles and timestamps server-owned. Do not bind entire source account objects.
export async function auditSchoolBatch(client:PoolClient,iss:string,events:SchoolAuditEvent[]){
 for(let i=0;i<events.length;i+=1000){
  const safe=z.array(event).safeParse(events.slice(i,i+1000));
  if(!safe.success)fail(400,'学校审计字段无效。');
  await client.query(`INSERT INTO teaching.school_audit (iss,action,account_id,revision,ticket,affected_count,changes)
   SELECT $1,e.action,e."accountId",e.revision,e.ticket,e.count,coalesce(e.changes,'{}'::text[])
   FROM jsonb_to_recordset($2::jsonb) AS e(action text,"accountId" text,revision integer,
    ticket text,count integer,changes text[])`,[iss,JSON.stringify(safe.data)]);
 }
}

export async function auditSchool(client:PoolClient,iss:string,entry:SchoolAuditEvent){
 await auditSchoolBatch(client,iss,[entry]);
}

const transition=z.strictObject({
 scope:z.enum(['account','school']),accountId:account.optional(),
 action:z.enum(['suspend','resume']),ticket,expectedTicket:ticket.optional()
}).refine(s=>(s.scope==='account')===(s.accountId!==undefined)&&
             (s.action==='resume')===(s.expectedTicket!==undefined));

export async function controlSchool(pool:Pool,iss:string,input:unknown){
 const parsed=transition.safeParse(input);
 if(!parsed.success)fail(400,'应急操作、范围或工单编号无效。');
 const command=parsed.data;
 return inTransaction(pool,async client=>{
  const result=await client.query<{result:{active:boolean;changed:boolean;revoked:number}}>(
   'SELECT teaching.control_school($1,$2,$3,$4,$5) AS result',
   [iss,command.accountId??null,command.action==='suspend',command.ticket,command.expectedTicket??null]
  ).catch(error=>{
   if(error.code==='P0002')fail(404,'应急操作目标不存在。');
   if(error.code==='55000'||error.code==='23505')fail(409,'应急状态或工单已变更，请核对当前记录。');
   if(error.code==='42501')fail(403,'需要独立应急操作授权。');
   throw error;
  });
  return result.rows[0].result;
 });
}

const limit=z.int().min(1).max(200).default(50);
const query=z.strictObject({limit,before:z.string().regex(/^[1-9][0-9]{0,18}$/)
 .refine(s=>BigInt(s)<=9223372036854775807n).optional(),accountId:account.optional()});
const holds=z.strictObject({limit,after:z.union([account,z.literal('')]).optional()});

export async function readSchoolAudit(pool:Pool,iss:string,options:z.input<typeof query>={}){
 const parsed=query.safeParse(options);
 if(!parsed.success)fail(400,'审计查询条件无效。');
 const {limit,before,accountId}=parsed.data;
 return snapshot(pool,async client=>{
  const {rows}=await client.query(`SELECT event_id AS id,occurred_at AS "occurredAt",actor,action,
    account_id AS "accountId",revision,ticket,affected_count AS count,changes
   FROM teaching.school_audit WHERE iss=$1 AND ($2::bigint IS NULL OR event_id<$2)
    AND ($3::text IS NULL OR account_id=$3) ORDER BY event_id DESC LIMIT $4`,
   [iss,before??null,accountId??null,limit+1]);
  return {items:rows.slice(0,limit),before:rows.length>limit?rows[limit-1].id:null};
 });
}

export async function readSchoolHolds(pool:Pool,iss:string,options:z.input<typeof holds>={}){
 const parsed=holds.safeParse(options);
 if(!parsed.success)fail(400,'停用查询条件无效。');
 const {limit,after}=parsed.data;
 return snapshot(pool,async client=>{
  const {rows}=await client.query(`SELECT CASE WHEN target='' THEN 'school' ELSE 'account' END AS scope,
    nullif(target,'') AS "accountId",ticket,changed_at AS "changedAt"
   FROM teaching.school_holds WHERE iss=$1 AND active AND ($2::text IS NULL OR target COLLATE "C">$2)
   ORDER BY target COLLATE "C" LIMIT $3`,[iss,after??null,limit+1]);
  return {items:rows.slice(0,limit),after:rows.length>limit?(rows[limit-1].accountId??''):null};
 });
}
