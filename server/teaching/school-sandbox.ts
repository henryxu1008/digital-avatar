import type {Pool,PoolClient} from 'pg';
import type {Actor} from './context.ts';
import {fail} from './context.ts';
import {inTransaction,lockSchool,lockCapability} from './db.ts';
import {digest} from './digest.ts';
import {createHash} from 'node:crypto';
import {parseExecutionSnapshot,executionBackends,type ExecutionReceipt} from '../../shared/execution-snapshot.ts';

export type SandboxChannel={id:string;accepts:(actor:Actor)=>boolean;request:(actor:Actor,path:string,method:string,body?:unknown,key?:string)=>Promise<Response>};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const paths=/^(snapshot|history|tasks|files|admin\/(state|config)|tasks\/[\w-]{1,100}\/cancel|files\/[\w-]{1,100}(?:\/(?:request|approve|revoke|trash|restore|renew))?)$/;
async function grant(c:PoolClient,a:Actor){
 if(a.role==='管理端')await lockCapability(c,a,'sandbox:manage');else await lockSchool(c,a);
 const {rows:[allowed]}=await c.query(`SELECT 1 FROM teaching.accounts a LEFT JOIN teaching.school_identities i ON i.iss=a.iss AND i.account_id=a.id
 WHERE a.iss=$1 AND a.id=$2 AND (i.account_id IS NULL OR (i.active AND a.directory_current))
 AND NOT EXISTS(SELECT FROM teaching.school_holds h WHERE h.iss=a.iss AND h.active AND h.target IN ('',a.id))`,[a.iss,a.sub]);
 if(!allowed)fail(403,'校园执行授权已撤回。');
}
const missing=()=>fail(503,'学校尚未绑定可验证的隔离执行服务，未执行。');
const ok=(value:unknown)=>Response.json(value, {headers:{'Cache-Control':'no-store'}});
async function checked(r:Response){
 if(!r.ok)fail([400,403,404,409,413,429].includes(r.status)?r.status:503,'执行服务拒绝请求或记录暂不可用。');
 return r;
}
export async function schoolSandbox(pool:Pool,a:Actor,url:URL,method:string,raw:Request,channel?:SandboxChannel){
 const path=url.pathname.split('/school-sandbox/')[1]??'';
 if(!paths.test(path)||!['POST','GET'].includes(method))return fail(404,'执行接口不存在。');
 const admin=a.role==='管理端';
 if(path.startsWith('admin/')&&!admin)return fail(403,'需要沙盒管理授权。');
 const params=url.searchParams;
 if([...params].some(([k,v])=>path!=='files'||!(k==='before'&&/^[1-9]\d{0,15}$/.test(v)||k==='id'&&uuid.test(v)))||[...params].length>1)return fail(400,'无效的文件查询。');
 if(method==='GET'&&!['snapshot','history','files','admin/state'].includes(path)&&!/^files\/[\w-]+$/.test(path)||
   method==='POST'&&!['tasks','admin/config'].includes(path)&&!/^tasks\/[\w-]+\/cancel$|^files\/[\w-]+\/[a-z]+$/.test(path))
  return fail(405,'不支持此操作。');
 const body=method==='POST'?await raw.json().catch(()=>fail(400,'请提交 JSON。')):undefined;
 const key=raw.headers.get('Idempotency-Key');
 if(path==='tasks'&&(!key||!uuid.test(key)))return fail(400,'缺少稳定的请求编号。');
 const registry=channel;
 if(!registry||!registry.accepts(a)){await inTransaction(pool,c=>grant(c,a));return missing()}
 const channelId=registry.id,own=[a.iss,a.sub,a.role,channelId],admitting=path==='tasks',hash=admitting?digest(body):'';
 // SQLite worker records alone never confer school ownership. Only admitted tasks are projected.
 if(admitting&&(!body||typeof body!=='object'||Array.isArray(body)||!executionBackends.includes(body.backend)||
  typeof body.script!=='string'||!body.script.trim()||body.script.length>20000||body.experimentRunId!==undefined||
  body.parameters!==undefined&&(typeof body.parameters!=='object'||!body.parameters||Array.isArray(body.parameters)||JSON.stringify(body.parameters).length>8000)||
  (body.workspace==='持久工作区'?!uuid.test(body.sourceFileId)||!/^[a-f0-9]{64}$/.test(body.sourceDigest):
   body.workspace!=='临时实例'||body.sourceFileId!==undefined||body.sourceDigest!==undefined)))return fail(400,'执行参数无效。');
 const admission=admitting&&await inTransaction(pool,async c=>{
  await grant(c,a);
  if(body.sourceFileId){
   const known=await c.query(`SELECT 1 FROM teaching.school_execution_requests WHERE iss=$1 AND actor=$2 AND role=$3 AND worker=$4
    AND receipt->'files' @> $5::jsonb LIMIT 1`,[...own,JSON.stringify([{id:body.sourceFileId,sha256:body.sourceDigest}])]);
   if(!known.rowCount)fail(404,'输入文件未获学校授权。');
  }
  const {rows}=await c.query(`INSERT INTO teaching.school_execution_requests(iss,actor,role,worker,request_id,digest)
   VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING worker_nonce`,[...own,key,hash]);
  if(rows.length)return {fresh:true,nonce:rows[0].worker_nonce as string};
  const prior=await c.query('SELECT digest,worker_nonce,retryable FROM teaching.school_execution_requests WHERE iss=$1 AND actor=$2 AND role=$3 AND worker=$4 AND request_id=$5 FOR UPDATE',[...own,key]);
  if(prior.rows[0]?.digest!==hash)return fail(409,'原请求或执行服务已变更。');
  if(prior.rows[0].retryable){
   await c.query('UPDATE teaching.school_execution_requests SET retryable=false WHERE iss=$1 AND actor=$2 AND role=$3 AND worker=$4 AND request_id=$5',[...own,key]);
   return {fresh:true,nonce:prior.rows[0].worker_nonce as string};
  }
  return {fresh:false,nonce:prior.rows[0].worker_nonce as string};
 });
 return inTransaction(pool,async c=>{
  await grant(c,a);
  // Binding is immutable for this process; the worker also verifies its site on every request.
  const schools=async(ids:string[],includeOthers=false,fileId?:string)=> (await c.query<{task_id:string;actor:string;receipt:ExecutionReceipt}>(`SELECT task_id,actor,CASE WHEN actor=$4 THEN receipt ELSE receipt - 'logs' - 'error' END AS receipt FROM teaching.school_execution_requests
   WHERE iss=$1 AND worker=$2 AND task_id IS NOT NULL AND ($3::boolean OR (actor=$4 AND role=$5))
   AND (task_id=ANY($6::uuid[]) OR ($7::text IS NOT NULL AND receipt->'files' @> jsonb_build_array(jsonb_build_object('id',$7::text))))`,[a.iss,channelId,includeOthers&&admin,a.sub,a.role,ids.filter(id=>uuid.test(id)),fileId??null])).rows;
  const recheck=()=>grant(c,a);
  const send=async(p:string,m:string,b?:unknown,k?:string)=>checked(await registry.request(a,p,m,b,k));
  if(path==='history'){
   const rows=await c.query(`SELECT receipt FROM teaching.school_execution_requests WHERE iss=$1 AND actor=$2 AND role=$3 AND worker=$4 AND receipt ? 'finishedAt'
    ORDER BY created_at DESC LIMIT 100`,own);
   await recheck();return ok({principalId:a.sub,mode:'history',backends:[],receipts:rows.rows.map(row=>row.receipt)});
  }
  if(path==='tasks'||path==='snapshot'||/^tasks\//.test(path)){
   if(/^tasks\//.test(path)&&!(await schools([path.split('/')[1]],true)).length)return fail(404,'任务未获学校授权。');
   if(admitting&&body&&typeof body==='object'&&'sourceFileId' in body){
    const source=body.sourceFileId;
    if(!(await schools([],false,source)).length)return fail(404,'输入文件未获学校授权。');
   }
   // A lost response never causes another execution, even if the worker DB changed.
   const recoverHistory=async()=>{
    const {rows}=await c.query<{receipt:ExecutionReceipt}>(`SELECT receipt FROM teaching.school_execution_requests
     WHERE iss=$1 AND actor=$2 AND role=$3 AND worker=$4 AND receipt ? 'finishedAt' ORDER BY created_at DESC LIMIT 100`,own);
    if(!rows.length)return missing();
    await recheck();return ok({principalId:a.sub,backends:[],mode:'history',receipts:rows.map(x=>({...x.receipt,files:[]}))});
   };
   let rawResponse:Response;
   try{rawResponse=admission&&!admission.fresh?await registry.request(a,'tasks/by-request/'+admission.nonce,'GET'):
    await registry.request(a,path,method,body,admission?admission.nonce:undefined)}
   catch{if(path==='snapshot')return recoverHistory();return fail(503,'执行服务未返回可核验回执。')}
   if(path==='snapshot'&&rawResponse.status>=500)return recoverHistory();
   if(admission&&!admission.fresh&&rawResponse.status===404)fail(503,'尚无可核验的原任务回执；本次未重新执行。');
   if(admission&&admission.fresh&&[400,403,429].includes(rawResponse.status)){
    // These statuses from the trusted execution store are emitted before dispatch.
    // A transport error/5xx/unknown never grants permission for another submission.
    await c.query('UPDATE teaching.school_execution_requests SET retryable=true WHERE iss=$1 AND actor=$2 AND role=$3 AND worker=$4 AND request_id=$5 AND task_id IS NULL',[...own,key]);
    return Response.json({error:'执行服务已明确拒绝，任务未启动。'},{status:rawResponse.status,headers:{'Cache-Control':'no-store'}});
   }
   const r=await checked(rawResponse);
   const snap=parseExecutionSnapshot(await r.json(),a.sub);
   if(admitting){
    const task=snap.receipts.find(x=>x.id===snap.submittedTaskId);
    if(!task||!uuid.test(task.id)||!body||task.backend!==body.backend||task.workspace!==body.workspace||
      task.sourceFileId!==body.sourceFileId||task.sourceDigest!==body.sourceDigest)fail(503,'未收到与提交匹配的执行回执。');
    const updated=await c.query(`UPDATE teaching.school_execution_requests SET task_id=$6,receipt=CASE WHEN receipt ? 'finishedAt' THEN receipt ELSE $7::jsonb END WHERE iss=$1 AND actor=$2 AND role=$3 AND worker=$4
     AND request_id=$5 AND (task_id IS NULL OR task_id=$6)`,[...own,key,task!.id,task]);
    if(updated.rowCount!==1)fail(409,'执行回执冲突。');
   }
   const schoolRows=await schools([...snap.receipts.map(t=>t.id),...(snap.ownedFiles??[]).map(f=>f.taskId)]),known=new Set(schoolRows.map(r=>r.task_id));
   const receipts=snap.receipts.filter(t=>known.has(t.id));
   if(receipts.length)await c.query(`UPDATE teaching.school_execution_requests s SET receipt=v.value FROM jsonb_array_elements($5::jsonb) v
    WHERE iss=$1 AND actor=$2 AND role=$3 AND worker=$4 AND s.task_id::text=v.value->>'id'
    AND s.receipt IS DISTINCT FROM v.value AND NOT(s.receipt ? 'finishedAt')`,[...own,JSON.stringify(receipts)]);
   await recheck();
   // Show historical school receipts when the worker no longer lists a task. Never
   // advertise archived file metadata as downloadable or pretend a stale active job is live.
   if(receipts.length<100){
    const archived=await c.query<{receipt:ExecutionReceipt}>(`SELECT receipt FROM teaching.school_execution_requests WHERE iss=$1 AND actor=$2 AND role=$3 AND worker=$4
     AND receipt ? 'finishedAt' AND NOT(task_id=ANY($5::uuid[])) ORDER BY created_at DESC LIMIT $6`,[...own,receipts.map(t=>t.id),100-receipts.length]);
    for(const row of archived.rows)receipts.push({...row.receipt,files:[]});
   }
   return ok({...snap,receipts,ownedFiles:snap.ownedFiles?.filter(f=>known.has(f.taskId)),requests:snap.requests?.filter(f=>receipts.some(t=>t.files.some(x=>x.id===f.fileId)))});
  }
  if(path==='admin/state'){
   const data=await (await send(path,'GET')).json();
   if(data.principalId!==a.sub)fail(403,'执行身份不匹配。');
   // The explicit operator binding authorizes this administrator's site-wide policy.
   // No old task, owner or file is silently adopted from a pre-cutover SQLite database.
   const known=await schools([...data.tasks.map((t:{id:string})=>t.id),...data.files.map((f:{taskId:string})=>f.taskId)],true),ids=new Set(known.map(t=>t.task_id));
   data.tasks=data.tasks.filter((t:{id:string;owner:string})=>known.some(r=>r.task_id===t.id&&r.actor===t.owner));
   data.files=data.files.filter((f:{taskId:string;owner:string})=>known.some(r=>r.task_id===f.taskId&&r.actor===f.owner));
   const assets=new Set(data.files.map((f:{id:string})=>f.id));
   data.history=data.history.filter((h:{target:string})=>ids.has(h.target)||assets.has(h.target));
   // This view covers only school-admitted tasks; don't present the worker's historical aggregates.
   const buckets=new Map<string,{hour:string;backend:string;n:number;done:number}>();
   for(const {receipt:t} of known){
    const time=Date.parse(t.createdAt);if(!Number.isFinite(time)||time<data.time-30*86400000)continue;
    const hour=new Date(Math.floor(time/3600000)*3600000).toISOString().slice(0,19)+'Z',key=hour+'/'+t.backend;
    const bucket=buckets.get(key)??{hour,backend:t.backend,n:0,done:0};bucket.n++;if(t.status==='已完成')bucket.done++;buckets.set(key,bucket);
   }
   data.trend=[...buckets.values()];data.running=data.tasks.filter((t:{finishedAt?:string})=>!t.finishedAt).length;
   data.storage=data.files.reduce((n:number,f:{size:number})=>n+f.size,0);
   data.liveCount=data.files.filter((f:{trashed:number|null;expires:number})=>f.trashed===null&&f.expires>data.time).length;
   await recheck();return ok(data);
  }
  if(path==='files'){
   const page=await (await send(path+url.search,'GET')).json(),known=new Set((await schools(page.ownedFiles?.map((f:{taskId:string})=>f.taskId)??[])).map(r=>r.task_id));
   if(page.principalId!==a.sub||!Array.isArray(page.ownedFiles))fail(403,'文件身份不匹配。');
   await recheck();return ok({...page,ownedFiles:page.ownedFiles.filter((f:{taskId:string;owner:string})=>known.has(f.taskId)&&f.owner===a.sub)});
  }
  let artifact:ExecutionReceipt['files'][number]|undefined;
  if(path.startsWith('files/')){
   const id=path.split('/')[1];
   artifact=(await schools([],true,id)).flatMap(t=>t.receipt.files).find(f=>f.id===id);
   if(!artifact)fail(404,'未找到已登记的产物。');
   if(path.endsWith('/approve')){
    const target=body?.actor;
    if(typeof target!=='string'||!registry.accepts({...a,sub:target,role:'管理端'}))fail(403,'审批对象未绑定学校管理员身份。');
    const {rowCount}=await c.query(`SELECT 1 FROM teaching.accounts a LEFT JOIN teaching.school_identities i ON i.iss=a.iss AND i.account_id=a.id
     WHERE a.iss=$1 AND a.id=$2 AND a.role='管理端' AND a.enabled AND (i.account_id IS NULL OR (a.directory_current AND i.active AND 'sandbox:manage'=ANY(i.permissions)))
     AND NOT EXISTS(SELECT FROM teaching.school_holds h WHERE h.iss=a.iss AND h.active AND h.target IN ('',a.id))`,[a.iss,target]);
    if(!rowCount)fail(403,'审批对象无当前学校沙盒权限。');
   }
  }
  const r=await send(path,method,body);
  // Consume bounded worker bytes before releasing the authorization transaction. Never forward worker headers blindly.
  const bytes=await r.arrayBuffer();if(bytes.byteLength>25*1024*1024)return fail(413,'产物过大。');
  if(method==='GET'&&(!artifact||bytes.byteLength!==artifact.size||createHash('sha256').update(new Uint8Array(bytes)).digest('hex')!==artifact.sha256))
   fail(503,'产物大小或摘要与学校回执不符。');
  await recheck();
  return new Response(bytes,{status:r.status,headers:{'content-type':method==='GET'?'application/octet-stream':'application/json',
   'content-length':String(bytes.byteLength),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 });
}
