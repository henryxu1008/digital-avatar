import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4206';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4206','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 const btn=(name)=>p.getByRole('button',{name,exact:true});
 await p.goto(origin);await btn('教师端').click();await btn('校园账号').click();
 await p.getByLabel('校园账号',{exact:true}).fill('T001');await p.getByPlaceholder('请输入密码').fill('Teacher@2026');await btn('登录').click();
 await p.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));const c=s.classes.find(c=>(c.teacherIds||[c.teacherId]).includes('T001'));s.classes.push({...c,id:'C99',name:'测试二班',studentIds:[]});s.courses.find(c=>c.id===3).teachingStartDate='2000-01-01';localStorage.setItem(key,JSON.stringify(s))});
 await p.reload();
 await p.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('课程管理'));
 await p.locator('.teacher-course-card').first().waitFor();
 const reminderCard=p.locator('.teacher-course-card').filter({hasText:'大模型应用开发'});
 await reminderCard.getByRole('button',{name:'明天提醒'}).click();
 await reminderCard.getByRole('button',{name:'明天提醒'}).waitFor({state:'hidden'});
 await reminderCard.getByText('未开始',{exact:true}).waitFor();
 for(const width of [1440,768,375,320]){
  await p.setViewportSize({width,height:900});
  const fits=await p.locator('.teacher-course-card').evaluateAll(cards=>cards.every(card=>{
   const bounds=card.getBoundingClientRect();
   return [...card.querySelectorAll('.teacher-course-actions > button, .teacher-course-more-trigger')].every(button=>{const b=button.getBoundingClientRect();return b.left>=bounds.left&&b.right<=bounds.right});
  }));
  assert.ok(fits,'Course actions should fit at viewport width '+width);
 }
 await p.setViewportSize({width:1440,height:900});
 if(process.env.COURSE_LIST_SCREENSHOT){await p.locator('.teacher-course-card').first().waitFor();await p.screenshot({path:process.env.COURSE_LIST_SCREENSHOT,fullPage:true})}
 await btn('课程详情').first().click();await p.getByRole('heading',{name:'课程教学资源'}).waitFor();if(process.env.COURSE_SCREENSHOT)await p.screenshot({path:process.env.COURSE_SCREENSHOT,fullPage:true});
 for(const [label,heading] of [['教材与资料','教材与资料'],['问答库','问答库'],['课程专属服务','智能服务'],['作业与测验','作业与测验'],['实验安排','实验安排'],['学情分析','学情分析'],['班级与学生','班级与学生']]){
  await p.locator('.teacher-course-links button').filter({hasText:label}).click();
  if(label==='课程专属服务')await p.getByText(/列表仅展示本课程专属服务/).waitFor();
  else await p.getByRole('heading',{name:heading,exact:true}).first().waitFor();
  if(label==='班级与学生'){const dialog=p.getByRole('dialog',{name:'班级详情'});await dialog.waitFor();await dialog.getByRole('button',{name:'关闭'}).click()}
  await btn('← 返回课程详情').click();await p.getByRole('heading',{name:'课程教学资源'}).waitFor();
 }
 await btn('← 返回课程列表').click();
 await p.getByRole('textbox',{name:'搜索管理课程'}).fill('不存在的课程');
 await p.getByText('没有匹配的课程。').waitFor();await btn('清除筛选').click();
 await p.getByLabel('教学状态',{exact:true}).selectOption('进行中');
 const editedName=await p.locator('.teacher-course-card h3').first().innerText();
 await btn('更多课程操作').first().click();await btn('编辑信息').first().click();const edit=p.getByRole('dialog',{name:'编辑课程信息'});
 await edit.getByLabel(/课程简介/).fill('尚未保存的简介');
 p.once('dialog',d=>d.dismiss());await edit.getByRole('button',{name:'取消'}).click();await edit.waitFor();
 assert.equal(await edit.getByLabel(/课程封面/).count(),0);
 assert.equal(await edit.locator('input[type=file]').count(),0);
 await edit.getByLabel('课程名称',{exact:true}).fill('课程改名浏览器测试');
 await edit.getByLabel('计划开课日期（选填）').fill('2026-09-01');
 await edit.getByLabel('计划结课日期（选填）').fill('2027-01-20');await edit.getByRole('button',{name:'保存课程信息'}).click();
 await edit.waitFor({state:'hidden'});await p.locator('.teacher-course-card').filter({hasText:editedName}).waitFor({state:'hidden'});
 await p.getByLabel('教学状态',{exact:true}).selectOption('全部');
 await p.locator('.teacher-course-card').filter({hasText:'课程改名浏览器测试'}).getByRole('button',{name:'课程详情'}).click();
 await p.locator('.teacher-course-detail .teacher-course-banner').waitFor();await btn('结课').click();
 const closing=p.getByRole('dialog',{name:'确认结课'});await closing.getByText('当前待处理记录').waitFor();
 await closing.getByRole('button',{name:'确认结课'}).click();await btn('重新开课').click();
 await p.getByRole('dialog',{name:'确认重新开课'}).getByRole('button',{name:'确认重新开课'}).click();
 await btn('← 返回课程列表').click();
 await btn('＋ 新增课程').click();const create=p.getByRole('dialog',{name:'新增课程'});
 await create.getByLabel('课程名称').fill('多班创建测试');
 await create.locator('.course-multi-class-list input[type=checkbox]').first().check();
 await create.getByLabel('搜索授权班级').fill('C99');
 await create.locator('.course-multi-class-list input[type=checkbox]').check();
 await create.getByLabel(/创建后立即开课/).check();
 await create.getByRole('button',{name:'创建课程'}).click();await create.waitFor({state:'hidden'});
 const multi=p.locator('.teacher-course-card').filter({hasText:'多班创建测试'});await multi.getByText(/测试二班/).waitFor();
 await multi.getByText('进行中',{exact:true}).waitFor();
 await multi.getByRole('button',{name:'课程详情'}).click();const switchClass=p.getByLabel('切换授课班级',{exact:true});await switchClass.selectOption(await switchClass.getByRole('option',{name:/测试二班/}).getAttribute('value'));
 await btn('← 返回课程列表').click();await btn('＋ 新增课程').click();
 await create.getByLabel('课程名称').fill('课程整改测试');await create.getByLabel('学年',{exact:true}).selectOption('2026–2027');
 assert.equal(await create.getByLabel('学年',{exact:true}).evaluate(el=>el.tagName),'SELECT');
 const classChoices=create.locator('.course-multi-class-list input[type=checkbox]');
 assert.ok(await classChoices.count()>1);
 await classChoices.nth(1).check();await create.getByText('已选 2 个').waitFor();
 await create.getByRole('button',{name:'仅看已选'}).click();assert.equal(await classChoices.count(),2);
 await classChoices.nth(1).click();assert.equal(await classChoices.count(),1);await create.getByRole('button',{name:'查看全部'}).click();
 await create.getByLabel('学年',{exact:true}).selectOption('__more__');
 await create.getByLabel('学年起始年份').selectOption('2010');
 await create.getByText('所选学年：2010–2011').waitFor();
 await create.getByLabel('学期',{exact:true}).selectOption('第一学期');await create.getByRole('button',{name:'创建课程'}).click();
 await create.waitFor({state:'hidden'});await p.getByText('课程整改测试',{exact:true}).waitFor();
 const openCardAction=async(name,action)=>{const card=p.locator('.teacher-course-card').filter({hasText:name});const more=card.getByRole('button',{name:'更多课程操作'});await more.click();assert.equal(await more.getAttribute('aria-expanded'),'true');await card.getByRole('button',{name:action,exact:true}).click()};
 const testMore=p.locator('.teacher-course-card').filter({hasText:'课程整改测试'}).getByRole('button',{name:'更多课程操作'});
 await testMore.click();await p.keyboard.press('Escape');assert.equal(await testMore.getAttribute('aria-expanded'),'false');
 await openCardAction('课程整改测试','编辑信息');
 const historical=p.getByRole('dialog',{name:'编辑课程信息'});
 assert.equal(await historical.getByLabel('学年起始年份').inputValue(),'2010');
 await historical.getByRole('button',{name:'取消'}).click();
 await openCardAction('课程整改测试','删除');
 const deletion=p.getByRole('dialog',{name:'删除课程'});
 await deletion.getByRole('button',{name:'确认删除'}).click();await deletion.waitFor({state:'hidden'});
 assert.equal(await p.locator('.teacher-course-card').filter({hasText:'课程整改测试'}).count(),0);
 await openCardAction('课程改名浏览器测试','删除');
 const blocked=p.getByRole('dialog',{name:'无法删除课程'});
 await blocked.getByRole('alert').waitFor();assert.equal(await blocked.getByRole('button',{name:'确认删除'}).count(),0);
 await blocked.getByRole('button',{name:'查看结课检查'}).click();
 await p.getByRole('dialog',{name:'确认结课'}).getByRole('button',{name:'取消'}).click();
 await btn('＋ 新增课程').click();await create.getByLabel('课程名称').fill('课程改名浏览器测试');
 await create.getByLabel('学年',{exact:true}).selectOption('2026–2027');await create.getByLabel('学期',{exact:true}).selectOption('第一学期');
 await create.getByRole('button',{name:'创建课程'}).click();await create.getByRole('alert').getByText(/同名课程/).waitFor();
 p.once('dialog',d=>d.accept());await create.getByRole('button',{name:'取消'}).click();await create.waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);
 console.log('Teacher course detail navigation passed');
}finally{if(browser)await browser.close();server.kill()}
