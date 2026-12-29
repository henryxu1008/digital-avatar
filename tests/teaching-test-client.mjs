import {createHmac,randomUUID} from 'node:crypto';

// Shared by disposable teaching servers and the isolated TLS harness.
// Neither client accepts an external service address.
export function teachingTestClient({courseId,otherCourseId,origin,env,experiments=false,sessionHeaders}){
 const {SKILL_SESSION_ISSUER:issuer,SKILL_SESSION_AUDIENCE:audience,SKILL_SESSION_SECRET:secret}=env;
 function claims(sub){
  const admin=experiments&&sub==='A001';
  return {iss:issuer,aud:audience,sub,role:admin?'管理端':sub.startsWith('T')?'教师端':'学生端',
   ...(admin?{permissions:['experiments:manage','experiments:finalize']}:{}),
   courseIds:[courseId,otherCourseId],exp:Math.floor(Date.now()/1000)+3600};
 }
 function token(actor){
  const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const value=encode({alg:'HS256'})+'.'+encode(actor);
  return value+'.'+createHmac('sha256',secret).update(value).digest('base64url');
 }
 async function login(context,sub,overrides={}){
  const actor={...claims(sub),...overrides};
  await context.addCookies([{url:origin,name:'skill_session',value:token(actor),httpOnly:true,sameSite:'Strict'}]);
 }
 const requestAt=(base,origin,iss,redirect)=>async(sub,path,{body,key=randomUUID(),overrides={},headers={},binary=false,signal}={})=>{
  const actor={...claims(sub),iss,...overrides};
  const result=await fetch(base+'/api/teaching/v1'+path,{signal,redirect,
   method:body===undefined?'GET':'POST',
   headers:{origin,...(sessionHeaders?sessionHeaders(sub):{authorization:'Bearer '+token(actor)}),
    'x-teaching-actor':encodeURIComponent(JSON.stringify([actor.iss,actor.sub,actor.role])),
    ...(body===undefined?{}:{'content-type':'application/json','idempotency-key':key}),...headers},
   body:body===undefined?undefined:JSON.stringify(body),
  });
  const response={status:result.status,cache:result.headers.get('cache-control')};
  if(result.status===304)return {...response,headers:result.headers,data:null};
  if(binary&&result.ok)return {...response,headers:result.headers,data:Buffer.from(await result.arrayBuffer())};
  return {...response,data:await result.json()};
 };
 return {login,
  requestFor:(port,origin,iss)=>requestAt('http://127.0.0.1:'+port,origin,iss),
  httpsRequest:requestAt('https://127.0.0.1',origin,issuer,'error'),
  authorization:(sub,overrides={})=>'Bearer '+token({...claims(sub),...overrides})};
}
