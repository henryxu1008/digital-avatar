import type {Pool,PoolClient} from 'pg';
import {personalInput} from '../../shared/personal-studio-format.mjs';
import {isPersonalStudioRole,personalSpec,personalOutput,type PersonalSpec} from '../../shared/personal-studio.ts';
import {gatewayContinuationMs} from '../../shared/gateway-limits.mjs';
import type {ConversationModels,ConversationImageModels,ConversationTask,SendMessage} from '../../shared/conversation-api.ts';
import {personaKnowledge,noAvatarKnowledge} from './persona-knowledge.ts';
import {verifiedExcerpt} from './grounded-answer.ts';
import {fail,TeachingError,PersonalStudioOutputRejected,PersonaOutputRejected,ImageOutputRejected,type Actor} from './context.ts';
import {inTransaction} from './db.ts';
import {recoveryTask,transientBeforeDispatch} from './recovery-log.ts';
import {digest} from './digest.ts';
import {lockMemoryRealm} from './memory-lock.ts';
import {captureInteraction} from './interaction-memory.ts';
import {verifyTaskSession,taskSession} from './school-sessions.ts';
import {looksLikeImage,type VisionImage} from '../../shared/conversation-vision.ts';
import {privateImageRoom,writeGeneratedParts,type StagedImage} from './conversation-generated-image.ts';
import {generatedUpload} from './resource-uploads.ts';
import {attachGeneratedImage} from './resource-write.ts';
import {visionPin,visionRoomAllowed,readVisionOriginal} from './conversation-vision.ts';
import {accessRoom,advance,authorizeMessageFiles,permissionError,type Proof} from './conversations.ts';
import {authorizeConversationAgent,runAgent} from './agent-runtime.ts';
import type {PublicationPolicy} from './library-graph.ts';

