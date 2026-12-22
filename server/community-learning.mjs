import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {authenticate} from './skill-gateway.mjs';
import {serverSafety} from './content-safety.mjs';
const fail=(status,message)=>Object.assign(Error(message),{status});
const id=v=>typeof v==='string'&&/^[-\w.:]{1,128}$/.test(v);
const text=(v,n)=>typeof v==='string'&&!!v.trim()&&v.length<=n&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const permitted=(a,p)=>a.role==='管理端'&&Array.isArray(a.permissions)&&a.permissions.some(x=>x===p||x==='*');
export function createCommunityLearning(env=process.env){
 let db;
 function sql(){
  if(!env.CONTENT_PUBLICATION_DB||!env.CONTENT_SAFETY_DB)throw fail(503,'教学共享服务尚未配置。');
  if(!db){
   if(env.CONTENT_PUBLICATION_DB!==':memory:')mkdirSync(dirname(env.CONTENT_PUBLICATION_DB),{recursive:true,mode:0o700});
   db=new DatabaseSync(env.CONTENT_PUBLICATION_DB);
   db.exec('CREATE TABLE IF NOT EXISTS learning_snapshots(id TEXT PRIMARY KEY,owner TEXT NOT NULL,hash TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(owner,hash)); CREATE TABLE IF NOT EXISTS learning_rosters(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS class_shares(id TEXT PRIMARY KEY,owner TEXT NOT NULL,course INTEGER NOT NULL,data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS class_peer_tasks(id TEXT PRIMARY KEY,share TEXT NOT NULL,reviewer TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(share,reviewer)); CREATE TABLE IF NOT EXISTS community_favorites(owner TEXT NOT NULL,work TEXT NOT NULL,PRIMARY KEY(owner,work)); CREATE TABLE IF NOT EXISTS trusted_learning_sources(id TEXT PRIMARY KEY,enabled INTEGER NOT NULL,revision INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS learning_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,time TEXT NOT NULL)');
  }return db;
 }
 function authorize(req){
  if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||
   req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  return authenticate(req,env);
 }
 function event(a,action,target){sql().prepare('INSERT INTO learning_events(actor,action,target,time) VALUES(?,?,?,?)').run(a.sub,action,target,new Date().toISOString())}
 function sourceKey(owner,b){
  return createHash('sha256').update(JSON.stringify([owner,b.sourceId,b.kind,b.courseId||null,b.content])).digest('hex');
 }
 function sourceAllowed(owner,b){
  const row=sql().prepare('SELECT enabled FROM trusted_learning_sources WHERE id=?').get(sourceKey(owner,b));
  return row?!!row.enabled:env.CONTENT_REQUIRE_VERIFIED_SOURCES!=='true';
 }
 function registry(req,b){
  const key=env.LEARNING_SOURCE_REGISTRY_KEY,auth=req.headers.authorization||'',provided=auth.startsWith('Bearer ')?auth.slice(7):'';
  const digest=v=>createHash('sha256').update(v).digest();
  if(!key||key.length<32||!provided||!timingSafeEqual(digest(key),digest(provided)))throw fail(401,'需要可信学习服务凭据。');
  if(!b||!id(b.ownerId)||!id(b.sourceId)||!text(b.kind,80)||!text(b.content,100000)||
   b.courseId!==undefined&&(!Number.isSafeInteger(b.courseId)||b.courseId<1)||
   typeof b.enabled!=='boolean'||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0)throw fail(400,'学习来源无效。');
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
 function rosters(){return sql().prepare('SELECT data,revision FROM learning_rosters').all().map(r=>({...JSON.parse(r.data),revision:r.revision}))}
 function roster(courseId){if(!Number.isSafeInteger(courseId)||courseId<1)return;const r=sql().prepare('SELECT data,revision FROM learning_rosters WHERE id=?').get(String(courseId));return r?{...JSON.parse(r.data),revision:r.revision}:undefined}
 function enrolled(a,c){const r=roster(c);return !!r&&(a.role==='学生端'?r.studentIds.includes(a.sub):a.role==='教师端'&&r.teacherIds.includes(a.sub))}
 function share(key){if(!id(key))return;const r=sql().prepare('SELECT data FROM class_shares WHERE id=?').get(key);return r?JSON.parse(r.data):undefined}
 function shareVisible(a,w){return !!w&&!!snapshot(w.snapshotId,w.ownerId)&&w.classShared&&!!roster(w.courseId)?.studentIds.includes(w.ownerId)&&enrolled(a,w.courseId)&&(a.role==='教师端'||w.ownerId===a.sub)}
 function shareRows(){return sql().prepare('SELECT data FROM class_shares').all().map(r=>JSON.parse(r.data))}
 function taskRows(){return sql().prepare('SELECT data FROM class_peer_tasks').all().map(r=>JSON.parse(r.data))}
 function view(a,kind,courseId){
  if(kind==='roster'){
   if(!permitted(a,'courses:manage'))throw fail(403,'需要课程管理权限。');
   const r=roster(courseId);return {roster:r||null};
  }
  if(kind==='mine'){
   if(a.role!=='学生端')throw fail(403,'需要学生权限。');
   return {works:shareRows().filter(w=>w.ownerId===a.sub).map(w=>snapshot(w.snapshotId,w.ownerId)?w:{...w,classShared:false,sourceRevoked:true})};
  }
  if(kind==='class'){
   if(a.role!=='教师端')throw fail(403,'需要教师权限。');
   const works=shareRows().filter(w=>shareVisible(a,w));
   return {works,rosters:rosters().filter(r=>r.teacherIds.includes(a.sub)),tasks:taskRows().filter(t=>works.some(w=>w.id===t.workId)&&enrolled(a,t.courseId))};
  }
  if(kind==='peer'){
   if(a.role!=='学生端')throw fail(403,'需要学生权限。');
   const tasks=taskRows().flatMap(t=>{const w=share(t.workId);return w&&snapshot(w.snapshotId,w.ownerId)&&w.classShared&&roster(t.courseId)?.studentIds.includes(w.ownerId)&&enrolled(a,t.courseId)&&(t.reviewerId===a.sub||w.ownerId===a.sub&&t.submittedAt)?[{...t,work:w}]:[]});
   return {tasks:tasks.filter(t=>!t.cancelledAt)};
  }
  if(kind==='favorites'){
   if(a.role!=='学生端')throw fail(403,'需要学生权限。');
   return {ids:sql().prepare('SELECT work FROM community_favorites WHERE owner=? ORDER BY rowid DESC').all(a.sub).map(r=>r.work)};
  }
  throw fail(400,'查询类型无效。');
 }
 function execute(a,b,publicationVisible,publicationRecord=()=>undefined){
  if(!b||typeof b.action!=='string')throw fail(400,'操作无效。');
  const s=sql();s.exec('BEGIN IMMEDIATE');
  try{
   let result;const time=new Date().toISOString();
   if(b.action==='snapshot'){
    if(a.role!=='学生端'||!id(b.sourceId)||!text(b.content,100000)||!text(b.kind,80)||
     b.courseId!==undefined&&(!Number.isSafeInteger(b.courseId)||b.courseId<1))throw fail(400,'快照内容无效。');
    const data={sourceId:b.sourceId,content:b.content,kind:b.kind,...(b.courseId?{courseId:b.courseId}:{})};
    if(!sourceAllowed(a.sub,data))throw fail(403,'学习来源未通过服务端验证或已撤销。');
    const hash=createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const existing=s.prepare('SELECT data FROM learning_snapshots WHERE owner=? AND hash=?').get(a.sub,hash);
    if(existing)result=JSON.parse(existing.data);
    else{result={id:randomUUID(),ownerId:a.sub,...data,createdAt:time};s.prepare('INSERT INTO learning_snapshots VALUES(?,?,?,?)').run(result.id,a.sub,hash,JSON.stringify(result));event(a,'保存本人提交快照',result.id)}
   }else if(b.action==='roster'){
    if(!permitted(a,'courses:manage'))throw fail(403,'需要课程管理权限。');
    const validIds=xs=>Array.isArray(xs)&&xs.length<=10000&&xs.every(id)&&new Set(xs).size===xs.length;
    if(!Number.isSafeInteger(b.courseId)||b.courseId<1||!validIds(b.studentIds)||!validIds(b.teacherIds)||
     b.studentIds.some(x=>b.teacherIds.includes(x))||!Number.isSafeInteger(b.expectedRevision))throw fail(400,'课程名单无效。');
    const old=roster(b.courseId);
    if((old?.revision||0)!==b.expectedRevision)throw fail(409,'课程授权已更新，请重新加载。');
    result={courseId:b.courseId,studentIds:b.studentIds,teacherIds:b.teacherIds,revision:(old?.revision||0)+1};
    s.prepare('INSERT OR REPLACE INTO learning_rosters VALUES(?,?,?)').run(String(b.courseId),result.revision,JSON.stringify(result));
    event(a,'更新课程授权',String(b.courseId));
   }else if(b.action==='share'){
    if(a.role!=='学生端'||!id(b.id))throw fail(403,'需要学生权限。');
    const old=share(b.id),published=publicationRecord(b.id);
    if(published&&published.ownerId!==a.sub)throw fail(403,'无分享权限。');
    if(old&&old.ownerId!==a.sub)throw fail(403,'无分享权限。');
    if(b.enabled===false){
     if(!old)throw fail(404,'分享记录不存在。');
     result={...old,classShared:false,updatedAt:time};
    }else{
     const snap=snapshot(b.snapshotId,a.sub);
     if(!snap||!snap.courseId||!enrolled(a,snap.courseId)||b.consent!==true||!text(b.title,80)||!text(b.description,1000))
      throw fail(403,'请确认分享授权及课程名单。');
     if(published&&published.snapshotId!==snap.id)throw fail(409,'公开作品使用其他快照，请新建作品。');
     if(old&&old.snapshotId!==snap.id&&taskRows().some(t=>t.workId===b.id))throw fail(409,'已有互评记录，请新建作品。');
     result={id:b.id,ownerId:a.sub,sourceId:snap.sourceId,snapshotId:snap.id,title:b.title.trim(),description:b.description.trim(),
      content:snap.content,kind:snap.kind,courseId:snap.courseId,classShared:true,status:'草稿',serverManaged:true,history:[],updatedAt:time};
    }
    s.prepare('INSERT OR REPLACE INTO class_shares VALUES(?,?,?,?)').run(result.id,a.sub,result.courseId,JSON.stringify(result));event(a,b.enabled===false?'撤销班级分享':'授权班级分享',b.id);
   }else if(b.action==='favorite'){
    if(a.role!=='学生端'||!id(b.id)||typeof b.enabled!=='boolean'||b.enabled&&!publicationVisible(b.id))throw fail(403,'作品暂不可收藏。');
    if(b.enabled)s.prepare('INSERT OR IGNORE INTO community_favorites VALUES(?,?)').run(a.sub,b.id);
    else s.prepare('DELETE FROM community_favorites WHERE owner=? AND work=?').run(a.sub,b.id);
    result={ids:s.prepare('SELECT work FROM community_favorites WHERE owner=? ORDER BY rowid DESC').all(a.sub).map(r=>r.work)};
   }else if(b.action==='assign'){
    const w=share(b.workId);
    if(a.role!=='教师端'||!shareVisible(a,w)||!id(b.reviewerId)||b.reviewerId===w.ownerId||
     !roster(w.courseId)?.studentIds.includes(b.reviewerId)||!text(b.criteria,1000))throw fail(403,'无权安排此互评。');
    const existing=s.prepare('SELECT data FROM class_peer_tasks WHERE share=? AND reviewer=?').get(w.id,b.reviewerId);
    if(existing&&!JSON.parse(existing.data).cancelledAt)throw fail(409,'已安排该学生互评。');
    result={id:randomUUID(),workId:w.id,courseId:w.courseId,reviewerId:b.reviewerId,teacherId:a.sub,criteria:b.criteria.trim(),createdAt:time};
    if(existing)s.prepare('DELETE FROM class_peer_tasks WHERE share=? AND reviewer=?').run(w.id,b.reviewerId);
    s.prepare('INSERT INTO class_peer_tasks VALUES(?,?,?,?)').run(result.id,w.id,b.reviewerId,JSON.stringify(result));event(a,'安排互评',result.id);
   }else if(b.action==='cancel'||b.action==='feedback'){
    if(!id(b.id))throw fail(400,'任务编号无效。');
    const row=s.prepare('SELECT data FROM class_peer_tasks WHERE id=?').get(b.id),t=row&&JSON.parse(row.data),w=t&&share(t.workId);
    if(!t||!w||!snapshot(w.snapshotId,w.ownerId)||!w.classShared||!roster(t.courseId)?.studentIds.includes(w.ownerId)||t.cancelledAt||t.submittedAt||!enrolled(a,t.courseId))throw fail(409,'互评任务已变化。');
    if(b.action==='cancel'){
     if(a.role!=='教师端')throw fail(403,'需要教师权限。');result={...t,cancelledAt:time};
    }else{
     if(a.role!=='学生端'||t.reviewerId!==a.sub||!Number.isInteger(b.score)||b.score<1||b.score>100||!text(b.feedback,1000))throw fail(403,'评价权限或内容无效。');
     if(serverSafety(env).blocked(b.feedback,'社区评论'))throw fail(422,'评价内容未通过安全规则。');
     result={...t,score:b.score,feedback:b.feedback.trim(),submittedAt:time};
    }
    s.prepare('UPDATE class_peer_tasks SET data=? WHERE id=?').run(JSON.stringify(result),t.id);event(a,b.action,t.id);
   }else throw fail(400,'操作无效。');
   s.exec('COMMIT');return result;
  }catch(e){s.exec('ROLLBACK');throw e}
 }
 return {authorize,snapshot,view,execute,registry,shareRecord:share,initialize:()=>{sql()},close(){db?.close()}};
}
const services=new WeakMap();
export function communityLearning(env){let s=services.get(env);if(!s){s=createCommunityLearning(env);services.set(env,s)}return s}
