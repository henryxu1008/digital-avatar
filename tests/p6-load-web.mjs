import {once} from 'node:events';
import assert from 'node:assert/strict';

// Web and worker use independent production pools and journals. Redirect
// only the model wire and never let a split-mode web dispatch a request.
process.on('disconnect',()=>process.exit(1));
const [{env,model,node,consumer}]=await once(process,'message');
for(const address of [env.SKILL_REDIS_URL,model])assert.match(address,/^http:\/\/127\.0\.0\.1:\d+$/);
const send=globalThis.fetch;
let crash=false,posted=false;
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
    // Freeze this one response with the wallet lock held. Inspect both
    // stores before allowing a second process to recover the missing ack.
    posted=true;
    process.send({posted});
    return new Promise(()=>{});
   }
  }
  return result;
 }
 if(url.href==='https://api.openai.com/v1/chat/completions'){
  assert.ok(consumer||env.TEACHING_CONVERSATION_MODE!=='external','Web claimed a split-mode task');
  return send(model+url.pathname,{...options,redirect:'error',
   headers:{'content-type':'application/json','x-p6-web':node}});
 }
 throw Error('Outbound requests outside the isolated P6 fixture are disabled');
};
let active=0,peak=0,port,stop;
if(consumer){
 const {createConversationWorker}=await import('../server/conversation-worker.mjs');
 const worker=await createConversationWorker({env});
 stop=()=>worker.close();
}else{
 const {createProductionServer}=await import('../server/production.mjs');
 const web=createProductionServer({env});
 web.prependListener('request',(req,res)=>{
  if(req.url!=='/api/teaching/v1/me')return;
  peak=Math.max(++active,peak);
  res.once('close',()=>active--);
 });
 web.listen(0,'127.0.0.1');
 await once(web,'listening');
 port=web.address().port;
 stop=()=>{web.close();return web.teachingClosed};
}
process.on('message',async command=>{
 if(command==='drop'&&posted)process.exit(86);
 if(command==='stop'||command==='drain'){
  const stopped=stop();
  if(command==='drain')process.send({draining:true});
  await stopped;
  process.exit(0);
 }
 if(command==='crash')crash=true;
 process.send({peak});
 if(command==='reset')peak=0;
});
process.send({port,consumer:!!consumer});
