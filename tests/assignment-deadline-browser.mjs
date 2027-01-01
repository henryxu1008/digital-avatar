import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4221';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4221','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||undefined});const p=await browser.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 const button=(name)=>p.getByRole('button',{name,exact:true});
 const route=(name)=>origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent(name);
 await p.goto(origin);await button('教师端').click();await button('校园账号').click();
 await p.getByLabel('校园账号',{exact:true}).fill('T001');await p.getByPlaceholder('请输入密码').fill('Teacher@2026');await button('登录').click();
 // The fixture replaces the project. Wait for the account selection and
 // session write before changing the revision under the login handler.
 await button('退出登录').waitFor();
 await p.evaluate(async()=>{
  const i=await import('/src/identity.ts'),e=await import('/src/experiments.ts');
  let s=i.seedStore(),teacher=i.activeUser(s,'T001');
  s.experimentTemplates=e.officialExperiments.map(t=>({...t,teacherOnly:true}));
  s=i.publishAssignment(s,teacher,1,'截止调整测试','题目',{dueAt:'2099-01-01T12:00:00Z'});
  s=i.publishAssignment(s,teacher,4,'其他课程的任务','其他题目',{dueAt:'2099-01-01T12:00:00Z'});
  s=e.assignExperiment(s,teacher,1,'E02','2099-01-01');
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));
 });
 await p.goto(route('作业与测验'));await p.reload();
 try{await p.getByRole('row').filter({hasText:'截止调整测试'}).getByRole('button',{name:'查看详情'}).click({timeout:10000})}catch(e){console.error((await p.locator('body').innerText()).slice(-4000),errors);throw e}
 await button('调整截止时间').click();let dialog=p.getByRole('dialog',{name:'调整任务截止时间'});
 await dialog.getByLabel('新的截止时间（选填）').fill('2099-02-01T12:00');
 await dialog.getByRole('button',{name:'保存截止时间'}).click();await dialog.waitFor({state:'hidden'});
 await p.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).click();
 await p.getByRole('row').filter({hasText:'截止调整测试'}).getByText(/2099\/02\/01/).first().waitFor();
 await p.goto(route('实验安排'));await p.getByRole('row').filter({hasText:'提示词与结构校验'}).getByRole('button',{name:'查看安排'}).click();
 await button('调整截止日期').click();dialog=p.getByRole('dialog',{name:'调整实验截止日期'});
 const box=await dialog.boundingBox();assert.ok(box&&box.width<=440&&box.height<340,'Compact deadline dialog');
 await p.setViewportSize({width:375,height:667});
 const mobile=await dialog.boundingBox();assert.ok(mobile&&mobile.x>=0&&mobile.x+mobile.width<=375&&mobile.height<667,'Mobile deadline dialog fits');
 await p.setViewportSize({width:1280,height:900}); await dialog.getByLabel('新截止日期').fill('2099-02-01');await dialog.getByRole('button',{name:'保存截止日期'}).click();
 await dialog.waitFor({state:'hidden'});assert.ok(await p.getByText(/截止 2099-02-01/).count());
 await p.getByRole('dialog',{name:'实验安排详情'}).getByRole('button',{name:'关闭',exact:true}).click();
 await p.goto(route('作业与测验'));await button('＋ 发布作业与测验').click();
 const publish=p.getByRole('dialog',{name:'发布作业与测验'});
 await publish.getByLabel('作业标题').fill('题库弹窗选择测试');
 await publish.getByRole('button',{name:'＋ 从题库添加题目'}).click();
 const picker=p.getByRole('dialog',{name:'选择作业题目'});
 await picker.waitFor();
 const firstQuestion=picker.locator('.assignment-bank-option').first();
 await firstQuestion.waitFor();await firstQuestion.locator('input[type="checkbox"]').check();
 await picker.getByRole('button',{name:'添加所选题目（1）'}).click();
 assert.equal(await publish.locator('.assignment-selected-question').count(),1,'Question is added from the modal to the assignment');
 await publish.getByRole('button',{name:'取消'}).click();
 await p.goto(route('课程管理'));
 const courseCard=p.locator('.teacher-course-card').filter({hasText:'人工智能导论'});
 await courseCard.getByRole('button',{name:'更多课程操作'}).click();
 await courseCard.getByRole('button',{name:'结课',exact:true}).click();
 const closing=p.getByRole('dialog',{name:'确认结课'});
 await closing.getByRole('button',{name:'查看作业与测验'}).click();
 await p.getByRole('heading',{name:'任务列表'}).waitFor();
 // The teacher selector groups classes by assignmentCourseKey; only the
 // student selector is labeled 作业所属课程 and uses raw course IDs.
 assert.equal(await p.getByRole('combobox',{name:'选择课程',exact:true}).inputValue(),'group:demo-course-1');
 assert.match(await p.getByRole('combobox',{name:'选择课程',exact:true}).locator('option:checked').innerText(),/人工智能导论/);
 await p.getByRole('row').filter({hasText:'截止调整测试'}).first().waitFor();
 assert.equal(await p.getByRole('row').filter({hasText:'其他课程的任务'}).count(),0,'conclusion review is scoped to the selected course');
 await button('← 返回课程详情').click();
 await p.getByRole('heading',{name:'课程教学资源'}).waitFor();
 assert.deepEqual(errors,[]);console.log('Assignment and experiment deadline dialogs passed');
}finally{if(browser)await browser.close();server.kill()}
