import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {teachingTestServer} from './teaching-test-server.mjs';

export async function withSchoolDevices(t,{failures,permissions,execution},run){
 const api=await teachingTestServer(t,{browser:false,experiments:true,execution});
 const cacheDir=mkdtempSync(join(tmpdir(),'vite-school-openpractices-'));
 const vite=await createServer({cacheDir,server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await vite.listen();
 t.after(async()=>{await vite.close();rmSync(cacheDir,{recursive:true,force:true})});
 const origin='http://127.0.0.1:'+vite.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const pages=[],errors=[],posts=[];
 const drops=new Set(failures);
 async function open(name,sub='S001',waitFor='/self-experiments'){
  const role=sub==='A001'?'管理端':'学生端';
  const p=await browser.newPage({serviceWorkers:'block'});pages.push(p);
  p.setDefaultNavigationTimeout(60000);p.setDefaultTimeout(14000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>d.accept());
  await p.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(req.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path.startsWith('/api/learning-execution/'))throw Error('unexpected standalone execution');
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'experiment-test',expiresAt:Math.floor(Date.now()/1000)+300}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
   const headers=req.headers();
   if(headers['x-school-session']!=='experiment-test'||headers.authorization)errors.push('session '+path);
   const forwarded=Object.fromEntries(Object.entries(headers).filter(([h])=>
    ['content-type','x-teaching-format','x-teaching-actor','idempotency-key'].includes(h)));
   const res=await fetch(api.origin+path+url.search,{method:req.method(),body:req.postDataBuffer()??undefined,
    headers:{...forwarded,origin:api.env.PLATFORM_ORIGIN,authorization:api.authorization(sub,sub==='A001'&&permissions?{permissions}:{})}});
   const bytes=Buffer.from(await res.arrayBuffer());
   if(!res.ok)errors.push([res.status,path,bytes.toString().slice(0,170)]);
   if(req.method()==='POST'&&(path.endsWith('/self-experiments')||path.endsWith('/school-tools'))&&res.ok){
    const {kind}=req.postDataJSON();
    posts.push([kind,headers['idempotency-key']]);
    if(drops.delete(kind))return route.abort();
   }
   await route.fulfill({status:res.status,body:bytes,contentType:res.headers.get('content-type')??'application/json'});
  });
  const loaded=p.waitForResponse(r=>r.url().includes(waitFor),{timeout:70000});
  await p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name));
  await loaded;
  return p;
 }
 try{
  await run({open,api,errors,posts,drops});
 }catch(error){
  t.diagnostic(JSON.stringify({posts,errors}));
  for(const p of pages)t.diagnostic((await p.locator('body').innerText()).slice(-500));
  throw error;
 }finally{
  try{await Promise.all(pages.map(p=>p.unrouteAll({behavior:'wait'})))}finally{await browser.close()}
 }
}
