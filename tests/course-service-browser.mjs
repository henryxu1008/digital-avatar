import {legacySeedStore as seedStore} from './legacy-demo-store.ts';
import {openDemoPage,startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import {waitForStored,readPersistedStore} from './persisted-store.mjs';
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
const server=await startDemoServer('course-service'),{origin}=server;
let browser;
try{
 browser=await chromium.launch();const p=await browser.newPage(),errors=[];p.setDefaultTimeout(6000);p.on('pageerror',e=>errors.push(e.message));
 const btn=name=>p.getByRole('button',{name,exact:true});
 await openDemoPage(p,origin,btn('教师端'),{key:STORE_KEY,store:s});
 async function login(role,id,password){await btn(role).click();await btn('校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(password);await btn('登录').click();await btn('退出登录').waitFor()}
 const route=(role,page)=>p.goto(origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page));
 await login('教师端','T001','Teacher@2026');await route('教师端','课程管理');await p.waitForLoadState('networkidle');await btn('课程详情').first().click();await p.getByRole('heading',{name:'课程教学资源'}).waitFor();
 try{await p.locator('.teacher-course-links button').filter({hasText:'课程专属服务'}).click()}catch(e){console.log((await p.locator('body').innerText()).slice(-3500));throw e}
 await btn('发布至课程').click();
 await btn('助教设置').click();
 const settings=p.getByRole('dialog',{name:'课程 AI 助教设置'});
 await settings.getByLabel('欢迎语').fill('欢迎来到人工智能课程');
 await settings.getByLabel('启用深度思考').uncheck();
 assert.equal(await settings.getByLabel('允许联网检索').isDisabled(),true);
 await settings.getByText('学习场景策略').click();
 await settings.getByLabel('课后复习').fill('先复述重点，再检查遗漏。');
 await settings.getByRole('button',{name:'保存设置'}).click();
 await settings.waitFor({state:'hidden'});
 await btn('服务对话').click();
 const dialog=p.getByRole('dialog',{name:'课程服务对话'});await dialog.getByLabel('会话消息').fill('什么是人工智能?');await dialog.getByRole('button',{name:'发送',exact:true}).click();await dialog.getByText('【课程问答库】课程问答测试答案').waitFor();
 await dialog.getByText('欢迎来到人工智能课程').waitFor();
 await p.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
 assert.equal(await btn('＋ 创建课程专属服务').count(),0);
 try{await btn('← 返回课程详情').click()}catch(e){console.log((await p.locator('body').innerText()).slice(-2200));throw e}await p.getByRole('heading',{name:'课程教学资源'}).waitFor();
 await btn('退出登录').click();await login('学生端','S001','Student@2026');await route('学生端','我的课程');
 await btn('课程详情').first().click();await btn('开始服务对话').click();
 const studentDialog=p.getByRole('dialog',{name:'课程服务会话'});
 await studentDialog.getByText('课程常见问题').click();
 await studentDialog.getByRole('button',{name:'什么是人工智能？'}).click();
 assert.equal(await p.getByLabel('会话消息').inputValue(),'什么是人工智能？');
 await p.keyboard.press('Escape');await studentDialog.waitFor({state:'hidden'});
 await btn('开始服务对话').click();assert.equal(await p.getByLabel('会话消息').inputValue(),'什么是人工智能？');
 await btn('发送').click();
 await p.getByText('【课程问答库】课程问答测试答案').waitFor();assert.deepEqual(errors,[]);
 await studentDialog.getByLabel('学习场景').selectOption('课后复习');
 await studentDialog.getByText('先复述重点，再检查遗漏。').waitFor();
 await studentDialog.getByText(/课程资料来源/).click();
 await studentDialog.getByRole('checkbox').first().uncheck();
 await studentDialog.getByRole('button',{name:'恢复全部资料'}).click();
 await studentDialog.getByLabel('会话消息').fill('智能体通过感知环境规划任务');
 await studentDialog.getByRole('button',{name:'发送',exact:true}).click();
 await studentDialog.getByText(/【课程资料原文 · 本地匹配】/).waitFor();
 await studentDialog.getByText(/来源 · 课程资料/).waitFor();
 await studentDialog.getByRole('button',{name:/来源 · 课程资料.*查看原文/}).click();
 const sourcePreview=p.getByRole('dialog',{name:'课程资料预览'});
 await sourcePreview.waitFor();
 await p.keyboard.press('Escape');await sourcePreview.waitFor({state:'hidden'});
 await studentDialog.waitFor();
 await studentDialog.locator('input[type=file]').setInputFiles({name:'课堂笔记.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-demo')});
 await studentDialog.getByText(/待发送 · 课堂笔记.pdf/).waitFor();
 await p.keyboard.press('Escape');await studentDialog.waitFor({state:'hidden'});
 await btn('开始服务对话').click();await studentDialog.getByText(/待发送 · 课堂笔记.pdf/).waitFor();
 await studentDialog.getByRole('button',{name:'发送',exact:true}).click();
 await studentDialog.getByRole('button',{name:/课堂笔记.pdf ·/}).click();
 await studentDialog.getByRole('link',{name:'下载附件'}).waitFor();
 // Hold the actual project commit so that the attachment is opened from
 // the optimistic page, then re-read as the same chat page from IndexedDB.
 await p.evaluate(async()=>{
  const repo=await import('/src/local-persistence.ts');
  await repo.flushLearningWrites();
  await new Promise(held=>{
   void navigator.locks.request('digital-avatar-learning-v1:migration',()=>new Promise(release=>{
    window.commitSummary=async()=>{release();await repo.flushLearningWrites()};
    held();
   }));
  });
 });
 await studentDialog.locator('input[type=file]').setInputFiles({name:'课堂摘要.txt',mimeType:'text/plain',buffer:Buffer.from('课堂摘要正文')});
 await studentDialog.getByRole('button',{name:'发送',exact:true}).click();
 await studentDialog.getByRole('button',{name:/课堂摘要.txt ·/}).click();
 await studentDialog.locator('.chat-attachment').filter({hasText:'课堂摘要.txt'}).getByRole('button',{name:'预览文档文本'}).click();
 const summary=studentDialog.getByText('课堂摘要正文',{exact:true});
 await summary.waitFor();
 await p.evaluate(()=>window.commitSummary());
 await waitForStored(p,s=>s.marketConversations?.some(c=>c.messages.some(m=>m.attachment?.name==='课堂摘要.txt')));
 await studentDialog.getByRole('log').getByText('加载中…').waitFor({state:'hidden'});
 await summary.waitFor();
 await studentDialog.locator('input[type=file]').setInputFiles({name:'财政笔记.txt',mimeType:'text/plain',buffer:Buffer.from('财政支出用于提供公共服务。')});
 await studentDialog.getByLabel('会话消息').fill('财政支出');
 await studentDialog.getByRole('button',{name:'发送',exact:true}).click();
 await studentDialog.getByText(/【会话附件原文 · 本地匹配】财政支出/).waitFor();
 // Delay the real attachment transaction callback until the dialogue has
 // closed. A local reply must not appear or charge the student afterwards.
 const before=await waitForStored(p,s=>s.marketConversations?.some(c=>c.messages.some(m=>m.attachment?.name==='财政笔记.txt')));
 await p.evaluate(()=>{
  const put=IDBObjectStore.prototype.put,remove=IDBObjectStore.prototype.delete;
  IDBObjectStore.prototype.put=function(...args){
   const req=put.apply(this,args),tx=this.transaction;
   if(tx.db.name==='digital-avatar-chat-files'&&args[0]?.name==='取消发送.txt'){
    IDBObjectStore.prototype.put=put;
    req.addEventListener('success',()=>{
     const finish=tx.oncomplete;
     tx.oncomplete=event=>{window.releaseUpload=()=>finish.call(tx,event)};
    });
    IDBObjectStore.prototype.delete=function(id){
     const deletion=remove.call(this,id);
     if(this.transaction.db.name===tx.db.name&&id===args[1]){
      IDBObjectStore.prototype.delete=remove;
      this.transaction.addEventListener('complete',()=>{window.uploadRemoved=true});
     }
     return deletion;
    };
   }
   return req;
  };
 });
 await studentDialog.locator('input[type=file]').setInputFiles({name:'取消发送.txt',mimeType:'text/plain',buffer:Buffer.from('未发送的课程材料')});
 await studentDialog.getByRole('button',{name:'发送',exact:true}).click();
 await p.waitForFunction(()=>!!window.releaseUpload);
 await p.keyboard.press('Escape');await studentDialog.waitFor({state:'hidden'});
 await p.evaluate(()=>window.releaseUpload());
 await p.waitForFunction(()=>window.uploadRemoved);
 const after=await readPersistedStore(p);
 assert.deepEqual(after.marketConversations,before.marketConversations);
 assert.deepEqual(after.serviceUsage,before.serviceUsage);
 assert.equal(after.personal.S001.points,before.personal.S001.points);
 assert.deepEqual(errors,[]);
 console.log('Course service publish, preview, return and student conversation passed');
}finally{await browser?.close();await server.close()}
