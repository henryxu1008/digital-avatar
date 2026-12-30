import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {existsSync} from 'node:fs';

test('upstream school credit pages use course receipts and the authorized finance directory',{timeout:120000},async t=>{
 const site=await createServer({server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();
 t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 t.after(()=>browser.close());
 const errors=[],requests=[],grants=[],receipts=[],codes=[];
 let revision=null;
 const time=new Date().toISOString();
 for(const [role,action,userId] of [['教师端','课程积分发放','T001'],['教师端','课程积分发放','T001'],['学生端','实验积分','S001'],['管理端','额度与兑换码','A001'],['管理端','积分与账务','A001']]){
  const context=await browser.newContext({serviceWorkers:'block'});
  const page=await context.newPage();page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  const account={school:'fixture',name:'授权账号',userId,role,permissions:role==='管理端'?['credits:manage']:[],
   courses:role==='管理端'?[]:[33,34].map(id=>({id,name:'授权课程',term:'秋季',className:'授权班级'+id,groupId:'G',
    phase:'进行中',questions:[],rosterVersion:2,bankVersion:1,pendingInterventions:0,
    ...(role==='教师端'?{students:[{id:id===33?'S001':'S002',name:'学员'+id}]}:{})}))};
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'credit-test',expiresAt:Math.floor(Date.now()/1000)+120}});
   if(r.headers()['x-school-session']!=='credit-test'||r.headers().authorization)errors.push('wrong session '+path);
   if(path==='/api/teaching/v1/me')return route.fulfill({json:account});
   if(path.endsWith('/works'))return route.fulfill({json:{items:[],page:1,total:0,pageSize:100}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path!=='/api/account-credits')return route.fulfill({status:503,json:{}});
   if(r.method()==='GET')return route.fulfill({json:{accountId:userId,balance:20,pending:false}});
   const body=r.postDataJSON();
   requests.push(body);
   if(body.actorId!==userId)errors.push('wrong account '+body.action);
   switch(body.action){
    case 'course-transfer':
     revision=body.id;
     for(const {ids,courseId} of body.batches)receipts.push({id:revision+':'+courseId,courseId,ids,time,each:body.amount,amount:body.amount*ids.length});
     return route.abort('connectionreset');
    case 'course-receipts':return route.fulfill({json:{records:receipts,revision,unseen:!!revision,next:0}});
    case 'ledger':return route.fulfill({json:{entries:[{id:'1',amount:2,time,reason:'课程发放',courseId:33},{id:'2',amount:1,time,reason:'其他'}],next:null}});
    case 'credit-directory':return route.fulfill({json:{rows:[{id:'T001',role:'教师端',name:'授权教师',balance:0}],accounts:1,balance:0,total:1,pages:1,current:1}});
    case 'credit-grants':return route.fulfill({json:body.automatic?{rows:[],next:null}:{records:grants,next:0}});
    case 'grant':grants.push({...body,time});return route.fulfill({json:{applied:true,id:body.id,count:1}});
    case 'code-list':return route.fulfill({json:{codes,next:0}});
    case 'code-create':codes.push({...body,enabled:true,version:1,uses:0});return route.fulfill({json:{amount:body.amount}});
    case 'code-toggle':codes[0].enabled=body.enabled;return route.fulfill({json:{}});
    case 'balances':return route.fulfill({json:{balances:[{id:'T001',balance:12}]}});
    default:return route.fulfill({status:503,json:{}});
   }
  });
  await page.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(action));
  const button=name=>page.getByRole('button',{name,exact:true});
  try{
   if(role==='教师端'){
    if(!revision){
     await page.locator('.tc-course-bar select').selectOption('group:G');
     await button('选择全部班级').click();
     await page.locator('.tc-list-head input').check();
     await page.locator('.tc-amount-panel input').fill('2');
     await button('核对发放').click();await button('确认发放').click();
    }
    await page.getByRole('heading',{name:'我的发放记录'}).waitFor();
    await page.locator('.teacher-credit tbody tr').nth(1).waitFor();
    assert.equal(await page.locator('.teacher-credit tbody tr').count(),2);
    assert.equal(requests.filter(r=>r.action==='course-transfer').length,1);
    assert.deepEqual(requests.find(r=>r.action==='course-transfer').batches,[
     {courseId:33,rosterVersion:2,ids:['S001']},{courseId:34,rosterVersion:2,ids:['S002']}]);
   }else if(role==='学生端'){
    await page.getByLabel('流水课程').selectOption('33');
    await page.locator('.wallet-table').getByText('课程发放').waitFor();
    assert.equal(await page.locator('.wallet-table tbody tr').count(),1);
   }else if(action==='积分与账务'){
    await page.locator('.cw-table-scroll').getByText('12',{exact:true}).waitFor();
    await button('查看流水').click();
    await page.locator('.cw-table-scroll').getByText('课程发放').waitFor();
    assert.ok(requests.some(r=>r.action==='ledger'&&r.actorId==='A001'&&r.accountId==='T001'&&r.paged));
   }else{
    await page.locator('.cw-account input').check();
    await page.locator('.cw-summary input[type="number"]').fill('3');
    await button('核对发放').click();await button('确认发放').click();
    await page.locator('.cw-dialog').waitFor({state:'hidden'});
    await button('发放记录').click();
    await button('查看详情').click();
    await page.locator('.cw-dialog').getByText('授权教师',{exact:false}).first().waitFor();
    assert.equal(grants.length,1);assert.equal(grants[0].previous,0);assert.deepEqual(grants[0].ids,['T001']);
    await page.keyboard.press('Escape');
    await button('兑换码').click();await button('创建兑换码').click();
    const dialog=page.getByRole('dialog',{name:'创建兑换码'});
    await dialog.getByLabel('兑换码',{exact:true}).fill('SCHOOL-123');
    await dialog.getByLabel('积分数量').fill('8');await dialog.getByLabel('可兑换人数').fill('2');
    await dialog.locator('input[type="datetime-local"]').fill('2050-10-20T14:30');
    await dialog.getByRole('button',{name:'创建兑换码'}).click();
    await button('停用').click();
    await page.locator('.cw-dialog .cw-primary').click();
    await button('启用').waitFor();
    assert.deepEqual(codes.map(r=>r.code),['SCHOOL-123']);
    assert.ok(requests.some(r=>r.action==='code-toggle'&&r.version===1&&!r.enabled));
   }
   assert.deepEqual(errors,[]);
  }catch(e){
   throw Error(JSON.stringify({role,errors,requests:requests.map(r=>r.action),body:(await page.locator('body').innerText()).slice(-600)}),{cause:e});
  }finally{await context.close()}
 }
});
