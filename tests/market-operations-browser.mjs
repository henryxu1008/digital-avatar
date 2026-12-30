import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
import getPort from 'get-port';
import {createServer} from 'vite';
import {buyer,seller,operator,services,iss,setup,task} from './market-operations-fixture.mjs';
import {marketOperations,recoverMarketOperations} from '../server/teaching/market-operations.ts';

// Only the outer login, product catalog and P3 task are fixtures. Requests
// from each browser execute operations on the migrated database as Web.
test('market operations UI · lost acknowledgement, seller reply, moderation and simulated refund',async t=>{
 const {pool,web,peer}=await setup(t);
 const completed=await task(pool,'completed'),failed=await task(pool,'failed');
 const product={state:'live',id:'painting',version:1,revision:1,name:'绘画课',description:'水彩',audience:'public',
  ownerId:seller.sub,model:'test',avatarName:'课堂小助手',inputRate:'1',outputRate:'1',allowOpen:false};
 const itemPath='?service=painting&version=1';
 const server=await createServer({cacheDir:'node_modules/.vite-market-operations',logLevel:'error',
  optimizeDeps:{entries:['src/bootstrap.tsx','src/service-market.tsx']},
  server:{host:'127.0.0.1',port:await getPort({host:'127.0.0.1'}),strictPort:true,hmr:false}});
 let browser;
 try{
  await server.listen();
  browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
  const errors=[],receipts=[];
  const button=(p,name)=>p.getByRole('button',{name,exact:true});
  const visible=(p,text)=>p.getByText(text,{exact:true}).first().waitFor();
  const refresh=p=>button(p.locator('.market-ops'),'刷新').click();
  const card=(p,body)=>p.locator('.market-ops article').filter({hasText:body});
  async function device(actor,path='?market',db=peer){
   const page=await browser.newPage({viewport:{width:410,height:860}});
   page.setDefaultTimeout(30000);
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',async route=>{
    const req=route.request(),key=new URL(req.url()).pathname;
    if(!req.url().startsWith(server.resolvedUrls.local[0]))return route.abort();
    const ok=(json,status=200)=>route.fulfill({status,json});
    if(req.resourceType()==='document'){
     const res=await route.fetch();
     return route.fulfill({response:res,body:(await res.text()).replace('<head>',
      '<head><meta name="service-market" content="enabled"><meta name="school-login" content="oidc">')});
    }
    if(!key.startsWith('/api/'))return route.continue();
    if(key==='/api/school/session')return ok({authenticated:true,expiresAt:Math.floor(Date.now()/1000)+3600,sessionTag:actor.sub});
    const {actorId,...cmd}=req.postDataJSON();
    if(key!=='/api/market'||req.headers()['x-school-session']!==actor.sub)return ok({error:'wrong session'},401);
    if(cmd.action==='state')return ok({actor,items:[product],reviews:[],mine:[],calls:[],models:[],avatars:[],earnings:[]});
    if(cmd.action==='detail')return ok({item:product});
    if(actorId!==actor.sub||!cmd.action.startsWith('ops-'))return ok({error:'unexpected request'},400);
    try{
     const receipt=await marketOperations(db,actor,cmd,services);
     if(cmd.kind==='lead'){
      receipts.push({requestId:cmd.requestId,...receipt});
      if(receipts.length===1)return route.abort('connectionreset');
     }
     return ok(receipt);
    }catch(error){
     if(!error.status)errors.push(error.message);
     return ok({error:error.message},error.status||500);
    }
   });
   await page.goto(server.resolvedUrls.local[0]+path,{waitUntil:'domcontentloaded',timeout:90000});
   await page.locator('.sm').waitFor({timeout:60000});
   return page;
  }
  const client=await device(buyer,itemPath,web);
  await button(client,'咨询留资').click();
  await client.getByLabel('咨询留资',{exact:true}).fill('预约观摩课');
  await button(client,'提交').click();
  await button(client,'按原内容重试').waitFor();
  await client.context().setOffline(true);
  await visible(client,'连接中断，恢复后将重新核对授权。');
  await client.context().setOffline(false);
  await button(client,'按原内容重试').click();
  // A read can already see the committed row while the retried POST is in
  // flight. Wait for the command acknowledgement, not the list or busy UI.
  await visible(client,'已收到服务端回执。');
  await visible(client,'预约观摩课');
  await button(client,'按原内容重试').waitFor({state:'hidden'});
  assert.equal(receipts.length,2);assert.deepEqual(receipts[0],receipts[1]);
  const author=await device(seller);
  await button(author,'服务运营').click();
  const lead=card(author,'预约观摩课');
  await lead.getByLabel('处理说明').fill('周三下午见');
  await button(lead,'跟进').click();
  await visible(lead,'跟进中');
  await refresh(client);
  const own=card(client,'预约观摩课');
  await visible(own,'跟进中');
  await button(own,'处理历史').click();
  await visible(own,'周三下午见');
  assert.equal(await own.count(),1);
  await button(client,'买家作品').click();
  await client.locator('.market-ops form select').selectOption(completed);
  await client.getByLabel('买家作品',{exact:true}).fill('色彩与明暗');
  await button(client,'提交').click();
  await visible(client,'待审核');
  const moderator=await device(operator);
  await button(moderator,'服务运营').click();
  await button(card(moderator,'色彩与明暗'),'审核通过').click();
  await visible(moderator,'已发布');
  await refresh(client);await visible(client,'已发布');
  await button(client,'实训订单').click();
  await client.getByLabel('模拟报价').fill('2');
  await button(client,'生成模拟订单').click();
  const order=card(client,'实训订单');
  await order.locator('select').selectOption(failed);
  await button(order,'确认模拟扣款').click();
  await visible(order,'履约中');
  assert.equal((await recoverMarketOperations(peer,iss)).settled,1);
  await refresh(client);await visible(order,'已退款');
  assert.match(await order.innerText(),/模拟余额 100/);
  assert.equal(await client.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  assert.deepEqual(errors,[]);
 }finally{await browser?.close();await server.close()}
});
