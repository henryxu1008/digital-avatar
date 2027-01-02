import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {randomUUID,createHash} from 'node:crypto';
import {beginResourceFile,putResourcePart,completeResourceFile} from '../server/teaching/resource-uploads.ts';
import {cardDeckFixture,material} from './studio-card-deck-fixture.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
// The infographic keeps its upstream image and exposes the exact,
// untruncated text and original-source controls through its detail section.
async function revealInfographic(root){
 await root.getByRole('img',{name:/知识信息图/}).waitFor({timeout:45000});
 const details=root.locator('details.studio-infographic-edit');
 if(await details.getAttribute('open')===null)await details.getByText('查看图中文字与来源',{exact:true}).click();
}
async function revealEditor(editor){
 await editor.getByText('编辑图中文字',{exact:true}).click();
}
test('original teacher workspace → lost submission → new 390px device → saved Studio body and exact source turn',{timeout:180000},async t=>{
 const f=await cardDeckFixture(t);
 await f.redis(['SET','wallet:units:T001',1000000]);
 const owner={iss:f.env.SKILL_SESSION_ISSUER,sub:'T001',role:'教师端',courseIds:[f.courseId]};
 const ok=async(path,body)=>{const result=await f.request('T001',path,{body});assert.equal(result.status,200,path+': '+JSON.stringify(result));return result.data};
 const library=await ok('/library-graphs',{scope:'personal',name:'教师私人实验库',intro:'',enabled:true,visibility:'internal',entries:[],entities:[],relations:[],expectedRevision:0});
 const bytes=Buffer.from('教师本人知识条目'),sha256=createHash('sha256').update(bytes).digest('hex');
 const {fileId}=await beginResourceFile(f.pool,owner,randomUUID(),{name:'knowledge.txt',size:bytes.length,sha256,purpose:'knowledge'});
 await putResourcePart(f.pool,owner,fileId,0,sha256,bytes);await completeResourceFile(f.pool,owner,fileId);
 const resource=await ok('/resources',{expectedRevision:0,kind:'knowledge',title:'教师本人初始条目',text:bytes.toString(),fileId,links:[],published:false,indexed:true,library:{libraryId:library.libraryId,revision:1},privateMeta:{kind:'knowledge',source:'手工文本',enabled:true}});
 const avatar=await ok('/avatars',{name:'教师私人分身',identity:'教学伙伴',intro:'',style:'',values:'',boundaries:'',expectedRevision:0});
 const mountPath='/avatars/'+avatar.avatarId+'/resources';
 await ok(mountPath,{avatarRevision:1,expectedRevision:0,links:[{resourceId:resource.resourceId,revision:resource.revision}]});
 const site=await createServer({cacheDir:'node_modules/.vite-school-teacher-conversation',server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
 t.after(()=>browser.close());
 const submissions=[],saves=[],devices=[],errors=[];let drop=true,dropSave=true;
 async function device(width=1280){
  const page=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block',acceptDownloads:true});
  devices.push(page);page.setDefaultTimeout(20000);
  page.on('pageerror',e=>errors.push(e.message));
  // Only the campus login is fixture-owned. Original frontend, teaching
  // routes, source downloads, gateway, queue, provider meter and wallet are real.
  await page.route('**/*',async route=>{
   const r=route.request(),url=new URL(r.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(r.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'deck-test',expiresAt:Math.floor(Date.now()/1000)+300}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(!path.startsWith('/api/teaching/')&&path!=='/api/skill-gateway')return route.fulfill({status:503,json:{}});
   const headers=r.headers();
   assert.equal(headers['x-school-session'],'deck-test');
   const body=path==='/api/skill-gateway'?r.postDataJSON():null;
   const forwardedHeaders=Object.fromEntries(Object.entries(headers).filter(([k])=>['accept','content-type','x-teaching-format','x-teaching-actor','idempotency-key','x-part-sha256'].includes(k)));
   const response=await fetch(f.base+path+url.search,{method:r.method(),body:r.postDataBuffer()??undefined,redirect:'error',
    headers:{...forwardedHeaders,origin:f.env.PLATFORM_ORIGIN,authorization:f.authorization('T001')}});
   if(body?.action==='course-ai-studio-batch'&&body.op==='submit'){
    const result=await response.json();if(!response.ok)t.diagnostic('submit '+response.status+' '+JSON.stringify(result));
    submissions.push(body);
    if(drop&&response.ok){drop=false;return route.abort()}
    return route.fulfill({status:response.status,json:result});
   }
   if(body?.action==='course-ai-studio-batch'&&body.op==='teacher-save'){
    const result=await response.json();saves.push(body);
    if(dropSave&&response.ok){dropSave=false;return route.abort()}
    return route.fulfill({status:response.status,json:result});
   }
   const bytes=Buffer.from(await response.arrayBuffer());
   return route.fulfill({status:response.status,headers:{'content-type':response.headers.get('content-type')||'application/json'},body:bytes});
  });
  return page;
 }
 const go=(p,which)=>p.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent(which));
 try {
  const first=await device();
  await go(first,'AI学习工作台');
  await first.getByRole('heading',{name:'教学工作台',exact:true}).waitFor({timeout:60000});
  const src=first.getByRole('checkbox',{name:new RegExp(material)}).first();
  await src.check();
  const tools=button(first,'教学工具');if(await tools.isVisible())await tools.click();
  await first.locator('.teach-studio-tools').getByRole('button',{name:/知识信息图/}).click();
  const picker=first.getByRole('dialog',{name:'生成学习资源'});
  await picker.getByRole('textbox').fill('面向新生，突出四个原件知识点。');
  await button(picker,'生成并放入会话').click();
  for(let i=0;drop&&i<180;i++)await new Promise(r=>setTimeout(r,100));
  assert.equal(drop,false,'response must drop only after the real queue accepted the original submission');await first.close();
  const second=await device(390);
  await go(second,'AI学习工作台');
  const turn=second.locator('article').filter({hasText:'面向新生，突出四个原件知识点。'});
  await revealInfographic(turn);
  await turn.getByText('训练验证',{exact:true}).waitFor({timeout:45000});
  await button(turn,'整理并保存成果').click();
  const editor=turn.getByRole('region',{name:'编辑教师Studio成果'});
  await editor.getByRole('textbox',{name:'成果标题'}).fill('教师新编信息图');
  await revealEditor(editor);
  await editor.getByRole('textbox',{name:'编辑第 1 张标题'}).fill('修订后的第一张');
  await editor.getByRole('textbox',{name:'编辑第 1 张内容'}).fill('教师手动补充内容');
  await button(editor,'保存为教学产物').click();
  for(let i=0;dropSave&&i<180;i++)await new Promise(r=>setTimeout(r,100));
  assert.equal(dropSave,false,'drop save only after committed draft');await second.close();
  const third=await device(390);
  await go(third,'学习产物');
  const archive=third.getByRole('region',{name:'教师会话已保存成果'});await button(archive,'查看').click();
  await archive.getByText('教师新编信息图',{exact:true}).first().waitFor();
  const detail=archive.getByRole('region',{name:'教师 Studio 成果详情'});
  await revealInfographic(detail);
  await detail.getByText('修订后的第一张',{exact:true}).waitFor();
  await detail.getByText('教师手动补充内容',{exact:true}).waitFor();
  await detail.getByText('资料来源：'+material,{exact:true}).waitFor();
  const ref=detail.getByRole('button',{name:new RegExp('来源：'+material)}).first();
  await ref.click();
  const original=third.getByRole('dialog',{name:'课程资料预览'});
  await original.getByText(/训练误差与验证误差/).first().waitFor();
  await button(original,'关闭预览').click();
  await button(archive,'回到来源会话').click();
  const exact=third.locator('[id="teacher-studio:'+submissions[0].id+'"]');
  await revealInfographic(exact);
  await exact.getByText('训练验证',{exact:true}).waitFor();
  assert.equal(saves.length,1);assert.equal(submissions.length,1);assert.equal(f.calls.length,1);
  assert.equal(Number(await f.redis(['GET','wallet:units:T001'])),998000);
  const question=third.getByRole('textbox',{name:'教学问题'});
  await question.fill('保留原结果，补充课堂复习重点');
  await button(exact,'继续处理').click();
  const continuation=third.getByRole('region',{name:'继续处理原Studio成果'});
  await continuation.waitFor();
  await continuation.getByText('原资料：'+material,{exact:true}).waitFor();
  assert.equal(await question.inputValue(),'保留原结果，补充课堂复习重点');
  assert.equal(await third.getByRole('checkbox',{name:new RegExp(material)}).first().isChecked(),true);
  await new Promise(r=>setTimeout(r,500));assert.equal(submissions.length,1);assert.equal(f.calls.length,1);
  await button(third,'发送').click();
  for(let i=0;f.calls.length<2&&i<180;i++)await new Promise(r=>setTimeout(r,100));
  assert.equal(submissions.length,2);assert.equal(f.calls.length,2);
  assert.equal(submissions[1].plan.teacherConversation.continuation.id,submissions[0].id);
  assert.equal(f.calls[1].previousStudio.cards[0].heading,'训练验证');
  assert.match(f.calls[1].question,/保留原结果，补充课堂复习重点/);
  const follow=third.locator('[id="teacher-studio:'+submissions[1].id+'"]');
  await revealInfographic(follow);
  await follow.getByText('训练验证',{exact:true}).waitFor({timeout:45000});
  assert.equal(Number(await f.redis(['GET','wallet:units:T001'])),996000);
  // Note may be saved directly from a newly generated result (no prior main archive).
  await button(follow,'整理并保存成果').click();
  const noteEditor=follow.getByRole('region',{name:'编辑教师Studio成果'});
  await noteEditor.getByRole('textbox',{name:'成果标题'}).fill('教师特别整理的笔记');
  await revealEditor(noteEditor);
  await noteEditor.getByRole('textbox',{name:'编辑第 1 张内容'}).fill('笔记独立编辑内容');
  await button(noteEditor,'另存为教师笔记').click();
  await button(follow,'整理并保存成果').waitFor();
  assert.equal(saves.length,1,'note is independent of main archive');
  await third.close();
  const fourth=await device(1280);
  await go(fourth,'学习笔记');
  await button(fourth,'教师特别整理的笔记').click({timeout:30000});
  const noteDetail=fourth.getByRole('dialog',{name:'笔记详情'});
  await noteDetail.getByText(/笔记独立编辑内容/).waitFor();
  await button(noteDetail,'查看原始产物').click();
  const returned=fourth.locator('[id="teacher-studio:'+submissions[1].id+'"]');
  await revealInfographic(returned);
  await returned.getByText('训练验证',{exact:true}).waitFor();
  // Knowledge can also be selected directly from the generated source.
  await button(returned,'整理并保存成果').click();
  const knowledgeEditor=returned.getByRole('region',{name:'编辑教师Studio成果'});
  await knowledgeEditor.getByRole('textbox',{name:'成果标题'}).fill('教师私人知识版本');
  await revealEditor(knowledgeEditor);
  await knowledgeEditor.getByRole('textbox',{name:'编辑第 1 张内容'}).fill('教师确认的知识库正文');
  await button(knowledgeEditor,'保存为分身知识库').click();
  await knowledgeEditor.getByRole('combobox',{name:'成果目标分身'}).selectOption(avatar.avatarId);
  await knowledgeEditor.getByRole('combobox',{name:'成果目标知识库'}).selectOption(library.libraryId);
  await button(knowledgeEditor,'保存为分身知识库').click();
  await button(returned,'再次编辑已保存成果').waitFor({timeout:30000});
  const mounted=await ok(mountPath);
  assert.equal(mounted.links.length,2);
  assert.equal(saves.length,2,'knowledge saves exactly one main artifact before mounting');
  await go(fourth,'学习产物');
  await fourth.getByRole('region',{name:'教师会话已保存成果'}).getByText('教师私人知识版本',{exact:true}).first().waitFor();
  assert.equal(Number(await f.redis(['GET','wallet:units:T001'])),996000);
  assert.equal(f.calls.length,2);assert.deepEqual(errors,[]);
 }catch(e){
  for(const p of devices)if(!p.isClosed())t.diagnostic((await p.locator('body').innerText()).slice(-4000));
  t.diagnostic('submit='+submissions.length+' calls='+f.calls.length+' errors='+errors.join('|'));throw e;
 }
});
