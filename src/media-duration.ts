import type {MediaTask} from './media-billing';

export async function mediaDuration(blob:Blob,task:MediaTask,signal:AbortSignal):Promise<number>{
 if(task==='image-generation')return 1;
 return new Promise((resolve,reject)=>{
  const element=document.createElement(task==='speech-synthesis'?'audio':'video'),url=URL.createObjectURL(blob);
  const finish=(value?:number)=>{clearTimeout(timer);signal.removeEventListener('abort',abort);element.onerror=null;element.onloadedmetadata=null;element.removeAttribute('src');URL.revokeObjectURL(url);value?resolve(value):reject(Error('无法读取媒体时长。'))};
  const abort=()=>finish(),timer=setTimeout(abort,10000);
  signal.addEventListener('abort',abort,{once:true});
  element.onloadedmetadata=()=>finish(Number.isFinite(element.duration)&&element.duration>0?Math.ceil(element.duration):undefined);
  element.onerror=abort;element.preload='metadata';element.src=url;
  if(signal.aborted)abort();
 });
}
