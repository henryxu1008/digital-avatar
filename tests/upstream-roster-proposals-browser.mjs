import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync} from 'node:fs';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {createTeachingApp} from '../server/teaching/api.ts';
import {migrate} from '../server/teaching/db.ts';
import {createSchoolSession} from '../server/teaching/school-sessions.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

test('original school class pages retain request IDs across reload and show feed-confirmed membership separately from approval',{timeout:240000},async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot();
 roster.classes[0].rosterCandidateIds=['S003'];
 roster.accounts.push({id:'A01',name:'名单审核员',enabled:true,role:'管理端',oidcPermissions:['courses:read','roster:review']});
 for(const user of roster.accounts)user.oidcSubject='roster-'+user.id;
 await replaceRoster(pool,roster);
 const site=await createServer({cacheDir:'node_modules/.vite-roster-proposals',logLevel:'error',server:{host:'127.0.0.1',port:0,hmr:false}});
 await site.listen();t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 t.after(()=>browser.close());
 const posts=[],errors=[];
 let drop=true;
 async function device(id,role,title){
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  const session=await createSchoolSession(pool,roster.iss,'roster-'+id,300);
  const app=createTeachingApp(pool,()=>session.actor,roster.iss);
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(req.isNavigationRequest()){
    const result=await route.fetch(),html=await result.text();
    return route.fulfill({response:result,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:id,expiresAt:Math.floor(Date.now()/1000)+300}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(!path.startsWith('/api/teaching/v1/'))return route.fulfill({status:503,json:{}});
   const forwarded=Object.fromEntries(Object.entries(req.headers()).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key'].includes(k)));
   const response=await app.request(path+url.search,{method:req.method(),body:req.postDataBuffer()??undefined,headers:{...forwarded,origin:roster.iss}});
   const body=await response.json();
   if(path.endsWith('/roster-proposals')&&req.method()==='POST'){
    posts.push({id:forwarded['idempotency-key'],body:req.postDataJSON(),status:response.status});
    if(drop&&response.ok){drop=false;return route.abort()}
   }
   return route.fulfill({status:response.status,json:body});
  });
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(title),{timeout:60000});
  try{await page.locator('.class-card').filter({hasText:'人工智能一班'}).waitFor({timeout:45000})}catch(e){t.diagnostic((await page.locator('body').innerText()).slice(0,1000));throw e}
  return page;
 }
 const teacher=await device('T001','教师端','班级与学生'),admin=await device('A01','管理端','课程与班级');
 const card=page=>page.locator('.class-card').filter({hasText:'人工智能一班'});
 const open=async page=>{
  await card(page).getByRole('button',{name:'学生名单申请',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'学生名单申请'});
  await dialog.waitFor();return dialog;
 };
 try{
  let dialog=await open(teacher);
  await dialog.getByLabel('学生账号',{exact:true}).fill('S003');
  await dialog.getByRole('button',{name:'提交新增学生申请'}).click();
  await dialog.getByText('已提交 · 待审核',{exact:true}).waitFor();
  assert.equal(posts.length,1);assert.equal(posts[0].status,200);
  await teacher.reload({timeout:60000});dialog=await open(teacher);
  await dialog.getByRole('button',{name:'使用原请求核对重试'}).click();
  await dialog.getByRole('button',{name:'使用原请求核对重试'}).waitFor({state:'hidden'});
  await dialog.getByText('已提交 · 待审核',{exact:true}).waitFor();
  assert.equal(posts.length,2);assert.equal(posts[0].id,posts[1].id);assert.deepEqual(posts[0].body,posts[1].body);
  const review=await open(admin);
  const approve=review.getByRole('button',{name:'批准申请'});
  await approve.waitFor();assert.ok(await approve.isDisabled());
  await review.getByLabel('审核原因').fill('管理员核对申请');
  await approve.click();
  await review.getByText('已批准 · 等待学校名单同步',{exact:true}).waitFor();
  assert.equal(posts.length,3);
  assert.equal(await card(admin).locator('.class-card-stats strong').last().textContent(),'2');
  await dialog.getByRole('button',{name:'刷新记录'}).click();
  await dialog.getByText('已批准 · 等待学校名单同步',{exact:true}).waitFor();
  roster.classes[0].studentIds.push('S003');
  roster.classes[0].rosterCandidateIds=[];
  await replaceRoster(pool,{...roster,revision:2});
  await review.getByRole('button',{name:'刷新记录'}).click();
  await review.getByText('已生效 · 学校名单已确认',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
 }catch(e){
  t.diagnostic(JSON.stringify({posts,errors}));
  t.diagnostic((await teacher.locator('body').innerText()).slice(-1000));
  t.diagnostic((await admin.locator('body').innerText()).slice(-1000));
  throw e;
 }
});
