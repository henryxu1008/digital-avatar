import {startDemoServer} from './demo-vite.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const server=await startDemoServer('practice-statistics');
const {origin}=server;
let browser;
try{
 browser=await chromium.launch();
 const p=await browser.newPage({viewport:{width:1440,height:900}});
 await p.goto(origin);
 await p.evaluate(async()=>{
  const i=await import('/src/identity.ts');
  const s=i.seedStore();
  s.users.find(u=>u.id==='S001').name='统计学生一';s.users.find(u=>u.id==='T001').name='统计教师一';
  s.experimentAssignments=[
   {id:'test-a',courseId:1,templateId:'t',title:'统计测试项目',references:'资料',guide:'指导',acceptance:'标准',teacherId:'T001',createdAt:'2026-12-01',dueDate:'2099-01-01'},
   {id:'demo-a',courseId:1,templateId:'d',title:'演示测试项目',references:'资料',guide:'指导',acceptance:'标准',teacherId:'T001',createdAt:'2026-12-01',dueDate:'2099-01-01',demo:true}
  ];
  s.experimentRuns=[
   {id:'r1',assignmentId:'test-a',courseId:1,studentId:'S001',status:'待平台终验',submittedAt:'2026-12-02'},
   {id:'r2',assignmentId:'demo-a',courseId:1,studentId:'S001',status:'已验收'}
  ];
  localStorage.setItem(i.STORE_KEY,JSON.stringify(s));
 });
 await p.reload();
 const btn=name=>p.getByRole('button',{name,exact:true});
 await btn('管理端').click();await btn('校园账号').click();
 await p.getByLabel('校园账号',{exact:true}).fill('A001');
 await p.getByPlaceholder('请输入密码').fill('Admin@2026');
 await btn('登录').click();await btn('退出登录').waitFor();
 await p.evaluate(()=>{location.hash='#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('实训统计')});
 await p.getByRole('tab',{name:'课程总览'}).waitFor();
 await p.getByRole('tab',{name:'学生任务'}).click();
 await p.getByText('统计测试项目',{exact:true}).waitFor();
 assert.equal(await p.getByText('演示测试项目',{exact:true}).count(),0);
 await p.getByLabel('搜索实训记录').fill('统计教师一');await p.getByText('统计测试项目',{exact:true}).waitFor();
 await p.getByLabel('搜索实训记录').fill('');
 await btn('查看记录').click();await p.getByRole('dialog',{name:'实验详情'}).waitFor();
 await p.getByRole('button',{name:'关闭实验详情'}).click();
 await p.getByRole('tab',{name:'覆盖评估'}).click();
 assert.ok(await p.getByText('覆盖未达标',{exact:true}).count()>0);
 await p.getByLabel('搜索实训记录').fill('无此实训或课程');await p.getByText('暂无匹配的实训记录').waitFor();
 await p.getByRole('tab',{name:/待终验/}).click();
 await btn('开始终验').waitFor();
 await p.getByRole('tab',{name:'课程总览'}).click();
 for(const q of ['统计学生一','S001']){await p.getByLabel('搜索实训记录').fill(q);await p.locator('.practice-statistics table tbody tr').first().waitFor()}
 await p.getByLabel('搜索实训记录').fill('不存在的课程');
 await p.getByText('暂无匹配的实训记录').waitFor();
 await btn('清除筛选').click();
 console.log('Practice statistics browser checks passed');
}finally{await browser?.close();await server.close()}

