import {voicePostgres} from './voice-postgres.mjs';
import {sharedState} from './shared-state.mjs';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {authenticate} from './skill-gateway.mjs';
import providers from './providers.json' with {type:'json'};

const fail=(status,message)=>Object.assign(Error(message),{status});
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
const providerId=v=>typeof v==='string'&&/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,119}$/.test(v);
const rate=v=>typeof v==='string'&&/^\d{1,5}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0;
// Qwen Audio Flash exposes voice cloning as a built-in model capability. Keep
// it available automatically for both new and previously saved configs; other
// providers still require their explicit cloneEnabled setting.
const cloneSupported=c=>c.provider==='model'?/^qwen-audio-3\.1-tts-flash$/i.test(c.modelRef?.name||''):c.cloneEnabled===true;
const key=env=>{if(!env.SKILL_CONFIG_ENCRYPTION_KEY)throw fail(503,'请先配置服务端密钥加密环境。');return createHash('sha256').update(env.SKILL_CONFIG_ENCRYPTION_KEY).digest()};
function seal(value,env){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(env),iv);const data=Buffer.concat([c.update(value,'utf8'),c.final()]);return [iv,data,c.getAuthTag()].map(x=>x.toString('base64')).join('.')}
function open(value,env){const [iv,data,tag]=value.split('.').map(x=>Buffer.from(x,'base64'));const c=createDecipheriv('aes-256-gcm',key(env),iv);c.setAuthTag(tag);return Buffer.concat([c.update(data),c.final()]).toString('utf8')}
export function createVoiceConfigStore(env){
 const pg=sharedState(env)?voicePostgres(env):undefined;
 let db;
 function storage(){if(!env.VOICE_DB)throw fail(503,'请先配置服务端声音数据库路径。');if(!db){
  if(env.VOICE_DB!==':memory:')mkdirSync(dirname(env.VOICE_DB),{recursive:true,mode:0o700});
  db=new DatabaseSync(env.VOICE_DB);db.exec(`CREATE TABLE IF NOT EXISTS voice_config(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL, secret TEXT NOT NULL, actor TEXT NOT NULL, updated TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS voice_config_history(revision INTEGER PRIMARY KEY, actor TEXT NOT NULL, updated TEXT NOT NULL);`)}return db}
 function read(){return pg?pg.read().then(decode):decode(env.VOICE_DB&&storage().prepare('SELECT * FROM voice_config WHERE id=1').get())}
 function decode(row){
  if(!row)return null;return {...JSON.parse(row.data),revision:row.revision,secret:open(row.secret,env),updated:row.updated,actor:row.actor}}
 function runtime(){return pg?read().then(configured):configured(read())}
 function configured(saved){if(!saved)return env;
  return {...env,VOICE_CONFIG_REVISION:saved.revision,VOICE_PROVIDER:saved.provider,VOICE_GATEWAY_URL:saved.endpoint,VOICE_GATEWAY_KEY:saved.secret,
   VOICE_MODEL_REF:saved.modelRef?JSON.stringify({...saved.modelRef,owner:saved.modelOwner,issuer:saved.modelIssuer}):'',
   VOICE_PRESETS_JSON:JSON.stringify(saved.presets.filter(p=>p.enabled)),VOICE_CLONE_POINTS:saved.clonePoints,
   VOICE_PREVIEW_POINTS:saved.previewPoints,VOICE_ENABLED:saved.enabled?'true':'false',VOICE_CLONE_ENABLED:cloneSupported(saved)?'true':'false'}}
 function publicConfig(c){if(!c)return null;const {secret,modelOwner,modelIssuer,...rest}=c;return {...rest,cloneEnabled:cloneSupported(c),hasKey:!!secret}}
 function authorize(req){if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||
  req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  const actor=authenticate(req,env);if(actor.role!=='管理端'||!Array.isArray(actor.permissions)||
   !actor.permissions.some(p=>p==='voice:manage'||p==='*'))throw fail(403,'无声音库管理权限。');return actor}
 function save(actor,b){
  return pg?pg.save((row,count)=>prepare(actor,b,decode(row),count)):prepare(actor,b,read(),privateCount());
 }
 function prepare(actor,b,current,count){if(!Number.isSafeInteger(b.revision)||b.revision!==(current?.revision||0))throw fail(409,'配置已被其他管理员更新，请重新加载。');
  const c=b.config;if(!c||!['elevenlabs','gateway','model'].includes(c.provider)||typeof c.enabled!=='boolean'||typeof c.cloneEnabled!=='boolean'||
   !(rate(c.clonePoints)||c.clonePoints==='0')||
   !(c.provider==='model'?c.previewPoints==='0':rate(c.previewPoints))||!Array.isArray(c.presets)||c.presets.length>100||
   c.presets.some(p=>!p||!id(p.id)||!providerId(p.providerId)||typeof p.name!=='string'||!p.name.trim()||p.name.length>80||
    typeof p.description!=='string'||p.description.length>300||typeof p.enabled!=='boolean')||new Set(c.presets.map(p=>p.id)).size!==c.presets.length||
   new Set(c.presets.map(p=>p.providerId)).size!==c.presets.length)
   throw fail(400,'请检查渠道、费率和预制音色配置。');
  let endpoint='';if(c.provider==='model'){
   if(!Array.isArray(actor.permissions)||!actor.permissions.includes('models:manage'))throw fail(403,'需要模型管理权限。');
   if(!providers.some(p=>p.name===c.modelRef?.provider&&p.kind==='cloud-compatible')||
    !Number.isSafeInteger(c.modelRef?.id)||c.modelRef.id<1||typeof c.modelRef?.name!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,149}$/.test(c.modelRef.name)||
    c.cloneEnabled&&!cloneSupported(c))
    throw fail(400,'请选择有效的兼容语音模型。');
  }
  if(c.provider==='gateway'){try{const u=new URL(c.endpoint),local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
   if(!(u.protocol==='https:'||local&&u.protocol==='http:')||u.username||u.password||u.search||u.hash)throw Error();endpoint=u.href.replace(/\/+$/,'')}
   catch{throw fail(400,'请填写有效的 HTTPS 网关地址。')}}
  const modelRef=c.provider==='model'?{id:c.modelRef.id,provider:c.modelRef.provider,name:c.modelRef.name}:undefined;
  const same=current?.provider===c.provider&&current?.endpoint===endpoint&&
   (c.provider!=='model'||JSON.stringify(current.modelRef)===JSON.stringify(modelRef));
  if(current&&c.presets.some(p=>{const old=current.presets.find(x=>x.id===p.id);return old&&(!same||old.providerId!==p.providerId)}))
   throw fail(409,'已有音色的渠道标识不能直接替换，请移除旧音色并添加新音色。');
  const hasVoices=count>0;
  const previousProvider=current?.provider||(env.VOICE_PROVIDER==='elevenlabs'?'elevenlabs':'gateway');
  const previousEndpoint=current?.endpoint||(previousProvider==='gateway'?(env.VOICE_GATEWAY_URL||'').replace(/\/+$/,''):'');
  if(hasVoices&&(previousProvider!==c.provider||previousEndpoint!==endpoint||
   c.provider==='model'&&(JSON.stringify(current?.modelRef)!==JSON.stringify(modelRef)||current?.modelOwner!==actor.sub||current?.modelIssuer!==actor.iss)))
   throw fail(409,'已有私人音色，请保留原模型及其供应商账户配置。');
  if(hasVoices&&typeof b.key==='string'&&b.key.trim()&&b.confirmKeyRotation!==true)
   throw fail(409,'已有私人音色，更新密钥前请确认属于同一渠道账户。');
  const secret=c.provider==='model'?'managed-model-reference':typeof b.key==='string'&&b.key.trim()?b.key.trim():same?current.secret:'';
  if(!secret||secret.length>4096)throw fail(400,'新渠道需要填写 API Key。');
  const data={provider:c.provider,endpoint,...(modelRef?{modelRef,modelOwner:actor.sub,modelIssuer:actor.iss}:{}),enabled:c.enabled,cloneEnabled:cloneSupported(c),clonePoints:c.provider==='model'?'0':c.clonePoints,
   previewPoints:c.previewPoints,presets:c.presets.map(p=>({id:p.id,providerId:p.providerId,name:p.name.trim(),description:p.description.trim(),enabled:p.enabled}))};
  if(data.enabled&&!data.presets.some(p=>p.enabled)&&!data.cloneEnabled)throw fail(400,'启用服务时请开放预制音色或私人音色。');
  const rev=(current?.revision||0)+1,time=new Date().toISOString(),encrypted=seal(secret,env);
  if(pg)return {values:[rev,JSON.stringify(data),encrypted,actor.sub,time],
   result:publicConfig({...data,secret,revision:rev,actor:actor.sub,updated:time})};
  const database=storage();
  database.exec('BEGIN IMMEDIATE');try{
   const actual=database.prepare('SELECT revision FROM voice_config WHERE id=1').get()?.revision||0;if(actual!==rev-1)throw fail(409,'配置已被其他管理员更新，请重新加载。');
   database.prepare('INSERT OR REPLACE INTO voice_config VALUES(1,?,?,?,?,?)').run(rev,JSON.stringify(data),encrypted,actor.sub,time);
   database.prepare('INSERT INTO voice_config_history VALUES(?,?,?)').run(rev,actor.sub,time);database.exec('COMMIT');
  }catch(e){database.exec('ROLLBACK');throw e}
  return publicConfig({...data,secret,revision:rev,actor:actor.sub,updated:time});
 }
 function privateCount(){if(pg)return pg.count();const database=storage();return database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='voices'").get()?database.prepare('SELECT COUNT(*) AS n FROM voices').get().n:0}
 return {read,runtime,authorize,save,publicConfig,privateCount,history(){if(pg)return pg.history();return storage().prepare('SELECT * FROM voice_config_history ORDER BY revision DESC LIMIT 50').all()},close(){db?.close()}};
}
