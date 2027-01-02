import {useEffect,type Dispatch,type SetStateAction} from 'react';
import {update} from 'idb-keyval';
import {conversationSchema,conversationModelsSchema,conversationImageModelsSchema,roomsSchema,roomsPath,conversationReceiptSchema,conversationTaskSchema,
 tasksPath,sendMessageSchema,createRoomSchema,type Room,type Conversation,type ConversationCommandBody,type RoomPreference,
 type ConversationReceipt,type SendMessage,type ConversationModels,type Message} from '../shared/conversation-api.ts';
import {actorKey,request,TeachingError} from './remote-teaching/client.ts';
import {teachingDrafts} from './remote-teaching/draft-store.ts';
import {checkTaskCursor} from './task-stream.ts';
import type {Me} from '../shared/teaching-api.ts';
import type {Store} from './identity.ts';
import type {RoomMessage} from './discussion-rooms.ts';
import {visionMime} from '../shared/conversation-vision.ts';

type SetStore=Dispatch<SetStateAction<Store>>;
type Intent={key:string;digest:string;creation:string;imageModel?:{modelId:number;revision:number};done?:number};
const notify=()=>window.dispatchEvent(new Event('school-conversations'));
const lost=()=>Error('上次发送结果待核对，请恢复连接后核对原会话。');
const rejected=(e:unknown)=>e instanceof TeachingError&&[400,403,404,409,413,415,422,429].includes(e.status);
const check=(me:Me,key:string,signal?:AbortSignal)=>request(roomsPath+'/receipts/'+key,conversationReceiptSchema,me,signal)
 .then(r=>{if(r.requestId!==key)throw lost();return r}).catch(e=>{if(e instanceof TeachingError&&e.status===404)return;throw e});
const write=(me:Me,path:string,key:string,body:ConversationCommandBody,signal?:AbortSignal)=>
 request(roomsPath+path,conversationReceiptSchema,me,signal,{id:key,command:{kind:'conversation',body}});
