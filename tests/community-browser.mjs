import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const origin='http://127.0.0.1:4192';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4192','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage();let confirmations=0;p.on('dialog',async d=>{confirmations++;await d.accept()});
 const btn=(scope,name)=>scope.getByRole('button',{name,exact:true});
 const route=(role,page)=>p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page));
 async function login(role,id){if(id==='S-REVIEW01'){await btn(p,role).click();await btn(p,'验证码').click();await p.getByPlaceholder('请输入手机号').fill('19900008888');await btn(p,'获取验证码').click();await p.getByPlaceholder('请输入验证码').fill('123456');await btn(p,'登录').click();await btn(p,'退出登录').waitFor();return}await btn(p,role).click();await btn(p,'校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(id.startsWith('S')?'Student@2026':id.startsWith('T')?'Teacher@2026':'Admin@2026');await btn(p,'登录').click();await btn(p,'退出登录').waitFor()}
 const logout=()=>btn(p,'退出登录').click();
 await p.goto(origin);
 await p.evaluate(async()=>{const i=await import('/src/identity.ts');let s=i.seedStore();const a=i.activeUser(s,'A001');s=i.saveUser(s,a,{id:'S-REVIEW01',name:'测试互评学生',phone:'19900008888',role:'学生端',orgId:'O01',status:'启用',access:'普通'});s=i.saveClass(s,a,{...s.classes.find(c=>c.id==='C01'),studentIds:['S001','S-REVIEW01']});localStorage.setItem(i.STORE_KEY,JSON.stringify(s))});await p.reload();await login('学生端','S001');
 await p.evaluate(()=>{const key='digital-avatar-demo-v2',s=JSON.parse(localStorage.getItem(key));s.personal.S001.learningArtifacts=[{id:'community-fixture',kind:'学习笔记快照',sourceId:'fixture-note',title:'测试成果',content:'公开测试内容',courseId:1,materials:[],createdAt:new Date().toISOString()}];localStorage.setItem(key,JSON.stringify(s))});await p.reload();
 await route('学生端','我的作品');await btn(p,'＋ 创建作品').click();let dialog=p.getByRole('dialog',{name:'作品编辑'});
 assert.equal(await btn(dialog,'保存草稿').isEnabled(),false);await dialog.getByLabel('作品名称').fill('未保存');await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.equal(confirmations,1);
 await btn(p,'＋ 创建作品').click();dialog=p.getByRole('dialog',{name:'作品编辑'});await dialog.getByLabel('关联学习产物').selectOption('community-fixture');await dialog.getByLabel('作品名称').fill('临时草稿');await dialog.getByLabel('作品简介').fill('删除测试');await btn(dialog,'保存草稿').click();
 await btn(p,'查看详情').click();dialog=p.getByRole('dialog',{name:'作品详情'});await btn(dialog,'删除草稿').click();await dialog.waitFor({state:'hidden'});assert.equal(confirmations,2);
 await btn(p,'＋ 创建作品').click();dialog=p.getByRole('dialog',{name:'作品编辑'});
 await dialog.getByLabel('关联学习产物').selectOption('community-fixture');await dialog.getByLabel('作品名称').fill('课程作品测试');await dialog.getByLabel('作品简介').fill('课程案例');await dialog.getByRole('checkbox').check();await btn(dialog,'保存草稿').click();
 await btn(p,'查看详情').click();dialog=p.getByRole('dialog',{name:'作品详情'});await dialog.getByRole('checkbox').check();await btn(dialog,'提交公开审核').click();
 await logout();await login('管理端','A001');await route('管理端','内容审核');await btn(p,'查看详情').click();dialog=p.getByRole('dialog',{name:'作品详情'});assert.equal(await btn(dialog,'确认审核').isEnabled(),false);await dialog.getByLabel('审核决定').selectOption('通过');await dialog.getByLabel('审核理由').fill('内容符合要求');await btn(dialog,'确认审核').click();
 await logout();await login('教师端','T001');await route('教师端','作品互评');await btn(p,'查看详情').click();dialog=p.getByRole('dialog',{name:'作品详情'});await dialog.getByLabel('评价学生').selectOption('S-REVIEW01');await dialog.getByLabel('评价标准').fill('检查案例完整性');await btn(dialog,'安排互评').click();
 assert.equal(await btn(dialog,'安排互评').count(),0);await btn(dialog,'取消任务').click();await dialog.getByLabel('评价学生').selectOption('S-REVIEW01');await dialog.getByLabel('评价标准').fill('检查案例完整性');await btn(dialog,'安排互评').click();await btn(dialog,'关闭').click();
 await logout();await login('学生端','S-REVIEW01');await route('学生端','我的作品');await btn(p,'互评任务').click();await btn(p,'评价作品').click();dialog=p.getByRole('dialog',{name:'课程互评'});await dialog.getByLabel('评分（1–100）').fill('90');await dialog.getByLabel('评价建议').fill('案例清晰');await btn(dialog,'提交评价').click();
 await route('学生端','社区动态');await p.getByLabel('搜索作品').fill('不存在');await btn(p,'清除筛选').click();await btn(p,'收藏').click();await btn(p,'我的收藏').click();await btn(p,'查看详情').click();dialog=p.getByRole('dialog',{name:'作品详情'});await dialog.getByLabel('评论').fill('值得学习');await btn(dialog,'发表评论').click();await dialog.getByText(/值得学习/).waitFor();assert.ok(await btn(dialog,'取消收藏').isVisible());await btn(dialog,'删除评论').click();await dialog.getByText('暂无评论。').waitFor();await btn(dialog,'取消收藏').click();await dialog.waitFor({state:'hidden'});
 console.log('Community publication, review, peer assessment and interaction passed');
}finally{if(browser)await browser.close();server.kill()}
