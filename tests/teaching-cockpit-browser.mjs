import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4202',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4202','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();await p.goto(origin);
 await p.evaluate(async()=>{const i=await import('/src/identity.ts');let s=i.seedStore();const e=await import('/src/experiments.ts');s.experimentTemplates=e.officialExperiments.map(t=>({...t,teacherOnly:true}));s=e.assignExperiment(s,i.activeUser(s,'T001'),1,'E01','2027-01-31');const run=s.experimentRuns.find(r=>r.studentId==='S001');run.status='进行中';s=e.askExperimentQuestion(s,i.activeUser(s,'S001'),run.id,'实验步骤有疑问');s.works=s.works.map(w=>w.id===1?{...w,status:'待批阅',answer:'浏览器测试作答'}:w.id===4?{...w,status:'待发布',answer:'已批阅'}:w);s.studyInterventions=[{id:'test-feedback',courseId:1,studentId:'S001',teacherId:'T001',kind:'定向答疑',message:'复习概念',createdAt:new Date().toISOString(),completedAt:new Date().toISOString(),feedback:'仍有疑问'}];localStorage.setItem(i.STORE_KEY,JSON.stringify(s))});await p.reload();
 const button=name=>p.getByRole('button',{name,exact:true});
 await button('教师端').click();await button('校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill('T001');await p.getByPlaceholder('请输入密码').fill('Teacher@2026');await button('登录').click();
 await p.getByRole('heading',{name:/你好，.*老师/}).waitFor();
 assert.equal(await p.locator('.teaching-full-details').count(),0);
 assert.equal(await p.getByText('教学数据与全部事项',{exact:true}).count(),0);
 const cardOrder=await p.locator('.home-quick-sidebar .home-panel').evaluateAll(els=>els.map(e=>['home-priority-tasks','home-priority-courses','conversation-favorites','home-priority-notices','home-priority-advice'].find(c=>e.classList.contains(c))));
 assert.deepEqual(cardOrder,['home-priority-tasks','home-priority-courses','home-priority-notices','home-priority-advice']);
 const tasks=p.locator('.home-priority-tasks');
 if(await tasks.getByRole('button',{name:'查看全部待办 →'}).count())await tasks.getByRole('button',{name:'查看全部待办 →'}).click();
 await button('回复答疑').first().click();const experimentDetail=p.getByRole('dialog',{name:'实验详情'});await experimentDetail.waitFor();await experimentDetail.getByRole('tab',{name:'历史答疑'}).click();await experimentDetail.getByText('实验步骤有疑问',{exact:true}).waitFor();await experimentDetail.getByRole('button',{name:'回复问题'}).click();assert.equal(await button('发送答复').isDisabled(),true);await p.getByLabel('教师答复').fill('先核对第一步');await button('发送答复').click();await experimentDetail.getByText('教师回复：先核对第一步',{exact:true}).waitFor();await button('关闭实验详情').click();await button('← 返回教学驾驶舱').click();
 await button('查看待发布成绩').first().click();assert.equal(await p.getByRole('button',{name:/待发布/}).first().getAttribute('aria-pressed'),'true');await button('← 返回教学驾驶舱').click();
 await p.getByText('仍有疑问',{exact:true}).waitFor();await button('发起后续答疑').click();await p.getByRole('dialog',{name:'发起教学干预'}).waitFor();assert.equal(await p.getByLabel('学生',{exact:true}).inputValue(),'S001');assert.equal(await p.getByRole('dialog').getByRole('button',{name:'发布',exact:true}).isDisabled(),true);await p.keyboard.press('Escape');await p.getByRole('dialog',{name:'发起教学干预'}).waitFor({state:'hidden'});await button('← 返回教学驾驶舱').click();
 if(await tasks.getByRole('button',{name:'查看全部待办 →'}).count())await tasks.getByRole('button',{name:'查看全部待办 →'}).click();
 await button('批阅作业').first().click();await p.getByRole('dialog',{name:'教师批阅'}).waitFor();await p.getByRole('dialog').getByRole('button',{name:'关闭对话框',exact:true}).click();await button('← 返回教学驾驶舱').click();
 await button('发布通知 →').click();const notice=p.getByRole('dialog',{name:'发布学习通知'});await notice.waitFor();await notice.getByRole('group',{name:'选择接收班级'}).getByRole('checkbox').first().check();assert.equal(await notice.getByRole('button',{name:'发布通知',exact:true}).isDisabled(),true);await notice.getByLabel('通知标题').fill('课堂资料通知');await notice.getByLabel('正文').fill('课堂资料已更新');await notice.getByRole('button',{name:'发布通知',exact:true}).click();await p.locator('.home-priority-notices').getByText('课堂资料已更新').waitFor();
 await button('发布通知 →').click();await notice.getByRole('group',{name:'选择接收班级'}).getByRole('checkbox').first().check();await notice.getByLabel('通知标题').fill('课程预习安排');const longMessage='请提前阅读课程资料并准备讨论。'.repeat(12);await notice.getByLabel('正文').fill(longMessage);await notice.getByRole('button',{name:'发布通知',exact:true}).click();
 const latestNotice=p.locator('.cockpit-notice').filter({hasText:'课程预习安排'});
 await latestNotice.getByRole('button',{name:/查看全文/}).click();const reader=p.getByRole('dialog',{name:'教学通知详情'});await reader.waitFor();
 assert.equal(await reader.locator('.teaching-notice-body').innerText(),longMessage);
 await p.keyboard.press('Escape');await reader.waitFor({state:'hidden'});
 await latestNotice.locator('summary').click();await latestNotice.getByRole('button',{name:'撤回通知'}).click();
 const withdrawal=p.getByRole('dialog',{name:'确认撤回通知'});await withdrawal.getByRole('button',{name:'取消'}).click();
 await latestNotice.locator('summary').click();await latestNotice.getByRole('button',{name:'撤回通知'}).click();
 await withdrawal.getByRole('button',{name:'确认撤回'}).click();await latestNotice.waitFor({state:'hidden'});
 await button('课程管理 →').click();await p.getByRole('heading',{name:'课程管理',exact:true}).first().waitFor();
 console.log('Teaching cockpit browser flow passed');
}finally{await browser?.close();server.kill()}