async function receipt(me:Me,path:string,key:string,body:ConversationCommandBody,signal?:AbortSignal){
 try{
  const r=await write(me,path,key,body,signal);
  if(r.requestId!==key)throw lost();
  return r;
 }catch(e){
  if(rejected(e)||signal?.aborted)throw e;
  const r=await check(me,key,signal);
  if(!r)throw lost();
  return r;
 }
}
// One browser operation covers both opening the room and dispatching a
// paid message. Keep only opaque keys and a digest, never the prompt itself.
export async function schoolCommand(me:Me,scope:string,data:unknown,run:(intent:Intent,pinImage:(model:NonNullable<Intent['imageModel']>)=>Promise<NonNullable<Intent['imageModel']>>)=>Promise<ConversationReceipt>,signal?:AbortSignal,onReserved?:(id:string)=>void){
 const started=Date.now();
 const path=JSON.stringify(['conversation-v1',actorKey(me),scope]);
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));
 const digest=btoa(String.fromCharCode(...new Uint8Array(bytes)));
 const fresh={key:crypto.randomUUID(),creation:crypto.randomUUID(),digest};
 let pending:Intent|undefined;
 await update<Intent>(path,old=>pending=old&&(!old.done||old.done>=started&&old.digest===digest)?old:fresh,teachingDrafts);
 let attempt=pending!;
 const clear=(done=false)=>update<Intent|undefined>(path,old=>old?.key===attempt.key&&old.digest===attempt.digest?
  (done?{...old,done:Date.now()}:undefined):old,teachingDrafts);
 try{
  if(attempt!==fresh){
   const confirmed=await check(me,attempt.key,signal);
   if(confirmed){
    await clear(true);
    if(attempt.digest!==digest)throw Error('原消息已受理，请核对后再发送新消息。');
    signal?.throwIfAborted();onReserved?.(attempt.key);return confirmed;
   }
   if(attempt.digest!==digest){
    // A negative receipt lookup does not cancel a request still in flight.
    // Keep its message key so both payloads race on the same database lock.
    // A changed first turn gets an independent (free) room creation key.
    const original=attempt;
    await update<Intent|undefined>(path,old=>{
     if(old?.key!==original.key||old.done||old.digest!==original.digest)throw lost();
     return attempt={...fresh,key:original.key};
    },teachingDrafts);
   }
  }
  signal?.throwIfAborted();
  onReserved?.(attempt.key);
  const result=await run(attempt,async(model)=>{
   // Pin the first published per-image price/model revision, before dispatch.
   // A reconnect, second tab or newly published price must not switch slots.
   let pinned:Intent['imageModel'];
   await update<Intent>(path,old=>{
    if(!old||old.key!==attempt.key||old.digest!==attempt.digest)throw lost();
    pinned=old.imageModel??model;
    return {...old,imageModel:pinned};
   },teachingDrafts);
   return pinned!;
  });
  if(result.requestId!==attempt.key)throw lost();
  await clear(true);
  return result;
 }catch(e){
  if(rejected(e))await clear();
  throw e;
 }finally{notify()}
}
export async function schoolVisionModel(me:Me,signal:AbortSignal,preferredId?:number){
 const {items}=await request(roomsPath+'/models?input=image',conversationModelsSchema,me,signal);
 const model=preferredId===undefined?items[0]:items.find(m=>m.modelId===preferredId);
 if(!model)throw Error('暂无匹配的已发布图片理解模型，请核对能力和积分费率。');
 return model;
}
export async function sendSchoolTurn(me:Me,text:string,signal:AbortSignal,options:{
 room?:Room;onReserved?:(id:string)=>void;courseId?:number;modelId?:number;plain?:boolean;selection?:NonNullable<SendMessage['generate']>['selection'];
 attachments?:SendMessage['attachments'];vision?:Pick<ConversationModels['items'][number],'modelId'|'revision'>;
}={}){
 const {room,courseId,plain,selection={},attachments,vision}=options;
 if(room?.isGroup&&(attachments?.length||Object.keys(selection).length))throw Error('群聊不能使用私人挂载和附件。');
 if(vision&&(plain||courseId!==undefined||room?.courseId!==undefined||room?.discussionId||room?.personalAvatarId||Object.keys(selection).length||attachments?.length!==1))
  throw Error('校园图片理解当前仅限本人普通私聊，不支持课程、小组、服务或分身会话。');
 let generate:SendMessage['generate'];
 if(!plain){
  const {items}=await request(roomsPath+'/models'+(vision?'?input=image':''),conversationModelsSchema,me,signal);
  const model=vision?items.find(m=>m.modelId===vision.modelId&&m.revision===vision.revision):
   options.modelId===undefined&&items.length===1?items[0]:items.find(m=>m.modelId===options.modelId);
  if(!model)throw Error('没有匹配的已授权模型，请核对模型和路由配置。');
  generate={modelId:model.modelId,revision:model.revision,selection,...(vision?{vision:true as const}:{})};
 }
 const body=sendMessageSchema.parse({expectedRevision:room?.revision??1,text,generate,attachments});
 const start=!room?createRoomSchema.parse({courseId,title:Array.from(text.trim()).slice(0,50).join(''),participants:[]}):undefined;
 return schoolCommand(me,'send:'+(room?.conversationId??'new:'+(courseId??'')),{start,body},async({key,creation})=>{
  const id=room?.conversationId??(await receipt(me,'',creation,start!,signal)).conversationId;
  const r=await receipt(me,'/'+id+'/messages',key,body,signal);
  if(r.conversationId!==id||r.revision!==body.expectedRevision+1||!!r.taskId!==!!generate)throw lost();
  return r;
 },signal,options.onReserved);
}
// An ordinary private image turn reuses conversation receipts, task recovery and
// authorized resource downloads; it never calls the browser media ledger.
export async function sendSchoolChatImage(me:Me,prompt:string,signal:AbortSignal,{room,onReserved}:{room?:Room;onReserved?:(id:string)=>void}={}){
 const text=prompt.trim();
 if(!['教师端','学生端'].includes(me.role)||!text||Array.from(text).length>2000)throw Error('请输入 1 至 2000 字的图片要求。');
 if(room&&(room.ownerId!==me.userId||room.isGroup||room.archivedAt||room.courseId!==undefined||room.discussionId||room.personalAvatarId||
  room.participants.length!==1||room.participants[0]!==me.userId))throw Error('校园生图当前仅支持本人的普通私聊。');
 const start=!room?createRoomSchema.parse({title:Array.from(text).slice(0,50).join(''),participants:[]}):undefined;
 return schoolCommand(me,'image:'+(room?.conversationId??'new'),{start,text,revision:room?.revision},async(intent,pin)=>{
  const {items}=await request(roomsPath+'/image-models',conversationImageModelsSchema,me,signal);
  const selected=intent.imageModel??items[0];
  if(!selected)throw Error('当前身份没有可用的校园生图模型，请管理员核对发布状态、开放角色和每张图的积分费率。');
  const model=await pin({modelId:selected.modelId,revision:selected.revision});
  if(!items.some(item=>item.modelId===model.modelId&&item.revision===model.revision))throw new TeachingError(409,'生图模型或费率已变更，请重新核对。');
  const body=sendMessageSchema.parse({expectedRevision:room?.revision??1,text,generate:{...model,selection:{},imageGeneration:true}});
  const id=room?.conversationId??(await receipt(me,'',intent.creation,start!,signal)).conversationId;
  const r=await receipt(me,'/'+id+'/messages',intent.key,body,signal);
  if(r.conversationId!==id||r.revision!==body.expectedRevision+1||!r.taskId)throw lost();
  return r;
 },signal,onReserved);
}
export function saveSchoolPreference(me:Me,room:Room,patch:Omit<RoomPreference,'expectedRevision'>){
 const body={expectedRevision:room.preferenceRevision??1,...patch};
 return schoolCommand(me,'preference:'+room.conversationId,body,({key})=>
  receipt(me,'/'+room.conversationId+'/preferences',key,body));
}
export function saveSchoolGroup(me:Me,courseId:number,title:string,participants:string[],room?:Room){
 if(!room&&!participants.length||participants.length>20)throw Error('每次可邀请同一课程的 1 至 20 位成员。');
 if(room){
  if(room.ownerId!==me.userId||courseId!==room.courseId)throw Error('请重新核对分组授权。');
  if(me.role!=='教师端'&&(participants.some(id=>!room.participants.includes(id))||room.title!==title))
   throw Error('仅授课教师可以增补成员或修改分组名称。');
  const command={expectedRevision:room.revision,participants,...(room.title!==title?{title}:{})};
  return schoolCommand(me,'members:'+room.conversationId,command,({key})=>receipt(me,'/'+room.conversationId+'/participants',key,command));
 }
 const command=createRoomSchema.parse({courseId,title,participants});
 return schoolCommand(me,'group:'+courseId,command,({key})=>receipt(me,'',key,command));
}
export async function manageSchoolGroup(me:Me,room:Room,change:'close'|'leave'|{accountId:string;label:string}){
 const body={expectedRevision:room.revision,participants:[],...(typeof change==='string'?{exit:change}:{assignment:change})};
 try{
  await schoolCommand(me,'members:'+room.conversationId,body,({key})=>receipt(me,'/'+room.conversationId+'/participants',key,body));
 }catch(e){
  // A successful exit revokes the receipt as well. Reconcile only the
  // intended postcondition after a lost acknowledgement.
  if(typeof change!=='string'||rejected(e)||(await schoolHistory(me)).some(r=>r.conversationId===room.conversationId))throw e;
 }
}
export const readSchoolConversationReceipt=check;
export async function readSchoolRoom(me:Me,id:string,signal?:AbortSignal){
 const current=await request(roomsPath+'/'+id,conversationSchema,me,signal);
 if(current.room.conversationId!==id)throw lost();
 return current;
}
// Reopen the authoritative source window, including old responses outside the latest page.
// A revoked source is redacted by the server. A different task/sequence is never a substitute.
export async function readInteractionSource(me:Me,ref:string,taskId:string,avatarId:string,signal:AbortSignal){
 const m=/^([a-f0-9-]{36}):([1-9]\d*)$/i.exec(ref),seq=m&&Number(m[2]);if(!m||!seq||!Number.isSafeInteger(seq))throw lost();
 const page=await request(roomsPath+'/'+m[1]+'?before='+(seq+1),conversationSchema,me,signal);
 if(page.room.conversationId!==m[1]||page.room.ownerId!==me.userId||page.room.isGroup||page.room.personalAvatarId&&page.room.personalAvatarId!==avatarId)throw lost();
 const answer=page.messages.find(r=>r.seq===seq&&r.taskId===taskId&&r.role==='assistant'&&!r.redacted);
 if(!answer)throw lost();
 const question=page.messages.find(r=>r.taskId===taskId&&r.role==='user'&&!r.redacted);
 return {answer:answer.text,question:question?.text};
}
// Private room revision 1 is creation. Only a user message or assistant
// message advances it; participant edits are disallowed and preferences
// have a separate revision. Read older windows by sequence, not by offset.
function schoolMessage(me:Me,id:string,m:Message){
 const image=m.redacted?undefined:m.image,file=image?.file,type=file&&visionMime(file.name);
 return {id:id+':'+m.seq,text:m.redacted?'授权已失效':m.text,role:m.role,schoolTaskId:m.redacted?undefined:m.taskId,
  ...(image&&file&&type?{attachment:{id:file.fileId,name:file.name,size:file.size,type,school:{me,resourceId:image.resourceId,revision:image.revision,file}}}:{})};
}
export async function schoolMessagePage(me:Me,id:string,revision:number,start:number,end:number,signal:AbortSignal){
 const page=await request(roomsPath+'/'+id+'?before='+(end+2),conversationSchema,me,signal);
 if(page.room.conversationId!==id||page.room.isGroup||page.room.revision!==revision)throw lost();
 const rows=page.messages.slice(-(end-start));
 if(rows.length!==end-start||rows.some((r,i)=>r.seq!==start+i+2))throw lost();
 return rows.map(m=>schoolMessage(me,id,m));
}
export async function schoolHistory(me:Me,signal?:AbortSignal){
 const all=new Map<string,Room>();
 for(let page=1;;page++){
  const snapshot=await request(roomsPath+'?page='+page,roomsSchema,me,signal);
  for(const item of snapshot.items)if(!all.has(item.conversationId))all.set(item.conversationId,item);
  if(!snapshot.hasMore)break;
  if(!snapshot.items.length)throw lost();
 }
 return [...all.values()];
}
function groupMessages(detail:Conversation){
 const messages:RoomMessage[]=[];
 for(const item of detail.messages){
  const q=item.redacted?'授权已失效':item.text;
  const original=item.role==='assistant'&&item.taskId?detail.messages.find(m=>m.taskId===item.taskId&&m.role==='user'):undefined;
  const row=original&&messages.find(m=>m.id===String(original.seq));
  if(row){row.serviceReply={text:q,name:'智能对话'};continue}
  messages.push({id:String(item.seq),q,senderId:item.authorId,mentions:[],time:item.createdAt});
 }
 return messages;
}
export function projectSchoolRooms(store:Store,me:Me,rooms:Room[],active?:Conversation):Store{
 if(store.school!==me)return store;
 const selected=active?.room.conversationId;
 const current=store.schoolRooms??[];
 const rows=rooms.map(r=>r.conversationId===selected?active!.room:r);
 const valid=rows.filter(r=>!('avatarTest' in r&&r.avatarTest===true)&&(!r.courseId||me.courses.some(c=>c.id===r.courseId)));
 const own=store.personal[me.userId];
 const favoriteConversations=valid.filter(r=>r.favorite).map(r=>(r.isGroup?'room:':'general:')+r.conversationId);
 const generalChats=valid.filter(r=>!r.isGroup).map(r=>{
  const id=r.conversationId;
  const messages=id===selected?active!.messages.map(m=>schoolMessage(me,id,m)):[];
  const last=id===selected?active!.messages.at(-1):undefined;
  const schoolTask=last?.role==='user'?last.taskId:undefined;
  return {id,title:r.title,updatedAt:r.updatedAt,archivedAt:r.archivedAt,messages,schoolTask,schoolAvatarId:r.personalAvatarId,avatarId:r.personalAvatarId?own.avatars.find(a=>a.school?.avatarId===r.personalAvatarId)?.id:undefined,
   schoolRevision:id===selected?r.revision:undefined};
 });
 const discussionRooms=valid.filter(r=>r.isGroup).map(r=>({id:r.conversationId,ownerId:r.ownerId,
  origin:'personal' as const,courseId:r.courseId,
  roles:Object.fromEntries(Object.entries(r.assignments??{}).map(([id,label])=>['user:'+id,label])),
  agents:[],studentIds:r.participants,
  productKeys:[],name:r.title,createdAt:r.groupPreview?.createdAt??r.updatedAt,messages:r.conversationId===selected?groupMessages(active!):[]}));
 if(JSON.stringify(current)===JSON.stringify(valid)&&JSON.stringify(own.generalChats)===JSON.stringify(generalChats)&&
  JSON.stringify(store.discussionRooms)===JSON.stringify(discussionRooms))return store;
 return {...store,schoolRooms:valid,discussionRooms,personal:{...store.personal,
  [me.userId]:{...own,generalChats,favoriteConversations}}};
}
export async function followSchoolTask(me:Me,id:string,signal:AbortSignal,onDelta:(text:string)=>void){
 let after=0,delay=350;
 for(;;){
  signal.throwIfAborted();
  try{
   const t=await request(tasksPath+'/'+id+'?after='+after,conversationTaskSchema,me,signal);
   signal.throwIfAborted();
   checkTaskCursor(t,id,after);
   if(t.status==='revoked')throw new TeachingError(403,'授权已失效。');
   for(const e of t.events)if(e.kind==='delta')onDelta(e.text);
   after=t.lastSeq;
   if(t.status==='completed')return;
   if(t.status==='failed')throw new TeachingError(409,'生成失败，请核对服务记录。');
   delay=t.status==='uncertain'?5000:400;
  }catch(e){
   if(signal.aborted||e instanceof TeachingError&&e.status<500&&![408,429].includes(e.status))throw e;
   if(delay>=8000)throw lost();
   delay=Math.min(delay*2,8000);
  }
  await new Promise<void>((resolve,reject)=>{
   const cancel=()=>{clearTimeout(timer);reject(signal.reason)};
   const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},delay);
   signal.addEventListener('abort',cancel,{once:true});
  });
 }
}
export function useSchoolRooms(me:Me|undefined,selection:string,set:SetStore){
 const id=selection.match(/^(?:general|room):(.+)$/)?.[1];
 useEffect(()=>{
  if(!me)return;
  let requestController:AbortController|undefined,timer:number|undefined;
  const read=async()=>{
   requestController?.abort();
   const {signal}=requestController=new AbortController();
   clearTimeout(timer);
   try{
    const rooms=await schoolHistory(me,signal);
    const active=id&&rooms.some(r=>r.conversationId===id)?await readSchoolRoom(me,id,signal):undefined;
    if(!signal.aborted)set(s=>projectSchoolRooms(s,me,rooms,active));
   }catch(e){
    if(!signal.aborted&&e instanceof TeachingError&&[401,403,404].includes(e.status))set(s=>projectSchoolRooms(s,me,[]));
   }finally{
    if(!signal.aborted)timer=window.setTimeout(read,15000);
   }
  };
  const events=['online','pageshow','school-refresh','school-conversations','focus'];
  for(const event of events)window.addEventListener(event,read);
  void read();
  return ()=>{requestController?.abort();clearTimeout(timer);for(const event of events)window.removeEventListener(event,read)};
 },[me,id,set]);
}
