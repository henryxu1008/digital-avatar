import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import type {
 Room,RoomPreference,Conversation,CreateRoom,SendMessage,ChangeParticipants,ConversationReceipt,Message,
} from '../../shared/conversation-api.ts';
import type {AgentContext,AgentInput} from '../../shared/agent-api.ts';
import {TeachingError,fail,type Actor} from './context.ts';
import {digest} from './digest.ts';
import {inTransaction,lockSchool,authorizedCourses,authorizeCourse} from './db.ts';
import {questionsFor} from './learning-read.ts';
import {taskSession,verifyTaskSession} from './school-sessions.ts';
import {visible} from './resource-read.ts';
import {privateImageRoom,type StagedImage} from './conversation-generated-image.ts';
import type {ResourcePin} from '../../shared/resource-api.ts';
import {visionPin,visionRoomAllowed} from './conversation-vision.ts';
import {looksLikeImage,type VisionDescriptor} from '../../shared/conversation-vision.ts';
import {authorizeConversationAgent} from './agent-runtime.ts';
import type {PublicationPolicy} from './library-graph.ts';

import {isPersonalStudioRole,type PersonalCommand} from '../../shared/personal-studio.ts';
export type Write={kind:'personalStudio';body:PersonalCommand}|{kind:'create';body:CreateRoom}|{kind:'send';id:string;body:SendMessage}|
 {kind:'participants';id:string;body:ChangeParticipants}|{kind:'preferences';id:string;body:RoomPreference};
