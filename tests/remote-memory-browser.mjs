import {chromium} from 'playwright';
import {createServer} from 'vite';
import assert from 'node:assert/strict';
import {admin,alice,teacher,fixture,token,env} from './memory-fixture.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';
const port=5498,origin='http://127.0.0.1:'+port;
env.SKILL_ALLOWED_ORIGIN=origin;
const f=fixture();
await f.request(admin,'',{action:'provider-save',provider:'OpenAI',apiKey:'fixture-provider-credential'});
const web=await createServer({server:{host:'127.0.0.1',port,strictPort:true},define:{'import.meta.env.VITE_MEMORY_SERVICE':'"true"'},
 plugins:[{name:'signed-memory-fixture',enforce:'pre',configureServer(server){
  server.middlewares.use('/api/skill-gateway',async(req,res)=>{
   const chunks=[];for await(const c of req)chunks.push(c);
   const result=await f.handle({headers:req.headers,method:req.method,body:chunks.length?JSON.parse(Buffer.concat(chunks)):undefined});
   res.writeHead(result.status,result.headers);res.end(JSON.stringify(result.body));
  });
 }}]});
const store=legacySeedStore(),pages=[],errors=[];
store.models=['chat-model','extract-model','vector-model'].map((name,i)=>({name,id:i+1,enabled:i!==2,
 provider:'OpenAI',connection:{kind:'cloud-compatible',endpoint:'https://api.openai.com/v1'},
 tasks:[i===2?'embedding':'chat'],inputs:['text'],outputs:i===2?[]:['text']}));
let browser;
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
async function open(actor,page){
 const p=await browser.newPage();pages.push(p);p.setDefaultTimeout(14000);p.on('pageerror',e=>errors.push(e.message));
 // A cold Vite module graph can outlive the budget for a single UI action.
 p.setDefaultNavigationTimeout(60000);
 await p.context().addCookies([{url:origin,name:'skill_session',value:token(actor.role,actor.sub,actor.permissions),httpOnly:true}]);
 // Enter the actor's page in one navigation so reload cannot interrupt import('./main').
 await p.addInitScript(({store,id})=>{
  if(localStorage.getItem('digital-avatar-demo-v2')!==null)return;
  localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(store));
  sessionStorage.setItem('digital-avatar-session-v2',id);
 },{store,id:actor.sub});
 await p.goto(origin+'/#/'+actor.role+'/'+page,{waitUntil:'domcontentloaded'});
 await btn(p,'退出登录').waitFor({timeout:30000});
 assert.equal(await p.evaluate(()=>sessionStorage.getItem('digital-avatar-session-v2')),actor.sub);
 return p;
}
try{
 await web.listen();browser=await chromium.launch();
 const a=await open(admin,'模型管理');
 const vector=a.getByRole('row').filter({hasText:'vector-model'});
 await btn(vector,'启用').click();
 await btn(vector,'停用').waitFor();
 await a.goto(origin+'/#/管理端/记忆治理');
 await btn(a,'模型配置').click();
 for(const [label,name] of [['记忆对话','chat-model'],['记忆提取','extract-model'],['向量模型','vector-model']]){
  await a.getByRole('combobox',{name:label}).selectOption({label:'OpenAI · '+name});
 }
 await btn(a,'验证并发布').click();
 await btn(a,'停用记忆模型').waitFor();
 const p=await open(alice,'记忆管理');
 await btn(p,'管理设置 →').click();
 await p.locator('.otabs button.chosen').filter({hasText:'记忆设置'}).waitFor();
 await p.getByRole('heading',{name:'记忆偏好',exact:true}).waitFor();
 for(const name of ['使用记忆','自动提取']){
  const sw=p.getByRole('switch',{name,exact:true});await sw.click();
  await p.locator('button[aria-label="'+name+'"][aria-checked=true]').waitFor();
 }
 await btn(p,'分身对话').click();
 const send=async text=>{await p.getByLabel('记忆对话消息').fill(text);await btn(p,'发送').click()};
 await send('我喜欢先看一个例子');await btn(p,'确认或修改').click();
 await btn(p,'保存记忆').click();await btn(p,'已更新记忆').waitFor();
 await btn(p,'新对话').click();await send('请解释导数');
 await p.getByText('根据偏好先举例',{exact:true}).waitFor();
 await btn(p,'本次引用了 1 条记忆').click();await btn(p,'关闭').click();
 await p.getByLabel('临时会话').check();await send('请解释导数');
 await p.getByText('普通回答',{exact:true}).waitFor();
 const t=await open(teacher,'记忆管理');
 await t.getByText('还没有记忆。',{exact:false}).waitFor();
 await a.reload();await btn(a,'申请查看').click();
 await a.getByLabel('申请用途').fill('核对偏好');await btn(a,'提交申请').click();
 await p.reload();await btn(p,'访问申请 (1)').click();await btn(p,'同意查看').click();await btn(p,'撤销授权').waitFor();
 await a.reload();await btn(a,'查看正文').click();await a.getByText('先给我一个例子',{exact:true}).waitFor();
 await btn(a,'关闭').click();await btn(p,'撤销授权').click();await p.getByText(/已撤销/).waitFor();
 await a.reload();await btn(a,'申请查看').waitFor();
 assert.deepEqual(errors,[]);
} catch(e){for(const p of pages)console.log((await p.locator('body').innerText()).slice(-420));console.log(errors);throw e}
finally{await browser?.close();await web.close();await f.close()}
