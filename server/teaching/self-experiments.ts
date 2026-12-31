import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {selfSnapshot,type SelfInput,type SelfReceipt,type SelfSnapshot,type OpenProject} from '../../shared/self-experiment-api.ts';
import {fail,experimentAdmin,type Actor} from './context.ts';
import {inTransaction,lockSchool} from './db.ts';
import {digest} from './digest.ts';

type Project=SelfSnapshot['projects'][number];
type Run=SelfSnapshot['runs'][number];
const stale=()=>fail(409,'项目或练习已更新，请重新打开后核对。');
const eligible=`a.enabled AND (i.account_id IS NULL OR (i.active AND a.directory_current))
 AND NOT EXISTS (SELECT FROM teaching.school_holds h WHERE h.iss=a.iss AND h.target=a.id AND h.active)`;
const identities=`teaching.accounts a LEFT JOIN teaching.school_identities i ON i.iss=a.iss AND i.account_id=a.id`;
async function authorize(c:PoolClient,a:Actor){
 await lockSchool(c,a);
 const admin=experimentAdmin(a);
 if(a.role==='管理端'&&!admin)fail(403,'没有实验管理权限。');
 const result=await c.query(`SELECT 1 FROM ${identities} WHERE a.iss=$1 AND a.id=$2 AND ${eligible}
  AND (NOT $3 OR i.account_id IS NULL OR ARRAY['experiments:manage','experiments:finalize'] <@ i.permissions)`,
  [a.iss,a.sub,admin]);
 if(!result.rowCount)fail(403,'学校实验授权已失效。');
 return admin;
}

export async function readSelf(pool:Pool,a:Actor){
 return inTransaction(pool,async c=>{
  await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  const admin=await authorize(c,a);
  const {rows:projects}=await c.query<Project>(`
   WITH current AS (SELECT DISTINCT ON (id) * FROM teaching.open_projects WHERE iss=$1 ORDER BY id,revision DESC)
   SELECT p.id,p.revision,p.content AS project,
    (SELECT count(*)::int FROM teaching.open_runs WHERE iss=p.iss AND project_id=p.id) AS used,
    CASE WHEN $2 THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
     'project',v.content,'version',v.revision,'publishedAt',v.created_at) ORDER BY v.revision)
     FROM teaching.open_projects v WHERE v.iss=p.iss AND v.id=p.id AND v.content->>'lifecycle'='已发布'),'[]')
     ELSE '[]' END AS versions
   FROM current p WHERE p.content->>'lifecycle'<>'已删除' AND ($2 OR p.content->>'lifecycle'='已发布')
   ORDER BY p.created_at DESC,p.id`,[a.iss,admin]);
  const {rows}=await c.query<{project:OpenProject;run:Run;name:string}>(`
   SELECT p.content AS project,a.name,jsonb_build_object('id',r.id,'studentId',r.participant,'revision',r.revision,
    'participantRole',r.role,'templateId',r.project_id,'status',r.status,'result',r.result,'reviews',r.reviews,
    'startedAt',r.started_at,'updatedAt',r.updated_at) AS run
   FROM teaching.open_runs r JOIN teaching.open_projects p ON p.iss=r.iss AND p.id=r.project_id AND p.revision=r.project_revision
   JOIN (${identities}) ON a.iss=r.iss AND a.id=r.participant AND a.role=r.role
   WHERE r.iss=$1 AND (CASE WHEN $2 THEN r.status='待平台终验' ELSE r.participant=$3 AND r.role=$4 END)
   ORDER BY r.updated_at DESC,r.id`,[a.iss,admin,a.sub,a.role]);
  const iso=(time:string)=>new Date(time).toISOString();
  return selfSnapshot.parse({
   projects:projects.map(p=>({...p,versions:p.versions.map(v=>({...v,publishedAt:iso(v.publishedAt)}))})),
   runs:rows.map(({project:{title,references,guide,acceptance,openRewardPoints},name,run})=>({
    ...run,title,references,guide,acceptance,rewardPoints:openRewardPoints,participantName:name,
    startedAt:iso(run.startedAt),updatedAt:iso(run.updatedAt),
   })),
  });
 });
}

