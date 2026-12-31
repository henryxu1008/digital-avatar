import {createHash} from 'node:crypto';
import {parse,serialize} from 'cookie';
import * as oidc from 'openid-client';
import {schoolLoginConfig} from './deployment-config.mjs';
import {createSchoolSession,readSchoolSession,endSchoolSession,purgeSchoolSessions,schoolSessionsReady} from './teaching/school-sessions.ts';
import {inSchoolRequest} from './school-request.mjs';
import {schoolChanges} from './school-changes.mjs';

const flowPrefix='__Host-school-flow-',sessionCookie='__Host-school-session';
const lifetime=300;
const digest=value=>createHash('sha256').update(value).digest('base64url');
const sessionTag=id=>digest('school-page:'+id);
const flowName=state=>flowPrefix+digest(state);
const cookie=(name,value,maxAge)=>serialize(name,value,{path:'/',secure:true,httpOnly:true,sameSite:'lax',maxAge});
const unavailable=()=>Object.assign(Error('学校登录服务暂不可用，请稍后重试。'),{status:503});
const unauthorized=()=>Object.assign(Error('请重新登录学校账号。'),{status:401});
const forbidden=()=>Object.assign(Error('学校请求来源不匹配。'),{status:403});

function redirect(res,location,cookies=[]){
 res.writeHead(303,{Location:location,'Set-Cookie':cookies});
 res.end();
}

// Keep only known routes, including the independent market console. Never
// forward callback parameters or arbitrary URLs on a successful sign-in.
export function schoolReturnPath(value,origin){
 if(!value||!/^\/(?!\/)/.test(value)||value.length>2048)return '/';
 try{
  const url=new URL(value,origin);
  if(url.origin!==origin||!/^\/(?:(?:teacher|student|admin)(?:\/[a-z0-9-]+)?|admin\/|teaching(?:\/courses\/[1-9]\d*(?:\/[a-z-]+)?)?\/?)?$/.test(url.pathname))return '/';
  const safe=new URLSearchParams();
  if(url.pathname==='/'&&url.searchParams.get('market')==='1')safe.set('market','1');
  for(const key of ['course','view','teaching','service','version']){
   const arg=url.searchParams.get(key);
   if(arg&&/^[a-z0-9-]{1,48}$/.test(arg))safe.set(key,arg);
  }
  return url.pathname+(safe.size?'?'+safe:'');
 }catch{return '/'}
}

async function discover(school){
 const config=await oidc.discovery(new URL(school.issuer),school.id,
  {id_token_signed_response_alg:'RS256'},oidc.ClientSecretBasic(school.secret),{
   execute:[oidc.enableNonRepudiationChecks],timeout:4,
   [oidc.customFetch]:(url,options)=>fetch(url,{...options,redirect:'error'})
  });
 const metadata=config.serverMetadata();
 if(metadata.issuer!==school.issuer||!metadata.supportsPKCE('S256')||
    !metadata.response_types_supported?.includes('code')||
    !metadata.id_token_signing_alg_values_supported?.includes('RS256')||
    metadata.token_endpoint_auth_methods_supported&&!metadata.token_endpoint_auth_methods_supported.includes('client_secret_basic'))
  throw unavailable();
 for(const address of [metadata.authorization_endpoint,metadata.token_endpoint,metadata.jwks_uri]){
  const url=new URL(address);
  if(url.protocol!=='https:'||url.hash||url.username||url.password)throw unavailable();
 }
 return config;
}

