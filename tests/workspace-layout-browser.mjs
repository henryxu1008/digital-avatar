import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';

const origin='http://127.0.0.1:4296';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4296','--strictPort'],{stdio:'ignore'});
let browser;
try {
  for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:2200,height:1000}});
  const button=name=>page.getByRole('button',{name,exact:true});
  await page.goto(origin);
  await button('校园账号').click();
  await page.getByLabel('校园账号',{exact:true}).fill('S001');
  await page.getByPlaceholder('请输入密码').fill('Student@2026');
  await button('登录').click();
  await button('退出登录').waitFor();
  const measure=selector=>page.locator(selector).evaluate(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,max:getComputedStyle(el).maxWidth}));
  const home=await measure('.layout > main > .content');
  assert.equal(home.max,'1680px');
  assert.ok(home.height>=900,'content fills the available screen');
  await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('我的课程'));
  const courses=await measure('.layout > main > .content');
  assert.equal(courses.width,home.width,'menu pages use the same width');
  assert.equal(courses.max,home.max);
  for(const [role,id,password] of [['教师端','T001','Teacher@2026'],['管理端','A001','Admin@2026']]){
    await button('退出登录').click();
    await button(role).click();
    await button('校园账号').click();
    await page.getByLabel('校园账号',{exact:true}).fill(id);
    await page.getByPlaceholder('请输入密码').fill(password);
    await button('登录').click();
    await button('退出登录').waitFor();
    const canvas=await measure('.layout > main > .content');
    assert.equal(canvas.max,home.max,role+' uses the shared width limit');
    assert.ok(canvas.height>=900,role+' fills the available screen');
  }
  await page.goto(origin+'/#/visitor');
  const visitor=await measure('.visitor-market > main');
  assert.equal(visitor.width,1680);
  assert.ok(visitor.height>=900,'visitor content fills the available screen');
  await button('公开作品').click();
  assert.equal((await measure('.visitor-market > main')).width,visitor.width);
  await page.evaluate(()=>sessionStorage.setItem('digital-avatar-visitor','V001'));
  await page.reload();
  await button('我的会话').click();
  const sidebar=await page.locator('.visitor-workspace-header').boundingBox();
  const canvas=await page.locator('.visitor-market > main').boundingBox();
  assert.ok(sidebar&&canvas&&sidebar.x+sidebar.width<=canvas.x+1&&Math.abs(sidebar.y-canvas.y)<2,'desktop navigation is beside the content');
  const empty=await measure('.market-session-layout');
  assert.ok(empty.height>=320&&empty.height<=420,'empty conversations have a compact height');
  const list=await measure('.market-session-list');
  assert.ok(Math.abs(list.height-empty.height)<2,'session sidebar stays inside the frame');
  const conversationFrame=await page.locator('.visitor-conversation-workspace').boundingBox();
  for(const name of ['服务记录','我的账户']){
    await button(name).click();
    const frame=await page.locator('.visitor-finance-page').boundingBox();
    assert.ok(frame&&conversationFrame&&Math.abs(frame.x-conversationFrame.x)<2&&Math.abs(frame.width-conversationFrame.width)<2,name+' aligns with the shared workspace');
  }
  await button('服务记录').click();
  await button('浏览资源广场').click();
  await page.getByRole('heading',{name:'资源广场',exact:true}).waitFor();
  await button('我的账户').click();
  await page.setViewportSize({width:375,height:812});
  assert.equal((await measure('.visitor-market > main')).width,375);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'mobile page has no horizontal overflow');
  console.log('Shared workspace layout passed');
} finally {await browser?.close();server.kill()}
