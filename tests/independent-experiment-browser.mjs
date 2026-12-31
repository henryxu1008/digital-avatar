
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const port=String(42000+Math.floor(Math.random()*10000)),origin='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',port,'--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage({viewport:{width:1440,height:900}});
 const button=name=>p.getByRole('button',{name,exact:true});
 await p.goto(origin);
 await p.evaluate(async()=>{
  const i=await import('/src/identity.ts'),e=await import('/src/experiments.ts');
  let s=e.clearLegacyOfficialExperiments(i.seedStore());
  s={...s,users:[...s.users,{...i.activeUser(s,'S001'),id:'S999',name:'补充学生',studentNumber:'S999'}],personal:{...s.personal,S999:{...s.personal.S001,points:0,ledger:[]}},classes:s.classes.map(c=>({...c,studentIds:c.studentIds.filter(id=>id!=='S001')}))};
  s=e.saveExperimentTemplate(s,i.activeUser(s,'T001'),{title:'独立实验浏览器测试',references:'资料',guide:'操作',acceptance:'结果',enabled:true,rewardPoints:5});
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
 await arrange.locator('.ea-class-option').filter({hasText:'其他授权学生'}).getByRole('checkbox').check();
 await arrange.getByLabel(/学生甲/).check();
 await arrange.getByRole('button',{name:'确认发布'}).click();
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
 await button('退出登录').click();await login('教师端','T001','Teacher@2026');await route('教师端','实验安排');
 await p.getByRole('row').filter({hasText:'独立实验浏览器测试'}).getByRole('button',{name:'查看安排'}).click();
 const arrangement=p.getByRole('dialog',{name:'实验安排详情'});await arrangement.getByRole('button',{name:'调整参与名单'}).click();
 const roster=p.getByRole('dialog',{name:'调整参与名单'});assert.equal(await roster.getByLabel(/学生甲/).isDisabled(),true);
 await roster.getByLabel(/补充学生/).check();await roster.getByRole('button',{name:'保存名单'}).click();
 await p.getByRole('dialog',{name:'实验安排详情'}).getByRole('button',{name:'关闭',exact:true}).click();await route('教师端','实验成果');
 await button('教师初验').click();const review=p.getByRole('dialog',{name:'教师初验'});
 await review.getByLabel('验收意见').fill('符合要求');await review.getByRole('button',{name:'初验通过并提交终验'}).click();
 await p.waitForFunction(()=>{const state=JSON.parse(localStorage.getItem('digital-avatar-demo-v2')||'{}'),assignment=state.experimentAssignments?.find(item=>item.title==='独立实验浏览器测试');return !!assignment&&state.experimentRuns?.some(run=>run.assignmentId===assignment.id&&run.status==='待平台终验')});
 await button('退出登录').click();await login('管理端','A001','Admin@2026');await route('管理端','实训统计');
 await p.getByRole('tab',{name:/待终验/}).click();await button('平台终验').click();
 const final=p.getByRole('dialog',{name:'平台终验'});await final.getByLabel('终验意见').fill('通过');await final.getByRole('button',{name:'终验通过并结算'}).click();
 await p.getByRole('tab',{name:'实训明细'}).click();
 await p.getByRole('row').filter({hasText:'独立实验浏览器测试'}).getByText('已验收').waitFor();
 const state=await p.evaluate(()=>JSON.parse(localStorage.getItem('digital-avatar-demo-v2')));
 const assignment=state.experimentAssignments.find(a=>a.title==='独立实验浏览器测试');
 assert.equal(assignment.courseId,undefined);
 assert.equal(state.experimentRuns.find(r=>r.assignmentId===assignment.id).status,'已验收');
 console.log('Independent experiment browser flow passed');
}finally{await browser?.close();server.kill()}
