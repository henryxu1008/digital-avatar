import http from 'node:http';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore,waitForStored} from './persisted-store.mjs';

let calls=0;
const model=http.createServer((req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type, Authorization');
 if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
 let body='';req.on('data',x=>body+=x);req.on('end',()=>{
  calls++;const payload=JSON.parse(body),input=JSON.parse(payload.messages.at(-1).content);
  assert.equal(input.count,1);const source=input.sources[0];
  const questions=Array.from({length:input.count},(_,i)=>({question:'智能体知识应用题 '+(calls+i),options:['正确选项','干扰甲','干扰乙','干扰丙'],correct:0,explanation:'依据原文进行判断。',source:source.id,evidence:source.text.slice(0,12)}));
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({model:'test-model',choices:[{message:{content:JSON.stringify({questions})}}],usage:{prompt_tokens:1000,completion_tokens:500}}));
 });
});
await new Promise(r=>model.listen(4251,'127.0.0.1',r));
const origin='http://127.0.0.1:4250',vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4250','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 let s=legacySeedStore();
 s={...s,models:[{id:99,provider:'本地',name:'test-model',enabled:true,connection:{kind:'local-compatible',endpoint:'http://127.0.0.1:4251/v1'},pointRates:{inputRate:'1',outputRate:'2'}}],modelRouting:{scenes:{},courseModels:{1:99},localEndpoints:{},sensitiveCourseIds:[],allowedUserIds:[],restrictUsers:false}};
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')},s);
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));await page.reload();
 await page.getByRole('button',{name:'Studio 创作',exact:true}).click();
 await page.getByRole('button',{name:'自测题',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'生成学习资源'});
 const count=dialog.getByRole('spinbutton',{name:'题量'});
 await count.fill('21');assert.equal(await dialog.getByRole('button',{name:'生成',exact:true}).isDisabled(),true);
 await count.fill('2.5');assert.equal(await dialog.getByRole('button',{name:'生成',exact:true}).isDisabled(),true);
 await count.fill('6');await dialog.getByRole('button',{name:'增加题量'}).click();assert.equal(await count.inputValue(),'7');
 await dialog.getByRole('button',{name:'生成',exact:true}).click();
 const row=page.locator('.studio-task-row').filter({hasText:'自测题'}).first();
 await row.getByText(/已完成/).waitFor({timeout:30000});
 await row.getByRole('button',{name:'查看'}).click();
 const view=page.locator('.studio-quiz-view');await view.waitFor();
 assert.equal(await view.locator('.quiz-number-nav button').count(),7);
 for(let i=0;i<7;i++){await view.locator('.quiz-number-nav button').nth(i).click();await view.getByRole('radio').first().check()}
 await view.getByRole('button',{name:'提交自测'}).click();
 await view.getByText('回答正确').waitFor();assert.equal(await view.locator('blockquote').count(),1);
 await page.getByRole('button',{name:'关闭产物'}).click();
 await row.getByRole('button',{name:'删除'}).click();
 const confirm=page.getByRole('dialog',{name:'删除生成记录'});await confirm.waitFor();
 await confirm.getByRole('button',{name:'取消'}).click();assert.equal(await row.count(),1);
 await row.getByRole('button',{name:'删除'}).click();
 const before=(await readPersistedStore(page)).personal.S001.studioTasks||[];
 await confirm.getByRole('button',{name:'确认删除'}).click();await confirm.waitFor({state:'detached'});
 const generated=before.find(t=>t.kind==='自测题'&&t.quizCount===7);assert.ok(generated);
 const saved=await waitForStored(page,s=>!s.personal.S001.studioTasks?.some(t=>t.id===generated.id));
 assert.equal((saved.personal.S001.studioTasks||[]).some(t=>t.id===generated.id),false);
 assert.equal((saved.personal.S001.learningArtifacts||[]).some(t=>t.id===generated.artifactId),false);
 assert.equal(calls,7);assert.deepEqual(errors,[]);
 console.log('AI quiz generation, quantity, evidence and answer flow passed');
}finally{await browser?.close();vite.kill();await new Promise(r=>model.close(r))}
