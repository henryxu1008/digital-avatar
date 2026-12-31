import {parseExecutionUrl} from './deployment-config.mjs';
import {request as httpRequest} from 'node:http';
import {createHash} from 'node:crypto';
// Secret provisioning is an operator step, never import an unverified local owner automatically.
// The worker is a single site's loopback service. Do not forward cookies, the campus bearer,
// arbitrary paths, user-supplied headers, or a caller-selected host/port.
export function schoolExecutionChannel({endpoint,issuer,site,relay,bindings,origin,verified,fetcher=localRequest}){
 if(!endpoint||!issuer||!site||typeof relay!=='string'||!/^[0-9a-f]{64}$/.test(relay)||typeof verified!=='function'||!bindings)return;
 const base=parseExecutionUrl(String(endpoint));let entries;
 try{entries=JSON.parse(bindings)}catch{throw Error('Invalid school execution bindings')}
 if(!Array.isArray(entries)||!entries.length)throw Error('Invalid school execution bindings');
 const owners=new Map(),secrets=new Set();
 for(const b of entries){
  if(!b||b.issuer!==issuer||!['教师端','学生端','管理端'].includes(b.role)||!/^[-a-zA-Z0-9_]{1,100}$/.test(b.subject)||
   typeof b.token!=='string'||!/^[-a-zA-Z0-9_.~]{24,512}$/.test(b.token)||owners.has(b.subject)||secrets.has(b.token))
   throw Error('Invalid school execution binding');
  owners.set(b.subject,b);secrets.add(b.token);
 }
 const version=createHash('sha256').update(JSON.stringify([site,issuer,base.href])).digest('hex');
 const accepts=actor=>actor.iss===issuer&&owners.get(actor.sub)?.role===actor.role;
 return {id:version,accepts,async request(actor,path,method,body,key){
  const binding=owners.get(actor.sub);
  if(!binding||actor.iss!==issuer||actor.role!==binding.role)return new Response(null,{status:403});
  if(!await verified())return new Response(null,{status:503});
  const headers={'Content-Type':'application/json','Authorization':'Bearer '+binding.token,
   'X-Execution-Owner':binding.subject,'X-Execution-Role':({'管理端':'admin','教师端':'teacher','学生端':'student'})[binding.role],
   'X-Execution-School-Relay':relay,'x-pilot-site':site,host:new URL(origin).host};
  if(key)headers['Idempotency-Key']=key;
  // The web request already passed pilot isolation; the worker checks its own site tag again.
  // Never require a second database connection while holding campus authorization locks.
  return fetcher(new URL('/api/learning-execution/'+path,base),{method,headers,body:body&&JSON.stringify(body),
   redirect:'error',signal:AbortSignal.timeout(10000)});
 }};
}
// Set the pilot Host explicitly (fetch may replace it). No redirects; bound response bytes and deadline.
function localRequest(url,{method,headers,body,signal}){
 return new Promise((resolve,reject)=>{
  const call=httpRequest(url,{method,headers,signal},res=>{
   const chunks=[],type=String(res.headers['content-type']||'application/octet-stream'),max=type.startsWith('application/json')?8*1024*1024:25*1024*1024;
   let size=0;res.on('error',reject);res.on('data',chunk=>{
    size+=chunk.length;if(size>max){call.destroy(Error('学校执行响应超出上限'));return}chunks.push(chunk);
   });
   res.on('end',()=>{try{
    const data=[204,205,304].includes(res.statusCode)?null:Buffer.concat(chunks);
    resolve(new Response(data,{status:res.statusCode,headers:{'content-type':type}}));
   }catch(error){reject(error)}});
  });
  call.on('error',reject);call.end(body);
 });
}
