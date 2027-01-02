import type {PoolClient} from 'pg';
import {z} from 'zod';
import {lockSchool} from './db.ts';
import {taskSession} from './school-sessions.ts';
import type {AgentInput} from '../../shared/agent-api.ts';
import type {PublicationPolicy} from './library-graph.ts';
import {resolveMaterials} from './agent-materials.ts';
import {fail,TeachingError,type Actor} from './context.ts';

// The regular conversation worker already verifies dispatch, settlement, session
// and materials. We additionally require an explicit *private* avatar and an
// ordinary, single-person room. Never reinterpret a teacher's course Q&A,
// market buyer's private chat, group chat or Studio artifact as this evidence.
const verified=`
 FROM teaching.conversation_tasks t JOIN teaching.conversations r ON r.iss=t.iss AND r.id=t.room_id
 JOIN teaching.conversation_messages q ON q.iss=r.iss AND q.room_id=r.id AND q.seq=t.message_seq AND q.task_id=t.id AND q.role='user'
 JOIN teaching.conversation_messages a ON a.iss=r.iss AND a.room_id=r.id AND a.task_id=t.id AND a.role='assistant'
 JOIN teaching.conversation_members m ON m.iss=r.iss AND m.room_id=r.id AND m.account_id=r.owner_id AND m.role=r.owner_role
 JOIN teaching.accounts u ON u.iss=r.iss AND u.id=m.account_id AND u.role=m.role AND u.enabled
 JOIN teaching.avatars v ON v.iss=r.iss AND v.owner_id=u.id AND v.owner_role=u.role AND NOT v.archived
 AND t.plan#>>'{selection,avatar,avatarId}'=v.id::text AND t.plan#>>'{selection,avatar,avatarRevision}'=v.revision::text
 JOIN teaching.avatar_revisions vr ON vr.iss=v.iss AND vr.avatar_id=v.id AND vr.revision=v.revision
 LEFT JOIN LATERAL (SELECT revision,links,mcp FROM teaching.avatar_mounts
   WHERE iss=v.iss AND avatar_id=v.id ORDER BY revision DESC LIMIT 1) mounts ON true
 JOIN teaching.interaction_consent s ON s.realm=$1 AND s.iss=r.iss AND s.owner_id=u.id AND s.owner_role=u.role
 LEFT JOIN teaching.memory_settings p ON p.realm=s.realm AND p.k='policy'
 LEFT JOIN teaching.memory_settings pref ON pref.realm=s.realm AND pref.k='user:'||s.owner_id`;
