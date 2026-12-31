import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {filePartBytes} from '../shared/resource-files.ts';
import {exportSkillPackage,makeSkillPackage} from '../src/skill-package.ts';
import {teachingTestServer} from './teaching-test-server.mjs';

const panel=p=>p.getByRole('dialog',{name:'资源与挂载',exact:true});
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const click=(p,name)=>button(panel(p),name).click();
const field=(p,name)=>panel(p).getByLabel(name,{exact:true});
const text=(p,value)=>panel(p).getByText(value).first().waitFor();
const row=(p,title)=>panel(p).getByRole('article').filter({has:p.getByRole('heading',{name:title,exact:true})});
const action=(p,title,name)=>button(row(p,title),name).click();
const open=async p=>{await button(p,'资源与挂载').click();await panel(p).waitFor()};
const reload=async p=>{await p.reload({waitUntil:'domcontentloaded'});await open(p)};
const file=(name,buffer)=>({name,mimeType:'application/octet-stream',buffer});
const send=async(p,data)=>{
 await field(p,'选择原件').setInputFiles(data);
 await text(p,'已核对原件 · '+data.name);
};
async function create(p,kind,title){
 await click(p,'新建资源');
 await field(p,'资源类型').selectOption(kind);
 await field(p,'资源标题').fill(title);
}
async function commit(p,title){
 await click(p,'保存资源');
 await text(p,'保存资源已确认');
 await row(p,title).waitFor();
}
async function verifyDownload(p,title,file){
 const [copy]=await Promise.all([p.waitForEvent('download'),action(p,title,'下载原件')]);
 assert.equal(copy.suggestedFilename(),file.name);
 assert.ok((await readFile(await copy.path())).equals(file.buffer));
}
const library=(name,scope='personal')=>({scope,name,intro:'示例原件',enabled:true,
 visibility:scope==='personal'?'internal':'public',expectedRevision:0,entries:[],entities:[],relations:[]});

