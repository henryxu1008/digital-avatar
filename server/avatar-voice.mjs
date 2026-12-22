import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {authenticate,redisClient,reserveScript,releaseScript,settleScript} from './skill-gateway.mjs';
import {createVoiceConfigStore} from './voice-config.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const safeId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(v);
const avatarId=v=>Number.isSafeInteger(v)&&v>0;
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const rate=v=>typeof v==='string'&&/^\d{1,5}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0?Math.round(Number(v)*10000):0;
const maxAudio=3*1024*1024;
const audioTypes=['audio/webm','audio/ogg','audio/mp4','audio/wav','audio/mpeg'];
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
 try{url=new URL(eleven?'https://api.elevenlabs.io':env.VOICE_GATEWAY_URL);presets=JSON.parse(env.VOICE_PRESETS_JSON||'[]')}catch{return null}
 const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
 if(!(url.protocol==='https:'||local&&url.protocol==='http:')||url.username||url.password||url.search||url.hash||
  !env.VOICE_GATEWAY_KEY||!env.VOICE_DB||!Array.isArray(presets)||presets.length>100||
  presets.some(p=>!p||!safeId(p.id)||!safeId(p.providerId)||typeof p.name!=='string'||!p.name.trim()||p.name.length>80||
   typeof p.description!=='string'||p.description.length>300)||new Set(presets.map(p=>p.id)).size!==presets.length||
  !rate(env.VOICE_CLONE_POINTS)||!rate(env.VOICE_PREVIEW_POINTS))return null;
 return {url:url.href.replace(/\/$/,''),eleven,presets,key:env.VOICE_GATEWAY_KEY,cloneEnabled:env.VOICE_CLONE_ENABLED!=='false',cloneRate:rate(env.VOICE_CLONE_POINTS),previewRate:rate(env.VOICE_PREVIEW_POINTS)};
}

