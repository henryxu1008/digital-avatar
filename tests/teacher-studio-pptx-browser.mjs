import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {strFromU8,unzipSync} from 'fflate';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {cardDeckFixture,material} from './studio-card-deck-fixture.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const flat=s=>s.replace(/\s/gu,'');
const unescape=s=>s.replace(/&(?:amp|lt|gt|quot|apos);/gu,c=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}[c]));
test('saved teacher Studio PPTX matches every preview slide and refuses a changed draft or withdrawn source',{timeout:180000},async t=>{
 const f=await cardDeckFixture(t);
 await f.redis(['SET','wallet:units:T001',1000000]);
 const site=await createServer({cacheDir:'node_modules/.vite-teacher-studio-pptx',server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
 const errors=[],devices=[],submissions=[],downloadReads=[];
 let readCase='',changeAfterFirst,subjectId,heldRead;
 let closing=false;const pending=new Set();
 async function device(width){
  const p=await browser.newPage({viewport:{width,height:900},acceptDownloads:true,serviceWorkers:'block'});
  devices.push(p);p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',route=>{
   const task=(async()=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname;
    if(url.origin!==origin)return route.abort();
    if(req.isNavigationRequest()){
     const res=await route.fetch(),html=await res.text();
     return route.fulfill({response:res,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
    }
    if(!path.startsWith('/api/'))return route.continue();
    if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'deck-pptx-test',expiresAt:Math.floor(Date.now()/1000)+300}});
    if(path==='/api/school/changes')return route.fulfill({status:204});
    if(!path.startsWith('/api/teaching/')&&path!=='/api/skill-gateway')return route.fulfill({status:503,json:{}});
    const headers=req.headers(),body=path==='/api/skill-gateway'?req.postDataJSON():null;
    assert.equal(headers['x-school-session'],'deck-pptx-test');
    const forwarded=Object.fromEntries(Object.entries(headers).filter(([k])=>['accept','content-type','x-teaching-format','x-teaching-actor','idempotency-key','x-part-sha256'].includes(k)));
    const res=await fetch(f.base+path+url.search,{method:req.method(),body:req.postDataBuffer()??undefined,redirect:'error',
     headers:{...forwarded,origin:f.env.PLATFORM_ORIGIN,authorization:f.authorization('T001')}});
    const bytes=Buffer.from(await res.arrayBuffer());
    if(body?.action==='course-ai-studio-batch'&&body.op==='submit')submissions.push(body);
    if(readCase&&body?.action==='course-ai-studio-batch'&&body.op==='restore'&&body.id===subjectId){
     downloadReads.push({case:readCase,status:res.status});
     // Change real PostgreSQL state after the first successful read,
     // not a mocked client error. The second read must stop release.
     if(changeAfterFirst){
      assert.equal(res.status,200);
      const change=changeAfterFirst;changeAfterFirst=undefined;await change();
     }
     if(heldRead&&readCase==='closed'&&downloadReads.filter(r=>r.case==='closed').length===2){
      const held=heldRead;assert.equal(res.status,200);
      held.arrived.resolve();await held.release.promise;
      try{return await route.fulfill({status:res.status,headers:{'content-type':res.headers.get('content-type')||'application/json'},body:bytes})}
      catch(e){if(!held.dismissed||req.failure()?.errorText!=='net::ERR_ABORTED')throw e}
      finally{held.done.resolve()}
     }
    }
    return route.fulfill({status:res.status,headers:{'content-type':res.headers.get('content-type')||'application/json'},body:bytes});
   })();
   pending.add(task);
   return task.catch(async e=>{
    // Closing a fresh test device can cancel its last normal read.
    // Do not mask real failures while the tested workflow is active.
    if(!closing&&!p.isClosed())throw e;
   }).finally(()=>pending.delete(task));
  });
  return p;
 }
 const go=(p,path)=>p.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent(path));
 const req=(op,extra={})=>f.send({action:'course-ai-studio-batch',op,courseId:f.courseId,ownerId:'T001',id:subjectId,...extra},'T001');
 try{
  const first=await device(1280);await go(first,'AI学习工作台');
  await first.getByRole('heading',{name:'教学工作台',exact:true}).waitFor({timeout:60000});
  await first.getByRole('checkbox',{name:new RegExp(material)}).first().check();
  const tools=button(first,'教学工具');if(await tools.isVisible())await tools.click();
  await first.getByRole('button',{name:/新建学习资源/}).click();
  const picker=first.getByRole('dialog',{name:'新建 Studio 学习资源'});
  await picker.getByRole('button',{name:/课件PPT/}).click();
  await picker.getByRole('textbox').fill('为课堂生成四个主题课件');
  await button(picker,'生成并放入会话').click();
  const collapse=button(first,'收起教学工具');if(await collapse.isVisible())await collapse.click();
  const turn=first.locator('article').filter({hasText:'为课堂生成四个主题课件'});
  await turn.getByRole('region',{name:'课件预览'}).waitFor({timeout:45000});
  assert.equal(submissions.length,1);
  subjectId=submissions[0].id;
  const before=await req('restore');assert.equal(before.status,200);
  const original=before.data;
  // A Markdown-looking paragraph is normal authored card content,
  // not an outline separator or an additional slide title.
  const title='教师修订课件',heading='训练与验证的关系';
  const body=['## 示例',...Array.from({length:9},(_,i)=>'第'+(i+1)+'段：观察训练误差与验证误差的变化，再核对本课程资料。')].join('\n');
  await button(turn,'整理并保存成果').click();
  const editor=turn.getByRole('region',{name:'编辑教师Studio成果'});
  await editor.getByRole('textbox',{name:'成果标题'}).fill(title);
  await editor.getByRole('textbox',{name:'编辑第 1 张标题'}).fill(heading);
  await editor.getByRole('textbox',{name:'编辑第 1 张内容'}).fill(body);
  await button(editor,'保存为教学产物').click();
  await button(turn,'再次编辑已保存成果').waitFor({timeout:30000});
  const stored=await req('restore');assert.equal(stored.status,200);
  const persisted=stored.data;assert.equal(persisted.teacherDraft.revision,1);
  assert.deepEqual(persisted.artifact,original.artifact);assert.deepEqual(persisted.steps,original.steps);
  await first.close();

  const second=await device(390);await go(second,'学习产物');
  const archive=second.getByRole('region',{name:'教师会话已保存成果'});
  const row=archive.locator('p').filter({hasText:title}).first();
  await button(row,'查看').click();
  const detail=archive.getByRole('region',{name:'教师 Studio 成果详情'});
  const preview=detail.getByRole('region',{name:'课件预览'}),select=preview.getByRole('combobox',{name:'跳转到课件页'});
  await select.waitFor();await detail.getByText('资料来源：'+material,{exact:true}).waitFor();
  const count=await select.locator('option').count();
  assert.ok(count>original.artifact.output.cards.length,'the edited long first card must have continuation pages');
  let downloads=0;second.on('download',()=>downloads++);
  readCase='valid';
  const [download]=await Promise.all([second.waitForEvent('download'),button(detail,'下载PPT').click()]);
  readCase='';
  assert.equal(download.suggestedFilename(),title+'.pptx');
  const files=unzipSync(await readFile(await download.path()));
  assert.equal(Object.keys(files).filter(n=>/^ppt\/slides\/slide\d+\.xml$/u.test(n)).length,count);
  const core=strFromU8(files['docProps/core.xml']);
  assert.ok(core.includes('<dc:title>'+title+'</dc:title>'));
  assert.ok(core.includes('教师整理稿 · V1')&&core.includes('修改内容由教师核对'));
  assert.deepEqual(downloadReads.filter(r=>r.case==='valid').map(r=>r.status),[200,200]);
  const headings=[],exported=[];
  for(let i=0;i<count;i++){
   await select.selectOption(String(i));
   const svg=preview.locator('svg.studio-deck-page');
   await preview.locator('output').filter({hasText:(i+1)+' / '+count}).waitFor();
   headings.push(await svg.getAttribute('aria-label'));
   const shown=await svg.locator('text').allTextContents();
   const xml=strFromU8(files['ppt/slides/slide'+(i+1)+'.xml']);
   const actual=[...xml.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/gu)].map(m=>
    [...m[0].matchAll(/<a:t>([\s\S]*?)<\/a:t>/gu)].map(t=>unescape(t[1])).join('')).filter(Boolean);
   assert.deepEqual(actual.map(flat),shown.map(flat),'editable slide '+(i+1)+' must match the actual SVG preview in order');
   assert.ok(flat(actual.join('')).includes(flat('教师整理稿 · V1；原生成出处：'+material+' · '+original.artifact.output.cards[0].label)));
   assert.ok(actual.some(s=>s===(i+1)+'/'+count));
   exported.push(...actual);
  }
  assert.deepEqual([...new Set(headings)],[heading,...original.artifact.output.cards.slice(1).map(c=>c.heading)]);
  assert.ok(!headings.some(s=>s.includes('示例')));
  assert.ok(flat(exported.join('')).includes('##示例'));
  for(const line of body.split('\n'))assert.ok(flat(exported.join('')).includes(flat(line)));
  assert.equal(downloads,1);

  // A successful, but delayed, final read belongs to the open detail.
  // Dismiss the detail while that previously authorized reply is in flight.
  readCase='closed';
  heldRead={arrived:Promise.withResolvers(),release:Promise.withResolvers(),done:Promise.withResolvers(),dismissed:false};
  await button(detail,'下载PPT').click();
  await heldRead.arrived.promise;
  await button(detail,'关闭详情').click();
  await detail.waitFor({state:'detached'});
  heldRead.dismissed=true;heldRead.release.resolve();await heldRead.done.promise;
  await second.waitForTimeout(500);
  assert.equal(downloads,1,'a late response cannot release a file after closing its detail');
  assert.deepEqual(downloadReads.filter(r=>r.case==='closed').map(r=>r.status),[200,200]);
  heldRead=undefined;readCase='';
  await button(row,'查看').click();
  await detail.getByText(title,{exact:true}).waitFor();

  readCase='stale';
  changeAfterFirst=async()=>{
   const old=persisted.teacherDraft,draft={title:'教师修改后的第二版',cards:old.cards};
   const changed=await req('teacher-save',{digest:persisted.digest,expectedRevision:1,draft});
   assert.equal(changed.status,200);assert.equal(changed.data.draft.revision,2);
  };
  await button(detail,'下载PPT').click();
  await second.getByText('整理稿可能已有更新，请核对最新版本。',{exact:true}).waitFor();
  await button(detail,'下载PPT').waitFor();
  readCase='';
  assert.deepEqual(downloadReads.filter(r=>r.case==='stale').map(r=>r.status),[200,200]);
  assert.equal(downloads,1,'a changed revision cannot be downloaded using an older open view');
  await button(detail,'关闭详情').click();
  await button(row,'查看').click();
  await detail.getByText('教师修改后的第二版',{exact:true}).waitFor();
  await detail.getByText('教师整理稿 · V2，原生成回执及出处未修改。',{exact:true}).waitFor();
  await preview.locator('svg').getByText(/教师整理稿 · V2；原生成出处：/).waitFor();

  readCase='withdrawn';changeAfterFirst=()=>f.revise(1,true);
  await button(detail,'下载PPT').click();
  await second.getByText('未找到该生成任务。',{exact:true}).waitFor();
  await button(detail,'下载PPT').waitFor();readCase='';
  assert.deepEqual(downloadReads.filter(r=>r.case==='withdrawn').map(r=>r.status),[200,404]);
  assert.equal(downloads,1,'an original withheld material cannot release any downloaded bytes');
  const denied=await req('restore');assert.equal(denied.status,404);
  assert.equal((await f.send({action:'course-ai-studio-batch',op:'restore',ownerId:'T002',courseId:f.courseId,id:subjectId},'T002')).status,404);
  assert.equal(submissions.length,1);assert.equal(f.calls.length,1);
  assert.equal(Number(await f.redis(['GET','wallet:units:T001'])),998000);
  assert.deepEqual(errors,[]);
  t.diagnostic('Saved version 1: '+count+' PPTX pages match browser SVG previews; teacher attribution is visible on every slide; no download after closing detail, same-task revision change or original material withdrawal.');
 }catch(e){
  for(const p of devices)if(!p.isClosed())t.diagnostic((await p.locator('body').innerText()).slice(-4000));
  t.diagnostic('submissions='+submissions.length+' calls='+f.calls.length+' reads='+JSON.stringify(downloadReads)+' errors='+errors.join('|'));
  throw e;
 }finally{
  closing=true;heldRead?.release.resolve();
  await browser.close();
  await Promise.allSettled([...pending]);
  await site.close();
 }
});