type ModelReply={digest:string;text:string;points:number};
type MarketAccess=typeof import('./market-calls.ts').workerAccess;
type Grant=Awaited<ReturnType<MarketAccess>>;
type Call={imageGeneration?:true;image?:VisionImage;knowledgeOnly?:true;personalStudio?:PersonalSpec;service?:Grant['service'];id:string;courseId?:number;modelId:number;revision:number;input:string};
export type ConversationGateway={
 imageModels?:(a:Actor)=>Promise<ConversationImageModels['items']>;
 models:(a:Actor,scene?:'通用对话',input?:'image')=>Promise<ConversationModels['items']>;
 invoke:(a:Actor,request:Call,callbacks:{signal:AbortSignal;begin:(digest:string)=>Promise<void>;
  stageImage?:(bytes:Buffer,mime:'image/jpeg'|'image/png')=>Promise<StagedImage>;
  abandonImage?:(f:StagedImage)=>Promise<void>;
  commit?:<T>(run:()=>Promise<T>)=>Promise<T>;delta:(text:string)=>Promise<void>;verify:()=>Promise<void>})=>Promise<ModelReply>;
 lookup:(a:Actor,id:string)=>Promise<ModelReply|undefined>;
 ack:(a:Actor,id:string)=>Promise<void>;
};
export type ConversationConfig={
 interactionRealm?:string;
 market?:(c:PoolClient,id:string)=>Promise<Grant>;issuer:string;gateway:ConversationGateway;
 enabled:boolean;allowed:()=>Promise<boolean>;accepting?:()=>boolean;
 // Zero is a producer. The dispatch switch separately controls whether
 // consumers may start a new call or only recover already-dispatched ones.
 concurrency?:number;
};
type Job={
 attachments:SendMessage['attachments'];
 id:string;room_id:string;iss:string;author_id:string;author_role:Actor['role'];course_id:number|null;
 plan:NonNullable<SendMessage['generate']>&{market?:string;personalStudio?:Omit<PersonalSpec,'content'>};message_seq:number;request_digest:string|null;lease:string;
 references_used?:Proof;
 session_ref:Buffer|null;expires_at:Date|null;status:ConversationTask['status'];points:string|null;
};
const missing=()=>fail(404,'任务不存在或已无权查看。');
const owner=(j:Job):Actor=>({iss:j.iss,sub:j.author_id,role:j.author_role,courseIds:j.course_id?[j.course_id]:[]});
async function authorize(c:PoolClient,j:Job,config:ConversationConfig,policy?:PublicationPolicy){
 const actor=owner(j);
 if(j.expires_at&&j.expires_at.getTime()<=Date.now())fail(401,'发起任务的会话已失效。');
 if(j.plan.market){
  if(j.plan.selection.knowledgeOnly||j.plan.vision||j.plan.imageGeneration)return missing();
  if(!config.market)return fail(403,'服务市场已停用。');
  return {grant:await config.market(c,j.id),discussion:undefined};
 }
 const current=await accessRoom(c,actor,j.room_id,true,!!j.plan.personalStudio);
 if(j.plan.selection.knowledgeOnly&&(!j.session_ref||!j.plan.selection.avatar||j.course_id!=null||current.discussion||current.room.isGroup||current.room.ownerId!==actor.sub||
  current.room.participants.length!==1||j.attachments?.length||current.room.personalAvatarId&&current.room.personalAvatarId!==j.plan.selection.avatar.avatarId))return missing();
 if(j.plan.personalStudio&&(!isPersonalStudioRole(actor.role)||j.course_id!==null||current.room.isGroup||current.room.ownerId!==j.author_id||current.room.participants.length!==1||j.attachments?.length||Object.keys(j.plan.selection).length))return missing();
 await verifyTaskSession(c,actor,j.session_ref);
 if(!j.attachments)return missing();
 if(j.plan.imageGeneration){
  privateImageRoom(actor,current.room,j.plan.selection,!!j.session_ref);
  if(j.plan.vision||j.plan.personalStudio||j.attachments.length)return missing();
 }
 const originals=await authorizeMessageFiles(c,actor,j.attachments,policy);
 if(j.plan.vision){
  if(j.plan.personalStudio)return missing();
  visionRoomAllowed(actor,current.room,j.plan.selection,!!j.session_ref);
  await visionPin(c,actor,j.attachments,policy);
 }else if(!j.request_digest&&originals.some(r=>r.file&&looksLikeImage(r.file.name)))
  fail(400,'原附件图片未选择正式图片理解模型。');
 await authorizeConversationAgent(c,actor,j.plan.selection,policy);
 return {...current,grant:undefined};
}
export function readTask(pool:Pool,a:Actor,id:string,after:number,policy?:PublicationPolicy):Promise<ConversationTask>{
 return inTransaction(pool,async c=>{
  const {rows:[j]}=await c.query<Job>(`SELECT t.*,origin.attachments FROM teaching.conversation_tasks t
   LEFT JOIN teaching.conversation_messages origin ON origin.iss=t.iss AND origin.room_id=t.room_id AND origin.seq=t.message_seq
   WHERE t.iss=$1 AND t.id=$2`,[a.iss,id]);
  if(!j)return missing();
  const {room}=await accessRoom(c,a,j.room_id,true);
  if(!room.isGroup)await authorizeConversationAgent(c,a,j.plan.selection,policy);
  if(j.plan.avatarTest){
   if(!taskSession(a)||!j.session_ref||a.sub!==j.author_id||a.role!==j.author_role||!room.avatarTest||!j.plan.selection.knowledgeOnly)return missing();
   await verifyTaskSession(c,a,j.session_ref);
  }
  if(!j.plan.market&&!j.attachments)return missing();
  if(j.attachments)await authorizeMessageFiles(c,a,j.attachments,policy);
  if(j.plan.vision){
   if(!j.attachments||!j.session_ref)return missing();
   visionRoomAllowed(a,room,j.plan.selection,!!taskSession(a));
   await visionPin(c,a,j.attachments,policy);
  }
  if(j.plan.imageGeneration){
   privateImageRoom(a,room,j.plan.selection,!!taskSession(a));
   if(j.status==='completed'){
    const pin=j.references_used?.generatedImage;
    if(!pin)return missing();
    await visionPin(c,a,[pin],policy);
   }
  }
  if(j.status==='revoked')return {taskId:id,status:'revoked',events:[],lastSeq:after};
  const {rows:events}=await c.query<ConversationTask['events'][number]>(
   'SELECT seq,kind,body AS text FROM teaching.conversation_events WHERE task_id=$1 AND seq>$2 ORDER BY seq LIMIT 128',[id,after]);
  // The terminal event and the final message commit together. Keep paging
  // while a final batch is buffered, even if generation has already ended.
  const lastSeq=events.at(-1)?.seq??after;
  const status=events.length===128&&events.at(-1)?.kind!==j.status?'running':j.status;
  return {taskId:id,status,events,lastSeq,...(j.plan.avatarTest?{avatarTest:j.plan.selection.avatar}:{}),outcome:j.references_used?.outcome,points:j.points===null?undefined:Number(j.points)};
 });
}

