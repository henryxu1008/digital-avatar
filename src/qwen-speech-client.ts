import {courseAIGateway} from './course-ai-gateway';

export async function managedQwenSpeech(modelId:number,text:string,signal:AbortSignal,id:string=crypto.randomUUID()){
 const r=await courseAIGateway<{mime:string;audioBase64:string;inputTokens:number;outputTokens:number;points:number}>(
  'managed-qwen-speech',{modelId,text,id},signal);
 if(r.mime!=='audio/wav'||!Number.isSafeInteger(r.inputTokens)||!Number.isSafeInteger(r.outputTokens)||
  r.inputTokens<0||r.outputTokens<0||!Number.isFinite(r.points)||r.points<0||
  typeof r.audioBase64!=='string'||r.audioBase64.length>14*1024*1024)throw Error('语音服务响应无效，请核对积分流水。');
 const bytes=Uint8Array.from(atob(r.audioBase64),c=>c.charCodeAt(0));
 return {blob:new Blob([bytes],{type:r.mime}),extension:'wav',units:undefined,
  inputTokens:r.inputTokens,outputTokens:r.outputTokens,points:r.points};
}
