import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {
 Room,Conversation,CreateRoom,SendMessage,ChangeParticipants,ConversationReceipt,Message,
} from '../../shared/conversation-api.ts';
import type {AgentContext,AgentInput} from '../../shared/agent-api.ts';
import {TeachingError,fail,type Actor} from './context.ts';
import {digest} from './digest.ts';
import {inTransaction,lockSchool,authorizedCourses,authorizeCourse} from './db.ts';
import {questionsFor} from './learning-read.ts';
import {taskSession} from './school-sessions.ts';
import {visible} from './resource-read.ts';
import {authorizeAgent} from './agent-runtime.ts';
import type {PublicationPolicy} from './library-graph.ts';

export type Write={kind:'create';body:CreateRoom}|{kind:'send';id:string;body:SendMessage}|
 {kind:'participants';id:string;body:ChangeParticipants};
export type Proof={voice?:AgentContext['voice'];citations:Omit<AgentContext['citations'][number],'text'>[]};
const absent=()=>fail(404,'会话不存在或已无权访问。');
const conflict=()=>fail(409,'会话已更新，请保留草稿并核对最新消息。');
export const permissionError=(e:unknown)=>e instanceof TeachingError&&[401,403,404,409].includes(e.status);
const who=(a:Actor)=>[a.iss,a.sub,a.role];
const empty=(selection:AgentInput)=>!selection.avatar&&!selection.officialAvatar&&!selection.voice&&!selection.memory&&!selection.resources?.length;
const pageSize=50;
async function rooms(c:PoolClient,a:Actor,id?:string,page=1){
 const courses=(await authorizedCourses(c,a)).map(x=>x.course_id);
 const {rows}=await c.query<Room&{updated:Date}>(`SELECT r.id AS "conversationId",r.title,r.owner_id AS "ownerId",
  r.revision,r.updated_at AS updated,r.course_id AS "courseId",r.discussion_id AS "discussionId",r.is_group AS "isGroup",
  ARRAY(SELECT m.account_id FROM teaching.conversation_members m WHERE m.iss=r.iss AND m.room_id=r.id
    AND m.removed_at IS NULL ORDER BY m.account_id) AS participants
  FROM teaching.conversations r JOIN teaching.conversation_members own ON own.iss=r.iss AND own.room_id=r.id
  WHERE NOT r.market AND r.iss=$1 AND own.account_id=$2 AND own.role=$3 AND own.removed_at IS NULL
   AND (r.course_id IS NULL OR r.course_id=ANY($4::int[])) AND ($5::uuid IS NULL OR r.id=$5)
  ORDER BY r.updated_at DESC,r.id LIMIT $6 OFFSET $7`,[...who(a),courses,id,pageSize+1,(page-1)*pageSize]);
 return rows.map(({updated,...room})=>{
  if(!room.courseId)delete room.courseId;
  if(!room.discussionId)delete room.discussionId;
  return {...room,updatedAt:updated.toISOString()};
 });
}
export async function accessRoom(c:PoolClient,a:Actor,id:string,lock=false){
 await lockSchool(c,a);
 // Read the membership snapshot after waiting for a concurrent removal.
 if(lock)await c.query('SELECT id FROM teaching.conversations WHERE iss=$1 AND id=$2 FOR NO KEY UPDATE',[a.iss,id]);
 const [room]=await rooms(c,a,id);
 if(!room)return absent();
 if(!room.discussionId)return {room};
 const {questions:[q]}=await questionsFor(c,room.courseId!,a.role==='学生端'?a.sub:null,1,1,room.discussionId);
 return {room,discussion:{id:q.id,question:q.question,answer:q.answer}};
}
export function listRooms(pool:Pool,a:Actor,page=1){
 return inTransaction(pool,async c=>{
  await lockSchool(c,a);
  const rows=await rooms(c,a,undefined,page);
  return {items:rows.slice(0,pageSize),hasMore:rows.length>pageSize};
 });
}
async function files(c:PoolClient,a:Actor,links:Message['attachments'],policy?:PublicationPolicy){
 if(!links.length)return [];
 const items=await visible(c,a,policy,{ids:links.map(p=>p.resourceId)});
 return links.filter(p=>items.some(r=>r.resourceId===p.resourceId&&r.revision===p.revision&&r.available&&!!r.file));
}
type RecordRow={seq:number;role:Message['role'];author_id:string;body:string;created_at:Date;
 task_id?:string;attachments:Message['attachments'];plan?:SendMessage['generate'];references_used?:Proof};
