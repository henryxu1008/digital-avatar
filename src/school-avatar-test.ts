import type {Me} from '../shared/teaching-api';
import {conversationModelsSchema,conversationReceiptSchema,conversationSchema,conversationTaskSchema,roomsPath,tasksPath,type Room} from '../shared/conversation-api';
import type {Avatar} from './identity';
import {request} from './remote-teaching/client';
import {schoolCommand,followSchoolTask} from './school-conversations';
import {rememberPointer} from './recovery-pointer';

type Pin=NonNullable<Avatar['school']>;
const stale=()=>Error('原测试记录不匹配或已失效，请重新核对。');
export async function startSchoolAvatarTest(me:Me,pin:Pin,scope:string,text:string,preferred:number|undefined,room:Room|undefined,signal:AbortSignal){
 const {items}=await request(roomsPath+'/models',conversationModelsSchema,me,signal);
 const model=items.find(m=>m.modelId===preferred)??(items.length===1?items[0]:undefined);
 if(!model)throw Error('没有匹配的已授权模型，请核对模型和路由配置。');
 if(room&&(!room.avatarTest||room.personalAvatarId!==pin.avatarId||room.ownerId!==me.userId||room.isGroup||room.archivedAt))throw stale();
 const generate={modelId:model.modelId,revision:model.revision,avatarTest:true as const,selection:{knowledgeOnly:true as const,avatar:{
  avatarId:pin.avatarId,avatarRevision:pin.revision,mountRevision:pin.mountRevision}}};
 const body={text,expectedRevision:room?.revision??1,generate};
 const accepted=await schoolCommand(me,'avatar-test:'+scope,{room:room?.conversationId,body},async({key,creation})=>{
  const created=room?undefined:await request(roomsPath,conversationReceiptSchema,me,signal,{id:creation,command:{kind:'conversation',body:{title:'分身对话测试',participants:[]}}});
  if(created&&created.requestId!==creation)throw stale();
  const roomId=room?.conversationId??created!.conversationId;
  signal.throwIfAborted();
  rememberPointer(scope,key); // before dispatch, not after the response
  const r=await request(roomsPath+'/'+roomId+'/messages',conversationReceiptSchema,me,signal,{id:key,command:{kind:'conversation',body}});
  if(r.requestId!==key||r.conversationId!==roomId||!r.taskId||r.revision!==body.expectedRevision+1)throw stale();
  return r;
 },signal);
 rememberPointer(scope,accepted.requestId);
 return accepted.requestId;
}
// GETs only, including queued/uncertain tasks. Never resend an inference or settle a local wallet.
export async function readSchoolAvatarTest(me:Me,pin:Pin,key:string,signal:AbortSignal,delta:(s:string)=>void){
 const r=await request(roomsPath+'/receipts/'+key,conversationReceiptSchema,me,signal);
 if(r.requestId!==key||!r.taskId)throw stale();
 const taskId=r.taskId;
 const read=()=>request(tasksPath+'/'+taskId,conversationTaskSchema,me,signal);
 const check=(t:Awaited<ReturnType<typeof read>>)=>{
  if(t.taskId!==taskId||!t.avatarTest||t.avatarTest.avatarId!==pin.avatarId||t.avatarTest.avatarRevision!==pin.revision||
   t.avatarTest.mountRevision!==pin.mountRevision||t.status==='revoked'||t.status==='failed')throw stale();
 };
 let t=await read();check(t);
 if(t.status!=='completed'){await followSchoolTask(me,taskId,signal,delta);t=await read();check(t)}
 // readTask paginates events; the durable result and points remain in the original task/message.
 const page=await request(roomsPath+'/'+r.conversationId+'?before='+(r.revision+2),conversationSchema,me,signal);
 const q=page.messages.find(m=>m.seq===r.revision&&m.role==='user'&&m.authorId===me.userId&&m.taskId===taskId&&!m.redacted);
 const a=page.messages.find(m=>m.seq===r.revision+1&&m.role==='assistant'&&m.taskId===taskId&&!m.redacted);
 if(!page.room.avatarTest||page.room.ownerId!==me.userId||page.room.conversationId!==r.conversationId||page.room.isGroup||
  page.room.personalAvatarId!==pin.avatarId||!q||!a||(!Number.isFinite(t.points)&&t.outcome!=='no_knowledge'))throw stale();
 return {room:page.room,question:q.text,answer:a.text,cost:t.points??0};
}
