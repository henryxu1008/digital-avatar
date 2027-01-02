// Controlled campus identities only. No external models, wallets, or production services.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {experimentBase,experimentPaths} from '../shared/experiment-api.ts';
import {teachingTestServer} from './teaching-test-server.mjs';

test('original experiment library uses the exact school course response and never equates shared catalog or another author with course ownership',{timeout:120000},async t=>{
 const {origin,login,request,courseId,otherCourseId}=await teachingTestServer(t,{browser:true,port:0,experiments:true});
 const fixtures=[[courseId,'T001','一班个人模板'],[otherCourseId,'T001','二班个人模板'],[courseId,'T002','另一位教师私人模板']];
 for(const [id,owner,title] of fixtures){
  const response=await request(owner,experimentBase(id)+experimentPaths.expTemplate,{key:randomUUID(),body:{templateId:randomUUID(),expectedRevision:0,title,references:'原件',guide:'操作',acceptance:'成果',enabled:true,rewardPoints:0,teacherRewardPoints:0}});
  assert.equal(response.status,200);
 }
 const read=async(owner,id)=>{const r=await request(owner,experimentBase(id));assert.equal(r.status,200);return r.data.templates};
 assert.ok((await read('T001',courseId)).some(t=>t.ownerId==='T001'&&t.title===fixtures[0][2]));
 assert.ok(!(await read('T001',otherCourseId)).some(t=>t.title===fixtures[0][2]));
 assert.ok(!(await read('T001',courseId)).some(t=>t.ownerId==='T002'));
 assert.equal((await request('T002',experimentBase(otherCourseId))).status,404);
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
 try{
  const page=await browser.newPage();await page.route(/^https?:/,r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await login(page.context(),'T001');await page.goto(origin+'/?teaching=remote#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('实验项目库'),{waitUntil:'domcontentloaded'});
  const heading=name=>page.getByRole('heading',{name,exact:true});
  await heading(fixtures[0][2]).waitFor();await heading(fixtures[1][2]).waitFor();
  await heading(fixtures[2][2]).waitFor({state:'hidden'});
  const choice=page.getByLabel('选择课程',{exact:true});await choice.selectOption({index:1});
  const classes=page.locator('.experiment-class-filter');await classes.locator('summary').click();
  await classes.getByRole('checkbox',{name:'人工智能二班'}).uncheck();await heading(fixtures[1][2]).waitFor({state:'hidden'});
  await heading(fixtures[0][2]).waitFor();await heading(fixtures[2][2]).waitFor({state:'hidden'});
  await classes.getByRole('checkbox',{name:'人工智能二班'}).check();await classes.getByRole('checkbox',{name:'人工智能一班'}).uncheck();
  await heading(fixtures[1][2]).waitFor();await heading(fixtures[0][2]).waitFor({state:'hidden'});
 }finally{await browser.close()}
});
