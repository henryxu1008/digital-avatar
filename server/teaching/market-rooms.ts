import type {PoolClient} from 'pg';
import {z} from 'zod';
import {key,number,authorizeCall} from './market-calls.ts';
import {setMemberPreference} from './conversations.ts';
import {changed,unavailable,type Principal,type MarketConfig} from './market-policy.ts';

const address={...key,conversationId:z.uuid()};
export const roomPreference=z.strictObject({action:z.literal('room-preference'),...address,requestId:z.uuid(),
 preferenceRevision:number,title:z.string().trim().min(1).max(60).refine(s=>!s.includes('\0')).optional(),
 archived:z.boolean().optional()}).refine(b=>b.title!==undefined||b.archived!==undefined);
export const roomHistory=z.strictObject({action:z.literal('room-history'),...address,revision:number,
 start:z.int().nonnegative().max(2147483646),size:z.int().positive().max(100)});
export const roomSearch=z.strictObject({action:z.literal('room-search'),term:z.string().trim().min(1).max(256).refine(s=>!s.includes('\0'))});
type Preference=z.infer<typeof roomPreference>;
type History=z.infer<typeof roomHistory>;

// A market conversation is deliberately inaccessible via general chat. Check
// the same offer, buyer, channel, current membership and grant on every page,
// including replays of a previously committed preference.
export async function checkMarketRoom(c:PoolClient,a:Principal,b:Preference|History,config:MarketConfig){
 await authorizeCall(c,a,b.id,b.version,config);
 const {rows:[room]}=await c.query(`SELECT r.revision FROM teaching.conversations r
  JOIN teaching.conversation_members u ON u.iss=r.iss AND u.room_id=r.id AND u.account_id=r.owner_id AND u.role=r.owner_role
  WHERE r.iss=$1 AND r.id=$2 AND r.market AND r.owner_id=$3 AND r.owner_role=$4 AND u.removed_at IS NULL
   AND EXISTS (SELECT FROM teaching.market_calls m JOIN teaching.conversation_tasks t ON t.id=m.task_id
    WHERE m.iss=r.iss AND m.room_id=r.id AND m.product_id=$5 AND m.version=$6 AND m.channel=$7 AND t.status<>'revoked')
  FOR NO KEY UPDATE OF r`,[a.iss,b.conversationId,a.sub,a.role,b.id,b.version,a.role==='访客端'?'visitor':'site']);
 if(!room)unavailable();
 if(b.action==='room-history'&&room.revision!==b.revision)changed();
}
export async function updateMarketRoom(c:PoolClient,a:Principal,b:Preference){
 await setMemberPreference(c,a,b.conversationId,{title:b.title,archived:b.archived,expectedRevision:b.preferenceRevision});
 return {requestId:b.requestId,conversationId:b.conversationId,preferenceRevision:b.preferenceRevision+1};
}
export async function marketRoomHistory(c:PoolClient,a:Principal,b:History){
 const {rows}=await c.query(`SELECT
   CASE WHEN x.role='user' THEN m.request_id ELSE m.task_id END AS id,
   CASE WHEN x.role='user' THEN '用户' ELSE '分身' END AS role,x.body AS text,
   CASE WHEN x.role='assistant' THEN m.request_id END AS "usageId"
  FROM teaching.conversation_messages x
  JOIN teaching.market_calls m ON m.iss=x.iss AND m.room_id=x.room_id AND m.task_id=x.task_id
  JOIN teaching.conversation_tasks t ON t.id=m.task_id
  WHERE x.iss=$1 AND x.room_id=$2 AND m.buyer_id=$3 AND m.buyer_role=$4 AND m.channel=$5
   AND m.product_id=$6 AND m.version=$7 AND t.status<>'revoked'
   AND (x.role='user' OR x.role='assistant' AND t.status='completed')
  ORDER BY x.seq LIMIT $8 OFFSET $9`,[a.iss,b.conversationId,a.sub,a.role,a.role==='访客端'?'visitor':'site',b.id,b.version,b.size,b.start]);
 if(rows.length!==b.size)changed();
 return {messages:rows};
}
