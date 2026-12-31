import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync} from 'node:fs';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {teachingDatabase} from './teaching-postgres.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {createTeachingApp} from '../server/teaching/api.ts';
import {migrate} from '../server/teaching/db.ts';
import {createSchoolSession,endSchoolSession} from '../server/teaching/school-sessions.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

test('upstream admin directory reads paged school records, grants and school totals without local edits',{timeout:115000},async t=>{
 const {pool}=await teachingDatabase(t);
 await migrate(pool);
 const roster=teachingSnapshot();
 roster.accounts.push(
  {id:'A01',name:'目录查看员',enabled:true,role:'管理端',oidcPermissions:['directory:read']},
  {id:'A02',name:'财务负责人',enabled:true,role:'管理端',oidcPermissions:['credits:manage']},
  {id:'A03',name:'停用账号',enabled:false,role:'管理端',oidcPermissions:['credits:manage']});
 for(let i=0;i<20;i++)roster.accounts.push({id:'student'+i,name:'学生'+i,role:'学生端',enabled:true});
 for(const u of roster.accounts)u.oidcSubject='private-'+u.id;
 await replaceRoster(pool,roster);
 const server=await createServer({cacheDir:'node_modules/.vite-directory-test',logLevel:'error',
  server:{host:'127.0.0.1',port:0,hmr:false}});
 await server.listen();t.after(()=>server.close());
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 t.after(()=>browser.close());
 const errors=[],requests=[];
 const btn=(p,name)=>p.getByRole('button',{name,exact:true});
 async function device(){
  const page=await browser.newPage();
  page.setDefaultTimeout(12000);
  const session=await createSchoolSession(pool,roster.iss,'private-A01',300);
  const app=createTeachingApp(pool,()=>session.actor,roster.iss);
  let active=true,drop=false;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(req.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:active?
    {authenticated:true,sessionTag:'read-directory',expiresAt:Math.floor(Date.now()/1000)+300}:{authenticated:false}});
   const headers=req.headers();
   if(headers['x-school-session']!=='read-directory'||headers.authorization)errors.push('session '+path);
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(req.method()!=='GET')errors.push('unexpected write '+path);
   if(!path.startsWith('/api/teaching/v1/'))return route.fulfill({status:503,json:{}});
   if(path.endsWith('/directory')){
    requests.push(Object.fromEntries(url.searchParams));
    if(drop){drop=false;return route.abort()}
   }
   const response=await app.request(path+url.search,{headers:{origin:roster.iss,
    'x-teaching-actor':headers['x-teaching-actor']||'','x-teaching-format':headers['x-teaching-format']||'2'}});
   if(![200,409].includes(response.status)&&!(response.status===401&&!active))errors.push([response.status,path]);
   return route.fulfill({status:response.status,json:await response.json()});
  });
  const open=async title=>{
   await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent(title));
   await page.locator('.identity-chip').filter({hasText:'A01'}).waitFor({timeout:45000});
  };
  return {page,open,drop:()=>{drop=true},logout:async()=>{
   await endSchoolSession(pool,roster.iss,session.sessionId);active=false;
   await page.evaluate(()=>window.dispatchEvent(new Event('online')));
   await page.locator('.auth-screen').waitFor();
   assert.equal(await page.locator('.role-center,.user-directory,.organization-manager,.admin-account-directory').count(),0);
  }};
 }
 const [a,b]=await Promise.all([device(),device()]);
 const p=a.page,s=b.page;
 try{
  await Promise.all([a.open('用户管理'),b.open('管理员账号')]);
  const rows=p.locator('.user-directory-table tbody tr');
  await rows.nth(19).waitFor();
  assert.equal(await rows.count(),20);
  await p.getByText('共 28 条',{exact:true}).waitFor();
  await s.locator('.admin-account-directory').getByText('财务负责人',{exact:true}).waitFor();
  await s.getByLabel('管理范围筛选').selectOption('credits:manage');
  await s.locator('.admin-account-table-wrap').getByText('财务负责人',{exact:true}).waitFor();
  assert.equal(await s.locator('.admin-account-table-wrap tbody tr').count(),1);
  await btn(p,'下一页').click();
  await rows.nth(7).waitFor();
  assert.ok(requests.some(r=>r.page==='2'&&r.revision==='1'));
  await btn(p,'上一页').click();
  await rows.nth(19).waitFor();
  await replaceRoster(pool,{...roster,revision:2,accounts:roster.accounts.filter(u=>u.id!=='student19')});
  await btn(p,'下一页').click();
  await p.getByText('共 27 条',{exact:true}).waitFor();
  await p.getByLabel('搜索用户').fill('学生甲');
  await rows.getByText('学生甲',{exact:true}).waitFor();
  await btn(rows,'详情').click();
  await p.getByRole('dialog',{name:'账号详情'}).getByText('S001',{exact:true}).waitFor();
  await p.keyboard.press('Escape');
  a.drop();
  await p.getByLabel('搜索用户').fill('学生乙');
  await p.getByText(/学校名册读取失败/).waitFor();
  assert.equal(await rows.count(),0);
  await p.evaluate(()=>window.dispatchEvent(new Event('online')));
  await rows.getByText('学生乙',{exact:true}).waitFor();
  for(const page of [p,s])assert.equal(await page.getByRole('button',{name:/编辑|重置密码|新增|导入|停用|保存/}).count(),0);
  await a.open('组织管理');
  await p.locator('.organization-manager tbody tr').getByText('27',{exact:true}).waitFor();
  assert.equal(await p.locator('.organization-manager tbody tr').count(),1);
  await btn(p,'详情').click();
  await p.getByRole('dialog',{name:'组织详情'}).getByText('直属班级（2）',{exact:true}).waitFor();
  await btn(p,'查看直属用户').click();
  await p.getByText('共 27 条',{exact:true}).waitFor();
  await b.open('用户与权限');
  await btn(s,'directory:read').click();
  await btn(s,'展开全部').click();
  assert.equal(await s.locator('.role-tree-children input:checked').count(),4);
  assert.equal(await s.locator('.role-center input[type=checkbox]:enabled').count(),0);
  assert.equal(await s.getByRole('button',{name:/添加角色|保存权限/}).count(),0);
  await a.logout();
  assert.equal(await rows.count(),0);
  assert.equal(await btn(s,'directory:read').count(),1);
  await b.logout();
  assert.deepEqual(errors,[]);
 }catch(e){
  t.diagnostic(JSON.stringify({errors,requests:requests.slice(-5)}));
  for(const page of [p,s])t.diagnostic((await page.locator('body').innerText()).slice(-375));
  throw e;
 }
});
