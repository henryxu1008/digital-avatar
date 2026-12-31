import {isDeepStrictEqual} from 'node:util';
import {sharedState} from './shared-state.mjs';
import {postgresSafety,importVersions} from './safety-store.mjs';
export {verifyContentAdmin} from './safety-store.mjs';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {matchSafety} from '../src/safety-engine.mjs';
import {authenticate} from './skill-gateway.mjs';
const scopes=['对话输入','对话输出','公开发布','社区评论'],levels=['低','中','高'];
const fail=(status,message)=>Object.assign(Error(message),{status});
const initial=()=>({version:1,time:'',actorId:'',action:'初始配置',rules:[],policies:Object.fromEntries(scopes.map(s=>[s,{enabled:true,minLevel:'低'}]))});
function prepare(actor,b,current){
 if(!Number.isSafeInteger(b?.expectedVersion)||b.expectedVersion!==current.version)throw fail(409,'配置已更新，请重新加载。');
 const rules=b.rules,p=b.policies;
 if(!Array.isArray(rules)||rules.length>5000||rules.some(r=>!r||typeof r.id!=='string'||!/^[-\w]{1,120}$/.test(r.id)||
  typeof r.term!=='string'||!r.term.normalize('NFKC').trim()||r.term.length>100||/[\u0000-\u001f]/.test(r.term)||!scopes.includes(r.scope)||!levels.includes(r.level||'高')||
  typeof r.enabled!=='boolean'||typeof r.updatedAt!=='string'||!Number.isFinite(Date.parse(r.updatedAt)))||
  new Set(rules.map(r=>r.id)).size!==rules.length||
  new Set(rules.map(r=>r.scope+'\0'+r.term.normalize('NFKC').toLowerCase().trim())).size!==rules.length||
  !p||scopes.some(s=>!p[s]||typeof p[s].enabled!=='boolean'||!levels.includes(p[s].minLevel)))
  throw fail(400,'规则或策略配置无效。');
 const snapshot={version:current.version+1,time:new Date().toISOString(),actorId:actor.sub,action:typeof b.action==='string'&&(/^(新增敏感词规则|批量新增敏感词规则|更新敏感词规则|删除敏感词规则|更新场景审核策略|恢复至版本 \d+)$/.test(b.action))?b.action:'更新内容安全配置',
  rules:rules.map(({id,term,scope,enabled,updatedAt,level})=>({id,term:term.trim(),scope,enabled,updatedAt,level:level||'高'})),
  policies:Object.fromEntries(scopes.map(s=>[s,{enabled:p[s].enabled,minLevel:p[s].minLevel}]))};
 return snapshot;
}

export function readSafetyArchive(path){
 const db=new DatabaseSync(path,{readOnly:true});
 try{
  if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw fail(409,'审核库完整性检查未通过。');
  return db.prepare('SELECT version,snapshot FROM safety_versions ORDER BY version').all().map(row=>{
   const snapshot=JSON.parse(row.snapshot);
   if(snapshot?.version!==row.version)throw fail(409,'审核快照版本不符。');
   return snapshot;
  });
 }finally{db.close()}
}

export async function importSafetyArchive(client,issuer,snapshots){
 if(!Array.isArray(snapshots))throw fail(400,'缺少审核快照。');
 const versions=snapshots.length?snapshots:[initial()];
 if(!isDeepStrictEqual(versions[0],initial()))throw fail(409,'缺少初始审核版本。');
 for(const [i,v] of versions.entries()){
  if(i===0)continue;
  if(v?.version!==i+1||typeof v.actorId!=='string'||!v.actorId||typeof v.time!=='string'||!Number.isFinite(Date.parse(v.time)))
   throw fail(409,'审核历史不完整。');
  const normalized=prepare({sub:v.actorId},{...v,expectedVersion:i},versions[i-1]);
  if(!isDeepStrictEqual({...normalized,time:v.time},v))throw fail(409,'审核快照包含不兼容内容。');
 }
 return importVersions(client,issuer,versions);
}

export function createContentSafetyService(env=process.env){
 const remote=sharedState(env)&&postgresSafety(env,prepare);
 let db;
 function storage(){
  if(!env.CONTENT_SAFETY_DB)throw fail(503,'内容安全数据库尚未配置。');
  if(!db){if(env.CONTENT_SAFETY_DB!==':memory:')mkdirSync(dirname(env.CONTENT_SAFETY_DB),{recursive:true,mode:0o700});
   db=new DatabaseSync(env.CONTENT_SAFETY_DB);db.exec('CREATE TABLE IF NOT EXISTS safety_versions(version INTEGER PRIMARY KEY, snapshot TEXT NOT NULL)')}
  return db;
 }
 function history(){return storage().prepare('SELECT snapshot FROM safety_versions ORDER BY version DESC').all().map(r=>JSON.parse(r.snapshot))}
 function versions(){
  const rows=storage().prepare(`SELECT version,json_extract(snapshot,'$.time') AS time,json_extract(snapshot,'$.actorId') AS actorId,json_extract(snapshot,'$.action') AS action,json_array_length(snapshot,'$.rules') AS ruleCount FROM safety_versions ORDER BY version DESC`).all();
  return rows.length?rows:[{version:1,time:'',actorId:'',action:'初始配置',ruleCount:0}];
 }
 function readVersion(version){
  if(version===1&&!storage().prepare('SELECT version FROM safety_versions WHERE version=1').get())return initial();
  const row=storage().prepare('SELECT snapshot FROM safety_versions WHERE version=?').get(version);
  if(!row)throw fail(404,'版本不存在。');return JSON.parse(row.snapshot);
 }
 function read(){const row=storage().prepare('SELECT snapshot FROM safety_versions ORDER BY version DESC LIMIT 1').get();return row?JSON.parse(row.snapshot):initial()}
 function authorize(req){
  if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  const actor=authenticate(req,env);
  if(actor.role!=='管理端'||!Array.isArray(actor.permissions)||!actor.permissions.some(p=>p==='safety:manage'||p==='*'))throw fail(403,'无内容安全管理权限。');
  return remote?remote.authorize(actor):actor;
 }
 function save(actor,b){
  const sql=storage();sql.exec('BEGIN IMMEDIATE');
  try{
   const current=read();
   const snapshot=prepare(actor,b,current);
   if(!sql.prepare('SELECT version FROM safety_versions LIMIT 1').get())sql.prepare('INSERT INTO safety_versions VALUES(?,?)').run(1,JSON.stringify(initial()));
   sql.prepare('INSERT INTO safety_versions VALUES(?,?)').run(snapshot.version,JSON.stringify(snapshot));
   sql.exec('COMMIT');return snapshot;
  }catch(e){sql.exec('ROLLBACK');throw e}
 }
 const storageApi=remote||{read,history,versions,readVersion,save,state:()=>({current:read(),versions:versions()})};
 function blocked(text,scope,client){
  if(!remote&&!env.CONTENT_SAFETY_DB)return false;
  const check=s=>matchSafety(s.rules,s.policies,text,scope).blocked;
  return remote?remote.read(client).then(check):check(read());
 }
 return {...storageApi,authorize,blocked,close(){db?.close()}};
}
const services=new WeakMap();
export function serverSafety(env){let s=services.get(env);if(!s){s=createContentSafetyService(env);services.set(env,s)}return s}
export async function enforceServerSafety(env,text,scope){
 if(await serverSafety(env).blocked(text,scope))throw fail(422,'内容未通过安全规则。');
}
