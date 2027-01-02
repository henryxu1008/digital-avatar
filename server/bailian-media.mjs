const failure=message=>Error(message);
const invalidImage=message=>Object.assign(failure(message),{definitiveInvalidImage:true});
function baseUrl(workspace,region){
 if(!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/i.test(workspace||'')||!['cn-beijing','ap-southeast-1'].includes(region))throw failure('请配置有效的百炼业务空间和地域。');
 return 'https://'+workspace+'.'+region+'.maas.aliyuncs.com';
}
async function jsonRequest(fetcher,url,options,limit){
 const r=await fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(90000)});
 let data;
 if(limit){
  if(!r.ok){await r.body?.cancel().catch(()=>{});throw failure('供应商图片请求失败，HTTP '+r.status+'。')}
  if(!r.body||Number(r.headers.get('content-length'))>limit){await r.body?.cancel().catch(()=>{});throw invalidImage('供应商图片响应为空或超出上限。')}
  const chunks=[],reader=r.body.getReader();let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>limit){await reader.cancel().catch(()=>{});throw invalidImage('供应商图片响应超出上限。')}chunks.push(value)}
  }finally{reader.releaseLock()}
  try{data=JSON.parse(Buffer.concat(chunks,size).toString('utf8'))}catch{throw invalidImage('供应商图片响应格式无效。')}
  if(!data||typeof data!=='object')throw invalidImage('供应商图片响应格式无效。');
 }else data=await r.json().catch(()=>null);
 if(!r.ok||!data)throw failure('百炼请求失败（HTTP '+r.status+'），请检查地域、权限和额度。');
 return data;
}
async function download(fetcher,value,mime,strictSingle=false){
 const invalid=strictSingle?invalidImage:failure;
 let url;try{url=new URL(value)}catch{throw invalid('百炼结果地址无效。')}
 if(url.protocol!=='https:'||url.username||url.password||url.port||!/^([a-z0-9-]+)\.oss(?:-[a-z0-9-]+)?(?:-accelerate)?\.aliyuncs\.com$/i.test(url.hostname))throw invalid('百炼结果下载域名不受支持。');
 const r=await fetcher(url.href,{redirect:'error',signal:AbortSignal.timeout(90000)});
 const max=(strictSingle?5:10)*1024*1024;
 if(!r.ok)throw failure('媒体下载失败或文件过大。');
 if(Number(r.headers.get('content-length'))>max||!r.body){await r.body?.cancel().catch(()=>{});throw invalid('媒体无内容或文件过大。')}
 const reader=r.body.getReader(),chunks=[];let size=0;
 try{while(true){const p=await reader.read();if(p.done)break;size+=p.value.length;if(size>max){await reader.cancel().catch(()=>{});throw invalid('媒体文件过大。')}chunks.push(Buffer.from(p.value))}}
 finally{reader.releaseLock()}
 const bytes=Buffer.concat(chunks),valid=mime==='video/mp4'?bytes.toString('ascii',4,8)==='ftyp':
  bytes[0]===137&&bytes.toString('ascii',1,4)==='PNG'||bytes[0]===255&&bytes[1]===216;
 if(!valid)throw invalid('百炼返回的媒体格式无效。');
 return {mime:mime==='image/png'&&bytes[0]===255?'image/jpeg':mime,dataBase64:bytes.toString('base64')};
}
export function bailianMediaSupported(name,task){
 return task==='image-generation'?/^qwen-image-(?:2\.1-(?:turbo|pro)|3\.0(?:-pro)?)$/.test(name):
  task==='video-generation'?/^wan2\.7-t2v(?:-2026-06-12)?$/.test(name):false;
}
export async function startBailianMedia({workspace,region,credential,model,task,prompt,units,fetcher=fetch,strictSingle=false}){
 if(!bailianMediaSupported(model,task)||!credential||typeof prompt!=='string'||!prompt.trim()||prompt.length>2000||
  !Number.isInteger(units)||(task==='image-generation'?units!==1:units<2||units>15))throw failure('百炼媒体参数无效。');
 const base=baseUrl(workspace,region),headers={Authorization:'Bearer '+credential,'Content-Type':'application/json'};
 if(task==='image-generation'){
  const data=await jsonRequest(fetcher,base+'/compatible-mode/v1/images/generations',{method:'POST',headers,
   body:JSON.stringify({model,prompt,n:1,response_format:'b64_json'})},strictSingle?7*1024*1024:undefined);
  if(strictSingle&&(!Array.isArray(data.data)||data.data.length!==1||
   !!data.data[0]?.b64_json===!!data.data[0]?.url))throw invalidImage('供应商未返回唯一可核验的图片。');
  const image=data.data?.[0];
  if(typeof image?.b64_json==='string'){
   const bytes=Buffer.from(image.b64_json,'base64');
   if(strictSingle&&(!bytes.length||bytes.length>5*1024*1024||image.b64_json!==bytes.toString('base64')||
    !(bytes[0]===137&&bytes.toString('ascii',1,4)==='PNG'||bytes[0]===255&&bytes[1]===216)))throw invalidImage('供应商图片编码、格式或大小无效。');
   if(bytes.length>10*1024*1024||!(bytes[0]===137&&bytes.toString('ascii',1,4)==='PNG'||bytes[0]===255&&bytes[1]===216))throw failure('百炼图片格式无效或过大。');
   return {media:{mime:bytes[0]===255?'image/jpeg':'image/png',dataBase64:bytes.toString('base64')},units:1};
  }
  if(strictSingle&&typeof image?.url!=='string')throw invalidImage('供应商未返回唯一可核验的图片。');
  return {media:await download(fetcher,image?.url,'image/png',strictSingle),units:1};
 }
 const data=await jsonRequest(fetcher,base+'/api/v1/services/aigc/video-generation/video-synthesis',{method:'POST',
  headers:{...headers,'X-DashScope-Async':'enable'},body:JSON.stringify({model,input:{prompt},parameters:{duration:units,resolution:'720P',ratio:'16:9'}})});
 const taskId=data.output?.task_id;
 if(typeof taskId!=='string'||!/^[a-zA-Z0-9_-]{1,120}$/.test(taskId))throw failure('百炼未返回有效任务编号。');
 return {taskId};
}
export async function pollBailianMedia({workspace,region,credential,taskId,units,fetcher=fetch}){
 if(!/^[a-zA-Z0-9_-]{1,120}$/.test(taskId||''))throw failure('任务编号无效。');
 const data=await jsonRequest(fetcher,baseUrl(workspace,region)+'/api/v1/tasks/'+taskId,{headers:{Authorization:'Bearer '+credential}});
 const status=data.output?.task_status;
 if(['PENDING','RUNNING'].includes(status))return {pending:true};
 if(status!=='SUCCEEDED')throw failure('百炼视频任务失败或已失效。');
 const actual=data.usage?.output_video_duration??data.usage?.duration;
 if(!Number.isInteger(actual)||actual<1||actual>units)throw failure('百炼视频用量与请求不匹配。');
 return {media:await download(fetcher,data.output?.video_url,'video/mp4'),units:actual};
}