export type Proof={stagedImage?:StagedImage;generatedImage?:ResourcePin;visionInput?:VisionDescriptor;outcome?:'no_knowledge';groundedHashes?:string[];voice?:AgentContext['voice'];citations:Omit<AgentContext['citations'][number],'text'>[]};
const absent=()=>fail(404,'会话不存在或已无权访问。');
const conflict=()=>fail(409,'会话已更新，请保留草稿并核对最新消息。');
export const permissionError=(e:unknown)=>e instanceof TeachingError&&[401,403,404,409].includes(e.status);
const who=(a:Actor)=>[a.iss,a.sub,a.role];
const empty=(selection:AgentInput)=>!selection.avatar&&!selection.officialAvatar&&!selection.voice&&!selection.memory&&!selection.resources?.length;
const pageSize=50;
async function rooms(c:PoolClient,a:Actor,id?:string,page=1,allowPersonal=false){
 const courses=(await authorizedCourses(c,a)).map(x=>x.course_id);
 const {rows}=await c.query<Room&{updated:Date;archived:Date|null}>(`SELECT r.id AS "conversationId",COALESCE(own.display_title,r.title) AS title,own.favorite,own.archived_at AS archived,own.preference_revision AS "preferenceRevision",r.owner_id AS "ownerId",
  r.owner_role AS "ownerRole",
  EXISTS(SELECT FROM teaching.conversation_tasks st WHERE st.iss=r.iss AND st.room_id=r.id AND st.plan ? 'avatarTest') AS "avatarTest",
  CASE WHEN NOT r.is_group AND r.owner_id=$2 AND r.owner_role=$3 THEN
   (SELECT t.plan#>>'{selection,avatar,avatarId}' FROM teaching.conversation_tasks t
    WHERE t.iss=r.iss AND t.room_id=r.id AND t.author_id=$2 AND t.author_role=$3
    ORDER BY t.message_seq DESC LIMIT 1) END AS "personalAvatarId",
  CASE WHEN r.is_group THEN (SELECT jsonb_object_agg(m.account_id,m.assignment)
   FROM teaching.conversation_members m WHERE m.iss=r.iss AND m.room_id=r.id
    AND m.removed_at IS NULL AND m.assignment IS NOT NULL) END AS assignments,
  r.revision,r.updated_at AS updated,r.course_id AS "courseId",r.discussion_id AS "discussionId",r.is_group AS "isGroup",
  ARRAY(SELECT m.account_id FROM teaching.conversation_members m
    JOIN teaching.accounts a ON a.iss=m.iss AND a.id=m.account_id AND a.role=m.role AND a.enabled
    WHERE m.iss=r.iss AND m.room_id=r.id AND m.removed_at IS NULL AND (NOT r.is_group OR
     m.role='学生端' AND EXISTS(SELECT FROM teaching.courses course JOIN teaching.class_members cm
      ON cm.iss=course.iss AND cm.class_id=course.class_id
      WHERE course.course_id=r.course_id AND course.iss=r.iss AND cm.account_id=m.account_id)
     OR m.role='教师端' AND EXISTS(SELECT FROM teaching.course_teachers ct
      WHERE ct.iss=r.iss AND ct.course_id=r.course_id AND ct.teacher_id=m.account_id))
    ORDER BY m.account_id) AS participants
  FROM teaching.conversations r JOIN teaching.conversation_members own ON own.iss=r.iss AND own.room_id=r.id
  WHERE NOT r.market AND ($8 OR NOT EXISTS(SELECT 1 FROM teaching.conversation_tasks st WHERE st.iss=r.iss AND st.room_id=r.id AND st.plan ? 'personalStudio')) AND r.iss=$1 AND own.account_id=$2 AND own.role=$3 AND own.removed_at IS NULL
   AND (r.course_id IS NULL OR r.course_id=ANY($4::int[])) AND ($5::uuid IS NULL OR r.id=$5)
  ORDER BY r.updated_at DESC,r.id LIMIT $6 OFFSET $7`,[...who(a),courses,id,pageSize+1,(page-1)*pageSize,allowPersonal]);
 return rows.map(({updated,archived,...room})=>{
  if(!room.isGroup)delete room.ownerRole;
  else room.groupCapabilityNotice='小组讨论不支持调用付费市场商品、代扣其他成员积分或使用成员私人挂载与附件。';
  if(room.assignments)room.assignments=Object.fromEntries(Object.entries(room.assignments).filter(([id])=>room.participants.includes(id)));
  else delete room.assignments;
  if(archived)room.archivedAt=archived.toISOString();
  if(!room.avatarTest)delete room.avatarTest;
  if(!room.personalAvatarId)delete room.personalAvatarId;
  if(!room.courseId)delete room.courseId;
  if(!room.discussionId)delete room.discussionId;
  return {...room,updatedAt:updated.toISOString()};
 });
}
export async function accessRoom(c:PoolClient,a:Actor,id:string,lock=false,allowPersonal=false){
 await lockSchool(c,a);
 // Read the membership snapshot after waiting for a concurrent removal.
 if(lock)await c.query('SELECT id FROM teaching.conversations WHERE iss=$1 AND id=$2 FOR NO KEY UPDATE',[a.iss,id]);
 const [room]=await rooms(c,a,id,1,allowPersonal);
 if(!room)return absent();
 if(!room.discussionId)return {room};
 const {questions:[q]}=await questionsFor(c,room.courseId!,a.role==='学生端'?a.sub:null,1,1,room.discussionId);
 return {room,discussion:{id:q.id,question:q.question,answer:q.answer}};
}
export function listRooms(pool:Pool,a:Actor,page=1){
 return inTransaction(pool,async c=>{
  await lockSchool(c,a);
  const rows=await rooms(c,a,undefined,page);
  const items=rows.slice(0,pageSize);
  const ids=a.role==='教师端'?items.filter(r=>r.isGroup&&r.ownerId===a.sub).map(r=>r.conversationId):[];
  if(ids.length){
   // A course group never admits private attachments or model selections.
   // Only the owner's original group list needs the most recent user message.
   const previews=await c.query<{id:string;created_at:Date|null;count:number;last:string|null}>(`
    SELECT r.id,r.created_at,(SELECT count(*)::int FROM teaching.conversation_messages m
      WHERE m.iss=r.iss AND m.room_id=r.id AND m.role='user') count,
     (SELECT left(m.body,500) FROM teaching.conversation_messages m
      WHERE m.iss=r.iss AND m.room_id=r.id AND m.role='user' AND m.attachments='[]'::jsonb
      ORDER BY seq DESC LIMIT 1) last
    FROM teaching.conversations r WHERE iss=$1 AND owner_id=$2 AND is_group AND id=ANY($3::uuid[])`,[a.iss,a.sub,ids]);
   for(const p of previews.rows){
    const item=items.find(r=>r.conversationId===p.id)!;
    item.groupPreview={createdAt:p.created_at?.toISOString(),count:p.count,last:p.last??undefined};
   }
  }
  return {items,hasMore:rows.length>pageSize};
 });
}
async function files(c:PoolClient,a:Actor,links:Message['attachments'],policy?:PublicationPolicy){
 if(!links.length)return [];
 const items=await visible(c,a,policy,{ids:links.map(p=>p.resourceId)});
 return links.flatMap(p=>{const item=items.find(r=>r.resourceId===p.resourceId&&r.revision===p.revision&&r.available&&!!r.file);return item?[item]:[]});
}
// Both a quoted question and its answer inherit the original file pins.
// Keep the same source of truth for pre-upgrade messages and new work.
export async function authorizeMessageFiles(c:PoolClient,a:Actor,links:Message['attachments'],policy?:PublicationPolicy){
 const originals=await files(c,a,links,policy);
 if(originals.length!==links.length)return absent();
 return originals;
}
type RecordRow={session_ref:Buffer|null;origin_files:Message['attachments'];seq:number;role:Message['role'];author_id:string;body:string;created_at:Date;
 task_id?:string;attachments:Message['attachments'];plan?:SendMessage['generate'];references_used?:Proof};
