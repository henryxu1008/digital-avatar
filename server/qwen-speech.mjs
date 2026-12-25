// Qwen-Audio-TTS uses the workspace endpoint, not the OpenAI speech endpoint.
export class QwenSpeechError extends Error {}
const failure=message=>new QwenSpeechError(message);
const safeTag=value=>typeof value==='string'&&/^[a-zA-Z0-9_.-]{1,80}$/.test(value)?value:'';
async function request(fetcher,url,options,stage){
 try{return await fetcher(url,options)}
 catch(e){
  const code=safeTag(e?.cause?.code)||safeTag(e?.code);
  throw failure('百炼'+stage+'网络连接失败，请检查服务端网络、DNS 和代理设置。'+(code?'（'+code+'）':''));
 }
}
export function qwenSpeechEndpoint(workspace,region){
 if(!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/i.test(workspace||'')||
  !['cn-beijing','ap-southeast-1','eu-central-1'].includes(region))throw failure('请配置有效的百炼业务空间和地域。');
 return 'https://'+workspace+'.'+region+'.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer';
}
export async function qwenVoiceEnrollment({workspace,region,credential,model,action,voice,audioBase64,fetcher=fetch}){
 if(!/^qwen-audio-3\.1-tts-flash$/i.test(model||'')||!credential||
  !['create_voice','query_voice','delete_voice'].includes(action)||
  action!=='create_voice'&&!/^[a-zA-Z0-9_.-]{1,120}$/.test(voice||'')||
  action==='create_voice'&&(typeof audioBase64!=='string'||!audioBase64.length))
  throw failure('百炼音色复刻参数无效。');
 const endpoint=qwenSpeechEndpoint(workspace,region).replace(/\/SpeechSynthesizer$/,'/customization');
 const input=action==='create_voice'?{action,target_model:model,prefix:'v'+crypto.randomUUID().replace(/-/g,'').slice(0,9),
  audio:'data:audio/wav;base64,'+audioBase64}:{action,voice_id:voice};
 const res=await request(fetcher,endpoint,{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},
  body:JSON.stringify({model:'voice-enrollment',input}),redirect:'error',signal:AbortSignal.timeout(30000)},'音色复刻接口');
 const body=await res.json().catch(()=>null);
 if(!res.ok){
  const code=safeTag(body?.code),id=safeTag(body?.request_id);
  throw failure('百炼音色操作失败（HTTP '+res.status+(code?' · '+code:'')+'），请检查业务空间、权限和录音。'+(id?' 请求编号：'+id:''));
 }
 return body?.output||{};
}
export async function createQwenVoice(source,audioBase64){
 const output=await qwenVoiceEnrollment({...source,action:'create_voice',audioBase64});
 const voice=output.voice_id;
 if(typeof voice!=='string'||!/^[a-zA-Z0-9_.-]{1,120}$/.test(voice)||!voice.startsWith(source.model+'-'))
  throw failure('百炼未返回有效的专属音色标识。');
 try{
  for(let i=0;i<20;i++){
   const status=await qwenVoiceEnrollment({...source,action:'query_voice',voice});
   if(status.status==='OK')return {voiceId:voice};
   if(status.status!=='DEPLOYING')throw failure('百炼音色创建失败，请检查录音和业务空间。');
   await new Promise(resolve=>setTimeout(resolve,1000));
  }
  throw failure('百炼音色创建超时，请稍后重试。');
 }catch(e){
  await qwenVoiceEnrollment({...source,action:'delete_voice',voice}).catch(()=>{});
  throw e;
 }
}
export async function synthesizeQwen({workspace,region,credential,model,voice,text,fetcher=fetch}){
 if(!/^qwen-audio-3\.1-tts-flash$/i.test(model)||!credential||
  !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,79}$/.test(voice||'')||typeof text!=='string'||!text.trim()||text.length>2000)
  throw failure('百炼语音模型、音色或文本无效。');
 const endpoint=qwenSpeechEndpoint(workspace,region);
 const signal=AbortSignal.timeout(90000);
 const res=await request(fetcher,endpoint,{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},
  body:JSON.stringify({model,input:{text,voice,format:'wav',sample_rate:24000}}),redirect:'error',signal},'合成接口');
 if(!res.ok){
  const details=await res.json().catch(()=>null),code=safeTag(details?.code),id=safeTag(details?.request_id);
  const hint=res.status===401||res.status===403?'请核对同地域 API Key、业务空间和模型权限。':
   res.status===429?'请检查配额和调用频率。':res.status===400?'请核对模型、音色 ID 和请求参数。':'请检查百炼服务状态及接入配置。';
  throw failure('百炼合成失败（HTTP '+res.status+(code?' · '+code:'')+'）。'+hint+(id?' 请求编号：'+id:''));
 }
 const body=await res.json().catch(()=>{throw failure('百炼返回了无法解析的响应。')}),usage=body?.usage;
 if(![usage?.input_tokens,usage?.output_tokens].every(x=>Number.isSafeInteger(x)&&x>=0)||
  usage.input_tokens+usage.output_tokens<=0||body?.output?.finish_reason!=='stop')throw failure('百炼未返回完整语音和 Token 用量，请检查模型和音色。');
 let url;try{url=new URL(body.output.audio.url)}catch{throw failure('百炼音频地址无效。')}
 // DashScope can return an HTTP OSS URL. OSS signatures remain valid over
 // HTTPS, so upgrade only recognized Aliyun OSS hosts before downloading.
 if(url.protocol==='http:'&&!url.username&&!url.password&&!url.port&&
  /^[a-z0-9][a-z0-9-]*\.oss(?:-[a-z0-9-]+)?\.aliyuncs\.com$/i.test(url.hostname))url.protocol='https:';
 if(url.protocol!=='https:'||url.username||url.password||url.port||!url.hostname.endsWith('.aliyuncs.com'))
  throw failure('百炼音频下载地址不受支持，请联系管理员检查下载域名配置。'+
   (safeTag(url.hostname)?' 域名：'+url.hostname:''));
 const audio=await request(fetcher,url.href,{redirect:'error',signal},'音频下载');
 if(!audio.ok||Number(audio.headers.get('content-length'))>10*1024*1024)throw failure('百炼音频下载失败（HTTP '+audio.status+'）或文件过大。');
 const reader=audio.body?.getReader();if(!reader)throw failure('百炼音频为空。');
 const chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;
  if(size>10*1024*1024){await reader.cancel();throw failure('百炼音频超过大小限制。')}chunks.push(Buffer.from(value))}}
 finally{reader.releaseLock()}
 const bytes=Buffer.concat(chunks);
 if(bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')throw failure('百炼未返回 WAV 音频。');
 return {mime:'audio/wav',audioBase64:bytes.toString('base64'),inputTokens:usage.input_tokens,outputTokens:usage.output_tokens};
}
