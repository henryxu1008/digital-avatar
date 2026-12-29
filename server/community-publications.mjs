import {communityLearning} from './community-learning.mjs';
import {publicOutlineContent} from '../shared/studio-outline.mjs';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {authenticate} from './skill-gateway.mjs';
import {serverSafety} from './content-safety.mjs';
const fail=(status,message)=>Object.assign(Error(message),{status});
const id=v=>typeof v==='string'&&/^[-\w.:]{1,128}$/.test(v);
const text=(v,max)=>typeof v==='string'&&!!v.trim()&&v.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const canReview=a=>a?.role==='管理端'&&Array.isArray(a.permissions)&&a.permissions.some(p=>p==='content:review'||p==='*');
export function createCommunityPublicationService(env=process.env){
 let db;
 function storage(){
  if(!env.CONTENT_PUBLICATION_DB||!env.CONTENT_SAFETY_DB)throw fail(503,'公开作品服务尚未配置。');
  if(!db){if(env.CONTENT_PUBLICATION_DB!==':memory:')mkdirSync(dirname(env.CONTENT_PUBLICATION_DB),{recursive:true,mode:0o700});
   db=new DatabaseSync(env.CONTENT_PUBLICATION_DB);
   db.exec('CREATE TABLE IF NOT EXISTS community_publications(id TEXT PRIMARY KEY, owner TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS community_comments(id TEXT PRIMARY KEY, work TEXT NOT NULL, owner TEXT NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS community_comments_work ON community_comments(work); CREATE TABLE IF NOT EXISTS community_events(seq INTEGER PRIMARY KEY AUTOINCREMENT, work TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, time TEXT NOT NULL)')}
  return db;
 }
 function authorize(req){
  if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||
   req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  return authenticate(req,env);
 }
 function read(key){const row=storage().prepare('SELECT data,revision FROM community_publications WHERE id=?').get(key);return row?{...JSON.parse(row.data),serverRevision:row.revision}:undefined}
 function safe(w){return !serverSafety(env).blocked(w.title+' '+w.description+' '+w.content,'公开发布')}
 function verified(w){const snap=communityLearning(env).snapshot(w.snapshotId,w.ownerId);return !!snap&&snap.sourceId===w.sourceId&&snap.content===w.content}
 function visible(w){return w.status==='已公开'&&verified(w)&&safe(w)}
 function write(w,actor,action){
  const sql=storage(),revision=(read(w.id)?.serverRevision||0)+1,time=new Date().toISOString();
  const row={...w,updatedAt:time,serverRevision:revision,serverManaged:true};
  sql.prepare('INSERT OR REPLACE INTO community_publications VALUES(?,?,?,?)').run(w.id,w.ownerId,revision,JSON.stringify(row));
  sql.prepare('INSERT INTO community_events(work,actor,action,time) VALUES(?,?,?,?)').run(w.id,actor.sub,action,time);
  return row;
 }
 // Keep the stored snapshot unchanged for source verification and revocation.
 function publicRow(w){return {...w,content:publicOutlineContent(w.content,w.kind),sourceId:'',snapshotId:undefined,history:[],reviewReason:undefined,reviewedAt:undefined,reviewerId:undefined}}
 function list(view,actor){
  const rows=storage().prepare('SELECT data FROM community_publications ORDER BY rowid DESC').all().map(r=>JSON.parse(r.data));
  if(view==='public')return rows.filter(visible).map(publicRow);
  if(view==='review'){if(!canReview(actor))throw fail(403,'无作品审核权限。');return rows.map(w=>({...w,sourceRevoked:!verified(w),publicationBlocked:!verified(w)||!safe(w)}))}
  if(view==='workspace'&&['学生端','教师端'].includes(actor.role))return rows.filter(w=>w.ownerId===actor.sub||visible(w)).map(w=>w.ownerId===actor.sub?{...w,publicationBlocked:!safe(w)}:publicRow(w));
  throw fail(403,'无访问权限。');
 }
 function comments(work,actor){
  const w=read(work);if(!w||!visible(w))throw fail(404,'作品暂不可访问。');
  return storage().prepare('SELECT data FROM community_comments WHERE work=? ORDER BY rowid DESC').all(work).map(r=>JSON.parse(r.data));
 }
 function execute(actor,b){
  if(!b||!id(b.id))throw fail(400,'请求参数无效。');
  communityLearning(env).initialize();
  const sql=storage();sql.exec('BEGIN IMMEDIATE');
  try{
   const w=read(b.id),time=new Date().toISOString();let result;
   if(b.action==='submit'){
    if(!['学生端','教师端'].includes(actor.role)||w&&w.ownerId!==actor.sub)throw fail(403,'无提交权限。');
    if(w&&(!['审核未通过','已撤回'].includes(w.status)||b.expectedRevision!==w.serverRevision))throw fail(409,'作品状态已变化，请刷新。');
    if(!w&&b.expectedRevision!==0)throw fail(409,'作品版本无效。');
    const x=b.work,snap=communityLearning(env).snapshot(b.snapshotId,actor.sub);
    if(!snap||!x||snap.sourceId!==x.sourceId||snap.sourceType!==x.sourceType||JSON.stringify(snap.sourceFileNames||[])!==JSON.stringify(x.sourceFileNames||[])||snap.content!==x.content||snap.kind!==x.kind||snap.courseId!==x.courseId)throw fail(403,'请先保存本人学习内容快照。');
    if(b.consent!==true||!x||!id(x.sourceId)||!text(x.title,80)||!text(x.description,1000)||!text(x.content,100000)||
     x.courseId!==undefined&&(!Number.isSafeInteger(x.courseId)||x.courseId<1)||x.kind!==undefined&&!text(x.kind,80))throw fail(400,'作品内容或授权无效。');
    const candidate={id:b.id,ownerId:actor.sub,sourceId:x.sourceId,...(x.sourceType?{sourceType:x.sourceType}:{}),...(x.sourceFileNames?.length?{sourceFileNames:x.sourceFileNames}:{}),snapshotId:snap.id,title:x.title.trim(),description:x.description.trim(),content:x.content,
     ...(x.kind?{kind:x.kind}:{}),...(x.courseId?{courseId:x.courseId}:{}),status:'待审核',
     history:[...(w?.history||[]),{status:'待审核',time}]};
    if(!safe(candidate))throw fail(422,'作品未通过公开内容安全规则。');
    result=write(candidate,actor,'提交公开审核');
   }else if(b.action==='withdraw'){
    if(!w||w.ownerId!==actor.sub||!['学生端','教师端'].includes(actor.role))throw fail(403,'无撤回权限。');
    if(!['待审核','已公开'].includes(w.status)||b.expectedRevision!==w.serverRevision)throw fail(409,'作品状态已变化，请刷新。');
    result=write({...w,status:'已撤回',history:[...w.history,{status:'已撤回',time}]},actor,'撤回公开');
   }else if(b.action==='review'){
    if(!canReview(actor))throw fail(403,'无作品审核权限。');
    if(!w||w.status!=='待审核'||b.expectedRevision!==w.serverRevision)throw fail(409,'作品状态已变化，请刷新。');
    if(typeof b.approved!=='boolean'||!text(b.reason,1000))throw fail(400,'请填写审核意见。');
    if(b.approved&&(!verified(w)||!safe(w)))throw fail(422,'作品未通过公开内容安全规则。');
    const status=b.approved?'已公开':'审核未通过',reason=b.reason.trim();
    result=write({...w,status,reviewReason:reason,reviewedAt:time,reviewerId:actor.sub,history:[...w.history,{status,time,reason}]},actor,status);
   }else if(b.action==='comment'){
    const target=read(b.id);
    if(!['学生端','教师端'].includes(actor.role)||!target||!visible(target))throw fail(403,'作品暂不可评论。');
    if(!id(b.commentId)||!text(b.text,1000))throw fail(400,'评论内容无效。');
    if(serverSafety(env).blocked(b.text,'社区评论'))throw fail(422,'评论未通过内容安全规则。');
    const existing=sql.prepare('SELECT owner,data FROM community_comments WHERE id=?').get(b.commentId);
    if(existing){const prior=JSON.parse(existing.data);if(existing.owner!==actor.sub||prior.workId!==b.id||prior.text!==b.text.trim())throw fail(409,'评论编号冲突。');result=prior}
    else{
     const count=sql.prepare("SELECT count(*) AS n FROM community_comments WHERE owner=? AND json_extract(data,'$.time')>?").get(actor.sub,new Date(Date.now()-60000).toISOString()).n;
     if(count>=30)throw fail(429,'评论过于频繁，请稍后重试。');
     result={id:b.commentId,workId:b.id,userId:actor.sub,kind:'评论',text:b.text.trim(),time};
     sql.prepare('INSERT INTO community_comments VALUES(?,?,?,?)').run(result.id,b.id,actor.sub,JSON.stringify(result));
     sql.prepare('INSERT INTO community_events(work,actor,action,time) VALUES(?,?,?,?)').run(b.id,actor.sub,'发表评论',time);
    }
   }else if(b.action==='delete-comment'){
    if(!id(b.commentId))throw fail(400,'评论编号无效。');
    const row=sql.prepare('SELECT owner,work FROM community_comments WHERE id=?').get(b.commentId);
    if(!row||row.owner!==actor.sub||row.work!==b.id||!['学生端','教师端'].includes(actor.role))throw fail(403,'无删除权限。');
    sql.prepare('DELETE FROM community_comments WHERE id=?').run(b.commentId);
    sql.prepare('INSERT INTO community_events(work,actor,action,time) VALUES(?,?,?,?)').run(b.id,actor.sub,'删除评论',time);result={deleted:true};
   }else throw fail(400,'操作无效。');
   sql.exec('COMMIT');return result;
  }catch(e){sql.exec('ROLLBACK');throw e}
 }
 return {authorize,list,comments,execute,record:read,initialize:()=>{storage()},isVisible:key=>{const w=read(key);return !!w&&visible(w)},close(){db?.close()}};
}
const services=new WeakMap();
export function communityPublications(env){let svc=services.get(env);if(!svc){svc=createCommunityPublicationService(env);services.set(env,svc)}return svc}