async function append(c:PoolClient,id:string,kind:string,text:string){
 await c.query(`INSERT INTO teaching.conversation_events(task_id,seq,kind,body)
  SELECT $1,coalesce(max(seq),0)+1,$2,$3 FROM teaching.conversation_events WHERE task_id=$1`,[id,kind,text]);
}
async function claim(pool:Pool,config:ConversationConfig,capacity:number){
 // Only reserve slots that can run immediately. Under bursts, one round
 // trip claims the available work without waiting for any other consumer.
 // Older releases allowed a queued message behind an uncertain payment.
 // Never let either a newer job or a locked row jump that room's head.
 const {rows}=await pool.query<Job>(`WITH pending AS MATERIALIZED (
   SELECT q.id,origin.attachments FROM teaching.conversation_tasks q
    LEFT JOIN teaching.conversation_messages origin ON origin.iss=q.iss AND origin.room_id=q.room_id AND origin.seq=q.message_seq
    WHERE q.iss=$1 AND q.status IN ('queued','running','uncertain')
    AND ($2 OR q.dispatched_at IS NOT NULL) AND (q.lease_until IS NULL OR q.lease_until<=now())
    AND ($4 OR NOT (q.plan ? 'market'))
    AND NOT EXISTS (SELECT FROM teaching.conversation_tasks earlier
     WHERE earlier.iss=q.iss AND earlier.room_id=q.room_id AND earlier.message_seq<q.message_seq
      AND earlier.status IN ('queued','running','uncertain'))
    ORDER BY q.lease_until NULLS LAST,q.created_at FOR UPDATE OF q SKIP LOCKED LIMIT $3)
  UPDATE teaching.conversation_tasks t SET lease=gen_random_uuid(),lease_until=now()+interval '4 minutes',
   status=CASE WHEN t.status='queued' THEN 'running' ELSE t.status END
  FROM pending p WHERE t.id=p.id RETURNING t.*,p.attachments`,[config.issuer,config.enabled,capacity,!!config.market]);
 return rows;
}
class LostLease extends Error{}
async function locked(c:PoolClient,j:Job){
 const result=await c.query(`SELECT id FROM teaching.conversation_tasks WHERE id=$1 AND lease=$2
  AND status IN ('running','uncertain') FOR NO KEY UPDATE`,[j.id,j.lease]);
 if(!result.rowCount)throw new LostLease('Conversation ownership changed');
}

