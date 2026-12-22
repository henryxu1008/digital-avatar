import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {matchSafety} from '../src/safety-engine.mjs';
import {authenticate} from './skill-gateway.mjs';
const scopes=['对话输入','对话输出','公开发布','社区评论'],levels=['低','中','高'];
const fail=(status,message)=>Object.assign(Error(message),{status});
const initial=()=>({version:1,time:'',actorId:'',action:'初始配置',rules:[],policies:Object.fromEntries(scopes.map(s=>[s,{enabled:true,minLevel:'低'}]))});
export function createContentSafetyService(env=process.env){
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
  return actor;
 }
 function save(actor,b){
  const sql=storage();sql.exec('BEGIN IMMEDIATE');
  try{
   const current=read();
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
   if(!sql.prepare('SELECT version FROM safety_versions LIMIT 1').get())sql.prepare('INSERT INTO safety_versions VALUES(?,?)').run(1,JSON.stringify(initial()));
   sql.prepare('INSERT INTO safety_versions VALUES(?,?)').run(snapshot.version,JSON.stringify(snapshot));
   sql.exec('COMMIT');return snapshot;
  }catch(e){sql.exec('ROLLBACK');throw e}
 }
 function blocked(text,scope){
  if(!env.CONTENT_SAFETY_DB)return false;
  const s=read();return matchSafety(s.rules,s.policies,text,scope).blocked;
 }
 return {read,history,versions,readVersion,authorize,save,blocked,close(){db?.close()}};
}
const services=new WeakMap();
export function serverSafety(env){let s=services.get(env);if(!s){s=createContentSafetyService(env);services.set(env,s)}return s}
export function enforceServerSafety(env,text,scope){
 if(serverSafety(env).blocked(text,scope))throw fail(422,'内容未通过安全规则。');
}
