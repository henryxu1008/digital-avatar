import type {Store,Model} from './identity';
import type {GrsaiResult} from './grsai-client';
import {configuredModel,modelConnection,isLocalConnection,connectionIdentity} from './model-connection.ts';
import {routingFor} from './model-routing.ts';
import {ModelRequestError} from './model-errors.ts';
import {supportsText} from './model-capabilities.ts';
import {automaticTextModels,supportsVision} from './smart-model-routing.ts';
import {affordableFallback} from './model-point-pricing.ts';

export function credentialFingerprint(m:Model,connection=modelConnection(m)){
 return JSON.stringify([m.id,m.provider,m.name,connection?connectionIdentity(connection):null]);
}

// Call only after validating access to the primary model and the resource.
export function textFallbacks(s:Store,primaryId:number,courseId?:number,platformProduct=false,hasImage=false,requirePrice=false):Model[]{
 const r=routingFor(s),f=r.failover;
 const eligible=(m:Model)=>m.id!==primaryId&&(!hasImage||supportsVision(m))&&(!requirePrice||affordableFallback(s,primaryId,m.id));
 if(r.automaticRouting&&(courseId!==undefined||platformProduct&&f?.platformProducts)){
  const sensitive=courseId!==undefined&&r.sensitiveCourseIds.includes(courseId);
  return automaticTextModels(s,hasImage?'vision':'general',sensitive,requirePrice,r.smartRouting?.preferLowCost??true).filter(eligible).slice(0,3);
 }
 if(!f?.enabled||courseId===undefined&&(!platformProduct||!f.platformProducts))return [];
 const sensitive=courseId!==undefined&&r.sensitiveCourseIds.includes(courseId);
 return [...new Set(f.modelIds)].filter(id=>id!==primaryId).flatMap(id=>{
  const m=s.models.find(x=>x.id===id&&x.enabled&&configuredModel(x));
  return m&&supportsText(m)&&eligible(m)&&(!sensitive||isLocalConnection(modelConnection(m)))?[m]:[];
 });
}

export async function runTextFailover<T>(models:Model[],hasCredential:(m:Model)=>boolean,
 request:(m:Model,signal:AbortSignal)=>Promise<T>,timeoutSeconds:number,signal?:AbortSignal):Promise<{value:T;model:Model;switched:boolean;reason?:string;elapsedMs:number}>{
 let last:unknown=Error('没有可用模型。'),reason:string|undefined,skipped=0;const start=Date.now();
 for(let i=0;i<models.length;i++){
  if(signal?.aborted)throw Error('已停止等待。');
  const model=models[i];if(!hasCredential(model)){skipped++;continue}
  const controller=new AbortController();let timedOut=false;
  let rejectWait:(reason:Error)=>void=()=>{};
  const interrupted=new Promise<never>((_,reject)=>{rejectWait=reject});
  const cancel=()=>{controller.abort();rejectWait(Error('已停止等待。'))};
  signal?.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(()=>{timedOut=true;controller.abort();rejectWait(Error('请求超时。'))},timeoutSeconds*1000);
  try{
   const value=await Promise.race([Promise.resolve().then(()=>request(model,controller.signal)),interrupted]);
   if(signal?.aborted)throw Error('已停止等待。');
   if(timedOut)throw Error('请求超时。');
   return {value,model,switched:i>0,reason,elapsedMs:Date.now()-start};
  }
  catch(e){
   if(signal?.aborted)throw Error('已停止等待。');
   last=timedOut?new ModelRequestError('请求超时，服务可能已处理请求。',true,'请求超时'):e;
   if(!(last instanceof ModelRequestError)||!last.retryable)throw last;
   reason=last.reason;
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
 }
 if(skipped)throw Error((last instanceof Error?last.message:'模型调用失败。')+' 已跳过 '+skipped+' 个缺少密钥的模型。');
 throw last;
}
