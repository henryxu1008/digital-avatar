import assert from 'node:assert/strict';
import test from 'node:test';
import {chromium} from 'playwright';
import {build,preview} from 'vite';
import {zipSync,strToU8} from 'fflate';
import {existsSync} from 'node:fs';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {wordLesson,coloredPdf} from './course-original-fixtures.mjs';
import {dirname,resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {teachingTestServer} from './teaching-test-server.mjs';
import {teachingSnapshot} from './teaching-fixture.ts';
import {replaceRoster} from '../server/teaching/roster.ts';

const doc=(text)=>Buffer.from(zipSync({'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+text+'</w:t></w:r></w:p></w:body></w:document>')}));
const slide=Buffer.from(zipSync({'ppt/slides/slide1.xml':strToU8('<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>本次真实课件文本</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>')}));
const button=(s,name)=>s.getByRole('button',{name,exact:true});
const row=(p,name)=>p.getByRole('row').filter({has:p.getByText(name,{exact:true})});
const scope=p=>p.locator('.course-library-class-scope');
const first=p=>scope(p).getByRole('checkbox',{name:/人工智能一班/});
const second=p=>scope(p).getByRole('checkbox',{name:/人工智能二班/});
const teacherPath='/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('教材与资料');

test('formal course library aggregates exact authorized editions and never merges unrelated same names',{timeout:240000},async t=>{
 const backend=await teachingTestServer(t,{browser:false});
 const initial=teachingSnapshot(2);
 const nextClass={id:'C03',name:'另组同名课程班',teacherIds:['T001'],studentIds:[]};
 initial.classes.push(nextClass);
 initial.courses.push({...initial.courses[0],externalId:'AI101-C03-next',classId:'C03',term:'2026-2',groupId:'AI101-2026-1',teacherIds:['T001'],materials:['外组隔离资料.pdf'],resources:[{id:'r2',version:1,title:'外组隔离资料.pdf',enabled:true,content:'另一个学期的课堂资料'}],faqs:[],questions:[]});
 const ids=await replaceRoster(backend.pool,initial),third=ids.get('AI101-C03-next');assert.ok(third);
 const dist=await mkdtemp(join(tmpdir(),'avatar-course-library-'));
 let site,browser;
 t.after(async()=>{
  try{await browser?.close();await site?.close()}finally{
   assert.equal(dirname(resolve(dist)),resolve(tmpdir()));
   await rm(dist,{recursive:true,force:true,maxRetries:3});
  }
 });
 await build({envFile:false,base:'/',build:{outDir:dist,emptyOutDir:true},logLevel:'error'});
 site=await preview({envFile:false,build:{outDir:dist},preview:{host:'127.0.0.1',port:0},logLevel:'error'});
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const errors=[],requests=[],unexpected=[];
 async function device(sub){
  const p=await browser.newPage({serviceWorkers:'block'});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',dialog=>dialog.accept());
  await p.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin){unexpected.push(path);return route.abort()}
   if(r.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'library-test',expiresAt:Math.floor(Date.now()/1000)+300}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(path==='/api/local-ppt-preview'){unexpected.push(path);return route.abort()}
   if(!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
   const headers=await r.allHeaders(),forwarded=Object.fromEntries(Object.entries(headers).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key','x-part-sha256'].includes(k)));
   const response=await fetch(backend.origin+path+url.search,{method:r.method(),body:r.postDataBuffer()??undefined,redirect:'error',
    headers:{...forwarded,origin:backend.env.PLATFORM_ORIGIN,authorization:backend.authorization(sub,{courseIds:[backend.courseId,backend.otherCourseId,third]})}});
   requests.push({sub,path,status:response.status,method:r.method()});
   if(response.ok&&response.headers.get('content-type')?.includes('application/octet-stream'))return route.fulfill({status:200,body:Buffer.from(await response.arrayBuffer())});
   return route.fulfill({status:response.status,json:await response.json()});
  });
  await p.goto(origin+teacherPath);
  await p.getByRole('heading',{name:'教材与资料',exact:true}).waitFor({timeout:60000});
  await p.getByText('第一章.pdf',{exact:true}).first().waitFor({timeout:30000});
  return p;
 }
 async function upload(p,name,bytes,expected){
  await button(p,'＋ 上传资料').click();
  const dialog=p.getByRole('dialog',{name:'课程资料配置'});
  assert.equal(await dialog.getByRole('checkbox',{checked:true}).count(),expected);
  await dialog.getByLabel('课程资料文件').setInputFiles({name,mimeType:name.endsWith('.pdf')?'application/pdf':name.endsWith('.pptx')?'application/vnd.openxmlformats-officedocument.presentationml.presentation':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:bytes});
  await button(dialog,'保存并发布').click();
  await dialog.waitFor({state:'hidden'});
  await row(p,name).getByText('已发布',{exact:true}).first().waitFor({timeout:30000});
 }
 async function openOriginal(p,r,text){
  await button(r,'预览').click();
  const dialog=p.getByRole('dialog',{name:'课程资料预览'});
  await dialog.getByText(text,{exact:true}).waitFor({timeout:30000});
  return dialog;
 }
 const p=await device('T001');
 assert.ok(await first(p).isChecked());assert.equal(await second(p).isChecked(),false);
 const groups=p.getByLabel('选择课程');assert.equal(await groups.locator('option').count(),2);
 assert.equal(await row(p,'外组隔离资料.pdf').count(),0);
 await groups.selectOption(JSON.stringify(['AI101-2026-1','2026-2']));
 await row(p,'外组隔离资料.pdf').waitFor();assert.equal(await first(p).count(),0);assert.equal(await second(p).count(),0);
 await groups.selectOption(JSON.stringify(['AI101-2026-1','2026-1']));
 await row(p,'第一章.pdf').waitFor();assert.ok(await first(p).isChecked());assert.equal(await row(p,'外组隔离资料.pdf').count(),0);
 // Real Office package: styles, table, inline PNG and manual pagination are
 // present in the original; the text index alone cannot satisfy these checks.
 const lesson=wordLesson();await upload(p,'版式课程.docx',lesson,1);
 await button(row(p,'版式课程.docx'),'预览').click();
 const paper=p.getByRole('dialog',{name:'课程资料预览'});
 await button(paper,'查看 Word 版式').click();
 await paper.getByText('本地 Word 兼容预览；字体和分页可能与原应用不同。',{exact:true}).waitFor({timeout:40000});
 const frame=paper.frameLocator('iframe'),pages=frame.locator('section.docx');
 assert.equal(await pages.count(),2);assert.equal(await pages.nth(0).locator('table td').innerText(),'原表格');
 assert.equal(await pages.nth(1).getByText('第二页正文',{exact:true}).count(),1);
 const style=await pages.first().getByText('版式样张',{exact:true}).evaluate(e=>[getComputedStyle(e).color,getComputedStyle(e).fontWeight]);
 assert.equal(style[0],'rgb(0, 128, 0)');assert.ok(Number(style[1])>=600);
 assert.deepEqual(await pages.first().locator('img').evaluate(i=>[i.naturalWidth,i.naturalHeight]),[8,4]);
 assert.equal(await paper.locator('iframe').getAttribute('sandbox'),'allow-scripts');
 assert.equal(await paper.locator('iframe').evaluate(i=>i.contentDocument===null),true);
 assert.equal(unexpected.length,0);
 const received=p.waitForEvent('download');await button(paper,'下载原件').click();
 const saved=await received;assert.equal(saved.suggestedFilename(),'版式课程.docx');assert.deepEqual(await readFile(await saved.path()),lesson);
 await button(paper,'关闭预览').click();
 // A graphics-only page still paints the real red area. A separate caption page supplies the required search text.
 await upload(p,'彩页.pdf',coloredPdf(),1);await button(row(p,'彩页.pdf'),'预览').click();
 const canvas=paper.locator('canvas');await canvas.waitFor();
 await p.waitForFunction(()=>{const c=document.querySelector('.document-pdf-page');if(!c)return false;const [r,g,b,a]=c.getContext('2d').getImageData(50,30,1,1).data;return r>230&&g<15&&b<15&&a===255});
 assert.deepEqual(await canvas.evaluate(c=>[c.width,c.height]),[200,100]);await button(paper,'关闭预览').click();
 await upload(p,'同名独立资料.docx',doc('甲班原文'),1);
 await second(p).check();await first(p).uncheck();
 await p.getByText('第一章.pdf',{exact:true}).first().waitFor();
 assert.equal(await row(p,'同名独立资料.docx').count(),0);
 const secondBytes=doc('乙班原文');
 await upload(p,'同名独立资料.docx',secondBytes,1);
 await first(p).check();
 const duplicate=row(p,'同名独立资料.docx'),left=duplicate.filter({hasText:'人工智能一班'}),right=duplicate.filter({hasText:'人工智能二班'});
 await left.waitFor();await right.waitFor();assert.equal(await duplicate.count(),2);
 await openOriginal(p,left,'甲班原文');await p.keyboard.press('Escape');
 await openOriginal(p,right,'乙班原文');await p.keyboard.press('Escape');
 await upload(p,'共享课件.pptx',slide,2);
 const shared=row(p,'共享课件.pptx');
 assert.equal(await shared.count(),1);await shared.getByText(/来源班级：.*人工智能一班.*人工智能二班/).waitFor();
 const slides=await openOriginal(p,shared,'本次真实课件文本');
 await slides.getByText('PowerPoint 原始版式预览不可用，当前显示真实文件提取文本。',{exact:true}).waitFor();
 await p.keyboard.press('Escape');
 await first(p).uncheck();await second(p).uncheck();
 await p.getByText('请选择查看资料的班级',{exact:true}).waitFor();assert.ok(await button(p,'＋ 上传资料').isDisabled());
 await first(p).check();await second(p).check();
 // Edit the shared edition by its actual sharing cohort, not the view filter.
 await button(shared,'编辑信息').click();
 const sharing=p.getByRole('dialog',{name:'课程资料配置'});
 assert.equal(await sharing.getByRole('checkbox',{checked:true}).count(),2);
 await sharing.getByRole('checkbox',{name:/人工智能二班/}).uncheck();
 await button(sharing,'保存修改').click();await sharing.waitFor({state:'hidden'});
 await shared.getByText('来源班级：人工智能一班（course:'+backend.courseId+'）',{exact:true}).waitFor({timeout:30000});
 assert.equal(await shared.getByText(/来源班级：.*人工智能二班/).count(),0);
 await first(p).uncheck();await shared.waitFor({state:'hidden'});await right.waitFor();assert.equal(await shared.count(),0);
 await first(p).check();await button(shared,'删除').click();
 await shared.waitFor({state:'hidden'});await left.waitFor();await right.waitFor();
 assert.equal(await duplicate.count(),2);
 assert.equal((await backend.request('T001','/courses/'+backend.courseId+'/editions?kind=material')).data.items.some(r=>r.content.name==='共享课件.pptx'),false);
 assert.equal((await backend.request('T001','/courses/'+backend.otherCourseId+'/editions?kind=material')).data.items.some(r=>r.content.name==='共享课件.pptx'),false);
 // A read from the second class must keep its exact original path. The
 // teacher authorized only for the first class cannot read that path.
 const peer=await device('T002');assert.equal(await second(peer).count(),0);
 await peer.setViewportSize({width:390,height:844});
 await button(row(peer,'版式课程.docx'),'预览').click();
 const mobile=peer.getByRole('dialog',{name:'课程资料预览'});
 await button(mobile,'查看 Word 版式').click();
 await mobile.getByText('本地 Word 兼容预览；字体和分页可能与原应用不同。',{exact:true}).waitFor();
 assert.equal(await mobile.frameLocator('iframe').locator('section.docx img').evaluate(i=>i.naturalWidth),8);
 assert.ok(await mobile.locator('iframe').evaluate(e=>e.getBoundingClientRect().width<=390));
 await button(mobile,'关闭预览').click();
 assert.equal(await row(peer,'同名独立资料.docx').count(),1);
 await openOriginal(peer,row(peer,'同名独立资料.docx'),'甲班原文');await peer.keyboard.press('Escape');
 const a=await backend.request('T001','/courses/'+backend.courseId+'/editions?kind=material');
 const b=await backend.request('T001','/courses/'+backend.otherCourseId+'/editions?kind=material');
 const original=b.data.items.find(r=>r.content.name==='同名独立资料.docx');
 assert.ok(original);const firstOriginal=a.data.items.find(r=>r.content.name==='同名独立资料.docx');
 assert.notEqual(firstOriginal.id,original.id);assert.notEqual(firstOriginal.file.sha256,original.file.sha256);
 const path='/courses/'+backend.otherCourseId+'/editions/'+original.id+'/'+original.version+'/'+original.file.fileId;
 assert.equal((await backend.request('T002',path,{binary:true})).status,404);
 assert.deepEqual((await backend.request('T001',path,{binary:true})).data,secondBytes);
 // Selecting both for inspection never changes the editing cohort.
 await button(right,'编辑信息').click();
 const editor=p.getByRole('dialog',{name:'课程资料配置'});
 assert.equal(await editor.getByRole('checkbox',{checked:true}).count(),1);
 assert.ok(await editor.getByRole('checkbox',{name:/人工智能二班/}).isChecked());
 await editor.getByLabel('所属书籍').fill('乙班书');await editor.getByLabel('所属章节').fill('第二章');
 await button(editor,'保存修改').click();await editor.waitFor({state:'hidden'});
 await right.getByText('乙班书',{exact:true}).waitFor({timeout:30000});
 assert.equal(await left.getByText('乙班书',{exact:true}).count(),0);
 // A real roster change retires the now unauthorized class and its rows.
 const fresh=(await backend.request('T001','/courses/'+backend.otherCourseId+'/editions?kind=material')).data.items.find(r=>r.id===original.id);
 assert.equal(fresh.version,original.version+1);
 const currentPath='/courses/'+backend.otherCourseId+'/editions/'+fresh.id+'/'+fresh.version+'/'+fresh.file.fileId;
 assert.equal((await backend.request('T001',currentPath,{binary:true})).status,200);
 await openOriginal(p,right,'乙班原文');
 const changed={...initial,revision:3};
 changed.classes[1].teacherIds=['T002'];changed.courses[1].teacherIds=['T002'];
 await replaceRoster(backend.pool,changed);
 // A dialog may still contain previously viewed text. A new download must
 // obtain current authorization, even before the client refresh arrives.
 let downloadsAfterRevocation=0;const downloaded=()=>downloadsAfterRevocation++;
 p.on('download',downloaded);
 await button(p.getByRole('dialog',{name:'课程资料预览'}),'下载原件').click();
 await p.getByText('未能核对原件或访问权限，请重新打开资料。',{exact:true}).waitFor();
 assert.equal(downloadsAfterRevocation,0);p.off('download',downloaded);
 await p.evaluate(()=>window.dispatchEvent(new Event('school-refresh')));
 await second(p).waitFor({state:'hidden',timeout:30000});
 await right.waitFor({state:'hidden'});
 // The remaining authorized class re-reads its new roster revision before showing rows.
 await left.getByText('已发布',{exact:true}).waitFor({timeout:30000});
 assert.equal(await duplicate.count(),1);
 await p.getByRole('dialog',{name:'课程资料预览'}).waitFor({state:'hidden'});
 assert.equal((await backend.request('T001',currentPath,{binary:true})).status,404);
 assert.ok(requests.some(r=>r.sub==='T001'&&r.path.includes('/'+original.id+'/')&&r.status===200));
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
});
