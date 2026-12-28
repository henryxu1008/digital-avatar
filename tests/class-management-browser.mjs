import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {seedStore} from '../src/identity.ts';
const origin='http://127.0.0.1:4225',server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4225','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,250))}
 browser=await chromium.launch();const context=await browser.newContext(),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 const fixture=seedStore();fixture.orgs.push({id:'O-CHILD123',name:'教学下级',parentId:'O01'});fixture.classes.push({id:'C-CHILD123',name:'下级测试班',orgId:'O-CHILD123',teacherId:'',studentIds:[]});
 fixture.users.push({...fixture.users.find(u=>u.id==='T001'),id:'T-SECOND',name:'教师乙',phone:'19900009998'});
 await page.goto(origin);await page.evaluate(s=>{localStorage.setItem('digital-avatar-demo-v2',JSON.stringify(s));sessionStorage.setItem('digital-avatar-session-v2','A001')},fixture);
 const route=(role,name)=>origin+'/#/'+encodeURIComponent(role)+'/'+encodeURIComponent(name);
 await page.goto(route('管理端','课程与班级'));await page.reload();
 const card=name=>page.locator('article').filter({hasText:name});
 const dialogSize=async locator=>{const box=await locator.boundingBox();assert.ok(box);assert.equal(Math.round(box.width),960);assert.equal(Math.round(box.height),680)};
 assert.equal(await page.getByLabel('二级组织').count(),0);
 await page.getByLabel('一级组织').selectOption('O00');
 await page.getByLabel('二级组织').selectOption('O01');
 await page.getByLabel('三级组织').waitFor();await card('下级测试班').waitFor();
 await page.getByLabel('包含下级组织').uncheck();assert.equal(await card('下级测试班').count(),0);
 await page.getByRole('button',{name:'清除筛选'}).click();await card('下级测试班').waitFor();
 await card('人工智能实验班甲').getByRole('button',{name:'查看详情'}).click();
 const detail=page.getByRole('dialog',{name:'班级详情'});
 await dialogSize(detail);
 await detail.getByText('所属组织',{exact:true}).waitFor();
 await detail.getByText('授课教师',{exact:true}).waitFor();
 await detail.getByRole('tab',{name:/本班课程/}).waitFor();
 assert.equal(await detail.getByRole('button').count(),1);
 await detail.getByRole('tab',{name:/授权学生/}).click();
 await detail.getByRole('tabpanel',{name:'授权学生'}).waitFor();
 await detail.getByRole('tab',{name:/授权学生/}).press('ArrowLeft');
 await detail.getByRole('tabpanel',{name:'本班课程'}).waitFor();
 assert.equal(await detail.getByRole('textbox').count(),0);
 assert.equal(await detail.getByText(/创建者|历史记录未登记/).count(),0);
 await detail.getByRole('button',{name:'关闭'}).click();

 assert.equal(await card('人工智能实验班甲').getByRole('button',{name:'删除'}).isDisabled(),true);
 await card('人工智能实验班甲').getByRole('button',{name:'编辑班级'}).click();
 const assignments=page.getByRole('dialog',{name:'编辑班级'});
 await dialogSize(assignments);
 assert.equal(await assignments.getByRole('button',{name:/课程授课分配/}).count(),0);
 await assignments.getByRole('button',{name:'选择授课教师'}).click();
 await assignments.getByLabel('搜索授课教师').fill('T-SECOND');
 await assignments.getByRole('checkbox').check();await assignments.getByRole('button',{name:'完成选择'}).click();
 await assignments.getByRole('button',{name:'保存班级'}).click();await assignments.waitFor({state:'hidden'});
 await card('人工智能实验班甲').getByRole('button',{name:'编辑班级'}).click();
 await assignments.getByRole('button',{name:'移除 教师乙'}).click();
 await assignments.getByRole('button',{name:'保存班级'}).click();await assignments.waitFor({state:'hidden'});


 await card('下级测试班').getByRole('button',{name:'管理学生'}).click();
 const adminRoster=page.getByRole('dialog',{name:'管理学生'});
 await dialogSize(adminRoster);
 await adminRoster.getByText(/管理员可选择全校启用学生/).waitFor();
 await adminRoster.getByLabel('学生甲 · S001').check();
 await adminRoster.getByRole('button',{name:'保存名单'}).click();await adminRoster.waitFor({state:'hidden'});
 const childPath=card('下级测试班').locator('.class-card-org-path');
 assert.equal((await childPath.locator('small').textContent()).trim(),'湖北经济学院 / 教学组织甲');
 assert.equal((await childPath.locator('strong').textContent()).trim(),'教学下级');
 await card('下级测试班').getByRole('button',{name:'查看详情'}).click();
 const childDetail=page.getByRole('dialog',{name:'班级详情'});
 assert.deepEqual(await childDetail.locator('.class-organization-part').allTextContents(),['湖北经济学院','教学组织甲','教学下级']);
 await childDetail.getByRole('button',{name:'关闭'}).click();

 await card('人工智能实验班甲').getByRole('button',{name:'编辑班级'}).click();
 let edit=page.getByRole('dialog',{name:'编辑班级'});
 await edit.getByRole('button',{name:'所属组织'}).click();
 await edit.getByLabel('搜索组织').fill('教学下级');
 await edit.getByRole('button',{name:'教学下级',exact:true}).click();
 await edit.getByRole('button',{name:'所属组织'}).getByText(/教学组织甲 \/ 教学下级/).waitFor();
 await edit.getByRole('button',{name:'取消'}).click();

 await card('人工智能实验班甲').getByRole('button',{name:'编辑班级'}).click();
 await edit.getByRole('button',{name:'选择授课教师'}).click();
 await edit.getByLabel('搜索授课教师').fill('不存在的教师');
 await edit.getByText('没有匹配的教师。').waitFor();
 await edit.getByLabel('搜索授课教师').fill('T-SECOND');
 await edit.getByRole('checkbox',{name:/教师乙.*T-SECOND/}).check();
 await edit.getByLabel('搜索授课教师').press('Escape');
 assert.equal(await edit.getByLabel('搜索授课教师').count(),0);
 await edit.getByLabel('移除 教师乙').waitFor();
 await edit.getByLabel('移除 教师乙').click();
 assert.equal(await edit.getByLabel('移除 教师乙').count(),0);
 await edit.getByRole('button',{name:'选择授课教师'}).click();
 await edit.getByLabel('搜索授课教师').fill('T-SECOND');
 await edit.getByRole('checkbox',{name:/教师乙.*T-SECOND/}).check();
 await edit.getByRole('button',{name:'完成选择'}).click();
 await edit.getByRole('button',{name:'保存班级'}).click();await edit.waitFor({state:'hidden'});
 await card('人工智能实验班甲').getByText(/教师甲、教师乙/).waitFor();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T-SECOND'));
 await page.goto(route('教师端','班级与学生'));await page.reload();
 await card('人工智能实验班甲').getByRole('button',{name:'管理学生'}).waitFor();
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','A001'));
 await page.goto(route('管理端','课程与班级'));await page.reload();
 await page.getByRole('button',{name:'新增班级'}).click();let dlg=page.getByRole('dialog',{name:'新增班级'});
 await dlg.getByLabel('班级名称').fill('空测试班');await dlg.getByRole('button',{name:'创建班级'}).click();

 await card('空测试班').getByRole('button',{name:'删除'}).click();await page.getByRole('dialog',{name:'删除班级'}).getByRole('button',{name:'确认删除'}).click();
 assert.equal(await card('空测试班').count(),0);
 await page.evaluate(()=>sessionStorage.setItem('digital-avatar-session-v2','T001'));
 await page.goto(route('教师端','班级与学生'));await page.reload();
 await card('人工智能实验班甲').getByRole('button',{name:'管理学生'}).click();
 dlg=page.getByRole('dialog',{name:'管理学生'});if(process.env.ROSTER_SCREENSHOT)await dlg.screenshot({path:process.env.ROSTER_SCREENSHOT});
 await dlg.getByLabel('搜索学生').fill('不存在的学号');await dlg.getByText('没有匹配的学生').waitFor();
 await dlg.getByRole('button',{name:'清除学生搜索'}).click();await dlg.getByLabel('学生甲 · S001').uncheck();
 // A second, independent session must publish a real entity transaction.
 // Leave the teacher draft open until its own watcher sees that commit.
 const peer=await page.context().newPage();
 await peer.route(origin+'/roster-peer',r=>r.fulfill({contentType:'text/html',body:'<!doctype html>'}));
 await peer.goto(origin+'/roster-peer');
 try{
  await peer.evaluate(async()=>{
   const {SESSION_KEY,activeUser}=await import('/src/identity.ts');
   const {openLocalProject,persistPrivateTurn}=await import('/src/local-persistence.ts');
   const {saveClassRoster}=await import('/src/class-roster.ts');
   sessionStorage.setItem(SESSION_KEY,'A001');
   const {store,issue}=await openLocalProject();
   if(issue)throw Error(issue);
   const next=saveClassRoster(store,activeUser(store,'A001'),'C01',[]);
   if(next===store)throw Error('Expected a changed roster');
   await persistPrivateTurn(next,store);
  });
  await page.evaluate(async()=>{window.readRoster=(await import('/src/local-persistence.ts')).currentProject});
  await page.waitForFunction(()=>window.readRoster().classes.find(c=>c.id==='C01')?.studentIds.length===0);
 }finally{await peer.close()}
 await dlg.getByRole('button',{name:'保存名单'}).click();
 await dlg.getByText('学生名单已被其他操作更新，请重新加载后编辑。').waitFor();
 await dlg.getByRole('button',{name:'重新加载名单'}).click();
 await dlg.getByLabel('学生甲 · S001').check();await dlg.getByRole('button',{name:'保存名单'}).click();await dlg.waitFor({state:'hidden'});
 await card('人工智能实验班甲').getByRole('button',{name:'管理学生'}).click();
 dlg=page.getByRole('dialog',{name:'管理学生'});await dlg.getByLabel('学生甲 · S001').uncheck();await dlg.getByRole('button',{name:'保存名单'}).click();await dlg.waitFor({state:'hidden'});
 await card('人工智能实验班甲').getByRole('button',{name:'管理学生'}).click();
 dlg=page.getByRole('dialog',{name:'管理学生'});await dlg.getByLabel('学生甲 · S001').check();await dlg.getByRole('button',{name:'保存名单'}).click();await dlg.waitFor({state:'hidden'});
 assert.equal(await page.getByRole('button',{name:'新增班级'}).count(),0);
 assert.equal(await card('人工智能实验班甲').getByRole('button',{name:'删除'}).count(),0);
 assert.deepEqual(errors,[]);console.log('Class management browser flow passed');
}finally{await browser?.close();server.kill()}
