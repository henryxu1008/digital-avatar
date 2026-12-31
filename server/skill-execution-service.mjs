import {StringDecoder} from 'node:string_decoder';
import {pythonSetup,pythonCollect,nodeSetup,nodeCollect,parseOutput} from './execution-output.mjs';
import {executionService} from './execution-store.mjs';
import {parseExecutionConfig,pilotExpired} from './deployment-config.mjs';
import {executionSite,executionRelay,verifyPilotFiles} from './pilot-isolation.mjs';
import http from 'node:http';
import {spawn,execFile} from 'node:child_process';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';

const clean=s=>s.replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'');
const py=`import json,sys,traceback
data=json.load(sys.stdin)
${pythonSetup}
try:
 scope={'input':data.get('parameters',{})}
 exec(compile(data['script'],'skill.py','exec'),scope,scope)
 if 'result' in scope: print(json.dumps({'result':scope['result']},ensure_ascii=False,default=str))
except BaseException:
 traceback.print_exc();sys.exit(1)
${pythonCollect}
`;
const node=`const fs=require('node:fs');const data=JSON.parse(fs.readFileSync(0,'utf8'));
${nodeSetup}
(async()=>{const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const workspaceRequire=require('node:module').createRequire(require('node:path').resolve('skill.cjs'));
const fn=new AsyncFunction('input','playwright','require',data.script);
const result=await fn(data.parameters||{},process.env.SKILL_BROWSER==='1'?require('/opt/skill-runner/node_modules/playwright'):undefined,workspaceRequire);
if(result!==undefined)console.log(JSON.stringify({result}));
// Returning from the function does not finish callback-based writes.
// Emit only once, as draining the output pipe can trigger beforeExit again.
if(data.collect)process.once('beforeExit',()=>{
${nodeCollect}
});
})().catch(e=>{console.error(String(e));process.exitCode=1});`;

