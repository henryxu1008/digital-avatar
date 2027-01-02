import type {Me} from '../shared/teaching-api.ts';
import type {User} from './identity';
import {resourcePath,resourceReceiptSchema,resourceSchema,mountsSchema,type FreeReplySource,type ResourceCommand} from '../shared/resource-api.ts';
import {actorKey,request,TeachingError} from './remote-teaching/client.ts';
import {mountsPath,resourceResult} from './remote-teaching/resource-journal.ts';
import {uploadOriginal} from './school-assets.ts';
import {memoryCall,type Snapshot} from './memory-client.ts';
import {fingerprintOf} from './operation-receipt.ts';

function stale(){return Error('回复或目标资料已变化，请重新打开并核对原记录。')}
export function exactReply(roomId:string,messageId:string,avatarId:string):FreeReplySource{
 const prefix=roomId+':',part=messageId.slice(prefix.length),seq=Number(part);
 if(!messageId.startsWith(prefix)||!Number.isSafeInteger(seq)||seq<3||String(seq)!==part)throw stale();
 return {roomId,seq,avatarId};
}
export async function operationId(parts:unknown[]){
 const h=await fingerprintOf(parts);
 // Namespaced deterministic UUIDv8, same operation across devices. The
 // edited content changes the intent; no prompt or answer in a storage key.
 return h.slice(0,8)+'-'+h.slice(8,12)+'-8'+h.slice(13,16)+'-'+((parseInt(h[16],16)&3)|8).toString(16)+h.slice(17,20)+'-'+h.slice(20,32);
}
export async function saveFreeKnowledge(me:Me,source:FreeReplySource,library:{libraryId:string;revision:number},prompt:string,value:string,signal:AbortSignal){
 const title=(prompt.trim().slice(0,72)||'自由对话整理')+' · 自由对话',text='问题：\n'+prompt.trim()+'\n\n整理后的回复：\n'+value;
 const id=await operationId(['student-free-knowledge/v1',actorKey(me),source.roomId,source.seq,source.avatarId,library.libraryId,title,text]);
 const readReceipt=()=>request(resourcePath+'/receipts/'+id,resourceReceiptSchema,me,signal)
  .catch(e=>{if(e instanceof TeachingError&&e.status===404)return undefined;throw e});
 let receipt=await readReceipt();
 if(!receipt){
  const file=new File([text],'knowledge.txt',{type:'text/plain'});
  const {fileId}=await uploadOriginal(me,file,'knowledge',signal);
  const command:ResourceCommand={kind:'resource',body:{freeReply:{...source,editedPrompt:prompt.trim()},expectedRevision:0,kind:'knowledge',title,text,fileId,library:{libraryId:library.libraryId,revision:library.revision},
   privateMeta:{kind:'knowledge',source:'手工文本',enabled:true},links:[],published:false,indexed:true}};
  try{receipt=await resourceResult(me,{id,command},false,signal)}
  catch(e){if(signal.aborted)throw e;receipt=await readReceipt();if(!receipt)throw e}
 }
 if(receipt.requestId!==id||receipt.revision!==1)throw stale();
 const [row,mount]=await Promise.all([request(resourcePath+'/'+receipt.resourceId+'?revision=1',resourceSchema,me,signal),
  request(mountsPath(source.avatarId),mountsSchema,me,signal)]);
 if(!row.available||!row.indexed||!row.canEdit||row.published||row.kind!=='knowledge'||row.text!==text||row.title!==title||
  row.library?.libraryId!==library.libraryId||!mount.links.some(p=>p.resourceId===row.resourceId&&p.revision===row.revision))throw stale();
 return row.resourceId;
}
export async function saveFreeMemory(user:User,source:FreeReplySource,avatarId:number,content:string,signal:AbortSignal){
 if(content.length>1000)throw Error('校园记忆每条最多 1000 字，请先精简。');
 const space='avatar:'+avatarId;
 const result=await memoryCall<{id:string}>(user,'save',{scope:'avatar',space,content,source:'chat',freeReply:source},signal);
 const current=await memoryCall<Snapshot>(user,'state',{},signal);
 const record=current.rows.find(r=>r.id===result.id&&r.owner===user.id&&r.scope==='avatar'&&r.space===space&&r.content===content&&r.enabled);
 if(!record)throw stale();
 return record.id;
}
