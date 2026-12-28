import assert from 'node:assert/strict';
import test from 'node:test';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {teachingTestServer} from './teaching-test-server.mjs';

const production=process.argv.includes('--production');
const preview=production&&!process.argv.includes('--campus-build');
if(!production)process.env.VITE_TEACHING_MODE='campus';
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const field=(page,name)=>page.getByLabel(name,{exact:true});
const allow='允许使用已公开答案的练习题',release='发布成绩时公开第 1 题参考答案和解析';
const practiceTitle='自主练习复习卷',privateTitle='独立作答考核';
const shared={version:1,point:'样本',assignmentEnabled:true,enabled:true};
const dual={...shared,id:'dual',type:'多选题',question:'哪些样本可作练习？',selfTestEnabled:true,
 options:['甲','乙','丙'],correctAnswers:[0,2],explanation:'练习题解析'};
const closed={...shared,id:'private',type:'简答题',question:'如何划分样本？',selfTestEnabled:false,
 answer:'保留独立验证样本',explanation:'此题的分组依据'};

async function send(page,label,suffix){
 const [response]=await Promise.all([
  page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(suffix)),
  button(page,label).click()
 ]);
 assert.equal(response.status(),200,await response.text());
 return response.request().postDataJSON();
}

test('campus requires consent for public practice and remote grading waits for the last confidential submission',async t=>{
 const {origin,login,pool,courseId,otherCourseId,request}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 const roster=teachingSnapshot(2);
 roster.courses[0].questions.push(dual,closed);
 await replaceRoster(pool,roster);
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const pages=[],errors=[],publications=[];
 async function open(actor){
  const context=await browser.newContext();
  await login(context,actor);
  const page=await context.newPage();
  pages.push(page);
  page.setDefaultTimeout(15000);
  page.setDefaultNavigationTimeout(60000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().endsWith('/publication'))publications.push(r.postDataJSON())});
  return page;
 }
 async function api(actor,path,body,status=200){
  const result=await request(actor,path,{body,headers:{'x-teaching-format':'2'}});
  assert.equal(result.status,status,path+' '+JSON.stringify(result.data).slice(0,250));
  return result.data;
 }
 async function workPath(actor,title){
  const {items}=await api(actor,'/courses/'+courseId+'/works');
  return '/works/'+items.find(row=>row.title===title).id;
 }
 async function submit(actor,path){
  const work=await api(actor,path);
  assert.equal(work.status,'待提交');
  assert.doesNotMatch(JSON.stringify(work),/referenceAnswer|explanation|blockedAnswers|allowPublished/);
  await api(actor,path+'/submissions',{paperVersion:2,expectedRevision:work.revision,answers:{[work.items[0].id]:'独立作答'}});
 }

 try{
  const campus=await open('T001');
  const identity=campus.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/api/teaching/v1/me')&&r.ok(),{timeout:30000});
  await campus.goto(origin+(preview?'/?teaching=campus':'/'),{waitUntil:'domcontentloaded'});
  const {courses}=await (await identity).json();
  const catalog=courses.find(c=>c.id===courseId).questions;
  assert.equal(catalog.find(q=>q.id===dual.id).disclosure,'practice');
  assert.equal(catalog.find(q=>q.id===closed.id).disclosure,undefined);
  await campus.getByRole('heading',{name:'作业与测验',exact:true}).waitFor({timeout:30000});
  await button(campus,'布置作业').click();
  await field(campus,'作业标题').fill(practiceTitle);
  const consent=field(campus,allow),source=field(campus,'第 1 题来源');
  const option=id=>source.locator('option[value="bank:'+id+'"]');
  assert.equal(await consent.isChecked(),false);
  assert.equal(await option(dual.id).count(),0);
  assert.equal(await option(closed.id).count(),1);
  await campus.getByText(/1 道题可能已公开答案，已排除/).click();
  await campus.getByText('曾开放自测 · '+dual.question,{exact:true}).waitFor();
  await consent.check();
  assert.match(await option(dual.id).innerText(),/已公开/);
  await source.selectOption('bank:'+dual.id);
  // Withdrawing consent cannot silently convert the selection to a manual question.
  await consent.uncheck();
  assert.equal(await option(dual.id).count(),0);
  await button(campus,'发布作业').click();
  await campus.getByRole('alert').filter({hasText:'请重新选题'}).waitFor();
  await consent.check();
  const accepted=await send(campus,'发布作业','/assignment-batches');
  assert.equal(accepted.allowPublished,true);
  assert.deepEqual(accepted.questions[0].sourceQuestion,{id:dual.id,version:1});
  await campus.getByText('布置作业已确认。',{exact:true}).waitFor();
  const practicePath=await workPath('S001',practiceTitle);
  assert.equal((await api('T002',practicePath)).allowPublished,true);

  // A new batch must start closed even in the same tab and for the same class.
  await button(campus,'布置作业').click();
  assert.equal(await consent.isChecked(),false);
  await field(campus,'作业标题').fill(privateTitle);
  await source.selectOption('bank:'+closed.id);
  const confidential=await send(campus,'发布作业','/assignment-batches');
  assert.equal(confidential.allowPublished??false,false);
  const first=await workPath('S001',privateTitle),second=await workPath('S002',privateTitle);
  await submit('S001',first);
  const remote=await open('T002');
  await remote.goto(origin+'/teaching',{waitUntil:'domcontentloaded'});
  await remote.locator('button.rt-item').filter({hasText:privateTitle}).filter({hasText:'S001'}).click({timeout:30000});
  await field(remote,'第 1 题得分').fill('100');
  const warning=remote.getByRole('status').filter({hasText:'仍有人可以提交同题试卷'});
  assert.equal(await warning.count(),0);
  await field(remote,release).check();
  await warning.waitFor();
  await field(remote,release).uncheck();
  await warning.waitFor({state:'detached'});
  await field(remote,release).check();
  const grade=await send(remote,'保存批阅',first+'/grades');
  assert.equal(Object.values(grade.grades)[0].releaseAnswer,true);
  await remote.getByText(/同题试卷仍可提交，暂不能公开所选答案/).waitFor();
  const publish=button(remote,'发布成绩');
  assert.ok(await publish.isDisabled());
  assert.equal(publications.length,0);
  const pending=await api('S001',first);
  assert.equal(pending.status,'待发布');
  assert.doesNotMatch(JSON.stringify(pending),/score|awarded|referenceAnswer|explanation|blockedAnswers/);
  const held=await api('T001',first);
  assert.equal(held.allowPublished,false);
  assert.deepEqual(held.blockedAnswers,[held.items[0].id]);
  await api('T001',first+'/publication',{expectedRevision:held.revision},409);
  await submit('S002',second);

  const reloaded=remote.waitForResponse(r=>new URL(r.url()).pathname.endsWith(first)&&r.ok());
  await button(remote,'刷新').click();
  assert.equal((await (await reloaded).json()).blockedAnswers,undefined);
  remote.once('dialog',dialog=>dialog.accept());
  const published=await send(remote,'发布成绩',first+'/publication');
  assert.deepEqual(published,{expectedRevision:held.revision});
  assert.deepEqual(publications,[published]);
  const visible=await api('S001',first);
  assert.equal(visible.score,100);
  assert.equal(visible.items[0].referenceAnswer,closed.answer);
  assert.equal(visible.items[0].explanation,closed.explanation);
  assert.doesNotMatch(JSON.stringify(await api('S002',second)),/referenceAnswer|explanation/);
  const next=(await api('T001','/me')).courses.find(c=>c.id===courseId);
  assert.equal(next.questions.find(q=>q.id===closed.id).disclosure,'feedback');

  // Both students submit. After grading, another section opens the same
  // confidential question with no deadline, before the teacher publishes.
  const target=({id,rosterVersion,bankVersion})=>({courseId:id,rosterVersion,bankVersion});
  const title='跨班延后公开',questions=[{question:'',max:100,sourceQuestion:{id:'q1',version:1}}];
  await api('T001','/assignment-batches',{title,targets:[target(next)],questions});
  for(const actor of ['S001','S002']){
   const path=await workPath(actor,title),paper=await api(actor,path);
   await api(actor,path+'/submissions',{expectedRevision:paper.revision,answers:{[paper.items[0].id]:'独立测试集'}});
  }
  await remote.goto(origin+'/teaching',{waitUntil:'domcontentloaded'});
  await remote.locator('button.rt-item').filter({hasText:title}).filter({hasText:'S001'}).click();
  await field(remote,'第 1 题得分').fill('90');
  await field(remote,'第 1 题评语').fill('补充理由');
  await field(remote,release).check();
  const path=await workPath('S001',title);
  await send(remote,'保存批阅',path+'/grades');
  await remote.getByText('保存批阅已确认。',{exact:true}).waitFor();
  await publish.waitFor();
  const graded=await api('T002',path);
  assert.equal(graded.blockedAnswers,undefined);
  await api('T001','/assignment-batches',{title:'另一班独立作答',targets:[target(courses.find(c=>c.id===otherCourseId))],questions});
  remote.once('dialog',dialog=>dialog.accept());
  const [rejected]=await Promise.all([
   remote.waitForResponse(r=>r.url().endsWith(path+'/publication')),
   publish.click()
  ]);
  assert.equal(rejected.status(),409);
  await remote.getByText(/同题试卷仍可提交，暂不能公开所选答案/).waitFor();
  assert.ok(await publish.isDisabled());
  const choice=field(remote,release);
  assert.ok(await choice.isChecked());
  await choice.uncheck();
  assert.ok(await publish.isEnabled());
  await choice.check();
  assert.ok(await publish.isDisabled());
  await button(remote,'取消全部公开').click();
  await remote.getByText('仅发布成绩和评语。',{exact:true}).waitFor();
  assert.equal(await choice.isChecked(),false);
  remote.once('dialog',dialog=>dialog.accept());
  const sent=await send(remote,'发布成绩',path+'/publication');
  assert.deepEqual(sent,{expectedRevision:graded.revision,withdrawAnswers:[graded.items[0].id]});
  await remote.getByText('发布成绩已确认。',{exact:true}).waitFor();
  const result=await api('S001',path);
  assert.equal(result.score,90);
  assert.equal(result.items[0].comment,'补充理由');
  assert.doesNotMatch(JSON.stringify(result),/referenceAnswer|explanation/);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const page of pages)t.diagnostic((await page.locator('body').innerText()).slice(0,1400));
  throw error;
 }
});
