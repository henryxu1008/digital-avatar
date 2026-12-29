import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID,createHmac} from 'node:crypto';
import {teachingDatabase} from './teaching-postgres.mjs';
import {seedTeaching,teachingSnapshot} from './teaching-fixture.ts';
import {migrate} from '../server/teaching/db.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const issuer='https://school.test',audience='teaching-test';
// A cold Vite build can take longer than a workflow action, especially
// with multiple isolated workspaces. Wait for the first authorized read,
// keeping each suite's regular interaction timeout intact.
export async function openClassroom(page,origin){
 page.setDefaultNavigationTimeout(60000);
 await page.goto(origin+'/?teaching=remote',{waitUntil:'domcontentloaded'});
 await page.getByRole('heading',{name:'作业列表',exact:true}).waitFor({timeout:30000});
}

// The ordinary teaching fixture has no platform reviewer. Opt into this
// account only in suites that exercise the experiment workflow.
export function experimentSnapshot(revision=1){
 const snapshot=teachingSnapshot(revision);
 snapshot.accounts.push({id:'A001',name:'实验管理员',enabled:true,role:'管理端'});
 return snapshot;
}
async function seedExperiments(pool){
 const snapshot=experimentSnapshot();
 const ids=await replaceRoster(pool,snapshot);
 return {courseId:ids.get(snapshot.courses[0].externalId),otherCourseId:ids.get(snapshot.courses[1].externalId)};
}
export async function teachingTestServer(t,{browser=true,port:browserPort=4918,experiments=false}={}){
 let child,vite,port=0;
 const stop=async()=>{
  if(child?.exitCode===null&&child.signalCode===null){
   const exited=once(child,'exit');
   child.kill();
   await exited;
  }
 };
 t.after(async()=>{await vite?.close();await stop()});
 const {pool,connectionString}=await teachingDatabase(t);
 await migrate(pool);
 const {courseId,otherCourseId}=await (experiments?seedExperiments(pool):seedTeaching(pool));
 const secret=randomUUID();
 let appOrigin=browser?'http://127.0.0.1:'+browserPort:'https://school.test';
 const env={PLATFORM_ORIGIN:appOrigin,TEACHING_DATABASE_URL:connectionString,
  SKILL_SESSION_ISSUER:issuer,SKILL_SESSION_AUDIENCE:audience,SKILL_SESSION_SECRET:secret};
 const built=browser&&process.argv.includes('--production');
 if(built)port=browserPort;
 async function start(){
  child=fork(new URL('./teaching-http-child.mjs',import.meta.url),[],{execArgv:['--experimental-strip-types']});
  const ready=new Promise((resolve,reject)=>{
   child.once('message',resolve);
   child.once('error',reject);
   child.once('exit',code=>reject(Error('Teaching server exited '+code)));
  });
  child.send({port,env});
  port=await ready;
 }
 await start();
 const serverOrigin='http://127.0.0.1:'+port;
 if(browser&&!built){
  const {createServer}=await import('vite');
  // The demo and the campus app share index.html but load separate module
  // trees. A fresh campus server must not race a scan of the Studio bundle.
  const entry='src/remote-teaching/App.tsx';
  vite=await createServer({cacheDir:'node_modules/.vite-remote-teaching-'+port,logLevel:'error',
   optimizeDeps:{entries:['!index.html',entry]},
   server:{host:'127.0.0.1',port:browserPort,strictPort:false,hmr:false,proxy:{'/api/teaching':serverOrigin}}});
  await vite.listen();
  // A free port probe does not reserve the port through database startup.
  // Let Vite bind the next available port. Keep the API's exact origin
  // check and its existing proxy target even when that fallback is needed.
  const bound='http://127.0.0.1:'+vite.httpServer.address().port;
  if(bound!==appOrigin){
   env.PLATFORM_ORIGIN=appOrigin=bound;
   await restart();
  }
  await vite.transformRequest('/'+entry);
  await vite.waitForRequestsIdle();
 }
 const origin=browser?appOrigin:serverOrigin;
 function claims(sub){
  const admin=experiments&&sub==='A001';
  return {iss:issuer,aud:audience,sub,role:admin?'管理端':sub.startsWith('T')?'教师端':'学生端',
   ...(admin?{permissions:['experiments:manage','experiments:finalize']}:{}),
   courseIds:[courseId,otherCourseId],exp:Math.floor(Date.now()/1000)+3600};
 }
 function token(actor){
  const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
  const value=encode({alg:'HS256'})+'.'+encode(actor);
  return value+'.'+createHmac('sha256',secret).update(value).digest('base64url');
 }
 const observed=new WeakSet();
 async function login(context,sub,overrides={}){
  // bootstrap catches import failures, so Playwright never emits pageerror.
  // Report only local module paths and status, never cookies or query strings.
  if(!observed.has(context)){
   observed.add(context);
   function diagnose(request,status){
    if(request.resourceType()!=='script')return;
    const url=new URL(request.url());
    if(url.origin===origin)console.warn('Teaching module load failed',status,url.pathname);
   }
   context.on('response',res=>{if(res.status()>=400)diagnose(res.request(),res.status())});
   context.on('requestfailed',req=>diagnose(req,req.failure()?.errorText));
  }
  const actor={...claims(sub),...overrides};
  await context.addCookies([{url:origin,name:'skill_session',value:token(actor),httpOnly:true,sameSite:'Strict'}]);
 }
 async function request(sub,path,{body,key=randomUUID(),overrides={},headers={},binary=false}={}){
  const actor={...claims(sub),...overrides};
  const result=await fetch(serverOrigin+'/api/teaching/v1'+path,{
   method:body===undefined?'GET':'POST',
   headers:{origin:appOrigin,authorization:'Bearer '+token(actor),
    'x-teaching-actor':encodeURIComponent(JSON.stringify([actor.iss,actor.sub,actor.role])),
    ...(body===undefined?{}:{'content-type':'application/json','idempotency-key':key}),...headers},
   body:body===undefined?undefined:JSON.stringify(body),
  });
  const response={status:result.status,cache:result.headers.get('cache-control')};
  if(result.status===304)return {...response,headers:result.headers,data:null};
  if(binary&&result.ok)return {...response,headers:result.headers,data:Buffer.from(await result.arrayBuffer())};
  return {...response,data:await result.json()};
 }
 async function restart(){await stop();await start()}
 return {origin,login,request,restart,pool,courseId,otherCourseId,env,
  authorization:(sub,overrides={})=>'Bearer '+token({...claims(sub),...overrides})};
}
