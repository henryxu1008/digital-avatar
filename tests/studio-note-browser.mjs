import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {studioNoteFixture,savedNoteTitle,savedNoteText,noteText} from './studio-note-fixture.mjs';
import {controlSchool} from '../server/teaching/school-controls.ts';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
test('original Studio save and learning-note page recover a lost response across two live school devices',{timeout:180000},async t=>{
 const f=await studioNoteFixture(t),baseline=await f.redis(['GET','wallet:units:S001']);
 const cacheDir=mkdtempSync(join(tmpdir(),'vite-studio-note-'));
 const site=await createServer({cacheDir,server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const errors=[],writes=[],ops=[];
 let authorityReads=0,slowAuthority=false,slowInFlight=0,maxSlow=0;
 let dropped=false,disconnected=false;
 const url=name=>origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent(name);
 async function device(name,width=1280){
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width,height:900}});
  page.setDefaultTimeout(18000);page.setDefaultNavigationTimeout(60000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),target=new URL(req.url()),path=target.pathname;
   if(target.origin!==origin)return route.abort();
   if(req.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   const json=(data,status=200)=>route.fulfill({json:data,status});
   if(path==='/api/school/session')return json({authenticated:true,sessionTag:'studio-note-test',expiresAt:Math.floor(Date.now()/1000)+300});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path==='/api/skill-gateway'&&req.method()==='POST'){
    const body=req.postDataJSON();
    if(body.action==='course-ai-studio-batch'){
     ops.push(body.op);
     assert.ok(['list','restore','read'].includes(body.op),'note action re-dispatched generation');
     const res=await f.post(f.plan,{op:body.op,fields:body});
     return json(await res.json(),res.status);
    }
    return json({},503);
   }
   if(!path.startsWith('/api/teaching/v1/'))return json({},503);
   const requestBody=req.method()==='POST'?req.postDataJSON():undefined;
   if(path.endsWith('/resources')&&target.searchParams.get('kind')==='note'){
    authorityReads++;
    if(width===390&&slowAuthority){
     slowInFlight++;maxSlow=Math.max(maxSlow,slowInFlight);
     try{await new Promise(resolve=>setTimeout(resolve,7500))}
     finally{slowInFlight--}
    }
   }
   if(path.endsWith('/resources/studio-note')){
    writes.push({id:req.headers()['idempotency-key'],body:requestBody});
    if(disconnected)return route.abort();
   }
   const binary=/\/courses\/\d+\/editions\/[^/]+\/\d+\/[a-f0-9-]{36}$/.test(path);
   const response=await f.teachingRequest('S001',path.slice('/api/teaching/v1'.length)+target.search,{
    body:requestBody,key:req.headers()['idempotency-key'],binary});
   if(binary&&response.status===200)return route.fulfill({status:200,contentType:'application/octet-stream',body:response.data});
   if(path.endsWith('/resources/studio-note')&&response.status===200&&!dropped){dropped=true;return route.abort()}
   return json(response.data,response.status);
  });
  const loaded=page.waitForResponse(r=>r.url().includes('/api/teaching/v1/resources?')&&r.status()===200,{timeout:55000});
  await page.goto(url(name));
  await loaded;
  // On a 390px phone the original navigation is intentionally collapsed.
  if(name==='学习笔记')await page.getByRole('heading',{name:/我的笔记/}).waitFor();
  else await page.getByRole('navigation',{name:'学生端导航'}).waitFor();
  return page;
 }
 try{
  const a=await device('AI学习工作台');
  await button(a,'Studio 创作').click();
  await button(a,'找回云端任务').click();
  const records=a.getByRole('region',{name:'云端生成记录'});
  await button(records.locator('.studio-library-row').filter({hasText:'知识卡片与学习笔记'}),'找回').click();
  await records.waitFor({state:'hidden'});
  // Cloud restore keeps the original wire kind; the working view uses the
  // upstream display label while the note body remains a separate tab.
  const row=a.locator('.studio-task-row').filter({has:a.getByText('知识卡片',{exact:true})});
  await button(row,'查看').click();
  const dialog=a.getByRole('dialog',{name:'学习产物详情'});
  await button(dialog,'学习笔记').click();
  await dialog.locator('.note-full-content').getByText('独立测试集',{exact:false}).waitFor();
  disconnected=true;
  await button(dialog,'保存到学习笔记').click();
  await a.getByText('尚未确认学习笔记已保存，请联网后核对原任务。',{exact:true}).waitFor();
  assert.equal((await f.teachingRequest('S001','/resources?kind=note')).data.total,0);
  disconnected=false;
  await button(dialog,'保存到学习笔记').click();
  try{await dialog.getByRole('status').filter({hasText:'已保存至学习笔记'}).waitFor()}
  catch(e){
   const current=await f.teachingRequest('S001','/resources?kind=note');
   console.error('Studio note UI state',JSON.stringify({writes,dropped,total:current.data.total,dialog:await dialog.innerText()}));
   throw e;
  }
  assert.ok(dropped);assert.equal(new Set(writes.map(w=>w.id)).size,1);
  assert.ok(writes.every(w=>JSON.stringify(w.body)===JSON.stringify(f.body)));
  const list=await f.teachingRequest('S001','/resources?kind=note');
  assert.equal(list.data.total,1);assert.equal(list.data.items[0].title,savedNoteTitle);
  const manual=await f.teachingRequest('S001','/resources',{body:{kind:'note',title:'本人手工笔记',text:'仅普通手工内容',
   indexed:false,published:false,links:[],expectedRevision:0,privateMeta:{kind:'note'}}});
  assert.equal(manual.status,200);
  const b=await device('学习笔记',390);
  await button(b,savedNoteTitle).click();
  const note=b.getByRole('dialog',{name:'笔记详情'});
  assert.equal((await note.locator('.note-full-content').innerText()).trim(),savedNoteText);
  await button(note,'查看原始产物').waitFor();
  await button(note,'查看原文 · 片段1').click();
  const preview=b.getByRole('dialog',{name:'课程资料预览'});
  await preview.locator('.document-preview-body').getByText(noteText,{exact:true}).waitFor();
  assert.equal(await preview.getByText(/未能定位引用/).count(),0);
  await button(preview,'关闭预览').click();
  await button(note,'编辑笔记').click();
  const editor=b.getByRole('dialog',{name:'编辑学习笔记'});
  await editor.getByLabel('笔记内容').fill(savedNoteText+'\n本人补充');
  await button(editor,'保存笔记').click();
  await note.locator('.note-full-content').getByText('本人补充',{exact:false}).waitFor();
  await b.reload();
  await button(b,savedNoteTitle).click();
  await b.getByRole('dialog',{name:'笔记详情'}).locator('.note-full-content').getByText('本人补充',{exact:false}).waitFor();
  // A currently open editor is also a protected read. Revocation must
  // remove the original data and draft, not merely disable its Save button.
  await button(b.getByRole('dialog',{name:'笔记详情'}),'编辑笔记').click();
  const revokedEditor=b.getByRole('dialog',{name:'编辑学习笔记'});
  await revokedEditor.getByLabel('笔记内容').fill(savedNoteText+'\n未提交修改');
  const version=async()=> (await f.teachingRequest('S001','/me?workspace=upstream')).data.courses.find(c=>c.id===f.courseId).bankVersion;
  const before=await version(),reads=authorityReads;
  const hold={scope:'account',accountId:'S001',action:'suspend',ticket:'STUDIO-NOTE-TEST'};
  slowAuthority=true;
  await controlSchool(f.pool,f.issuer,hold);
  // The fixture's trusted school actor is still authenticated. The hold is
  // not a course-edition change; only the existing authority watch and
  // scoped resource read should retire the protected note.
  assert.equal(await version(),before);
  await button(b,savedNoteTitle).waitFor({state:'hidden',timeout:35000});
  await b.getByRole('dialog',{name:'笔记详情'}).waitFor({state:'hidden'});
  await revokedEditor.waitFor({state:'hidden'});
  assert.ok(authorityReads>reads);assert.equal(maxSlow,1);slowAuthority=false;
  assert.equal(await b.getByText('未提交修改',{exact:false}).count(),0);
  await button(b,'本人手工笔记').waitFor();
  await controlSchool(f.pool,f.issuer,{...hold,action:'resume',ticket:'STUDIO-NOTE-FIX',expectedTicket:hold.ticket});
  await button(b,savedNoteTitle).waitFor({timeout:35000});
  await button(b,savedNoteTitle).click();
  await b.getByRole('dialog',{name:'笔记详情'}).locator('.note-full-content').getByText('本人补充',{exact:false}).waitFor();
  // A same-name replacement edition must likewise retire a visible note.
  await f.publish(1);
  await b.evaluate(()=>window.dispatchEvent(new Event('online')));
  await button(b,savedNoteTitle).waitFor({state:'hidden'});
  await b.getByRole('dialog',{name:'笔记详情'}).waitFor({state:'hidden'});
  await button(b,'本人手工笔记').waitFor();
  assert.equal(f.calls(),1);
  assert.equal(await f.redis(['GET','wallet:units:S001']),baseline);
  assert.deepEqual(errors,[]);
 }finally{
  await browser.close();await site.close();rmSync(cacheDir,{recursive:true,force:true});
 }
});
