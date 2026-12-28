import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';
import {pagePath} from '../src/semantic-paths.ts';
import {readPersistedStore} from './persisted-store.mjs';

const server=await startDemoServer('student-experiment-workflow');
let browser;
try{
 const s=legacySeedStore();
 s.experimentAssignments=[];s.experimentRuns=[];
 const add=(id,status,dueDate,templateId='E06')=>{
  s.experimentAssignments.push({id:'job-'+id,templateId,courseId:1,teacherId:'T001',title:'实验任务 '+id,
   dueDate,createdAt:'2026-01-01T00:00:00Z',acceptance:'检查成果',references:'示例',guide:'操作指南'});
  s.experimentRuns.push({id,assignmentId:'job-'+id,courseId:1,studentId:'S001',status});
 };
 // Actionable tasks deliberately arrive after the first ten source rows.
 for(let i=0;i<36;i++)add('complete-'+i,'已验收','2099-01-01');
 add('later','进行中','2099-06-30');
 add('sandbox','进行中','2099-01-02','E17');
 add('revision','需补充','2099-12-30');
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const page=await browser.newPage(),errors=[],posts=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 let connected=false,receipts=[];
 const backends=['JavaScript','Python','Node.js','无头浏览器'];
 await page.route('**/api/learning-execution/**',async route=>{
  if(!connected)return route.fulfill({status:404,json:{}});
  const req=route.request(),submit=req.method()==='POST';
  if(submit){
   posts.push({body:req.postDataJSON(),key:req.headers()['idempotency-key']});
   receipts=[{id:'fixture-receipt',backend:'Python',workspace:'临时实例',status:'已完成',experimentRunId:'sandbox',
    createdAt:'2026-12-17T00:00:00Z',finishedAt:'2026-12-17T00:00:01Z',logs:['fixture: 42'],files:[]}];
  }
  await route.fulfill({json:{principalId:'S001',backends,receipts,capabilities:{parameters:true,experimentLink:true},
   ...(submit?{submittedTaskId:'fixture-receipt'}:{})}});
 });
 const cards=page.locator('.experiment-task-card'),sandbox=cards.filter({hasText:'实验任务 sandbox'});
 const button=(root,name)=>root.getByRole('button',{name,exact:true});
 const detail=page.getByRole('dialog',{name:'实验详情'}),form=page.getByRole('dialog',{name:'提交实验成果'});
 const text=form.getByLabel('操作记录与成果说明',{exact:true});
 await openDemoPage(page,server.origin+pagePath('学生端','我的实验'),cards.first(),{key:'digital-avatar-demo-v2',store:s});
 assert.deepEqual((await cards.locator('h3').allTextContents()).slice(0,3),['实验任务 revision','实验任务 sandbox','实验任务 later']);
 await button(sandbox,'提交审核').click();
 await text.fill('仅在学生本机保存的内容');
 await button(form,'保存草稿').click();
 await button(form,'返回详情').click();
 await detail.getByRole('tab',{name:'成果记录'}).click();
 await detail.getByText('有未提交的实验草稿，仅本人可见。').waitFor();
 assert.ok(!JSON.stringify(await readPersistedStore(page)).includes('仅在学生本机保存的内容'));
 // Simulate an older workspace missing the derived order index.
 await page.evaluate(async()=>{
  const {useTable}=await import('/src/history-storage.ts');
  const {expRange}=await import('/src/experiment-projection.ts');
  const {space}=JSON.parse(localStorage.getItem('digital-avatar-demo-v2')).__learning;
  await useTable('readwrite',table=>new Promise((resolve,reject)=>{
   const req=table.delete(expRange([space,15,'studentOrder']));
   req.onsuccess=()=>resolve();req.onerror=()=>reject(req.error);
  }));
 });
 await page.reload();
 await sandbox.waitFor();
 assert.deepEqual((await cards.locator('h3').allTextContents()).slice(0,3),['实验任务 revision','实验任务 sandbox','实验任务 later']);
 await button(sandbox,'查看实验').click();
 await button(detail,'进入沙盒工作区').click();
 await button(page,'返回实验').waitFor();
 await button(page,'重新连接').waitFor();
 assert.ok(await button(page,'运行').isDisabled());
 const editor=page.getByRole('textbox',{name:'脚本编辑器'});
 assert.deepEqual(await page.getByLabel('运行环境').locator('option').allTextContents(),backends);
 await editor.fill('print(42)');
 await page.getByLabel('运行环境').selectOption('Node.js');
 await page.getByLabel('运行环境').selectOption('Python');
 assert.equal(await editor.inputValue(),'print(42)');
 await button(page,'返回实验').click();
 await button(detail,'进入沙盒工作区').click();
 await button(page,'返回实验').waitFor();
 assert.equal(await editor.inputValue(),'print(42)');
 connected=true;
 await button(page,'重新连接').click();
 await page.getByText('执行环境已连接',{exact:true}).waitFor();
 await button(page,'设置测试参数').click();
 await page.getByLabel('测试参数',{exact:true}).fill('[]');
 await button(page,'运行').click();
 await page.getByText('请输入有效的 JSON 对象（最多 8000 字符）',{exact:true}).waitFor();
 assert.equal(posts.length,0);
 await page.getByLabel('测试参数',{exact:true}).fill('{"limit":3}');
 await button(page,'收起测试参数').click();
 await button(page,'运行').click();
 await page.getByText('Python · 已完成',{exact:true}).waitFor();
 assert.equal(posts.length,1);
 assert.ok(posts[0].key);
 assert.equal(posts[0].body.experimentRunId,'sandbox');
 assert.equal(posts[0].body.principalId,undefined);
 assert.equal(posts[0].body.script,'print(42)');
 assert.deepEqual(posts[0].body.parameters,{limit:3});
 await button(page,'运行日志').click();
 await page.getByText('fixture: 42',{exact:true}).waitFor();
 await button(page,'历史记录').click();
 await button(page,'查看回执').click();
 await page.getByText('Python · 已完成',{exact:true}).waitFor();
 assert.equal(await button(page,'取消执行').count(),0);
 await button(page,'返回实验').click();
 await button(detail,'提交审核').click();
 await text.waitFor();
 assert.equal(await text.inputValue(),'仅在学生本机保存的内容');
 await text.fill('教师可以查看的正式提交');
 await button(form,'提交审核').click();
 await detail.getByRole('tab',{name:'成果记录'}).click();
 await detail.getByText('教师可以查看的正式提交',{exact:true}).first().waitFor();
 assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('experiment-draft:v1:')).length),0);
 assert.deepEqual(errors,[]);
 console.log('Student experiment priority, private draft, E17 sandbox receipt and return passed');
}finally{await browser?.close();await server.close()}
