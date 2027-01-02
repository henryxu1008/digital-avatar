import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';

const server=await createServer({cacheDir:'node_modules/.vite-upstream-market',server:{host:'127.0.0.1',port:await getPort({host:'127.0.0.1'}),strictPort:false,hmr:false},logLevel:'error',
 plugins:[{name:'market-workspace-fixture',transformIndexHtml(){return [{tag:'meta',attrs:{name:'school-login',content:'oidc'},injectTo:'head-prepend'},
  {tag:'meta',attrs:{name:'service-market',content:'enabled'},injectTo:'head-prepend'}]}}]});
let browser;
try{
 await server.listen();
 const origin='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const actor={sub:'visitor-'+randomUUID(),role:'访客端',permissions:['browse','invoke']};
 const product={id:'personal-'+randomUUID(),version:1,name:'原页测试服务',description:'答疑',state:'live',category:'高阶训练',
  capabilityNotice:'此版本仅支持文字输入与答复，图片、音频和视频生成暂不可用。',ownerId:'T001',ownerRole:'教师端',avatarName:'教师',inputRate:'1',outputRate:'2',audience:'public'};
 const events=[],requests=[],errors=[],probes=[],statusChecks=[],visits=new Set();
 const cutoff=new Date().toISOString(),historical=[];
 const reopened=Promise.withResolvers(),releaseReload=Promise.withResolvers();
 let interruptedId,priorReceipt,oldReceipt;
 let call,charge,withdrawn=false,drop=true,interrupted=false;
 async function device(share=false){
  const p=await browser.newPage();
  p.setDefaultTimeout(12000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  p.on('response',res=>{if(res.status()>=500&&!res.url().includes('/api/'))console.error(res.status(),new URL(res.url()).pathname)});
  await p.route('**/api/school/session',route=>route.fulfill({json:{authenticated:false}}));
  await p.route('**/api/market',route=>{errors.push('visitor sent a campus request');return route.abort()});
  await p.route('**/api/market/public',async route=>{
   assert.equal(route.request().headers()['x-school-session'],undefined);
   const body=route.request().postDataJSON();
   if(body.action==='state'){
    assert.equal(body.workspace,true);
    const live=!withdrawn;
    return route.fulfill({json:{actor:share?undefined:actor,categories:{revision:3,rows:[
     {name:'学习指导',enabled:true},{name:'课后训练',parent:'学习指导',enabled:true},{name:'高阶训练',parent:'课后训练',enabled:true}
    ]},items:live?[product]:[],calls:live&&call?[call]:[],charges:historical.length?historical.slice(0,100):charge?[charge]:[],
     counts:call?{[product.id+'/1']:1}:{},paused:false}});
   }
   assert.equal(body.actorId,actor.sub);
   if(body.action==='room-preference'){
    assert.equal(body.conversationId,call.conversationId);
    assert.equal(body.preferenceRevision,call.preferenceRevision);
    assert.equal(body.id,product.id);
    assert.ok(body.requestId);
    call={...call,preferenceRevision:call.preferenceRevision+1,title:body.title??call.title,
     archivedAt:body.archived===undefined?call.archivedAt:body.archived?cutoff:null};
    return route.fulfill({json:{requestId:body.requestId,conversationId:call.conversationId,preferenceRevision:call.preferenceRevision}});
   }
   if(body.action==='request-status'){
    statusChecks.push(body.requestId);
    assert.equal(body.id,product.id);assert.equal(body.version,product.version);
    if(withdrawn||oldReceipt?.requestId!==body.requestId)return route.fulfill({status:404,json:{error:'不可用'}});
    return route.fulfill({json:{id:product.id,version:product.version,requestId:oldReceipt.requestId,
      taskId:oldReceipt.taskId,conversationId:oldReceipt.conversationId,status:'completed',revision:call.revision,total:68,after:66}});
   }
   if(body.action==='room-history'){
    assert.equal(body.conversationId,call.conversationId);
    if(oldReceipt){
     assert.equal(body.revision,call.revision);
     const messages=Array.from({length:68},(_,i)=>({id:'newer-'+i,role:i%2?'分身':'用户',text:'后续原文 '+i}));
     messages[0]={id:oldReceipt.requestId,role:'用户',text:oldReceipt.question};
     messages[1]={id:oldReceipt.taskId,role:'分身',text:oldReceipt.answer,usageId:oldReceipt.requestId};
     return route.fulfill({json:{messages:messages.slice(body.start,body.start+body.size)}});
    }
    assert.equal(body.revision,6);
    const messages=Array.from({length:34},(_,i)=>({id:'response-'+i,role:i%2?'分身':'用户',text:'跨页原文 '+i}));
    messages[33].text='停止等待后收到的结果';
    return route.fulfill({json:{messages:messages.slice(body.start,body.start+body.size)}});
   }
   if(body.action==='ops-visit'){
    assert.equal(body.productId,product.id);
    assert.equal(body.version,product.version);
    assert.ok(['资源广场','分享链接'].includes(body.source));
    visits.add(body.visitId);
    return route.fulfill({json:{recorded:true}});
   }
   if(body.action==='charge-history'){
    const match=historical.filter(row=>row.requestId.includes(body.term));
    if(body.page>1)assert.equal(body.asOf,cutoff);
    return route.fulfill({json:{page:body.page,asOf:cutoff,total:match.length,units:String(match.length*15000),
     charges:match.slice((body.page-1)*15,body.page*15)}});
   }
   if(body.action==='balance')return route.fulfill({json:{points:10}});
   if(body.action==='resolve-invoke'){
    assert.equal(body.requestId,interruptedId);
    probes.push(body.requestId);
    if(probes.length===1)return route.abort();
    return route.fulfill({json:{id:body.id,version:body.version,requestId:body.requestId,
     cancelled:!priorReceipt,...priorReceipt}});
   }
   if(body.action==='invoke'){
    requests.push(body);
    if(drop){drop=false;return route.abort()}
    if(body.text==='刷新时回执未送达'){
     call={...product,requestId:body.requestId,taskId:randomUUID(),conversationId:randomUUID(),
      question:body.text,revision:2,status:'completed',answer:'刷新接回原回执',points:1.5,createdAt:new Date().toISOString()};
     charge={...call};reopened.resolve(call);await releaseReload.promise;return route.abort().catch(()=>{});
    }
    if(body.text==='停止等待'){
     assert.equal(body.conversationId,call.conversationId);
     assert.equal(body.expectedRevision,4);
     call={...call,question:body.text,taskId:randomUUID(),requestId:body.requestId,
      revision:5,status:'running',answer:undefined};
     return route.fulfill({json:call});
    }
    if(body.text==='追加一轮'){
     assert.equal(body.conversationId,call.conversationId);
     assert.equal(body.expectedRevision,2);
     call={...call,question:body.text,taskId:randomUUID(),requestId:body.requestId,
      revision:4,answer:'已接受的后续回答'};
     return route.abort();
    }
    assert.equal(body.requestId,requests[0].requestId);
    assert.equal(body.expectedCallCount,0);
    call={requestId:body.requestId,id:body.id,version:body.version,conversationId:randomUUID(),taskId:randomUUID(),
     question:body.text,revision:1,status:'queued',createdAt:new Date().toISOString()};
    return route.fulfill({json:call});
   }
   assert.equal(body.action,'task');
   assert.equal(body.taskId,call.taskId);
   if(call.question==='停止等待')return route.fulfill({json:{...call,events:[],lastSeq:0}});
   events.push(body.after);
   if(!body.after)return route.fulfill({json:{...call,events:[{kind:'delta',seq:1,text:'第一段'}],status:'running',lastSeq:1}});
   if(!interrupted){interrupted=true;return route.abort()}
   call={...call,status:'completed',answer:'核对后的回答',revision:2,points:1.5};
   charge={...call};
   return route.fulfill({json:{...call,events:[{kind:'completed',seq:2,text:''}],lastSeq:2}});
  });
  if(share){
   await p.goto(origin+'/?service='+product.id+'&version=1',{waitUntil:'commit'});
   await p.getByRole('heading',{name:product.name}).waitFor({timeout:60000}).catch(async e=>{
    console.error(errors,(await p.locator('body').innerText()).slice(0,300));throw e;
   });
   return p;
  }
  await p.goto(origin+'/?market',{waitUntil:'commit'});
  await p.getByRole('navigation',{name:'访客导航'}).waitFor({timeout:60000});
  return p;
 }
 const publicShare=await device(true);
 await publicShare.getByRole('button',{name:'开始对话'}).click();
 await publicShare.getByLabel('会话消息').waitFor().catch(async e=>{console.error((await publicShare.locator('body').innerText()).slice(0,250));throw e});
 assert.equal(requests.length,0);
 await publicShare.close();
 const first=await device();
 try{
  for(const name of ['学习指导','课后训练','高阶训练'])await first.getByRole('button',{name,exact:true}).click();
  await first.getByText('学习指导 / 课后训练 / 高阶训练',{exact:true}).first().waitFor();
  const open=p=>p.locator('article').filter({hasText:product.name}).getByRole('button',{name:'开始对话'}).click();
  const send=p=>p.getByRole('button',{name:'发送',exact:true}).click();
  // Pause precisely after IndexedDB reserves the id, before the HTTP POST.
  // Closing the page must not strand the next question behind that marker.
  const interrupt=p=>p.evaluate(async({actor,product})=>{
   const {purchase}=await import('/src/market-purchase.ts');
   const view={visitor:true,state:{actor,items:[product],calls:[],counts:{}}};
   const controller=new AbortController();
   let reserved;
   try{
    await purchase(view,{visitorId:actor.sub},'unified:'+product.id+':1',undefined,'预留中离线',
     controller.signal,id=>{reserved=id;controller.abort()});
   }catch(e){if(e.name!=='AbortError')throw e}
   return reserved;
  },{actor,product});
  interruptedId=await interrupt(first);
  assert.ok(interruptedId);
  await first.reload({waitUntil:'commit'});
  await open(first);
  await first.getByRole('status').filter({hasText:'此版本仅支持文字输入与答复'}).waitFor();
  assert.equal(await first.getByRole('button',{name:'上传文件',exact:true}).isDisabled(),true);
  await first.getByLabel('会话消息').fill('请制作一个视频：课堂介绍');
  await send(first);
  await first.getByText(/当前商品只提供文字答复/).waitFor();
  assert.equal(requests.length,0);
  assert.equal(probes.length,0);
  await first.getByLabel('会话消息').fill('相同的用户意图');
  await send(first);
  await first.getByText(/连接中断，请先核对服务记录/).waitFor();
  assert.equal(requests.length,0);
  const firstInvoke=first.waitForRequest(r=>r.url().endsWith('/api/market/public')&&r.postDataJSON()?.action==='invoke');
  await send(first);await firstInvoke;
  assert.deepEqual(probes,[interruptedId,interruptedId]);
  await first.getByText(/连接中断，请先核对服务记录/).waitFor();
  await send(first);
  await first.getByText('核对后的回答',{exact:true}).last().waitFor();
  assert.deepEqual(events,[0,1,1]);
  assert.equal(new Set(requests.map(r=>r.requestId)).size,1);
  await first.getByLabel('会话消息').fill('追加一轮');
  const second=await device();
  await second.getByRole('button',{name:'服务记录',exact:true}).click();
  await second.getByText('1.5000',{exact:true}).first().waitFor();
  await second.getByRole('button',{name:'查看会话',exact:true}).click();
  await second.getByText('核对后的回答',{exact:true}).last().waitFor();
  await second.getByLabel('会话消息').fill('追加一轮');
  await send(second);
  await second.getByText('已接受的后续回答',{exact:true}).last().waitFor();
  await second.waitForFunction(()=>document.querySelector('[aria-label="会话消息"]')?.value==='');
  // A periodic refresh between composing and clicking send cannot silently
  // authorize the same draft as another paid follow-up on the newer revision.
  await first.evaluate(()=>window.dispatchEvent(new Event('online')));
  await first.getByText('已接受的后续回答',{exact:true}).last().waitFor();
  await send(first);
  await first.getByText(/会话已在其他窗口更新/).waitFor();
  assert.equal(requests.length,3);
  // Simulate a previously accepted id outside the recent-calls window. Its
  // receipt suppresses a changed draft even without a matching catalog row.
  interruptedId=await interrupt(first);
  priorReceipt={conversationId:call.conversationId,taskId:randomUUID()};
  await send(first);
  await first.getByText(/已确认原请求被受理/).waitFor();
  assert.equal(requests.length,3);
  priorReceipt=undefined;
  await second.getByLabel('会话消息').fill('停止等待');
  const listening=second.waitForRequest(r=>r.url().endsWith('/api/market/public')&&r.postDataJSON()?.action==='task');
  await send(second);await listening;
  await second.getByRole('button',{name:'停止等待',exact:true}).click();
  await second.getByText(/已停止等待，费用和结果请从原会话/).waitFor();
  call={...call,status:'completed',answer:'停止等待后收到的结果',revision:6};
  await second.evaluate(()=>window.dispatchEvent(new Event('online')));
  await second.getByText('停止等待后收到的结果',{exact:true}).last().waitFor();
  call={...call,total:34,preferenceRevision:1};
  await second.evaluate(()=>window.dispatchEvent(new Event('online')));
  await second.getByText('跨页原文 2',{exact:true}).waitFor();
  await second.getByRole('button',{name:'上一页',exact:true}).click();
  await second.getByText('跨页原文 0',{exact:true}).waitFor();
  await second.getByRole('button',{name:'下一页',exact:true}).click();
  const menu=second.locator('.market-session-menu-trigger');
  await menu.click();
  await second.getByRole('button',{name:'重命名',exact:true}).click();
  await second.getByLabel('会话名称').fill('原会话保留');
  await second.getByLabel('会话名称').press('Enter');
  await second.getByText('原会话保留',{exact:true}).waitFor();
  await menu.click();
  second.once('dialog',d=>d.accept());
  await second.getByRole('button',{name:'归档',exact:true}).click();
  await second.getByRole('button',{name:'恢复会话',exact:true}).waitFor();
  await second.getByRole('button',{name:'恢复会话',exact:true}).click();
  await second.getByText('停止等待后收到的结果',{exact:true}).last().waitFor();
  await second.getByLabel('会话消息').waitFor();
  assert.equal(call.preferenceRevision,4);
  withdrawn=true;
  await second.evaluate(()=>window.dispatchEvent(new Event('online')));
  await second.getByText('停止等待后收到的结果',{exact:true}).last().waitFor({state:'hidden'});
  await second.getByRole('button',{name:'服务记录',exact:true}).click();
  await second.getByText('1.5000',{exact:true}).first().waitFor();
  assert.equal(await second.getByRole('button',{name:'查看会话'}).count(),0);
  assert.equal(await second.getByText(product.name).count(),0);
  assert.equal(requests.length,4);
  for(let n=0;n<105;n++)historical.push({...charge,requestId:randomUUID(),taskId:randomUUID(),conversationId:randomUUID()});
  await second.evaluate(()=>window.dispatchEvent(new Event('online')));
  await second.locator('.customer-usage-total strong').filter({hasText:'157.5000'}).waitFor();
  const nextPage=second.waitForResponse(response=>response.url().endsWith('/api/market/public')&&
   response.request().postDataJSON()?.action==='charge-history'&&response.request().postDataJSON().page===2);
  await second.locator('.customer-usage').getByRole('button',{name:'下一页',exact:true}).click();
  assert.ok((await nextPage).ok());
  await second.locator('.customer-usage').getByRole('button',{name:'上一页',exact:true}).waitFor();
  await second.locator('.customer-usage input').fill(historical[104].requestId);
  await second.waitForFunction(()=>document.querySelectorAll('.customer-usage tbody tr').length===1);
  assert.equal(await second.getByRole('button',{name:'查看会话'}).count(),0);
  assert.deepEqual(errors,[]);
  withdrawn=false;call=undefined;charge=undefined;historical.length=0;
  const third=await device(),beforeRequests=requests.length,beforeProbe=probes.length;
  await open(third);await third.getByLabel('会话消息').fill('刷新时回执未送达');await send(third);
  const receipt=await reopened.promise;
  const markers=()=>third.evaluate(()=>Object.entries(sessionStorage).filter(([k])=>k.startsWith('digital-avatar:receipt-v1:')));
  const seen=await markers();
  assert.ok(seen.some(([,v])=>JSON.parse(v).id===receipt.requestId));assert.ok(!JSON.stringify(seen).includes(receipt.question));
  // The pending receipt has fallen entirely out of the recent purchase
  // projection. Only the room's latest row remains; exact status locates
  // the older reply on its existing authorized history page.
  oldReceipt=receipt;
  call={...receipt,requestId:randomUUID(),taskId:randomUUID(),question:'最新请求',answer:'最新答复',revision:68,total:68};
  try{await third.reload({waitUntil:'domcontentloaded'})}finally{releaseReload.resolve()}
  if(await third.getByRole('navigation',{name:'访客导航'}).waitFor().then(()=>third.getByLabel('会话消息').count())===0)await open(third);
  await third.getByText('刷新接回原回执',{exact:true}).last().waitFor();
  await third.waitForFunction(id=>!Object.entries(sessionStorage).some(([k,v])=>k.startsWith('digital-avatar:receipt-v1:')&&JSON.parse(v).id===id),receipt.requestId);
  assert.equal(requests.length,beforeRequests+1);assert.equal(probes.length,beforeProbe);
  assert.ok(statusChecks.includes(receipt.requestId));
  await third.getByRole('button',{name:'下一页',exact:true}).click();
  await third.getByText('后续原文 4',{exact:true}).waitFor();
  await third.close();oldReceipt=undefined;
  console.log('Original market workspace: retry, cursor, cross-device readback and withdrawal passed.');
 }catch(error){
  console.error(errors,(await first.locator('body').innerText()).slice(0,380));
  throw error;
 }
 await first.close();
 const categories={revision:0,rows:[{name:'教学讲解',enabled:true}]};
 const publications=[];
 const offer={...product,category:'教学讲解',state:'pending',revision:1,updatedAt:new Date().toISOString(),avatarId:randomUUID(),
  avatarRevision:2,mountRevision:7,allowOpen:false,resources:['授权资料'],model:'教学模型',modelId:6,modelRevision:2};
 const decisions=[];
 async function campus(role,page){
  const p=await browser.newPage();
  p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(12000);
  const admin=role==='管理端',userId=admin?'A001':'T001',permissions=admin?['products:manage','credits:manage']:[];
  const school={school:'fixture',name:'授权账号',userId,role,permissions,courses:[]};
  await p.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin)return route.abort();
   const path=url.pathname;
   if(!path.startsWith('/api/'))return route.continue();
   const reply=json=>route.fulfill({json});
   if(path==='/api/school/session')return reply({authenticated:true,sessionTag:'school-market',expiresAt:Math.floor(Date.now()/1000)+120});
   if(path==='/api/teaching/v1/me')return reply(school);
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path==='/api/account-credits')return reply({balance:0,pending:false,accountId:userId,entries:[]});
   if(path==='/api/teaching/v1/school-tools')return reply({services:[],entries:[],records:[],categoryRevision:0});
   if(path==='/api/teaching/v1/avatars')return reply({page:1,pageSize:100,total:1,items:[
    {avatarId:offer.avatarId,revision:2,archived:false,primary:true,updatedAt:offer.updatedAt,
     name:offer.avatarName,intro:'导论',identity:'助教',style:'耐心',values:'',boundaries:''}
   ]});
   if(path==='/api/teaching/v1/avatars/'+offer.avatarId+'/resources')
    return reply({avatarId:offer.avatarId,avatarRevision:2,revision:7,links:[],unavailable:0});
   if(['/api/teaching/v1/resources','/api/teaching/v1/library-graphs'].includes(path))return reply({page:1,pageSize:100,total:0,items:[]});
   if(path!=='/api/market')return route.fulfill({status:503,json:{error:'未启用'}});
   assert.equal(req.headers()['x-school-session'],'school-market');
   const b=req.postDataJSON();
   assert.equal(b.actorId,userId);
   if(b.action==='ops-list')return reply({items:[],more:false});
   if(b.action==='ops-categories'){
    assert.equal(admin,true);
    assert.equal(b.expectedRevision,categories.revision);
    assert.equal(b.change.kind,'add');
    categories.rows.push({name:b.change.name,enabled:true,parent:b.change.parent});
    return reply({id:'market-categories',revision:++categories.revision});
   }
   if(b.action==='submit'&&!b.id){
    assert.equal(b.audience,'public');assert.equal(b.allowOpen,false);assert.equal(b.mountRevision,7);
    assert.equal(b.category,'答疑');
    publications.push(b);
    return reply({id:'personal-'+randomUUID(),revision:1,version:1});
   }
   if(b.action==='state')return reply({actor:{sub:userId,role,permissions},categories,items:[],calls:[],charges:[],counts:{},
    mine:admin?[]:[offer],reviews:admin?[offer]:[],avatars:[{avatarId:offer.avatarId,avatarRevision:2,mountRevision:7,name:offer.avatarName}],
    models:[{modelId:6,revision:2,model:offer.model}],paused:false});
   if(b.action==='ops-origins')return reply({reviews:[]});
   if(b.action==='official-list')return reply({items:[],models:[]});
   if(b.action==='earnings'){
    assert.equal(b.admin,admin);
    return reply(b.offset===undefined?{summary:{calls:1,paid:1,share:1.25,points:2,retained:0.75}}:
     {rows:[{id:'payment-1',title:offer.name,time:offer.updatedAt,ownerId:'T001',share:1.25,version:1,settlement:'approved'}]});
   }
   assert.equal(b.id,offer.id,b.action);assert.equal(b.expectedRevision,offer.revision);
   assert.ok(b.requestId);
   decisions.push(b);
   if(b.action==='submit'){
    assert.equal(b.avatarId,offer.avatarId);assert.equal(b.mountRevision,7);assert.equal(b.modelRevision,2);
    assert.equal(b.audience,'public');assert.equal(b.allowOpen,false);
    offer.version++;
   }
   offer.state=({approve:'live',withdraw:'withdrawn',submit:'pending',reject:'rejected'})[b.action];
   offer.revision++;offer.updatedAt=new Date().toISOString();
   return reply({item:offer,id:offer.id,revision:offer.revision,version:offer.version});
  });
  await p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page),{waitUntil:'commit'});
  await p.getByRole('navigation',{name:role+'导航'}).waitFor({timeout:60000});
  return p;
 }
 const review=await campus('管理端','商品管理');
 try{
  await review.getByRole('button',{name:'广场分类',exact:true}).click();
  await review.getByRole('button',{name:'添加子分类',exact:true}).click();
  await review.getByPlaceholder('输入分类名称').fill('答疑');
  await review.locator('.service-category-add').click();
  await review.getByRole('button',{name:'停用 答疑',exact:true}).waitFor();
  await review.getByRole('button',{name:'师生商品审核',exact:true}).click();
  const card=review.locator('.service-review-card').filter({hasText:offer.name});
  await card.getByRole('button',{name:'审核',exact:true}).click();
  await review.getByRole('button',{name:'审核发布',exact:true}).click();
  await card.getByText('已发布',{exact:true}).waitFor();
  const owner=await campus('教师端','技能商品');
  owner.on('dialog',d=>d.accept());
  await owner.getByRole('button',{name:'下架',exact:true}).click();
  await owner.getByRole('button',{name:'提交审核',exact:true}).click();
  await owner.locator('.training-table .status').filter({hasText:'待审核'}).waitFor();
  assert.deepEqual(decisions.map(d=>d.action),['approve','withdraw','submit']);
  await review.evaluate(()=>window.dispatchEvent(new Event('online')));
  await card.getByRole('button',{name:'审核',exact:true}).click();
  await review.getByRole('textbox',{name:/审核意见/}).fill('请修改服务说明');
  await review.getByRole('button',{name:'驳回',exact:true}).click();
  await card.getByText('审核未通过',{exact:true}).waitFor();
  assert.equal(decisions.at(-1).reason,'请修改服务说明');
  const author=await campus('教师端','我的分身');
  author.on('dialog',d=>d.accept());
  await author.getByRole('button',{name:'服务与审核',exact:true}).click();
  await author.getByRole('button',{name:'创建新服务',exact:true}).click();
  const editor=author.getByRole('dialog',{name:'新建智能服务'});
  await editor.getByLabel('服务名称',{exact:true}).fill('教学答疑');
  await editor.getByLabel('调用模型',{exact:true}).selectOption({index:1});
  await editor.getByLabel(/第 2 级分类/).selectOption('答疑');
  await editor.getByLabel(/输入费率/).fill('1');
  await editor.getByLabel(/输出费率/).fill('2');
  await editor.getByLabel('服务与交付说明',{exact:true}).fill('答疑辅导');
  await editor.getByRole('button',{name:'提交审核',exact:true}).click();
  await editor.waitFor({state:'hidden'});
  assert.equal(publications.length,1);
  const income=await campus('教师端','服务结算');
  await income.locator('.sw-table').getByText(offer.name,{exact:true}).waitFor();
  await income.getByRole('button',{name:'查看详情'}).click();
  await income.getByText('payment-1 · v1 · 复核通过，到账待核对',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('Original product review, owner withdrawal and resubmission, rejection and seller income passed.');
 }catch(e){
  for(const p of browser.contexts().flatMap(c=>c.pages()))console.error((await p.locator('body').innerText()).slice(0,500));
  console.error(errors);
  throw e;
 }
}finally{await browser?.close();await server.close()}