async function prepare(pool:Pool,j:Job,config:ConversationConfig,policy?:PublicationPolicy){
 const {grant,...current}=await inTransaction(pool,async c=>{
  const {discussion,grant}=await authorize(c,j,config,policy);
  await locked(c,j);
  const {rows}=await c.query<{role:string;body:string;plan?:Job['plan'];hasFiles:boolean}>(`SELECT m.role,m.body,t.plan,
   jsonb_array_length(COALESCE(origin.attachments,m.attachments))>0 AS "hasFiles"
   FROM teaching.conversation_messages m LEFT JOIN teaching.conversation_tasks t ON m.task_id=t.id
   LEFT JOIN teaching.conversation_messages origin ON origin.iss=t.iss AND origin.room_id=t.room_id AND origin.seq=t.message_seq
   WHERE m.iss=$1 AND m.room_id=$2 AND m.seq<=$3 ORDER BY m.seq DESC LIMIT 9`,[j.iss,j.room_id,j.message_seq]);
  const question=rows.shift()!.body;
  // Never carry a prior attachment, remembered note or agent response
  // into a turn without the same explicit consent and current versions.
  const history=rows.reverse().filter(m=>!m.plan?.imageGeneration&&!m.hasFiles&&(!m.plan||digest(m.plan.selection)===digest(j.plan.selection)))
   .map(m=>({role:m.role,text:m.body.slice(0,1200)}));
  const image=j.plan.vision?await readVisionOriginal(c,owner(j),j.attachments!,policy):undefined;
  return {question,history,discussion,grant,image};
 });
 const actor=owner(j);
 const emit=(kind:string,text:string)=>inTransaction(pool,async c=>{
  await authorize(c,j,config,policy);
  await locked(c,j);
  await append(c,j.id,kind,text);
 });
 if(j.plan.imageGeneration){
  return {request:{id:j.id,modelId:j.plan.modelId,revision:j.plan.revision,imageGeneration:true as const,input:current.question},proof:{citations:[]},emit};
 }
 if(j.plan.vision){
  const image=current.image;
  if(!image)return missing();
  const {base64:_,...visionInput}=image;
  const input=JSON.stringify({mode:'校园会话',question:current.question,history:current.history,sources:[],visionInput});
  return {request:{id:j.id,modelId:j.plan.modelId,revision:j.plan.revision,input,image},proof:{citations:[],visionInput},emit};
 }
 if(j.plan.selection.knowledgeOnly){
  const citations=await inTransaction(pool,c=>personaKnowledge(c,actor,j.plan.selection,current.question,policy));
  const proof:Proof={citations:citations.map(({text:_,...link})=>link),groundedHashes:citations.map(s=>digest(s.text))};
  const sources=citations.map((s,i)=>({id:'D'+(i+1),material:s.title,section:s.location,text:s.text}));
  const input=JSON.stringify({mode:'校园会话',question:current.question,knowledgeOnly:true,sources});
  return {request:{id:j.id,knowledgeOnly:true as const,modelId:j.plan.modelId,revision:j.plan.revision,input},proof,emit};
 }
 if(j.plan.personalStudio){
  const spec=personalSpec.parse({...j.plan.personalStudio,content:current.question});
  return {request:{id:j.id,modelId:j.plan.modelId,revision:j.plan.revision,input:JSON.stringify(personalInput(spec)),personalStudio:spec},proof:{citations:[]},emit};
 }
 const prepared=grant?.official?{context:JSON.stringify(grant.official),citations:[],voice:undefined}:await runAgent(pool,grant?.seller??actor,grant?.selection??j.plan.selection,current.question,{policy,
  emit:e=>emit(e.kind,e.tool+(e.phase==='start'?' · 开始':' · 完成'))});
 const {context,citations,voice}=prepared;
 const proof:Proof={citations:citations.map(({text:_,...link})=>link),voice};
 const sources=citations.map((v,i)=>({id:'D'+(i+1),material:v.title,section:v.location,text:v.text}));
 const {image:_,...textContext}=current;
 const input=JSON.stringify({...textContext,mode:'校园会话',agentContext:context,sources});
 const request={id:j.id,...(grant?{service:grant.service}:{}),courseId:j.course_id??undefined,modelId:j.plan.modelId,revision:j.plan.revision,input};
 return {request,proof,emit};
}

// Ack is idempotent. Retry a lost ack without requiring a second call to
// the provider, even when new dispatch is disabled.
async function acknowledge(pool:Pool,gateway:ConversationGateway,j:Job){
 await gateway.ack(owner(j),j.id);
 await pool.query('UPDATE teaching.conversation_tasks SET delivery_pending=false WHERE id=$1 AND delivery_pending',[j.id]);
}
async function sweep(pool:Pool,config:ConversationConfig,signal:AbortSignal){
 const {rows}=await pool.query<Job>('SELECT * FROM teaching.conversation_tasks WHERE iss=$1 AND delivery_pending ORDER BY created_at LIMIT 32',[config.issuer]);
 let failed=false;
 for(const j of rows){
  if(signal.aborted)break;
  try{await acknowledge(pool,config.gateway,j)}catch{failed=true}
 }
 if(failed)throw Error('Conversation acknowledgement pending');
}

