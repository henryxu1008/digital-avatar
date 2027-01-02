import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {inTransaction,lockSchool} from './db.ts';
import {fail,type Actor} from './context.ts';
import {isPersonalStudioRole,personalSummary,personalOutput} from '../../shared/personal-studio.ts';

const joined=`FROM teaching.conversation_tasks t JOIN teaching.conversations r ON r.iss=t.iss AND r.id=t.room_id
 JOIN teaching.conversation_members m ON m.iss=t.iss AND m.room_id=t.room_id AND m.account_id=t.author_id AND m.role=t.author_role
 WHERE t.iss=$1 AND t.author_id=$2 AND t.author_role=$3 AND t.course_id IS NULL AND t.plan ? 'personalStudio'
 AND NOT r.is_group AND r.owner_id=t.author_id AND r.owner_role=t.author_role AND m.removed_at IS NULL AND m.archived_at IS NULL`;
const projection=`t.id,t.plan#>>'{personalStudio,kind}' AS kind,
 left((SELECT body FROM teaching.conversation_messages
 WHERE task_id=t.id AND role='user'),120) AS title,t.created_at AS "createdAt",t.status,t.points`;
const actor=(a:Actor)=>{if(!isPersonalStudioRole(a.role))fail(403,'请用教师或学生账号查看本人的个人成果。');return [a.iss,a.sub,a.role]};
const summary=(row:any)=>personalSummary.parse({...row,createdAt:row.createdAt.toISOString(),points:row.points===null?null:Number(row.points)});
export function listPersonalStudio(pool:Pool,a:Actor,page:number){
 return inTransaction(pool,async c=>{await lockSchool(c,a);
  const {rows}=await c.query('SELECT '+projection+' '+joined+' ORDER BY t.created_at DESC,t.id LIMIT 21 OFFSET $4',[...actor(a),(page-1)*20]);
  return {items:rows.slice(0,20).map(summary),hasMore:rows.length>20};
 });
}
export function personalStudioItem(pool:Pool,a:Actor,id:string,remove=false){
 return inTransaction(pool,async c=>{await lockSchool(c,a);
  const {rows:[r]}=await c.query(`SELECT ${projection},m.room_id,(SELECT body FROM teaching.conversation_messages
    WHERE task_id=t.id AND role='assistant') AS answer ${joined} AND t.id=$4 FOR UPDATE OF m`,[...actor(a),id]);
  if(!r)fail(404,'个人成果不存在或无权访问。');
  const item=summary(r);
  if(remove){
   if(!['completed','failed','revoked'].includes(item.status))fail(409,'任务尚未结束，不能移除。');
   // Hide only the projection. The exact dispatch, source and settled receipt
   // remain auditable and replay of its creation key cannot buy it again.
   await c.query('UPDATE teaching.conversation_members SET archived_at=now() WHERE iss=$1 AND account_id=$2 AND role=$3 AND room_id=$4',[...actor(a),r.room_id]);
   return item;
  }
  return {...item,...(item.status==='completed'?{output:personalOutput.parse(JSON.parse(r.answer))}:{})};
 });
}

/** A teacher's explicit private flashcard can become a reviewed class snapshot.
 * This uses the server-owned conversation and the same confirmed wallet journal.
 * No original input, personal memory or unrelated assistant turn is shared. */
export async function personalFlashcardProof(c:PoolClient,a:Actor,id:string,lock=false){
 if(a.role!=='教师端')fail(403,'需要教师身份。');
 const {rows:[r]}=await c.query(`SELECT t.id,t.plan#>>'{personalStudio,kind}' AS kind,t.status,t.points,t.request_digest,(SELECT body FROM teaching.conversation_messages
  WHERE task_id=t.id AND role='assistant') AS answer ${joined} AND t.id=$4
   AND NOT r.market AND t.plan->'selection'='{}'::jsonb AND NOT (t.plan ? 'market')
   AND t.references_used='{"citations":[]}'::jsonb
   AND (SELECT count(*) FROM teaching.conversation_members x WHERE x.iss=t.iss AND x.room_id=t.room_id AND x.removed_at IS NULL)=1
   AND (SELECT count(*) FROM teaching.conversation_messages x WHERE x.iss=t.iss AND x.room_id=t.room_id)=2
   AND NOT EXISTS(SELECT 1 FROM teaching.conversation_messages x WHERE x.task_id=t.id AND x.role='user' AND x.attachments<>'[]'::jsonb)
   FOR ${lock?'UPDATE':'SHARE'} OF m`,[...actor(a),id]);
 if(!r||r.kind!=='记忆闪卡'||r.status!=='completed'||!r.request_digest)fail(404,'未找到已完成的个人闪卡。');
 const key=createHash('sha256').update(JSON.stringify([a.iss,a.sub,'course',id])).digest('hex');
 const {rows}=await c.query<{units:string}>(`SELECT s.units FROM teaching.ai_settlements s JOIN teaching.studio_provider_calls p
  ON p.iss=s.iss AND p.batch_key=s.request_key AND p.step=s.step AND p.invocation_id=s.invocation_id
  WHERE s.iss=$1 AND s.request_key=$2 AND s.step=1 AND s.state='confirmed' AND p.receipt_confirmed AND p.outcome='validated'`,[a.iss,key]);
 const points=Number(r.points),units=Number(rows[0]?.units);
 if(r.points===null||rows.length!==1||!Number.isSafeInteger(units)||units<0||units/10000!==points)fail(409,'原闪卡积分回执尚未确认。');
 const parsed=personalOutput.safeParse(JSON.parse(r.answer??'null'));
 if(!parsed.success||parsed.data.kind!=='记忆闪卡')fail(409,'原闪卡内容无法核对。');
 // The title in the private archive is the original input. A publishable
 // draft must not include it by default; teachers may supply a reviewed title.
 return {title:'教师记忆闪卡',output:parsed.data};
}
