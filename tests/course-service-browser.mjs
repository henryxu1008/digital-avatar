import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {activeUser,saveCourseQA,STORE_KEY} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct} from '../src/training-commerce.ts';
let s=seedStore();const teacher=activeUser(s,'T001');
s=saveAvatarProfile(s,teacher,{name:'课程测试分身',intro:'课程辅导',visibility:'仅自己'});
const avatar=s.personal[teacher.id].avatars[0].id;
s=bindSkill(s,teacher,'builtin-outline',avatar,true);
s=saveTrainingProduct(s,teacher,{name:'课程测试服务',description:'课程辅导',avatarId:avatar,skillId:'builtin-outline',price:'1',policy:{category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[],courseId:1}});
s=saveCourseQA(s,teacher,1,{question:'什么是人工智能？',answer:'课程问答测试答案',tags:[],enabled:true});
const origin='http://127.0.0.1:4217',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4217','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage(),errors=[];p.setDefaultTimeout(6000);p.on('pageerror',e=>errors.push(e.message));
 await p.goto(origin);await p.evaluate(({key,s})=>localStorage.setItem(key,JSON.stringify(s)),{key:STORE_KEY,s});await p.reload();
 const btn=name=>p.getByRole('button',{name,exact:true});
 async function login(role,id,password){await btn(role).click();await btn('校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(password);await btn('登录').click()}
 const route=(role,page)=>p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page));
 await login('教师端','T001','Teacher@2026');await route('教师端','课程管理');await p.waitForLoadState('networkidle');await btn('课程详情').first().click();await p.getByRole('heading',{name:'课程教学资源'}).waitFor();
 try{await p.locator('.teacher-course-links button').filter({hasText:'课程专属商品'}).click()}catch(e){console.log((await p.locator('body').innerText()).slice(-3500));throw e}
 await btn('发布至课程').click();await btn('商品对话').click();
 const dialog=p.getByRole('dialog',{name:'课程商品对话'});await dialog.getByLabel('会话消息').fill('什么是人工智能?');await dialog.getByRole('button',{name:'发送'}).click();await dialog.getByText('【课程问答库】课程问答测试答案').waitFor();
 await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
 assert.equal(await btn('＋ 创建课程专属商品').count(),0);
 try{await btn('← 返回课程详情').click()}catch(e){console.log((await p.locator('body').innerText()).slice(-2200));throw e}await p.getByRole('heading',{name:'课程教学资源'}).waitFor();
 await btn('退出登录').click();await login('学生端','S001','Student@2026');await route('学生端','我的课程');
 await btn('课程详情').first().click();await btn('开始商品对话').click();
 const studentDialog=p.getByRole('dialog',{name:'课程服务会话'});
 await studentDialog.getByText('课程常见问题').click();
 await studentDialog.getByRole('button',{name:'什么是人工智能？'}).click();
 assert.equal(await p.getByLabel('会话消息').inputValue(),'什么是人工智能？');
 await p.keyboard.press('Escape');await studentDialog.waitFor({state:'hidden'});
 await btn('开始商品对话').click();assert.equal(await p.getByLabel('会话消息').inputValue(),'什么是人工智能？');
 await btn('发送').click();
 await p.getByText('【课程问答库】课程问答测试答案').waitFor();assert.deepEqual(errors,[]);
 await studentDialog.locator('input[type=file]').setInputFiles({name:'课堂笔记.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-demo')});
 await studentDialog.getByText(/待发送 · 课堂笔记.pdf/).waitFor();
 await p.keyboard.press('Escape');await studentDialog.waitFor({state:'hidden'});
 await btn('开始商品对话').click();await studentDialog.getByText(/待发送 · 课堂笔记.pdf/).waitFor();
 await studentDialog.getByRole('button',{name:'发送'}).click();
 await studentDialog.getByRole('button',{name:/课堂笔记.pdf ·/}).click();
 await studentDialog.getByRole('link',{name:'下载附件'}).waitFor();
 await studentDialog.locator('input[type=file]').setInputFiles({name:'课堂摘要.txt',mimeType:'text/plain',buffer:Buffer.from('课堂摘要正文')});
 await studentDialog.getByRole('button',{name:'发送'}).click();
 await studentDialog.getByRole('button',{name:/课堂摘要.txt ·/}).click();
 await studentDialog.locator('.chat-attachment').filter({hasText:'课堂摘要.txt'}).getByRole('button',{name:'预览文档文本'}).click();
 await studentDialog.getByText('课堂摘要正文',{exact:true}).waitFor();
 console.log('Course service publish, preview, return and student conversation passed');
}finally{await browser?.close();server.kill()}
