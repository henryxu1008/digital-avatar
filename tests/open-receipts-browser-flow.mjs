// Run only with the real shared open API suite; the signed test account is the
// sole substituted identity. Both the dashboard and audit use production HTTP.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright';
import {createServer} from 'vite';
export async function verifyOpenReceipts(web,env,grant,trace){
 const vite=await createServer({cacheDir:'node_modules/.vite-open-receipts-real',
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await vite.listen();
 const site='http://127.0.0.1:'+vite.httpServer.address().port,api='http://127.0.0.1:'+web.port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 try{
  for(const finance of [true,false]){
   const page=await browser.newPage({viewport:finance?{width:1260,height:800}:{width:390,height:844},serviceWorkers:'block'});
   const permissions=['open:manage',...(finance?['credits:manage']:[])],auth=web.client.authorization('A001',{permissions});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',async route=>{
    const r=route.request(),u=new URL(r.url());
    if(u.origin!==site)return route.abort();
    if(r.isNavigationRequest()){const res=await route.fetch();return route.fulfill({response:res,body:(await res.text()).replace('<head>','<head><meta name="school-login" content="oidc">')})}
    if(!u.pathname.startsWith('/api/'))return route.continue();
    if(u.pathname==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'test-open',expiresAt:Math.floor(Date.now()/1000)+300}});
    if(u.pathname==='/api/school/changes')return route.fulfill({status:204});
    assert.equal(r.headers()['x-school-session'],'test-open');
    const reply=await fetch(api+u.pathname+u.search,{method:r.method(),body:r.postDataBuffer()??undefined,
     headers:{authorization:auth,origin:env.PLATFORM_ORIGIN,'content-type':'application/json','x-teaching-actor':r.headers()['x-teaching-actor']||''}});
    await route.fulfill({status:reply.status,body:await reply.text(),contentType:'application/json'});
   });
   await page.goto(site+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('开放平台概览'));
   const main=page.getByRole('main');await main.getByRole('heading',{name:'本校开放调用回执'}).waitFor();
   assert.equal(await main.locator('.ometrics section').filter({hasText:'累计已接收'}).locator('strong').innerText(),'4');
   await main.getByRole('button',{name:'调用与审计',exact:true}).click();
   await main.getByRole('textbox',{name:'搜索开放调用回执'}).fill(trace);
   const row=main.getByRole('row').filter({hasText:grant});
   assert.ok((await row.innerText()).includes(trace));
   assert.equal(await main.getByRole('columnheader',{name:'已确认扣分'}).count(),finance?1:0);
   if(finance)assert.ok(Number(await row.locator('td').last().innerText())>0);
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{await browser.close();await vite.close()}
}
