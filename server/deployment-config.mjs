import {isAbsolute} from 'node:path';
import {isIP} from 'node:net';

// Deployment validation must not open a database, start a worker, or log the
// original values. The CLI and both process entry points use these parsers.
const validPort=value=>/^[1-9]\d{0,4}$/.test(value)&&Number(value)<=65535;
function port(value,fallback){
 if(!value)return fallback;
 if(!validPort(value))throw Error('PORT 必须为 1 至 65535 的端口号');
 return Number(value);
}
function url(value){
 try{
  if(value?.trim()===value&&!/[\s\\]/.test(value))return new URL(value);
 }catch{}
}
export function parseExecutionUrl(value){
 const u=url(value);
 if(!u||u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||
  u.username||u.password||u.pathname!=='/'||/[?#]/.test(value)||u.port==='0')
  throw Error('SKILL_EXECUTION_URL 必须为不含凭据、查询或片段的本机 HTTP 根地址');
 return u;
}
function postgresUrl(value){
 const u=url(value);
 if(!u||!['postgres:','postgresql:'].includes(u.protocol)||!(u.hostname||u.searchParams.get('host'))||
  u.pathname.length<2||value.includes('#'))return false;
 try{decodeURIComponent(value)}catch{return false}
 const p=u.searchParams.get('port')??u.port;
 return !p||validPort(p);
}

export function parseCreditAutomation(env){
 const token=env.CREDIT_AUTOMATION_TOKEN,file=env.CREDIT_AUTOMATION_STATE;
 if(!token&&!file)return null;
 if((token?.trim().length??0)<32||!file||!isAbsolute(file))
  throw Error('CREDIT_AUTOMATION_TOKEN 需要至少 32 字符，CREDIT_AUTOMATION_STATE 需要绝对文件路径');
 return {token,file};
}

export function parseWebConfig(env,buildMode){
 const errors=[];
 const host=env.HOST||'127.0.0.1';
 if(!isIP(host)&&!/^[A-Za-z0-9.-]+$/.test(host))errors.push('HOST 必须为监听地址或主机名');
 if(buildMode!==undefined&&!['demo','campus','remote'].includes(buildMode))errors.push('站点构建模式无效');
 for(const key of ['TEACHING_REQUIRED','STUDIO_BATCH_ENABLED']){
  if(env[key]!==undefined&&!['true','false'].includes(env[key]))errors.push(key+' 必须为 true 或 false');
 }
 const teachingRequired=env.TEACHING_REQUIRED!=='false';
 const enabled=env.STUDIO_BATCH_ENABLED==='true';
 if(!teachingRequired){
  if(buildMode!=='demo')errors.push('只有已标记的 demo 构建可设置 TEACHING_REQUIRED=false');
  if(env.TEACHING_DATABASE_URL||enabled)errors.push('TEACHING_REQUIRED=false 时不得配置 TEACHING_DATABASE_URL 或启用 STUDIO_BATCH_ENABLED');
 }else if(!postgresUrl(env.TEACHING_DATABASE_URL)){
  errors.push('TEACHING_DATABASE_URL 必须为含主机与数据库名的 PostgreSQL 连接地址');
 }
 const ids=key=>env[key]?.trim()?env[key].split(',').map(s=>s.trim()):[];
 const schema=ids('STUDIO_BATCH_SCHEMA_MODEL_IDS'),review=ids('STUDIO_BATCH_REVIEW_MODEL_IDS');
 if(schema.some(id=>!/^[1-9]\d*$/.test(id)||!Number.isSafeInteger(Number(id))))
  errors.push('STUDIO_BATCH_SCHEMA_MODEL_IDS 必须为逗号分隔的课程模型编号');
 if(review.length&&(!enabled||review.some(id=>!schema.includes(id))))
  errors.push('独立复核需要启用 Studio 后台生成，STUDIO_BATCH_REVIEW_MODEL_IDS 只能包含已启用结构化输出的课程模型编号');

 // Browsers send the normalized origin with no trailing slash. The skill
 // gateway compares this header literally against SKILL_ALLOWED_ORIGIN.
 for(const key of ['PLATFORM_ORIGIN','SKILL_ALLOWED_ORIGIN']){
  const u=url(env[key]);
  if(!u||u.protocol!=='https:'||u.origin!==env[key]||u.port==='0')
   errors.push(key+' 必须为规范的 HTTPS 来源，不含路径、尾斜线或参数');
 }
 if(env.PLATFORM_ORIGIN!==env.SKILL_ALLOWED_ORIGIN)errors.push('平台地址与技能服务允许来源必须一致');
 for(const key of ['SKILL_SESSION_ISSUER','SKILL_SESSION_AUDIENCE','SKILL_REDIS_TOKEN']){
  if(!env[key]?.trim())errors.push(key+' 未配置');
 }
 for(const key of ['SKILL_SESSION_SECRET','SKILL_CONFIG_ENCRYPTION_KEY']){
  if((env[key]?.trim().length??0)<32)errors.push(key+' 至少需要 32 字符随机密钥');
 }
 const redis=url(env.SKILL_REDIS_URL);
 if(!redis||redis.protocol!=='https:'||redis.username||redis.password||redis.port==='0'||redis.hash)
  errors.push('SKILL_REDIS_URL 必须为 HTTPS 地址，不含凭据或片段');
 try{parseCreditAutomation(env)}catch(e){errors.push(e.message)}
 let execution;
 try{execution=parseExecutionUrl(env.SKILL_EXECUTION_URL)}catch(e){errors.push(e.message)}
 if(errors.length)throw Error(errors.join('\n'));
 return {host,port:port(env.PORT,4310),publicOrigin:env.PLATFORM_ORIGIN,execution,teachingRequired};
}

export const validExecutionId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
export function executionCatalog({tokens,admins,images,browserImage}){
 if(!tokens||Array.isArray(tokens)||typeof tokens!=='object'||
  Object.entries(tokens).some(([id,t])=>!validExecutionId(id)||typeof t!=='string'||t.trim()!==t||t.length<32)||
  !Array.isArray(admins)||admins.some(id=>!validExecutionId(id)||!Object.hasOwn(tokens,id))||
  new Set(Object.values(tokens)).size!==Object.keys(tokens).length)
  throw Error('SKILL_EXECUTION_TOKENS 或 SKILL_EXECUTION_ADMINS 配置无效');
 const defaults={Python:'python:3.12-alpine','Node.js':'node:22-alpine',JavaScript:'node:22-alpine','无头浏览器':browserImage};
 if(!images||typeof images!=='object'||Array.isArray(images)||Object.keys(images).some(k=>!Object.hasOwn(defaults,k)||!Array.isArray(images[k])))
  throw Error('SKILL_EXECUTION_IMAGES 镜像清单无效');
 const catalog=new Map();
 for(const [name,base] of Object.entries(defaults)){
  const choices=images[name]??(base?[base]:[]);
  if(choices.some(x=>typeof x!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9./:_@-]{0,254}$/.test(x)))
   throw Error('SKILL_EXECUTION_IMAGES 或 SKILL_EXECUTION_BROWSER_IMAGE 镜像配置无效');
  if(choices.length)catalog.set(name,choices);
 }
 return catalog;
}
export function parseExecutionConfig(env){
 function json(key,fallback){
  try{return JSON.parse(env[key]||fallback)}catch{throw Error(key+' 必须为有效 JSON')}
 }
 const options={tokens:json('SKILL_EXECUTION_TOKENS','{}'),admins:json('SKILL_EXECUTION_ADMINS','[]'),
  images:json('SKILL_EXECUTION_IMAGES','{}'),browserImage:env.SKILL_EXECUTION_BROWSER_IMAGE||'',
  filename:env.SKILL_EXECUTION_DB||'./local-data/execution.sqlite'};
 executionCatalog(options);
 if(!Object.keys(options.tokens).length)throw Error('请配置 SKILL_EXECUTION_TOKENS');
 return {port:port(env.PORT,4315),options};
}
