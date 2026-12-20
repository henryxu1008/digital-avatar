const mode=process.argv[2]||'web',env=process.env,errors=[];
const required=(...keys)=>keys.forEach(k=>{if(!env[k]?.trim())errors.push(k+' 未配置')});
if(mode==='web'){
 required('PLATFORM_ORIGIN','SKILL_ALLOWED_ORIGIN','SKILL_SESSION_SECRET','SKILL_SESSION_ISSUER','SKILL_SESSION_AUDIENCE',
  'SKILL_CONFIG_ENCRYPTION_KEY','SKILL_REDIS_URL','SKILL_REDIS_TOKEN','SKILL_EXECUTION_URL');
 for(const key of ['PLATFORM_ORIGIN','SKILL_ALLOWED_ORIGIN','SKILL_REDIS_URL']){
  try{const u=new URL(env[key]);if(u.protocol!=='https:'||u.username||u.password)throw Error()}catch{errors.push(key+' 必须为 HTTPS 地址')}
 }
 if(env.PLATFORM_ORIGIN!==env.SKILL_ALLOWED_ORIGIN)errors.push('平台地址与技能服务允许来源必须一致');
 for(const key of ['SKILL_SESSION_SECRET','SKILL_CONFIG_ENCRYPTION_KEY'])if((env[key]?.length||0)<32)errors.push(key+' 至少需要 32 字符随机密钥');
 try{const u=new URL(env.SKILL_EXECUTION_URL);if(u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/'||u.username||u.password)throw Error()}catch{errors.push('SKILL_EXECUTION_URL 必须为本机 HTTP 根地址')}
}else if(mode==='execution'){
 required('SKILL_EXECUTION_TOKENS');
 try{const tokens=JSON.parse(env.SKILL_EXECUTION_TOKENS);if(!tokens||Array.isArray(tokens)||!Object.keys(tokens).length||
  Object.entries(tokens).some(([id,t])=>!/^[-A-Za-z0-9_]{1,100}$/.test(id)||typeof t!=='string'||t.length<32))throw Error()}catch{errors.push('执行令牌配置无效')}
}else errors.push('参数应为 web 或 execution');
if(errors.length){console.error(errors.join('\n'));process.exitCode=1}else console.log(mode+' 配置格式检查通过，仍需进行实际登录和调用验证。');