const strict="COALESCE(t.plan#>'{selection,knowledgeOnly}'='true'::jsonb,false)";
const eligible=`
 s.iss=$2 AND s.owner_id=$3 AND s.owner_role=$4 AND s.since IS NOT NULL AND t.created_at>=s.since
 AND COALESCE((p.value::jsonb->>'auto')::boolean,true) AND COALESCE((p.value::jsonb->>'read')::boolean,true)
 AND NOT (COALESCE(pref.value::jsonb->'disabled','[]'::jsonb) ?| ARRAY['avatar:'||v.id::text,
   'avatar:'||((('x'||right(replace(v.id::text,'-',''),13))::bit(52)::bigint)+1)::text])
 AND r.owner_id=t.author_id AND r.owner_role=t.author_role AND u.id=q.author_id AND u.id=a.author_id
 AND t.session_ref IS NOT NULL AND m.removed_at IS NULL AND m.archived_at IS NULL AND NOT r.market AND NOT r.is_group
 AND r.course_id IS NULL AND r.discussion_id IS NULL AND t.course_id IS NULL
 AND NOT EXISTS (SELECT FROM teaching.conversation_members other WHERE other.iss=r.iss AND other.room_id=r.id AND other.account_id<>u.id)
 AND NOT EXISTS (SELECT FROM teaching.conversation_tasks studio WHERE studio.iss=r.iss AND studio.room_id=r.id AND studio.plan ? 'personalStudio')
 AND NOT (t.plan ? 'market') AND NOT (t.plan ? 'avatarTest') AND t.status='completed' AND t.points IS NOT NULL AND t.dispatched_at IS NOT NULL AND t.request_digest IS NOT NULL
 AND t.plan#>>'{selection,avatar,mountRevision}'=COALESCE(mounts.revision,0)::text
 AND ((((t.plan->'selection')-'avatar'-'resources'-'memory')='{}'::jsonb AND COALESCE(t.plan#>'{selection,resources}','[]')='[]'
  AND COALESCE(t.plan#>'{selection,memory}','false')='false' AND t.references_used->'citations'='[]' AND NOT(t.references_used ? 'voice')
  AND COALESCE(mounts.links,'[]')='[]')
  OR (${strict} AND ((t.plan->'selection')-'avatar'-'knowledgeOnly')='{}'::jsonb
   AND t.references_used ? 'groundedHashes' AND jsonb_array_length(t.references_used->'citations')=1
   AND mounts.links @> jsonb_build_array(jsonb_build_object('resourceId',t.references_used#>'{citations,0,resourceId}','revision',t.references_used#>'{citations,0,revision}'))))
 AND COALESCE(mounts.mcp,'[]')='[]' AND q.attachments='[]' AND a.attachments='[]'
 AND btrim(q.body)<>'' AND btrim(a.body)<>'' AND (q.body||' '||a.body) !~* '(密码|口令|身份证|银行卡|验证码|密钥|secret|password|token|api.?key|[0-9]{7,})'`;
const scope='realm=$1 AND iss=$2 AND owner_id=$3 AND owner_role=$4';
const from=verified+`
 JOIN teaching.interaction_records e ON e.realm=s.realm AND e.iss=s.iss AND e.owner_id=s.owner_id AND e.owner_role=s.owner_role AND e.task_id=t.id
 WHERE `+eligible+` AND (e.expires IS NULL OR e.expires>statement_timestamp())
 AND (COALESCE((p.value::jsonb->>'days')::int,0)=0 OR e.created+make_interval(days=>(p.value::jsonb->>'days')::int)>statement_timestamp())`;
const changed=()=>fail(409,'互动记忆或来源已变化，请刷新后重试。');
const sensitive=/(密码|口令|身份证|银行卡|验证码|密钥|secret|password|token|api.?key|\d{7,})/i;
const fields={owner:z.string(),role:z.string(),action:z.literal('memory').optional()};
const version=z.int().nonnegative().max(2147483646);
const command=z.discriminatedUnion('op',[
 z.strictObject({...fields,op:z.literal('interaction-list'),page:z.int().min(1).max(100000).optional()}),
 z.strictObject({...fields,op:z.literal('interaction-consent'),enabled:z.boolean(),version}),
 z.strictObject({...fields,op:z.literal('interaction-delete'),id:z.uuid(),version}),
 z.strictObject({...fields,op:z.literal('interaction-edit'),id:z.uuid(),version,content:z.string().trim().min(1).max(4000).refine(s=>!s.includes('\0')&&!sensitive.test(s))}),
]);
const identity=(realm:string,a:Actor)=>[realm,a.iss,a.sub,a.role];
const activePolicy=(client:PoolClient,realm:string)=>client.query(`
 SELECT COALESCE((value::jsonb->>'read')::boolean,true) AND COALESCE((value::jsonb->>'auto')::boolean,true) AS allowed
 FROM teaching.memory_settings WHERE realm=$1 AND k='policy'`,[realm]);

