import {useEffect,useRef,useState} from 'react';
import {z} from 'zod';
import {roomsPath,createRoomSchema,sendMessageSchema,changeParticipantsSchema,conversationReceiptSchema,
 type ConversationReceipt} from '../../shared/conversation-api.ts';
import type {Me} from '../../shared/teaching-api.ts';
import {useCommandJournal} from './command-journal';
import {base,request,errorMessage,actorKey,TeachingError} from './client.ts';

const draftSchema=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('create'),title:z.string().max(100),members:z.string().max(2600),courseId:z.int().positive().optional(),discussionId:z.uuid().optional()}),
 z.strictObject({kind:z.literal('send'),body:sendMessageSchema.extend({text:z.string().max(4000)})}),
]);
const attemptSchema=z.discriminatedUnion('kind',[
 z.strictObject({kind:z.literal('create'),id:z.uuid(),body:createRoomSchema}),
 z.strictObject({kind:z.literal('send'),id:z.uuid(),conversationId:z.uuid(),body:sendMessageSchema}),
 z.strictObject({kind:z.literal('members'),id:z.uuid(),conversationId:z.uuid(),body:changeParticipantsSchema}),
]);
const stored=z.strictObject({stamp:z.uuid(),draft:draftSchema.optional(),attempt:attemptSchema.optional()}).optional();
type Draft=z.infer<typeof draftSchema>;
type Attempt=z.infer<typeof attemptSchema>;
export type NewRoom=Extract<Draft,{kind:'create'}>;
export type Writer=ReturnType<typeof useConversationWriter>;

// Each room has its own draft and pending write. Never store streamed text,
// model output, attachment bytes, or a membership list fetched from the server.
export function useConversationWriter(me:Me,roomId:string|undefined,committed:(receipt:ConversationReceipt)=>void,refresh:()=>void){
 const key=location.origin+base+roomsPath+'/'+actorKey(me)+'/'+(roomId??'new');
 const journal=useCommandJournal<Draft,Attempt>(key,stored);
 const [error,report]=useState(''),[retry,allow]=useState(false),[busy,lock]=useState(false);
 const requestRef=useRef<AbortController|null>(null);
 useEffect(()=>()=>{requestRef.current?.abort()},[]);
 const {draft,attempt}=journal.entry??{};
 const disabled=busy||journal.blocked||!journal.ready;
 function change(draft?:Draft){
  if(disabled||attempt||requestRef.current)return;
  report('');
  void journal.persist(draft);
 }
 async function run(method:'send'|'check'|'retry',command?:Attempt){
  if(disabled||requestRef.current||method==='send'&&attempt||method==='retry'&&!retry)return;
  const parsed=attemptSchema.safeParse(command??attempt);
  if(!parsed.success){report('请核对内容、学号和已选资源。');return}
  const intent=parsed.data;
  if((intent.kind==='create'?undefined:intent.conversationId)!==roomId){report('会话编号不匹配，已停止提交。');return}
  const controller=new AbortController(),{signal}=controller;
  requestRef.current=controller;lock(true);report('');allow(false);
  try{
   if(method==='send'&&!await journal.persist(draft,intent)||signal.aborted)return;
   const check=method==='check';
   const path=check?roomsPath+'/receipts/'+intent.id:intent.kind==='create'?roomsPath:
    roomsPath+'/'+intent.conversationId+(intent.kind==='send'?'/messages':'/participants');
   const receipt=await request(path,conversationReceiptSchema,me,signal,check?undefined:{
    id:intent.id,command:{kind:'conversation',body:intent.body},
   });
   if(receipt.requestId!==intent.id||(roomId&&receipt.conversationId!==roomId)||
    receipt.revision!==(intent.kind==='create'?1:intent.body.expectedRevision+1))throw Error('Conversation receipt mismatch');
   if(!signal.aborted&&await journal.persist()&&!signal.aborted)committed(receipt);
  }catch(e){
   if(signal.aborted)return;
   const status=e instanceof TeachingError?e.status:0;
   if(status===401){refresh();return}
   if(method==='check'&&status===404){
    allow(true);report('暂未查到回执。请核对授权后按原编号重试。');
   }else if(method!=='check'&&[400,403,404,409,413,415,422,429].includes(status)){
    if(await journal.persist(draft)&&!signal.aborted){
     report(errorMessage(e));
     if(status===409||status===403||status===404)refresh();
    }
   }else report('提交结果待核对。恢复连接后请查询原回执。');
  }finally{
   requestRef.current=null;
   if(!signal.aborted)lock(false);
  }
 }
 return {attempt,draft,change,error,busy,disabled,saving:journal.saving,blocked:journal.blocked,retry,run};
}
