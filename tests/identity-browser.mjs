import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const origin='http://127.0.0.1:4179';
const server=spawn(process.platform==='win32'?'npm.cmd':'npm',['run','dev','--','--host','127.0.0.1','--port','4179','--strictPort'],{stdio:'inherit',shell:process.platform==='win32'});
const route=(role,page)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page);
let browser;
try {
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:900}});
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.accept());
 const visible=async locator=>{await locator.waitFor({state:'visible',timeout:8000});assert.ok(await locator.isVisible())};
 const at=async(role,name)=>{await page.goto(route(role,name));await visible(page.getByRole('heading',{name,exact:true}).first())};
 const sso=async(role,id)=>{await page.getByRole('button',{name:role,exact:true}).click();await page.getByRole('button',{name:'校园账号',exact:true}).click();await page.getByLabel('选择账号').selectOption(id);await page.getByRole('button',{name:'校园账号登录',exact:true}).click();await visible(page.getByRole('button',{name:'退出登录',exact:true}))};
 const logout=async()=>{await page.getByRole('button',{name:'退出登录',exact:true}).click();await visible(page.getByRole('button',{name:'校园账号',exact:true}))};
 await page.goto(origin);
 await visible(page.getByText('湖北经济学院',{exact:true}));
 assert.ok(await page.locator('.auth-school-name').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=36),'Institution name must be prominent on desktop');
 await page.setViewportSize({width:375,height:812});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Login must not overflow horizontally on mobile');
 await visible(page.getByText('湖北经济学院',{exact:true}));
 await page.setViewportSize({width:1440,height:900});
 await page.getByLabel('选择账号').selectOption('S001');await page.getByRole('button',{name:'获取验证码',exact:true}).click();await page.getByLabel('验证码',{exact:true}).fill('000000');await page.getByRole('button',{name:'登录 / 注册',exact:true}).click();await visible(page.getByText('验证码错误、未发送或已过期，请重新获取',{exact:true}));await page.getByLabel('验证码',{exact:true}).fill('123456');await page.getByRole('button',{name:'登录 / 注册',exact:true}).click();await visible(page.getByRole('button',{name:'退出登录',exact:true}));
 await at('学生端','我的分身');await visible(page.getByText('甲的学习伙伴',{exact:false}).first());assert.equal(await page.getByText('乙的实训伙伴',{exact:false}).count(),0);await page.reload();await visible(page.getByRole('heading',{name:'我的分身',exact:true}));
 await page.goto(route('管理端','模型管理'));await visible(page.getByRole('heading',{name:'无权访问此页面',exact:true}));await page.getByRole('button',{name:'返回首页',exact:true}).click();await logout();
 await sso('学生端','S002');await at('学生端','我的分身');await visible(page.getByText('乙的实训伙伴',{exact:false}).first());assert.equal(await page.getByText('甲的学习伙伴',{exact:false}).count(),0);await logout();
 await sso('教师端','T001');await at('教师端','作业与测验');assert.equal(await page.getByText('智能体基础作业',{exact:true}).count(),0);await page.getByRole('button',{name:/发布作业/}).click();await page.getByLabel('作业标题').fill('浏览器测试作业');await page.getByLabel('题目',{exact:true}).fill('测试问题');await page.getByRole('button',{name:'确认',exact:true}).click();await visible(page.getByText('浏览器测试作业',{exact:true}).first());await logout();
 await sso('学生端','S001');await at('学生端','作业与测验');let row=page.getByRole('row').filter({hasText:'浏览器测试作业'});await row.getByRole('button',{name:'去作答'}).click();await page.getByLabel('我的答案').fill('浏览器测试答案');await page.getByRole('button',{name:'确认',exact:true}).click();await visible(row.getByText('待批阅',{exact:true}));await logout();
 await sso('教师端','T001');await at('教师端','作业与测验');row=page.getByRole('row').filter({hasText:'浏览器测试作业'}).filter({hasText:'学生甲'});await row.getByRole('button',{name:'AI批阅 / 复核',exact:true}).click();await page.getByLabel('教师确认分数').fill('88');await page.getByRole('button',{name:'确认',exact:true}).click();await row.getByRole('button',{name:'发布成绩',exact:true}).click();await visible(row.getByText('已发布',{exact:true}));await logout();
 await sso('学生端','S001');await at('学生端','作业与测验');await visible(page.getByRole('row').filter({hasText:'浏览器测试作业'}).getByText('88',{exact:true}));await logout();
 await sso('管理端','A002');await page.goto(route('管理端','模型管理'));await visible(page.getByRole('heading',{name:'无权访问此页面',exact:true}));await logout();
 await sso('管理端','A001');await at('管理端','课程与班级');await page.locator('article').filter({hasText:'人工智能实验班甲'}).getByRole('button',{name:'调整班级授权'}).click();await page.getByLabel('学生甲 · S001',{exact:true}).uncheck();await page.getByRole('button',{name:'确认授权',exact:true}).click();await logout();
 await sso('学生端','S001');await at('学生端','AI学习工作台');await visible(page.getByText('请联系教师或管理人员分配课程班级。',{exact:true}));await at('学生端','我的分身');await visible(page.getByText('甲的学习伙伴',{exact:false}).first());await logout();
 await page.goto(route('学生端','我的分身'));await visible(page.getByRole('heading',{name:'学生端登录',exact:true}));assert.deepEqual(errors,[]);
 console.log('Browser identity acceptance: login + invalid OTP, refresh, per-user resources, direct URL denial, assignment submission/review/publish, restricted admin, class revocation, logout passed.');
}finally{if(browser)await browser.close();server.kill()}