async function projectCommand(c:PoolClient,a:Actor,input:Extract<SelfInput,{kind:'project'|'claim'}>){
 const id=input.id??randomUUID(),revision=input.expectedRevision+1;
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['open-project',a.iss,id])]);
 const {rows:[current]}=await c.query<{revision:number;content:OpenProject;used:number}>(`
  SELECT revision,content,(SELECT count(*)::int FROM teaching.open_runs WHERE iss=$1 AND project_id=$2) AS used
  FROM teaching.open_projects WHERE iss=$1 AND id=$2 ORDER BY revision DESC LIMIT 1`,[a.iss,id]);
 if(!!input.id!==!!current||input.expectedRevision!==(current?.revision??0))return stale();
 const prior=current?.content.lifecycle;
 if(input.kind==='project'){
  const {project}=input,next=project.lifecycle;
  if(prior==='已删除'||prior==='已归档'&&next!=='已下架'||
   next==='已删除'&&prior!=='草稿'||next==='已归档'&&prior!=='已下架'||
   next==='草稿'&&prior&&prior!=='草稿'||!prior&&next!=='已发布'&&next!=='草稿')return stale();
  if(project.openClaimLimit&&project.openClaimLimit<(current?.used??0))fail(409,'名额不能少于已领取人数。');
  await c.query('INSERT INTO teaching.open_projects (iss,id,revision,editor,content) VALUES ($1,$2,$3,$4,$5)',
   [a.iss,id,revision,a.sub,project]);
  return {id,revision};
 }
 if(prior!=='已发布')return stale();
 if(current.content.openClaimLimit&&current.used>=current.content.openClaimLimit)fail(409,'名额已满。');
 const run=randomUUID();
 const added=await c.query(`INSERT INTO teaching.open_runs (iss,id,project_id,project_revision,participant,role)
  VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (iss,project_id,participant) DO NOTHING`,[a.iss,run,id,current.revision,a.sub,a.role]);
 if(!added.rowCount)fail(409,'已领取过该项目。');
 return {id:run,revision:1};
}

async function runCommand(c:PoolClient,a:Actor,input:Exclude<SelfInput,{kind:'project'|'claim'}>){
 const {id}=input;
 const {rows:[run]}=await c.query<Pick<Run,'status'|'result'|'reviews'|'revision'>&{participant:string;role:string;content:OpenProject}>(`
  SELECT r.*,p.content FROM teaching.open_runs r JOIN teaching.open_projects p
   ON p.iss=r.iss AND p.id=r.project_id AND p.revision=r.project_revision
  WHERE r.iss=$1 AND r.id=$2 AND ($3 OR r.participant=$4 AND r.role=$5) FOR UPDATE OF r`,
  [a.iss,id,input.kind==='review',a.sub,a.role]);
 if(!run)fail(404,'练习记录不存在。');
 if(run.revision!==input.expectedRevision)return stale();
 let {status,result}=run;
 const {reviews,content:{openRewardPoints:points}}=run;
 if(input.kind==='review'){
  if(status!=='待平台终验'||!points||run.participant===a.sub)return stale();
  if(!(await c.query(`SELECT 1 FROM ${identities} WHERE a.iss=$1 AND a.id=$2 AND a.role=$3 AND ${eligible}`,
   [a.iss,run.participant,run.role])).rowCount)fail(409,'参与人的学校授权已失效。');
  const {passed,feedback}=input;
  status=passed?'已完成':'需补充';
  reviews.push({reviewerId:a.sub,passed,feedback,time:new Date().toISOString()});
  if(passed)await c.query(`INSERT INTO teaching.experiment_rewards (id,iss,self_run_id,recipient_id,points)
   VALUES ($1,$2,$3,$4,$5)`,['exp-self-reward:'+id,a.iss,id,run.participant,points]);
 }else if(input.kind==='discard'){
  if(status!=='进行中'||reviews.length)return stale();
  status='已放弃';
 }else{
  if(status!=='进行中'&&status!=='需补充')return stale();
  result=input.result;
  if(input.complete&&!result)fail(400,'请填写练习记录。');
  if(input.complete)status=points?'待平台终验':'已完成';
 }
 await c.query(`UPDATE teaching.open_runs SET revision=revision+1,status=$3,result=$4,reviews=$5,
  updated_at=statement_timestamp() WHERE iss=$1 AND id=$2`,[a.iss,id,status,result,JSON.stringify(reviews)]);
 return {id,revision:run.revision+1};
}

export async function writeSelf(pool:Pool,a:Actor,requestId:string,input:SelfInput):Promise<SelfReceipt>{
 return inTransaction(pool,async c=>{
  const admin=await authorize(c,a);
  if(admin!==(input.kind==='project'||input.kind==='review'))fail(403,'没有此项实验操作权限。');
  const keys=[a.iss,a.sub,a.role,requestId],hash=digest(input);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['open-request',...keys])]);
  const {rows:[receipt]}=await c.query<{digest:string;target_id:string;revision:number}>(`
   SELECT digest,target_id,revision FROM teaching.open_receipts WHERE iss=$1 AND actor=$2 AND role=$3 AND request_id=$4`,keys);
  if(receipt){
   if(receipt.digest!==hash)fail(409,'操作编号已被使用。');
   return {requestId,id:receipt.target_id,revision:receipt.revision};
  }
  const {id,revision}=input.kind==='project'||input.kind==='claim'?await projectCommand(c,a,input):await runCommand(c,a,input);
  await c.query(`INSERT INTO teaching.open_receipts (iss,actor,role,request_id,digest,target_id,revision)
   VALUES ($1,$2,$3,$4,$5,$6,$7)`,[...keys,hash,id,revision]);
  return {requestId,id,revision};
 });
}
