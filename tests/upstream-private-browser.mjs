import {pdfFile} from './valid-pdf-fixture.mjs';
import {schoolExecution} from './school-execution-fixture.mjs';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {teachingTestServer} from './teaching-test-server.mjs';
import {makeSkillPackage,exportSkillPackage} from '../src/skill-package.ts';

const button=(p,name)=>p.getByRole('button',{name,exact:true});
test('original pages use private notes, resumable files, skill packages and exact mount versions across devices',{timeout:210000},async t=>{
 const execution=await schoolExecution(t);
 const api=await teachingTestServer(t,{browser:false,execution});
 const cacheDir=mkdtempSync(join(tmpdir(),'vite-school-private-'));
 const vite=await createServer({cacheDir,server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await vite.listen();
 t.after(async()=>{await vite.close();rmSync(cacheDir,{recursive:true,force:true})});
 const origin='http://127.0.0.1:'+vite.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const devices=[],errors=[],posts=[],recovered=[],executions=[];
 const avatarBodies=[];
 let conflictPath;
 const drops=new Set(['resources','avatars','library-graphs']);
 const target=page=>origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent(page);
 async function open(name,sub='S001'){
  const p=await browser.newPage({serviceWorkers:'block'});
  devices.push(p);
  p.setDefaultNavigationTimeout(60000);p.setDefaultTimeout(14000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('dialog',d=>d.accept());
  await p.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname;
   if(url.origin!==origin)return route.abort();
   if(req.isNavigationRequest()){
    const response=await route.fetch(),html=await response.text();
    return route.fulfill({response,body:html.replace('<head>','<head><meta name="school-login" content="oidc">')});
   }
   if(!path.startsWith('/api/'))return route.continue();
   if(path.startsWith('/api/learning-execution/'))throw Error('unexpected standalone execution');
   if(path==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'asset-test',expiresAt:Math.floor(Date.now()/1000)+300}});
   if(path==='/api/school/changes')return route.fulfill({status:204});
   if(!path.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
   const headers=req.headers();
   if(headers['x-school-session']!=='asset-test'||headers.authorization)errors.push('session '+path);
   const forwarded=Object.fromEntries(Object.entries(headers).filter(([h])=>
    ['content-type','x-teaching-format','x-teaching-actor','idempotency-key','x-part-sha256'].includes(h)));
   const res=await fetch(api.origin+path+url.search,{method:req.method(),body:req.postDataBuffer()??undefined,
    headers:{...forwarded,origin:api.env.PLATFORM_ORIGIN,authorization:api.authorization(sub)}});
   const bytes=Buffer.from(await res.arrayBuffer());
   if(req.method()==='POST'&&res.status===409&&path===conflictPath)conflictPath=undefined;
   else if(!res.ok)errors.push([res.status,path,bytes.toString().slice(0,170)]);
   if(req.method()==='POST'&&res.ok){
    if(path.endsWith('/school-sandbox/tasks')){
     executions.push(headers['idempotency-key']);if(executions.length===1)return route.abort();
    }
    posts.push([path,headers['idempotency-key']]);
    if(/\/avatars(?:\/[\da-f-]+)?$/.test(path))avatarBodies.push(req.postDataJSON());
    if(drops.delete(path.split('/').at(-1)))return route.abort();
   }
   if(path.includes('/receipts/')&&res.ok)recovered.push(path.split('/').at(-1));
   await route.fulfill({status:res.status,body:bytes,contentType:res.headers.get('content-type')??'application/json'});
  });
  const loaded=p.waitForResponse(r=>r.url().includes('/library-graphs?'),{timeout:55000});
  await p.goto(target(name));
  await loaded;
  await p.getByRole('navigation',{name:'学生端导航'}).waitFor();
  return p;
 }
 try{
  const note=await open('学习笔记');
  await button(note,'＋ 新建笔记').click();
  const edit=note.getByRole('dialog',{name:'编辑学习笔记'});
  await edit.getByLabel('笔记标题').fill('原页笔记');
  await edit.getByLabel('笔记内容').fill('正式资料同步测试');
  await edit.locator('input[type=file]').setInputFiles({name:'note.txt',mimeType:'text/plain',buffer:Buffer.from('attachment')});
  await edit.getByText('note.txt',{exact:true}).waitFor();
  await button(edit,'保存笔记').click();
  await button(note,'原页笔记').waitFor();
  const other=await open('学习笔记');
  await button(other,'原页笔记').click();
  await other.getByText('正式资料同步测试',{exact:true}).first().waitFor();
  const kb=await open('知识库');
  await button(kb,'＋ 新建知识库').click();
  const create=kb.getByRole('dialog',{name:'知识库配置'});
  await create.getByLabel('知识库名称',{exact:true}).fill('云端校验库');
  await button(create,'创建知识库').click();
  await button(kb,'＋ 添加资料').click();
  const add=kb.getByRole('dialog',{name:'添加资料',exact:true});
  await add.getByLabel('上传知识库文件').setInputFiles({name:'outline.txt',mimeType:'text/plain',buffer:Buffer.from('knowledge archive')});
  await button(add,'确认添加').click();
  await kb.getByRole('row').filter({hasText:'outline.txt'}).waitFor();
  await button(kb,'检索测试').click();
  const search=kb.getByRole('dialog',{name:'检索测试'});
  await search.getByLabel('知识库检索测试').fill('archive');
  await button(search,'开始检索').click();
  const hit=search.locator('.knowledge-result').filter({hasText:'outline.txt'});
  await hit.getByText(/knowledge archive/).waitFor();
  assert.match(await hit.locator('small').innerText(),/1/);
  await button(search,'关闭').click();
  const skill=await open('技能库');
  const pkg=makeSkillPackage('原件技能','查找课程资料','保留引用并回答',[{path:'scripts/demo.py',encoding:'utf8',content:'print(7)'}]);
  const bytes=Buffer.from(exportSkillPackage(pkg));
  await skill.locator('input[type=file][accept*="zip"]').first().setInputFiles({name:'upstream.zip',mimeType:'application/zip',buffer:bytes});
  await skill.getByText('▸ scripts',{exact:true}).click();
  await button(skill,'▤ demo.py').click();
  await skill.getByText('Python 容器试运行',{exact:true}).click();
  assert.equal(await skill.getByLabel('执行服务令牌').count(),0);
  await button(skill,'运行容器脚本').click();
  await skill.locator('.package-script-preview [role=alert]').waitFor();
  await button(skill,'运行容器脚本').click();
  await skill.getByText('fixture completed',{exact:true}).waitFor();
  assert.equal(executions.length,2);
  assert.equal(execution.runs(),1);
  assert.equal(executions[0],executions[1]);
  assert.ok(executions[0]);
  await button(skill,'保存技能包').click();
  await button(skill,'保存技能包').waitFor({state:'hidden'});
  const av=await open('我的分身');
  await button(av,'＋ 创建分身').click();
  const form=av.locator('.avatar-config');
  await form.getByLabel('分身名称').fill('云端分身');
  async function photo(page,color){
   const data=await page.evaluate(color=>{
    const c=document.createElement('canvas');c.width=370;c.height=320;
    const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,c.width,c.height);
    return c.toDataURL('image/png').split(',')[1];
   },color);
   const input=page.getByLabel('上传分身头像文件'),preview=page.getByAltText('分身头像预览');
   const prior=await preview.count()?await preview.getAttribute('src'):null;
   await input.setInputFiles({name:'private-original.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
   await page.waitForFunction(old=>{
    const img=document.querySelector('.avatar-image-field img');
    return img&&img.src!==old&&img.naturalWidth===256&&img.naturalHeight===256;
   },prior);
   return preview.getAttribute('src');
  }
  const first=await photo(av,'#ba3722');
  await button(form,'创建分身').click();
  await form.getByRole('heading',{name:'云端分身',exact:true}).waitFor();
  await button(form,'能力配置').click();
  for(const [action,name,item] of [['选择知识库','选择知识库',/云端校验库/],['选择技能','选择技能库',new RegExp(pkg.slug)]]){
   await button(av,action).click();
   const dialog=av.getByRole('dialog',{name});
   await dialog.getByRole('checkbox',{name:item}).check();
   await dialog.getByRole('button',{name:'确认选择'}).click();
  }
  await button(av,'保存配置').click();
  await av.getByText('配置已保存',{exact:true}).first().waitFor();
  const list=async(url,actor='S001')=>(await api.request(actor,url)).data.items;
  const [avatar]=await list('/avatars');
  const items=await list('/resources');
  assert.equal(items.length,3);
  assert.equal((await list('/resources','S002')).length,0);
  const links=(await api.request('S001','/avatars/'+avatar.avatarId+'/resources')).data.links;
  assert.equal(links.length,2);
  for(const link of links){
   const r=items.find(row=>row.resourceId===link.resourceId&&row.revision===link.revision);
   assert.ok(r.file);
   const data=await api.request('S001','/resources/'+r.resourceId+'/content?revision='+r.revision,{binary:true});
   assert.deepEqual(data.data,r.kind==='skill'?bytes:Buffer.from('knowledge archive'));
  }
  await button(form,'知识图谱').click();
  await button(form,'查看来源图谱').click();
  const graph=av.getByRole('dialog',{name:'分身来源图谱'});
  await graph.getByRole('button',{name:'outline.txt',exact:true}).click();
  await graph.locator('.kg-open').click();
  await graph.getByText(/第 1 行.*knowledge archive/).waitFor();
  await button(graph,'关闭分身来源图谱').click();await button(form,'能力配置').click();
  const laptop=await open('我的分身');
  await laptop.getByText('云端分身',{exact:true}).first().waitFor();
  const face=laptop.getByAltText('云端分身头像',{exact:true});
  assert.equal(await face.getAttribute('src'),first);
  assert.ok(avatar.imageFileId);
  await button(laptop,'配置').click();
  const second=await photo(laptop,'#2554b0');
  assert.notEqual(second,first);
  drops.add(avatar.avatarId);
  await button(laptop,'保存配置').click();
  await laptop.waitForFunction(src=>document.querySelector('.avatar-config-head img')?.src===src,second);
  const [replacement]=await list('/avatars');
  assert.equal(replacement.revision,avatar.revision+1);
  assert.ok(replacement.imageFileId&&replacement.imageFileId!==avatar.imageFileId);
  await av.reload();
  assert.equal(await av.getByAltText('云端分身头像',{exact:true}).getAttribute('src'),second);
  await button(laptop,'使用默认头像').click();
  await button(laptop,'保存配置').click();
  await face.waitFor({state:'detached'});
  const [removed]=await list('/avatars');
  assert.equal(removed.revision,replacement.revision+1);
  assert.ok(!('imageFileId' in removed));
  await av.reload();
  await av.getByText('云端分身',{exact:true}).first().waitFor();
  assert.equal(await av.getByAltText('云端分身头像',{exact:true}).count(),0);
  // Homepage and basic profile edit exactly the same private revision. The
  // loser keeps its local draft until the user chooses the original Reload.
  await button(av,'配置').click();
  await button(av,'主页').click();
  await button(av,'查看主页').click();
  const preview=av.getByRole('dialog',{name:'查看主页'});
  assert.equal(await preview.getByRole('button',{name:/分享主页|开始对话|服务咨询/}).count(),0);
  await button(preview,'编辑主页').click();
  const home=av.getByRole('dialog',{name:'编辑主页'});
  await home.getByLabel('分身名称').fill('个人主页分身');
  await home.getByLabel('主页简介').fill('校内私人简介');
  const third=await photo(av,'#3d4422');
  await button(laptop,'主页').click();
  await button(laptop,'编辑主页').click();
  const stale=laptop.getByRole('dialog',{name:'编辑主页'});
  await stale.getByLabel('主页简介').fill('其他设备的草稿');
  drops.add(avatar.avatarId);
  await button(home,'保存主页').click();
  await home.waitFor({state:'hidden'});
  await button(av,'基本信息').click();
  assert.equal(await av.getByLabel('分身简介').inputValue(),'校内私人简介');
  assert.equal(await av.getByAltText('分身头像预览').getAttribute('src'),third);
  conflictPath='/api/teaching/v1/avatars/'+avatar.avatarId;
  await button(stale,'保存主页').click();
  await button(stale,'重新加载').waitFor();
  assert.equal(conflictPath,undefined);
  assert.equal(await stale.getByLabel('主页简介').inputValue(),'其他设备的草稿');
  assert.ok(await button(stale,'保存主页').isDisabled());
  await button(stale,'重新加载').click();
  assert.equal(await stale.getByLabel('主页简介').inputValue(),'校内私人简介');
  assert.equal(await stale.getByLabel('分身名称').inputValue(),'个人主页分身');
  assert.equal(await stale.getByAltText('分身头像预览').getAttribute('src'),third);
  await button(stale,'使用默认头像').click();
  await stale.getByLabel('主页简介').fill('本人重新确认的简介');
  await button(stale,'保存主页').click();
  await stale.waitFor({state:'hidden'});
  await av.reload();
  await button(av,'配置').click();
  await button(av,'主页').click();
  await button(av,'查看主页').click();
  await preview.getByText('本人重新确认的简介',{exact:true}).waitFor();
  assert.equal(await preview.locator('img').count(),0);
  const [final]=await list('/avatars');
  assert.equal(final.revision,removed.revision+2);
  assert.equal(final.imageFileId,undefined);
  assert.ok(avatarBodies[3].imageFileId);
  assert.deepEqual(avatarBodies.map(b=>b.imageFileId),[avatar.imageFileId,replacement.imageFileId,null,avatarBodies[3].imageFileId,null]);
  assert.ok(!JSON.stringify(avatarBodies).includes('data:image'));
  assert.equal(drops.size,0);
  assert.equal(recovered.length,5);
  assert.equal(posts.filter(([p])=>p.endsWith('/resources')).length,4);
  // Keep a scan's original and never report a model transcript or a searchable hit.
  // Append after the original command recovery/POST counts above remain verified.
  await button(kb,'＋ 添加资料').click();
  await kb.setViewportSize({width:390,height:844});
  const scan=pdfFile('');
  const alternate=Buffer.from(scan);alternate[alternate.indexOf(Buffer.from('/MediaBox [0 0 300 300]'))+17]='1'.charCodeAt(0);
  const sameFile=bytes=>({name:'own-scan.pdf',mimeType:'application/pdf',buffer:bytes});

  await add.getByLabel('上传知识库文件').setInputFiles([sameFile(scan),sameFile(alternate)]);
  await add.locator('.knowledge-file-row').nth(1).waitFor();
  await add.getByLabel('上传知识库文件').setInputFiles(sameFile(scan));
  await kb.getByText('已跳过 1 份原件相同的文件',{exact:true}).waitFor();
  assert.equal(await add.locator('.knowledge-file-row').count(),2);
  await add.getByRole('button',{name:/检查文字层.*own-scan/}).first().click();
  await add.getByText(/未读到文字的页码：1。/).waitFor();
  await button(add,'确认添加').click();
  const pending=kb.getByRole('row').filter({hasText:'own-scan.pdf'});
  await pending.nth(1).getByText('待 OCR',{exact:true}).waitFor();
  assert.equal(await pending.count(),2);
  const inventory=await list('/resources'),scans=inventory.filter(r=>r.title==='own-scan.pdf'),originScan=scans[0];
  assert.equal(scans.length,2);
  assert.notEqual(scans[0].file.sha256,scans[1].file.sha256);
  assert.ok(originScan);assert.equal(originScan.status,'ocr');assert.equal(originScan.indexed,false);
  assert.equal(originScan.fragmentCount,0);
  const originals=await Promise.all(scans.map(async r=>(await api.request('S001','/resources/'+r.resourceId+'/content?revision='+r.revision,{binary:true})).data));
  assert.ok(originals.some(x=>x.equals(scan)));assert.ok(originals.some(x=>x.equals(alternate)));
  assert.equal((await list('/resources','S002')).some(r=>r.resourceId===originScan.resourceId),false);
  await button(pending.first(),'查看').click();
  await kb.getByText('原件已保存，尚无 OCR 正文或可检索分段。').waitFor();
  assert.deepEqual(errors,[]);
 }catch(error){
  t.diagnostic(JSON.stringify({posts,errors,recovered}));
  for(const p of devices)t.diagnostic((await p.locator('body').innerText()).slice(-380));
  throw error;
 }finally{
  try{await Promise.all(devices.map(p=>p.unrouteAll({behavior:'wait'})))}finally{await browser.close()}
 }
});
