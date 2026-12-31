import {liveSource,ownedSources,validateSource} from './community-sources.mjs';
import {syncMode} from './teaching/school-sessions.ts';
import {randomUUID,createHash} from 'node:crypto';
import {sharedPool} from './shared-state.mjs';
import {inTransaction} from './teaching/db.ts';
import {marketActor} from './teaching/market-actor.ts';
import {serverSafety,verifyContentAdmin} from './content-safety.mjs';
import {matchSafety} from '../src/safety-engine.mjs';
import {fail,id,text,canReview,checkRegistry,sourceKey,snapshotInput,publicRow,publicationChange} from './community-rules.mjs';

export const trustedKey=(owner,b)=>['学习笔记','附件'].includes(b.sourceType)?null:sourceKey(owner,b);
const member=a=>['学生端','教师端'].includes(a.role);
export function postgresCommunity(env){
 const iss=env.SKILL_SESSION_ISSUER,strict=env.CONTENT_REQUIRE_VERIFIED_SOURCES==='true';
 async function run(actor,work){
  if(actor&&actor.iss!==iss)throw fail(403,'站点身份不一致。');
  return inTransaction(sharedPool(env),async c=>{
   const current=actor?.role==='管理端'?await verifyContentAdmin(c,env,actor,'content:review'):
    actor?await marketActor(c,actor,undefined,!!env.SCHOOL_OIDC_ISSUER):undefined;
   return work(c,current);
  });
 }
 const lock=(c,key,shared=false)=>c.query(`SELECT pg_advisory_xact_lock${shared?'_shared':''}(hashtextextended($1,0))`,
  [JSON.stringify(['community',iss,...key])]);
 async function safety(c){
  const {rules,policies}=await serverSafety(env).read(c);
  return (value,scope='公开发布')=>!matchSafety(rules,policies,value,scope).blocked;
 }
 const acceptable=(allow,w)=>allow(w.title+' '+w.description+' '+w.content);
 async function registry(req,b){
  checkRegistry(env,req,b);
  return run(null,async c=>{
   const source=sourceKey(b.ownerId,b);
   await lock(c,['source',source]);
   const old=(await c.query('SELECT revision FROM teaching.trusted_learning_sources WHERE iss=$1 AND id=$2',[iss,source])).rows[0];
   if((old?.revision??0)!==b.expectedRevision)throw fail(409,'学习来源版本已变化。');
   const revision=b.expectedRevision+1;
   await c.query(`INSERT INTO teaching.trusted_learning_sources(iss,id,enabled,revision) VALUES($1,$2,$3,$4)
    ON CONFLICT(iss,id) DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision`,[iss,source,b.enabled,revision]);
   await learningEvent(c,'learning-service',b.enabled?'登记可信来源':'撤销可信来源',source);
   return {id:source,revision,enabled:b.enabled};
  });
 }
 const now=async c=>(await c.query('SELECT clock_timestamp() AS instant')).rows[0].instant;
 const learningEvent=(c,actor,action,target)=>c.query(`INSERT INTO teaching.community_learning_events(iss,actor,action,target,time)
  VALUES($1,$2,$3,$4,to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`,
  [iss,actor,action,target]);
 async function allowed(c,key){
  if(!key)return true;
  await lock(c,['source',key],true);
  const {rows:[row]}=await c.query('SELECT enabled FROM teaching.trusted_learning_sources WHERE iss=$1 AND id=$2',[iss,key]);
  return row?row.enabled:!strict;
 }
 async function snapshot(c,key,owner){
  if(!id(key))return;
  const {rows:[row]}=await c.query(`SELECT data,source_key FROM teaching.learning_snapshots WHERE iss=$1 AND id=$2 AND owner=$3`,[iss,key,owner]);
  if(row&&await allowed(c,row.source_key))return row.data;
 }
 async function favorites(c,a){
  if(!member(a))throw fail(403,'需要师生账号权限。');
  return {ids:(await c.query('SELECT work FROM teaching.community_favorites WHERE iss=$1 AND owner=$2 ORDER BY seq DESC',[iss,a.sub])).rows.map(r=>r.work)};
 }
 async function learn(actor,b){
  if(typeof b?.action!=='string')throw fail(400,'操作无效。');
  if(['roster','share','assign','cancel','feedback'].includes(b.action))throw fail(410,'作品互评功能已下线。');
  return run(actor,async(c,a)=>{
   if(b.action==='snapshot'){
    const data=snapshotInput(a,b),key=trustedKey(a.sub,data);
    if(await validateSource(c,a,data)&&key){
     await lock(c,['source',key]);
     const added=await c.query(`INSERT INTO teaching.trusted_learning_sources(iss,id,enabled,revision)
       VALUES($1,$2,true,1) ON CONFLICT DO NOTHING`,[iss,key]);
     if(added.rowCount)await learningEvent(c,a.sub,'核验本人学习来源',key);
    }
    if(!await allowed(c,key))throw fail(403,'学习来源未通过服务端验证或已撤销。');
    const hash=createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const entry={id:randomUUID(),ownerId:a.sub,...data,createdAt:(await now(c)).toISOString()};
    const inserted=await c.query(`INSERT INTO teaching.learning_snapshots(iss,id,owner,hash,data,source_key)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(iss,owner,hash) DO NOTHING`,[iss,entry.id,a.sub,hash,entry,key]);
    if(!inserted.rowCount)return (await c.query('SELECT data FROM teaching.learning_snapshots WHERE iss=$1 AND owner=$2 AND hash=$3',[iss,a.sub,hash])).rows[0].data;
    await learningEvent(c,a.sub,'保存本人提交快照',entry.id);
    return entry;
   }
   if(b.action!=='favorite')throw fail(400,'操作无效。');
   if(!member(a)||!id(b.id)||typeof b.enabled!=='boolean')throw fail(403,'作品暂不可收藏。');
   await lock(c,['work',b.id],true);
   if(b.enabled&&!await visible(c,b.id))throw fail(403,'作品暂不可收藏。');
   await c.query(b.enabled?'INSERT INTO teaching.community_favorites(iss,owner,work) VALUES($1,$2,$3) ON CONFLICT DO NOTHING':
    'DELETE FROM teaching.community_favorites WHERE iss=$1 AND owner=$2 AND work=$3',[iss,a.sub,b.id]);
   return favorites(c,a);
  });
 }
 // Inspect the live source, owner and snapshot together. One join for the
 // feed avoids fetching one policy and one source per publication.
 // Use the same roster clock, holds and live identity for both public feeds.
 const liveAuthor=required=>`a.enabled AND a.role IN ('学生端','教师端') AND coalesce(i.active,NOT ${required})
   AND NOT EXISTS(SELECT FROM teaching.school_holds h WHERE h.iss=$1 AND h.active AND h.target IN ('',a.id))
   AND NOT EXISTS(SELECT FROM teaching.school_sync_policy p WHERE p.iss=$1 AND ${syncMode()}<>'current')`;
 async function entries(c,key){
  const {rows}=await c.query(`SELECT p.data,p.revision,s.source_key,
     s.data->>'sourceId'=p.data->>'sourceId' AND s.data->>'content'=p.data->>'content'
     AND ${liveAuthor('$4')} AND ${liveSource} AS verified,
     (s.source_key IS NULL OR coalesce(t.enabled,NOT $3)) AS trusted
   FROM teaching.community_publications p JOIN teaching.learning_snapshots s
    ON s.iss=p.iss AND s.owner=p.owner AND s.id=p.snapshot_id
   LEFT JOIN teaching.trusted_learning_sources t ON t.iss=p.iss AND t.id=s.source_key
   LEFT JOIN teaching.accounts a ON a.iss=p.iss AND a.id=p.owner
   LEFT JOIN teaching.school_identities i ON i.iss=p.iss AND i.account_id=p.owner
   WHERE p.iss=$1 AND ($2::text IS NULL OR p.id=$2) ORDER BY p.seq DESC`,[iss,key??null,strict,!!env.SCHOOL_OIDC_ISSUER]);
  return rows;
 }
 async function list(view,actor){
  return run(actor,async(c,a)=>{
   const allow=await safety(c);
   if(view!=='public'&&!(view==='review'&&canReview(a)||view==='workspace'&&a&&member(a)))throw fail(403,'无访问权限。');
   const rows=await entries(c);
   return rows.flatMap(({data:w,verified,trusted})=>{
    const sourceRevoked=!verified||!trusted,publicationBlocked=sourceRevoked||!acceptable(allow,w);
    if(w.status==='已删除'||w.status==='草稿'&&!(view==='workspace'&&w.ownerId===a.sub))return [];
    if(view==='review')return [{...w,sourceRevoked,publicationBlocked}];
    if(view==='workspace'&&w.ownerId===a.sub)return [{...w,sourceRevoked,publicationBlocked}];
    return !publicationBlocked&&w.status==='已公开'?[publicRow(w)]:[];
   });
  });
 }
 async function visible(c,key,allow){
  if(!id(key))return false;
  const [row]=await entries(c,key);
  return !!row&&row.verified&&row.data.status==='已公开'&&await allowed(c,row.source_key)&&acceptable(allow??await safety(c),row.data);
 }
 async function comments(work){
  return run(null,async c=>{
   const allow=await safety(c);
   if(!await visible(c,work,allow))throw fail(404,'作品暂不可访问。');
   const {rows}=await c.query(`SELECT m.data FROM teaching.community_comments m
    JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.owner
    LEFT JOIN teaching.school_identities i ON i.iss=m.iss AND i.account_id=m.owner
    WHERE m.iss=$1 AND m.work=$2 AND ${liveAuthor('$3')} ORDER BY m.seq DESC`,[iss,work,!!env.SCHOOL_OIDC_ISSUER]);
   return rows.map(r=>r.data).filter(r=>allow(r.text,'社区评论'));
  });
 }
 async function execute(actor,b){
  if(!id(b?.id))throw fail(400,'请求参数无效。');
  return run(actor,async(c,a)=>{
   await lock(c,['work',b.id]);
   const instant=await now(c),time=instant.toISOString();
   const event=action=>c.query('INSERT INTO teaching.community_events(iss,work,actor,action,time) VALUES($1,$2,$3,$4,$5)',[iss,b.id,a.sub,action,time]);
   if(['review','submit','withdraw','draft','delete-draft'].includes(b.action)){
    const [row]=await entries(c,b.id);
    if(b.action==='delete-draft'){
     if(!member(a)||!row||row.data.ownerId!==a.sub||row.data.status!=='草稿'||row.revision!==b.expectedRevision)
      throw fail(409,'草稿状态已变化，请刷新。');
     // Retain a tombstone so that an offline retry cannot recreate it.
     await c.query(`UPDATE teaching.community_publications SET revision=revision+1,
       data=jsonb_build_object('id',id,'ownerId',owner,'snapshotId',snapshot_id,'status','已删除')
       WHERE iss=$1 AND id=$2`,[iss,b.id]);
     await event('删除个人草稿');
     return {deleted:true};
    }
    const snap=['draft','submit'].includes(b.action)?await snapshot(c,b.snapshotId,a.sub):undefined;
    if(snap)await validateSource(c,a,snap);
    const verified=row?.verified&&await allowed(c,row.source_key);
    const allow=await safety(c);
    const {work,action}=publicationChange(a,b,row?.data,time,snap,w=>acceptable(allow,w),()=>verified);
    const revision=(row?.revision??0)+1;
    const data={...work,updatedAt:time,serverRevision:revision,serverManaged:true};
    await c.query(`INSERT INTO teaching.community_publications(iss,id,owner,revision,data,snapshot_id) VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT(iss,id) DO UPDATE SET revision=excluded.revision,data=excluded.data,snapshot_id=excluded.snapshot_id,seq=DEFAULT`,
     [iss,b.id,data.ownerId,revision,data,data.snapshotId]);
    await event(action);
    return data;
   }
   if(b.action==='comment'){
    const allow=await safety(c);
    if(!member(a)||!await visible(c,b.id,allow))throw fail(403,'作品暂不可评论。');
    if(!id(b.commentId)||!text(b.text,1000))throw fail(400,'评论内容无效。');
    if(!allow(b.text,'社区评论'))throw fail(422,'评论未通过内容安全规则。');
    await lock(c,['comment',b.commentId]);
    await lock(c,['rate',a.sub]);
    const {rows:[prior]}=await c.query('SELECT data FROM teaching.community_comments WHERE iss=$1 AND id=$2',[iss,b.commentId]);
    if(prior){
     if(prior.data.workId!==b.id||prior.data.userId!==a.sub||prior.data.text!==b.text.trim())throw fail(409,'评论编号冲突。');
     return prior.data;
    }
    const {rows:[count]}=await c.query(`SELECT count(*)::int AS n FROM teaching.community_comments
     WHERE iss=$1 AND owner=$2 AND data->>'time'>$3`,[iss,a.sub,new Date(instant.getTime()-60000).toISOString()]);
    if(count.n>=30)throw fail(429,'评论过于频繁，请稍后重试。');
    const data={id:b.commentId,workId:b.id,userId:a.sub,kind:'评论',text:b.text.trim(),time};
    await c.query('INSERT INTO teaching.community_comments(iss,id,work,owner,data) VALUES($1,$2,$3,$4,$5)',[iss,b.commentId,b.id,a.sub,data]);
    await event('发表评论');
    return data;
   }
   if(b.action==='delete-comment'){
    if(!member(a)||!id(b.commentId))throw fail(403,'无删除权限。');
    const deleted=await c.query('DELETE FROM teaching.community_comments WHERE iss=$1 AND id=$2 AND work=$3 AND owner=$4',[iss,b.commentId,b.id,a.sub]);
    if(!deleted.rowCount)throw fail(403,'无删除权限。');
    await event('删除评论');
    return {deleted:true};
   }
   throw fail(400,'操作无效。');
  });
 }
 const base={initialize(){},close(){}};
 return {learning:{...base,execute:learn,registry,snapshot:(k,owner)=>run(null,c=>snapshot(c,k,owner)),
  view:(actor,kind)=>run(actor,(c,a)=>{
   if(kind==='sources')return ownedSources(c,a).then(sources=>({sources}));
   if(kind==='favorites')return favorites(c,a);
   if(['roster','mine','class','peer'].includes(kind))throw fail(410,'作品互评功能已下线。');
   throw fail(400,'查询类型无效。');
  })},publications:{...base,list,execute,comments,record:key=>run(null,async c=>(await entries(c,key))[0]?.data),
  isVisible:key=>run(null,c=>visible(c,key))}};
}
