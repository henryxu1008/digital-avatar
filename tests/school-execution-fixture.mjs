import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {createSkillExecutionHandler} from '../server/skill-execution-service.mjs';

// Keep the actual execution API, token/owner checks, SQLite receipts and
// idempotency store. Only the container runner is replaced in these UI tests.
export async function schoolExecution(t){
 let runs=0;
 const tokens={A001:randomUUID(),S001:randomUUID()};
 const handler=createSkillExecutionHandler({tokens,admins:['A001'],runner(input,done){
  runs++;done({status:'已完成',logs:['fixture completed']});
 }});
 const server=createServer(handler);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));handler.close()});
 async function route(r,drop=false){
  const req=r.request(),url=new URL(req.url());
  const headers=Object.fromEntries(Object.entries(req.headers()).filter(([name])=>
   ['authorization','content-type','idempotency-key','x-execution-owner'].includes(name)));
  const response=await fetch(origin+url.pathname+url.search,{method:req.method(),body:req.postDataBuffer()??undefined,
   headers:{...headers,origin},redirect:'error'});
  const bytes=Buffer.from(await response.arrayBuffer());
  if(drop&&response.ok)return r.abort();
  return r.fulfill({status:response.status,contentType:response.headers.get('content-type'),body:bytes});
 }
 return {route,tokens,runs:()=>runs};
}
