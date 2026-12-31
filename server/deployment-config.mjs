import {isAbsolute,resolve} from 'node:path';
import {isIP} from 'node:net';
import {createHash} from 'node:crypto';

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

// Use the same connection policy before opening any privileged endpoint.
// Legacy non-labelled web sites may use a separately managed transport.
export function operatorDatabase(raw,requireTLS=true){
 const u=url(raw);
 if(!postgresUrl(raw)||!u.username||!u.password||!u.hostname||
    new Set(u.searchParams.keys()).size!==u.searchParams.size||
    [...u.searchParams.keys()].some(k=>!['sslmode','sslrootcert','sslcert','sslkey'].includes(k)))
  throw Error('试点 PostgreSQL 需要显式独立数据库账号和口令，仅允许单值 TLS 连接选项');
 if(requireTLS&&!['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.searchParams.get('sslmode')!=='verify-full')
  throw Error('单校验收需要校验远程 PostgreSQL 服务器身份');
 return u;
}

export function parseCreditAutomation(env){
 const token=env.CREDIT_AUTOMATION_TOKEN,file=env.CREDIT_AUTOMATION_STATE;
 if(!token&&!file)return null;
 if((token?.trim().length??0)<32||!file||!isAbsolute(file))
  throw Error('CREDIT_AUTOMATION_TOKEN 需要至少 32 字符，CREDIT_AUTOMATION_STATE 需要绝对文件路径');
 return {token,file};
}

// The OIDC issuer identifies the identity provider. The teaching issuer
// continues to identify the school's own accounts and course memberships.
export function schoolLoginConfig(env){
 const {SCHOOL_OIDC_ISSUER:issuer,SCHOOL_OIDC_CLIENT_ID:id,SCHOOL_OIDC_CLIENT_SECRET:secret,
  SCHOOL_SESSION_TTL_SECONDS:ttl}=env;
 if(!issuer&&!id&&!secret&&!ttl)return;
 const parameters=schoolLoginParameters(env);
 if(!secret||secret.length<32||secret.length>4096||secret!==secret.trim())
  throw Error('请配置完整的 SCHOOL_OIDC_CLIENT_ID 和独立的 SCHOOL_OIDC_CLIENT_SECRET');
 return {...parameters,secret};
}
export function schoolLoginParameters(env){
 const {SCHOOL_OIDC_ISSUER:issuer,SCHOOL_OIDC_CLIENT_ID:id,SCHOOL_SESSION_TTL_SECONDS:ttl}=env;
 if(env.PILOT_ISOLATION!=='true')throw Error('学校登录需要启用 PILOT_ISOLATION');
 const site=url(issuer);
 if(!site||site.protocol!=='https:'||site.port==='0'||site.username||site.password||site.search||site.hash||
  issuer.includes('?')||issuer.includes('#')||site.href!==issuer&&site.origin!==issuer||
  issuer.length>1024||issuer.includes('/.well-known/'))
  throw Error('SCHOOL_OIDC_ISSUER 须为校方登记的规范 HTTPS 签发地址');
 if(!id||!/^[!-~]{1,256}$/.test(id))
  throw Error('请配置完整的 SCHOOL_OIDC_CLIENT_ID 和独立的 SCHOOL_OIDC_CLIENT_SECRET');
 if(ttl&&(!/^[1-9]\d{0,4}$/.test(ttl)||Number(ttl)>86400))throw Error('SCHOOL_SESSION_TTL_SECONDS 需要 1 至 86400 秒');
 return {issuer,id,seconds:Number(ttl||28800),callback:env.PLATFORM_ORIGIN+'/api/school/callback'};
}

export const pilotFiles=['MEMORY_DB','VOICE_DB','PAYMENT_DB','SERVICE_SHARING_DB','CONTENT_SAFETY_DB','CONTENT_PUBLICATION_DB'];
// The monitor and named database operators must validate the same site
// coordinates as the services, without receiving their binding secret.
export function pilotCoordinates(env){
 const {PILOT_SCHOOL_ID:schoolId,SKILL_SESSION_ISSUER:issuer,PLATFORM_ORIGIN:origin}=env;
 const projectId=env.PILOT_OPENAI_PROJECT_ID||'';
 if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(schoolId||''))throw Error('PILOT_SCHOOL_ID 必须是稳定的学校编号');
 const site=url(origin);
 if(!site||site.protocol!=='https:'||origin!==site.origin||site.port==='0')throw Error('PLATFORM_ORIGIN 必须为规范的 HTTPS 来源');
 if(!issuer||/[\s\x00-\x1f]/.test(issuer)||issuer.length>512)throw Error('SKILL_SESSION_ISSUER 必须为独立学校签发方');
 if(projectId&&!/^proj_[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(projectId))throw Error('PILOT_OPENAI_PROJECT_ID 必须为 proj_ 开头的项目编号');
 return {schoolId,issuer,origin,projectId};
}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function pilotReleaseTag({schoolId,binding,release,configVersion,target,environment}){
 return digest({schoolId,binding,release,configVersion,target,environment});
}
// Release labels are intentionally separate from the persistent store
// binding. Upgrading the application must not require rebinding any store.
export function pilotRelease(env){
 const {PILOT_RELEASE:release,PILOT_TARGET:target,PILOT_CONFIG_VERSION:configVersion,PILOT_ENVIRONMENT:environment}=env;
 const {PILOT_DELIVERY_ID:deliveryId,PILOT_ENDS_AT:endsAt}=env;
 if([release,target,configVersion,environment,deliveryId,endsAt].every(v=>v===undefined))return;
 if((deliveryId!==undefined||endsAt!==undefined)&&(!deliveryId||!Number.isFinite(Date.parse(endsAt))||
    new Date(endsAt).toISOString()!==endsAt))throw Error('单校交付需要与清单一致的 UTC 截止时间');
 if(deliveryId!==undefined&&!/^[a-f0-9]{64}$/.test(deliveryId))throw Error('单校交付清单摘要无效');
 if(env.PILOT_ISOLATION!=='true'||!/^[0-9a-f]{40}$/.test(release||'')||
    ![configVersion,target].every(v=>/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(v||''))||
    !['simulation','target'].includes(environment))throw Error('单校验收需要完整的版本、目标和环境标记');
 const site=pilotCoordinates(env);
 const scope={schoolId:site.schoolId,binding:digest(site),release,configVersion,target,environment};
 return {scope,tag:pilotReleaseTag(scope),...(deliveryId?{deliveryId,endsAt}:{})};
}
export function pilotExpired(release,now=Date.now()){
 return !!release?.endsAt&&now>=Date.parse(release.endsAt);
}
// The school delivery reviewed here never authorizes new model dispatches.
// A budget change alone must not change the approved feature set.
export const restrictedDelivery=env=>env.PILOT_DELIVERY_ID!==undefined;
export function matchesPilotRelease(headers,release){
 return headers.get('x-pilot-release')===(release?.tag??null)&&
  headers.get('x-pilot-ends-at')===(release?.endsAt??null)&&
  headers.get('x-pilot-delivery')===(release?.deliveryId??null);
}
export function pilotIdentity(env,{service=false}={}){
 pilotRelease(env);
 const enabled=env.PILOT_ISOLATION;
 if(enabled!==undefined&&!['true','false'].includes(enabled))throw Error('PILOT_ISOLATION 必须为 true 或 false');
 if(enabled!=='true'){
  if(env.PILOT_SCHOOL_ID||env.PILOT_OPENAI_PROJECT_ID||env.PILOT_BINDING_KEY)throw Error('试点参数需要明确启用 PILOT_ISOLATION=true');
  return null;
 }
 if(service&&env.OPENAI_ADMIN_KEY)throw Error('试点服务禁止配置 OPENAI_ADMIN_KEY');
 const coordinates=pilotCoordinates(env);
 if((env.PILOT_BINDING_KEY?.trim().length??0)<32||env.PILOT_BINDING_KEY!==env.PILOT_BINDING_KEY.trim())
  throw Error('PILOT_BINDING_KEY 至少需要 32 字符随机密钥');
 return coordinates;
}
function pilotProcess(env,secrets){
 const unique=new Set();
 for(const secret of [env.PILOT_BINDING_KEY,...secrets]){
  if(!secret||secret!==secret.trim()||secret.length<32||unique.has(secret))
   throw Error('试点各用途凭据必须独立，至少 32 字符，且不能含首尾空白');
  unique.add(secret);
 }
}

// Budget only the shared teaching HTTP pool. Journal, metering and
// consumer limits are accounted for separately per process.
export function teachingWebPoolMax(env){
 const value=env.TEACHING_WEB_POOL_MAX??'10';
 if(typeof value!=='string'||!/^(?:[1-9]|[12]\d|3[0-2])$/.test(value))
  throw Error('TEACHING_WEB_POOL_MAX 必须是 1 到 32 的整数');
 return Number(value);
}

// Dispatch is a policy switch, independent of which process owns delivery.
export function conversationOptions(env){
 const mode=env.TEACHING_CONVERSATION_MODE??'integrated';
 const slots=env.TEACHING_CONVERSATION_CONCURRENCY??'1';
 if(!['integrated','external'].includes(mode))throw Error('TEACHING_CONVERSATION_MODE 必须为 integrated 或 external');
 if(typeof slots!=='string'||!/^[1-8]$/.test(slots))throw Error('TEACHING_CONVERSATION_CONCURRENCY 必须是 1 到 8 的整数');
 if(env.TEACHING_CONVERSATION_DISPATCH!==undefined&&!['true','false'].includes(env.TEACHING_CONVERSATION_DISPATCH))
  throw Error('TEACHING_CONVERSATION_DISPATCH 必须为 true 或 false');
 if(mode==='external'&&(env.TEACHING_REQUIRED==='false'||!env.TEACHING_DATABASE_URL||restrictedDelivery(env)))
  throw Error('TEACHING_CONVERSATION_MODE 外置消费需要可运行会话的非受限教学后端');
 return {external:mode==='external',concurrency:Number(slots)};
}

export function sharedState(env){
 const mode=env.PLATFORM_SHARED_STATE??'local';
 if(!['postgres','local'].includes(mode))throw Error('PLATFORM_SHARED_STATE 必须为 local 或 postgres');
 if(mode==='local')return false;
 if(!env.TEACHING_DATABASE_URL||!env.SKILL_SESSION_ISSUER||env.TEACHING_REQUIRED==='false')
  throw Error('共享状态需要教学数据库和站点签发者');
 if(env.PAYMENT_DB||env.PAYMENT_STORE==='sqlite')throw Error('共享状态不能使用本机支付库。请先完成订单核账和迁移。');
 if(env.MEMORY_DB||env.VOICE_DB)throw Error('共享状态不能同时使用本机记忆库或声音库。请先核对旧库。');
 if(env.SERVICE_SHARING_DB||env.CONTENT_PUBLICATION_DB||env.CONTENT_SAFETY_DB)
  throw Error('共享状态不能同时使用本机分享、审核和社区库。旧库只允许由迁移命令读取。');
 return true;
}

export function parseWebConfig(env,buildMode){
 const errors=[];
 const host=env.HOST||'127.0.0.1';
 if(!isIP(host)&&!/^[A-Za-z0-9.-]+$/.test(host))errors.push('HOST 必须为监听地址或主机名');
 if(buildMode!==undefined&&!['demo','campus','remote'].includes(buildMode))errors.push('站点构建模式无效');
 for(const key of ['TEACHING_REQUIRED','STUDIO_BATCH_ENABLED','MARKET_ENABLED','MARKET_PAUSED','MARKET_SETTLEMENT_ENABLED']){
  if(env[key]!==undefined&&!['true','false'].includes(env[key]))errors.push(key+' 必须为 true 或 false');
 }
 const teachingRequired=env.TEACHING_REQUIRED!=='false';
 try{sharedState(env)}catch(error){errors.push(error.message)}
 if(env.PAYMENT_STORE&&!['postgres','sqlite'].includes(env.PAYMENT_STORE))errors.push('PAYMENT_STORE 必须为 postgres 或 sqlite');
 if(env.PAYMENT_STORE==='postgres'&&(env.PLATFORM_SHARED_STATE!=='postgres'||env.MARKET_ENABLED!=='true'))
  errors.push('共享支付需要启用共享状态与统一市场。');
 if(env.TEACHING_LOCAL_STREAM_MODELS&&!/^[1-9]\d*(,[1-9]\d*)*$/.test(env.TEACHING_LOCAL_STREAM_MODELS))
  errors.push('TEACHING_LOCAL_STREAM_MODELS 仅接受逗号分隔的正整数编号');
 try{teachingWebPoolMax(env)}catch(error){errors.push(error.message)}
 try{conversationOptions(env)}catch(error){errors.push(error.message)}
 if(restrictedDelivery(env)&&env.MARKET_SETTLEMENT_ENABLED==='true')errors.push('受限试点禁止绩效结算。');
 if(env.MARKET_SETTLEMENT_ENABLED==='true'&&env.MARKET_ENABLED!=='true')errors.push('绩效结算需要启用统一服务市场。');
 if(env.MARKET_PAUSED==='true'&&env.MARKET_ENABLED!=='true')errors.push('暂停市场须保留 MARKET_ENABLED=true 以便撤权。');
 if(env.MARKET_ENABLED==='true'){
  if(!teachingRequired)errors.push('统一服务市场需要启用教学后端。');
  if(env.MARKET_COMMISSION_RATE!==undefined&&(!/^\d{1,3}(?:\.\d{1,2})?$/.test(env.MARKET_COMMISSION_RATE)||Number(env.MARKET_COMMISSION_RATE)>100))
   errors.push('MARKET_COMMISSION_RATE 须为 0 到 100 的百分数，最多两位小数。');
 }
 const enabled=env.STUDIO_BATCH_ENABLED==='true';
 if(!teachingRequired){
  if(buildMode!=='demo')errors.push('只有已标记的 demo 构建可设置 TEACHING_REQUIRED=false');
  if(env.TEACHING_DATABASE_URL||enabled)errors.push('TEACHING_REQUIRED=false 时不得配置 TEACHING_DATABASE_URL 或启用 STUDIO_BATCH_ENABLED');
 }else if(!postgresUrl(env.TEACHING_DATABASE_URL)){
  errors.push('TEACHING_DATABASE_URL 必须为含主机与数据库名的 PostgreSQL 连接地址');
 }
 const ids=key=>env[key]?.trim()?env[key].split(',').map(s=>s.trim()):[];
 const schema=ids('STUDIO_BATCH_SCHEMA_MODEL_IDS'),review=ids('STUDIO_BATCH_REVIEW_MODEL_IDS');
 const documents=ids('STUDIO_DOCUMENT_SCHEMA_MODEL_IDS');
 for(const [key,values] of [['STUDIO_BATCH_SCHEMA_MODEL_IDS',schema],['STUDIO_DOCUMENT_SCHEMA_MODEL_IDS',documents]]){
  if(values.some(id=>!/^[1-9]\d*$/.test(id)||!Number.isSafeInteger(Number(id))))
   errors.push(key+' 必须为逗号分隔的课程模型编号');
 }
 if(documents.length&&!enabled)errors.push('STUDIO_DOCUMENT_SCHEMA_MODEL_IDS 需要启用 Studio 后台生成');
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
 const school=schoolLoginConfig(env);
 if(pilotIdentity(env,{service:true})){
  if(!teachingRequired||!['campus','remote'].includes(buildMode))throw Error('试点必须使用校园或远程教学构建');
  const release=pilotRelease(env);
  if(release&&!school)throw Error('单校验收需要学校 OIDC 登录');
  if(restrictedDelivery(env)&&(enabled||schema.length))
   throw Error('受限试点禁止启用 Studio 后台生成或配置批量模型');
  const database=operatorDatabase(env.TEACHING_DATABASE_URL,!!release);
  if(redis.search)throw Error('试点 SKILL_REDIS_URL 不得携带查询参数');
  for(const key of ['OTP_ALLOWED_ORIGINS','GRSAI_ALLOWED_ORIGINS'])
   if(env[key]&&env[key]!==env.PLATFORM_ORIGIN)throw Error(key+' 只能指向本校站点');
  if((env.UPSTASH_REDIS_REST_URL||env.UPSTASH_REDIS_REST_TOKEN)&&
   (env.UPSTASH_REDIS_REST_URL!==env.SKILL_REDIS_URL||!env.UPSTASH_REDIS_REST_TOKEN))
   throw Error('试点验证码限流必须使用本校已绑定的 Redis 地址和访问凭据');
  pilotProcess(env,[env.SKILL_SESSION_SECRET,env.SKILL_CONFIG_ENCRYPTION_KEY,env.SKILL_REDIS_TOKEN,
   ...(school?[school.secret]:[]),
   ...(env.MARKET_ENABLED==='true'&&env.MARKET_VISITOR_SECRET?[env.MARKET_VISITOR_SECRET]:[]),
   ...(env.SERVICE_SHARING_DB||env.PLATFORM_SHARED_STATE==='postgres'&&env.SERVICE_SHARING_ENCRYPTION_KEY?[env.SERVICE_SHARING_ENCRYPTION_KEY]:[])]);
  if([env.SKILL_SESSION_SECRET,env.SKILL_CONFIG_ENCRYPTION_KEY,env.SKILL_REDIS_TOKEN,env.PILOT_BINDING_KEY,school?.secret].includes(decodeURIComponent(database.password)))
   throw Error('试点数据库口令不得与平台凭据复用');
  if(env.CREDIT_AUTOMATION_STATE)throw Error('试点尚不支持未绑定学校的 CREDIT_AUTOMATION_STATE');
  const paths=pilotFiles.map(key=>env[key]).filter(Boolean);
  if(paths.some(path=>!isAbsolute(path))||new Set(paths.map(path=>resolve(path))).size!==paths.length)
   throw Error('试点 SQLite 必须使用独立的绝对路径');
 }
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
 const pilot=pilotIdentity(env,{service:true});
 if(pilot){
  pilotProcess(env,Object.values(options.tokens));
  if(!isAbsolute(options.filename))throw Error('试点 SKILL_EXECUTION_DB 必须为独立绝对路径');
  options.pilot={...pilot,key:env.PILOT_BINDING_KEY};
  const release=pilotRelease(env);
  if(release)options.releaseTag=release.tag;
  if(release?.deliveryId)Object.assign(options,{deliveryId:release.deliveryId,endsAt:release.endsAt});
 }
 return {port:port(env.PORT,4315),options};
}
