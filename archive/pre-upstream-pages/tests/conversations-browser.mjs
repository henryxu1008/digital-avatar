import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import getPort from 'get-port';
import {teachingTestServer} from './teaching-test-server.mjs';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {exportSkillPackage,makeSkillPackage} from '../src/skill-package.ts';

const panel=p=>p.getByRole('dialog',{name:'会话与智能体',exact:true});
const button=(p,name)=>panel(p).getByRole('button',{name,exact:true});
const click=(p,name)=>button(p,name).click();
const field=(p,name)=>panel(p).getByLabel(name,{exact:true});
const text=(p,value)=>panel(p).getByText(value).first().waitFor();
const open=async p=>{await p.getByRole('button',{name:'会话与智能体',exact:true}).click();await panel(p).waitFor()};
const room=async(p,name)=>{
 await panel(p).getByRole('button').filter({hasText:name}).click();
 await panel(p).getByRole('heading',{name,exact:true}).waitFor();
};
const reload=async(p,name)=>{await p.reload({waitUntil:'domcontentloaded'});await open(p);await room(p,name)};
const fill=(p,body)=>field(p,'消息内容').fill(body);
const pin=({resourceId,revision})=>({resourceId,revision});

test('campus conversation resumes an interrupted model stream, restores drafts and rechecks participants and mounted originals',async t=>{
 const {env,origin,login,request,pool,courseId,restart}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 env.P3_TEST_MODEL='true';
 await restart();
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const errors=[];
 async function device(width,sub='S001'){
  const c=await browser.newContext({viewport:{width,height:850}});
  await login(c,sub);
  const p=await c.newPage();
  p.setDefaultTimeout(30000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>d.accept());
  await p.goto(origin+(width>500?'/student/assignments?teaching=campus':'/?teaching=remote'),{waitUntil:'domcontentloaded'});
  await open(p);
  return p;
 }
 async function api(path,body){
  const res=await request('S001',path,{body});
  assert.equal(res.status,200,path+' '+JSON.stringify(res.data).slice(0,180));
  return res.data;
 }
 async function original(name,purpose,bytes){
  const actor={sub:'S001',role:'学生端',iss:env.SKILL_SESSION_ISSUER,courseIds:[courseId]};
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const {fileId}=await beginResourceFile(pool,actor,randomUUID(),{name,purpose,size:bytes.length,sha256});
  await putResourcePart(pool,actor,fileId,0,sha256,bytes);
  await completeResourceFile(pool,actor,fileId);
  return fileId;
 }
 const questionId=randomUUID();
 await api('/courses/'+courseId+'/questions',{questionId,question:'课堂中的折射实验'});
 const {libraryId}=await api('/library-graphs',{name:'课堂资料',scope:'personal',enabled:true,visibility:'internal',
  expectedRevision:0,intro:'',entries:[],entities:[],relations:[]});
 const raw=Buffer.from('光线折射的角度与介质有关。');
 const create={published:false,indexed:false,text:'',links:[],expectedRevision:0};
 const material=await api('/resources',{...create,kind:'knowledge',title:'光学讲义',indexed:true,library:{libraryId,revision:1},
  fileId:await original('optics.txt','knowledge',raw)});
 const skill=await api('/resources',{...create,kind:'skill',title:'实验说明',
  fileId:await original('experiment.zip','skill',Buffer.from(exportSkillPackage(makeSkillPackage('experiment','实验说明','列出计算过程。'))))});
 const avatar=await api('/avatars',{name:'物理伙伴',intro:'',identity:'',values:'',style:'',boundaries:'',expectedRevision:0});
 await api('/avatars/'+avatar.avatarId+'/resources',{expectedRevision:0,avatarRevision:1,links:[pin(material),pin(skill)]});
 const dispatched=async()=> (await pool.query('SELECT count(*)::int AS n FROM teaching.conversation_tasks WHERE dispatched_at IS NOT NULL')).rows[0].n;
 const laptop=await device(1366),phone=await device(390);
 const title='光学复习';
 try{
  await click(laptop,'新建会话');
  await field(laptop,'会话名称').fill(title);
  await field(laptop,'所属课程').selectOption(String(courseId));
  await field(laptop,'课程答疑').selectOption(questionId);
  await click(laptop,'创建会话');
  await text(laptop,'已关联的课程答疑');
  const id=(await api('/conversations')).items[0].conversationId;
  const path='/conversations/'+id;
  await panel(laptop).getByText(/添加附件/).click();
  await panel(laptop).getByLabel(/光学讲义 · optics/).check();
  await field(laptop,'回复模型').selectOption('91');
  await panel(laptop).getByText('分身与智能体设置').click();
  await field(laptop,'选择分身').selectOption(avatar.avatarId);
  await click(laptop,'使用此分身和挂载');
  await text(laptop,'已选择此分身');
  await fill(laptop,'折射原理是什么？');

  // Lose a read after the first delta, require the same cursor on retry.
  let received=false,lostAt,continued=false;
  const cursors=[];
  await laptop.route('**/conversation-tasks/*?*',async route=>{
   const after=Number(new URL(route.request().url()).searchParams.get('after'));
   cursors.push(after);
   if(received&&lostAt===undefined){
    lostAt=after;
    await route.abort('connectionreset');
    return;
   }
   if(lostAt!==undefined&&!continued)continued=after===lostAt;
   const response=await route.fetch();
   const data=await response.json();
   if(data.events?.some(e=>e.kind==='delta'))received=true;
   await route.fulfill({response});
  });
  await click(laptop,'发送并生成回复');
  await text(laptop,'第一段第二段已完成');
  assert.ok(lostAt>0&&continued,JSON.stringify(cursors));
  assert.equal(await dispatched(),1);
  await click(laptop,'查看任务记录');
  await text(laptop,'0.01 积分');
  await panel(laptop).getByText('任务记录',{exact:true}).click();
  await text(laptop,'读取 SKILL.md');
  await panel(laptop).getByText(/查看引用/).click();
  await text(laptop,'光学讲义');
  assert.equal((await api(path)).messages.length,2);
  await click(phone,'刷新会话');
  await room(phone,title);
  await text(phone,'第一段第二段已完成');
  const [download]=await Promise.all([phone.waitForEvent('download'),click(phone,'下载附件 1 · 版本 1')]);
  assert.ok(raw.equals(await readFile(await download.path())));
  assert.ok(await panel(phone).evaluate(d=>d.scrollWidth<=d.clientWidth+1));

  // Offline text is never silently promoted to a newer room revision.
  await fill(laptop,'断网未提交的想法');
  await text(laptop,'仅本机草稿');
  await laptop.context().setOffline(true);
  await fill(phone,'另一设备先发出');
  await click(phone,'发送消息');
  await text(phone,'另一设备先发出');
  await laptop.context().setOffline(false);
  await reload(laptop,title);
  await text(laptop,'会话已更新，请核对最新消息和草稿');
  assert.equal(await field(laptop,'消息内容').inputValue(),'断网未提交的想法');
  assert.equal(await button(laptop,'发送消息').isDisabled(),true);
  await click(laptop,'已核对，基于最新版本继续编辑');
  await field(laptop,'回复模型').selectOption('91');

  // Lose an accepted paid write. Reopen, reconcile only the receipt, and
  // verify the original task survives without another dispatch.
  let claimed;
  await laptop.route('**/conversations/*/messages',async route=>{
   const result=await route.fetch();
   assert.equal(result.status(),200);
   claimed=await result.json();
   await route.abort('connectionreset');
  },{times:1});
  await click(laptop,'发送并生成回复');
  await text(laptop,'提交结果待核对');
  await reload(laptop,title);
  await click(laptop,'核对回执');
  await button(laptop,'核对回执').waitFor({state:'detached'});
  await panel(laptop).getByText('第一段第二段已完成',{exact:true}).nth(1).waitFor();
  assert.equal(await dispatched(),2);
  const {messages}=await api(path);
  assert.equal(messages.filter(m=>m.taskId===claimed.taskId).length,2);
  assert.equal(messages.filter(m=>m.text==='断网未提交的想法').length,1);

  // Both persisted assistant output and historical attachment reads honor
  // current grants, not the conversation's initial catalog state.
  await api('/resources/'+material.resourceId+'/archive',{expectedRevision:1});
  await click(phone,'刷新会话');
  await text(phone,'关联资料已失效');
  assert.equal(await button(phone,'下载附件 1 · 版本 1').count(),0);
  const stale=await request('S001','/conversation-tasks/'+messages[0].taskId+'?after=0');
  assert.equal(stale.status,409); // avatar has a stale pinned revision
  assert.equal(stale.data.events,undefined);

  const group='实验小组';
  await click(laptop,'会话列表');
  await click(laptop,'新建会话');
  await field(laptop,'会话名称').fill(group);
  await field(laptop,'所属课程').selectOption(String(courseId));
  await field(laptop,'其他参与者').fill('S002');
  const keys=[];
  await laptop.route('**/api/teaching/v1/conversations',async route=>{
   if(route.request().method()!=='POST')return route.continue();
   keys.push(route.request().headers()['idempotency-key']);
   if(keys.length===1)return route.abort('internetdisconnected');
   await route.continue();
  });
  await click(laptop,'创建会话');
  await text(laptop,'提交结果待核对');
  await click(laptop,'核对回执');
  await click(laptop,'按原编号重试');
  await fill(laptop,'仅组员可见的实验数据');
  assert.ok(keys[0]&&keys.length===2&&keys[0]===keys[1]);
  await field(laptop,'回复模型').selectOption('91');
  assert.equal(await panel(laptop).getByText('分身与智能体设置').count(),0);
  assert.equal(await panel(laptop).getByText(/添加附件/).count(),0);
  await field(laptop,'回复模型').selectOption('');
  await click(laptop,'发送消息');
  await text(laptop,'仅组员可见的实验数据');
  const peer=await device(390,'S002');
  await room(peer,group);
  await text(peer,'仅组员可见的实验数据');
  await panel(laptop).getByText(/会话成员/).click();
  await click(laptop,'移除 S002');
  await text(laptop,'会话成员（1）');
  await click(peer,'刷新会话');
  await text(peer,'会话不存在或已无权访问');
  assert.equal(await panel(peer).getByText('仅组员可见的实验数据').count(),0);

  // A second tab loaded before this tab typed must not overwrite the first
  // tab's IndexedDB draft, even in a different teaching UI on the same site.
  const sibling=await laptop.context().newPage();
  await sibling.goto(origin+'/?teaching=remote',{waitUntil:'domcontentloaded'});
  await open(sibling);
  await room(sibling,group);
  await field(sibling,'消息内容').click();
  await fill(laptop,'同一浏览器的原始草稿');
  await text(laptop,'仅本机草稿');
  await fill(sibling,'另一标签页的修改');
  await text(sibling,'请先复制文字');
  assert.equal(await button(sibling,'发送消息').isDisabled(),true);
  await sibling.close();
  await reload(laptop,group);
  await text(laptop,'仅本机草稿');
  assert.equal(await field(laptop,'消息内容').inputValue(),'同一浏览器的原始草稿');
  // Cross the server's 50-message boundary after a participant removal
  // (membership consumes a revision but produces no message).
  const groupRoom=(await api('/conversations')).items.find(r=>r.title===group);
  for(let i=0;i<50;i++)await api('/conversations/'+groupRoom.conversationId+'/messages',
   {expectedRevision:groupRoom.revision+i,text:'分页消息 '+(i+1)});
  await click(laptop,'刷新会话');
  await text(laptop,'分页消息 50');
  await click(laptop,'查看更早消息');
  await text(laptop,'仅组员可见的实验数据');
  assert.equal(await field(laptop,'消息内容').count(),0);
  await click(laptop,'返回最新消息');
  await text(laptop,'分页消息 50');
  assert.equal(await field(laptop,'消息内容').inputValue(),'同一浏览器的原始草稿');
  for(let i=0;i<50;i++)await api('/conversations',{title:'分页会话 '+(i+1),participants:[]});
  await click(laptop,'会话列表');
  await click(laptop,'下一页会话');
  await room(laptop,group);
  await text(laptop,'分页消息 50');
  assert.equal(await dispatched(),2);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const c of browser.contexts())for(const p of c.pages()){
   t.diagnostic((await p.locator('body').innerText().catch(()=>'')).slice(-900));
  }
  t.diagnostic(JSON.stringify(errors));throw error;
 }
});
