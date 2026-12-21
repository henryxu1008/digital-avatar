import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {zipSync,strToU8} from 'fflate';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4312';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js',...(process.env.SKILL_PREVIEW?['preview']:[]),'--host','127.0.0.1','--port','4312','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 await page.goto(origin);await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(route('教师端','技能库'));await page.reload();
 const zip=zipSync({'public-economics/SKILL.md':strToU8('---\nname: public-economics\ndescription: "公共经济学讲解"\n---\n\n阅读 references/guide.md。\n'),'public-economics/references/guide.md':strToU8('公共产品定义。'),'public-economics/scripts/test.js':strToU8('console.log("计算"); return input.a + input.b;'),'public-economics/scripts/test.py':strToU8('print(input["x"])'),'public-economics/scripts/test.cjs':strToU8('return input.x;'),'public-economics/scripts/test.browser.js':strToU8('return playwright.chromium.name();')});
 await page.locator('input[type=file][accept*="zip"]').setInputFiles({name:'skill.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
 let dialog=page.getByRole('dialog',{name:'技能包编辑器'});await dialog.waitFor();
 await dialog.getByLabel('技能显示名称').fill('公共经济学讲解');
 await dialog.getByText('▸ references',{exact:true}).click();
 await dialog.getByRole('button',{name:'▤ guide.md'}).click();
 await dialog.getByLabel('文件内容').fill('公共产品与外部性。');
 await dialog.getByText('▸ scripts',{exact:true}).click();await dialog.getByRole('button',{name:'▤ test.js'}).click();
 await dialog.getByText('JavaScript 隔离试运行',{exact:true}).click();
 await dialog.getByLabel('测试输入（JSON 对象）').fill('{"a":2,"b":3}');await dialog.getByRole('button',{name:'运行脚本'}).click();
 try{await dialog.getByText('计算',{exact:true}).waitFor({timeout:15000})}catch(e){console.error(await dialog.innerText(),errors);throw e}await dialog.getByText('5',{exact:true}).waitFor();
 await dialog.getByLabel('文件内容').fill('while (true) {}');await dialog.getByRole('button',{name:'运行脚本'}).click();
 await dialog.getByRole('alert').getByText(/超过时间|超时/).waitFor();
 await dialog.getByLabel('文件内容').fill('return typeof fetch + "," + typeof process;');
 await dialog.getByRole('button',{name:'运行脚本'}).click();await dialog.getByText('undefined,undefined',{exact:true}).waitFor();
 const receipts=[],backends=['Python','Node.js','无头浏览器'];
 await page.route('**/api/learning-execution/**',async route=>{
  assert.equal(route.request().headers().authorization,'Bearer test-token');
  let submittedTaskId;
  if(route.request().method()==='POST'){const body=route.request().postDataJSON();assert.ok(backends.includes(body.backend));assert.equal(body.parameters.x,3);submittedTaskId='task-'+receipts.length;receipts.push({id:submittedTaskId,backend:body.backend,workspace:'临时实例',status:'已完成',createdAt:new Date().toISOString(),logs:['容器完成'],files:[]})}
  await route.fulfill({json:{principalId:'T001',backends,capabilities:{parameters:true,cancel:true},receipts,...(submittedTaskId?{submittedTaskId}:{})}});
 });
 for(const [file,backend] of [['test.py','Python'],['test.cjs','Node.js'],['test.browser.js','无头浏览器']]){
  await dialog.getByRole('button',{name:'▤ '+file,exact:true}).click();await dialog.getByText(backend+' 容器试运行',{exact:true}).click();
  await dialog.getByLabel('执行服务令牌').fill('test-token');await dialog.getByLabel('测试输入（JSON 对象）').fill('{"x":3}');
  await dialog.getByRole('button',{name:'运行容器脚本'}).click();await dialog.getByText('容器完成',{exact:true}).waitFor();
 }
 const download=page.waitForEvent('download');await dialog.getByRole('button',{name:'导出 ZIP'}).click();assert.match((await download).suggestedFilename(),/public-economics.zip/);
 await dialog.getByRole('button',{name:'保存技能包'}).click();
 await page.getByRole('button',{name:'查看技能 公共经济学讲解'}).click();
 await page.getByRole('button',{name:'编辑技能包文件'}).click();dialog=page.getByRole('dialog',{name:'技能包编辑器'});
 await dialog.getByText('▸ references',{exact:true}).click();
 await dialog.getByRole('button',{name:'▤ guide.md'}).click();assert.equal(await dialog.getByLabel('文件内容').inputValue(),'公共产品与外部性。');
 await dialog.getByLabel('文件内容').fill('新的参考资料。');await dialog.getByRole('button',{name:'保存技能包'}).click();
 await page.getByRole('button',{name:'编辑技能包文件'}).click();await dialog.getByText(/历史版本/).click();
 await dialog.getByRole('button',{name:'恢复到草稿'}).waitFor();await page.keyboard.press('Escape');
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(route('管理端','技能管理'));await page.reload();

 const card=page.locator('.scard').first();await card.locator('button[aria-label$="更多操作"]').click();await card.getByRole('button',{name:'配置参数'}).click();
 await page.getByRole('button',{name:'编辑技能包文件'}).click();
 await page.getByRole('dialog',{name:'技能包编辑器'}).waitFor();await page.keyboard.press('Escape');
 assert.deepEqual(errors,[]);console.log('Skill package import, edit, export, versions and admin editor passed');
}finally{await browser?.close();server.kill()}
