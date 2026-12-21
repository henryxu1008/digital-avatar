import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';

const origin='http://127.0.0.1:4239';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4239','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.clock.install();
 // Simulate an HTTP intranet browser without Web Locks.
 await page.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined,configurable:true}));
 await page.goto(origin);
 await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},legacySeedStore());
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('额度与兑换码'));await page.reload();
 await page.getByRole('button',{name:'自动发放',exact:true}).click();
 await page.getByRole('heading',{name:'先设置发放规则'}).waitFor();
 const layout=page.locator('.ca-settings-layout');
 const desktop=await layout.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
 assert.equal(desktop,2);
 const schedule=page.locator('.ca-schedule-fields');
 const dateBox=await schedule.locator('input[type=date]').boundingBox();
 const dayBox=await schedule.locator('select').boundingBox();
 assert.ok(dateBox&&dayBox);
 assert.equal(dateBox.y,dayBox.y,'schedule controls should share a top edge');
 assert.equal(dateBox.height,dayBox.height,'schedule controls should have equal heights');
 await page.setViewportSize({width:760,height:900});
 assert.equal(await layout.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),1);
 await page.setViewportSize({width:390,height:844});
 const mobileDate=await schedule.locator('input[type=date]').boundingBox();
 const mobileDay=await schedule.locator('select').boundingBox();
 assert.ok(mobileDate&&mobileDay&&mobileDay.y>mobileDate.y,'schedule controls should stack on narrow screens');
 await page.setViewportSize({width:1440,height:900});
 await page.getByRole('tab',{name:'发放记录'}).click();
 await page.getByText('暂无发放记录',{exact:true}).waitFor();
 await page.getByRole('tab',{name:'发放记录'}).press('Home');
 await page.getByRole('tab',{name:'规则设置'}).waitFor();
 await page.locator('.ca-sub').nth(1).getByLabel('每月基础赠送').waitFor();
 for(const name of ['教学积分','专项补贴','预算上限','服务端调度']){
  const section=page.locator('details.ca-expand').filter({has:page.locator('summary').filter({hasText:name})});
  assert.equal(await section.evaluate(el=>el.open),true,name+' should be open initially');
 }
 const expand=async name=>{
  const summary=page.locator('.ca-expand > summary').filter({hasText:name});
  if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
 };
 const teaching=page.locator('.ca-expand > summary').filter({hasText:'教学积分'});
 await teaching.click();
 assert.equal(await teaching.evaluate(el=>el.parentElement.open),false);
 await page.getByRole('tab',{name:'发放记录'}).click();
 await page.getByRole('tab',{name:'规则设置'}).click();
 assert.equal(await teaching.evaluate(el=>el.parentElement.open),false,'manual collapse should survive tab switching');
 await expand('教学积分');
 const teachingDetails=page.locator('.ca-teaching-details');
 assert.equal(await teachingDetails.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),2,'teaching panels should be side by side');
 await page.setViewportSize({width:390,height:844});
 assert.equal(await teachingDetails.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),1,'teaching panels should stack on narrow screens');
 await page.setViewportSize({width:1440,height:900});
 const ruleDetail=page.locator('.ca-teaching-detail').filter({has:page.locator('summary').filter({hasText:'特殊积分规则'})});
 await ruleDetail.locator('summary').click();
 await ruleDetail.getByRole('button',{name:'添加规则'}).click();
 await ruleDetail.getByLabel('规则类型').selectOption('major');
 await ruleDetail.getByLabel('搜索专业').fill('不存在的专业');
 await ruleDetail.getByText('暂无匹配且未配置的对象。').waitFor();
 assert.equal(await ruleDetail.getByRole('button',{name:'添加规则'}).isDisabled(),true);
 await ruleDetail.getByRole('button',{name:'取消',exact:true}).click();
 await ruleDetail.getByRole('button',{name:'添加规则'}).click();
 await ruleDetail.getByLabel('选择课程').selectOption({index:1});
 await ruleDetail.getByLabel('每门课程积分').fill('7');
 await ruleDetail.getByRole('button',{name:'添加规则'}).click();
 await ruleDetail.getByLabel('每门课程积分').fill('8');
 const previewDetail=page.locator('.ca-teaching-detail').filter({has:page.locator('summary').filter({hasText:'计算预览'})});
 await previewDetail.locator('summary').click();
 await previewDetail.getByLabel('选择预览账户').waitFor();
 await previewDetail.getByLabel('账户类型').selectOption('学生端');
 await previewDetail.getByLabel('选择预览账户').selectOption({index:1});
 await previewDetail.getByText('预计教学积分').waitFor();
 assert.match(await previewDetail.locator('.ca-teaching-total').innerText(),/8 积分/);
 await ruleDetail.getByRole('button',{name:/移除课程规则/}).click();
 await page.getByRole('button',{name:'撤销移除'}).click();
 await ruleDetail.getByRole('button',{name:/移除课程规则/}).click();
 await expand('专项补贴');
 await page.locator('details.ca-expand').filter({has:page.getByText('按日期设置额外赠送')}).getByLabel('开始日期').fill('2030-01-01');
 await page.getByText('专项补贴尚未加入草稿，请先完成或取消编辑。').waitFor();
 await page.getByRole('button',{name:'取消编辑'}).click();
 await expand('预算上限');
 await page.getByLabel('选择预算课程').selectOption({index:1});
 await page.getByLabel('课程月度上限',{exact:true}).fill('500');
 await page.getByRole('button',{name:'添加上限'}).click();
 await page.getByRole('button',{name:/移除课程预算/}).click();
 await page.getByRole('button',{name:'撤销移除'}).click();
 await page.getByRole('button',{name:'放弃修改'}).click();
 await page.getByRole('dialog',{name:'确认放弃修改'}).getByRole('button',{name:'确认放弃'}).click();
 assert.equal(await page.getByRole('button',{name:/移除课程预算/}).count(),0);
 await page.getByLabel('补贴名称').fill('测试补贴');
 await page.locator('.ca-root').getByLabel('每人积分').fill('2');
 await page.getByRole('button',{name:'添加补贴'}).click();
 const special=page.locator('.ca-list-row').filter({hasText:'测试补贴'});
 await special.getByRole('button',{name:'编辑'}).click();
 await page.locator('.ca-root').getByLabel('每人积分').fill('3');
 await page.getByRole('button',{name:'更新补贴'}).click();
 await special.getByText(/测试补贴.*3/).waitFor();
 const leavePrompt=page.waitForEvent('dialog');
 const logout=page.getByRole('button',{name:'退出登录'}).click();
 const prompt=await leavePrompt;assert.match(prompt.message(),/未保存/);await prompt.dismiss();await logout;
 await page.getByRole('tab',{name:'规则设置'}).waitFor();
 await special.getByRole('button',{name:'移除'}).click();
 await page.getByRole('button',{name:'撤销移除'}).click();
 await special.getByRole('button',{name:'移除'}).click();
 await page.locator('.ca-sub').nth(1).getByLabel('每月基础赠送').fill('12.5');
 await page.getByLabel('启用自动发放规则').check();
 await page.getByRole('button',{name:'保存规则',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'确认启用自动发放'});
 await dialog.getByRole('button',{name:'确认启用并保存'}).click();
 // Advance the local scheduler's one-minute interval without waiting in real time.
 await page.clock.fastForward(60000);
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditAutomationAwards?.some(a=>a.role==='学生端'&&a.amount===12.5),null,{timeout:15000});
 await page.getByRole('tab',{name:'发放记录'}).click();
 await page.getByText('每月基础赠送',{exact:false}).first().waitFor();
 await page.getByLabel('搜索自动发放明细').fill('不存在的账户');
 await page.getByText('没有符合筛选条件的发放记录。').waitFor();
 await page.getByRole('button',{name:'清除筛选'}).click();
 await page.getByLabel('发放来源').selectOption('monthly');
 const downloadPromise=page.waitForEvent('download');
 await page.getByRole('button',{name:'导出筛选记录'}).click();
 assert.equal((await downloadPromise).suggestedFilename(),'自动积分发放记录.csv');
 await page.getByRole('button',{name:'清除筛选'}).click();
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 const ids=saved.creditAutomationAwards.map(a=>a.id);
 assert.equal(new Set(ids).size,ids.length);
 for(const a of saved.creditAutomationAwards.filter(a=>a.role==='学生端')){
  assert.ok(saved.personal[a.accountId].ledger.some(l=>l.allocationId===a.id&&l.amount===a.amount));
 }
 const example=saved.creditAutomationAwards.find(a=>a.role==='学生端');
 let remote={configured:true,revision:'r1',enabled:true,issues:[],awards:[{...example,id:'auto:special:browser:'+example.accountId,kind:'special',amount:3,lines:[{label:'测试补贴',amount:3}]}]};
 await page.route('**/api/credit-automation',async route=>{
  if(route.request().method()==='POST'){
   const body=route.request().postDataJSON();
   if(body.action==='publish'){
    assert.ok(body.snapshot.users.length);assert.ok(body.rule.enabled);
    assert.equal(body.snapshot.users.some(u=>'phone' in u),false);
    remote={...remote,revision:'r2',enabled:true};
   }else{assert.equal(body.action,'pause');remote={...remote,revision:'r3',enabled:false}}
  }
  await route.fulfill({json:remote});
 });
 await page.getByRole('tab',{name:'规则设置'}).click();
 await expand('服务端调度');
 await page.getByLabel('调度管理令牌').fill('test-token');
 await page.getByRole('button',{name:'清除令牌'}).click();
 assert.equal(await page.getByLabel('调度管理令牌').inputValue(),'');
 await page.getByLabel('调度管理令牌').fill('test-token');
 await page.getByRole('button',{name:'连接并读取状态'}).click();
 await page.getByRole('button',{name:'核对并同步钱包'}).click();
 await page.getByRole('dialog',{name:'确认同步钱包'}).getByRole('button',{name:'确认同步'}).click();
 await page.getByRole('button',{name:'发布规则与名单'}).click();
 await page.getByRole('dialog',{name:'确认发布调度配置'}).getByRole('button',{name:'确认发布'}).click();
 await page.getByRole('button',{name:'暂停服务端调度'}).waitFor();
 await page.getByRole('button',{name:'暂停服务端调度'}).click();
 await page.getByRole('dialog',{name:'确认暂停调度'}).getByRole('button',{name:'确认暂停'}).click();
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).creditAutomationRule?.enabled===false);
 assert.deepEqual(errors,[]);
 console.log('自动积分页面及本地入账检查通过');
}finally{await browser?.close();server.kill()}