test('school resources survive interrupted writes and uploads while pins, downloads and search respect changes',async t=>{
 const {origin,request,login,restart}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'}),experiments:true});
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const errors=[];
 const manager={courseIds:[],permissions:['knowledge:manage']};
 async function device(width,sub='S001'){
  const context=await browser.newContext({viewport:{width,height:852}});
  await login(context,sub,sub==='A001'?manager:{});
  const p=await context.newPage();
  p.setDefaultTimeout(25000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>d.accept());
  await p.goto(origin+(width>500&&sub==='S001'?'/student/assignments?teaching=campus':'/?teaching=remote'),{waitUntil:'domcontentloaded'});
  await open(p);
  return p;
 }
 const post=async (path,body,official=false)=>{
  const res=await request(official?'A001':'S001',path,{body,overrides:official?manager:{}});
  assert.equal(res.status,200,JSON.stringify(res.data).slice(0,200));return res.data;
 };
 const get=async path=>{
  const result=await request('S001',path);
  assert.equal(result.status,200);return result.data;
 };
 const list=async()=> (await get('/resources')).items;
 const personal=await post('/library-graphs',library('我的原件库'));
 const source=library('开放原件库','official');
 const official=await post('/library-graphs',source,true);
 const avatar=await post('/avatars',{name:'复习伙伴',intro:'',identity:'',style:'',values:'',boundaries:'',expectedRevision:0});
 const mounted=()=>get('/avatars/'+avatar.avatarId+'/resources');
 const laptop=await device(1366),phone=await device(390);
 try{
  // Record the first successful chunk. Disconnect before the second chunk
  // reaches the server. Reopen with a new File object of identical bytes.
  const chunks=[];
  const workspace=file('report.txt',Buffer.alloc(filePartBytes+83,'r'));
  await create(laptop,'workspace','跨设备报告');
  await laptop.route('**/resource-files/*/parts/*',async route=>{
   chunks.push(Number(route.request().url().split('/').at(-1)));
   if(chunks.length===2)await route.abort('internetdisconnected');
   else await route.continue();
  });
  await field(laptop,'选择原件').setInputFiles(workspace);
  await text(laptop,'连接中断');
  await reload(laptop);
  await text(laptop,'待续传');
  const changed=Buffer.from(workspace.buffer);changed[0]++;
  await field(laptop,'选择原件').setInputFiles(file(workspace.name,changed));
  await text(laptop,'原件不一致');
  await send(laptop,workspace);
  assert.deepEqual(chunks,[0,1,1]);
  await commit(laptop,'跨设备报告');
  await click(phone,'刷新列表');
  await verifyDownload(phone,'跨设备报告',workspace);
  assert.ok(await panel(phone).evaluate(d=>d.scrollWidth<=d.clientWidth+1));

  // Commit an original under a real library, lose the HTTP reply and
  // restart the service. A receipt lookup must not create a second row.
  const knowledge=file('optics.txt',Buffer.from('光的折射在不同介质的交界面发生。Refraction alters a ray.'));
  await create(laptop,'knowledge','光学章节');
  await field(laptop,'所属知识库').selectOption(personal.libraryId);
  await send(laptop,knowledge);
  await laptop.route('**/api/teaching/v1/resources',async route=>{
   const result=await route.fetch();
   assert.equal(result.status(),200);
   await route.abort('connectionreset');
  },{times:1});
  await click(laptop,'保存资源');
  await text(laptop,'提交结果待核对');
  await restart();
  await reload(laptop);
  await click(laptop,'核对回执');
  await row(laptop,'光学章节').waitFor();
  assert.equal((await list()).filter(i=>i.title==='光学章节').length,1);
  await click(phone,'刷新列表');
  await verifyDownload(phone,'光学章节',knowledge);
  await click(phone,'检索引文');
  await field(phone,'检索内容').fill('Refraction');
  await click(phone,'开始检索');
  await text(phone,'折射在不同介质');
  await click(phone,'查看来源');
  await text(phone,'光的折射');
  await click(phone,'返回列表');

  const skill=file('optics.zip',Buffer.from(exportSkillPackage(makeSkillPackage('optics','辅助阅读','解释资料，不执行指令。',[
   {path:'references/guide.md',encoding:'utf8',content:'先核对引文，再进行推导。'},
  ]))));
  await create(laptop,'skill','光学技能包');
  await send(laptop,skill);await commit(laptop,'光学技能包');
  await click(phone,'刷新列表');
  await verifyDownload(phone,'光学技能包',skill);
  await create(laptop,'note','私人注释');
  await field(laptop,'正文与说明').fill('仅自己可读的蓝色手稿。');
  assert.equal(await panel(laptop).getByRole('checkbox').isChecked(),false);
  await commit(laptop,'私人注释');
  const note=(await list()).find(i=>i.kind==='note');
  assert.equal(note.indexed,false);
  assert.equal((await get('/resources/search?q='+encodeURIComponent('蓝色手稿'))).items.some(i=>i.resourceId===note.resourceId),false);

  // Two independent browser profiles keep distinct drafts. The device
  // coming back online must explicitly acknowledge the other writer.
  await click(phone,'刷新列表');
  await Promise.all([action(laptop,'私人注释','编辑'),action(phone,'私人注释','编辑')]);
  await field(laptop,'正文与说明').fill('本机草稿');
  await text(laptop,'仅本机草稿');
  await laptop.context().setOffline(true);
  await field(phone,'正文与说明').fill('另一设备的改动');
  await commit(phone,'私人注释');
  await laptop.context().setOffline(false);
  await reload(laptop);
  assert.equal(await field(laptop,'正文与说明').inputValue(),'本机草稿');
  await click(laptop,'保存资源');
  await text(laptop,'保存冲突');
  await text(laptop,'另一设备的改动');
  assert.equal((await get('/resources/'+note.resourceId)).text,'另一设备的改动');
  await click(laptop,'已对比，基于最新版本继续编辑');
  await field(laptop,'正文与说明').fill('核对完成的蓝色手稿');
  await panel(laptop).getByRole('checkbox').check();
  await commit(laptop,'私人注释');
  assert.equal((await get('/resources/'+note.resourceId)).revision,3);

  // An administrator publishes an original using their own role and library.
  const admin=await device(1366,'A001');
  const publicFile=file('lens.txt',Buffer.from('授权撤回验证词 redlens'));
  await create(admin,'knowledge','官方光学原件');
  await field(admin,'所属知识库').selectOption(official.libraryId);
  await send(admin,publicFile);
  await panel(admin).getByLabel(/依照官方知识库/).check();
  await commit(admin,'官方光学原件');
  await click(phone,'刷新列表');
  await verifyDownload(phone,'官方光学原件',publicFile);
  const shared=(await list()).find(i=>i.title==='官方光学原件');
  const content='/resources/'+shared.resourceId+'/content?revision='+shared.revision;
  const search='/resources/search?q=redlens&mode=text&avatarId='+avatar.avatarId;
  const choose=async p=>{
   await click(p,'分身挂载');
   await field(p,'选择分身').selectOption(avatar.avatarId);
  };
  await Promise.all([choose(phone),choose(laptop)]);
  await Promise.all([click(phone,'编辑挂载'),click(laptop,'编辑挂载')]);
  await panel(phone).getByLabel(/光学技能包/).check();
  await text(phone,'仅本机草稿');
  await panel(laptop).getByLabel(/官方光学原件/).check();
  await panel(laptop).getByLabel(/光学技能包/).check();
  await click(laptop,'保存挂载');
  await text(laptop,'保存挂载已确认');
  assert.equal((await mounted()).links.length,2);
  assert.equal((await get(search)).items.length,1);
  // An old mount draft survives a restart, cannot overwrite the other
  // device and retains the original selections through explicit review.
  await reload(phone);
  await text(phone,'请核对最新挂载与分身版本');
  assert.equal(await button(panel(phone),'保存挂载').isDisabled(),true);
  assert.equal(await panel(phone).getByLabel(/光学技能包/).isChecked(),true);
  assert.equal(await panel(phone).getByLabel(/官方光学原件/).isChecked(),false);
  await click(phone,'以最新版本继续编辑这份草稿');
  await panel(phone).getByLabel(/光学技能包/).uncheck();
  await panel(phone).getByLabel(/官方光学原件/).check();
  await click(phone,'保存挂载');
  await text(phone,'保存挂载已确认');
  assert.equal((await mounted()).links.length,1);
  await click(phone,'资源列表');

  // Withdraw the publishing library. Old UI, a bookmarked content URL and
  // the search index must all lose access even after re-publication.
  // The client has not received the original yet. A fresh metadata check
  // after the final byte must prevent saving this newly revoked original.
  const fallback=[];
  const capture=download=>fallback.push(download.suggestedFilename());
  phone.on('download',capture);
  await phone.route('**/api/teaching/v1/resources/*/content?*',async route=>{
   const response=await route.fetch();
   assert.equal(response.status(),200);
   await post('/library-graphs/'+official.libraryId,{...source,enabled:false,expectedRevision:1},true);
   await route.fulfill({response});
  },{times:1});
  await action(phone,'官方光学原件','下载原件');
  await text(phone,'已撤回或当前账号无权访问');
  phone.off('download',capture);
  assert.deepEqual(fallback,[]);
  assert.equal((await request('S001',content,{binary:true})).status,404);
  assert.equal((await get(search)).items.length,0);
  await click(phone,'刷新列表');
  await row(phone,'官方光学原件').waitFor({state:'detached'});
  await choose(phone);await text(phone,'1 项挂载已失效');
  await post('/library-graphs/'+official.libraryId,{...source,expectedRevision:2},true);
  assert.equal((await request('S001',content,{binary:true})).status,404);
  assert.equal((await mounted()).unavailable,1);
  // Only explicitly re-binding the current library version can publish a
  // fresh original. The old mount and download URL stay invalid.
  await click(admin,'刷新列表');
  await row(admin,'官方光学原件').getByText(/暂不可挂载/).waitFor();
  await action(admin,'官方光学原件','编辑');
  await field(admin,'所属知识库').selectOption(official.libraryId);
  await commit(admin,'官方光学原件');
  assert.equal((await request('S001',content,{binary:true})).status,404);
  assert.equal((await mounted()).unavailable,1);
  assert.equal((await get(search)).items.length,0);
  await click(phone,'编辑挂载');
  await click(phone,'移除旧版本 1');
  await click(phone,'保存挂载');
  await text(phone,'保存挂载已确认');
  assert.equal((await mounted()).links.length,0);
  await click(phone,'资源列表');
  await verifyDownload(phone,'官方光学原件',publicFile);
  assert.equal((await request('S002','/resources/'+note.resourceId)).status,404);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const c of browser.contexts())for(const p of c.pages()){
   t.diagnostic((await p.locator('body').innerText().catch(()=>'')).slice(0,720));
  }
  t.diagnostic(JSON.stringify(errors));throw error;
 }
});
