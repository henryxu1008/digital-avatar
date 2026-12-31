import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {preview,createServer} from 'vite';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

test('upstream pages use the school projection, never a demo account or archived replacement', {timeout:90000},async t=>{
 const dir=fileURLToPath(new URL('../dist/',import.meta.url));
 const built=process.argv.includes('--production');
 const site=built?await preview({preview:{host:'127.0.0.1',port:0},logLevel:'error',build:{outDir:dir}}):
  await createServer({server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 if(!built)await site.listen();
 t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 if(!built)for(const path of ['market-admin/index.html','src/remote-teaching/App.tsx','src/market-open-grants.tsx?raw']){
  const response=await fetch(origin+'/archive/pre-upstream-pages/'+path);
  assert.equal(response.status,403);
  await response.body?.cancel();
 }
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 t.after(()=>browser.close());
 const errors=[];
 const roles=[
  ['教师端','作业与测验',[]],['学生端','作业与测验',[]],['管理端','内容审核',['content:review']],['管理端','敏感词与策略',['safety:manage']],
  ['教师端','我的作品',[]],['管理端','应用管理',['open:manage']],['管理端','模型管理',['models:manage']]
 ];
 for(const [role,action,permissions] of roles){
  const context=await browser.newContext({serviceWorkers:'block'});
  const page=await context.newPage();page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  const calls=[],works=[];let active=true,firstRead=role==='学生端';
  const account={school:'fixture',name:'授权账号',userId:'school-user',role,permissions,courses:role==='管理端'?[]:[
   {id:33,name:'授权课程',term:'秋季',className:'授权班级',groupId:'G',phase:'进行中',questions:[],rosterVersion:2,bankVersion:1,pendingInterventions:0,
    ...(role==='教师端'?{students:[{id:'student-1',name:'学员'}]}:{})}]};
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url());
   if(url.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){
    const response=await route.fetch();
    const html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   const path=url.pathname;
   if(!path.startsWith('/api/'))return route.continue();
   calls.push(path);
   if(path==='/api/school/session')return route.fulfill({json:active?{authenticated:true,sessionTag:'school-test',expiresAt:Math.floor(Date.now()/1000)+120}:{authenticated:false}});
   if(r.headers()['x-school-session']!=='school-test'||r.headers().authorization)errors.push('wrong session '+path);
   if(!active)return route.fulfill({status:401,json:{}});
   if(path==='/api/teaching/v1/me'&&firstRead){firstRead=false;return route.abort('internetdisconnected')}
   if(path==='/api/teaching/v1/me')return route.fulfill({json:account});
   if(path.endsWith('/works'))return route.fulfill({json:{items:[],page:1,total:0,pageSize:100}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path==='/api/market')return route.fulfill({json:{items:[],actorId:account.userId}});
   if(path==='/api/skill-gateway')return route.fulfill({json:{revision:0,models:[]}});
   if(path==='/api/payments')return route.fulfill({json:{pointsPerYuan:100}});
   if(path==='/api/account-credits')return route.fulfill({json:{balance:0,pending:false,accountId:account.userId,entries:[]}});
   if(path==='/api/community-learning'){
    const actorId=account.userId;
    if(r.method()==='POST'){
     if(r.postDataJSON().content!=='已验证笔记正文')errors.push('wrong source');
     return route.fulfill({json:{actorId,result:{id:'verified'}}});
    }
    const sources=[{id:'school-note:1:1',type:'学习笔记',kind:'学习笔记',title:'本人笔记',content:'已验证笔记正文'}];
    return route.fulfill({json:{actorId,sources,ids:[]}});
   }
   if(path==='/api/community-publications'){
    if(r.method()==='POST'){
     const {action,id,expectedRevision,work,snapshotId,consent}=r.postDataJSON();
     if(action!=='draft'||expectedRevision!==0||snapshotId!=='verified'||consent)errors.push('unexpected publication');
     const result={...work,id,snapshotId,serverManaged:true,ownerId:account.userId,status:'草稿',updatedAt:new Date().toISOString(),history:[],serverRevision:1};
     works.push(result);
     return route.fulfill({json:{result}});
    }
    return route.fulfill({json:{works,actorId:account.userId}});
   }
   if(path==='/api/content-safety')return route.fulfill({json:{current:{rules:[],version:1,policies:{},action:'初始化',time:new Date().toISOString()},versions:[]}});
   return route.fulfill({status:503,json:{error:'测试未启用此服务'}});
  });
  await page.addInitScript(()=>{localStorage.setItem('digital-avatar-demo-v2','demo-data-must-not-open')});
  const api=({'内容审核':'/api/community-publications','敏感词与策略':'/api/content-safety','应用管理':'/api/market','模型管理':'/api/skill-gateway'})[action];
  const sent=api?page.waitForRequest(r=>new URL(r.url()).pathname===api).then(()=>true,()=>false):undefined;
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(action));
  try{
   if(role==='学生端'){
    await page.locator('.auth-screen').waitFor();
    assert.equal(await page.locator('input[type=password]').count(),0);
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
   }
   await page.getByRole('navigation',{name:role+'导航'}).waitFor();
   await page.locator('main').getByText(action==='内容审核'?'作品公开审核':action,{exact:true}).first().waitFor();
   if(action==='我的作品'){
    await page.getByRole('button',{name:/创建作品/}).click();
    const dialog=page.getByRole('dialog',{name:'作品编辑'});
    await dialog.getByText('本人笔记',{exact:true}).first().click();
    await dialog.locator('.community-work-fields input').fill('校园作品');
    await dialog.locator('.community-work-fields textarea').fill('仅草稿');
    await dialog.getByRole('button',{name:'保存草稿',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    await page.reload();
    await page.getByText('校园作品',{exact:true}).first().waitFor();
    assert.equal(works.length,1);
    assert.equal(works[0].sourceType,'学习笔记');
   }
   if(role==='管理端'){
    assert.ok(await sent,action);
    assert.ok(calls.includes(api),calls.join(','));
    assert.ok(!calls.some(p=>p.endsWith('/works')));
   }else assert.ok(calls.includes('/api/teaching/v1/courses/33/works'));
   assert.equal(await page.evaluate(()=>localStorage.getItem('digital-avatar-demo-v2')),'demo-data-must-not-open');
   active=false;
   await page.evaluate(()=>window.dispatchEvent(new Event('online')));
   await page.locator('.auth-screen').waitFor();
   assert.equal(await page.locator('input[type=password]').count(),0);
   assert.equal(await page.locator('.menu-scroll').count(),0);
   assert.deepEqual(errors,[]);
  }catch(e){
   throw Error(JSON.stringify({role,action,errors,calls,body:(await page.locator('body').innerText()).slice(0,450)})+' '+e.message);
  }finally{await context.close()}
 }
});