// Only fixed images and arguments are passed to Docker. User code travels on stdin.
export function dockerArguments(backend,name,browserImage,limits={}){
 const image=limits.image||(backend==='Python'?'python:3.12-alpine':backend==='Node.js'||backend==='JavaScript'?'node:22-alpine':backend==='无头浏览器'?browserImage:undefined);
 if(!image||!/^[-a-zA-Z0-9./:_@]+$/.test(image)||image.startsWith('-'))throw Error('运行环境未配置');
 const browser=backend==='无头浏览器',memory=(limits.memory||(browser?512:128))+'m';
 return ['run','--rm','--pull=never','-i','--name',name,'--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges',
  '--user','65534:65534','--memory',memory,'--memory-swap',memory,'--cpus',String(limits.cpu||0.5),'--pids-limit',browser?'128':'64',
  '--tmpfs','/tmp:rw,nosuid,noexec,size=64m','--shm-size','64m','--workdir','/tmp','--env','HOME=/tmp',...(browser?['--env','SKILL_BROWSER=1']:[]),
  '--entrypoint',backend==='Python'?'python3':'node',image,backend==='Python'?'-c':'-e',backend==='Python'?py:node];
}
export function runDocker({backend,script,parameters,browserImage,limits={},collect=4194304,input},done){
 const name='skill-'+randomUUID(),args=dockerArguments(backend,name,browserImage,limits);
 // Create the container first so cancellation cannot leave a late `docker run` creation behind.
 let child=spawn('docker',['create',...args.slice(1)],{stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false});
 const decoder=new StringDecoder('utf8');
 let output='',error='',finished=false,reason='',phase='create',watchdog;
 const cleanup=()=>new Promise(resolve=>execFile('docker',['rm','-f',name],{windowsHide:true,timeout:15000,shell:false},(err,stdout,stderr)=>{
  resolve(!err||/no such (container|object)/i.test(stderr||''));
 }));
 const stop=why=>{if(finished||reason)return;reason=why;
  if(phase==='start')void cleanup();
  watchdog=setTimeout(()=>child.kill(),15000);
 };
 const timer=setTimeout(()=>stop('timeout'),limits.timeout?limits.timeout*1000:backend==='无头浏览器'?90000:60000);
 const append=(kind,b)=>{if(reason)return;if(kind==='out')output+=decoder.write(b);else error+=b.toString('utf8');if(error.length>64000||output.length>Math.ceil(collect*4/3)+96000)stop('output')};
 const finish=async code=>{if(finished)return;finished=true;clearTimeout(timer);clearTimeout(watchdog);
  const removed=await cleanup();
  let outputs=[];
  if(!reason&&code===0&&removed){
   try{
    const parsed=parseOutput(output+decoder.end(),collect);
    output=parsed.logs;outputs=parsed.outputs;
   }catch{reason='output';output=''}
  }else output=output.split('\n').filter(x=>!x.startsWith('@artifact:')).join('\n').slice(0,64000);
  const logs=clean(output+'\n'+error).split(/\r?\n/).filter(Boolean).slice(0,100).map(x=>x.slice(0,4000));
  done({outputs,status:!removed?'失败':reason==='timeout'?'已超时':reason==='cancel'?'已取消':reason||code!==0?'失败':'已完成',logs,...(!removed||reason||code!==0?{error:!removed?'容器清理失败，请检查执行主机':reason==='output'?'输出超过限制':reason==='timeout'?'执行超时':reason==='cancel'?'已取消':'容器执行失败，请检查日志和镜像'}:{})});
 };
 const start=()=>{
  phase='start';child=spawn('docker',['start','-a','-i',name],{stdio:['pipe','pipe','pipe'],windowsHide:true,shell:false});
  child.stdout.on('data',b=>append('out',b));child.stderr.on('data',b=>append('err',b));
  child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({script,parameters,collect,input}));
  child.on('error',()=>finish(1));child.on('close',finish);
 };
 child.stdout.resume();child.stderr.on('data',b=>append('err',b));child.stdin.on('error',()=>{});child.stdin.end();
 child.on('error',()=>finish(1));child.on('close',code=>{if(reason||code!==0)void finish(code);else start()});
 return ()=>stop('cancel');
}
export function createSkillExecutionHandler(options={}){
 return executionService({runner:runDocker,...options});
}
export function createExecutionServer(options={},inspect=promisify(execFile)){
 const handler=createSkillExecutionHandler(options);
 const site=options.pilot&&executionSite(options.pilot),relay=options.pilot&&Buffer.from(executionRelay(options.pilot),'hex');
 let checking;
 async function probe(){
  const images=handler.readyImages();
  if(!images.length)return false;
  if(options.runner&&options.runner!==runDocker)return true;
  // Tasks use --pull=never. One local inspect checks the daemon and every
  // selected image, without pulling anything or launching a container.
  const {stdout}=await inspect('docker',['image','inspect','--format','{{.Id}}',...images],
   {timeout:3000,killSignal:'SIGKILL',windowsHide:true});
  if(stdout.trim().split(/\s+/).filter(Boolean).length!==images.length)return false;
  // An administrator can change the selection while Docker is responding.
  const current=handler.readyImages();
  return current.length>0&&current.every(image=>images.includes(image));
 }
 function ready(){
  checking??=probe().finally(()=>{checking=undefined});
  return checking;
 }
 const server=http.createServer(async(req,res)=>{
  if(site){
   try{
    handler.verifySchool();
    if(req.url==='/healthz'||req.url==='/readyz'){
     res.setHeader('x-pilot-site',site);
     if(options.releaseTag)res.setHeader('x-pilot-release',options.releaseTag);
     if(options.deliveryId)res.setHeader('x-pilot-delivery',options.deliveryId);
     if(options.endsAt)res.setHeader('x-pilot-ends-at',options.endsAt);
    }
    else if(req.headers['x-pilot-site']!==site||req.headers.host!==new URL(options.pilot.origin).host){
     res.writeHead(403);res.end();return;
    }
   }catch{
    if(req.url!=='/healthz'){res.writeHead(503);res.end();return}
   }
  }
  if(req.url!=='/healthz'&&req.url!=='/readyz'){
   if(pilotExpired(options)){res.writeHead(503);res.end();return}
   if(!site)return handler(req,res);
   const supplied=req.headers['x-execution-school-relay'];
   if(typeof supplied!=='string'||!/^[0-9a-f]{64}$/.test(supplied)||!timingSafeEqual(Buffer.from(supplied,'hex'),relay)){
    res.writeHead(403);res.end();return;
   }
   // Only this trusted relay can assert a campus actor. Never infer trust from owner headers.
   return handler(req,res,{owner:req.headers['x-execution-owner'],role:req.headers['x-execution-role']});
  }
  res.setHeader('Cache-Control','no-store');
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'});res.end();return}
  let ok=false;
  try{ok=req.url==='/healthz'||!pilotExpired(options)&&await ready()}catch{}
  res.writeHead(ok?200:503,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify({status:ok?'ok':'unavailable'}));
 });
 server.once('close',()=>handler.close());
 return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {port,options}=parseExecutionConfig(process.env);
 verifyPilotFiles(process.env,'execution');
 process.umask(0o077);
 createExecutionServer(options).listen(port,'127.0.0.1',()=>console.log('技能执行服务已监听本机端口 '+port));
}