export function schoolLogin(env,redis,pool){
 const school=schoolLoginConfig(env);
 if(!school)return;
 const iss=env.SKILL_SESSION_ISSUER,origin=env.PLATFORM_ORIGIN;
 const scope=digest(JSON.stringify([iss,school.issuer,school.id,origin]));
 const key=(browser,state)=>'school:oidc:'+scope+':'+digest(JSON.stringify([browser,state]));
 let cached,refresh,until=0;
 async function provider(){
  if(cached&&Date.now()<until)return cached;
  return refresh??=discover(school).then(value=>{
   cached=value;
   until=Date.now()+60000;
   return value;
  }).catch(()=>{throw unavailable()}).finally(()=>{refresh=undefined});
 }
 async function ready(){
  try{
   const [,ok]=await Promise.all([provider(),pool().then(db=>schoolSessionsReady(db,iss))]);
   return ok;
  }catch{return false}
 }
 async function begin(res,url,flows){
  const config=await provider();
  const browser=oidc.randomNonce(),state=oidc.randomState(),nonce=oidc.randomNonce();
  const verifier=oidc.randomPKCECodeVerifier();
  const target=schoolReturnPath(url.searchParams.get('returnTo'),origin);
  const location=oidc.buildAuthorizationUrl(config,{
   response_type:'code',redirect_uri:school.callback,scope:'openid',state,nonce,
   code_challenge:await oidc.calculatePKCECodeChallenge(verifier),code_challenge_method:'S256'
  });
  const result=await redis(['SET',key(browser,state),JSON.stringify({nonce,verifier,target}),'EX',lifetime,'NX']);
  if(result!=='OK')throw unavailable();
  // Avoid making two simultaneous school redirects invalidate each other.
  // Bound the number of five-minute cookies on a shared browser.
  redirect(res,location.href,[...flows.slice(0,-3).map(name=>cookie(name,'',0)),cookie(flowName(state),browser,lifetime)]);
 }
 async function callback(res,url,cookies,prior){
  const state=url.searchParams.get('state');
  const browser=state&&cookies[flowName(state)];
  const done=browser?[cookie(flowName(state),'',0)]:[];
  let reason='denied';
  try{
   if(!browser||!state||url.searchParams.getAll('state').length!==1)throw unauthorized();
   // The browser cookie and state must both match. Consume before the
   // exchange so another worker cannot redeem this authorization response.
   const raw=await redis(['GETDEL',key(browser,state)]);
   if(!raw)throw unauthorized();
   const {nonce,verifier,target}=JSON.parse(raw);
   const result=await oidc.authorizationCodeGrant(await provider(),url,{
    pkceCodeVerifier:verifier,expectedNonce:nonce,expectedState:state,idTokenExpected:true
   });
   const db=await pool();
   // No OAuth tokens, identity claims, or account permissions go in the cookie.
   const {sessionId}=await createSchoolSession(db,iss,result.claims().sub,school.seconds);
   if(prior)await endSchoolSession(db,iss,prior);
   redirect(res,target,[...done,cookie(sessionCookie,sessionId,school.seconds)]);
   return;
  }catch(error){
   if(![401,403].includes(error.status)&&!String(error.code||'').startsWith('OAUTH_'))
    reason='unavailable';
  }
  redirect(res,'/?schoolError='+reason,done);
 }
 const stream=schoolChanges();
 let cleanupAfter=0;
 async function handle(req,res,url,json,dispatch){
  const path=url.pathname;
  const cookies=parse(req.headers.cookie??'');
  const id=cookies[sessionCookie];
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  if(url.origin!==origin||req.headers.origin&&req.headers.origin!==origin)throw forbidden();
  if(req.method!=='GET'&&req.method!=='HEAD'&&req.headers.origin!==origin)throw forbidden();
  const login=path==='/api/school/login',complete=path==='/api/school/callback',probe=path==='/api/school/session';
  const all=path==='/api/school/logout-all',logout=all||path==='/api/school/logout';
  const changes=path==='/api/school/changes';
  if(path.startsWith('/api/school/')){
   if(!login&&!complete&&!probe&&!logout&&!changes)return json(res,404,{error:'接口不存在'});
   if(req.method!==(logout?'POST':'GET'))return json(res,405,{error:'请求方式无效'});
  }
  const flows=Object.keys(cookies).filter(name=>name.startsWith(flowPrefix)&&/^[a-zA-Z0-9_-]{43}$/.test(name.slice(flowPrefix.length)));
  if(complete)return callback(res,url,cookies,id);
  if(login){
   try{return await begin(res,url,flows)}
   catch{return redirect(res,'/?schoolError=unavailable')}
  }
  if(!probe&&(!id||req.headers['x-school-session']!==sessionTag(id)))throw unauthorized();
  if(req.headers.authorization)throw unauthorized();
  let db,actor;
  try{
   if(!id)throw unauthorized();
   db=await pool();
   if(changes){
    const changed=await stream.wait(db,res,id,()=>readSchoolSession(db,iss,id));
    if(res.destroyed)return;
    if(changed)return json(res,200,{changed:true});
    res.writeHead(204);
    return res.end();
   }
   actor=await readSchoolSession(db,iss,id);
  }catch(error){
   if(error.status!==401)throw unavailable();
   if(!probe)throw unauthorized();
   return json(res,200,{authenticated:false});
  }
  if(probe)return json(res,200,{authenticated:true,sessionTag:sessionTag(id),expiresAt:actor.exp});
  if(logout){
   try{await endSchoolSession(db,iss,id,all)}catch{throw unavailable()}
   res.writeHead(204,{'Set-Cookie':[cookie(sessionCookie,'',0),...flows.map(name=>cookie(name,'',0))]});
   return res.end();
  }
  if(Date.now()>=cleanupAfter){
   cleanupAfter=Date.now()+3600000;
   void purgeSchoolSessions(db,iss).catch(()=>console.error('School session cleanup unavailable'));
  }
  return inSchoolRequest(env,actor,dispatch);
 }
 return {handle,ready,close:stream.close};
}
