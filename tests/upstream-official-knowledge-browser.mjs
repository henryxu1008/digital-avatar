import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {dirname,resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright';
import {build,preview} from 'vite';
import {replaceRoster} from '../server/teaching/roster.ts';
import {experimentSnapshot,teachingTestServer} from './teaching-test-server.mjs';

// The campus sign-in is a fixture, but every library read/authorization and
// version write goes through the real server and a fresh PostgreSQL database.
test('official library text preview uses the current authorized graph, never the previously loaded catalog text',{timeout:150000},async t=>{
 const backend=await teachingTestServer(t,{browser:false,experiments:true});
 const manager={permissions:['knowledge:manage']};
 const request=(path,options={})=>backend.request('A001',path,{overrides:manager,...options});
 const library='/library-graphs',entry='confirmed-reading',title='学校授权教学正文';
 const initial='服务端授权的第一版正文。',updated='服务端当前第二版正文。';
 const body={scope:'official',name:'校园私有参考资料',intro:'管理员治理',enabled:true,visibility:'internal',expectedRevision:0,
  entries:[{id:entry,title,enabled:true,content:initial}],entities:[],relations:[]};
 const created=await request(library,{body});
 assert.equal(created.status,200);assert.equal(created.data.revision,1);
 const detail=library+'/'+created.data.libraryId;
 const current=await request(detail);
 assert.equal(current.data.scope,'official');
 assert.equal(current.data.canEdit,true);assert.equal(current.data.entries[0].content,initial);
 assert.equal(current.cache,'no-store');
 assert.equal((await backend.request('S001',detail)).status,404);
 assert.equal((await request(detail,{overrides:{permissions:['experiments:manage']}})).status,403);

 const dist=await mkdtemp(join(tmpdir(),'avatar-official-preview-'));
 let site;
 t.after(async()=>{
  try{await site?.close()}finally{assert.equal(dirname(resolve(dist)),resolve(tmpdir()));await rm(dist,{recursive:true,force:true,maxRetries:3})}
 });
 await build({envFile:false,base:'/',build:{outDir:dist,emptyOutDir:true},logLevel:'error'});
 site=await preview({envFile:false,build:{outDir:dist},preview:{host:'127.0.0.1',port:0},logLevel:'error'});
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const session='official-preview-test';
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const reads=[],errors=[],posts=[];
 let mutateOnRead,permissions=manager.permissions;
 const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
 page.setDefaultTimeout(12000);
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',async route=>{
  const r=route.request(),url=new URL(r.url()),path=url.pathname;
  if(url.origin!==origin)return route.abort();
  if(r.isNavigationRequest()){
   const response=await route.fetch(),html=await response.text();
   return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
  }
  if(!path.startsWith('/api/'))return route.continue();
  if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:session,expiresAt:Math.floor(Date.now()/1000)+300}});
  if(path==='/api/school/changes')return route.fulfill({status:204});
  if(!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
  const headers=r.headers();
  assert.equal(headers['x-school-session'],session);assert.equal(headers.authorization,undefined);
  const forwarded=Object.fromEntries(Object.entries(headers).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key'].includes(k)));
  const graph=r.method()==='GET'&&path==='/api/teaching/v1'+detail;
  // Advance the source revision exactly when the browser tries to read an
  // already displayed row, not by waiting for an unreliable refresh interval.
  if(graph&&mutateOnRead){const mutate=mutateOnRead;mutateOnRead=undefined;await mutate()}
  const response=await fetch(backend.origin+path+url.search,{method:r.method(),body:r.postDataBuffer()??undefined,redirect:'error',
   headers:{...forwarded,origin:backend.env.PLATFORM_ORIGIN,authorization:backend.authorization('A001',{permissions})}});
  const data=await response.json();
  if(graph)reads.push({status:response.status,revision:data.model?.revision,scope:data.scope,canEdit:data.canEdit});
  if(r.method()==='POST')posts.push(path);
  return route.fulfill({status:response.status,json:data});
 });
 const open=async()=>{
  await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('知识库治理'));
  // At the mobile breakpoint the sidebar is deliberately collapsed. Wait
  // for the authorized governance content itself, not visibility of desktop navigation.
  const card=page.locator('.okw-card').filter({hasText:body.name});
  await card.waitFor({timeout:45000});
  await card.getByRole('button',{name:'查看资料'}).click();
  await page.getByRole('row').filter({hasText:title}).waitFor();
 };
 const row=page.getByRole('row').filter({hasText:title});
 const view=row.getByRole('button',{name:'查看',exact:true});
 const modal=page.getByRole('dialog',{name:'资料预览'});
 const close=()=>modal.getByRole('button',{name:'关闭',exact:true}).click();
 try{
  await open();
  const baseline=reads.length;
  await view.click();await modal.getByText(initial,{exact:true}).waitFor();
  assert.ok(reads.length>baseline,'a preview must read the real campus endpoint');
  assert.deepEqual(reads.at(-1),{status:200,revision:1,scope:'official',canEdit:true});
  await close();

  mutateOnRead=async()=>{
   const next=await request(detail,{body:{...body,expectedRevision:1,entries:[{...body.entries[0],content:updated}]}});
   assert.equal(next.status,200);assert.equal(next.data.revision,2);
  };
  await view.click();
  await page.getByText('官方知识库已更新，请重新打开。',{exact:true}).waitFor();
  assert.equal(await modal.count(),0);assert.equal(mutateOnRead,undefined);
  assert.equal(reads.at(-1).revision,2);

  await page.reload();
  // Refresh the actual catalog and re-enter at the new revision, then view at 390px.
  await page.setViewportSize({width:390,height:844});
  await open();
  await view.click();await modal.getByText(updated,{exact:true}).waitFor();
  assert.equal(await modal.getByText(initial,{exact:true}).count(),0);
  assert.deepEqual(reads.at(-1),{status:200,revision:2,scope:'official',canEdit:true});
  await close();

  // Withdraw the signed campus entitlement on the next authoritative read.
  mutateOnRead=()=>{permissions=[]};
  const denied=page.waitForResponse(res=>res.url().endsWith(detail)&&[403,404].includes(res.status()));
  await view.click();
  await denied;
  assert.equal(mutateOnRead,undefined);
  assert.equal(await modal.count(),0);
  assert.ok([403,404].includes(reads.at(-1).status));
  assert.deepEqual(posts,[],'click-to-read, stale and revoked previews cannot write or invoke any model');
  assert.deepEqual(errors,[]);
 }catch(error){
  t.diagnostic(JSON.stringify({reads,posts,errors}));
  t.diagnostic((await page.locator('body').innerText()).slice(-1200));
  throw error;
 }finally{
  try{await page.unrouteAll({behavior:'wait'})}finally{await browser.close()}
 }

 // Independent identical subject in another campus must not get the prior
 // issuer's private graph, even with the same genuine administrator permission.
 const second={...experimentSnapshot(),iss:'https://other-official-school.test'};
 await replaceRoster(backend.pool,second);
 backend.env.SKILL_SESSION_ISSUER=second.iss;await backend.restart();
 const secondRead=await request(detail,{overrides:{...manager,iss:second.iss}});
 assert.equal(secondRead.status,404);
 assert.doesNotMatch(JSON.stringify(secondRead.data),new RegExp(initial.trim()+'|'+updated.trim()));
});