// Called ONLY on the original verified completion, inside the assistant-message
// commit. No API accepts create/capture data and opening the panel does not
// replay before-consent turns, stale tasks or previously erased records.
export async function captureInteraction(c:PoolClient,realm:string,a:Actor,id:string){
 const params=identity(realm,a);
 const consent=await c.query('SELECT since FROM teaching.interaction_consent WHERE '+scope+' AND since IS NOT NULL FOR SHARE',params);
 if(!consent.rowCount)return;
 await c.query(`INSERT INTO teaching.interaction_records(realm,iss,owner_id,owner_role,task_id,expires)
 SELECT s.realm,s.iss,s.owner_id,s.owner_role,t.id,clock_timestamp()+make_interval(days=>NULLIF((p.value::jsonb->>'days')::int,0))
 `+verified+' WHERE '+eligible+` AND t.id=$5 AND EXISTS(SELECT FROM teaching.school_sessions ss WHERE ss.iss=t.iss AND ss.account_id=t.author_id
  AND ss.role=t.author_role AND ss.session_digest=t.session_ref AND 'memory:use'=ANY(ss.permissions) AND ss.expires_at>clock_timestamp())
  ON CONFLICT DO NOTHING`,[...params,id]);
}

// Shortening the retention window also shortens existing pointers and edited
// notes. A later extension must not resurrect already expired evidence.
export async function limitInteractionRetention(c:PoolClient,realm:string,days:number){
 if(days>0)await c.query(`UPDATE teaching.interaction_records SET expires=created+make_interval(days=>$2)
  WHERE realm=$1 AND (expires IS NULL OR expires>created+make_interval(days=>$2))`,[realm,days]);
 await c.query('DELETE FROM teaching.interaction_records WHERE realm=$1 AND expires<=statement_timestamp()',[realm]);
}

export async function clearInteractions(c:PoolClient,realm:string,a:Actor){
 const params=identity(realm,a);
 await c.query('UPDATE teaching.interaction_consent SET since=NULL,version=version+1 WHERE '+scope+' AND since IS NOT NULL',params);
 await c.query('DELETE FROM teaching.interaction_records WHERE '+scope,params);
}

// A pointer may not disclose even its existence after source withdrawal.
 // Check original private avatar, entire pinned mount and formal publication rules.
