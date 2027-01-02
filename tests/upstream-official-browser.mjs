import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import test from 'node:test';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {iss,setup,operator,buyer} from './market-operations-fixture.mjs';
import {teachingBase} from '../shared/request-limits.mjs';
import {marketRequest} from '../server/teaching/market.ts';
import {recoverPublications} from '../server/teaching/market-publication.ts';

const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
const dialog=p=>p.getByRole('dialog',{name:'官方智能分身配置'});
const title='官方学习问答';
const card=p=>p.locator('.official-card').filter({hasText:title});

test('upstream official text agent retains a lost draft receipt, rejects conflicting edits on another device and publishes one version',
 {timeout:180000},async t=>{
 const {pool,web,peer}=await setup(t);
 const admin={...operator,permissions:['products:manage','memory:manage']};
 const model={model:'本机测试模型',modelId:1,revision:2,inputRate:'2',outputRate:'3'};
 // The operations fixture seeds a placeholder product with an empty spec
 // for feedback tests. Admin review also reads withdrawn products. Add a
 // complete immutable version so its model and selection can be projected.
 await pool.query("INSERT INTO teaching.market_versions VALUES($1,'painting',2,'绘画课','水彩',$2,'fixture')",
  [iss,{model,selection:{},avatarName:'教师',resources:[],audience:'public',allowOpen:false,
   inputRate:'2',outputRate:'3',commissionRate:15,commissionVersion:'1'}]);
 await pool.query("UPDATE teaching.market_products SET state='withdrawn',revision=2,version=2 WHERE iss=$1 AND id='painting'",[iss]);
 const config={issuer:iss,oidc:false,paused:false,dispatch:true,open:false,commissionRate:15,commissionVersion:'1',
  models:async()=>[model],copies:{deliver:async()=>{},verify:async()=>true}};
 const site=await createServer({cacheDir:'node_modules/.vite-upstream-official',
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error',
  plugins:[{name:'official-school-fixture',transformIndexHtml:()=>[
   {tag:'meta',attrs:{name:'school-login',content:'oidc'},injectTo:'head-prepend'},
   {tag:'meta',attrs:{name:'service-market',content:'enabled'},injectTo:'head-prepend'}]}]});
 await site.listen();
 t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const devices=[],edits=[],errors=[],memoryReads=[];
 let drop=true;
 async function device(db){
  const p=await browser.newPage({serviceWorkers:'block'});
  devices.push(p);
  p.setDefaultTimeout(14000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>d.accept());
  const session='official-test-'+devices.length;
  // Only the campus login, model catalogue and the external delivery target
  // are simulated. Both editors use the same PostgreSQL school and Web role.
  await p.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:session,expiresAt:Math.floor(Date.now()/1000)+300}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path===teachingBase+'/me')return route.fulfill({json:{school:iss,userId:admin.sub,name:'商品管理员',
    role:admin.role,permissions:admin.permissions,courses:[]}});
   if(path==='/api/skill-gateway'&&r.postDataJSON()?.action==='memory'){memoryReads.push(r.postDataJSON());return route.fulfill({status:503,json:{error:'fixture'}})}
   if(path!=='/api/market')return route.fulfill({status:503,json:{}});
   const request=r.postDataJSON(),headers=r.headers();
   if(headers['x-school-session']!==session||headers.authorization||request.actorId!==admin.sub){
    errors.push('incorrect campus identity');
    return route.fulfill({status:403,json:{error:'校园身份不符'}});
   }
   try{
    const result=await marketRequest(db,admin,request,config);
    if(request.action==='official-save'){
     edits.push({request,result,status:200});
     if(drop){drop=false;return route.abort()}
    }
    return route.fulfill({json:result});
   }catch(error){
    if(request.action==='official-save')edits.push({request,status:error.status,message:error.message});
    if(!error.status)errors.push([request.action,error.stack]);
    return route.fulfill({status:error.status||500,json:{error:error.message}});
   }
  });
  await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('商品管理'),{timeout:60000});
  await p.getByRole('navigation',{name:'管理端导航'}).waitFor({timeout:45000});
  const listing=p.waitForResponse(r=>r.url()===origin+'/api/market'&&r.request().postDataJSON()?.action==='official-list');
  await button(p,'官方智能分身').click();
  assert.equal((await listing).status(),200);
  return p;
 }
 async function edit(p){
  await button(card(p),'编辑分身').click();
  const d=dialog(p);
  assert.equal(await d.getByLabel('分身名称').inputValue(),title);
  return d;
 }
 try{
  const first=await device(web);
  await button(first,'创建官方分身').click();
  const create=dialog(first);
  await create.getByLabel('分身名称').fill(title);
  await create.getByLabel('用途说明').fill('讲解课程基础知识');
  await create.getByLabel('任务指引').fill('请准确解释知识点并给出例子');
  await create.getByLabel('开场白').fill('欢迎提问');
  await button(create,'保存草稿').click();
  await create.waitFor({state:'hidden'});
  await card(first).waitFor();
  assert.equal(drop,false);
  assert.equal(edits.length,2);
  assert.deepEqual(edits[1],edits[0]);
  const {id}=edits[0].result;
  assert.equal(edits[0].result.revision,1);
  const second=await device(peer);
  const editors=await Promise.all([edit(first),edit(second)]);
  for(const [i,d] of editors.entries()){
   assert.equal(await d.getByLabel('用途说明').inputValue(),'讲解课程基础知识');
   assert.equal(await d.getByLabel('任务指引').inputValue(),'请准确解释知识点并给出例子');
   await d.getByLabel('用途说明').fill('第'+(i+1)+'台设备更新');
  }
  // Each editor has already read the same immutable version.
  await Promise.all(editors.map(d=>button(d,'保存草稿').click()));
  const failed=await Promise.race(editors.map(async(d,i)=>{await d.getByRole('alert').waitFor();return i}));
  await editors[1-failed].waitFor({state:'hidden'});
  const race=edits.filter(e=>e.request.expectedRevision===1);
  assert.deepEqual(race.map(e=>e.status).sort(),[200,409]);
  const winner=race.find(e=>e.status===200);
  assert.equal(winner.result.revision,2);
  assert.equal(await editors[failed].getByLabel('用途说明').inputValue(),'第'+(failed+1)+'台设备更新');
  const third=await device(peer);
  const publish=await edit(third);
  assert.equal(await publish.getByLabel('用途说明').inputValue(),winner.request.draft.agent.intro);
  await button(publish,'能力配置').click();
  await publish.getByLabel('对话模型').selectOption(String(model.modelId));
  await button(publish,'发布设置').click();
  await publish.getByLabel('计费方式').selectOption('product');
  await publish.getByLabel(/输入费率/).fill('2');
  await publish.getByLabel(/输出费率/).fill('3');
  await button(publish,'保存并发布').click();
  await publish.waitFor({state:'hidden'});
  const commands=edits.filter(e=>e.request.operation==='publish');
  assert.equal(commands.length,1);
  assert.equal(commands[0].request.draft.modelRevision,model.revision);
  assert.equal(commands[0].result.revision,3);
  await recoverPublications(web,iss,config.copies);
  const detail=await marketRequest(peer,buyer,{actorId:buyer.sub,action:'detail',id,version:3},config);
  assert.equal(detail.item.name,title);
  assert.equal(detail.item.description,winner.request.draft.agent.intro);
  assert.equal(detail.item.ownerId,'platform');
  assert.ok(!JSON.stringify(detail.item).includes('请准确解释知识点'));
  const reader=await device(web);
  await card(reader).getByText('已发布',{exact:true}).waitFor();
  await button(card(reader),'查看记忆').click();
  await reader.getByText('此官方分身的正式访客互动记忆尚未开放，不展示全校或其他分身的记忆数据。',{exact:true}).waitFor();
  await reader.reload();
  await reader.getByRole('heading',{name:'官方分身记忆',exact:true}).waitFor();
  assert.deepEqual(memoryReads,[]);
  const generalRead=reader.waitForResponse(r=>r.url().endsWith('/api/skill-gateway')&&r.request().method()==='POST'&&r.request().postDataJSON()?.action==='memory');
  await reader.getByRole('navigation',{name:'管理端导航'}).locator('button[aria-current="page"]').click();
  await generalRead;
  assert.equal(memoryReads[0]?.op,'state');
  await reader.getByRole('heading',{name:'官方分身记忆',exact:true}).waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const p of devices)t.diagnostic((await p.locator('body').innerText()).slice(-600));
  t.diagnostic(JSON.stringify({errors,edits:edits.map(e=>[e.request.operation,e.request.expectedRevision,e.status,e.message])}));
  throw error;
 }finally{
  try{await Promise.all(devices.map(p=>p.unrouteAll({behavior:'wait'})))}
  finally{await browser.close()}
 }
});
