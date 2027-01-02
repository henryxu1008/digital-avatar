import type {PoolClient} from 'pg';
import {freeReplySourceSchema,type FreeReplySource,type ResourceInput,type ResourceReceipt} from '../../shared/resource-api.ts';
import {lockSchool} from './db.ts';
import {fail,type Actor} from './context.ts';
import {avatarMounts,resolvePins} from './resource-read.ts';
import {requireMcpPins} from './school-tool-catalog.ts';
import type {PublicationPolicy} from './library-graph.ts';

const denied=()=>fail(409,'原对话、目标分身或知识库授权已变化，请重新打开核对。');
// Resolve the completed, ordinary (not course, product or Studio) turn by
// its server sequence. Edited private text is a separate artifact, never an
// update of the model's message, usage record or generation receipt.
export async function confirmFreeReply(c:PoolClient,actor:Actor,raw:unknown){
 const parsed=freeReplySourceSchema.safeParse(raw);
 if(!parsed.success||!['学生端','教师端'].includes(actor.role))return denied();
 const source=parsed.data;
 await lockSchool(c,actor);
 const avatar=await c.query('SELECT 1 FROM teaching.avatars WHERE iss=$1 AND id=$2 AND owner_id=$3 AND owner_role=$4 AND NOT archived FOR SHARE',
  [actor.iss,source.avatarId,actor.sub,actor.role]);
 if(!avatar.rowCount)return denied();
 const row=await originalFreeTurn(c,actor,source);
 return {source,prompt:row.prompt};
}
export async function originalFreeTurn(c:PoolClient,actor:Actor,source:{roomId:string;seq:number}){
 if(!['学生端','教师端'].includes(actor.role))return denied();
 await lockSchool(c,actor);
 // Message rows are immutable (041); the Web role correctly has no UPDATE
 // grant on them. Lock only the room, member and task state that can change
 // authorization or the settled receipt, never request row locks on messages.
 const {rows:[row]}=await c.query<{prompt:string}>(`
 SELECT q.body AS prompt FROM teaching.conversations r
 JOIN teaching.conversation_members m ON m.iss=r.iss AND m.room_id=r.id AND m.account_id=$2 AND m.role=$3
 JOIN teaching.conversation_messages a ON a.iss=r.iss AND a.room_id=r.id AND a.seq=$5 AND a.role='assistant'
 JOIN teaching.conversation_tasks t ON t.id=a.task_id AND t.room_id=r.id AND t.iss=r.iss AND t.author_id=$2 AND t.author_role=$3
 JOIN teaching.conversation_messages q ON q.iss=r.iss AND q.room_id=r.id AND q.seq=t.message_seq AND q.task_id=t.id AND q.role='user'

 WHERE r.iss=$1 AND r.id=$4 AND r.owner_id=$2 AND r.owner_role=$3 AND NOT r.is_group AND NOT r.market
 AND r.course_id IS NULL AND r.discussion_id IS NULL AND m.removed_at IS NULL AND m.archived_at IS NULL
 AND q.author_id=$2 AND a.author_id=$2 AND q.seq<a.seq AND t.status='completed' AND t.points IS NOT NULL AND t.dispatched_at IS NOT NULL AND t.request_digest IS NOT NULL
 AND q.attachments='[]'::jsonb AND a.attachments='[]'::jsonb AND coalesce(t.plan->'selection','{}'::jsonb)='{}'::jsonb
 AND NOT (t.plan ?| ARRAY['personalStudio','imageGeneration']) AND NOT EXISTS (
 SELECT 1 FROM teaching.conversation_tasks prior WHERE prior.iss=r.iss AND prior.room_id=r.id AND prior.message_seq<=q.seq
 AND (prior.plan ?| ARRAY['personalStudio','imageGeneration'] OR coalesce(prior.plan->'selection','{}'::jsonb)<>'{}'::jsonb))
 AND NOT EXISTS(SELECT 1 FROM teaching.conversation_messages old WHERE old.iss=r.iss AND old.room_id=r.id
 AND old.seq<=a.seq AND old.attachments<>'[]'::jsonb)
 FOR SHARE OF r,m,t`,[actor.iss,actor.sub,actor.role,source.roomId,source.seq]);
 if(!row)return denied();
 return row;
}

export async function linkedFreeReply(c:PoolClient,actor:Actor,input:ResourceInput,policy?:PublicationPolicy){
 // Serialize appenders before taking shared proof locks: never upgrade two concurrent avatar reads.
 const raw=freeReplySourceSchema.parse(input.freeReply);
 const current=await avatarMounts(c,actor,raw.avatarId,policy,true);
 const original=await confirmFreeReply(c,actor,raw);
 // Edited question and text belong to the new artifact; the source pair remains immutable.
 const prompt=raw.editedPrompt??original.prompt;
 if(input.kind!=='knowledge'||input.expectedRevision!==0||!input.library||!input.indexed||input.published||
  input.privateMeta?.kind!=='knowledge'||input.privateMeta.source!=='手工文本'||!input.privateMeta.enabled||
  input.title!==(prompt.trim().slice(0,72)||'自由对话整理')+' · 自由对话'||
  !input.text.startsWith('问题：\n'+prompt.trim()+'\n\n整理后的回复：\n'))return denied();
 const allowed=await resolvePins(c,actor,current.links,policy,true);
 if(current.unavailable||current.links.length>=100||
   !allowed.some(r=>r.canEdit&&r.kind==='knowledge'&&r.indexed&&r.library?.libraryId===input.library!.libraryId))return denied();
 if(current.mcp?.length)await requireMcpPins(c,actor,current.mcp);
 return current;
}
// New knowledge must actually be retrievable by the selected avatar.
// Append exactly one pin to the authorized current set in the same
// transaction as the private asset and receipt; do not remount other avatars.
export async function pinFreeReply(c:PoolClient,actor:Actor,s:FreeReplySource,m:Awaited<ReturnType<typeof linkedFreeReply>>,r:ResourceReceipt){
 const linked=await c.query(`INSERT INTO teaching.avatar_mounts(iss,avatar_id,revision,avatar_revision,links,mcp)
 VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[actor.iss,s.avatarId,m.revision+1,m.avatarRevision,
 JSON.stringify([...m.links,{resourceId:r.resourceId,revision:r.revision}]),m.mcp?JSON.stringify(m.mcp):null]);
 if(!linked.rowCount)denied();
}
