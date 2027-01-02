import {courseAIChat,pendingChatRequest} from './course-ai-gateway';
import type {GrsaiResult} from './grsai-client';

// Keep the same id until both the gateway receipt and the local turn have
// been saved. An interrupted attempt must not silently become a new purchase.
export async function managedChatTurn(owner:string,action:string,body:Record<string,unknown>,signal:AbortSignal,onDelta?:(delta:string)=>void,proposedId:string=crypto.randomUUID(),beforeDispatch?:(id:string)=>Promise<void>){
 signal.throwIfAborted();
 const request=await pendingChatRequest(owner,action,body,proposedId);
 signal.throwIfAborted();

 signal.throwIfAborted();
 const result=await courseAIChat<GrsaiResult>(action,{...body,id:request.id},signal,onDelta,beforeDispatch?()=>beforeDispatch(request.id):undefined);
 signal.throwIfAborted();
 return {...request,result};
}
