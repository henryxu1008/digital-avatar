import type {MediaBilling,MediaTask} from './media-billing.ts';
import {validImageOptions,mediaRequestDestination} from './media-protocols.ts';
import {validMediaParameters,validMediaPaths} from './media-channel.ts';
import {validCustomMedia,customMediaSupports,customMediaBody,readCustomMediaPath} from './custom-media-protocol.ts';

const maxBytes=10*1024*1024;
const maxJsonBytes=Math.ceil(maxBytes/3)*4+1024*1024;
async function readMediaResponse(res:Response,limit:number,label:string){
 const tooLarge=()=>Error(label+'超过大小限制。');
 if(Number(res.headers.get('content-length'))>limit){await res.body?.cancel().catch(()=>{});throw tooLarge()}
 if(!res.body)throw Error(label+'响应为空。');
 const reader=res.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{
  while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;
   if(size>limit){await reader.cancel().catch(()=>{});throw tooLarge()}chunks.push(part.value)}
 }finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 return bytes;
}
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
 return decodeBytes(bytes,r.mime as string,task,Number(r.units));
}
function decodeBytes(bytes:Uint8Array,mime:string,task:MediaTask,units:number){
 if(!bytes.length||bytes.length>maxBytes||formats[mime]?.task!==task)throw Error('媒体文件大小或类型无效。');

 const head=String.fromCharCode(...bytes.slice(0,12));
 const signature=mime==='image/png'?bytes[0]===137&&head.slice(1,4)==='PNG':
  mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216:
  mime==='image/webp'?head.startsWith('RIFF')&&head.slice(8,12)==='WEBP':
  mime==='audio/wav'?head.startsWith('RIFF')&&head.slice(8,12)==='WAVE':
  mime==='audio/mpeg'?head.startsWith('ID3')||bytes[0]===255&&(bytes[1]&224)===224:
  head.slice(4,8)==='ftyp';
 if(!signature)throw Error('媒体文件内容与类型不匹配。');
 return {blob:new Blob([bytes],{type:mime as string}),extension:formats[mime].extension,units};
}
function pause(ms:number,signal:AbortSignal){return new Promise<void>((resolve,reject)=>{
  if(signal.aborted){reject(Error('已停止等待。'));return}
  const stop=()=>{clearTimeout(timer);reject(Error('已停止等待。'))};
  const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve()},ms);
  signal.addEventListener('abort',stop,{once:true});
})}
export async function generateMedia(b:MediaBilling,model:string,task:MediaTask,prompt:string,units:number,key:string,signal:AbortSignal){
 if(b.protocol==='qwen-audio-tts')throw Error('百炼 Token 语音须通过平台服务端调用。');
 if(b.parameters!==undefined&&!validMediaParameters(b.parameters))throw Error('媒体请求参数无效。');
 if(!validMediaPaths(b.paths,b.protocol==='gateway',b.protocol==='grsai-image'))throw Error('媒体请求路径无效。');
 if(b.protocol==='custom-json'&&(!validCustomMedia(b.custom)||!customMediaSupports(b.custom!,task)))throw Error('自定义协议不支持此媒体用途或字段配置无效。');
 const parameters=b.parameters||{};
 if(b.scope==='external'&&!key.trim())throw Error('请填写接口 API Key。');
 signal=AbortSignal.any([signal,AbortSignal.timeout(600000)]);
 const base=b.endpoint.replace(/\/+$/,'');
 const headers:Record<string,string>={'Content-Type':'application/json',...(key.trim()?(b.protocol==='custom-json'&&b.custom?.auth==='api-key'?{'X-API-Key':key.trim()}:{Authorization:'Bearer '+key.trim()}):{})};
 async function fetchMedia(url:string,options:RequestInit,download=false){
  try{return await fetch(url,options)}catch(e){
   if(signal.aborted)throw e;
   throw Error(download?'图片下载失败，请检查图片地址、跨域设置和网络。':'无法连接媒体服务，请检查地址、网络、跨域设置及重定向。供应商可能已收到请求。');
  }
 }
 async function request(url:string,body?:unknown){
  const res=await fetchMedia(url,{method:body?'POST':'GET',headers,...(body?{body:JSON.stringify(body)}:{}),signal,credentials:'omit',redirect:'error'});
  if(!res.ok)throw Error('媒体服务返回 HTTP '+res.status+'，请检查接口、密钥或额度。');
  const bytes=await readMediaResponse(res,maxJsonBytes,'媒体服务响应');
  try{return JSON.parse(new TextDecoder().decode(bytes))}catch{throw Error('媒体服务未返回有效 JSON，请检查协议配置。')}
 }
 if(!validImageOptions(b.imageOptions))throw Error('图片尺寸或质量配置无效。');
 async function imageUrl(value:unknown){
  if(typeof value!=='string')throw Error('图片服务未返回图片数据。');
  let url:URL;try{url=new URL(value)}catch{throw Error('图片地址无效。')}
  const host=url.hostname.toLowerCase();
  const sameLocal=b.scope==='local'&&url.origin===new URL(b.endpoint).origin&&['http:','https:'].includes(url.protocol);
  if(url.username||url.password||!sameLocal&&(url.protocol!=='https:'||url.port||!host.includes('.')||
   /^[\d.]+$/.test(host)||host.includes(':')||/(^|\.)(localhost|local|internal|test|invalid)$/.test(host)))throw Error('仅支持公开 HTTPS 图片或本地服务同源图片地址。');
  const res=await fetchMedia(url.href,{signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'},true);
  if(!res.ok)throw Error('图片下载失败，请检查服务的跨域配置。');
  if(Number(res.headers.get('content-length'))>maxBytes)throw Error('图片超过 10 MB。');
  if(!res.body)throw Error('图片响应为空。');
  const reader=res.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.length;
   if(size>maxBytes){await reader.cancel();throw Error('图片超过 10 MB。')}chunks.push(part.value)}}
  finally{reader.releaseLock()}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
  const mime=bytes[0]===137?'image/png':bytes[0]===255?'image/jpeg':'image/webp';
  return decodeBytes(bytes,mime,'image-generation',1);
 }
 if(b.protocol==='custom-json'){
  const c=b.custom!;
  const body=await request(mediaRequestDestination(b.protocol,base,b.paths),{...parameters,...customMediaBody(c,model,task,prompt,units)});
  const value=readCustomMediaPath(body,c.dataPath);
  if(c.output==='image-url')return imageUrl(value);
  const mime=c.mimePath?readCustomMediaPath(body,c.mimePath):task==='image-generation'?'image/png':task==='speech-synthesis'?'audio/wav':'video/mp4';
  const actual=task==='image-generation'?1:readCustomMediaPath(body,c.unitsPath);
  return decodeMediaResult({dataBase64:value,mime,units:actual},task,units);
 }
 if(b.protocol==='grsai-image'){
  if(task!=='image-generation'||units!==1)throw Error('此接口仅支持单张图片生成。');
  const root=base.replace(/\/v1$/i,'');
  let job=await request(root+'/v1/api/generate',{...parameters,model,prompt,images:[],aspectRatio:b.imageOptions?.size||'1024x1024',quality:b.imageOptions?.quality||'auto',replyType:'json'});
  const deadline=Date.now()+600000;
  while(['queued','running','pending','processing'].includes(job?.status)){
   if(typeof job.id!=='string'||!/^[a-zA-Z0-9_-]{1,150}$/.test(job.id)||Date.now()>deadline)throw Error('图片任务标识无效或等待超时。');
   await pause(1500,signal);
   job=await request(root+'/v1/api/result?id='+encodeURIComponent(job.id));
  }
  if(job?.status!=='succeeded')throw Error('图片生成失败或返回状态无效。');
  return imageUrl(job?.results?.[0]?.url);
 }
 if(b.protocol==='openai-image'){
  if(task!=='image-generation'||units!==1)throw Error('此接口仅支持单张图片生成。');
  const body=await request(mediaRequestDestination(b.protocol,base,b.paths),{...parameters,model,prompt,n:1,...(b.imageOptions?.size?{size:b.imageOptions.size}:{}),...(b.imageOptions?.quality?{quality:b.imageOptions.quality}:{})});
  const image=body?.data?.[0];
  if(typeof image?.b64_json==='string'){
   const data=image.b64_json,mime=data.startsWith('/9j/')?'image/jpeg':data.startsWith('UklGR')?'image/webp':'image/png';
   return decodeMediaResult({dataBase64:data,mime,units:1},task,units);
  }
  return imageUrl(image?.url);
 }
 if(b.protocol==='openai-speech'){
  if(task!=='speech-synthesis'||!b.voice)throw Error('此接口仅支持语音合成。');
  const res=await fetchMedia(mediaRequestDestination(b.protocol,base,b.paths),{method:'POST',headers,body:JSON.stringify({...parameters,model,input:prompt,voice:b.voice,response_format:'wav'}),signal,credentials:'omit',redirect:'error'});
  if(!res.ok)throw Error('语音服务返回 HTTP '+res.status+'，请检查接口、密钥或额度。');
  const bytes=await readMediaResponse(res,maxBytes,'语音文件');
  if(!bytes.length)throw Error('语音文件为空。');
  const head=bytes.slice(0,12);
  const signature=String.fromCharCode(...head);
  if(!signature.startsWith('RIFF')||signature.slice(8,12)!=='WAVE')throw Error('语音服务未返回 WAV 文件。');
  return {blob:new Blob([bytes],{type:'audio/wav'}),extension:'wav',units:undefined};
 }
 let job=await request(mediaRequestDestination(b.protocol,base,b.paths),{...parameters,model,task,prompt,maxUnits:units,requestId:crypto.randomUUID()});
 const deadline=Date.now()+600000;
 while(job?.status==='queued'||job?.status==='running'){
  if(typeof job.id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(job.id)||Date.now()>deadline)throw Error('媒体任务标识无效或等待超时。');
  await pause(1500,signal);
  job=await request(base+(b.paths?.result||'/jobs/{id}').replace('{id}',encodeURIComponent(job.id)));
 }
 if(job?.status!=='succeeded')throw Error('媒体任务失败或返回状态无效。');
 return decodeMediaResult(job.result,task,units);
}
