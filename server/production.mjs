import {createPaymentService} from './payments.mjs';
import {createOperations} from './operations.mjs';
import http from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createSkillGateway} from './skill-gateway.mjs';
import {handleGrsai} from './grsai-proxy.mjs';
import {createCreditAutomationService} from './credit-automation.mjs';
import {createAvatarVoiceService} from './avatar-voice.mjs';
import {createVoiceConfigStore} from './voice-config.mjs';
import verification from '../api/verification.mjs';

const root=fileURLToPath(new URL('../dist/',import.meta.url));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
 '.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg',
 '.jpeg':'image/jpeg','.webp':'image/webp','.wasm':'application/wasm','.woff2':'font/woff2','.ico':'image/x-icon','.pdf':'application/pdf'};
const json=(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))};
async function body(req,limit=65536){
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size>limit)throw Object.assign(Error('请求过大'),{status:413});chunks.push(chunk)}
 return Buffer.concat(chunks);
}
export function createProductionServer({env=process.env,dist=root,gateway=createSkillGateway({env}),grsai=handleGrsai,verify=verification.fetch}={}){
 let execution;
 if(env.SKILL_EXECUTION_URL){
  const u=new URL(env.SKILL_EXECUTION_URL);
  if(u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)
   throw Error('执行服务地址必须为本机 HTTP 根地址');
  execution=u;
 }
 const publicOrigin=env.PLATFORM_ORIGIN?new URL(env.PLATFORM_ORIGIN).origin:'http://127.0.0.1';
 const ops=createOperations(env);
 const voiceConfig=createVoiceConfigStore(env),voices=createAvatarVoiceService({env,configStore:voiceConfig});
 const automation=createCreditAutomationService({env});
 let payments;const paymentService=()=>payments??=createPaymentService({env});
 const server=http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url||'/',publicOrigin);
   if(url.pathname.startsWith('/api/payments')){
    const service=await paymentService();if(!service)return json(res,503,{error:'支付服务尚未配置'});
    const raw=await body(req),result=await service.handle({method:req.method,path:url.pathname,headers:req.headers,raw:raw.toString('utf8')});
    if(result.text!==undefined){res.writeHead(result.status,{'Content-Type':result.type+'; charset=utf-8','Cache-Control':'no-store'});return res.end(result.text)}
    return json(res,result.status,result.data);
   }
   if(url.pathname==='/api/operations')return await ops.handle(req,res,json);
   if(url.pathname==='/api/voice-management'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    voiceConfig.authorize(req);
    if(req.method==='GET')return json(res,200,{config:voiceConfig.publicConfig(voiceConfig.read()),history:voiceConfig.history(),privateCount:voiceConfig.privateCount()});
    let b;try{b=JSON.parse((await body(req)).toString('utf8'))}catch{return json(res,400,{error:'JSON 无效'})}
    if(b?.action==='save')return json(res,200,{config:voiceConfig.save(voiceConfig.authorize(req),b),history:voiceConfig.history()});
    if(b?.action==='test')return json(res,200,await voices.testPreset(b.id));
    if(b?.action==='catalog')return json(res,200,await voices.availablePresets());
    return json(res,400,{error:'操作无效'});
   }
   if(url.pathname==='/api/avatar-voice'){
    if(!['GET','POST'].includes(req.method))return json(res,405,{error:'请求方式无效'});
    let parsed;
    if(req.method==='POST'){
     const raw=await body(req,4*1024*1024+32768);
     try{parsed=JSON.parse(raw.toString('utf8'))}catch{return json(res,400,{error:'JSON 无效'})}
    }
    return json(res,200,await voices.handle(req,parsed));
   }
   const classify=ops.observe(url.pathname,res);
   if(url.pathname==='/healthz')return json(res,200,{status:'ok'});
   if(url.pathname==='/api/credit-automation'){
    if(!automation)return json(res,503,{error:'自动调度服务尚未配置'});
    const result=await automation.handle(req);return json(res,result.status,result.data);
   }
   if(url.pathname==='/api/skill-gateway'){
    const raw=await body(req);let parsed;
    if(raw.length){try{parsed=JSON.parse(raw.toString('utf8'))}catch{return json(res,400,{error:'JSON 无效'})}}
    const result=await gateway({method:req.method,headers:req.headers,body:parsed,onModel:classify});
    res.writeHead(result.status,result.headers);return res.end(result.body===null?'':JSON.stringify(result.body));
   }
   if(url.pathname.startsWith('/api/learning-execution/')){
    if(!execution)return json(res,503,{error:'执行服务尚未配置'});
    const upstream=http.request({hostname:execution.hostname,port:execution.port||80,path:req.url,method:req.method,
     headers:{...req.headers,host:new URL(publicOrigin).host},timeout:15000},response=>{
      res.writeHead(response.statusCode||502,response.headers);response.pipe(res);
     });
    upstream.on('timeout',()=>upstream.destroy(Error('timeout')));
    upstream.on('error',()=>{if(!res.headersSent)json(res,502,{error:'执行服务不可用'});else res.destroy()});
    req.pipe(upstream);return;
   }
   if(url.pathname==='/api/grsai'||url.pathname==='/api/verification'){
    const raw=await body(req),request=new Request(publicOrigin+url.pathname,{method:req.method,headers:req.headers,
     ...(!['GET','HEAD','OPTIONS'].includes(req.method)?{body:raw}:{})});
    const response=await (url.pathname==='/api/grsai'?grsai(request):verify(request));
    res.writeHead(response.status,Object.fromEntries(response.headers));return res.end(Buffer.from(await response.arrayBuffer()));
   }
   if(url.pathname.startsWith('/api/'))return json(res,404,{error:'接口不存在'});
   if(!['GET','HEAD'].includes(req.method))return json(res,405,{error:'请求方式无效'});
   let decoded;try{decoded=decodeURIComponent(url.pathname)}catch{return json(res,400,{error:'路径无效'})}
   const base=resolve(dist),file=resolve(base,'.'+(decoded==='/'?'/index.html':decoded));
   if(!file.startsWith(base+sep)||decoded.includes('\\')||decoded.includes('\0'))return json(res,403,{error:'路径无效'});
   let info;try{info=await stat(file)}catch{return json(res,404,{error:'文件不存在'})}
   if(!info.isFile())return json(res,404,{error:'文件不存在'});
   const content=await readFile(file);
   res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff',
    'Cache-Control':decoded.startsWith('/assets/')?'public, max-age=31536000, immutable':'no-cache'});
   res.end(req.method==='HEAD'?undefined:content);
  }catch(e){if(!res.headersSent)json(res,e.status||500,{error:e.status?e.message:'服务暂不可用'});else res.destroy()}
 });
 const timer=setInterval(()=>ops.collect().catch(()=>{}),60000);
 timer.unref();server.once('close',()=>clearInterval(timer));
 server.on('listening',()=>automation?.start());
 server.on('close',()=>{automation?.stop();voices.close();voiceConfig.close();payments?.then(p=>p?.close()).catch(()=>{})});
 return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const host=process.env.HOST||'127.0.0.1',port=Number(process.env.PORT||4310);
 if(!process.env.PLATFORM_ORIGIN)throw Error('请配置 PLATFORM_ORIGIN');
 createProductionServer().listen(port,host,()=>console.log('平台服务已监听 '+host+':'+port));
}
