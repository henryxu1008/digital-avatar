import {sharedState} from './shared-state.mjs';
import {voicePostgres} from './voice-postgres.mjs';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {authenticate,redisClient,encryptSetting,decryptSetting,resolveVoiceModelProvider,resolveVoiceModelRate,resolveVoiceModelConfig,resolveDefaultVoiceCloneModel,reserveScript,reserveSpeechScript,releaseScript,settleScript,recoverScript,freeRecordScript} from './skill-gateway.mjs';
import {synthesizeQwen,QwenSpeechError,qwenVoiceEnrollment,createQwenVoice} from './qwen-speech.mjs';
import {createVoiceConfigStore} from './voice-config.mjs';
import {tokenUsageUnits} from '../shared/token-points.mjs';
import {gatewayAccounting,meterService} from './ai-accounting.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const safeId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(v);
const voiceId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,119}$/.test(v);
const avatarId=v=>Number.isSafeInteger(v)&&v>0;
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const rate=v=>typeof v==='string'&&/^\d{1,5}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0?Math.round(Number(v)*10000):0;
const maxAudio=3*1024*1024;
// Qwen allows a 30 s submission, 20 status checks and a cleanup request.
const enrollmentTimeoutMs=30000+20*(1000+30000)+30000;
const audioTypes=['audio/webm','audio/ogg','audio/mp4','audio/wav','audio/mpeg'];
function wavSeconds(base64){
 const bytes=Buffer.from(base64,'base64');
 if(bytes.length<44||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE')throw fail(502,'语音时长无法核算。');
 let byteRate=0,dataSize=0;
 for(let offset=12;offset+8<=bytes.length;){
  const kind=bytes.toString('ascii',offset,offset+4),size=bytes.readUInt32LE(offset+4),start=offset+8;
  if(size>bytes.length-start)throw fail(502,'语音文件长度无效。');
  if(kind==='fmt '&&size>=16){const format=bytes.readUInt16LE(start);if(format!==1&&format!==3&&format!==65534)throw fail(502,'语音编码无法核算时长。');byteRate=bytes.readUInt32LE(start+8)}
  if(kind==='data')dataSize+=size;
  offset=start+size+(size%2);
 }
 const seconds=Math.ceil(dataSize/byteRate);
 if(!Number.isSafeInteger(seconds)||seconds<1||seconds>120)throw fail(502,'语音时长超出可计费范围。');
 return seconds;
}
function validAudio(bytes,mime){
 const head=bytes.subarray(0,12);
 return mime==='audio/webm'?head[0]===0x1a&&head[1]===0x45&&head[2]===0xdf&&head[3]===0xa3:
  mime==='audio/ogg'?head.toString('ascii',0,4)==='OggS':
  mime==='audio/mp4'?head.toString('ascii',4,8)==='ftyp':
  mime==='audio/wav'?head.toString('ascii',0,4)==='RIFF'&&head.toString('ascii',8,12)==='WAVE':
  mime==='audio/mpeg'&&(head.toString('ascii',0,3)==='ID3'||head[0]===255&&(head[1]&224)===224);
}
function settings(env){
 if(env.VOICE_ENABLED==='false')return null;
 let url,presets;
 const eleven=env.VOICE_PROVIDER==='elevenlabs';
 try{url=new URL(env.VOICE_PROVIDER==='model'?'https://managed.invalid':eleven?'https://api.elevenlabs.io':env.VOICE_GATEWAY_URL);presets=JSON.parse(env.VOICE_PRESETS_JSON||'[]')}catch{return null}
 const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
 if(!(url.protocol==='https:'||local&&url.protocol==='http:')||url.username||url.password||url.search||url.hash||
  !env.VOICE_GATEWAY_KEY||(!env.VOICE_DB&&!sharedState(env))||!Array.isArray(presets)||presets.length>100||
  presets.some(p=>!p||!safeId(p.id)||!voiceId(p.providerId)||typeof p.name!=='string'||!p.name.trim()||p.name.length>80||
   typeof p.description!=='string'||p.description.length>300)||new Set(presets.map(p=>p.id)).size!==presets.length||
  !(rate(env.VOICE_CLONE_POINTS)||env.VOICE_CLONE_POINTS==='0')||
  !(env.VOICE_PROVIDER==='model'?env.VOICE_PREVIEW_POINTS==='0':rate(env.VOICE_PREVIEW_POINTS)))return null;
 return {url:url.href.replace(/\/$/,''),eleven,modelRef:env.VOICE_PROVIDER==='model'?JSON.parse(env.VOICE_MODEL_REF||'null'):null,presets,key:env.VOICE_GATEWAY_KEY,cloneEnabled:env.VOICE_CLONE_ENABLED!=='false',cloneRate:rate(env.VOICE_CLONE_POINTS),previewRate:rate(env.VOICE_PREVIEW_POINTS)};
}

// The platform stores ownership and opaque provider references only. Recordings are sent to the configured provider.
export function createAvatarVoiceService({env=process.env,fetcher=fetch,redis,database,configStore,teachingPool}={}){
 const pg=sharedState(env)?voicePostgres(env):undefined;
 const configs=configStore||createVoiceConfigStore(env);
 const accounting=gatewayAccounting(env,teachingPool,settleScript,freeRecordScript);
 const privatePreviewRecovery=!!pg&&!!env.SKILL_CONFIG_ENCRYPTION_KEY&&!!(redis||env.SKILL_REDIS_URL&&env.SKILL_REDIS_TOKEN);
 async function accountVoice(actor,config,id,client,run,privateVoicePreview=false){
  if(env.TEACHING_DATABASE_URL&&(!actor||config.modelRef&&config.modelRef.issuer!==actor.iss))
   throw fail(403,'声音模型与当前学校不匹配。');
  const request={action:'avatar-voice',id,modelId:config.modelRef?.id,privateVoicePreview};
  const result=await accounting.run(actor,request,client,async wallet=>({status:200,body:await run(wallet)}));
  return result.body;
 }
 let db=database;
 function storage(){
  if(!db){
   if(env.VOICE_DB!==':memory:')mkdirSync(dirname(env.VOICE_DB),{recursive:true,mode:0o700});
   db=new DatabaseSync(env.VOICE_DB);
   db.exec(`CREATE TABLE IF NOT EXISTS voices(id TEXT PRIMARY KEY, owner TEXT NOT NULL, avatar INTEGER NOT NULL,
    provider TEXT NOT NULL, name TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS selections(owner TEXT NOT NULL, avatar INTEGER NOT NULL, kind TEXT NOT NULL,
    id TEXT NOT NULL, PRIMARY KEY(owner,avatar));`);
  }
  return db;
 }
 async function upstream(config,path,method,payload,onCreated,context={}){
  const clone=path==='/voices/clone';
  // Only creation and synthesis dispatch a paid call. Enrollment polling,
  // listing and cleanup do not consume a second allowance.
  function invoke(run,provider,timeoutMs=90000){
   if(method!=='POST')return run(fetcher);
   const model=config.modelRef?.name??(clone?'voice-clone':config.eleven?'eleven_multilingual_v2':'speech');
   return meterService(provider,model,async request=>{
    context.onDispatch?.();
    const result=await run(request);
    if(clone){
     if(!voiceId(result?.voiceId))throw fail(502,'声音服务未返回有效的音色标识。');
     // Cleanup must still know the new voice if persisting usage fails.
     onCreated?.(result.voiceId);
    }
    return result;
   },{fetcher,timeoutMs});
  }
  let url=config.url+path,body=payload?JSON.stringify(payload):undefined;
  let headers={Authorization:'Bearer '+config.key,'Content-Type':'application/json'};
  if(config.modelRef){
   const speech=context.speech??await resolveVoiceModelConfig(config.modelRef,env,redis);
   if(path==='/voices/clone'&&method==='POST'||path.startsWith('/voices/')&&method==='DELETE'){
    if(speech.protocol!=='qwen-audio-tts')throw fail(400,'当前语音模型不支持音色复刻。');
    const source={...await resolveVoiceModelProvider(config.modelRef,env,redis),model:config.modelRef.name};
    return invoke(async request=>{
     try{
      return method==='DELETE'?await qwenVoiceEnrollment({...source,fetcher:request,action:'delete_voice',voice:decodeURIComponent(path.slice('/voices/'.length))}):
       await createQwenVoice({...source,fetcher:request},payload.audioBase64);
     }catch(e){throw fail(502,e instanceof QwenSpeechError?e.message:'百炼音色复刻失败。')}
    },'bailian',enrollmentTimeoutMs);
   }
   if(path!=='/speech'||method!=='POST')throw fail(400,'当前语音模型不支持音色查询。');
   if(speech.protocol==='qwen-audio-tts'){
    const source=context.source??await resolveVoiceModelProvider(config.modelRef,env,redis);
    return invoke(async request=>{
     try{return await synthesizeQwen({...source,model:config.modelRef.name,voice:payload.voiceId,text:payload.text,fetcher:request})}
     catch(e){throw fail(502,e instanceof QwenSpeechError?e.message:'百炼语音合成失败，请联系管理员检查服务端。')}
    },'bailian');
   }
   const {credential,endpoint}=context.source??await resolveVoiceModelProvider(config.modelRef,env,redis);
   url=endpoint.replace(/\/$/,'')+'/audio/speech';
   headers={Authorization:'Bearer '+credential,'Content-Type':'application/json'};
   body=JSON.stringify({model:config.modelRef.name,voice:payload.voiceId,input:payload.text,response_format:'wav'});
  }
  if(config.eleven){
   headers={'xi-api-key':config.key};
   if(path==='/voices'&&method==='GET'){url=config.url+'/v2/voices?page_size=100&voice_type=default';body=undefined}
   else if(path==='/voices/clone'){
    url=config.url+'/v1/voices/add';const form=new FormData();
    form.append('name',payload.name);
    const ext={'audio/webm':'webm','audio/ogg':'ogg','audio/mp4':'m4a','audio/wav':'wav','audio/mpeg':'mp3'}[payload.mime];
    form.append('files[]',new Blob([Buffer.from(payload.audioBase64,'base64')],{type:payload.mime}),'recording.'+ext);body=form;
   }else if(path==='/speech'){
    url=config.url+'/v1/text-to-speech/'+encodeURIComponent(payload.voiceId);
    headers['Content-Type']='application/json';
    body=JSON.stringify({text:payload.text,model_id:'eleven_multilingual_v2'});
   }else if(method==='DELETE'){url=config.url+'/v1'+path;body=undefined}
  }
  const provider=config.modelRef?.provider??(config.eleven?'elevenlabs':'voice-gateway');
  return invoke(request=>voiceResponse(request,config,path,url,method,headers,body),provider);
 }
 async function voiceResponse(request,config,path,url,method,headers,body){
  let response;
  try{response=await request(url,{method,redirect:'error',headers,body,signal:AbortSignal.timeout(90000)})}
  catch{throw fail(502,'声音服务连接失败，请稍后重试。')}
  if(method==='DELETE'&&response.status===404)return {};
  if(!response.ok)throw fail(502,'声音服务请求失败，请联系管理员检查渠道。');
  if(method==='DELETE')return {};
  const reader=response.body?.getReader();if(!reader)throw fail(502,'声音服务返回为空。');
  const chunks=[];let length=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;length+=value.length;
   if(length>15*1024*1024){await reader.cancel();throw fail(502,'声音服务响应过大。')}chunks.push(Buffer.from(value))}}
  finally{reader.releaseLock()}
  const data=Buffer.concat(chunks);
  if(config.eleven&&path==='/speech')return {mime:'audio/mpeg',audioBase64:data.toString('base64')};
  if(config.modelRef&&path==='/speech'){
   if(!validAudio(data,'audio/wav'))throw fail(502,'语音模型未返回有效 WAV 音频。');
   return {mime:'audio/wav',audioBase64:data.toString('base64')};
  }
  try{
   const result=JSON.parse(data.toString('utf8'));
   if(config.eleven&&path==='/voices/clone'){
    if(result.requires_verification){
     if(safeId(result.voice_id))await upstream(config,'/voices/'+result.voice_id,'DELETE').catch(()=>{});
     throw fail(409,'声音服务要求额外身份验证，请联系管理员完成服务商验证。');
    }
    return {voiceId:result.voice_id};
   }
   return result;
  }catch(e){if(e.status)throw e;throw fail(502,'声音服务响应格式无效。')}
 }
 function ownVoice(actor,id,avatar){
  if(pg)return safeId(id)&&pg.find(id,actor.sub);
  return safeId(id)&&storage().prepare('SELECT * FROM voices WHERE id=? AND owner=?').get(id,actor.sub);
 }
 async function resolveVoice(config,actor,b){
  if(b.kind==='preset')return config.presets.find(p=>p.id===b.id)?.providerId;
  if(b.kind==='clone')return (await ownVoice(actor,b.id,b.avatarId))?.provider;
 }
 // Bind the saved audio to the exact voice, admission and provider/model
 // actually used. Only a server-keyed tag (never a secret or account
 // credential) is stored beside the encrypted result.
 async function privateBinding(runtime,actor,provider){
  const config=settings({...runtime,VOICE_ENABLED:'true'});
  if(!config?.cloneEnabled||!provider)throw fail(409,'私人音色或渠道绑定已经失效。');
  let speech,source;
  if(config.modelRef){
   if(config.modelRef.issuer!==actor.iss)throw fail(403,'声音模型与当前学校不匹配。');
   speech=await resolveVoiceModelConfig(config.modelRef,env,redis);
   if(!speech.roles?.includes(actor.role))throw fail(403,'当前角色未获声音模型授权。');
   // Rate validation is the same gate used by the existing voice catalog.
   await resolveVoiceModelRate(config.modelRef,env,redis);
   source=await resolveVoiceModelProvider(config.modelRef,env,redis,true);
  }
  const binding=createHmac('sha256',env.SKILL_CONFIG_ENCRYPTION_KEY).update(JSON.stringify([
   runtime.VOICE_CONFIG_REVISION??0,runtime.VOICE_ENABLED!=='false',config,provider,speech,source
  ])).digest('hex');
  return {binding,speech,source};
 }
 async function currentPrivateBinding(actor,id){
  const voice=await ownVoice(actor,id);
  if(!voice)return null;
  try{return (await privateBinding(await configs.runtime(),actor,voice.provider)).binding}
  catch(e){if([400,403,409].includes(e.status))return null;throw e}
 }
 async function handle(req,b){
  if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin)throw fail(403,'请求来源无效。');
  if(req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  const visitorPublic=req.method==='GET'||req.method==='POST'&&b?.action==='official-preview';
  const actor=authenticate(req,env,{allowVisitor:visitorPublic});
  const review=req.method==='POST'&&['review-selection','review-preview'].includes(b?.action);
  if(review){
   if(actor.role!=='管理端'||!Array.isArray(actor.permissions)||!actor.permissions.some(p=>p==='products:manage'||p==='*'))throw fail(403,'需要服务审核权限。');
   if(typeof b.ownerId!=='string'||!/^[-\w.:]{1,128}$/.test(b.ownerId)||!avatarId(b.avatarId))throw fail(400,'分身参数无效。');
  }else if(!['教师端','学生端'].includes(actor.role)&&!(actor.role==='访客端'&&visitorPublic))throw fail(403,'无声音服务权限。');
  if(actor.role==='访客端'&&req.method==='POST'){
   if(typeof b.serviceId!=='string'||!/^[-\w]{1,100}$/.test(b.serviceId))throw fail(400,'缺少发布服务编号。');
   const catalog=await (redis||redisClient(env,fetcher))(['GET','platform-services:v1:'+createHash('sha256').update(actor.iss).digest('hex')]);
   const service=(catalog?JSON.parse(catalog):[]).find(s=>s.id===b.serviceId&&s.version===b.serviceVersion);
   if(!service?.voicePresetId||service.voicePresetId!==b.id)throw fail(403,'该声音未挂载到当前发布服务。');
  }
  // Only the owner's private library opts in. Marketplace, reviewer, automatic
  // playback and raw voice enrollment never acquire an export/replay slot.
  // Guard the existing library entry regardless of the recovery checkbox:
  // clearing it is not authorization to redispatch the same request.
  const privateVoicePreview=!!pg&&b?.action==='library-preview';
  const recoverable=privateVoicePreview&&privatePreviewRecovery&&b.recoverAudio===true;
  const recentKey=id=>'voice:private-preview:'+digest([actor.iss,env.SKILL_SESSION_AUDIENCE,actor.sub,id]);
  const voiceOwner=review?{sub:b.ownerId}:actor;
  let runtime=await configs.runtime(),config=settings({...runtime,VOICE_ENABLED:'true'});
  // A published Qwen model makes private voices available without a separate admin switch.
  // Persist the binding so existing private voices never drift to another model.
  if(!config&&(pg||env.VOICE_DB)&&!await configs.read()){
   const ref=await resolveDefaultVoiceCloneModel(actor.iss,env,redis);
   if(ref){
    try{
     await configs.save({sub:ref.owner,iss:ref.issuer,permissions:['models:manage']},{revision:0,config:{
      provider:'model',endpoint:'',modelRef:{id:ref.id,provider:ref.provider,name:ref.name},
      enabled:false,cloneEnabled:true,clonePoints:'0',previewPoints:'0',presets:[]}});
    }catch(e){if(e.status!==409)throw e}
    runtime=await configs.runtime();config=settings({...runtime,VOICE_ENABLED:'true'});
   }
  }
  const enabled=runtime.VOICE_ENABLED!=='false';
  if(!config)throw fail(503,'声音服务尚未配置，请联系管理员接入声音渠道、预制音色和积分费率。');
  if(req.method==='GET'){
   const speech=config.modelRef?await resolveVoiceModelConfig(config.modelRef,env,redis):null;
   return {enabled,privatePreviewRecovery,presets:enabled?config.presets.map(({id,name,description})=>({id,name,description})):[],cloneEnabled:config.cloneEnabled,
   clonePoints:config.cloneRate/10000,...(speech?.protocol==='qwen-audio-tts'?{cloneFormat:'wav'}:{}),previewPoints:speech?.protocol==='qwen-audio-tts'?0:config.modelRef?await resolveVoiceModelRate(config.modelRef,env,redis):config.previewRate/10000,
    previewUnit:speech?.protocol==='qwen-audio-tts'?'token':config.modelRef?'second':'request',
    ...(speech?.protocol==='qwen-audio-tts'?{tokenRates:{inputRate:speech.inputRate,outputRate:speech.outputRate}}:{})};
  }
  if(req.method==='POST'&&b?.action==='library'){
   if(pg)return {clones:await pg.list(actor.sub)};
   const db=storage();
   return {clones:db.prepare('SELECT id,name,created FROM voices WHERE owner=? ORDER BY created DESC').all(actor.sub)};
  }
  // Read only: reopening the modal or downloading cannot submit, reserve or debit.
  async function recent(id,expectedId,fp){
   // Recovery is optional. Its absence must not prevent authorized reads
   // or metadata-only voice management when there is no wallet transport.
   if(!privatePreviewRecovery||!config.cloneEnabled||!safeId(id)||!await ownVoice(actor,id))return null;
   const key=recentKey(id),raw=await (redis||redisClient(runtime,fetcher))(['GET',key]);
   if(!raw)return null;
   const revision=runtime.VOICE_CONFIG_REVISION??0;
   const stored=JSON.parse(raw);
   if(stored.revision!==revision||expectedId&&stored.requestId!==expectedId||fp&&stored.fingerprint!==fp||
    !stored.binding||stored.binding!==await currentPrivateBinding(actor,id))return null;
   const aad=JSON.stringify([key,stored.revision,stored.binding,stored.requestId,stored.fingerprint]);
   let result;
   try{result=JSON.parse(decryptSetting(stored.sealed,env,aad))}
   catch{throw fail(503,'暂时无法恢复私人试听，请核对原记录。')}
   if(stored.binding!==await currentPrivateBinding(actor,id))return null;
   return {...result,requestId:stored.requestId};
  }
  if(req.method==='POST'&&b?.action==='library-last-preview'){
   if(!safeId(b.id)||!await ownVoice(actor,b.id))throw fail(404,'声音不存在或无权查看。');
   return {preview:await recent(b.id)};
  }
  if(req.method==='POST'&&b?.action==='library-rename'){
   const voice=await ownVoice(actor,b.id);
   if(!voice||typeof b.name!=='string'||!b.name.trim()||b.name.length>60)throw fail(400,'请输入有效的私人音色名称。');
   // A repeated acknowledgement may confirm the same target. A stale tab
   // may not replace a different name chosen on another device.
   const expected=b.expectedName??(!pg&&!env.SCHOOL_OIDC_ISSUER?voice.name:undefined);
   if(typeof expected!=='string'||!expected||expected.length>60)throw fail(409,'音色已更新，请重新核对。');
   const next=b.name.trim();
   if(pg)await pg.rename(next,actor.sub,b.id,expected);
   else if(!storage().prepare('UPDATE voices SET name=? WHERE owner=? AND id=? AND name IN (?,?)')
    .run(next,actor.sub,b.id,expected,next).changes)throw fail(409,'音色已更新，请重新核对。');
   return {updated:true};
  }
  // Library voices belong to the account and can be selected by any of its avatars.
  if(req.method==='POST'&&b?.action==='library-clone')b={...b,action:'clone',avatarId:0};
  else if(req.method==='POST'&&b?.action==='library-delete')b={...b,action:'delete',avatarId:0};
  else if(req.method==='POST'&&b?.action==='library-preview')b={...b,action:'preview',avatarId:0,kind:'clone'};
  else if(req.method==='POST'&&b?.action==='official-preview')b={...b,action:'preview',avatarId:0,kind:'preset'};
  else if(!avatarId(b?.avatarId))throw fail(400,'请求参数无效。');
  if(req.method!=='POST'||!b)throw fail(400,'请求参数无效。');
  const db=pg?undefined:storage(),revision=runtime.VOICE_CONFIG_REVISION??0;
  if(review){
   const selected=pg?await pg.get(voiceOwner.sub,b.avatarId):db.prepare('SELECT kind,id FROM selections WHERE owner=? AND avatar=?').get(voiceOwner.sub,b.avatarId);
   const available=!!selected&&(enabled||selected.kind==='clone'&&config.cloneEnabled)&&!!await resolveVoice(config,voiceOwner,{...selected,avatarId:b.avatarId});
   const name=available?(selected.kind==='clone'?(await ownVoice(voiceOwner,selected.id,b.avatarId))?.name:config.presets.find(p=>p.id===selected.id)?.name):undefined;
   if(b.action==='review-selection')return {available,name:name||''};
   if(!available)throw fail(404,'该分身关联的声音已失效或尚未设置。');
   b={...b,action:'preview',kind:selected.kind,id:selected.id};
  }
  const privateAction=config.cloneEnabled&&(b.action==='clone'||['preview','select'].includes(b.action)&&b.kind==='clone');
  if(!enabled&&!privateAction&&!['list','delete'].includes(b.action)&&!(b.action==='select'&&b.kind==='default'))throw fail(403,'管理员已停用声音服务。');
  if(b.action==='list'){
   const clones=pg?await pg.list(actor.sub):db.prepare('SELECT id,name,created FROM voices WHERE owner=? ORDER BY created DESC').all(actor.sub);
   const selected=pg?await pg.get(actor.sub,b.avatarId):db.prepare('SELECT kind,id FROM selections WHERE owner=? AND avatar=?').get(actor.sub,b.avatarId);
   return {clones,selected:selected||null,selectionUnavailable:!!selected&&
    ((!enabled&&!(selected.kind==='clone'&&config.cloneEnabled))||!await resolveVoice(config,actor,{...selected,avatarId:b.avatarId}))};
  }
  if(b.action==='select'){
   if(b.kind==='default'){if(pg)await pg.clear(actor.sub,b.avatarId);else db.prepare('DELETE FROM selections WHERE owner=? AND avatar=?').run(actor.sub,b.avatarId);return {selected:null}}
   if(!await resolveVoice(config,actor,b))throw fail(404,'音色已失效或无权使用。');
   if(pg)await pg.select(actor.sub,b.avatarId,b.kind,b.id,revision);
   else db.prepare('INSERT OR REPLACE INTO selections(owner,avatar,kind,id) VALUES(?,?,?,?)').run(actor.sub,b.avatarId,b.kind,b.id);
   return {selected:{kind:b.kind,id:b.id}};
  }
  if(b.action==='delete'){
   const voice=await ownVoice(actor,b.id,b.avatarId);if(!voice)throw fail(404,'声音不存在或无权删除。');
   await upstream(config,'/voices/'+encodeURIComponent(voice.provider),'DELETE');
   if(pg){
    await pg.remove(b.id,actor.sub);
    // Authorization is already revoked. Clear the optional encrypted cache
    // when available; both an unconfigured client (a synchronous throw) and
    // an unavailable cache must not misreport an already committed deletion.
    try{await (redis||redisClient(runtime,fetcher))(['DEL',recentKey(b.id)])}catch{/* The short-lived slot remains unreadable. */}
    return {deleted:true};
   }
   db.prepare('DELETE FROM voices WHERE id=? AND owner=?').run(b.id,actor.sub);
   db.prepare("DELETE FROM selections WHERE owner=? AND kind='clone' AND id=?").run(actor.sub,b.id);
   return {deleted:true};
  }
  if(!['clone','preview'].includes(b.action)||typeof b.requestId!=='string'||!/^[0-9a-f-]{36}$/i.test(b.requestId))throw fail(400,'请求编号无效。');
  let provider,bytes,mime;
  if(b.action==='clone'){
   if(!config.cloneEnabled)throw fail(403,'管理员已关闭私人音色克隆。');
   if(b.consent!==true||typeof b.name!=='string'||!b.name.trim()||b.name.length>60||
    typeof b.audioBase64!=='string'||b.audioBase64.length>Math.ceil(maxAudio/3)*4||
    typeof b.mime!=='string'||!audioTypes.includes(b.mime.split(';')[0].toLowerCase()))throw fail(400,'请提供本人授权的有效录音及声音名称。');
   bytes=Buffer.from(b.audioBase64,'base64');mime=b.mime.split(';')[0].toLowerCase();
   if(!bytes.length||bytes.length>maxAudio||bytes.toString('base64')!==b.audioBase64||!validAudio(bytes,mime))throw fail(400,'录音格式无效或超过 3 MB。');
  }else{
   provider=await resolveVoice(config,voiceOwner,b);
   if(!provider||typeof b.text!=='string'||!b.text.trim()||b.text.length>500)throw fail(400,'请选择有效音色并输入不超过 500 字的预览文本。');
  }
  const id=actor.sub+':'+b.requestId,receiptKey='voice:receipt:'+id,lock='voice:lock:'+id;
  const fingerprint=digest([b.action,b.avatarId,b.kind,b.id,b.name,b.text,b.mime,bytes?digest(bytes.toString('base64')):null,...(review?[voiceOwner.sub,'review']:[]),...(recoverable?['private-library-recovery-v1']:[])]);
  async function previous(raw){
   const receipt=JSON.parse(raw);
   if(receipt.fingerprint!==fingerprint)throw fail(409,'请求编号已使用。');
   if(b.action==='preview'){
    if(recoverable){
     const result=await recent(b.id,b.requestId,fingerprint);
     if(result)return result;
    }
    throw fail(409,'该预览已结算，请重新生成。');
   }
   if(!await ownVoice(actor,receipt.result.id))throw fail(404,'声音不存在或无权查看。');
   return receipt.result;
  }
  const client=redis||redisClient(runtime,fetcher),old=await client(['GET',receiptKey]);
  if(old)return previous(old);
  if(recoverable&&await client(['GET','wallet:posted:'+receiptKey])!==null)
   throw fail(409,'该预览已结算，请重新生成。');
  const originalBinding=recoverable?await privateBinding(runtime,actor,provider):undefined;
  const speechConfig=originalBinding?.speech??(config.modelRef?await resolveVoiceModelConfig(config.modelRef,env,redis):null);
  const qwenModel=speechConfig?.protocol==='qwen-audio-tts',tokenSpeech=qwenModel&&b.action==='preview';
  if(qwenModel&&b.action==='clone'){
   if(mime!=='audio/wav')throw fail(400,'百炼音色复刻需要 WAV 录音。');
   const seconds=wavSeconds(bytes.toString('base64'));
   if(seconds<10||seconds>31)throw fail(400,'百炼音色复刻需要 10 至 30 秒录音。');
  }
  const modelRate=config.modelRef&&!qwenModel?await resolveVoiceModelRate(config.modelRef,env,redis):null;
  return accountVoice(actor,config,b.requestId,client,async dbCall=>{
  const lockSeconds=qwenModel&&b.action==='clone'?enrollmentTimeoutMs/1000+60:180;
  const holdId=id+':'+randomUUID();
  if(await dbCall(['SET',lock,holdId,'NX','EX',lockSeconds])!=='OK')throw fail(409,'请求正在处理中。');
  let units=tokenSpeech?tokenUsageUnits(speechConfig,Buffer.byteLength(b.text||'','utf8'),1024):
   b.action==='clone'?config.cloneRate:modelRate!==null?Math.round(modelRate*10000):config.previewRate,seconds,tokenUsage;
  const wallet='wallet:units:'+actor.sub,hold='skill:hold:'+actor.sub;
  let reserved=false,created,settling=false,result,audio,localId,dispatched=false;
  try{
   const cached=await dbCall(['GET',receiptKey]);
   if(cached)return previous(cached);
   const now=Date.now(),held=review?1:Number(await dbCall(['EVAL',tokenSpeech?reserveSpeechScript:reserveScript,2,wallet,hold,now,units,JSON.stringify({id:holdId,units,expires:now+lockSeconds*1000})]));
   if(held===-1)throw fail(423,'当前账户已有模型任务，请稍后重试。');
   if(held!==1){
    const available=Number(await dbCall(['EVAL',recoverScript,2,wallet,hold,Date.now()]));
    if(!Number.isSafeInteger(available)||available<0)throw fail(503,'账户积分余额暂不可用，请联系管理员核对。');
    throw fail(402,'账户积分不足。服务端当前可用 '+(available/10000).toFixed(4)+' 积分。');
   }
   reserved=!review;
   const minute='voice:minute:'+actor.sub+':'+Math.floor(now/60000),count=Number(await dbCall(['INCR',minute]));
   if(count===1)await dbCall(['EXPIRE',minute,120]);if(count>12)throw fail(429,'请求过于频繁。');
   if(b.action==='clone'){
    await upstream(config,'/voices/clone','POST',{name:b.name.trim(),consent:true,audioBase64:bytes.toString('base64'),mime},value=>{created=value});
    localId=randomUUID();
    const time=new Date().toISOString();
    if(pg)await pg.add(revision,localId,actor.sub,b.avatarId,created,b.name.trim(),time);
    else db.prepare('INSERT INTO voices(id,owner,avatar,provider,name,created) VALUES(?,?,?,?,?,?)').run(localId,actor.sub,b.avatarId,created,b.name.trim(),time);
    result={id:localId,name:b.name.trim(),created:time,points:units/10000};
   }else{
    if(recoverable&&originalBinding.binding!==await currentPrivateBinding(actor,b.id))throw fail(409,'声音或渠道配置已更新，请重新核对。');
    const response=await upstream(config,'/speech','POST',{voiceId:provider,text:b.text.trim()},undefined,
     {...originalBinding,onDispatch:()=>{dispatched=true}});
    if(tokenSpeech){
     tokenUsage={inputTokens:response.inputTokens,outputTokens:response.outputTokens};
     const latest=await resolveVoiceModelConfig(config.modelRef,env,redis);
     if(JSON.stringify(latest)!==JSON.stringify(speechConfig))throw fail(409,'语音模型配置已更新，请重新试听。');
     units=tokenUsageUnits(speechConfig,tokenUsage.inputTokens,tokenUsage.outputTokens);
    }
    if(!['audio/wav','audio/mpeg'].includes(response.mime)||typeof response.audioBase64!=='string'||
     response.audioBase64.length>Math.ceil(10*1024*1024/3)*4)throw fail(502,'声音服务未返回有效音频。');
    const data=Buffer.from(response.audioBase64,'base64');
    if(!data.length||data.length>10*1024*1024||data.toString('base64')!==response.audioBase64||
     (response.mime==='audio/wav'&&!(data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WAVE'))||
     (response.mime==='audio/mpeg'&&!(data.toString('ascii',0,3)==='ID3'||data[0]===255&&(data[1]&224)===224)))throw fail(502,'音频格式无效。');
    if(modelRate!==null){
     seconds=wavSeconds(response.audioBase64);
     if(await resolveVoiceModelRate(config.modelRef,env,redis)!==modelRate)throw fail(409,'语音模型费率已更新，请重新试听。');
     units=Math.round(modelRate*10000)*seconds;
    }
    audio={mime:response.mime,audioBase64:response.audioBase64};result={points:units/10000,...(seconds?{seconds}:{})};
   }
   if(pg&&(((await pg.read())?.revision??0)!==revision||b.action==='preview'&&provider!==await resolveVoice(config,voiceOwner,b)))
    throw fail(409,'声音或渠道配置已更新，请重新核对。');
   if(recoverable&&originalBinding.binding!==await currentPrivateBinding(actor,b.id))throw fail(409,'声音或渠道配置已更新，请重新核对。');
   const receipt=JSON.stringify({fingerprint,result}),entry=JSON.stringify({id,userId:actor.sub,kind:review?'review-preview':b.action,account:review?'平台':'个人',units,
   ...(modelRate!==null?{modelId:config.modelRef.id,rate:modelRate,seconds}:{}),
   ...(tokenUsage?{modelId:config.modelRef.id,...tokenUsage,inputRate:speechConfig.inputRate,outputRate:speechConfig.outputRate}:{}),time:new Date().toISOString()});
   settling=true;
   if(review)await dbCall(['EVAL',freeRecordScript,3,receiptKey,'voice:usage','voice:usage:'+actor.sub,receipt,entry]);
   else{
    const slot=recentKey(b.id);
    const binding=originalBinding?.binding;
    const aad=JSON.stringify([slot,revision,binding,b.requestId,fingerprint]);
    const cachedAudio=recoverable?JSON.stringify({revision,binding,requestId:b.requestId,fingerprint,
     sealed:encryptSetting(JSON.stringify({...result,...audio}),env,aad)}):undefined;
    const settled=await dbCall(['EVAL',settleScript,recoverable?6:5,wallet,receiptKey,'voice:usage','voice:usage:'+actor.sub,hold,
     ...(recoverable?[slot]:[]),units,receipt,entry,holdId,...(recoverable?['private-voice-preview-v1',cachedAudio]:[])]);
    if(Number(settled[0])!==1)throw fail(409,'声音任务结算失败，请核对积分流水。');
   }
   reserved=false;created=undefined;return {...result,...audio};
  }catch(e){
   if(settling){
    let committed;
    try{committed=await dbCall(['GET',receiptKey])}catch{
     // The settlement may already have succeeded. Preserve the voice and reservation for reconciliation.
     reserved=false;created=undefined;throw fail(503,'声音任务结算状态待确认，请联系管理员核对积分及音色。');
    }
    if(committed){const receipt=JSON.parse(committed);if(receipt.fingerprint===fingerprint){
     reserved=false;created=undefined;
     if(recoverable&&originalBinding.binding!==await currentPrivateBinding(actor,b.id))throw fail(409,'声音或渠道配置已更新，请重新核对。');
     return {...receipt.result,...audio};
    }}
   }
   if(created){
    if(localId){
     if(pg)await pg.remove(localId,actor.sub);
     else db.prepare('DELETE FROM voices WHERE owner=? AND id=?').run(actor.sub,localId);
    }
    await upstream(config,'/voices/'+encodeURIComponent(created),'DELETE').catch(()=>{})}
   if(privateVoicePreview&&dispatched)throw fail(409,'原私人试听调用记录待核对，请勿重复发起。');
   throw e;
  }finally{
   if(reserved)await dbCall(['EVAL',releaseScript,2,wallet,hold,holdId]).catch(()=>{});
   await dbCall(['DEL',lock]).catch(()=>{});
  }
  },privateVoicePreview);
 }
 function testVoice(actor,config,voiceId){
  return accountVoice(actor,config,randomUUID(),redis,async()=>{
   const audio=await upstream(config,'/speech','POST',{voiceId,text:'你好，这是平台声音库的连接测试。'});
   if(!['audio/wav','audio/mpeg'].includes(audio.mime)||!audio.audioBase64)throw fail(502,'渠道未返回有效音频。');
   return audio;
  });
 }
 async function testPreset(presetId,actor){
  const runtime=await configs.runtime(),config=settings({...runtime,VOICE_ENABLED:'true'});
  const preset=config?.presets.find(p=>p.id===presetId);
  if(!preset)throw fail(400,'请选择已保存且启用的预制音色。');
  return testVoice(actor,config,preset.providerId);
 }
 async function testDraft(actor,body){
  const c=body?.config,p=c?.presets?.find(x=>x.id===body?.id);
  if(!c||!p||!safeId(p.id)||!voiceId(p.providerId)||!['model','elevenlabs','gateway'].includes(c.provider))
   throw fail(400,'请选择有效的草稿音色和渠道。');
  await validateModel(actor,{config:c});
  const current=await configs.read();
  let endpoint='',secret='';
  if(c.provider==='gateway'){
   try{const url=new URL(c.endpoint),local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if(!(url.protocol==='https:'||local&&url.protocol==='http:')||url.username||url.password||url.search||url.hash)throw Error();
    endpoint=url.href.replace(/\/+$/,'');
   }catch{throw fail(400,'请填写有效的 HTTPS 网关地址。')}
  }
  if(c.provider!=='model'){
   const same=current?.provider===c.provider&&current?.endpoint===endpoint;
   secret=typeof body.key==='string'&&body.key.trim()?body.key.trim():same?current.secret:'';
   if(!secret||secret.length>4096)throw fail(400,'请先配置渠道密钥。');
  }else secret='managed-model-reference';
  const runtime={...env,VOICE_PROVIDER:c.provider,VOICE_GATEWAY_URL:endpoint,VOICE_GATEWAY_KEY:secret,
   VOICE_MODEL_REF:c.provider==='model'?JSON.stringify({...c.modelRef,owner:actor.sub,issuer:actor.iss}):'',
   VOICE_PRESETS_JSON:JSON.stringify([{...p,name:typeof p.name==='string'&&p.name.trim()?p.name:'试听音色',description:''}]),VOICE_ENABLED:'true',VOICE_CLONE_ENABLED:'false',
   VOICE_CLONE_POINTS:'0',VOICE_PREVIEW_POINTS:c.provider==='model'?'0':'1'};
  const config=settings(runtime);if(!config)throw fail(503,'声音渠道配置无效。');
  return testVoice(actor,config,p.providerId);
 }
 async function availablePresets(){
  const runtime=await configs.runtime(),config=settings({...runtime,VOICE_ENABLED:'true'});
  if(!config)throw fail(503,'请先保存有效的声音渠道配置。');
  const result=await upstream(config,'/voices','GET');
  const entries=Array.isArray(result.voices)?result.voices:[];
  return {voices:entries.filter(v=>v&&(!config.eleven||v.category==='premade')).map(v=>({
   providerId:config.eleven?v.voice_id:v.providerId,name:v.name,description:typeof v.description==='string'?v.description:''
  })).filter(v=>safeId(v.providerId)&&typeof v.name==='string'&&v.name.trim()).slice(0,100).map(v=>({
   ...v,name:v.name.trim().slice(0,80),description:v.description.slice(0,300)
  }))};
 }
 async function validateModel(actor,body){
  if(body?.config?.provider!=='model')return;
  if(actor.role!=='管理端'||!Array.isArray(actor.permissions)||!actor.permissions.includes('models:manage'))throw fail(403,'需要模型管理权限。');
  const ref={...body.config.modelRef,owner:actor.sub,issuer:actor.iss};
  await resolveVoiceModelProvider(ref,env,redis);await resolveVoiceModelRate(ref,env,redis);
  const model=await resolveVoiceModelConfig(ref,env,redis);
  if((body.config.cloneEnabled||/^qwen-audio-3\.1-tts-flash$/i.test(ref.name))&&model.protocol!=='qwen-audio-tts')
   throw fail(400,'当前模型不支持声音复刻。');
 }
 return {handle,testPreset,testDraft,availablePresets,validateModel,close(){
  if(db&&!database)db.close();
  if(!configStore)configs.close();
  return accounting.close();
 }};
}
