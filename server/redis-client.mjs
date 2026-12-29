// Shared transport for the gateway and independent deployment checks.
const fail=(status,message)=>Object.assign(Error(message),{status});
export function redisClient(env,fetcher=fetch){
 if(!env.SKILL_REDIS_URL||!env.SKILL_REDIS_TOKEN)throw fail(503,'账户积分服务尚未配置。');
 const url=new URL(env.SKILL_REDIS_URL);
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw fail(503,'积分服务地址无效。');
 return async (command,timeoutMs=10000)=>{
  const res=await fetcher(url,{method:'POST',headers:{Authorization:'Bearer '+env.SKILL_REDIS_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),signal:AbortSignal.timeout(timeoutMs)});
  const data=await res.json();if(!res.ok||data.error)throw fail(503,'账户积分服务暂时不可用。');return data.result;
 };
}
