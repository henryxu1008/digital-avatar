
import {readPersistedStore} from './persisted-store.mjs';
import {startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const server=await startDemoServer('independent-experiment'),{origin}=server;
let browser;
try{
 browser=await chromium.launch();const p=await browser.newPage({viewport:{width:1440,height:900}});
 const button=name=>p.getByRole('button',{name,exact:true});
 await p.goto(origin);
 await p.evaluate(async()=>{
  const i=await import('/src/identity.ts'),e=await import('/src/experiments.ts');
  let s=e.clearLegacyOfficialExperiments(i.seedStore());
  s={...s,users:[...s.users,{...i.activeUser(s,'S001'),id:'S999',name:'补充学生',studentNumber:'S999'}],personal:{...s.personal,S999:{...s.personal.S001,points:0,ledger:[]}},classes:s.classes.map(c=>({...c,studentIds:c.studentIds.filter(id=>id!=='S001')}))};
  s=e.saveExperimentTemplate(s,i.activeUser(s,'T001'),{title:'独立实验浏览器测试',references:'资料',guide:'操作',acceptance:'结果',enabled:true,rewardPoints:5});
  // Exercise the paged path even for an otherwise small classroom.
  const project=s.experimentTemplates.find(t=>t.title==='独立实验浏览器测试');
  s.experimentTemplates.push(...Array.from({length:70},(_,i)=>({...project,id:'archived-'+i,archived:true,enabled:false})));
  s=e.saveExperimentTemplate(s,i.activeUser(s,'A001'),{title:'自主练习连按测试',references:'资料',guide:'操作',acceptance:'结果',enabled:true});
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));
 });await p.reload();
 async function login(role,id,password){await button(role).click();await button('校园账号').click();await p.getByLabel('校园账号',{exact:true}).fill(id);await p.getByPlaceholder('请输入密码').fill(password);await button('登录').click();await button('退出登录').waitFor()}
 async function route(role,page){await p.evaluate(({role,page})=>{location.hash='#/'+encodeURIComponent(role)+'/'+encodeURIComponent(page)},{role,page});await p.waitForTimeout(250)}
 await login('教师端','T001','Teacher@2026');await route('教师端','实验项目库');
 const card=p.locator('.experiment-library-card').filter({hasText:'独立实验浏览器测试'});
 await card.getByRole('button',{name:'安排实验'}).click();
 const arrange=p.getByRole('dialog',{name:'安排实验'});
 assert.equal(await arrange.getByLabel('课程',{exact:true}).inputValue(),'');
 await arrange.getByLabel('截止日期').fill('2099-01-31');
 // The dialog is mounted only after the paged read. Its Escape handler
 // must attach to the rendered dialog, and cancelling must preserve edits.
 const prompt=p.waitForEvent('dialog').then(async dialog=>{
  assert.match(dialog.message(),/实验安排尚未发布/);
  await dialog.dismiss();
 });
 await Promise.all([prompt,p.keyboard.press('Escape')]);
 assert.equal(await arrange.getByLabel('截止日期').inputValue(),'2099-01-31');
 await arrange.locator('.ea-class-option').filter({hasText:'其他授权学生'}).getByRole('checkbox').check();
 await arrange.getByLabel(/学生甲/).check();
 await arrange.getByRole('button',{name:'确认发布'}).click();
 await p.getByText('实验已安排',{exact:true}).waitFor();
 await button('退出登录').click();await login('学生端','S001','Student@2026');await route('学生端','我的实验');
 const task=p.locator('.experiment-library-card').filter({hasText:'独立实验浏览器测试'});
 await task.getByRole('button',{name:'开始实验'}).click();
 const detail=p.getByRole('dialog',{name:'实验详情'});
 assert.equal(await detail.count(),0);await task.getByRole('button',{name:'提交审核'}).click();
 const submit=p.getByRole('dialog',{name:'提交实验成果'});
 await submit.getByLabel('操作记录与成果说明').fill('完成独立实验');
 await submit.getByRole('button',{name:'提交审核',exact:true}).click();
 await submit.waitFor({state:'hidden'});
 await detail.getByRole('button',{name:'关闭',exact:true}).click();
 await button('自主练习').click();
 await p.locator('.experiment-library-card').filter({hasText:'自主练习连按测试'}).getByRole('button',{name:'领取并开始'}).click();
 const practice=p.getByRole('dialog',{name:'自主练习记录'});
 await practice.getByLabel('练习记录').fill('自主记录');
 // Hold the real writer lock until both clicks have happened. Without a
 // queued finish they use the same revision and the second write is lost.
 await p.evaluate(()=>new Promise(acquired=>{
  void navigator.locks.request('digital-avatar-learning-v1:migration',{mode:'exclusive'},()=>new Promise(release=>{
   window.releaseProgress=release;acquired();
  }));
 }));
 try{
  await practice.getByRole('button',{name:'保存进度'}).click();
  await practice.getByLabel('练习记录').fill('自主记录补充');
  await practice.getByRole('button',{name:'完成练习'}).click();
 }finally{await p.evaluate(()=>window.releaseProgress())}
 await practice.waitFor({state:'hidden'});
 await p.getByLabel('自主实验视图').selectOption('我的记录');
 await p.getByText('已完成',{exact:true}).waitFor();
 await button('查看记录').click();
 await p.waitForFunction(()=>document.querySelector('textarea[aria-label="练习记录"]')?.value==='自主记录补充');
 await practice.getByRole('button',{name:'关闭',exact:true}).click();
 await button('退出登录').click();await login('教师端','T001','Teacher@2026');await route('教师端','实验安排');
 await p.getByRole('row').filter({hasText:'独立实验浏览器测试'}).getByRole('button',{name:'查看安排'}).click();
 const arrangement=p.getByRole('dialog',{name:'实验安排详情'});await arrangement.getByRole('button',{name:'调整参与名单'}).click();
 const roster=p.getByRole('dialog',{name:'调整参与名单'});assert.equal(await roster.getByLabel(/学生甲/).isDisabled(),true);
 await roster.getByLabel(/补充学生/).check();await roster.getByRole('button',{name:'保存名单'}).click();
 await p.getByRole('dialog',{name:'实验安排详情'}).getByRole('button',{name:'关闭',exact:true}).click();await route('教师端','实验成果');
 await button('教师初验').click();const review=p.getByRole('dialog',{name:'教师初验'});
 await review.getByLabel('验收意见').fill('符合要求');await review.getByRole('button',{name:'初验通过并提交终验'}).click();
 await p.getByText('初验通过，已提交平台终验',{exact:true}).waitFor();
 await button('退出登录').click();await login('管理端','A001','Admin@2026');await route('管理端','实训统计');
 await p.getByRole('tab',{name:/待终验/}).click();await button('开始终验').click();
 const final=p.getByRole('dialog',{name:'平台终验'});await final.getByLabel('终验意见').fill('通过');await final.getByRole('button',{name:'终验通过并结算'}).click();
 await p.getByText('平台终验已保存，符合条件的奖励已结算',{exact:true}).waitFor();
 await p.getByRole('tab',{name:'学生任务'}).click();
 await p.getByRole('row').filter({hasText:'独立实验浏览器测试'}).getByText('已验收').waitFor();
 const state=await readPersistedStore(p);
 const assignment=state.experimentAssignments.find(a=>a.title==='独立实验浏览器测试');
 assert.equal(assignment.courseId,undefined);
 assert.deepEqual(state.selfExperimentRuns.map(r=>[r.status,r.result]),[['已完成','自主记录补充']]);
 assert.deepEqual(state.experimentRuns.filter(r=>r.assignmentId===assignment.id).map(r=>[r.studentId,r.status]),[['S001','已验收'],['S999','待开始']]);
 console.log('Independent experiment browser flow passed');
}finally{await browser?.close();await server.close()}
