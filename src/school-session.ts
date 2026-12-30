// A document is bound to one server session. Never let a pending form,
// an AI retry or an attachment adopt a different tab's replacement cookie.
export class SchoolSession{
 private tag='';
 private expiresAt=0;
 private lifetime=new AbortController();
 private reads=new AbortController();
 private suspended=false;
 private origin:string;
 private send:typeof fetch;
 onRejected?:()=>void;
 constructor(origin:string,send:typeof fetch){
  this.origin=origin;
  this.send=send.bind(globalThis);
 }
 get active(){return !!this.tag&&!this.lifetime.signal.aborted}
 get expires(){return this.expiresAt}
 // Hiding a view does not stop a delayed authorization response from
 // starting a local download. Retire just the protected reads while the
 // campus session and teaching identity are checked. Keep writes bound to
 // their original session until that session is actually retired.
 guardRead(signal:AbortSignal){
  return AbortSignal.any([signal,this.lifetime.signal,this.reads.signal]);
 }
 invalidateReads(){this.reads.abort()}
 confirmReads(){if(this.active&&this.reads.signal.aborted)this.reads=new AbortController()}
 // A temporary outage cancels work already in flight. Keep the binding, so
 // only a fresh check of the same session can start a new request lifetime.
 suspend(){
  if(!this.active)return;
  this.suspended=true;
  this.lifetime.abort();
 }
 private retire(){this.suspended=false;if(this.tag)this.lifetime.abort()}
 private reject(){
  if(!this.active)return;
  this.retire();
  this.onRejected?.();
 }
 async check(signal:AbortSignal){
  const response=await this.send('/api/school/session',{credentials:'same-origin',redirect:'error',
   cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
  if(response.status!==200)throw Error('校园身份服务暂不可用');
  const data=await response.json();
  signal.throwIfAborted();
  if(data?.authenticated===false){this.retire();return 'anonymous'}
  if(data?.authenticated!==true||typeof data.sessionTag!=='string'||!data.sessionTag||
   !Number.isSafeInteger(data.expiresAt))throw Error('校园身份响应无效');
  if(data.expiresAt*1000<=Date.now()){this.retire();return 'anonymous'}
  if(this.tag&&this.tag!==data.sessionTag){this.retire();return 'changed'}
  if(this.suspended){this.suspended=false;this.lifetime=new AbortController()}
  if(this.lifetime.signal.aborted)return 'anonymous';
  this.tag=data.sessionTag;
  this.expiresAt=data.expiresAt*1000;
  return 'active';
 }
 async request(input:string|URL,options:RequestInit={}){
  const url=new URL(input,this.origin);
  if(url.origin!==this.origin||!url.pathname.startsWith('/api/'))throw Error('校园请求必须发送至本站');
  if(this.expiresAt<=Date.now())this.reject();
  if(!this.active)throw Error('请重新登录');
  const headers=new Headers(options.headers);
  headers.set('X-School-Session',this.tag);
  const life=this.lifetime.signal;
  const signal=options.signal?AbortSignal.any([options.signal,life]):life;
  signal.throwIfAborted();
  const response=await this.send(url,{...options,credentials:'same-origin',cache:'no-store',redirect:'error',headers,signal});
  signal.throwIfAborted();
  if(response.status===401)this.reject();
  return response;
 }
 async changes(signal:AbortSignal){
  const response=await this.request('/api/school/changes',{
   headers:{Accept:'application/json'},signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])
  });
  if(response.status===204)return 'heartbeat';
  if(response.status!==200)return 'unavailable';
  const data=await response.json();
  signal.throwIfAborted();
  return data?.changed===true?'changed':'unavailable';
 }
 async logout(all:boolean){
  if(!this.tag)throw Error('请重新登录');
  this.retire();
  const response=await this.send(all?'/api/school/logout-all':'/api/school/logout',{
   method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
   signal:AbortSignal.timeout(12000),headers:{'X-School-Session':this.tag},
  });
  if(response.status!==204&&response.status!==401)throw Error('退出请求未确认');
  return response.status===204;
 }
}

export const schoolSession=typeof document!=='undefined'&&document.querySelector?.('meta[name="school-login"][content="oidc"]')?
 new SchoolSession(location.origin,fetch):null;
export const schoolFetch=(url:string|URL,options:RequestInit)=>
 schoolSession?schoolSession.request(url,options):fetch(url,options);

export function schoolLoginNotice(search:string){
 const callback=new URLSearchParams(search).get('schoolError');
 return callback==='denied'?'学校未授予教学访问权限，请核对登录账号或联系学校管理员。':
  callback==='unavailable'?'学校登录服务暂时不可用，请稍后重试。':'';
}
export function schoolLoginPath(location:Pick<Location,'pathname'|'search'>){
 const path=location.pathname,query=new URLSearchParams(location.search);
 if(query.has('market')||/^\/visitor(?:\/|$)/.test(path))return '/api/school/login?'+new URLSearchParams({returnTo:'/?market=1'});
 const keep=new URLSearchParams();
 const teaching=query.get('teaching'),course=query.get('course');
 if(teaching==='remote'||teaching==='campus')keep.set('teaching',teaching);
 if(course&&/^[1-9]\d{0,9}$/.test(course))keep.set('course',course);
 if(query.get('view')==='new-assignment')keep.set('view','new-assignment');
 for(const key of ['service','version']){
  const part=query.get(key);
  if(part&&/^[a-z0-9-]{1,48}$/.test(part))keep.set(key,part);
 }
 const returnTo=/^\/(?!\/)[a-zA-Z0-9/_-]*$/.test(path)?path+(keep.size?'?'+keep:''):'/';
 return '/api/school/login?'+new URLSearchParams({returnTo});
}
