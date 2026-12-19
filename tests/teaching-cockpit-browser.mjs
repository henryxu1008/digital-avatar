import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4202',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4202','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();await p.goto(origin);
 await p.evaluate(async()=>{const i=await import('/src/identity.ts');let s=i.seedStore();const e=await import('/src/experiments.ts');s=e.assignExperiment(s,i.activeUser(s,'T001'),1,'E01','2027-01-31');const run=s.experimentRuns.find(r=>r.studentId==='S001');run.status='进行中';s=e.askExperimentQuestion(s,i.activeUser(s,'S001'),run.id,'实验步骤有疑问');s.works=s.works.map(w=>w.id===1?{...w,status:'待批阅',answer:'浏览器测试作答'}:w.id===4?{...w,status:'待发布',answer:'已批阅'}:w);s.studyInterventions=[{id:'test-feedback',courseId:1,studentId:'S001',teacherId:'T001',kind:'定向答疑',message:'复习概念',createdAt:new Date().toISOString(),completedAt:new Date().toISOString(),feedback:'仍有疑问'}];localStorage.setItem(i.STORE_KEY,JSON.stringify(s))});await p.reload();
 const button=name=>p.getByRole('button',{name,exact:true});
 await button('教师端').click();await button('校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill('T001');await p.getByPlaceholder('请输入密码').fill('Teacher@2026');await button('登录').click();
 await p.getByRole('heading',{name:/你好，.*老师/}).waitFor();
 const cardOrder=await p.locator('.home-quick-sidebar .home-panel').evaluateAll(els=>els.map(e=>['home-priority-tasks','home-priority-courses','conversation-favorites','home-priority-notices','home-priority-advice'].find(c=>e.classList.contains(c))));
 assert.deepEqual(cardOrder,['home-priority-tasks','home-priority-courses','conversation-favorites','home-priority-notices','home-priority-advice']);
 const expand=async()=>{const details=p.locator('.teaching-full-details');if(!await details.evaluate(el=>el.open))await details.locator('summary').click()};
 await expand();
 assert.equal(await p.locator('.cockpit-metrics button').count(),4);
 await button('回复答疑').first().click();await p.getByText('实验步骤有疑问',{exact:true}).waitFor();await button('回复问题').click();assert.equal(await button('发送答复').isDisabled(),true);await p.getByLabel('教师答复').fill('先核对第一步');await button('发送答复').click();await p.getByText('教师回复：先核对第一步',{exact:true}).waitFor();await button('关闭实验详情').click();await button('← 返回教学驾驶舱').click();
 await expand();await button('查看待发布成绩').first().click();assert.equal(await p.getByRole('button',{name:/待发布/}).first().getAttribute('aria-pressed'),'true');await button('← 返回教学驾驶舱').click();
 await expand();await button('发起后续答疑').click();await p.getByRole('dialog',{name:'发起教学干预'}).waitFor();assert.equal(await p.getByLabel('学生',{exact:true}).inputValue(),'S001');assert.equal(await p.getByRole('dialog').getByRole('button',{name:'发布',exact:true}).isDisabled(),true);await p.keyboard.press('Escape');await p.getByRole('dialog',{name:'发起教学干预'}).waitFor({state:'hidden'});await button('← 返回教学驾驶舱').click();
 await expand();await p.getByLabel('筛选教学课程').selectOption({index:1});
 await button('批阅作业').first().click();await p.getByRole('dialog',{name:'教师批阅'}).waitFor();await p.getByRole('dialog').getByRole('button',{name:'×',exact:true}).click();await button('← 返回教学驾驶舱').click();await expand();await p.getByLabel('筛选教学课程').selectOption({index:1});
 assert.equal(await button('发布通知').count(),1);await button('发布通知').click();await p.getByRole('dialog').waitFor();assert.equal(await p.getByRole('dialog').getByLabel('授权班级').inputValue(),'C01');const notice=p.getByRole('dialog',{name:'发布学习通知'});assert.equal(await notice.getByRole('button',{name:'发布通知',exact:true}).isDisabled(),true);await notice.getByLabel('通知内容').fill('课堂资料已更新');await notice.getByRole('button',{name:'发布通知',exact:true}).click();await p.getByText('课堂资料已更新',{exact:true}).waitFor();
 await p.getByRole('button',{name:'管理课程',exact:true}).first().click();await p.locator('.teacher-course-banner').waitFor();await p.getByRole('button',{name:'← 返回课程列表'}).click();await p.getByRole('heading',{name:'课程管理',exact:true}).first().waitFor();
 console.log('Teaching cockpit browser flow passed');
}finally{await browser?.close();server.kill()}
