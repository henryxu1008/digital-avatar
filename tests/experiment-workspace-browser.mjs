import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4219';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4219','--strictPort'],{stdio:'ignore'});
let browser;
try {
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();
 const p=await browser.newPage({viewport:{width:1440,height:900}});
 const btn=name=>p.getByRole('button',{name,exact:true});
 await p.goto(origin);
 await p.evaluate(async()=>{
  const i=await import('/src/identity.ts'),e=await import('/src/experiments.ts');
  let s=e.clearLegacyOfficialExperiments(i.seedStore());
  const teacher=i.activeUser(s,'T001');
  s=e.saveExperimentTemplate(s,teacher,{courseId:1,title:'课程知识库资料整理',references:'课程授权教材与参考资料',guide:'上传教材，检查章节与引用，记录整理结果。',acceptance:'提交资料处理记录与来源说明。',enabled:true,rewardPoints:12.5});
  const t=e.templatesFor(s,teacher,1).find(t=>t.courseId===1);
  s=e.assignExperiment(s,teacher,1,t.id,'2027-01-31');
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));
 });
 await p.reload();
 async function login(role,id,password){await btn(role).click();await btn('校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(password);await btn('登录').click();await btn('退出登录').waitFor()}
 async function route(role,page){await p.evaluate(({role,page})=>{location.hash='#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page)},{role,page});await p.waitForTimeout(250)}
 await login('教师端','T001','Teacher@2026');
 await route('教师端','实验项目库');
 await p.getByRole('heading',{name:'课程知识库资料整理'}).waitFor();
 assert.equal(await p.locator('.experiment-library-card').count(),1);
 if(process.env.EXPERIMENT_SCREENSHOT)await p.screenshot({path:process.env.EXPERIMENT_SCREENSHOT});
 await btn('＋ 新增项目').click();const editor=p.getByRole('dialog',{name:'配置实验项目'});
 await editor.getByLabel('项目名称',{exact:true}).fill('奖励配置测试');await editor.getByLabel('参考资料',{exact:true}).fill('教材');await editor.getByLabel('实验指导',{exact:true}).fill('完成操作');await editor.getByLabel('验收标准',{exact:true}).fill('提交结果');
 await editor.getByLabel(/完成奖励积分/).fill('8.5');await editor.getByRole('button',{name:'保存项目'}).click();await p.getByRole('heading',{name:'奖励配置测试'}).waitFor();
 await p.locator('.experiment-library-card').filter({hasText:'课程知识库资料整理'}).getByRole('button',{name:'安排实验'}).click();
 await p.getByRole('dialog',{name:'安排课程实验'}).waitFor();
 assert.equal(await p.getByRole('button',{name:'确认发布'}).isDisabled(),true);
 await p.getByRole('button',{name:'取消'}).click();
 await route('教师端','实验安排');await p.getByRole('heading',{name:'已发布安排'}).waitFor();
 await route('教师端','实验成果');await p.getByRole('heading',{name:'成果记录'}).waitFor();
 await btn('待验收 0').click();assert.equal(await btn('待验收 0').getAttribute('aria-pressed'),'true');
 await btn('退出登录').click();await login('学生端','S001','Student@2026');
 await route('学生端','我的实验');
 await p.getByRole('heading',{name:'课程知识库资料整理'}).waitFor();
 assert.equal(await p.locator('.experiment-library-card').count(),1);
 await p.getByText('通过奖励 12.5 积分',{exact:true}).waitFor();
 await p.setViewportSize({width:390,height:844});
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
 await btn('开始实验').click();await p.getByRole('dialog',{name:'实验详情'}).waitFor();
 console.log('Experiment workspace browser flow passed');
} finally {await browser?.close();server.kill()}
