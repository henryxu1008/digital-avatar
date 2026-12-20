import type {MediaBilling,MediaTask} from './media-billing.ts';

const maxBytes=10*1024*1024;
const formats:Record<string,{task:MediaTask;extension:string}>={
 'image/png':{task:'image-generation',extension:'png'},'image/jpeg':{task:'image-generation',extension:'jpg'},
 'image/webp':{task:'image-generation',extension:'webp'},'audio/mpeg':{task:'speech-synthesis',extension:'mp3'},
 'audio/wav':{task:'speech-synthesis',extension:'wav'},'video/mp4':{task:'video-generation',extension:'mp4'}
};
export function decodeMediaResult(data:unknown,task:MediaTask,requested:number){
 if(!data||typeof data!=='object')throw Error('媒体服务返回格式无效。');
 const r=data as {dataBase64?:unknown;mime?:unknown;units?:unknown};
 const format=typeof r.mime==='string'?formats[r.mime]:undefined;
 if(!format||format.task!==task||typeof r.dataBase64!=='string'||!r.dataBase64.length||
  r.dataBase64.length>Math.ceil(maxBytes/3)*4||!Number.isSafeInteger(r.units)||Number(r.units)<1||Number(r.units)>requested||
  task==='image-generation'&&r.units!==1)throw Error('媒体格式、大小或计费用量无效。');
 let binary:string;try{binary=atob(r.dataBase64)}catch{throw Error('媒体编码无效。')}
 if(!binary.length||binary.length>maxBytes)throw Error('媒体文件超过 10 MB 或为空。');
 const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
 const head=String.fromCharCode(...bytes.slice(0,12));
 const signature=r.mime==='image/png'?bytes[0]===137&&head.slice(1,4)==='PNG':
  r.mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216:
  r.mime==='image/webp'?head.startsWith('RIFF')&&head.slice(8,12)==='WEBP':
  r.mime==='audio/wav'?head.startsWith('RIFF')&&head.slice(8,12)==='WAVE':
  r.mime==='audio/mpeg'?head.startsWith('ID3')||bytes[0]===255&&(bytes[1]&224)===224:
  head.slice(4,8)==='ftyp';
 if(!signature)throw Error('媒体文件内容与类型不匹配。');
 return {blob:new Blob([bytes],{type:r.mime as string}),extension:format.extension,units:Number(r.units)};
}
function pause(ms:number,signal:AbortSignal){return new Promise<void>((resolve,reject)=>{
  if(signal.aborted){reject(Error('已停止等待。'));return}
  const stop=()=>{clearTimeout(timer);reject(Error('已停止等待。'))};
  const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},ms);
  signal.addEventListener('abort',stop,{once:true});
})}
export async function generateMedia(b:MediaBilling,model:string,task:MediaTask,prompt:string,units:number,key:string,signal:AbortSignal){
 if(b.scope==='external'&&!key.trim())throw Error('请填写接口 API Key。');
 signal=AbortSignal.any([signal,AbortSignal.timeout(600000)]);
 const base=b.endpoint.replace(/\/+$/,'');
 const headers:Record<string,string>={'Content-Type':'application/json',...(key.trim()?{Authorization:'Bearer '+key.trim()}:{})};
 async function request(url:string,body?:unknown){
  const res=await fetch(url,{method:body?'POST':'GET',headers,...(body?{body:JSON.stringify(body)}:{}),signal,credentials:'omit',redirect:'error'});
  if(!res.ok)throw Error('媒体服务返回 HTTP '+res.status+'，请检查接口、密钥或额度。');
  return res.json();
 }
 if(b.protocol==='openai-image'){
  if(task!=='image-generation'||units!==1)throw Error('此接口仅支持单张图片生成。');
  const body=await request(base+'/images/generations',{model,prompt,n:1});
  return decodeMediaResult({dataBase64:body?.data?.[0]?.b64_json,mime:'image/png',units:1},task,units);
 }
 if(b.protocol==='openai-speech'){
  if(task!=='speech-synthesis'||!b.voice)throw Error('此接口仅支持语音合成。');
  const res=await fetch(base+'/audio/speech',{method:'POST',headers,body:JSON.stringify({model,input:prompt,voice:b.voice,response_format:'wav'}),signal,credentials:'omit',redirect:'error'});
  if(!res.ok)throw Error('语音服务返回 HTTP '+res.status+'，请检查接口、密钥或额度。');
  const blob=await res.blob();
  if(!blob.size||blob.size>maxBytes)throw Error('语音文件为空或超过 10 MB。');
  const head=new Uint8Array(await blob.slice(0,12).arrayBuffer());
  const signature=String.fromCharCode(...head);
  if(!signature.startsWith('RIFF')||signature.slice(8,12)!=='WAVE')throw Error('语音服务未返回 WAV 文件。');
  return {blob:new Blob([blob],{type:'audio/wav'}),extension:'wav',units:undefined};
 }
 let job=await request(base+'/jobs',{model,task,prompt,maxUnits:units,requestId:crypto.randomUUID()});
 const deadline=Date.now()+600000;
 while(job?.status==='queued'||job?.status==='running'){
  if(typeof job.id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(job.id)||Date.now()>deadline)throw Error('媒体任务标识无效或等待超时。');
  await pause(1500,signal);
  job=await request(base+'/jobs/'+encodeURIComponent(job.id));
 }
 if(job?.status!=='succeeded')throw Error('媒体任务失败或返回状态无效。');
 return decodeMediaResult(job.result,task,units);
}
