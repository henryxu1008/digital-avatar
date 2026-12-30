import {once} from 'node:events';
import assert from 'node:assert/strict';

// Every web process constructs its own production gateway, database pools,
// journal, recovery workers and sessions. Only the model wire is redirected.
process.on('disconnect',()=>process.exit(1));
const [{env,model,node}]=await once(process,'message');
for(const address of [env.SKILL_REDIS_URL,model])assert.match(address,/^http:\/\/127\.0\.0\.1:\d+$/);
const send=globalThis.fetch;
let crash=false;
globalThis.fetch=async(input,options)=>{
 const url=new URL(input);
 if(url.origin===env.SKILL_REDIS_URL){
  const result=await send(input,{...options,redirect:'error'});
  if(crash){
   const [op,script]=JSON.parse(options.body);
   if(op==='EVAL'&&script.includes('-- skill-settle')){
    const {result:proof}=await result.json();
    assert.equal(proof[0],'done');
    assert.equal(proof[2][0],1);
    // The atomic debit is durable. Its caller and the PG receipt writer
    // have not received the result. No catch/finally or graceful drain.
    process.exit(86);
   }
  }
  return result;
 }
 if(url.href==='https://api.openai.com/v1/chat/completions'){
  return send(model+url.pathname,{...options,redirect:'error',
   headers:{'content-type':'application/json','x-p6-web':node}});
 }
 throw Error('Outbound requests outside the isolated P6 fixture are disabled');
};
const {createProductionServer}=await import('../server/production.mjs');
const web=createProductionServer({env});
let active=0,peak=0;
web.prependListener('request',(req,res)=>{
 if(req.url!=='/api/teaching/v1/me')return;
 peak=Math.max(++active,peak);
 res.once('close',()=>active--);
});
web.listen(0,'127.0.0.1');
await once(web,'listening');
process.on('message',async command=>{
 if(command==='stop'){
  web.close();await web.teachingClosed;
  process.exit(0);
 }
 if(command==='crash')crash=true;
 process.send({peak});
 if(command==='reset')peak=0;
});
process.send({port:web.address().port});