export function readRoom(pool:Pool,a:Actor,id:string,policy?:PublicationPolicy,before?:number):Promise<Conversation>{
 return inTransaction(pool,async c=>{
  const current=await accessRoom(c,a,id,true);
  const {rows}=await c.query<RecordRow>(`SELECT m.*,t.plan,t.session_ref,t.references_used,COALESCE(origin.attachments,m.attachments) AS origin_files
   FROM teaching.conversation_messages m LEFT JOIN teaching.conversation_tasks t ON t.id=m.task_id
   LEFT JOIN teaching.conversation_messages origin ON origin.iss=t.iss AND origin.room_id=t.room_id AND origin.seq=t.message_seq
   WHERE m.iss=$1 AND m.room_id=$2 AND m.seq<$3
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
     try{await authorizeConversationAgent(c,a,selection,policy);grants.set(key,true)}
     catch(e){if(!permissionError(e))throw e;grants.set(key,false)}
    }
    redacted=!grants.get(key);
   }
   if(!redacted&&row.plan?.avatarTest){
    if(!taskSession(a)||!row.session_ref)redacted=true;
    else try{await verifyTaskSession(c,a,row.session_ref)}catch(e){if(!permissionError(e))throw e;redacted=true}
   }
   if(!redacted&&row.origin_files.length){
    const key=digest(row.origin_files);
    if(!grants.has(key))grants.set(key,(await files(c,a,row.origin_files,policy)).length===row.origin_files.length);
    redacted=!grants.get(key);
   }
   let image:Message['image'];
   if(!redacted&&row.plan?.vision){
    try{
     visionRoomAllowed(a,current.room,row.plan.selection,!!taskSession(a));
     const pin=await visionPin(c,a,row.origin_files,policy);
     if(row.role==='user')image=pin;
    }catch(e){if(!permissionError(e)&&!(e instanceof TeachingError&&e.status===400))throw e;redacted=true}
   }
   if(!redacted&&row.plan?.imageGeneration){
    try{
     privateImageRoom(a,current.room,row.plan.selection,!!taskSession(a));
     if(row.role==='assistant'){
      const pin=row.references_used?.generatedImage;
      if(!pin)absent();
      image=await visionPin(c,a,[pin!],policy);
     }
    }catch(e){if(!permissionError(e)&&!(e instanceof TeachingError&&e.status===400))throw e;redacted=true}
   }
   const proof=row.role==='assistant'&&!redacted?row.references_used:undefined;
   messages.push({seq:row.seq,role:row.role,authorId:row.author_id,createdAt:row.created_at.toISOString(),
    text:redacted?'':row.body,taskId:redacted?undefined:row.task_id??undefined,redacted,
    attachments:redacted?[]:row.attachments,image:redacted?undefined:image,voice:proof?.voice,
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
 await accessRoom(c,a,receipt.conversationId,false,true);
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
export async function setMemberPreference(c:PoolClient,a:{iss:string;sub:string;role:string},id:string,p:RoomPreference){
 const updated=await c.query(`UPDATE teaching.conversation_members SET favorite=COALESCE($5,favorite),
  archived_at=CASE WHEN $6::boolean IS NULL THEN archived_at WHEN $6 THEN clock_timestamp() ELSE NULL END,
  display_title=COALESCE($7,display_title),preference_revision=preference_revision+1
  WHERE iss=$1 AND room_id=$2 AND account_id=$3 AND role=$4 AND preference_revision=$8 AND removed_at IS NULL`,
  [a.iss,id,a.sub,a.role,p.favorite,p.archived,p.title,p.expectedRevision]);
 if(updated.rowCount!==1)conflict();
}
export function writeRoom(pool:Pool,a:Actor,key:string,cmd:Write,policy?:PublicationPolicy,canDispatch=false){
 return inTransaction(pool,async c=>{
  await lockSchool(c,a);
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['conversation',...who(a),key])]);
  const checksum=digest(cmd),old=await prior(c,a,key,checksum);
  if(old)return old;
  if(cmd.kind==='personalStudio'){
   if(!isPersonalStudioRole(a.role))fail(403,'请用教师或学生账号创作本人的个人成果。');
   const {content,...settings}=cmd.body.spec;
   // The same original key replays above. A second device may have no
   // browser intent at all: do not buy the same unresolved topic again.
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['personal-studio',...who(a),digest(cmd.body.spec)])]);
   const active=await c.query(`SELECT 1 FROM teaching.conversation_tasks t
    JOIN teaching.conversation_messages m ON m.task_id=t.id AND m.role='user'
    WHERE t.iss=$1 AND t.author_id=$2 AND t.author_role=$3 AND t.plan->'personalStudio'=$4::jsonb
    AND m.body=$5 AND t.status IN ('queued','running','uncertain') LIMIT 1`,[...who(a),JSON.stringify(settings),content]);
   if(active.rowCount)fail(409,'已有相同主题的个人创作待核对，请在个人使用成果查看原任务。');
  }
  const id=cmd.kind==='personalStudio'?await create(c,a,{title:'个人学习 · '+cmd.body.spec.kind,participants:[]}):cmd.kind==='create'?await create(c,a,cmd.body):cmd.id;
  const {room}=await accessRoom(c,a,id,true);
  if(cmd.kind==='preferences'){
   const p=cmd.body;
   await setMemberPreference(c,a,id,p);
  }else if(cmd.kind!=='create'&&cmd.kind!=='personalStudio'&&cmd.body.expectedRevision!==room.revision)conflict();
  const revision=cmd.kind==='create'?1:cmd.kind==='preferences'?cmd.body.expectedRevision+1:await advance(c,a.iss,id);
  const receipt:ConversationReceipt={requestId:key,conversationId:id,revision};
  if(cmd.kind==='participants'&&cmd.body.exit){
   const close=cmd.body.exit==='close';
   if(!room.isGroup||(close?room.ownerId!==a.sub:room.ownerId===a.sub||a.role!=='学生端'||room.ownerRole!=='学生端'))
    fail(403,'无权解散或退出此小组。');
   await c.query(`UPDATE teaching.conversation_members SET removed_at=clock_timestamp()
    WHERE iss=$1 AND room_id=$2 AND removed_at IS NULL AND ($3::boolean OR account_id=$4)`,[a.iss,id,close,a.sub]);
  }else if(cmd.kind==='participants'&&cmd.body.assignment){
   const {accountId,label}=cmd.body.assignment;
   if(!room.isGroup||room.ownerId!==a.sub||!room.participants.includes(accountId))
    fail(403,'仅群主可以为现有成员设置分工。');
   await c.query(`UPDATE teaching.conversation_members SET assignment=$4
    WHERE iss=$1 AND room_id=$2 AND account_id=$3 AND removed_at IS NULL`,[a.iss,id,accountId,label]);
  }else if(cmd.kind==='participants'){
   const kept=cmd.body.participants;
   if(!room.isGroup||room.ownerId!==a.sub||kept.includes(a.sub)||!room.courseId)
    fail(403,'仅群主可以管理本组成员。');
   const additions=kept.filter(u=>!room.participants.includes(u));
   if((additions.length||cmd.body.title)&&a.role!=='教师端')fail(403,'仅授课教师可以增补成员或修改分组名称。');
   for(const sub of additions){
    await authorizeCourse(c,{iss:a.iss,sub,role:'学生端',courseIds:[room.courseId]},room.courseId,false);
    const joined=await c.query(`INSERT INTO teaching.conversation_members(iss,room_id,account_id,role)
      VALUES($1,$2,$3,'学生端') ON CONFLICT(iss,room_id,account_id) DO UPDATE SET removed_at=NULL,assignment=NULL
      WHERE teaching.conversation_members.role='学生端'`,[a.iss,id,sub]);
    if(joined.rowCount!==1)return absent();
   }
   if(cmd.body.title){
    await c.query('UPDATE teaching.conversations SET title=$3 WHERE iss=$1 AND id=$2',[a.iss,id,cmd.body.title]);
    await c.query(`UPDATE teaching.conversation_members SET display_title=NULL,preference_revision=preference_revision+1
      WHERE iss=$1 AND room_id=$2 AND account_id=$3 AND display_title IS NOT NULL`,[a.iss,id,a.sub]);
   }
   await c.query(`UPDATE teaching.conversation_members SET removed_at=clock_timestamp() WHERE iss=$1 AND room_id=$2
    AND removed_at IS NULL AND NOT (account_id=ANY($3::text[]))`,[a.iss,id,[a.sub,...kept]]);
  }
  if(cmd.kind==='send'||cmd.kind==='personalStudio'){
   const {text,attachments=[],generate}=cmd.kind==='personalStudio'?{
    text:cmd.body.spec.content,attachments:[],generate:{modelId:cmd.body.modelId,revision:cmd.body.revision,selection:{},personalStudio:{kind:cmd.body.spec.kind,count:cmd.body.spec.count,...(cmd.body.spec.quizType?{quizType:cmd.body.spec.quizType}:{})}}
   }:cmd.body;
   const testing=cmd.kind==='send'&&!!cmd.body.generate?.avatarTest;
   // A test cannot change the purpose of an existing conversation or continue as an ordinary turn.
   if((room.avatarTest&&!testing)||(testing&&!room.avatarTest&&room.revision!==1))return conflict();
   if(generate?.selection.knowledgeOnly&&(!taskSession(a)||!generate.selection.avatar||room.isGroup||room.ownerId!==a.sub||room.participants.length!==1||
    room.courseId!=null||room.discussionId||attachments.length||(room.personalAvatarId&&room.personalAvatarId!==generate.selection.avatar.avatarId)))
    fail(403,'仅知识分身对话只支持本人独立会话与当前分身挂载，不接收附件。');
   if(room.isGroup&&(attachments.length||generate&&!empty(generate.selection)))
    fail(403,'群聊不能使用私人挂载和附件。');
   const originals=await authorizeMessageFiles(c,a,attachments,policy);
   const vision=cmd.kind==='send'&&cmd.body.generate?.vision===true;
   if(cmd.kind==='send'&&cmd.body.generate?.imageGeneration){
    privateImageRoom(a,room,cmd.body.generate.selection,!!taskSession(a));
    if(room.archivedAt)fail(409,'归档会话不能发起新的生图任务。');
    if(attachments.length||vision||text.length>2000)fail(400,'校园生图仅支持 1–2000 字的文字提示，不接收附件。');
   }
   if(vision){
    visionRoomAllowed(a,room,cmd.body.generate!.selection,!!taskSession(a));
    await visionPin(c,a,attachments,policy);
   }else if(generate&&originals.some(r=>r.file&&looksLikeImage(r.file.name)))
    fail(400,'图片附件必须通过正式图片理解模型发送。');
   if(generate){
    if(!canDispatch)fail(503,'当前未开放新模型任务。');
    await authorizeConversationAgent(c,a,generate.selection,policy);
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