// Once dispatched_at commits, a lease handoff may only read the original
// wallet delivery record. A missing proof is not permission to charge again.
export async function runNextConversation(pool:Pool,config:ConversationConfig,policy?:PublicationPolicy,
 signal:AbortSignal=new AbortController().signal){
 if(config.concurrency===0||signal.aborted||!await config.allowed()||config.accepting?.()===false)return false;
 const [j]=await claim(pool,config,1);
 if(!j)return false;
 await deliver(pool,config,policy,signal,j);
 return true;
}
async function deliver(pool:Pool,config:ConversationConfig,policy:PublicationPolicy|undefined,signal:AbortSignal,j:Job){
 try{await processJob(pool,config,policy,signal,j)}
 catch(error){
  // The new owner alone can publish the answer or decide its disposition.
  if(!(error instanceof LostLease))throw error;
 }
}
async function processJob(pool:Pool,config:ConversationConfig,policy:PublicationPolicy|undefined,signal:AbortSignal,j:Job){
 const actor=owner(j),gateway=config.gateway;
 const check=async()=>{
  signal.throwIfAborted();
  if(!await config.allowed())fail(403,'当前站点已暂停。');
 };
 const verify=async()=>{
  await check();
  await inTransaction(pool,async c=>{await authorize(c,j,config,policy);await locked(c,j)});
 };
 let result:ModelReply|undefined;
 try{
  signal.throwIfAborted();
  if(j.request_digest)result=await gateway.lookup(actor,j.id);
  else{
   const {request,proof,emit}=await prepare(pool,j,config,policy);
   if(j.plan.selection.knowledgeOnly&&!proof.citations.length){
    await check();
    await inTransaction(pool,async c=>{
     await authorize(c,j,config,policy);await locked(c,j);
     const seq=await advance(c,j.iss,j.room_id);
     await c.query(`INSERT INTO teaching.conversation_messages(iss,room_id,seq,role,author_id,body,task_id)
      VALUES ($1,$2,$3,'assistant',$4,$5,$6)`,[j.iss,j.room_id,seq,j.author_id,noAvatarKnowledge,j.id]);
     await c.query(`UPDATE teaching.conversation_tasks SET status='completed',lease=NULL,lease_until=NULL,
      references_used=$2 WHERE id=$1 AND dispatched_at IS NULL`,[j.id,{citations:[],outcome:'no_knowledge'}]);
     await append(c,j.id,'completed',noAvatarKnowledge);
    });
    return; // No gateway, points, delivery receipt, acknowledgement or memory.
   }
   result=await gateway.invoke(actor,request,{signal,verify,
    stageImage:j.plan.imageGeneration?async(bytes,mime)=>{
     await verify();
     const f=await writeGeneratedParts(pool,actor,bytes,mime);
     await inTransaction(pool,async c=>{
      await authorize(c,j,config,policy);await locked(c,j);
      await generatedUpload(c,actor,f,'pin');
      const updated=await c.query(`UPDATE teaching.conversation_tasks SET references_used=jsonb_set(references_used,'{stagedImage}',$3::jsonb)
       WHERE id=$1 AND request_digest=$2 AND NOT (references_used ? 'stagedImage')`,[j.id,j.request_digest,JSON.stringify(f)]);
      if(updated.rowCount!==1)throw new LostLease('Original image staging changed');
     });
     j.references_used={...j.references_used!,stagedImage:f};
     return f;
    }:undefined,
    abandonImage:j.plan.imageGeneration?async f=>{
     await inTransaction(pool,async c=>{
      await locked(c,j);
      const updated=await c.query(`UPDATE teaching.conversation_tasks SET references_used=references_used-'stagedImage'
       WHERE id=$1 AND request_digest=$2 AND references_used->'stagedImage'=$3::jsonb`,[j.id,j.request_digest,JSON.stringify(f)]);
      if(updated.rowCount===1)await generatedUpload(c,actor,f,'release');
     });
    }:undefined,
    delta:text=>j.plan.personalStudio||j.plan.selection.knowledgeOnly||j.plan.vision?Promise.resolve():emit('delta',text),
    // Linearize the final payment with withdrawal and roster changes.
    // The P4 journal uses its own pool and a durable original task id.
    commit:async run=>{
     await check();
     return inTransaction(pool,async c=>{
      await authorize(c,j,config,policy);
      await locked(c,j);
      return run();
     });
    },
    begin:async checksum=>{
     await check();
     await inTransaction(pool,async c=>{
      await authorize(c,j,config,policy);
      await locked(c,j);
      const changed=await c.query(`UPDATE teaching.conversation_tasks SET dispatched_at=now(),request_digest=$2,
       references_used=$3 WHERE id=$1 AND dispatched_at IS NULL`,[j.id,checksum,proof]);
      if(!changed.rowCount)throw Error('Already dispatched');
      await append(c,j.id,'dispatch','已提交模型');
     });
     j.request_digest=checksum;
     j.references_used=proof;
    }});
  }
  if(!result||!j.request_digest||result.digest!==j.request_digest||!Number.isFinite(result.points)||result.points<0)
   throw Error('No matching receipt');
  const parsed=JSON.parse(result.text);
  if(j.plan.selection.knowledgeOnly&&!verifiedExcerpt(parsed,j.references_used?.groundedHashes))throw Error('Unverified original receipt');
  const {answer,citations}=parsed;
  if(typeof answer!=='string'||!answer.trim())throw Error('Invalid receipt');
  if(j.plan.personalStudio){const resource=personalOutput.parse(JSON.parse(answer));if(resource.kind!==j.plan.personalStudio.kind)throw Error('Mismatched Studio receipt');}
  const {points}=result;
  const used=j.references_used!;
  const references={...used,citations:used.citations.filter((_,i)=>citations?.includes('D'+(i+1)))};
  const memoryRealm=j.iss===config.issuer&&!j.course_id&&!j.plan.market&&!j.plan.personalStudio&&!j.plan.avatarTest&&j.plan.selection.avatar?config.interactionRealm:undefined;
  await inTransaction(pool,async c=>{
   if(memoryRealm)await lockMemoryRealm(c,memoryRealm);
   await authorize(c,j,config,policy);
   await locked(c,j);
   if(j.plan.imageGeneration){
    const f=references.stagedImage;
    if(!f||!parsed.image||f.fileId!==parsed.image.fileId||f.sha256!==parsed.image.sha256||f.size!==parsed.image.size||f.name!==parsed.image.name)
     throw Error('Original image receipt mismatch');
    await generatedUpload(c,actor,f,'deliver');
    references.generatedImage=await attachGeneratedImage(c,actor,f.fileId);
    delete references.stagedImage;
   }
   const seq=await advance(c,j.iss,j.room_id);
   await c.query(`INSERT INTO teaching.conversation_messages(iss,room_id,seq,role,author_id,body,task_id)
    VALUES ($1,$2,$3,'assistant',$4,$5,$6)`,[j.iss,j.room_id,seq,j.author_id,answer,j.id]);
   await c.query(`UPDATE teaching.conversation_tasks SET status='completed',points=$2,lease=NULL,lease_until=NULL,
    delivery_pending=true,references_used=$3 WHERE id=$1`,[j.id,points,references]);
   if(memoryRealm)await captureInteraction(c,memoryRealm,owner(j),j.id);
   await append(c,j.id,'completed','回复已保存');
  });
  await acknowledge(pool,gateway,j).catch(()=>{});
 }catch(error){
  if(error instanceof LostLease)throw error;
  // Missing projection evidence closes access immediately. Before the
  // durable dispatch boundary it is safe to wait for repair on the same
  // task. After that boundary only receipt lookup is allowed.
  if(!j.request_digest&&(signal.aborted||transientBeforeDispatch(error)||j.plan.market&&error instanceof TeachingError&&error.status===503)){
   await pool.query(`UPDATE teaching.conversation_tasks SET status='queued',lease=NULL,
    lease_until=CASE WHEN $3 THEN NULL ELSE now()+interval '1 minute' END
    WHERE id=$1 AND lease=$2 AND dispatched_at IS NULL`,[j.id,j.lease,signal.aborted]);
   // A COMMIT response may have been lost. Zero rows means the lease
   // changed or dispatch actually committed. Only receipt recovery may run.
   return;
  }
  const revoked=permissionError(error);
  // Only the trusted in-process gateway can prove a completed provider
  // response was rejected before settlement, and only for this exact
  // private Studio dispatch. All other errors after dispatch still recover
  // exclusively through the original receipt, never resend.
  const personalRejected=!!(j.plan.personalStudio&&error instanceof PersonalStudioOutputRejected);
  const personaRejected=!!(j.plan.selection.knowledgeOnly&&error instanceof PersonaOutputRejected);
  const imageRejected=!!(j.plan.imageGeneration&&error instanceof ImageOutputRejected);
  const rejected=!!(j.request_digest&&!result&&(personalRejected||personaRejected||imageRejected)&&
   (error instanceof PersonalStudioOutputRejected||error instanceof PersonaOutputRejected||error instanceof ImageOutputRejected)&&error.taskId===j.id&&error.digest===j.request_digest);
  const status=revoked?'revoked':j.request_digest&&!rejected?'uncertain':'failed';
  const text=revoked?'授权或资源版本已变化，任务已停止。':rejected&&imageRejected?'原图或授权未通过校验，未扣平台积分。':rejected&&personaRejected?'模型未能提供可核验的分身知识原文，未返回模型草稿，不扣平台积分。':rejected?
   '个人学习成果未通过结构或个人原文校验，本次不扣平台积分。可重新发起生成。':status==='uncertain'?
   '等待核对原任务的扣款回执，请勿重复提交。':'生成前检查未通过，请核对模型配置、额度和资料。';
  const settled=revoked&&result&&result.digest===j.request_digest?result:undefined;
  await inTransaction(pool,async c=>{
   await locked(c,j);
   await c.query(`UPDATE teaching.conversation_tasks SET status=$2,lease=NULL,delivery_pending=$3,points=$4,
    lease_until=CASE WHEN $2='uncertain' THEN now()+interval '1 minute' END WHERE id=$1`,[j.id,status,!!settled,rejected?0:settled?.points]);
   // The original debit is proven, but its initiating school session no
   // longer permits delivery. Retain the task/digest, cost and accounting
   // journal; expire only this task's never-delivered generated staging.
   // Missing/ambiguous receipts retain their pins for original-key recovery.
   if(settled&&j.plan.imageGeneration&&j.references_used?.stagedImage&&!j.references_used.generatedImage){
    const f=j.references_used.stagedImage;
    await generatedUpload(c,actor,f,'release');
    await c.query(`UPDATE teaching.conversation_tasks SET references_used=references_used-'stagedImage'
     WHERE id=$1 AND status='revoked' AND references_used->'stagedImage'=$2::jsonb`,[j.id,JSON.stringify(f)]);
   }
   if(j.status!==status)await append(c,j.id,status,text);
  });
  if(settled)await acknowledge(pool,gateway,j).catch(()=>{});
 }
}

