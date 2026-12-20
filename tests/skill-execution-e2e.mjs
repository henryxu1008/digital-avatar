import http from 'node:http';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {chromium} from 'playwright';
import {zipSync,strToU8} from 'fflate';
import {createSkillExecutionHandler} from '../server/skill-execution-service.mjs';

// Requires Docker and the prepared images. No external model or credentials are used.
const token=randomBytes(32).toString('hex'),browserEnabled=process.argv.includes('--browser');
const service=http.createServer(createSkillExecutionHandler({tokens:{T001:token},...(browserEnabled?{browserImage:'skill-browser:1'}:{})}));
await new Promise(r=>service.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:4313',target='http://127.0.0.1:'+service.address().port;
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4313','--strictPort'],{env:{...process.env,SKILL_EXECUTION_URL:target},stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage();
 await page.goto(origin);await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('技能库'));await page.reload();
 const scripts=[['test.py','Python','print("python-e2e", input["x"])','python-e2e 3'],['test.cjs','Node.js','return "node-e2e " + input.x','node-e2e 3'],
  ...(browserEnabled?[['test.browser.js','无头浏览器',`const browser=await playwright.chromium.launch({args:['--disable-dev-shm-usage']});try{const page=await browser.newPage();await page.setContent('<h1>browser-e2e</h1>');return await page.locator('h1').textContent()}finally{await browser.close()}`,'browser-e2e']]:[])];
 const zip=zipSync({'demo/SKILL.md':strToU8('---\nname: demo\ndescription: "容器测试"\n---\n\n测试技能。\n'),...Object.fromEntries(scripts.map(([file,,code])=>['demo/scripts/'+file,strToU8(code)]))});
 await page.locator('input[type=file][accept*="zip"]').setInputFiles({name:'demo.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
 const dialog=page.getByRole('dialog',{name:'技能包编辑器'});await dialog.getByText('▸ scripts',{exact:true}).click();
 for(const [file,backend,,expected] of scripts){
  await dialog.getByRole('button',{name:'▤ '+file,exact:true}).click();await dialog.getByText(backend+' 容器试运行',{exact:true}).click();
  await dialog.getByLabel('执行服务令牌').fill(token);await dialog.getByLabel('测试输入（JSON 对象）').fill('{"x":3}');
  await dialog.getByRole('button',{name:'运行容器脚本'}).click();
  try{await dialog.getByRole('status').getByText(expected,{exact:false}).waitFor({timeout:125000})}
  catch(error){console.error('Preview diagnostics:',await dialog.innerText());throw error}
 }
 console.log('Real Docker UI end-to-end passed: '+scripts.map(s=>s[1]).join(', '));
}finally{await browser?.close();vite.kill();service.closeAllConnections();await new Promise(r=>service.close(r))}
