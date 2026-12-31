import type {Pool,PoolClient} from 'pg';
import {inTransaction,lockSchool} from './db.ts';
import {creditAdmin,fail,type Actor} from './context.ts';

// A finance operator needs display labels, not directory profiles, login
// identifiers, visitor contacts or any credential material.
const directory=`
 SELECT a.id,a.name,a.role FROM teaching.accounts a JOIN teaching.school_identities i
  ON i.iss=a.iss AND i.account_id=a.id
 WHERE a.iss=$1 AND i.active AND a.enabled AND a.role IN ('教师端','学生端')
  AND NOT EXISTS (SELECT 1 FROM teaching.school_holds h WHERE h.iss=a.iss AND h.active AND h.target=a.id)
 UNION ALL SELECT id,id AS name,'访客端' AS role FROM teaching.market_visitors
  WHERE iss=$1 AND 'browse'=ANY(permissions)`;

export function creditScope<T>(pool:Pool,actor:Actor,body:{accountId?:string;ids?:string[];action?:string;role?:string},
 apply:(client:PoolClient)=>Promise<T>){
 return inTransaction(pool,async client=>{
  await lockSchool(client,actor);
  if(actor.role==='管理端'){
   if(!creditAdmin(actor))fail(403,'没有积分管理权限。');
   const ids=body.action==='ledger'||body.action==='initialize'?[body.accountId]:
    ['balances','grant'].includes(body.action??'')?body.ids:undefined;
   if(ids!==undefined){
    if(!Array.isArray(ids)||ids.length>1000||ids.some(id=>typeof id!=='string'))fail(400,'账户列表无效。');
    const matches=await client.query(`SELECT id FROM (${directory}) d WHERE id=ANY($2::text[])
     AND ($3::text IS NULL OR role=$3)`,[actor.iss,ids,body.action==='grant'?body.role??null:null]);
    if(matches.rowCount!==new Set(ids).size)fail(403,'账户已停用或不在当前学校积分管理范围内。');
   }
  }
  return apply(client);
 });
}

export async function creditDirectory(client:PoolClient,actor:Actor,body:{page:number;role:string;term:string;allocation?:boolean}){
 if(!creditAdmin(actor))fail(403,'没有积分管理权限。');
 const {page,role,term}=body;
 if(!Number.isInteger(page)||page<1||page>10000000||!['','教师端','学生端','访客端'].includes(role)
    ||typeof term!=='string'||term.length>256)fail(400,'账户查询条件无效。');
 const size=body.allocation?250:15;
 const {rows:[result]}=await client.query(`WITH directory AS (${directory}), matches AS (
   SELECT * FROM directory WHERE ($2='' OR role=$2) AND ($3='' OR strpos(lower(id||' '||name),lower($3))>0)
  ), counts AS (SELECT count(*)::int total FROM matches)
  SELECT (SELECT count(*)::int FROM directory) accounts,total,
   coalesce((SELECT json_agg(r ORDER BY id) FROM (
    SELECT id,role,name,0 AS balance FROM matches ORDER BY id LIMIT $4
    OFFSET (SELECT LEAST($5::int,GREATEST(0,(total-1)/$4))*$4 FROM counts)
   ) r),'[]'::json) rows FROM counts`,[actor.iss,role,term.trim(),size,page-1]);
 const pages=Math.max(1,Math.ceil(result.total/size));
 if(body.allocation&&result.rows.length){
  const members=await client.query(`
   SELECT DISTINCT k.id,k.name,m.account_id AS account FROM teaching.classes k
   JOIN (SELECT iss,class_id,account_id FROM teaching.class_members
    UNION ALL SELECT c.iss,c.class_id,t.teacher_id FROM teaching.courses c
     JOIN teaching.course_teachers t USING(iss,course_id) WHERE c.linked AND c.phase='进行中'
   ) m ON m.iss=k.iss AND m.class_id=k.id
   WHERE k.iss=$1 AND m.account_id=ANY($2::text[])`,[actor.iss,result.rows.map((a:{id:string})=>a.id)]);
  result.members=members.rows;
 }
 return {...result,balance:0,current:Math.min(pages,page),pages};
}

// Read a frozen audit. The runtime must not rerun reconciliation, unfreeze
// accounts, or rewrite a balance in response to a manual review.
export async function latestDifferences(client:PoolClient,actor:Actor){
 if(!creditAdmin(actor))fail(403,'没有积分核查权限。');
 const {rows:[audit]}=await client.query(`SELECT run_id,ok,report->'wallet'->'accounts' accounts
  FROM teaching.wallet_audits WHERE iss=$1 ORDER BY created_at DESC LIMIT 1`,[actor.iss]);
 if(!audit||!Array.isArray(audit.accounts))fail(409,'尚无正式核账结果，不能据此判断账本一致。');
 const differences=audit.accounts.filter((a:{unexplainedUnits:number})=>a.unexplainedUnits!==0);
 if(!audit.ok&&!differences.length)fail(409,'最新核账有待核对的非余额异常，请核对正式核账报告。');
 return {run:audit.run_id,differences};
}
