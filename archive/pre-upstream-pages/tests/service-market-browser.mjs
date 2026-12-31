import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {build,createServer} from 'vite';

// Exercise the client against a controlled HTTP boundary. The market server
// suite separately checks PostgreSQL, model dispatch and actual settlement.
const server=await createServer({cacheDir:'node_modules/.vite-service-market',logLevel:'error',
 optimizeDeps:{entries:['src/bootstrap.tsx','src/service-market.tsx']},
 server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;
try{
 await server.listen();
 const origin=server.resolvedUrls.local[0];
 const adminBuild=await build({configFile:'vite.market-admin.config.mjs',logLevel:'error',build:{write:false}});
 const assets=new Map();
 for(const file of adminBuild.output){
  if(file.type==='chunk')assert(!Object.keys(file.modules).some(id=>/\/src\/(?:main|bootstrap|remote-teaching\/App)\.tsx$/.test(id)));
  assets.set('/admin/'+(file.fileName==='index.html'?'':file.fileName),file.type==='chunk'?file.code:file.source);
 }
 assert(assets.has('/admin/'));
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const errors=[],attempts=[],calls=[],cursors=[],grants=[];
 const model={modelId:32,model:'Campus model',revision:7,inputRate:'1.5',outputRate:'2'};
 const avatar={avatarId:randomUUID(),name:'课程分身',avatarRevision:3,mountRevision:6};
 const seller={sub:'seller',role:'教师端',permissions:[]},reviewer={sub:'staff',role:'管理端',permissions:['products:manage','ops:read']};
 const buyer={sub:'student',role:'学生端',permissions:[]};
 const visitor={sub:'visitor-test',role:'访客端',permissions:['browse','lead']};
 let product,revoked=false,dropReceipt=true,dropPart=true,approved=0;
 const id='personal-'+randomUUID();
 const statement={id,version:1,ownerId:seller.sub,count:1,units:11000,digest:'b'.repeat(64)};
 const batches=[],approvals=[];
 const button=(p,name)=>p.getByRole('button',{name,exact:true});
 const visible=(p,text)=>p.getByText(text,{exact:true}).first().waitFor();
 const refresh=p=>button(p,'刷新服务市场').click();
 const assertWidth=async p=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 const meta='<meta name="service-market" content="enabled"><meta name="school-login" content="oidc">';
 async function device(account,path='?market',width=1120){
  let guest;
  const workspace=path==='admin/products'||path==='student/dashboard';
  const page=await browser.newPage({viewport:{width,height:830}});
  if(workspace)await page.addInitScript(user=>sessionStorage.setItem('digital-avatar-session-v2',user),account.sub);
  page.setDefaultTimeout(15000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),key=url.pathname;
   if(assets.has(key)){
    const src=assets.get(key);
    return route.fulfill({contentType:key.endsWith('.js')?'text/javascript':key.endsWith('.css')?'text/css':'text/html',
     body:key==='/admin/'?src.replace('<head>','<head>'+meta):src});
   }
   if(req.resourceType()==='document'){
    const response=await route.fetch();
    const marker=workspace?'<meta name="service-market" content="enabled">':meta;
    return route.fulfill({response,body:(await response.text()).replace('<head>','<head>'+marker)});
   }
   if(!key.startsWith('/api/'))return route.continue();
   const ok=(json,status=200)=>route.fulfill({status,json});
   if(key==='/api/school/session')return ok(account?{authenticated:true,expiresAt:Math.floor(Date.now()/1000)+3600,sessionTag:account.sub}:{authenticated:false});
   if(key==='/api/teaching/v1/me')return ok({userId:account.sub,school:'test',role:account.role,name:'Teacher',courses:[]});
   if(key==='/api/school/changes')return route.fulfill({status:204});
   if(!key.startsWith('/api/market'))return route.continue();
   const b=req.postDataJSON(),actor=account??guest;
   if(key==='/api/market/visitor'){
    if(b.action==='check'&&b.code==='123456')guest=visitor;
    if(b.action==='logout')guest=undefined;
    return ok({actor:guest??null});
   }
   if(key!==(account?'/api/market':'/api/market/public')||account&&!workspace&&req.headers()['x-school-session']!==account.sub)
    errors.push('Unexpected identity route: '+key);
   if(b.actorId!==undefined&&b.actorId!==actor?.sub)errors.push('Actor mismatch');
   const live=product?.state==='live'&&!(revoked&&actor===buyer);
   const finance=actor?.permissions.includes('credits:manage'),eligible=(finance||actor===seller)&&calls.length;
   if(b.action==='state')return ok({actor,items:live?[product]:[],reviews:actor?.permissions.includes('products:manage')&&product?[product]:[],
    mine:actor===seller&&product?[product]:[],avatars:[avatar],models:[model],allowOpen:true,
    settlements:eligible?{enabled:true,previews:batches.length?[]:[statement],batches}:undefined,
    calls:actor===buyer&&live?calls:[],earnings:eligible?[{id,version:1,ownerId:'seller',name:product.name,
     chargedUnits:25000,authorUnits:11000,platformUnits:14000,count:1}]:[]});
   if(b.action==='settlement-propose'&&finance){
    if(b.id!==id||b.version!==1||b.digest!==statement.digest||b.units||batches.length)errors.push('Wrong settlement preview');
    batches.push({...statement,batch:randomUUID(),status:'pending',createdAt:new Date().toISOString(),proposer:actor.sub});
    return ok(batches[0]);
   }
   if(b.action==='settlement-approve'&&finance){
    const row=batches[0];
    if(row.proposer===actor.sub||b.digest!==row.digest||b.batch!==row.batch||b.units)errors.push('Wrong settlement approval');
    approvals.push(b);
    if(!row.attempt){
     Object.assign(row,{reviewer:actor.sub,status:'paid',attempt:randomUUID()});
     return route.abort('failed');
    }
    return ok(row);
   }
   if(b.action==='submit'){
    if(actor!==seller||b.expectedRevision!==0||b.modelId!==32||b.modelRevision!==7||b.mountRevision!==6||
     b.avatarRevision!==3||b.avatarId!==avatar.avatarId||!b.allowOpen||b.audience!=='public'||!b.requestId)errors.push('Malformed submission');
    product={...b,id,version:1,revision:1,model:model.model,avatarName:avatar.name,state:'pending',commissionRate:10,ownerId:seller.sub};
    return ok({id,version:1,revision:1});
   }
   if(b.action==='approve'||b.action==='withdraw'){
    if(b.expectedRevision!==product.revision)return ok({error:'版本已变化，请重新核对后提交。'},409);
    if(b.action==='approve')approved++;
    product={...product,revision:product.revision+1,state:b.action==='approve'?'live':'withdrawn'};
    return ok({id,version:1,revision:product.revision});
   }
   if(b.action==='detail')return live&&b.version===product.version&&b.id===id?ok({item:product}):ok({error:'不可用'},404);
   if(b.action==='ops-list')return ok({items:[],calls:[],more:false});
   if(b.action==='balance'&&actor===visitor)return ok({points:27,held:true});
   if(b.action==='open-list')return ok({configured:true,grants});
   if(b.action==='open-grant'){
    const grant={id,version:b.version,requestId:b.requestId,name:b.name,ref:randomUUID(),limit:b.limit,used:0,expires:Date.now()+500000};
    grants.push(grant);return ok({grant,value:'test-app-key'});
   }
   if(b.action==='open-revoke'){grants.find(g=>g.ref===b.ref).revoked=Date.now();return ok({revoked:true})}
   if(b.action==='invoke'){
    attempts.push(b);
    if(!live)return ok({error:'不可用'},403);
    if(!calls.some(row=>row.requestId===b.requestId))calls.unshift({id,version:1,requestId:b.requestId,taskId:randomUUID(),
     conversationId:b.conversationId??randomUUID(),revision:2,question:b.text,status:'completed',points:2.5});
    if(dropReceipt){dropReceipt=false;return route.abort('failed')}
    return ok(calls[0]);
   }
   if(b.action==='task'){
    if(!live)return ok({error:'不可用'},403);
    cursors.push(b.after);
    const current=calls.find(row=>row.taskId===b.taskId);
    if(b.after===0)return ok({...current,status:'running',events:[{seq:1,kind:'delta',text:'第一段'}],lastSeq:1});
    if(dropPart){dropPart=false;return route.abort('failed')}
    return ok({...current,answer:'第一段与第二段',events:[{seq:2,kind:'delta',text:'与第二段'}],lastSeq:2});
   }
   errors.push('Unexpected action: '+b.action);
   return ok({error:'未知操作'},400);
  });
  await page.goto(origin+path,{waitUntil:'domcontentloaded'});
  if(path==='student/dashboard'){
   const home=page.locator('.conversation-home');
   await button(home,'新建会话').waitFor({timeout:60000});
   await home.locator('.chat-choose').click();
  }
  await page.locator('.sm').waitFor({timeout:60000});
  return page;
 }

 const owner=await device(seller);
 await button(owner,'我的服务').click();
 await button(owner,'发布服务').click();
 await owner.getByLabel('服务名称').fill('课程规划专属服务');
 await owner.getByLabel('服务说明').fill('只可从当前上架版本读取');
 await owner.getByLabel('我的分身').selectOption(avatar.avatarId);
 await owner.getByLabel('服务模型').selectOption('32');
 await owner.getByLabel('可见范围').selectOption('public');
 await owner.getByLabel('允许授权应用调用').check();
 await owner.getByLabel(/同意所选分身/).check();
 await button(owner,'提交审核').click();
 await visible(owner,'待审核');
 const [admin,other]=await Promise.all([device(reviewer,'admin/'),device(reviewer,'admin/')]);
 await Promise.all([admin,other].map(async p=>{await visible(p,'课程规划专属服务');await button(p,'通过审核').waitFor()}));
 await Promise.all([button(admin,'通过审核').click(),button(other,'通过审核').click()]);
 await visible(admin,'已上架');await visible(other,'已上架');
 assert.equal(approved,1);
 await refresh(owner);await button(owner,'查看与分享').click();
 const share=await owner.getByLabel('版本分享链接').inputValue();
 assert.equal(share,origin+'?service='+id+'&version=1');

 const first=await device(buyer,share.slice(origin.length),390);
 await first.getByPlaceholder('输入你的问题').fill('第一问');
 assert(await button(first,'发送并计费').isDisabled());
 await first.getByLabel(/同意按本版本/).check();
 await button(first,'发送并计费').click();
 await visible(first,'待核对请求');
 await first.reload({waitUntil:'domcontentloaded'});
 await button(first,'按原内容重试').click();
 await visible(first,'第一段与第二段');
 assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);
 assert.equal(calls.length,1);assert.deepEqual(cursors.slice(0,3),[0,1,1]);
 await assertWidth(first);
 const second=await device(buyer);
 await button(second,'服务记录').click();
 await button(second,'查看会话与回执').click();
 await visible(second,'第一段与第二段');
 await second.getByLabel('应用名称').fill('课程助手');
 await second.getByLabel(/我同意该应用/).check();
 await button(second,'授权并生成凭据').click();
 await button(second,'撤销授权').click();
 await visible(second,'已撤销');
 assert.equal(grants.length,1);
 await button(owner,'返回列表').click();await button(owner,'服务收益').click();
 await refresh(owner);await visible(owner,'作者绩效 1.1 积分');
 assert.equal(await button(owner,'提交结算').count(),0);
 const finance=sub=>device({sub,role:'管理端',permissions:['credits:manage']},'admin/',390);
 const submitter=await finance('finance-a');
 await button(submitter,'服务收益').click();
 await button(submitter,'提交结算').click();
 await visible(submitter,'待复核');
 assert.equal(await button(submitter,'复核并发放').count(),0);
 await submitter.close();
 const checker=await finance('finance-b');
 await button(checker,'服务收益').click();
 await button(checker,'复核并发放').click();
 await visible(checker,'待核对请求');
 await checker.reload({waitUntil:'domcontentloaded'});
 await button(checker,'按原内容重试').click();
 await visible(checker,'已收到服务端回执。');
 assert.equal(approvals.length,2);assert.deepEqual(approvals[0],approvals[1]);
 await checker.close();
 await refresh(owner);await visible(owner,'已到账');
 await visible(owner,'钱包流水号 '+batches[0].attempt);
 await assertWidth(owner);
 await owner.goto(origin+'?teaching=campus',{waitUntil:'domcontentloaded'});
 await button(owner,'服务市场').click({timeout:60000});
 const modal=owner.getByRole('dialog',{name:'服务市场'});
 await visible(modal,'课程规划专属服务');
 await button(modal,'关闭服务市场').click();
 await modal.waitFor({state:'detached'});
 const workspace=await device({...reviewer,sub:'A001'},'admin/products');
 await visible(workspace.locator('.sm'),'课程规划专属服务');
 await workspace.close();
 const dashboard=await device({...buyer,sub:'S001'},'student/dashboard');
 await visible(dashboard.locator('.sm'),'课程规划专属服务');
 assert.equal(await dashboard.getByRole('dialog',{name:'选择智能服务'}).count(),0);
 await dashboard.close();

 const guest=await device(undefined,share.slice(origin.length),390);
 await visible(guest,'课程规划专属服务');
 await guest.getByText('访客登录',{exact:true}).click();
 await guest.getByLabel('手机号或邮箱').fill('visitor@example.invalid');
 await guest.getByLabel('验证码',{exact:true}).fill('123456');
 await button(guest,'验证并登录').click();
 await visible(guest,'当前账号没有调用权限。');
 await button(guest,'查询访客余额').click();
 await guest.getByText(/27 积分.*部分积分正由任务占用/).waitFor();
 assert.equal(await button(guest,'发送并计费').count(),0);
 await assertWidth(guest);
 await button(guest,'退出访客账号').click();
 await visible(guest,'访客登录');

 revoked=true;await refresh(first);
 const denied='服务已下架、版本已变更或当前账号无权查看。';
 await visible(first,denied);
 assert.equal(await first.getByText('第一段与第二段').count(),0);
 await second.context().setOffline(true);
 await visible(second,'连接中断，恢复后将重新核对授权。');
 await button(admin,'下架服务').click();await visible(admin,'已下架');
 revoked=false;await second.context().setOffline(false);await visible(second,denied);
 await refresh(guest);await visible(guest,denied);
 assert.equal(await guest.getByText('只可从当前上架版本读取').count(),0);
 const legacy=await device(buyer);await legacy.goto(origin+'service/legacy');
 await visible(legacy,'此分享已失效，请联系发布者获取新链接。');
 assert.equal(attempts.length,2);
 assert.deepEqual(errors,[]);
 console.log('Service market browser passed: independent admin build, competing reviews, pinned public links, OTP, app grants, recovered request and stream, cross-device receipts, earnings, revocation and offline withdrawal.');
}finally{
 await browser?.close();
 await server.close();
}
