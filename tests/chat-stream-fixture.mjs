import {EventEmitter,once} from 'node:events';
import {createServer} from 'vite';
import {serveSkillGateway} from '../server/chat-stream.mjs';

// Keep a real HTTP response open so browser assertions run before the terminal event.
export async function createChatFixture(config,cacheDir){
 const events=new EventEmitter(),calls=[];
 const gateway={name:'chat-stream-fixture',enforce:'pre',configureServer(server){
  server.middlewares.use('/api/skill-gateway',async(req,res)=>{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const body=JSON.parse(Buffer.concat(chunks));
   const json=(data,status=200)=>({status,headers:{'Content-Type':'application/json'},body:data});
   await serveSkillGateway(({sendDelta})=>{
    if(body.action==='course-ai-available')return json({managed:true,configs:[config]});
    if(body.action==='course-ai-status')return json({config});
    calls.push(body);
    return new Promise(resolve=>{
     const done=result=>resolve(json(result));
     const error=({error,status=502})=>resolve(json({error},status));
     res.once('close',()=>done(null));
     events.emit('call',{body,done,error,accept:req.headers.accept,delta:text=>sendDelta(text,{}),interrupt:()=>res.end()});
    });
   },{method:req.method,headers:req.headers,body},res);
  });
 }};
 async function call(action){
  const [[request]]=await Promise.all([once(events,'call',{signal:AbortSignal.timeout(20000)}),action()]);
  return request;
 }
 const server=await createServer({plugins:[gateway],cacheDir,logLevel:'error',server:{host:'127.0.0.1',port:0,hmr:false}});
 return {server,calls,call};
}