// The platform stores ownership and opaque provider references only. Recordings are sent to the configured provider.
export function createAvatarVoiceService({env=process.env,fetcher=fetch,redis,database,configStore}={}){
 const configs=configStore||createVoiceConfigStore(env);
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
 async function upstream(config,path,method,payload){
  let response;
  let url=config.url+path,body=payload?JSON.stringify(payload):undefined;
  let headers={Authorization:'Bearer '+config.key,'Content-Type':'application/json'};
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
  try{response=await fetcher(url,{method,redirect:'error',headers,body,signal:AbortSignal.timeout(90000)})}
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
  return safeId(id)&&storage().prepare('SELECT * FROM voices WHERE id=? AND owner=?').get(id,actor.sub);
 }
 function resolveVoice(config,actor,b){
  if(b.kind==='preset')return config.presets.find(p=>p.id===b.id)?.providerId;
  if(b.kind==='clone')return ownVoice(actor,b.id,b.avatarId)?.provider;
 }
 async function handle(req,b){
  if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin)throw fail(403,'请求来源无效。');
  if(req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  const actor=authenticate(req,env);
  if(!['教师端','学生端'].includes(actor.role))throw fail(403,'仅教师和学生可配置分身声音。');
  const runtime=configs.runtime(),enabled=runtime.VOICE_ENABLED!=='false',config=settings({...runtime,VOICE_ENABLED:'true'});
  if(!config)throw fail(503,'声音服务尚未配置，请联系管理员接入声音渠道、预制音色和积分费率。');
  if(req.method==='GET')return {enabled,presets:enabled?config.presets.map(({id,name,description})=>({id,name,description})):[],cloneEnabled:enabled&&config.cloneEnabled,
   clonePoints:config.cloneRate/10000,previewPoints:config.previewRate/10000};
  if(req.method==='POST'&&b?.action==='library'){
   const db=storage();
   return {clones:db.prepare('SELECT id,name,created FROM voices WHERE owner=? ORDER BY created DESC').all(actor.sub)};
  }
  if(req.method==='POST'&&b?.action==='library-rename'){
   if(!ownVoice(actor,b.id)||typeof b.name!=='string'||!b.name.trim()||b.name.length>60)throw fail(400,'请输入有效的私人音色名称。');
   storage().prepare('UPDATE voices SET name=? WHERE owner=? AND id=?').run(b.name.trim(),actor.sub,b.id);
   return {updated:true};
  }
  // Library voices belong to the account and can be selected by any of its avatars.
  if(req.method==='POST'&&b?.action==='library-clone')b={...b,action:'clone',avatarId:0};
  else if(req.method==='POST'&&b?.action==='library-delete')b={...b,action:'delete',avatarId:0};
  else if(req.method==='POST'&&b?.action==='library-preview')b={...b,action:'preview',avatarId:0,kind:'clone'};
  else if(req.method==='POST'&&b?.action==='official-preview')b={...b,action:'preview',avatarId:0,kind:'preset'};
  else if(!avatarId(b?.avatarId))throw fail(400,'请求参数无效。');
  if(req.method!=='POST'||!b)throw fail(400,'请求参数无效。');
  const db=storage();
  if(!enabled&&!['list','delete'].includes(b.action)&&!(b.action==='select'&&b.kind==='default'))throw fail(403,'管理员已停用声音服务。');
  if(b.action==='list'){
   const clones=db.prepare('SELECT id,name,created FROM voices WHERE owner=? ORDER BY created DESC').all(actor.sub);
   const selected=db.prepare('SELECT kind,id FROM selections WHERE owner=? AND avatar=?').get(actor.sub,b.avatarId);
   return {clones,selected:selected||null,selectionUnavailable:!!selected&&(!enabled||!resolveVoice(config,actor,{...selected,avatarId:b.avatarId}))};
  }
  if(b.action==='select'){
   if(b.kind==='default'){db.prepare('DELETE FROM selections WHERE owner=? AND avatar=?').run(actor.sub,b.avatarId);return {selected:null}}
   if(!resolveVoice(config,actor,b))throw fail(404,'音色已失效或无权使用。');
   db.prepare('INSERT OR REPLACE INTO selections(owner,avatar,kind,id) VALUES(?,?,?,?)').run(actor.sub,b.avatarId,b.kind,b.id);
   return {selected:{kind:b.kind,id:b.id}};
  }
  if(b.action==='delete'){
   const voice=ownVoice(actor,b.id,b.avatarId);if(!voice)throw fail(404,'声音不存在或无权删除。');
   await upstream(config,'/voices/'+encodeURIComponent(voice.provider),'DELETE');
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
   provider=resolveVoice(config,actor,b);
   if(!provider||typeof b.text!=='string'||!b.text.trim()||b.text.length>500)throw fail(400,'请选择有效音色并输入不超过 500 字的预览文本。');
  }
  const id=actor.sub+':'+b.requestId,receiptKey='voice:receipt:'+id,lock='voice:lock:'+id;
  const fingerprint=digest([b.action,b.avatarId,b.kind,b.id,b.name,b.text,b.mime,bytes?digest(bytes.toString('base64')):null]);
  const dbCall=redis||redisClient(runtime,fetcher),old=await dbCall(['GET',receiptKey]);
  if(old){const receipt=JSON.parse(old);if(receipt.fingerprint!==fingerprint)throw fail(409,'请求编号已使用。');
   if(b.action==='preview')throw fail(409,'该预览已结算，请重新生成。');return receipt.result}
  if(await dbCall(['SET',lock,'1','NX','EX',180])!=='OK')throw fail(409,'请求正在处理中。');
  const units=b.action==='clone'?config.cloneRate:config.previewRate,wallet='wallet:units:'+actor.sub,hold='skill:hold:'+actor.sub;
  let reserved=false,created,settling=false,result,audio;
  try{
   const now=Date.now(),held=Number(await dbCall(['EVAL',reserveScript,2,wallet,hold,now,units,JSON.stringify({id,units,expires:now+180000})]));
   if(held===-1)throw fail(423,'当前账户已有模型任务，请稍后重试。');
   if(held!==1)throw fail(402,'共享积分不足。');reserved=true;
   const minute='voice:minute:'+actor.sub+':'+Math.floor(now/60000),count=Number(await dbCall(['INCR',minute]));
   if(count===1)await dbCall(['EXPIRE',minute,120]);if(count>12)throw fail(429,'请求过于频繁。');
   if(b.action==='clone'){
    const response=await upstream(config,'/voices/clone','POST',{name:b.name.trim(),consent:true,audioBase64:bytes.toString('base64'),mime});
    if(!safeId(response.voiceId))throw fail(502,'声音服务未返回有效的音色标识。');
    created=response.voiceId;const localId=randomUUID(),time=new Date().toISOString();
    db.prepare('INSERT INTO voices(id,owner,avatar,provider,name,created) VALUES(?,?,?,?,?,?)').run(localId,actor.sub,b.avatarId,created,b.name.trim(),time);
    result={id:localId,name:b.name.trim(),created:time,points:units/10000};
   }else{
    const response=await upstream(config,'/speech','POST',{voiceId:provider,text:b.text.trim()});
    if(!['audio/wav','audio/mpeg'].includes(response.mime)||typeof response.audioBase64!=='string'||
     response.audioBase64.length>Math.ceil(10*1024*1024/3)*4)throw fail(502,'声音服务未返回有效音频。');
    const data=Buffer.from(response.audioBase64,'base64');
    if(!data.length||data.length>10*1024*1024||data.toString('base64')!==response.audioBase64||
     (response.mime==='audio/wav'&&!(data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WAVE'))||
     (response.mime==='audio/mpeg'&&!(data.toString('ascii',0,3)==='ID3'||data[0]===255&&(data[1]&224)===224)))throw fail(502,'音频格式无效。');
    audio={mime:response.mime,audioBase64:response.audioBase64};result={points:units/10000};
   }
   const receipt=JSON.stringify({fingerprint,result}),entry=JSON.stringify({id,userId:actor.sub,kind:b.action,units,time:new Date().toISOString()});
   settling=true;
   const settled=await dbCall(['EVAL',settleScript,5,wallet,receiptKey,'voice:usage','voice:usage:'+actor.sub,hold,units,receipt,entry,id]);
   if(Number(settled[0])!==1)throw fail(409,'声音任务结算失败，请核对积分流水。');
   reserved=false;created=undefined;return {...result,...audio};
  }catch(e){
   if(settling){
    let committed;
    try{committed=await dbCall(['GET',receiptKey])}catch{
     // The settlement may already have succeeded. Preserve the voice and reservation for reconciliation.
     reserved=false;created=undefined;throw fail(503,'声音任务结算状态待确认，请联系管理员核对积分及音色。');
    }
    if(committed){const receipt=JSON.parse(committed);if(receipt.fingerprint===fingerprint){
     reserved=false;created=undefined;return {...receipt.result,...audio};
    }}
   }
   if(created){db.prepare('DELETE FROM voices WHERE owner=? AND avatar=? AND provider=?').run(actor.sub,b.avatarId,created);
    await upstream(config,'/voices/'+encodeURIComponent(created),'DELETE').catch(()=>{})}
   throw e;
  }finally{
   if(reserved)await dbCall(['EVAL',releaseScript,2,wallet,hold,id]).catch(()=>{});
   await dbCall(['DEL',lock]).catch(()=>{});
  }
 }
 async function testPreset(presetId){
  const runtime=configs.runtime(),config=settings({...runtime,VOICE_ENABLED:'true'});
  const preset=config?.presets.find(p=>p.id===presetId);
  if(!preset)throw fail(400,'请选择已保存且启用的预制音色。');
  const audio=await upstream(config,'/speech','POST',{voiceId:preset.providerId,text:'你好，这是平台声音库的连接测试。'});
  if(!['audio/wav','audio/mpeg'].includes(audio.mime)||!audio.audioBase64)throw fail(502,'渠道未返回有效音频。');
  return audio;
 }
 async function availablePresets(){
  const runtime=configs.runtime(),config=settings({...runtime,VOICE_ENABLED:'true'});
  if(!config)throw fail(503,'请先保存有效的声音渠道配置。');
  const result=await upstream(config,'/voices','GET');
  const entries=Array.isArray(result.voices)?result.voices:[];
  return {voices:entries.filter(v=>v&&(!config.eleven||v.category==='premade')).map(v=>({
   providerId:config.eleven?v.voice_id:v.providerId,name:v.name,description:typeof v.description==='string'?v.description:''
  })).filter(v=>safeId(v.providerId)&&typeof v.name==='string'&&v.name.trim()).slice(0,100).map(v=>({
   ...v,name:v.name.trim().slice(0,80),description:v.description.slice(0,300)
  }))};
 }
 return {handle,testPreset,availablePresets,close(){if(db&&!database)db.close();if(!configStore)configs.close()}};
}
