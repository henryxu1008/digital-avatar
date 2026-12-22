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
const teacher=sign('T001','教师端'),reviewer=sign('S-TEST02','学生端');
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
 await p.goto(origin);
 await p.evaluate(async()=>{const i=await import('/src/identity.ts');const s=i.seedStore();s.users.push({...s.users.find(u=>u.id==='S001'),id:'S-TEST02',name:'测试学生',phone:'19900000002'});s.classes.find(c=>c.id==='C01').studentIds.push('S-TEST02');s.personal.S001.learningArtifacts=[{id:'fixture',kind:'学习笔记快照',sourceId:'note',title:'课程成果',content:'公开测试内容',courseId:1,materials:[],createdAt:new Date().toISOString()}];localStorage.setItem(i.STORE_KEY,JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','S001')});
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('我的作品'));await p.reload();
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 const connect=async token=>{await p.getByLabel('服务端会话令牌').fill(token);await button(p,'连接并重试').click()};
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('课程与班级'));await p.reload();
 const card=p.locator('.class-card').filter({hasText:'C01'});await card.locator('summary').click();await button(card,'同步课程共享授权').click();
 let roster=p.getByRole('dialog',{name:'同步课程共享授权'});await roster.getByLabel(/管理员会话令牌/).fill(admin);
 await button(roster,'连接并核对').click();await roster.getByText(/学生 2 人/).waitFor();await button(roster,'确认同步').click();await roster.waitFor({state:'hidden'});
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('我的作品'));await p.reload();
 await connect(student);
 await button(p,'＋ 创建作品').click();let d=p.getByRole('dialog',{name:'作品编辑'});
 await d.getByLabel('关联学习产物').selectOption('fixture');await d.getByLabel('作品名称').fill('服务端作品');await d.getByLabel('作品简介').fill('作品简介');await button(d,'保存草稿').click();
 await button(p,'查看详情').click();d=p.getByRole('dialog',{name:'作品详情'});p.once('dialog',x=>x.accept());await button(d,'授权班级互评').click();await d.getByText(/班级互评授权 · 已授权/).waitFor();await d.getByRole('checkbox').check();await button(d,'提交公开审核').click();await d.waitFor({state:'hidden'});
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await p.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('作品互评'));await p.reload();await connect(teacher);
 await button(p,'查看详情').click();d=p.getByRole('dialog',{name:'作品详情'});await d.getByLabel('评价学生').selectOption('S-TEST02');await d.getByLabel('评价标准').fill('核对论证');await button(d,'安排互评').click();await d.getByText('待评价').waitFor();await button(d,'关闭').click();
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S-TEST02'));
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('我的作品'));await p.reload();await connect(reviewer);
 await button(p,'互评任务').click();await button(p,'评价作品').click();d=p.getByRole('dialog',{name:'课程互评'});await d.getByLabel('评分（1–100）').fill('90');await d.getByLabel('评价建议').fill('论证清晰');await button(d,'提交评价').click();await d.waitFor({state:'hidden'});
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await p.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('内容审核'));await p.reload();await connect(admin);
 await button(p,'查看详情').click();d=p.getByRole('dialog',{name:'作品详情'});await d.getByLabel('审核决定').selectOption('通过');await d.getByLabel('审核理由').fill('内容符合要求');await button(d,'确认审核').click();await d.waitFor({state:'hidden'});
 const list=await (await fetch(apiOrigin+'/api/community-publications')).json();assert.equal(list.works.length,1);
 await p.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','S001'));
 await p.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('社区动态'));await p.reload();await connect(student);
 await button(p,'查看详情').click();d=p.getByRole('dialog',{name:'作品详情'});await d.getByLabel('评论').fill('服务端评论');await button(d,'发表评论').click();await d.getByText('服务端评论',{exact:true}).waitFor();
 p.once('dialog',dialog=>dialog.accept());await button(d,'删除评论').click();await d.getByText('暂无评论。').waitFor();
 assert.deepEqual(errors,[]);console.log('Remote community browser flows passed');
}finally{await browser?.close();vite.kill();await new Promise(r=>api.close(r))}
