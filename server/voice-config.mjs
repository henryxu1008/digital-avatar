import {DatabaseSync} from 'node:sqlite';
import {createHash,createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {authenticate} from './skill-gateway.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
const rate=v=>typeof v==='string'&&/^\d{1,5}(?:\.\d{1,4})?$/.test(v)&&Number(v)>0;
const key=env=>{if(!env.SKILL_CONFIG_ENCRYPTION_KEY)throw fail(503,'请先配置服务端密钥加密环境。');return createHash('sha256').update(env.SKILL_CONFIG_ENCRYPTION_KEY).digest()};
function seal(value,env){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(env),iv);const data=Buffer.concat([c.update(value,'utf8'),c.final()]);return [iv,data,c.getAuthTag()].map(x=>x.toString('base64')).join('.')}
function open(value,env){const [iv,data,tag]=value.split('.').map(x=>Buffer.from(x,'base64'));const c=createDecipheriv('aes-256-gcm',key(env),iv);c.setAuthTag(tag);return Buffer.concat([c.update(data),c.final()]).toString('utf8')}
export function createVoiceConfigStore(env){
 let db;
 function storage(){if(!env.VOICE_DB)throw fail(503,'请先配置服务端声音数据库路径。');if(!db){
  if(env.VOICE_DB!==':memory:')mkdirSync(dirname(env.VOICE_DB),{recursive:true,mode:0o700});
  db=new DatabaseSync(env.VOICE_DB);db.exec(`CREATE TABLE IF NOT EXISTS voice_config(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT NOT NULL, secret TEXT NOT NULL, actor TEXT NOT NULL, updated TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS voice_config_history(revision INTEGER PRIMARY KEY, actor TEXT NOT NULL, updated TEXT NOT NULL);`)}return db}
 function read(){if(!env.VOICE_DB)return null;const row=storage().prepare('SELECT * FROM voice_config WHERE id=1').get();
  if(!row)return null;return {...JSON.parse(row.data),revision:row.revision,secret:open(row.secret,env),updated:row.updated,actor:row.actor}}
 function runtime(){const saved=read();if(!saved)return env;
  return {...env,VOICE_PROVIDER:saved.provider,VOICE_GATEWAY_URL:saved.endpoint,VOICE_GATEWAY_KEY:saved.secret,
   VOICE_PRESETS_JSON:JSON.stringify(saved.presets.filter(p=>p.enabled)),VOICE_CLONE_POINTS:saved.clonePoints,
   VOICE_PREVIEW_POINTS:saved.previewPoints,VOICE_ENABLED:saved.enabled?'true':'false',VOICE_CLONE_ENABLED:saved.cloneEnabled?'true':'false'}}
 function publicConfig(c){if(!c)return null;const {secret,...rest}=c;return {...rest,hasKey:!!secret}}
 function authorize(req){if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||
  req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  const actor=authenticate(req,env);if(actor.role!=='管理端'||!Array.isArray(actor.permissions)||
   !actor.permissions.some(p=>p==='voice:manage'||p==='*'))throw fail(403,'无声音库管理权限。');return actor}
 function save(actor,b){const current=read();if(!Number.isSafeInteger(b.revision)||b.revision!==(current?.revision||0))throw fail(409,'配置已被其他管理员更新，请重新加载。');
  const c=b.config;if(!c||!['elevenlabs','gateway'].includes(c.provider)||typeof c.enabled!=='boolean'||typeof c.cloneEnabled!=='boolean'||
   !rate(c.clonePoints)||!rate(c.previewPoints)||!Array.isArray(c.presets)||c.presets.length>100||
   c.presets.some(p=>!p||!id(p.id)||!id(p.providerId)||typeof p.name!=='string'||!p.name.trim()||p.name.length>80||
    typeof p.description!=='string'||p.description.length>300||typeof p.enabled!=='boolean')||new Set(c.presets.map(p=>p.id)).size!==c.presets.length||
   new Set(c.presets.map(p=>p.providerId)).size!==c.presets.length)
   throw fail(400,'请检查渠道、费率和预制音色配置。');
  let endpoint='';if(c.provider==='gateway'){try{const u=new URL(c.endpoint),local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
   if(!(u.protocol==='https:'||local&&u.protocol==='http:')||u.username||u.password||u.search||u.hash)throw Error();endpoint=u.href.replace(/\/+$/,'')}
   catch{throw fail(400,'请填写有效的 HTTPS 网关地址。')}}
  const same=current?.provider===c.provider&&current?.endpoint===endpoint;
  if(current&&c.presets.some(p=>{const old=current.presets.find(x=>x.id===p.id);return old&&(!same||old.providerId!==p.providerId)}))
   throw fail(409,'已有音色的渠道标识不能直接替换，请移除旧音色并添加新音色。');
  const database=storage(),hasVoices=database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='voices'").get()&&
   database.prepare('SELECT COUNT(*) AS n FROM voices').get().n>0;
  const previousProvider=current?.provider||(env.VOICE_PROVIDER==='elevenlabs'?'elevenlabs':'gateway');
  const previousEndpoint=current?.endpoint||(previousProvider==='gateway'?(env.VOICE_GATEWAY_URL||'').replace(/\/+$/,''):'');
  if(hasVoices&&(previousProvider!==c.provider||previousEndpoint!==endpoint))throw fail(409,'已有私人音色，请先处理现有音色后再更换渠道。');
  if(hasVoices&&typeof b.key==='string'&&b.key.trim()&&b.confirmKeyRotation!==true)
   throw fail(409,'已有私人音色，更新密钥前请确认属于同一渠道账户。');
  const secret=typeof b.key==='string'&&b.key.trim()?b.key.trim():same?current.secret:'';
  if(!secret||secret.length>4096)throw fail(400,'新渠道需要填写 API Key。');
  const data={provider:c.provider,endpoint,enabled:c.enabled,cloneEnabled:c.cloneEnabled,clonePoints:c.clonePoints,
   previewPoints:c.previewPoints,presets:c.presets.map(p=>({id:p.id,providerId:p.providerId,name:p.name.trim(),description:p.description.trim(),enabled:p.enabled}))};
  if(data.enabled&&!data.presets.some(p=>p.enabled)&&!data.cloneEnabled)throw fail(400,'启用服务时请开放预制音色或私人音色。');
  const rev=(current?.revision||0)+1,time=new Date().toISOString(),encrypted=seal(secret,env);
  database.exec('BEGIN IMMEDIATE');try{
   const actual=database.prepare('SELECT revision FROM voice_config WHERE id=1').get()?.revision||0;if(actual!==rev-1)throw fail(409,'配置已被其他管理员更新，请重新加载。');
   database.prepare('INSERT OR REPLACE INTO voice_config VALUES(1,?,?,?,?,?)').run(rev,JSON.stringify(data),encrypted,actor.sub,time);
   database.prepare('INSERT INTO voice_config_history VALUES(?,?,?)').run(rev,actor.sub,time);database.exec('COMMIT');
  }catch(e){database.exec('ROLLBACK');throw e}
  return publicConfig({...data,secret,revision:rev,actor:actor.sub,updated:time});
 }
 function privateCount(){const database=storage();return database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='voices'").get()?database.prepare('SELECT COUNT(*) AS n FROM voices').get().n:0}
 return {read,runtime,authorize,save,publicConfig,privateCount,history(){return storage().prepare('SELECT * FROM voice_config_history ORDER BY revision DESC LIMIT 50').all()},close(){db?.close()}};
}
