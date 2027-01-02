import type {Me} from '../shared/teaching-api';
import {resourcePath,resourceSchema,type ResourceCommand} from '../shared/resource-api';
import {actorKey,request} from './remote-teaching/client';
import {resourceResult} from './remote-teaching/resource-journal';
import {operationId} from './student-free-conversation-school';
// The edited text is a new private document, not a replacement for the source reply.
export async function saveSchoolConversationNote(me:Me,roomId:string,messageId:string,prompt:string,answer:string,signal:AbortSignal):Promise<void>{
 const key=roomId+':',tail=messageId.slice(key.length),seq=Number(tail);
 if(!messageId.startsWith(key)||!Number.isSafeInteger(seq)||String(seq)!==tail||seq<3||!prompt.trim()||!answer.trim())throw Error('请重新打开原会话并核对回复。');
 const title=prompt.trim().slice(0,88)+(me.role==='教师端'?' · 教学笔记':' · 学习笔记');
 const text='问题：\n'+prompt.trim()+'\n\n整理后的回复：\n'+answer.trim();
 if(text.length>20000)throw Error('笔记超过 20000 字，请先精简。');
 const id=await operationId(['school-conversation-note/v1',actorKey(me),roomId,seq,title,text]);
 const command:ResourceCommand={kind:'resource',body:{expectedRevision:0,noteReply:{roomId,seq},kind:'note',privateMeta:{kind:'note'},title,text,links:[],published:false,indexed:false}};
 const receipt=await resourceResult(me,{id,command},false,signal);
 if(receipt.requestId!==id||receipt.revision!==1)throw Error('保存回执不匹配，请重新打开笔记。');
 const row=await request(resourcePath+'/'+receipt.resourceId+'?revision=1',resourceSchema,me,signal);
 if(!row.canEdit||!row.available||row.published||row.indexed||row.title!==title||row.text!==text||row.privateMeta?.kind!=='note'||row.privateMeta.conversation?.roomId!==roomId||row.privateMeta.conversation.seq!==seq)
  throw Error('保存结果未确认，请核对原笔记。');
}
