import type {Model} from './identity';
import type {MediaTask} from './media-billing';
import {providers} from './provider-catalog';
import {courseAIGateway} from './course-ai-gateway';
import {decodeMediaResult} from './media-client';

export function isManagedBailianMedia(model:Model|undefined,task:MediaTask){
 const b=model?.mediaBilling,p=providers.find(p=>p.name===model?.provider&&p.region&&p.endpoint===b?.endpoint.replace(/\/+$/,''));
 return !!p&&(task==='image-generation'?b?.protocol==='openai-image'&&/^qwen-image-(?:2\.1-(?:turbo|pro)|3\.0(?:-pro)?)$/.test(model!.name):
  task==='video-generation'&&b?.protocol==='wan-t2v'&&/^wan2\.7-t2v(?:-2026-06-12)?$/.test(model!.name));
}
export async function managedBailianMedia(modelId:number,task:MediaTask,prompt:string,units:number,signal:AbortSignal,courseId?:number,localDemoCourseIds?:number[]){
 const id=crypto.randomUUID();
 type Response={pending?:boolean;media?:{mime:string;dataBase64:string};units?:number;points?:number};
 const course=courseId===undefined?{}:{courseId,...(import.meta.env.DEV?{localDemoCourseIds:localDemoCourseIds||[courseId]}:{})};
 let result=await courseAIGateway<Response>('managed-bailian-media',{operation:'start',modelId,task,prompt,units,id,...course},signal);
 const deadline=Date.now()+1100000;
 while(result.pending&&Date.now()<deadline){
  await new Promise<void>((resolve,reject)=>{
   if(signal.aborted){reject(Error('已停止等待。'));return}
   const stop=()=>{clearTimeout(timer);reject(Error('已停止等待。'))};
   const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},15000);
   signal.addEventListener('abort',stop,{once:true});
  });
  result=await courseAIGateway<Response>('managed-bailian-media',{operation:'poll',modelId,task,id,...course},signal);
 }
 if(result.pending||!result.media||!Number.isFinite(result.points))throw Error('媒体任务超时或响应无效，请核对供应商费用。');
 return {...decodeMediaResult({...result.media,units:result.units},task,units),points:result.points!};
}