async function authorizedStrict(c:PoolClient,a:Actor,params:string[],policy?:PublicationPolicy,task?:string){
 const {rows}=await c.query<{selection:AgentInput}>(`SELECT DISTINCT t.plan->'selection' AS selection `+from+' AND '+strict+
  (task?' AND e.task_id=$5':'')+' ORDER BY selection',task?[...params,task]:params);
 const ids:string[]=[];
 for(const {selection} of rows){
  try{
   const {sources}=await resolveMaterials(c,a,selection,policy,true,true);
   if(selection.avatar&&sources.some(s=>s.kind==='knowledge'))ids.push(selection.avatar.avatarId);
  }catch(error){
   if(!(error instanceof TeachingError&&[400,403,404,409].includes(error.status)))throw error;
  }
 }
 return ids;
}
const inScope=' AND (NOT '+strict+' OR v.id=ANY($7::uuid[]))';
export async function interactionMemory(c:PoolClient,realm:string,a:Actor&{exp?:number},raw:unknown,policy?:PublicationPolicy){
 if(!taskSession(a))fail(403,'互动记忆需要正式学校登录。');
 if(!['教师端','学生端'].includes(a.role)||!a.permissions?.includes('memory:use'))fail(403,'仅本人可管理互动记忆。');
 const parsed=command.safeParse(raw);
 if(!parsed.success)fail(400,'互动记忆请求包含无效参数。');
 const b=parsed.data;
 if(b.owner!==a.sub||b.role!==a.role)fail(403,'会话身份不匹配。');
 await lockSchool(c,a);
 if(!a.exp||a.exp<=Date.now()/1000)fail(401,'请重新登录学校账号。');
 const params=identity(realm,a);
 await c.query('DELETE FROM teaching.interaction_records WHERE '+scope+' AND expires<=statement_timestamp()',params);
 const {rows:[current]}=await c.query('SELECT since,version FROM teaching.interaction_consent WHERE '+scope,params);
 const allowed=(await activePolicy(c,realm)).rows[0]?.allowed!==false;
 if(b.op==='interaction-consent'){
  if(b.version!==(current?.version??0))return changed();
  if(b.enabled&&!allowed)fail(403,'管理员已关闭互动记忆。');
  if(b.enabled===!!current?.since)return {ok:true};
  if(!current)await c.query('INSERT INTO teaching.interaction_consent VALUES($1,$2,$3,$4,clock_timestamp(),1)',params);
  else if(!b.enabled)await clearInteractions(c,realm,a);
  else await c.query('UPDATE teaching.interaction_consent SET since=clock_timestamp(),version=version+1 WHERE '+scope,params);
  return {ok:true};
 }
 if(b.op==='interaction-list'){
  const page=b.page??1,pageSize=20;
  const base={page,pageSize,enabledSince:current?.since?.toISOString()??null,version:current?.version??0,
   supportedKinds:['普通会话'],semanticAvailable:false,policyEnabled:allowed};
  if(!current?.since||!allowed)return {...base,rows:[],total:0};
  const granted=await authorizedStrict(c,a,params,policy);
  const {rows:[result]}=await c.query(`WITH matched AS MATERIALIZED (SELECT e.task_id AS id,v.id AS "avatarId",vr.name AS "avatarName",
   u.name AS "participantName",u.id AS "participantId",r.id AS room,a.seq,e.version,e.edited,e.created,e.changed,a.created_at AS answered,
   ${strict} AS "sourceOnly",CASE WHEN NOT ${strict} THEN left(q.body,240) END AS question,
   CASE WHEN NOT ${strict} THEN left(a.body,500) END AS answer `+from+inScope+`)
   SELECT (SELECT count(*)::int FROM matched) AS total,ARRAY(SELECT to_jsonb(x) FROM matched x ORDER BY created DESC,id LIMIT $5 OFFSET $6) AS rows`,
   [...params,pageSize,(page-1)*pageSize,granted]);
  const rows=result.rows.map((r:{id:string;avatarId:string;avatarName:string;participantId:string;participantName:string;room:string;seq:number;
   sourceOnly:boolean;version:number;edited:string|null;created:string;changed:string;answered:string;question:string;answer:string})=>{
   const ref=r.room+':'+r.seq,kind='普通会话';
   return {id:r.id,avatarId:r.avatarId,avatarName:r.avatarName,participantId:r.participantId,participantName:r.participantName,
    kind,kinds:[kind],sourceOnly:r.sourceOnly,title:r.avatarName+' · 互动记忆',content:r.sourceOnly?'来自该分身一条已核验的知识问答；请在原会话查看。':r.edited??'提问：'+r.question+'\n回复：'+r.answer,
    sourceRef:ref,sourceRefs:[ref],sourceTurns:r.sourceOnly?[]:[{ref,kind,question:r.question,answer:r.answer,time:r.answered}],
    turns:1,createdAt:r.created,updatedAt:r.changed,enabled:true,version:r.version};
  });
  return {...base,total:result.total,rows};
 }
 if(!allowed||!current?.since)return changed();
 const granted=await authorizedStrict(c,a,params,policy,b.id);
 const checked=await c.query('SELECT e.task_id,'+strict+' AS strict '+from+inScope+' AND e.task_id=$5 AND e.version=$6 FOR UPDATE OF e FOR SHARE OF v,m,t,r', [...params,b.id,b.version,granted]);
 if(!checked.rowCount)return changed();
 if(checked.rows[0].strict&&b.op==='interaction-edit')fail(400,'知识问答只保存原会话引用，不能编辑或复制成记忆正文。');
 if(b.op==='interaction-delete')await c.query('DELETE FROM teaching.interaction_records WHERE '+scope+' AND task_id=$5',[...params,b.id]);
 else await c.query('UPDATE teaching.interaction_records SET edited=$6,version=version+1,changed=clock_timestamp() WHERE '+scope+' AND task_id=$5',[...params,b.id,b.content]);
 return {ok:true};
}