// The authoritative PG task row doubles as the transactional outbox. Web
// requests only wake this drain; their socket is not the lifetime of a job.
export function conversationService(pool:Pool,config:ConversationConfig,policy:PublicationPolicy|undefined,signal:AbortSignal){
 const slots=config.concurrency??1;
 if(!Number.isInteger(slots)||slots<0||slots>8)throw Error('Invalid conversation concurrency');
 const active=new Set<Promise<void>>();
 const pending=()=>console.warn('Conversation delivery pending');
 let nextSweep=0,stopped=false;
 const acks=recoveryTask(async()=>{
  try{if(await config.allowed())await sweep(pool,config,signal)}catch{pending()}
 },signal);
 let claiming:Promise<void>|undefined,requested=false;
 async function drain(){
  while(requested&&!stopped&&!signal.aborted&&active.size<slots){
   requested=false;
   if(!await config.allowed()||stopped||signal.aborted||config.accepting?.()===false)return;
   for(const job of await claim(pool,config,slots-active.size)){
    const task=deliver(pool,config,policy,signal,job).catch(pending).finally(()=>{
     active.delete(task);
     schedule();
    });
    active.add(task);
   }
  }
 }
 // Coalesce wakeups during a claim, never during inference. Every freed
 // slot rechecks the PG queue even if the pool was full when notified.
 function schedule(){
  if(stopped||signal.aborted||active.size>=slots)return;
  requested=true;
  claiming??=drain().catch(pending).finally(()=>{
   claiming=undefined;
   if(requested)schedule();
  });
 }
 function kick(){
  if(stopped||!slots||signal.aborted||config.accepting?.()===false)return;
  // Do not scan once per notification, but allow periodic wakeups to
  // reconcile a lost ACK even if there is always an active generation.
  const now=Date.now();
  if(now>=nextSweep){
   nextSweep=now+5000;
   void acks.drain();
  }
  schedule();
 }
 // A graceful scale-in first stops fetching, including any pending wake.
 // Already-issued claims finish under their leases until the caller aborts.
 function stop(){
  stopped=true;
  requested=false;
 }
 async function idle(){
  while(claiming||active.size||acks.idle())await Promise.all([claiming,...active,acks.idle()]);
 }
 return {config,kick,idle,stop};
}
export type Conversations=ReturnType<typeof conversationService>;

// Cover the full continuation window and allow time to commit and acknowledge.
// A forced stop after dispatch still recovers only from the original proof.
export async function drainConversations(service:Conversations|undefined,lifetime:AbortController){
 if(!service)return;
 service.stop();
 const deadline=setTimeout(()=>lifetime.abort(Error('Conversation shutdown deadline')),gatewayContinuationMs+30000);
 try{await service.idle()}finally{clearTimeout(deadline)}
}
