import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {png,wav,webm} from './notice-media-fixture.mjs';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {teachingTestServer} from './teaching-test-server.mjs';
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
test('original announcement editor publishes authorized private originals to school recipients and their second device',{timeout:210000},async t=>{
 const school=await teachingTestServer(t,{browser:false,experiments:true});
 const vite=await createServer({cacheDir:'node_modules/.vite-school-notices-'+process.pid,server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await vite.listen();t.after(()=>vite.close());
 const site='http://127.0.0.1:'+vite.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const errors=[],devices=[],net=new Map();
 async function device(sub,role,section,mobile=false){
  const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1210,height:840},serviceWorkers:'block'});
  devices.push(page);net.set(page,{});page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(u.origin!==site)return route.abort();
   if(r.isNavigationRequest()){const res=await route.fetch();return route.fulfill({response:res,body:(await res.text()).replace('<head>','<head><meta name="school-login" content="oidc">')})}
   if(!u.pathname.startsWith('/api/'))return route.continue();
   if(u.pathname==='/api/school/session')return route.fulfill({json:{authenticated:true,sessionTag:'notice-test',expiresAt:Math.floor(Date.now()/1000)+1800}});
   if(u.pathname==='/api/school/changes')return route.fulfill({status:204});
   if(!u.pathname.startsWith('/api/teaching/'))return route.fulfill({status:503,json:{}});
   assert.equal(r.headers()['x-school-session'],'notice-test');
   const gate=net.get(page);
   if(r.method()==='GET'&&u.pathname.endsWith('/workspace-announcements')){
    if(gate.pause)await gate.pause;
    if(gate.fail)return route.fulfill({status:503,json:{error:'school-announcements-test-offline'}});
   }
   const headers=Object.fromEntries(Object.entries(r.headers()).filter(([k])=>['content-type','idempotency-key','x-teaching-actor','x-teaching-format','x-part-sha256'].includes(k)));
   const res=await fetch(school.origin+u.pathname+u.search,{method:r.method(),body:r.postDataBuffer()??undefined,headers:{...headers,origin:school.env.PLATFORM_ORIGIN,authorization:school.authorization(sub,role==='管理端'?{permissions:['products:operate']}:{})}});
   if(gate.old&&u.pathname.endsWith('/me')&&res.ok){const me=await res.json();delete me.campusAnnouncements;return route.fulfill({json:me})}
   return route.fulfill({status:res.status,body:Buffer.from(await res.arrayBuffer()),contentType:res.headers.get('content-type')||'application/json'});
  });
  await page.goto(site+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(section));return page;
 }
 try{
 const admin=await device('A001','管理端','版本公告'),student=await device('S001','学生端','个人设置',true);
 await btn(admin,'＋ 新增公告').click();
 const editor=admin.getByRole('dialog',{name:'公告配置'});
 await editor.getByLabel('公告标题').fill('今晚实验室开放');await editor.getByLabel('公告内容').fill('仅限学生的发布内容');
 await editor.getByLabel('发布范围').selectOption('学生端');
 await editor.getByLabel('图片、音频或视频').setInputFiles([{name:'校历.png',mimeType:'image/png',buffer:png},{name:'提示.wav',mimeType:'audio/wav',buffer:wav},{name:'示例.webm',mimeType:'video/webm',buffer:webm}]);
 await btn(editor,'发布公告').click();await editor.waitFor({state:'hidden'});
 const row=admin.locator('.announcement-row').filter({hasText:'今晚实验室开放'});await row.waitFor();
 await student.getByRole('button',{name:'消息通知',exact:true}).filter({visible:true}).click();
 const inbox=student.getByRole('dialog',{name:'消息通知'});await inbox.getByRole('button',{name:/平台公告/}).click();
 await inbox.getByRole('heading',{name:'今晚实验室开放'}).waitFor();
 await btn(inbox,'查看附件：校历.png').click();await inbox.getByRole('img',{name:'校历.png'}).waitFor();
 assert.equal(await inbox.getByRole('img',{name:'校历.png'}).evaluate(el=>el.decode().then(()=>el.naturalWidth)),2);
 await btn(inbox,'查看附件：提示.wav').click();await btn(inbox,'查看附件：示例.webm').click();
 await student.waitForFunction(()=>{const video=document.querySelector('.notification-dialog video'),audio=document.querySelector('.notification-dialog audio');return video?.videoWidth===2&&video.duration>0&&audio?.duration>0});
 const waitRead=async(version)=>{for(let i=0;i<65;i++){const result=await school.request('S001','/workspace-announcements');
  if(result.data.items.some(n=>n.version===version&&n.read))return;await new Promise(resolve=>setTimeout(resolve,250))}assert.fail('The visible announcement did not produce a read receipt')};
 await waitRead(1);const second=await device('S001','学生端','个人设置');
 await second.getByRole('button',{name:'消息通知',exact:true}).filter({visible:true}).click();
 const inbox2=second.getByRole('dialog',{name:'消息通知'});await inbox2.getByRole('button',{name:/平台公告/}).click();
 await inbox2.getByRole('heading',{name:'今晚实验室开放'}).waitFor();assert.equal(await btn(inbox2,'全部标为已读').count(),0);
 await btn(inbox2,'查看附件：校历.png').click();await inbox2.getByRole('img',{name:'校历.png'}).waitFor();
 assert.equal((await school.request('T001','/workspace-announcements')).data.total,0);
 await btn(row,'编辑').click();await editor.getByLabel('公告内容').fill('时间更新到六点');
 await btn(editor,'保存公告').click();await editor.waitFor({state:'hidden'});assert.equal((await school.request('S001','/workspace-announcements')).data.unread,1);
 await btn(inbox2,'刷新公告').click();await inbox2.getByText('时间更新到六点',{exact:true}).waitFor();await waitRead(2);
 assert.equal(await inbox2.getByRole('img',{name:'校历.png'}).count(),0);await btn(inbox2,'查看附件：校历.png').click();await inbox2.getByRole('img',{name:'校历.png'}).waitFor();
 await btn(row,'停用').click();await btn(admin.getByRole('dialog',{name:'确认公告操作'}),'确认停用').click();await row.getByText('已停用',{exact:true}).waitFor();
 await btn(inbox2,'刷新公告').click();await inbox2.getByText('暂无平台公告',{exact:true}).waitFor();
 assert.equal(await inbox2.getByRole('heading',{name:'今晚实验室开放'}).count(),0);
 // A real database page boundary: one new audience revision removes the only item on the cursor page.
 const iss=school.env.SKILL_SESSION_ISSUER;
 await school.pool.query(`INSERT INTO teaching.school_announcement_versions(iss,id,version,actor_id,request_id,status,audience,title,content,created_at)
  SELECT $1,gen_random_uuid(),1,'A001',gen_random_uuid(),'已发布','学生端','分页公告 '||n,'正文',now()-n*interval '1 second' FROM generate_series(1,101) n`,[iss]);
 await btn(inbox2,'刷新公告').click();await btn(inbox2,'下一页').click();
 await inbox2.getByRole('heading',{name:'分页公告 101',exact:true}).waitFor();
 const {items:[old]}=(await school.request('S001','/workspace-announcements?page=2')).data;
 const changed=await school.request('A001','/workspace-announcements',{overrides:{permissions:['products:operate']},body:{
  id:old.id,expectedVersion:1,status:'已发布',title:old.title,content:old.content,audience:'教师端'}});
 assert.equal(changed.status,200);await btn(inbox2,'刷新公告').click();
 await inbox2.getByRole('heading',{name:'分页公告 1',exact:true}).waitFor();
 assert.equal(await btn(inbox2,'上一页').count(),0);
 const channel=net.get(second);let release;
 channel.pause=new Promise(r=>release=r);await btn(inbox2,'刷新公告').click();
 await inbox2.getByText('正在读取本校公告…',{exact:true}).waitFor();
 assert.equal(await inbox2.getByText('暂无平台公告',{exact:true}).count(),0);
 channel.fail=true;channel.pause=undefined;release();await inbox2.getByRole('alert').waitFor();
 assert.equal(await inbox2.getByText('暂无平台公告',{exact:true}).count(),0);
 channel.fail=false;await btn(inbox2,'刷新公告').click();await inbox2.getByRole('heading',{name:'分页公告 1',exact:true}).waitFor();
 channel.old=true;await second.reload();await second.getByRole('button',{name:'消息通知',exact:true}).filter({visible:true}).click();
 const legacy=second.getByRole('dialog',{name:'消息通知'});await legacy.getByRole('button',{name:/平台公告/}).click();
 await legacy.getByText('正式公告暂不可用，不显示演示记录。',{exact:true}).waitFor();assert.equal(await legacy.getByText('暂无平台公告',{exact:true}).count(),0);
 for(const device of [admin,student,second])assert.ok(!(await device.evaluate(()=>indexedDB.databases())).some(d=>d.name==='digital-avatar-announcement-media'));
 assert.deepEqual(errors,[]);
 }catch(e){for(const p of devices)t.diagnostic((await p.locator('body').innerText()).slice(-900));t.diagnostic(JSON.stringify(errors));throw e}
 finally{try{await Promise.all(devices.map(p=>p.unrouteAll({behavior:'wait'})))}finally{await browser.close()}}
});
