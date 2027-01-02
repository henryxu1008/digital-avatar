import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {preview} from 'vite';
import {coursePointerKey} from '../src/school-course-pending.ts';

// Opt-in executable helper used by the PostgreSQL/Redis course gateway tests.
// Feed an already committed real request ID into the same opaque tab hint
// that lives through a reload. The page only receives fictional school data.
export async function verifyCourseRefresh({backend,gateway,authorization,issuer,courseId,userId,role,id,answer}){
 const app=await preview({envFile:false,base:'/',preview:{host:'127.0.0.1',port:0},logLevel:'error'});
 let browser;
 try{
  browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
  const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
  const origin='http://127.0.0.1:'+app.httpServer.address().port;
  let lookups=0;const errors=[],sends=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(u.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){const response=await route.fetch();return route.fulfill({response,
    body:(await response.text()).replace('<head>','<head><meta name="school-login" content="oidc">')})}
   if(!u.pathname.startsWith('/api/'))return route.continue();
   if(u.pathname==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'course-refresh',expiresAt:Math.floor(Date.now()/1000)+3600}});
   if(u.pathname==='/api/school/changes')return route.fulfill({status:204});
   const teaching=u.pathname.startsWith('/api/teaching/'),skill=u.pathname==='/api/skill-gateway';
   if(!teaching&&!skill)return route.fulfill({status:503,json:{}});
   const data=r.method()==='POST'?r.postDataJSON():{};
   if(skill&&data.action!=='course-ai-teaching-receipt'&&data.action!=='course-ai-status'){
    if(/^(course-ai-teaching|course-ai-chat)$/.test(data.action))sends.push(data.action);
    return route.fulfill({status:503,json:{}});
   }
   if(teaching&&r.method()!=='GET'){sends.push(u.pathname);return route.fulfill({status:403,json:{}})}
   if((skill&&data.action==='course-ai-teaching-receipt'&&data.id===id)||(teaching&&u.pathname.endsWith('/chat-receipts/'+id)))lookups++;
   const headers=Object.fromEntries(Object.entries(r.headers()).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor'].includes(k)));
   const response=await fetch((skill?gateway:backend)+u.pathname+u.search,{headers:{...headers,authorization:authorization(userId)},
    method:r.method(),body:r.postDataBuffer()??undefined});
   return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
  });
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent('AI学习工作台'));
  await page.getByRole('navigation',{name:role+'导航'}).waitFor();
  const key=coursePointerKey({school:issuer,userId,role},courseId);
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:900});
   await page.evaluate(({key,id})=>sessionStorage.setItem(key,JSON.stringify({id,at:Date.now()})),{key,id});
   const before=lookups;await page.reload({waitUntil:'domcontentloaded'});
   if(role==='教师端')await page.getByRole('region',{name:'教学任务回执'}).getByRole('status').filter({hasText:answer}).waitFor();
   else await page.getByText(answer,{exact:false}).first().waitFor();
   await page.waitForFunction(key=>!sessionStorage.getItem(key),key);
   assert.ok(lookups>before,'the original read-only receipt was checked at '+width);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(sends,[]);
 }finally{await browser?.close();await app.close()}
}
