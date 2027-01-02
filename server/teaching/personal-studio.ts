import type {Pool} from 'pg';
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
