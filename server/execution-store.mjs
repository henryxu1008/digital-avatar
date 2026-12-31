import {DatabaseSync} from 'node:sqlite';
import {jsonBody} from './http-body.mjs';
import {mkdirSync,lstatSync} from 'node:fs';
import {executionBinding,checkSQLite} from './pilot-isolation.mjs';
import {dirname} from 'node:path';
import {randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {types} from './execution-output.mjs';
import {executionCatalog,validExecutionId as validId} from './deployment-config.mjs';

const day=86400000,mb=1048576;
const hash=value=>createHash('sha256').update(value).digest();
const integer=(n,max)=>Number.isInteger(n)&&n>=1&&n<=max;
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const initial={quota:100,parallel:2,days:7,space:128,max:4,extensions:[...types.keys()]};
const selector='id,taskId,owner,name,size,mime,sha256,expires,trashed';
const taskColumns='id,owner,backend,createdAt,finishedAt,status,error';
function open(filename,now,tag){
 if(tag){
  const info=lstatSync(filename,{throwIfNoEntry:false});
  if(!info?.isFile()||info.nlink!==1)throw Error('试点 SKILL_EXECUTION_DB 必须已绑定');
 }else if(filename!==':memory:')mkdirSync(dirname(filename),{recursive:true,mode:0o700});
 const db=new DatabaseSync(filename);
 // Check the actual handle before schema changes or marking interrupted jobs.
 if(tag)try{checkSQLite(db,tag)}catch{db.close();throw Error('试点 SKILL_EXECUTION_DB 绑定不匹配')}
 db.exec(`
  PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,owner TEXT,backend TEXT,createdAt TEXT,finishedAt TEXT,status TEXT,
    error TEXT,logs TEXT DEFAULT '[]',nonce TEXT,fingerprint TEXT,UNIQUE(owner,nonce));
  CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,taskId TEXT REFERENCES tasks(id) ON DELETE CASCADE,
    owner TEXT,name TEXT,size INTEGER,mime TEXT,sha256 TEXT,expires INTEGER,trashed INTEGER,content BLOB);
  CREATE TABLE IF NOT EXISTS task_inputs(taskId TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    fileId TEXT NOT NULL,sha256 TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS grants(fileId TEXT REFERENCES files(id) ON DELETE CASCADE,actor TEXT,
    reason TEXT,approved INTEGER,PRIMARY KEY(fileId,actor));
  CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY,actor TEXT,action TEXT,target TEXT,time INTEGER);
  CREATE TABLE IF NOT EXISTS config(k TEXT PRIMARY KEY,v TEXT);
  CREATE INDEX IF NOT EXISTS owner_tasks ON tasks(owner,createdAt);
  CREATE INDEX IF NOT EXISTS files_owner ON files(owner);
  CREATE INDEX IF NOT EXISTS by_task ON files(taskId);
 `);
 // This service has one writer. Never replay interrupted work after a restart.
 db.prepare("UPDATE tasks SET status='失败',error='执行服务重启，任务中断',finishedAt=? WHERE finishedAt IS NULL").run(new Date(now()).toISOString());
 return db;
}
export function executionService({tokens={},admins=[],images={},browserImage='',filename=':memory:',runner,now=Date.now,pilot}){
 const catalog=executionCatalog({tokens,admins,images,browserImage});
 const principals=Object.entries(tokens).map(([id,t])=>({id,digest:hash(t)}));
 const tag=executionBinding({pilot,tokens,admins});
 const db=open(filename,now,tag),active=new Map();
 const all=(sql,...args)=>db.prepare(sql).all(...args),one=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args);
 const audit=(actor,action,target)=>run('INSERT INTO history(actor,action,target,time) VALUES(?,?,?,?)',actor,action,target,now());
 const read=(key,fallback)=>JSON.parse(one('SELECT v FROM config WHERE k=?',key)?.v||'null')??fallback;
 const policy=()=>read('policy',initial);
 const envs=()=>[...catalog].map(([name,choices])=>{
  const browser=name==='无头浏览器';
  const limits=read(name,{image:choices[0],enabled:true,cpu:0.5,memory:browser?512:128,timeout:browser?90:60,parallel:6});
  return {...limits,name,choices,enabled:limits.enabled&&choices.includes(limits.image)};
 });
 function configure(actor,b){
  const {name,image,enabled,cpu,memory,timeout,parallel,quota,space,max,days,extensions}=b;
  let v;
  if(name==='policy'){
   if(!integer(quota,10000)||!integer(parallel,6)||!integer(space,4096)||!integer(max,16)||max>space||!integer(days,90)||
    !Array.isArray(extensions)||!extensions.length||extensions.some(x=>!types.has(x)))fail(400,'请检查配额、保留天数和文件类型');
   v={quota,parallel,space,max,days,extensions:[...new Set(extensions)]};
  }else{
   if(!catalog.get(name)?.includes(image)||typeof enabled!=='boolean'||!Number.isFinite(cpu)||cpu<0.1||cpu>4||
    !integer(memory,2048)||memory<64||!integer(timeout,300)||!integer(parallel,6))fail(400,'镜像或资源配置无效');
   v={image,enabled,cpu,memory,timeout,parallel};
  }
  run('INSERT OR REPLACE INTO config VALUES(?,?)',name,JSON.stringify(v));audit(actor,'更新配置',name);
 }
 const stamp=()=>new Date(now()).toISOString();
 const valid=f=>f&&f.trashed===null&&f.expires>now();
 const usage=id=>one('SELECT coalesce(sum(size),0) AS n FROM files WHERE owner=?',id).n;
 function prune(){
  run('DELETE FROM files WHERE expires<=? OR trashed<=?',now()-7*day,now()-7*day);
  run('DELETE FROM tasks WHERE finishedAt<? AND NOT EXISTS(SELECT 1 FROM files WHERE taskId=tasks.id)',new Date(now()-97*day).toISOString());
  run('DELETE FROM history WHERE time<?',now()-97*day);
 }
 function ownerFiles(id,before=null,fileId=null){
  if(before!==null&&(!Number.isSafeInteger(before)||before<1))fail(400,'文件游标无效');
  const rows=all('SELECT '+selector+',rowid AS cursor,(SELECT finishedAt FROM tasks WHERE id=files.taskId) AS createdAt FROM files WHERE owner=?'
   +(before?' AND rowid<?':'')+(fileId?' AND id=?':'')+' ORDER BY rowid DESC LIMIT 501',id,...(before?[before]:[]),...(fileId?[fileId]:[]));
  const nextFileCursor=rows.length>500?rows[499].cursor:undefined;
  return {principalId:id,nextFileCursor,ownedFiles:rows.slice(0,500).map(({cursor,...f})=>({...f,available:valid(f)}))};
 }
 function snapshot(id,submittedTaskId){
  const rows=all('SELECT '+taskColumns+',logs FROM tasks WHERE owner=? ORDER BY (id=?) DESC,rowid DESC LIMIT 100',id,submittedTaskId||'');
  const inputs=new Map(all('SELECT i.* FROM task_inputs i JOIN tasks t ON t.id=i.taskId WHERE t.owner=? AND i.taskId IN (SELECT value FROM json_each(?))',id,JSON.stringify(rows.map(r=>r.id))).map(i=>[i.taskId,i]));
  const receipts=rows.map(({owner,error,finishedAt,logs,...t})=>({...t,workspace:inputs.has(t.id)?'持久工作区':'临时实例',
   ...(inputs.has(t.id)?{sourceFileId:inputs.get(t.id).fileId,sourceDigest:inputs.get(t.id).sha256}:{}),logs:JSON.parse(logs),
   ...(finishedAt?{finishedAt}:{}),...(error?{error}:{}),files:all('SELECT '+selector+' FROM files WHERE taskId=? AND trashed IS NULL AND expires>?',t.id,now())}));
  return {...ownerFiles(id),backends:envs().filter(e=>e.enabled).map(e=>e.name),
   capabilities:{parameters:true,cancel:true,experimentLink:false,storage:true,workspaceInputs:true},receipts,submittedTaskId,
   retention:policy().days,
   requests:all('SELECT g.*,f.name FROM grants g JOIN files f ON f.id=g.fileId WHERE f.owner=? AND f.expires>? AND f.trashed IS NULL',id,now())};
 }
 function dashboard(id){
  const time=now();
  return {principalId:id,time,envs:envs(),policy:policy(),types:[...types.keys()],running:active.size,
   liveCount:one('SELECT count(*) AS n FROM files WHERE trashed IS NULL AND expires>?',time).n,
   storage:one('SELECT coalesce(sum(size),0) AS bytes,count(*) AS count FROM files').bytes,
   tasks:all('SELECT '+taskColumns+",CASE WHEN owner=? THEN logs END AS logs FROM tasks ORDER BY rowid DESC LIMIT 500",id).map(t=>({...t,logs:t.logs?JSON.parse(t.logs):undefined})),
   files:all('SELECT '+selector+', (SELECT approved FROM grants WHERE fileId=files.id AND actor=?) AS approved FROM files ORDER BY rowid DESC LIMIT 500',id),
   history:all('SELECT * FROM history ORDER BY id DESC LIMIT 200'),
   trend:all("SELECT strftime('%Y-%m-%dT%H:00:00Z',createdAt) AS hour,backend,count(*) AS n,sum(status='已完成') AS done FROM tasks WHERE createdAt>=? GROUP BY hour,backend",new Date(time-30*day).toISOString())};
 }
 function complete(id,owner,result){
  if(!active.delete(id))return;
  const finish=(status,error,logs)=>run('UPDATE tasks SET status=?,error=?,logs=?,finishedAt=? WHERE id=?',status,error||null,JSON.stringify(logs||[]),stamp(),id);
  try{
   db.exec('BEGIN IMMEDIATE');
   if(result.status==='已完成'){
    const p=policy(),names=new Set();
    let remaining=Math.min(p.max*mb,p.space*mb-usage(owner));
    for(const {name,bytes} of result.outputs||[]){
     const ext=typeof name==='string'&&name.includes('.')?name.split('.').pop().toLowerCase():'';
     if(!p.extensions.includes(ext)||!types.has(ext)||!name.isWellFormed()||name.length>180||name.startsWith('.')||names.has(name)||names.size>=16||
       /[\\/\x00-\x1f\x7f]/.test(name)||!Buffer.isBuffer(bytes)||(remaining-=bytes.length)<0)throw Error('文件不符合存储策略');
     names.add(name);
     run('INSERT INTO files VALUES(?,?,?,?,?,?,?,?,NULL,?)',randomUUID(),id,owner,name,bytes.length,types.get(ext),hash(bytes).toString('hex'),now()+p.days*day,bytes);
    }
   }
   finish(result.status,result.error,result.logs);db.exec('COMMIT');
  }catch{
   if(db.isTransaction)db.exec('ROLLBACK');
   finish('失败','产物保存失败，请检查文件类型、数量、容量及存储状态',[]);
  }
 }
 function submit(owner,key,data){
  const persistent=data?.workspace==='持久工作区';
  if(!validId(key)||!data||!catalog.has(data.backend)||
    (persistent?!validId(data.sourceFileId)||!/^[a-f0-9]{64}$/.test(data.sourceDigest):
     data.workspace!=='临时实例'||data.sourceFileId!==undefined||data.sourceDigest!==undefined)||
    typeof data.script!=='string'||!data.script.trim()||data.script.length>20000||
    data.experimentRunId!==undefined||data.parameters!==undefined&&(!data.parameters||typeof data.parameters!=='object'||Array.isArray(data.parameters)||JSON.stringify(data.parameters).length>8000))fail(400,'执行参数无效');
  const fingerprint=hash(JSON.stringify([data.backend,data.script,data.parameters||{},
   ...(persistent?[data.sourceFileId,data.sourceDigest]:[])])).toString('hex');
  const prior=one('SELECT id,fingerprint FROM tasks WHERE owner=? AND nonce=?',owner,key);
  if(prior){
   if(prior.fingerprint!==fingerprint)fail(409,'幂等标识冲突');
   return snapshot(owner,prior.id);
  }
  const limits=envs().find(e=>e.name===data.backend),p=policy(),running=[...active.values()];
  if(!limits?.enabled)fail(403,'运行环境已停用');
  if(active.size>=6||running.filter(t=>t.owner===owner).length>=p.parallel||running.filter(t=>t.backend===data.backend).length>=limits.parallel)fail(429,'执行队列已满');
  if(one('SELECT count(*) AS n FROM tasks WHERE owner=? AND createdAt>=?',owner,stamp().slice(0,10)).n>=p.quota)fail(429,'今日任务额度已用完');
  const id=randomUUID(),task={owner,backend:data.backend};
  // Materialize a private, immutable input snapshot inside a fresh container.
  // Even an approved administrator download grant is not an execution grant.
  let input;
  db.exec('BEGIN IMMEDIATE');
  try{
   if(persistent){
    const f=one('SELECT * FROM files WHERE id=? AND owner=?',data.sourceFileId,owner);
    if(!valid(f))fail(404,'工作区文件已失效或无权读取。');
    if(f.size>p.max*mb||!p.extensions.includes(f.name.split('.').pop().toLowerCase()))fail(400,'工作区文件超出当前策略。');
    if(f.sha256!==data.sourceDigest||f.size!==f.content.length||hash(f.content).toString('hex')!==f.sha256)
     fail(409,'工作区文件版本不匹配。');
    input=Buffer.from(f.content).toString('base64');
   }
   run("INSERT INTO tasks(id,owner,backend,createdAt,status,nonce,fingerprint) VALUES(?,?,?,?,'执行中',?,?)",id,owner,data.backend,stamp(),key,fingerprint);
   if(persistent)run('INSERT INTO task_inputs(taskId,fileId,sha256) VALUES(?,?,?)',id,data.sourceFileId,data.sourceDigest);
   db.exec('COMMIT');
  }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error}
  active.set(id,task);
  try{task.stop=runner({backend:data.backend,script:data.script,parameters:data.parameters||{},browserImage,limits,collect:p.max*mb,input},result=>complete(id,owner,result))}
  catch{complete(id,owner,{status:'失败',error:'执行环境不可用'})}
  return snapshot(owner,id);
 }
 function changeFile(id,admin,f,action,b){
  if(!f||(!admin&&id!==f.owner))fail(404,'产物不存在');
  const grant=one('SELECT * FROM grants WHERE fileId=? AND actor=?',f.id,b.actor||id);
  if(action==='request'&&admin&&id!==f.owner&&valid(f)){
   if(typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>300)fail(400,'请填写查看用途');
   run('INSERT OR REPLACE INTO grants VALUES(?,?,?,0)',f.id,id,b.reason.trim());
   audit(id,'申请查看',f.id);
  }else if(action==='approve'&&id===f.owner&&grant&&admins.includes(b.actor)&&valid(f)){
   run('UPDATE grants SET approved=1 WHERE fileId=? AND actor=?',f.id,b.actor);
   audit(id,'批准查看 · '+b.actor,f.id);
  }else if(action==='revoke'&&grant&&(id===f.owner||id===grant.actor)){
   run('DELETE FROM grants WHERE fileId=? AND actor=?',f.id,grant.actor);
   audit(id,'撤销或拒绝 · '+grant.actor,f.id);
  }else if(action==='trash'&&f.trashed===null){
   run('UPDATE files SET trashed=? WHERE id=?',now(),f.id);
   run('DELETE FROM grants WHERE fileId=?',f.id);audit(id,'移入回收站',f.id);
  }else if(action==='restore'&&f.trashed!==null){
   run('UPDATE files SET trashed=NULL WHERE id=?',f.id);audit(id,'恢复产物',f.id);
  }else if(action==='renew'&&id===f.owner&&f.trashed===null&&integer(b.days,policy().days)){
   run('DELETE FROM grants WHERE fileId=?',f.id);
   run('UPDATE files SET expires=? WHERE id=?',now()+b.days*day,f.id);audit(id,'更新有效期',f.id);
  }else fail(403,'没有权限或产物状态已变化');
 }
 async function handle(req,res,schoolActor){
  const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))};
  try{
   if(req.headers.origin){
    let host;try{host=new URL(req.headers.origin).host}catch{return reply(403,{error:'来源无效'})}
    if(host!==req.headers.host)return reply(403,{error:'来源未授权'});
   }
   const auth=req.headers.authorization||'',digest=hash(auth.startsWith('Bearer ')?auth.slice(7):'');
   const principal=principals.find(p=>timingSafeEqual(p.digest,digest));
   if(!principal)return reply(401,{error:'执行服务未授权'});
   const id=principal.id,admin=admins.includes(id);
   if(schoolActor&&(schoolActor.owner!==id||!['admin','teacher','student'].includes(schoolActor.role)||admin!==(schoolActor.role==='admin')))
    return reply(403,{error:'执行节点身份与校园授权不符，未执行。'});
   const url=new URL(req.url,'http://localhost'),root='/api/learning-execution/';
   if(!url.pathname.startsWith(root))return reply(404,{error:'接口不存在'});
   const path=url.pathname.slice(root.length);
   if(path.startsWith('admin/')&&(!admin||req.headers['x-execution-owner']!==id))return reply(403,{error:'需要当前账号的执行服务管理权限'});
   prune();
   const file=path.match(/^files\/([a-zA-Z0-9_-]+)(?:\/(request|approve|revoke|trash|restore|renew))?$/);
   const meta=()=>one('SELECT '+selector+' FROM files WHERE id=?',file[1]);
   if(req.method==='GET'){
    if(path==='files')return reply(200,ownerFiles(id,url.searchParams.has('before')?Number(url.searchParams.get('before')):null,url.searchParams.get('id')));
    if(path==='snapshot')return reply(200,snapshot(id));
    const nonce=path.match(/^tasks\/by-request\/([a-zA-Z0-9_-]{1,100})$/);
    if(nonce){
     const row=one('SELECT id FROM tasks WHERE owner=? AND nonce=?',id,nonce[1]);
     return row?reply(200,snapshot(id,row.id)):reply(404,{error:'原请求尚无可核实回执，未重新提交'});
    }
    if(path==='admin/state')return reply(200,dashboard(id));
    if(file&&!file[2]){
     const f=meta();
     if(!valid(f)||f.owner!==id&&!(admin&&one('SELECT approved FROM grants WHERE fileId=? AND actor=?',f.id,id)?.approved))return reply(404,{error:'产物不存在或未授权'});
     const bytes=one('SELECT content FROM files WHERE id=?',f.id).content;
     if(hash(bytes).toString('hex')!==f.sha256)return reply(500,{error:'文件完整性检查失败'});
     audit(id,req.headers['x-artifact-mode']==='preview'?'预览':'下载',f.id);
     res.writeHead(200,{'Cache-Control':'no-store','Content-Type':'application/octet-stream','Content-Length':bytes.length,'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(f.name),'X-Content-Type-Options':'nosniff'});
     return res.end(bytes);
    }
   }
   if(req.method!=='POST')return reply(404,{error:'接口不存在'});
   const data=await jsonBody(req,url.pathname,{});
   if(!data||typeof data!=='object'||Array.isArray(data))fail(400,'参数无效');
   if(path==='tasks')return reply(200,submit(id,req.headers['idempotency-key'],data));
   if(path==='admin/config'){configure(id,data);return reply(200,{ok:true})}
   const cancel=path.match(/^tasks\/([a-zA-Z0-9_-]+)\/cancel$/);
   if(cancel){
    const t=active.get(cancel[1]);
    if(!t||t.owner!==id&&!admin)return reply(404,{error:'任务不存在或已结束'});
    t.stop?.();audit(id,'请求取消',cancel[1]);return reply(200,snapshot(id));
   }
   if(file&&file[2]){changeFile(id,admin,meta(),file[2],data);return reply(200,{ok:true})}
   return reply(404,{error:'接口不存在'});
  }catch(e){if(!res.headersSent)return reply(e.status||500,{error:e.status?e.message:'执行服务暂不可用'});res.destroy()}
 }
 const cleanup=setInterval(()=>{try{prune()}catch{console.error('执行服务定期清理失败')}},3600000).unref();
 handle.verifySchool=()=>{if(tag)checkSQLite(db,tag)};
 handle.readyImages=()=>{
  one('SELECT 1 FROM tasks LIMIT 1');
  // Use the same persisted selection and allowlist as submit(), including
  // administrator overrides. Node.js and JavaScript may share one image.
  return [...new Set(envs().filter(e=>e.enabled).map(e=>e.image))];
 };
 handle.close=()=>{if(active.size)throw Error('任务仍在运行');clearInterval(cleanup);db.close()};
 return handle;
}
