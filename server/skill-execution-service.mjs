import http from 'node:http';
import {spawn,execFile} from 'node:child_process';
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const hash=s=>createHash('sha256').update(s).digest();
const tokenId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(s);
const clean=s=>s.replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'');
const py=`import json,sys,traceback
data=json.load(sys.stdin)
try:
 scope={'input':data.get('parameters',{})}
 exec(compile(data['script'],'skill.py','exec'),scope,scope)
 if 'result' in scope: print(json.dumps({'result':scope['result']},ensure_ascii=False,default=str))
except BaseException:
 traceback.print_exc();sys.exit(1)
`;
const node=`const fs=require('node:fs');const data=JSON.parse(fs.readFileSync(0,'utf8'));
(async()=>{const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const fn=new AsyncFunction('input','playwright',data.script);
const result=await fn(data.parameters||{},process.env.SKILL_BROWSER==='1'?require('/opt/skill-runner/node_modules/playwright'):undefined);
if(result!==undefined)console.log(JSON.stringify({result}));})().catch(e=>{console.error(String(e));process.exitCode=1});`;

// Only fixed images and arguments are passed to Docker. User code travels on stdin.
export function dockerArguments(backend,name,browserImage){
 const image=backend==='Python'?'python:3.12-alpine':backend==='Node.js'||backend==='JavaScript'?'node:22-alpine':backend==='无头浏览器'?browserImage:undefined;
 if(!image||!/^[-a-zA-Z0-9./:_@]+$/.test(image)||image.startsWith('-'))throw Error('运行环境未配置');
 const browser=backend==='无头浏览器';
 return ['run','--rm','--pull=never','-i','--name',name,'--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges',
  '--user','65534:65534','--memory',browser?'512m':'128m','--memory-swap',browser?'512m':'128m','--cpus','0.5','--pids-limit',browser?'128':'64',
  '--tmpfs','/tmp:rw,nosuid,noexec,size=64m','--shm-size','64m','--workdir','/tmp','--env','HOME=/tmp',...(browser?['--env','SKILL_BROWSER=1']:[]),
  '--entrypoint',backend==='Python'?'python3':'node',image,backend==='Python'?'-c':'-e',backend==='Python'?py:node];
}
export function runDocker({backend,script,parameters,browserImage},done){
 const name='skill-'+randomUUID(),args=dockerArguments(backend,name,browserImage);
 // Create the container first so cancellation cannot leave a late `docker run` creation behind.
 let child=spawn('docker',['create',...args.slice(1)],{stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false});
 let output='',error='',finished=false,reason='',phase='create',watchdog;
 const cleanup=()=>new Promise(resolve=>execFile('docker',['rm','-f',name],{windowsHide:true,timeout:15000,shell:false},(err,stdout,stderr)=>{
  resolve(!err||/no such (container|object)/i.test(stderr||''));
 }));
 const stop=why=>{if(finished||reason)return;reason=why;
  if(phase==='start')void cleanup();
  watchdog=setTimeout(()=>child.kill(),15000);
 };
 const timer=setTimeout(()=>stop('timeout'),backend==='无头浏览器'?90000:60000);
 const append=(kind,b)=>{if(reason)return;const s=b.toString('utf8');if(kind==='out')output+=s;else error+=s;if(output.length+error.length>64000)stop('output')};
 const finish=async code=>{if(finished)return;finished=true;clearTimeout(timer);clearTimeout(watchdog);
  const removed=await cleanup();
  const logs=clean(output+'\n'+error).split(/\r?\n/).filter(Boolean).slice(0,100).map(x=>x.slice(0,4000));
  done({status:!removed?'失败':reason==='timeout'?'已超时':reason==='cancel'?'已取消':reason||code!==0?'失败':'已完成',logs,...(!removed||reason||code!==0?{error:!removed?'容器清理失败，请检查执行主机':reason==='output'?'输出超过限制':reason==='timeout'?'执行超时':reason==='cancel'?'已取消':'容器执行失败，请检查日志和镜像'}:{})});
 };
 const start=()=>{
  phase='start';child=spawn('docker',['start','-a','-i',name],{stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false});
  child.stdout.on('data',b=>append('out',b));child.stderr.on('data',b=>append('err',b));
  child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({script,parameters}));
  child.on('error',()=>finish(1));child.on('close',finish);
 };
 child.stdout.resume();child.stderr.on('data',b=>append('err',b));child.stdin.on('error',()=>{});child.stdin.end();
 child.on('error',()=>finish(1));child.on('close',code=>{if(reason||code!==0)void finish(code);else start()});
 return ()=>stop('cancel');
}
export function createSkillExecutionHandler({tokens={},browserImage='',runner=runDocker,now=Date.now}={}){
 const principals=Object.entries(tokens).filter(([id,token])=>tokenId(id)&&typeof token==='string'&&token.length>=32).map(([id,token])=>({id,digest:hash(token)}));
 const tasks=new Map(),keys=new Map();
 const backends=['Python','Node.js','JavaScript',...(browserImage?['无头浏览器']:[])];
 const snapshot=(id,submittedTaskId)=>({principalId:id,backends,capabilities:{parameters:true,cancel:true,experimentLink:false},receipts:[...tasks.values()].filter(t=>t.owner===id).map(t=>({...t.receipt})),...(submittedTaskId?{submittedTaskId}:{})});
 const prune=()=>{for(const [id,t] of tasks)if(t.receipt.finishedAt&&Date.parse(t.receipt.finishedAt)<now()-3600000){tasks.delete(id);keys.delete(t.key)}};
 return async function handle(req,res){
  const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))};
  try{
   const origin=req.headers.origin;if(origin){let host;try{host=new URL(origin).host}catch{return reply(403,{error:'来源无效'})}if(host!==req.headers.host)return reply(403,{error:'来源未授权'})}
   const authorization=req.headers.authorization||'',digest=hash(authorization.startsWith('Bearer ')?authorization.slice(7):'');
   const principal=principals.find(p=>timingSafeEqual(p.digest,digest));if(!principal)return reply(401,{error:'未授权'});
   prune();const path=new URL(req.url,'http://localhost').pathname,root='/api/learning-execution';
   if(req.method==='GET'&&path===root+'/snapshot')return reply(200,snapshot(principal.id));
   const cancel=path.match(/^\/api\/learning-execution\/tasks\/([a-zA-Z0-9_-]+)\/cancel$/);
   if(req.method==='POST'&&cancel){const t=tasks.get(cancel[1]);if(!t||t.owner!==principal.id)return reply(404,{error:'任务不存在'});t.stop?.();return reply(200,snapshot(principal.id))}
   if(req.method!=='POST'||path!==root+'/tasks')return reply(404,{error:'接口不存在'});
   const key=req.headers['idempotency-key'];if(!tokenId(key))return reply(400,{error:'幂等标识无效'});
   let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>48000)return reply(413,{error:'请求过大'});chunks.push(chunk)}
   let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return reply(400,{error:'JSON 无效'})}
   if(!data||!backends.includes(data.backend)||data.workspace!=='临时实例'||typeof data.script!=='string'||!data.script.trim()||data.script.length>20000||
    data.experimentRunId!==undefined||data.parameters!==undefined&&(!data.parameters||typeof data.parameters!=='object'||Array.isArray(data.parameters)||JSON.stringify(data.parameters).length>8000))return reply(400,{error:'执行参数无效'});
   const keyId=principal.id+':'+key,fingerprint=hash(JSON.stringify([data.backend,data.script,data.parameters||{}])).toString('hex'),prior=keys.get(keyId);
   if(prior){if(prior.fingerprint!==fingerprint)return reply(409,{error:'幂等标识冲突'});return reply(200,snapshot(principal.id,prior.id))}
   const active=[...tasks.values()].filter(t=>t.receipt.status==='执行中');
   if(active.length>=6||active.filter(t=>t.owner===principal.id).length>=2||tasks.size>=100)return reply(429,{error:'执行队列已满'});
   const id=randomUUID(),receipt={id,backend:data.backend,workspace:'临时实例',status:'执行中',createdAt:new Date(now()).toISOString(),logs:[],files:[]};
   const task={owner:principal.id,key:keyId,receipt,stop:null};tasks.set(id,task);keys.set(keyId,{id,fingerprint});
   try{task.stop=runner({backend:data.backend,script:data.script,parameters:data.parameters||{},browserImage},result=>{Object.assign(receipt,result,{finishedAt:new Date(now()).toISOString()});task.stop=null})}
   catch{Object.assign(receipt,{status:'失败',error:'执行环境不可用',finishedAt:new Date(now()).toISOString()})}
   return reply(200,snapshot(principal.id,id));
  }catch{return reply(500,{error:'执行服务暂不可用'})}
 };
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const tokens=JSON.parse(process.env.SKILL_EXECUTION_TOKENS||'{}');
 if(!Object.values(tokens).some(t=>typeof t==='string'&&t.length>=32))throw Error('请配置 SKILL_EXECUTION_TOKENS');
 const handler=createSkillExecutionHandler({tokens,browserImage:process.env.SKILL_EXECUTION_BROWSER_IMAGE||''});
 http.createServer(handler).listen(Number(process.env.PORT||4315),'127.0.0.1',()=>console.log('技能执行服务已监听本机端口 '+(process.env.PORT||4315)));
}
