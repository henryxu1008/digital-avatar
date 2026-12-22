import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4269';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4269','--strictPort'],{env:{...process.env,VITE_CONTENT_SAFETY_SERVER:'true'},stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const scopes=['对话输入','对话输出','公开发布','社区评论'];
 let current={version:1,time:'',actorId:'',action:'初始配置',rules:[],policies:Object.fromEntries(scopes.map(k=>[k,{enabled:true,minLevel:'低'}]))},history=[current],conflict=false;
 await page.route('**/api/content-safety',async route=>{
  const req=route.request();assert.equal(req.headers().authorization,'Bearer test-token');
  if(req.method()==='POST'){
   const b=req.postDataJSON();
   if(conflict){await route.fulfill({status:409,json:{error:'配置已更新，请重新加载。'}});return}
   assert.equal(b.expectedVersion,current.version);
   current={...current,version:current.version+1,rules:b.rules,policies:b.policies,action:b.action};history=[current,...history];
  }
  const at=new URL(req.url()).searchParams.get('version');
  await route.fulfill({json:{current,versions:history.map(h=>({...h,ruleCount:h.rules.length})),...(at?{snapshot:history.find(h=>h.version===Number(at))}:{})}});
 });
 await page.goto(origin);
 await page.evaluate(async()=>{const i=await import('/src/identity.ts');localStorage.setItem(i.STORE_KEY,JSON.stringify(i.seedStore()));sessionStorage.setItem('digital-avatar-session-v2','A001')});
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('敏感词与策略'));await page.reload();
 assert.equal(await page.getByRole('button',{name:'新增敏感词'}).count(),0);
 await page.getByLabel('服务端会话令牌').fill('test-token');
 await page.getByRole('button',{name:'连接并加载'}).click();
 await page.getByRole('button',{name:'新增敏感词'}).click();
 await page.getByLabel('匹配词',{exact:true}).fill('远程词');
 await page.getByRole('button',{name:'保存规则'}).click();
 await page.getByText('远程词',{exact:true}).waitFor();
 assert.equal(current.version,2);
 conflict=true;
 await page.getByRole('button',{name:'编辑',exact:true}).click();
 await page.getByLabel('匹配词',{exact:true}).fill('修改词');
 await page.getByRole('button',{name:'保存规则'}).click();
 await page.getByRole('dialog').getByRole('alert').getByText('配置已更新，请重新加载。').waitFor();
 assert.equal(current.rules[0].term,'远程词');
 await page.getByRole('button',{name:'取消'}).click();await page.getByRole('button',{name:'放弃修改'}).click();
 await page.getByRole('button',{name:'连接并加载'}).click();
 await page.getByRole('button',{name:'重新加载'}).waitFor();
 assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('test-token')),false);
 assert.deepEqual(errors,[]);console.log('Content safety server browser flows passed');
}finally{await browser?.close();server.kill()}
