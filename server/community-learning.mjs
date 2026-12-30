import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {authenticate} from './skill-gateway.mjs';
import {fail,id,sourceKey,checkRegistry,snapshotInput} from './community-rules.mjs';
import {sharedState} from './shared-state.mjs';
import {postgresCommunity} from './community-postgres.mjs';
export function createCommunityLearning(env=process.env){
 if(sharedState(env))return {...postgresCommunity(env).learning,authorize};
 let db;
 function sql(){
  if(!env.CONTENT_PUBLICATION_DB||!env.CONTENT_SAFETY_DB)throw fail(503,'教学共享服务尚未配置。');
  if(!db){
   if(env.CONTENT_PUBLICATION_DB!==':memory:')mkdirSync(dirname(env.CONTENT_PUBLICATION_DB),{recursive:true,mode:0o700});
   db=new DatabaseSync(env.CONTENT_PUBLICATION_DB);
   db.exec('DROP TABLE IF EXISTS class_peer_tasks; DROP TABLE IF EXISTS class_shares; DROP TABLE IF EXISTS learning_rosters;');
   db.exec('CREATE TABLE IF NOT EXISTS learning_snapshots(id TEXT PRIMARY KEY,owner TEXT NOT NULL,hash TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(owner,hash)); CREATE TABLE IF NOT EXISTS community_favorites(owner TEXT NOT NULL,work TEXT NOT NULL,PRIMARY KEY(owner,work)); CREATE TABLE IF NOT EXISTS trusted_learning_sources(id TEXT PRIMARY KEY,enabled INTEGER NOT NULL,revision INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS learning_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,time TEXT NOT NULL)');
  }return db;
 }
 function authorize(req){
  if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||
   req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  return authenticate(req,env);
 }
 function event(a,action,target){sql().prepare('INSERT INTO learning_events(actor,action,target,time) VALUES(?,?,?,?)').run(a.sub,action,target,new Date().toISOString())}
 function sourceAllowed(owner,b){
  if(b.sourceType==='学习笔记'||b.sourceType==='附件')return true;
  const row=sql().prepare('SELECT enabled FROM trusted_learning_sources WHERE id=?').get(sourceKey(owner,b));
  return row?!!row.enabled:env.CONTENT_REQUIRE_VERIFIED_SOURCES!=='true';
 }
 function registry(req,b){
  checkRegistry(env,req,b);
  const s=sql(),source=sourceKey(b.ownerId,b);s.exec('BEGIN IMMEDIATE');
  try{
   const old=s.prepare('SELECT revision FROM trusted_learning_sources WHERE id=?').get(source);
   if((old?.revision||0)!==b.expectedRevision)throw fail(409,'学习来源版本已变化。');
   const revision=(old?.revision||0)+1;
   s.prepare('INSERT OR REPLACE INTO trusted_learning_sources VALUES(?,?,?)').run(source,b.enabled?1:0,revision);
   event({sub:'learning-service'},b.enabled?'登记可信来源':'撤销可信来源',source);
   s.exec('COMMIT');return {id:source,revision,enabled:b.enabled};
  }catch(e){s.exec('ROLLBACK');throw e}
 }
 function snapshot(key,owner){
  if(!id(key))return;
  const r=sql().prepare('SELECT owner,data FROM learning_snapshots WHERE id=?').get(key);
  if(!r||owner&&r.owner!==owner)return;
  const data=JSON.parse(r.data);return sourceAllowed(r.owner,data)?data:undefined;
 }
 function view(a,kind){
  if(['roster','mine','class','peer'].includes(kind))throw fail(410,'作品互评功能已下线。');
  if(kind==='favorites'){
   if(!['学生端','教师端'].includes(a.role))throw fail(403,'需要师生账号权限。');
   return {ids:sql().prepare('SELECT work FROM community_favorites WHERE owner=? ORDER BY rowid DESC').all(a.sub).map(r=>r.work)};
  }
  throw fail(400,'查询类型无效。');
 }
 function execute(a,b,publicationVisible){
  if(!b||typeof b.action!=='string')throw fail(400,'操作无效。');
  if(['roster','share','assign','cancel','feedback'].includes(b.action))throw fail(410,'作品互评功能已下线。');
  const s=sql();s.exec('BEGIN IMMEDIATE');
  try{
   let result;const time=new Date().toISOString();
   if(b.action==='snapshot'){
    const data=snapshotInput(a,b);
    if(!sourceAllowed(a.sub,data))throw fail(403,'学习来源未通过服务端验证或已撤销。');
    const hash=createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const existing=s.prepare('SELECT data FROM learning_snapshots WHERE owner=? AND hash=?').get(a.sub,hash);
    if(existing)result=JSON.parse(existing.data);
    else{result={id:randomUUID(),ownerId:a.sub,...data,createdAt:time};s.prepare('INSERT INTO learning_snapshots VALUES(?,?,?,?)').run(result.id,a.sub,hash,JSON.stringify(result));event(a,'保存本人提交快照',result.id)}
   }else if(b.action==='favorite'){
    if(!['学生端','教师端'].includes(a.role)||!id(b.id)||typeof b.enabled!=='boolean'||b.enabled&&!publicationVisible(b.id))throw fail(403,'作品暂不可收藏。');
    if(b.enabled)s.prepare('INSERT OR IGNORE INTO community_favorites VALUES(?,?)').run(a.sub,b.id);
    else s.prepare('DELETE FROM community_favorites WHERE owner=? AND work=?').run(a.sub,b.id);
    result={ids:s.prepare('SELECT work FROM community_favorites WHERE owner=? ORDER BY rowid DESC').all(a.sub).map(r=>r.work)};
   }else throw fail(400,'操作无效。');
   s.exec('COMMIT');return result;
  }catch(e){s.exec('ROLLBACK');throw e}
 }
 return {authorize,snapshot,view,execute,registry,initialize:()=>{sql()},close(){db?.close()}};
}
const services=new WeakMap();
export function communityLearning(env){let s=services.get(env);if(!s){s=createCommunityLearning(env);services.set(env,s)}return s}