export function readRoom(pool:Pool,a:Actor,id:string,policy?:PublicationPolicy,before?:number):Promise<Conversation>{
 return inTransaction(pool,async c=>{
  const current=await accessRoom(c,a,id,true);
  const {rows}=await c.query<RecordRow>(`SELECT m.*,t.plan,t.references_used FROM teaching.conversation_messages m
   LEFT JOIN teaching.conversation_tasks t ON t.id=m.task_id WHERE m.iss=$1 AND m.room_id=$2 AND m.seq<$3
   ORDER BY m.seq DESC LIMIT $4`,[a.iss,id,before??2147483647,pageSize+1]);
  const more=rows.length>pageSize;
  if(more)rows.pop();
  rows.reverse();
  const messages:Message[]=[];
  const grants=new Map<string,boolean>();
  for(const row of rows){
   const selection=row.plan?.selection;
   let redacted=false;
   if(selection&&!empty(selection)){
    const key=digest(selection);
    if(!grants.has(key)){
     try{await authorizeAgent(c,a,selection,policy);grants.set(key,true)}
     catch(e){if(!permissionError(e))throw e;grants.set(key,false)}
    }
    redacted=!grants.get(key);
   }
   const proof=row.role==='assistant'&&!redacted?row.references_used:undefined;
   messages.push({seq:row.seq,role:row.role,authorId:row.author_id,createdAt:row.created_at.toISOString(),
    text:redacted?'':row.body,taskId:redacted?undefined:row.task_id??undefined,redacted,
    attachments:redacted?[]:await files(c,a,row.attachments,policy),voice:proof?.voice,
    citations:proof?.citations.map(x=>x.title+' · '+x.location+' · 版本 '+x.revision)??[]});
  }
  return {...current,messages,previousBefore:more?messages[0].seq:undefined};
 });
}
async function prior(c:PoolClient,a:Actor,key:string,checksum?:string){
 const {rows:[receipt]}=await c.query<ConversationReceipt&{digest:string}>(`SELECT request_id AS "requestId",
  room_id AS "conversationId",revision,task_id AS "taskId",digest FROM teaching.conversation_receipts
  WHERE iss=$1 AND actor_id=$2 AND actor_role=$3 AND request_id=$4`,[...who(a),key]);
 if(!receipt)return;
 await accessRoom(c,a,receipt.conversationId);
 if(checksum&&receipt.digest!==checksum)fail(409,'该请求号已用于另一项操作。');
 const {digest:_,...result}=receipt;
 if(!result.taskId)delete result.taskId;
 return result;
}
export function conversationReceipt(pool:Pool,a:Actor,key:string){
 return inTransaction(pool,async c=>await prior(c,a,key)??absent());
}
async function create(c:PoolClient,a:Actor,b:CreateRoom){
 const {participants,courseId,discussionId}=b;
 if((participants.length||discussionId)&&!courseId||participants.includes(a.sub)||participants.length&&discussionId)
  fail(400,'请核对课程、讨论和参与者。');
 if(courseId)await authorizeCourse(c,a,courseId,false);
 if(discussionId)await questionsFor(c,courseId!,a.role==='学生端'?a.sub:null,1,1,discussionId);
 const id=randomUUID();
 await c.query(`INSERT INTO teaching.conversations(iss,owner_id,owner_role,id,title,course_id,discussion_id,is_group)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[...who(a),id,b.title,courseId,discussionId,participants.length>0]);
 for(const sub of [a.sub,...participants]){
  const {rows:[account]}=await c.query<Pick<Actor,'role'>>(
   "SELECT role FROM teaching.accounts WHERE iss=$1 AND id=$2 AND enabled AND role IN ('学生端','教师端')",[a.iss,sub]);
  if(!account)return absent();
  if(courseId&&sub!==a.sub)await authorizeCourse(c,{iss:a.iss,sub,role:account.role,courseIds:[courseId]},courseId,false);
  await c.query('INSERT INTO teaching.conversation_members(iss,room_id,account_id,role) VALUES($1,$2,$3,$4)',
   [a.iss,id,sub,account.role]);
 }
 return id;
}
export async function advance(c:PoolClient,iss:string,id:string){
 const {rows:[room]}=await c.query<{revision:number}>(`UPDATE teaching.conversations SET revision=revision+1,
  updated_at=clock_timestamp() WHERE iss=$1 AND id=$2 RETURNING revision`,[iss,id]);
 return room.revision;
}
export function writeRoom(pool:Pool,a:Actor,key:string,cmd:Write,policy?:PublicationPolicy,canDispatch=false){
 return inTransaction(pool,async c=>{
  await lockSchool(c,a);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['conversation',...who(a),key])]);
  const checksum=digest(cmd),old=await prior(c,a,key,checksum);
  if(old)return old;
  const id=cmd.kind==='create'?await create(c,a,cmd.body):cmd.id;
  const {room}=await accessRoom(c,a,id,true);
  if(cmd.kind!=='create'&&cmd.body.expectedRevision!==room.revision)conflict();
  const revision=cmd.kind==='create'?1:await advance(c,a.iss,id);
  const receipt:ConversationReceipt={requestId:key,conversationId:id,revision};
  if(cmd.kind==='participants'){
   const kept=cmd.body.participants;
   if(!room.isGroup||room.ownerId!==a.sub||kept.some(u=>u===a.sub||!room.participants.includes(u)))
    fail(403,'仅群主可以移除现有成员。');
   await c.query(`UPDATE teaching.conversation_members SET removed_at=clock_timestamp() WHERE iss=$1 AND room_id=$2
    AND removed_at IS NULL AND NOT (account_id=ANY($3::text[]))`,[a.iss,id,[a.sub,...kept]]);
  }
  if(cmd.kind==='send'){
   const {text,attachments=[],generate}=cmd.body;
   if(room.isGroup&&(attachments.length||generate&&!empty(generate.selection)))
    fail(403,'群聊不能使用私人挂载和附件。');
   if((await files(c,a,attachments,policy)).length!==attachments.length)return absent();
   if(generate){
    if(!canDispatch)fail(503,'当前未开放新模型任务。');
    await authorizeAgent(c,a,generate.selection,policy);
    const exp=(a as Actor&{exp?:number}).exp;
    receipt.taskId=randomUUID();
    const inserted=await c.query(`INSERT INTO teaching.conversation_tasks
     (iss,author_id,author_role,id,room_id,course_id,plan,message_seq,session_ref,expires_at)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,to_timestamp($10) WHERE NOT EXISTS (
      SELECT FROM teaching.conversation_tasks WHERE iss=$1 AND room_id=$5 AND status='uncertain')
     ON CONFLICT DO NOTHING RETURNING pg_notify('digital_avatar_conversations','')`,
     [...who(a),receipt.taskId,id,room.courseId,generate,revision,taskSession(a),exp]);
    if(!inserted.rowCount)fail(409,'本会话还有生成中的任务，请先核对原任务。');
   }
   await c.query(`INSERT INTO teaching.conversation_messages(iss,room_id,seq,role,author_id,body,task_id,attachments)
    VALUES($1,$2,$3,'user',$4,$5,$6,$7)`,[a.iss,id,revision,a.sub,text,receipt.taskId,JSON.stringify(attachments)]);
  }
  await c.query(`INSERT INTO teaching.conversation_receipts(iss,actor_id,actor_role,request_id,digest,room_id,revision,task_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[...who(a),key,checksum,id,revision,receipt.taskId]);
  return receipt;
 });
}
