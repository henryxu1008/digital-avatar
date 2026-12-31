import type {Me} from '../shared/teaching-api.ts';
import {schoolFetch} from './school-session.ts';
export function schoolSandboxTransport(me:Me):typeof fetch{
 return async(url,options={})=>{
  const value=String(url),root='/api/learning-execution/';
  if(!value.startsWith(root))throw Error('非校园沙盒请求。');
  const headers=new Headers(options.headers);
  headers.delete('Authorization');headers.delete('X-Execution-Owner');
  headers.set('X-Teaching-Actor',encodeURIComponent(JSON.stringify([me.school,me.userId,me.role])));
  const r=await schoolFetch('/api/teaching/v1/school-sandbox/'+value.slice(root.length),{...options,headers,credentials:'same-origin'});
  if(r.status>=500&&value===root+'snapshot'&&(!options.method||options.method==='GET')){
   const history=await schoolFetch('/api/teaching/v1/school-sandbox/history',{...options,headers,credentials:'same-origin'});
   if(history.ok){
    const archive=await history.json();if(archive.principalId===me.userId&&archive.mode==='history'&&Array.isArray(archive.receipts)&&archive.receipts.length)
     return Response.json({...archive,backends:[],receipts:archive.receipts.map((t:Record<string,unknown>)=>({...t,files:[]}))});
   }
  }
  if(!r.ok&&r.headers.get('content-type')?.startsWith('application/json')){
   const data=await r.clone().json().catch(()=>null);
   if(typeof data?.error==='string'&&data.error.length<=180)throw Error(data.error);
  }
  return r;
 };
}
