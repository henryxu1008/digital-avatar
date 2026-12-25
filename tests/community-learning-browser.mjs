import {spawn} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {createProductionServer} from '../server/production.mjs';
const env={CONTENT_PUBLICATION_DB:':memory:',CONTENT_SAFETY_DB:':memory:',PLATFORM_ORIGIN:'https://example.org',
 SKILL_SESSION_SECRET:'browser-secret',SKILL_SESSION_ISSUER:'issuer',SKILL_SESSION_AUDIENCE:'aud'};
const sign=(sub,role,permissions=[])=>{
 const a=Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url');
 const b=Buffer.from(JSON.stringify({iss:'issuer',aud:'aud',sub,role,permissions,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');
 return a+'.'+b+'.'+createHmac('sha256',env.SKILL_SESSION_SECRET).update(a+'.'+b).digest('base64url');
};
const student=sign('S001','学生端'),admin=sign('A001','管理端',['content:review','courses:manage']);
const api=createProductionServer({env});await new Promise(r=>api.listen(0,'127.0.0.1',r));
const apiOrigin='http://127.0.0.1:'+api.address().port;
const origin='http://127.0.0.1:4271';
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4271','--strictPort'],{env:{...process.env,VITE_CONTENT_SAFETY_SERVER:'true'},stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const p=await browser.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/api/community-*',async route=>{
  const r=route.request(),h=r.headers(),u=new URL(r.url());
  const response=await fetch(apiOrigin+u.pathname+u.search,{method:r.method(),headers:{Origin:'https://example.org',...(h.authorization?{Authorization:h.authorization}:{}),...(h['x-community-actor']?{'X-Community-Actor':h['x-community-actor']}:{}),...(r.method()==='POST'?{'Content-Type':'application/json'}:{})},...(r.method()==='POST'?{body:r.postData()}:{} )});
  await route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
 });
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 const connect=async token=>{const field=p.getByLabel('服务端会话令牌');await field.waitFor({state:'visible'});await field.fill(token);await button(p,'连接并重试').click();await field.waitFor({state:'hidden'})};
 const snapshotResponse=await fetch(apiOrigin+'/api/community-learning',{method:'POST',headers:{Origin:'https://example.org',Authorization:'Bearer '+student,'X-Community-Actor':'S001','Content-Type':'application/json'},body:JSON.stringify({action:'snapshot',sourceId:'fixture-note',sourceType:'学习笔记',content:'公开测试内容',kind:'学习笔记'})});
 assert.equal(snapshotResponse.status,200);const snapshot=(await snapshotResponse.json()).result;
 const publicationResponse=await fetch(apiOrigin+'/api/community-publications',{method:'POST',headers:{Origin:'https://example.org',Authorization:'Bearer '+student,'X-Community-Actor':'S001','Content-Type':'application/json'},body:JSON.stringify({action:'submit',id:'community-learning-fixture',expectedRevision:0,consent:true,snapshotId:snapshot.id,work:{sourceId:'fixture-note',sourceType:'学习笔记',title:'服务端作品',description:'作品简介',content:'公开测试内容',kind:'学习笔记'}})});
 assert.equal(publicationResponse.status,200);
 await p.goto(origin);await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('内容审核'));await p.reload();await connect(admin);
 let d;
 await button(p,'查看详情').click();d=p.getByRole('dialog',{name:'作品详情'});await d.getByLabel('审核决定').selectOption('通过');await d.getByLabel('审核理由').fill('内容符合要求');await button(d,'确认审核').click();await d.waitFor({state:'hidden'});
 const list=await (await fetch(apiOrigin+'/api/community-publications')).json();assert.equal(list.works.length,1);
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('社区动态'));await p.reload();await connect(student);
 await button(p,'查看详情').click();d=p.getByRole('dialog',{name:'作品详情'});await d.getByLabel('写下你的评价').fill('服务端评论');await button(d,'发表评论').click();await d.getByText('服务端评论',{exact:true}).waitFor();
 p.once('dialog',dialog=>dialog.accept());await d.locator('.community-feedback-delete').click();await d.getByText('还没有评价').waitFor();
 assert.deepEqual(errors,[]);console.log('Remote community browser flows passed');
}finally{await browser?.close();vite.kill();await new Promise(r=>api.close(r))}
