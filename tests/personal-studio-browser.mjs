import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {teachingTestServer} from './teaching-test-server.mjs';

test('student creates a personal topic through the school UI; a second mobile device reads it without a course', {timeout:240000},async t=>{
 const server=await teachingTestServer(t,{browser:false});server.env.P3_TEST_MODEL='true';await server.restart();
 const site=await createServer({cacheDir:'node_modules/.vite-personal-studio',server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});await site.listen();t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});let closing=false;
 let catalog='multiple',lost=true,lostReceipt=true,posts=0,lookups=0;const posted=[],errors=[],pages=[],network=[],note='个人专题：比较正比例与反比例的图像';
 async function device(sub,mobile=false,course=false){
  const page=await browser.newPage({serviceWorkers:'block',viewport:mobile?{width:390,height:844}:{width:1365,height:820}});pages.push(page);page.setDefaultTimeout(35000);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url()),p=u.pathname;
   const unavailable=()=>route.fulfill({status:503,json:{error:'临时校园服务已关闭。'}}).catch(()=>{});
   if(closing)return unavailable();
   try{
   if(u.origin!==origin)return await route.abort();
   if(r.isNavigationRequest()){const res=await route.fetch();return await route.fulfill({response:res,body:(await res.text()).replace('<head>','<head><meta name="school-login" content="oidc">')})}
   if(!p.startsWith('/api/'))return await route.continue();
   if(p==='/api/school/session')return await route.fulfill({json:{authenticated:true,sessionTag:'personal-studio-test',expiresAt:Math.floor(Date.now()/1000)+600}});
   if(p==='/api/school/changes')return await route.fulfill({status:204});
   if(!p.startsWith('/api/teaching/'))return await route.fulfill({status:503,json:{error:'已隔离外部服务'}});
   const forwarded=Object.fromEntries(Object.entries(r.headers()).filter(([k])=>['content-type','x-teaching-format','x-teaching-actor','idempotency-key'].includes(k)));
   const res=await fetch(server.origin+p+u.search,{method:r.method(),body:r.postData()??undefined,headers:{...forwarded,origin:server.env.PLATFORM_ORIGIN,authorization:server.authorization(sub,course?{}:{courseIds:[]})},redirect:'error'});
   const json=await res.json();
   if(p.endsWith('/personal-studio/models')&&res.ok){const actual=json.items[0];assert.equal(actual.modelId,91);
    if(catalog==='multiple')json.items=[{...actual,modelId:92,model:'Fixture A'},actual];
    if(catalog==='revised')json.items=[{...actual,revision:actual.revision+1,inputRate:'0.99'}];
   }
   if(p.endsWith('/personal-studio')&&r.method()==='POST'){posts++;posted.push(r.postDataJSON());if(res.ok&&lost){lost=false;catalog='revised';return await route.abort()}}
   if(p.includes('/personal-studio')||p.includes('/conversations/receipts/'))network.push([r.method(),p,res.status,catalog]);
   if(p.includes('/conversations/receipts/')&&res.ok){if(lostReceipt&&!lost){lostReceipt=false;return await route.fulfill({status:503,json:{error:'测试回执暂不可用'}})}lookups++}
   return await route.fulfill({status:res.status,json});
   }catch(e){if(closing)return unavailable();errors.push('Proxy '+r.method()+' '+p+': '+e.message);throw e}
  });
  const teacher=sub.startsWith('T');
  await page.goto(origin+'/#/'+encodeURIComponent(teacher?'教师端':'学生端')+'/'+encodeURIComponent(course?'AI学习工作台':'学习产物'),{waitUntil:'domcontentloaded'});
  if(teacher&&!course)await page.getByRole('button',{name:'个人成果',exact:true}).click({timeout:75000});
  if(!course)await page.getByRole('button',{name:'个人创作',exact:true}).waitFor({timeout:75000});return page;
 }
 try {
 const first=await device('S001');await first.getByRole('button',{name:'个人创作',exact:true}).click();
 const dlg=first.getByRole('dialog',{name:'个人创作',exact:true});await dlg.getByLabel('个人主题或学习内容').fill(note);
 const picker=dlg.getByLabel('模型'),generate=dlg.getByRole('button',{name:'生成',exact:true});
 await picker.locator('option[value="92:1"]').waitFor({state:'attached'});await picker.selectOption('92:1');
 catalog='actual';await generate.click();
 await dlg.getByRole('alert').filter({hasText:'所选模型已撤销或配置已变更，请重新选择并确认。'}).waitFor();
 assert.equal(await picker.inputValue(),'');assert.equal(await generate.isDisabled(),true);assert.equal(posts,0);
 await picker.selectOption('91:1');await generate.click();
 await dlg.getByRole('alert').filter({hasText:'原任务回执尚未确认，请刷新个人使用成果后核对。'}).waitFor();
 assert.equal(await picker.inputValue(),'91:1');assert.equal(posts,1);
 // The original acceptance is recoverable even though today's model list
 // now advertises another revision: the receipt must take precedence.
 await generate.click();
 const row=p=>p.locator('.studio-personal-artifacts .studio-task-row').filter({hasText:note});
 await row(first).getByRole('button',{name:'查看'}).click();
 await first.getByRole('dialog',{name:'个人学习成果'}).getByText('个人学习说明1',{exact:true}).waitFor();
 const next=await device('S001',true);await row(next).getByRole('button',{name:'查看'}).click();
 await next.getByRole('dialog',{name:'个人学习成果'}).getByText('个人学习说明1',{exact:true}).waitFor();
 const peer=await device('S002',true);await peer.getByText('暂无个人成果',{exact:true}).waitFor();
 assert.equal(await row(peer).count(),0);assert.equal(posts,1);assert.equal(lookups,1);
 assert.equal(posted[0].modelId,91);assert.equal(posted[0].revision,1);
 catalog='actual';
 const wb=await device('S001',false,true);
 await wb.getByRole('navigation',{name:'学生端导航'}).waitFor();
 await wb.getByRole('button',{name:'自由对话',exact:true}).click();
 const free=wb.getByRole('region',{name:'学生自由对话'});
 await free.getByRole('button',{name:'Studio 创作',exact:true}).click();
 await free.getByRole('button',{name:'记忆闪卡',exact:true}).click();
 const work=wb.getByRole('dialog',{name:'生成学习资源'});
 const second='个人独立主题：回顾平抛运动';await work.getByLabel('个人主题或学习内容').fill(second);
 const wbPicker=work.getByLabel('模型'),wbGenerate=work.getByRole('button',{name:'生成',exact:true});
 await wbPicker.locator('option[value="91:1"]').waitFor({state:'attached'});
 assert.equal(await wbPicker.inputValue(),'91:1','only initial unique option may be selected automatically');
 catalog='revised';await wbGenerate.click();
 await work.getByRole('alert').filter({hasText:'所选模型已撤销或配置已变更，请重新选择并确认。'}).waitFor();
 assert.equal(await wbPicker.inputValue(),'');assert.equal(await wbGenerate.isDisabled(),true);assert.equal(posts,1);
 await wbPicker.locator('option[value="91:2"]').waitFor({state:'attached'});
 catalog='actual';await work.getByRole('button',{name:'刷新模型',exact:true}).click();
 await wbPicker.locator('option[value="91:1"]').waitFor({state:'attached'});
 assert.equal(await wbPicker.inputValue(),'');assert.equal(await wbGenerate.isDisabled(),true);
 await wbPicker.selectOption('91:1');await wbGenerate.click();
 const secondRow=wb.locator('.studio-personal-artifacts .studio-task-row').filter({hasText:second});await secondRow.getByRole('button',{name:'查看'}).click();
 const flash=wb.getByRole('dialog',{name:'个人学习成果'});await flash.getByText('先想一想，再翻开答案').click();await flash.getByText('个人学习说明1',{exact:true}).waitFor();assert.equal(posts,2);assert.equal(posted[1].modelId,91);assert.equal(posted[1].revision,1);
 const download=flash.getByRole('button',{name:'下载 PDF',exact:true});
 const [pdf]=await Promise.all([wb.waitForEvent('download'),download.click()]);
 assert.ok((await readFile(await pdf.path())).subarray(0,8).equals(Buffer.from('%PDF-1.4')));
 assert.equal(pdf.suggestedFilename(),second.replace(/[\\/:*?"<>|]/g,'_')+'.pdf');
 const task=(await server.request('S001','/personal-studio')).data.items.find(i=>i.title===second);
 assert.ok(task);assert.equal((await server.request('S002','/personal-studio/'+task.id)).status,404);
 // The old open browser cannot export after a second device removes it.
 assert.equal((await server.request('S001','/personal-studio/'+task.id+'/remove',{body:{}})).status,200);
 let staleFile=false;wb.once('download',()=>staleFile=true);await download.click();
 await wb.getByText('个人成果不存在或无权访问。',{exact:true}).waitFor();
 assert.equal(staleFile,false);assert.equal(posts,2);
 const teacherTopic='教师个人复习专题：教学成果不必归属课程';
 const teacherTask=await server.request('T001','/personal-studio',{body:{spec:{kind:'记忆闪卡',count:2,content:teacherTopic},modelId:91,revision:1},overrides:{courseIds:[]}});
 assert.equal(teacherTask.status,200);
 const teacher=await device('T001',true),teacherRow=teacher.locator('.studio-personal-artifacts .studio-task-row').filter({hasText:teacherTopic});
 await teacherRow.getByRole('button',{name:'查看',exact:true}).click();
 const teacherDetail=teacher.getByRole('dialog',{name:'个人学习成果'});
 const [teacherPdf]=await Promise.all([teacher.waitForEvent('download'),teacherDetail.getByRole('button',{name:'下载 PDF',exact:true}).click()]);
 assert.ok((await readFile(await teacherPdf.path())).subarray(0,8).equals(Buffer.from('%PDF-1.4')));
 assert.equal((await server.request('S001','/personal-studio/'+teacherTask.data.taskId)).status,404);
 } catch(e){
  t.diagnostic('personal Studio: '+JSON.stringify({posts,lookups,catalog,network,errors}));
  for(const page of pages)if(!page.isClosed())t.diagnostic((await page.locator('body').innerText()).slice(-4000));
  throw e;
 } finally {
  // Stop further client requests before teachingTestServer's first after-hook
  // closes the disposable child. Already active route failures are still fatal.
  closing=true;await browser.close();
 }
 assert.deepEqual(errors,[]);
});
