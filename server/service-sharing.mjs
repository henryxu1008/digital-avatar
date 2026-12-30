import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';
import {createHash,createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
import {authenticate} from './skill-gateway.mjs';
import {serverSafety} from './content-safety.mjs';
const fail=(status,message)=>Object.assign(Error(message),{status});
const validId=v=>typeof v==='string'&&/^[-\w.:]{1,128}$/.test(v);
const text=(v,n)=>typeof v==='string'&&!!v.trim()&&v.length<=n&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const personal=a=>['教师端','学生端'].includes(a.role);
const reviewer=a=>a.role==='管理端'&&Array.isArray(a.permissions)&&a.permissions.some(p=>['products:manage','service:review','content:review','*'].includes(p));
// All sharing projections and open grants use the same pilot-bound SQLite store.
// A missing/unreachable store must never fall back to the previous JSON catalog.
export function openSharingStore(env){
 const path=env.SERVICE_SHARING_DB;
 if(!path)throw fail(503,'尚未配置分享与开放平台存储。');
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);
 try{
  if(path!==':memory:')chmodSync(path,0o600);
  db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON');
  return db;
 }catch(error){db.close();throw error}
}
export function sharingCodec(env){
 function seal(value){
  const iv=randomBytes(12),key=createHash('sha256').update(env.SERVICE_SHARING_ENCRYPTION_KEY).digest(),c=createCipheriv('aes-256-gcm',key,iv);
  const data=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);
  return [iv,c.getAuthTag(),data].map(x=>x.toString('base64')).join('.');
 }
 function unseal(value){
  const [iv,tag,data]=value.split('.').map(x=>Buffer.from(x,'base64')),key=createHash('sha256').update(env.SERVICE_SHARING_ENCRYPTION_KEY).digest(),c=createDecipheriv('aes-256-gcm',key,iv);
  c.setAuthTag(tag);return JSON.parse(Buffer.concat([c.update(data),c.final()]).toString('utf8'));
 }
 return {seal,unseal};
}
export function createServiceSharing(env=process.env){
 const {seal,unseal}=sharingCodec(env);
 let db;
 const configured=()=>env.MARKET_ENABLED!=='true'&&!!(env.SERVICE_SHARING_DB&&env.SERVICE_SHARING_ENCRYPTION_KEY?.length>=32&&env.PLATFORM_ORIGIN&&env.SKILL_SESSION_SECRET&&env.SKILL_SESSION_ISSUER&&env.SKILL_SESSION_AUDIENCE);
 function sql(){
  if(!configured())throw fail(503,'服务端分享尚未配置。');
  if(!db){
   db=openSharingStore(env);
   db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS shared_services (key TEXT PRIMARY KEY, owner TEXT NOT NULL, revision INTEGER NOT NULL, published TEXT, pending TEXT, status TEXT NOT NULL); CREATE TABLE IF NOT EXISTS shared_visits (key TEXT NOT NULL, event TEXT NOT NULL, time TEXT NOT NULL, PRIMARY KEY(key,event)); CREATE TABLE IF NOT EXISTS shared_leads (id TEXT PRIMARY KEY, key TEXT NOT NULL, request TEXT NOT NULL, data TEXT NOT NULL, status TEXT NOT NULL, time TEXT NOT NULL, UNIQUE(key,request)); CREATE TABLE IF NOT EXISTS shared_audit (id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, key TEXT NOT NULL, time TEXT NOT NULL)');
   if(!db.prepare('PRAGMA table_info(shared_services)').all().some(c=>c.name==='review_reason'))db.exec("ALTER TABLE shared_services ADD COLUMN review_reason TEXT");
   if(!db.prepare('PRAGMA table_info(shared_services)').all().some(c=>c.name==='source_version'))db.exec("ALTER TABLE shared_services ADD COLUMN source_version TEXT");
  }
  // A rollback must not expose pre-cutover rows on a database which has
  // already received unified publications, even with the feature flag off.
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='market_publication_copies'").get())
   throw fail(410,'本站分享已迁移到统一服务市场，请重新核对版本。');
  return db;
 }
 function authorize(req){
  if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||
   req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  return authenticate(req,env);
 }
 const read=key=>sql().prepare('SELECT * FROM shared_services WHERE key=?').get(key);
 function audit(actor,action,key){sql().prepare('INSERT INTO shared_audit(actor,action,key,time) VALUES(?,?,?,?)').run(actor,action,key,new Date().toISOString())}
 function publicItem(key){if(!validId(key))return;const row=read(key);return row?.published?JSON.parse(row.published):undefined}
 function execute(actor,b){
  if(!b||!validId(b.key))throw fail(400,'服务编号无效。');
  const d=sql(),row=read(b.key),now=new Date().toISOString();
  if(b.action==='publish-reviewed'){
   if(!reviewer(actor)||b.reviewerId!==actor.sub||!validId(b.ownerId)||!validId(b.productId)||b.key!=='service:'+b.ownerId+':'+b.productId||
    typeof b.version!=='string'||!Number.isFinite(Date.parse(b.version))||new Date(b.version).toISOString()!==b.version)throw fail(403,'无发布目录同步权限。');
   if(row?.source_version&&row.source_version>b.version)throw fail(409,'服务版本已过期。');
   if(row?.source_version===b.version&&row.published)return {revision:row.revision,status:'已公开'};
   const p=b.snapshot;
   if(!p||!text(p.name,80)||!text(p.intro,1000)||!text(p.providerName,80)||!text(p.category,160)||
    p.organization!==undefined&&!text(p.organization,240)||p.title!==undefined&&!text(p.title,80)||
    p.image!==undefined&&(typeof p.image!=='string'||p.image.length>150000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(p.image))||
    p.inputRate!==undefined&&(!Number.isFinite(p.inputRate)||p.inputRate<=0)||p.outputRate!==undefined&&(!Number.isFinite(p.outputRate)||p.outputRate<=0))throw fail(400,'服务资料无效。');
   const providerKind=b.ownerId==='platform'?'官方智能体':['教师分身','学生分身'].includes(p.providerKind)?p.providerKind:undefined;
   const snapshot={...(providerKind?{providerKind}:{}),name:p.name.trim(),intro:p.intro.trim(),providerName:p.providerName.trim(),category:p.category.trim(),consultationEnabled:p.consultationEnabled===true,
    ...(p.organization?{organization:p.organization.trim()}:{}),...(p.title?{title:p.title.trim()}:{}),...(p.image?{image:p.image}:{}),
    ...(p.inputRate?{inputRate:p.inputRate}:{}),...(p.outputRate?{outputRate:p.outputRate}:{})};
   if(env.CONTENT_SAFETY_DB&&serverSafety(env).blocked(snapshot.name+' '+snapshot.intro,'公开发布'))throw fail(422,'内容未通过公开安全规则。');
   const revision=(row?.revision||0)+1;
   d.prepare('INSERT OR REPLACE INTO shared_services(key,owner,revision,published,pending,status,review_reason,source_version) VALUES(?,?,?,?,?,?,?,?)')
    .run(b.key,b.ownerId==='platform'?actor.sub:b.ownerId,revision,JSON.stringify(snapshot),null,'已公开',null,b.version);
   audit(actor.sub,'同步已审核服务',b.key);return {revision,status:'已公开'};
  }
  if(b.action==='submit'||b.action==='review')throw fail(410,'分享使用已审核的服务目录，无需单独审核。');
  if(b.action==='revoke'){
   if(!row)return {status:'未分享'};
   if(row.owner!==actor.sub&&!reviewer(actor))throw fail(403,'无撤回权限。');
   if(!row.published&&!row.pending)return {status:'已撤回'};
   d.prepare('UPDATE shared_services SET published=NULL,pending=NULL,status=?,source_version=?,revision=revision+1 WHERE key=?').run('已撤回',now,b.key);
   audit(actor.sub,'联动撤回分享',b.key);return {status:'已撤回'};
  }
  if(b.action==='withdraw'){
   if(!row||row.owner!==actor.sub||!(personal(actor)||reviewer(actor)))throw fail(403,'无撤回权限。');
   if(b.revision!==row.revision)throw fail(409,'服务版本已变化，请刷新。');
   d.prepare('UPDATE shared_services SET published=NULL,pending=NULL,status=?,source_version=?,revision=revision+1 WHERE key=?').run('已撤回',now,b.key);
   audit(actor.sub,'撤回分享',b.key);return {revision:row.revision+1,status:'已撤回'};
  }
  if(b.action==='lead-status'){
   const lead=d.prepare('SELECT * FROM shared_leads WHERE id=? AND key=?').get(b.id,b.key);
   if(!personal(actor)||row?.owner!==actor.sub||!lead)throw fail(403,'无跟进权限。');
   if(!['待跟进','跟进中','已完成','已关闭'].includes(b.status))throw fail(400,'状态无效。');
   d.prepare('UPDATE shared_leads SET status=? WHERE id=?').run(b.status,b.id);audit(actor.sub,'更新线索状态',b.key);return {ok:true};
  }
  throw fail(400,'操作无效。');
 }
 function list(actor,review=false){
  if(review)throw fail(410,'分享无需单独审核。');
  if(!(personal(actor)||reviewer(actor)))throw fail(403,'无访问权限。');
  return sql().prepare('SELECT * FROM shared_services WHERE owner=?').all(actor.sub).map(r=>({key:r.key,revision:r.revision,status:r.status,reviewReason:r.review_reason||undefined,published:r.published?JSON.parse(r.published):null,pending:r.pending?JSON.parse(r.pending):null,
   visits:sql().prepare('SELECT count(*) n FROM shared_visits WHERE key=?').get(r.key).n,
   leads:sql().prepare('SELECT * FROM shared_leads WHERE key=? ORDER BY time DESC').all(r.key).map(l=>({id:l.id,status:l.status,time:l.time,...unseal(l.data)}))}));
 }
 function visit(key,event,actor){
  if(!validId(key)||!validId(event)||!publicItem(key))throw fail(404,'服务已下架。');
  if(actor?.sub===read(key).owner)return {ok:true};
  sql().prepare('INSERT OR IGNORE INTO shared_visits VALUES(?,?,?)').run(key,event,new Date().toISOString());return {ok:true};
 }
 function lead(key,b,actor){
  if(validId(key)&&actor?.sub===read(key)?.owner)throw fail(403,'不能咨询本人服务。');
  if(!validId(key)||!publicItem(key)?.consultationEnabled)throw fail(404,'服务暂不接受咨询。');
  if(!validId(b?.requestId)||b.consent!==true||!text(b.name,40)||!text(b.contact,100)||!text(b.need,1000)||!['电子邮箱','手机号','微信'].includes(b.contactType))throw fail(400,'请填写咨询信息并确认授权。');
  if(b.contactType==='电子邮箱'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.contact)||b.contactType==='手机号'&&!/^1[3-9]\d{9}$/.test(b.contact))throw fail(400,'联系方式格式无效。');
  const d=sql(),old=d.prepare('SELECT id FROM shared_leads WHERE key=? AND request=?').get(key,b.requestId);
  if(old)return {id:old.id};
  const id='L-'+randomUUID(),time=new Date().toISOString();
  d.prepare('INSERT INTO shared_leads VALUES(?,?,?,?,?,?)').run(id,key,b.requestId,seal({name:b.name.trim(),contactType:b.contactType,contact:b.contact.trim(),need:b.need.trim(),source:'分享链接'}),'待跟进',time);
  return {id};
 }
 return {configured,authorize,execute,list,publicItem,visit,lead,close(){db?.close();db=undefined}};
}
const instances=new WeakMap();
export function serviceSharing(env){let s=instances.get(env);if(!s){s=createServiceSharing(env);instances.set(env,s)}return s}
