import {maxChatStreamOffset} from '../shared/gateway-limits.mjs';

// A subscriber may go away without cancelling the paid request. Only the
// authenticated control action can stop it. Never store drafts in Redis.
const invalid=(status,message)=>Object.assign(Error(message),{status});
const stopped=()=>invalid(409,'生成已停止，本次不扣平台积分。');
const actions=new Set(['general-ai-chat','avatar-test-chat','market-ai-chat','review-ai-chat','course-ai-chat']);

export function chatRequest(body){
 if(body?.action!=='chat-stream-control')return body;
 const {chatAction,streamControl,streamOffset=0,...request}=body;
 if(!actions.has(chatAction)||!['cancel','resume'].includes(streamControl)||
    !Number.isSafeInteger(streamOffset)||streamOffset<0||streamOffset>maxChatStreamOffset)
  throw invalid(400,'对话恢复请求无效。');
 return {...request,action:chatAction};
}

export function createChatStreams(){
 const active=new Map();
 return async function run(req,headers,execute){
  const control=req.body.action==='chat-stream-control'?req.body.streamControl:undefined;
  if(!control&&!req.sendDelta)return execute();
  let current,lock;
  const stream={
   control,
   // Called only after checking the original principal, request and scope.
   async recover(db,receiptKey,lockKey,digest,readReceipt){
    const [receipt,lease]=await db(['MGET',receiptKey,lockKey]);
    if(receipt)return readReceipt(receipt);
    if(!lease)throw invalid(404,'未找到可恢复的对话，请核对积分用量后重试。');
    const owner=JSON.parse(lease);
    if(owner.digest!==digest)throw invalid(409,'请求编号已被使用。');
    const job=active.get(lockKey);
    if(control==='cancel'){
     if(!owner.streaming)throw invalid(409,'此请求不支持停止生成。');
     if(job?.lease===lease)job.abort.abort(stopped());
     await db(['SET','chat:cancel:'+owner.holdId,'1','EX',180]);
     return {cancelRequested:true};
    }
    // Another worker owns this lease. Poll for its atomic receipt only.
    if(job?.lease!==lease)return pending;
    const offset=req.body.streamOffset??0;
    if(offset>job.text.length)throw invalid(409,'对话恢复位置无效。');
    if(job.listeners.size>=4)throw invalid(429,'请求过于频繁，请稍后重试。');
    const send=text=>req.sendDelta?.(text,headers);
    if(offset<job.text.length)send(job.text.slice(offset));
    job.listeners.add(send);
    req.onDisconnect?.(()=>job.listeners.delete(send));
    return job.result.promise;
   },
   start(lockKey,lease){
    lock=lockKey;
    const send=text=>req.sendDelta(text,headers);
    const job=current={lease,text:'',abort:new AbortController(),listeners:new Set([send]),result:Promise.withResolvers()};
    // Failed generations may have no reconnecting readers.
    job.result.promise.catch(()=>{});
    active.set(lock,job);
    req.onDisconnect?.(()=>job.listeners.delete(send));
    stream.signal=job.abort.signal;
    stream.onDelta=text=>{
     stream.signal.throwIfAborted();
     job.text+=text;
     for(const listener of job.listeners)listener(text);
    };
   }
  };
  try{
   const result=await execute(stream);
   current?.result.resolve(result);
   return result;
  }catch(error){
   current?.result.reject(error);
   throw error;
  }finally{
   if(current&&active.get(lock)===current)active.delete(lock);
  }
 };
}
export const pending=Symbol('awaiting chat receipt');

// Same transport for development, the production server and the API route.
// A cached receipt or preflight error can still use the original JSON format.
export async function serveSkillGateway(handle,request,res){
 let opened=false;
 const write=(event,data)=>{
  if(!res.destroyed&&!res.writableEnded)res.write('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n');
 };
 const wantsStream=request.method==='POST'&&/\btext\/event-stream\b/i.test(request.headers.accept||'');
 if(wantsStream){
  request.onDisconnect=fn=>res.destroyed?fn():res.once('close',fn);
  const send=(event,data,headers)=>{
   if(res.destroyed||res.writableEnded)return;
   if(!opened){
    res.writeHead(200,{...headers,'Content-Type':'text/event-stream; charset=utf-8','X-Accel-Buffering':'no','Cache-Control':'no-store, no-transform'});
    opened=true;
   }
   write(event,data);
  };
  request.sendDelta=(text,headers)=>send('delta',{text},headers);
  request.sendProgress=(view,headers)=>send('progress',view,headers);
 }
 const {status,headers,body}=await handle(request);
 if(res.destroyed||res.writableEnded)return;
 if(opened){
  if(status===200)write('done',body);
  else write('error',{...body,status});
  return res.end();
 }
 res.writeHead(status,headers);
 return res.end(body===null?'':JSON.stringify(body));
}
