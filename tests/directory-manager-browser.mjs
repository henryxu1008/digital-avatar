import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {SESSION_KEY,STORE_KEY,initialStore,emptyPersonal} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-directory-manager',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
const button=(base,name)=>base.getByRole('button',{name,exact:true});
const row=(base,name)=>base.getByRole('row').filter({hasText:name});
async function find(page,id){
 await page.getByLabel('筛选条件',{exact:true}).selectOption('id');
 await page.getByLabel('查询值',{exact:true}).fill(id);
 await button(page,'查询').click();
 await row(page,id).waitFor();
}
let browser,page;
try{
 await server.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const ctx=await browser.newContext(),errors=[],prompts=[];
 ctx.setDefaultTimeout(12000);
 await ctx.route('**/*',route=>{
  const url=route.request().url();
  if(url===origin+'/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
  return url.startsWith(origin+'/')?route.continue():route.abort();
 });
 const fixture=await ctx.newPage();
 await fixture.goto(origin+'/fixture');
 const store=initialStore();
 for(let i=0;i<52;i++){
  const id='S-UI-'+i,orgId='branch-'+i;
  store.orgs.push({id:orgId,name:'测试学院'+i,parentId:'O00'});
  store.users.push({id,orgId,name:'测试学生'+i,createdAt:new Date(Date.UTC(2024,0,i+1,12)).toISOString(),status:'启用',role:'学生端',access:'普通',phone:'1990000'+(2000+i),studentNumber:'UI-'+(500+i)});
  store.personal[id]=emptyPersonal();
 }
 for(let i=0;i<31;i++){
  const id='T-UI-'+i;
  store.users.push({id,orgId:'branch-51',name:'测试教师'+i,status:'启用',role:'教师端',access:'普通',phone:'1990000'+(3000+i)});
  store.personal[id]=emptyPersonal();
 }
 store.classes.push({id:'C-UITEST01',name:'跨页试点班',orgId:'branch-51',teacherId:'T-UI-0',studentIds:['S-UI-0']});
 store.courses.push({id:710,name:'跨页试点课程',classId:'C-UITEST01',teacherIds:['T-UI-0'],teacher:'测试教师0',materials:[],thinking:false,search:false,welcome:''});
 for(let i=0;i<8;i++){
  store.classes.push({id:'C-PAGED00'+i,name:'分组教学班'+i,orgId:'branch-51',teacherId:'T-UI-15',studentIds:['S-UI-25']});
  store.courses.push({id:720+i,classId:'C-PAGED007',name:'分组课程'+i,teacher:'测试教师15',materials:[],thinking:false,search:false,welcome:''});
 }
 const hrefs=await fixture.evaluate(async({key,store})=>{
  localStorage.setItem(key,JSON.stringify(store));
  const {workspaceHref}=await import('/src/app-routes.ts');
  return ['用户管理','组织管理','课程与班级'].map(p=>workspaceHref('管理端',p));
 },{key:STORE_KEY,store});
 async function open(){
  const ui=await ctx.newPage();
  ui.on('pageerror',e=>errors.push(e.message));
  ui.on('dialog',async d=>{prompts.push(d.message());await d.accept()});
  await ui.addInitScript(key=>sessionStorage.setItem(key,'A001'),SESSION_KEY);
  await ui.goto(origin+hrefs[0]);
  await button(ui,'下一页').click();
  await ui.getByText('测试学生25',{exact:true}).waitFor();
  assert.equal(await ui.locator('.dm-table tbody tr').count(),24);
  return ui;
 }
 page=await open();
 const other=await open();
 const dialog=page.getByRole('dialog');
 // Two real editors keep independent drafts even when the watcher updates
 // the mounted page. A stale save must never replace the winning change.
 for(const tab of [page,other]){
  await button(row(tab,'S-UI-25'),'编辑').click();
  await tab.getByRole('dialog').getByLabel('姓名',{exact:true}).fill(tab===page?'保留本页草稿':'另一窗口提交');
 }
 await ctx.setOffline(true);
 await button(other.getByRole('dialog'),'保存').click();
 await other.getByText('另一窗口提交',{exact:true}).waitFor();
 await button(dialog,'保存').click();
 await button(dialog,'重新加载').waitFor();
 assert.equal(await dialog.getByLabel('姓名',{exact:true}).inputValue(),'保留本页草稿');
 await button(dialog,'重新加载').click();
 await dialog.locator('input[value="另一窗口提交"]').waitFor();
 await button(dialog,'所属组织').click();
 await button(dialog,'组织下一页').click();
 await dialog.getByLabel('搜索组织').fill('branch-51');
 await button(dialog,'测试学院51 · branch-51').click();
 await button(dialog,'保存').click();
 await row(page,'S-UI-25').filter({hasText:'branch-51'}).waitFor();
 await other.close();
 await ctx.setOffline(false);
 await page.goto(origin+hrefs[1]);
 await button(page,'下一页').click();
 await button(row(page,'branch-27'),'编辑').click();
 await dialog.getByLabel('组织名称').fill('已改名学院');
 await button(dialog,'上级组织').click();
 await dialog.getByLabel('搜索组织').fill('branch-51');
 await dialog.getByRole('button',{name:'测试学院51',exact:true}).filter({hasText:'branch-51'}).click();
 await button(dialog,'保存').click();
 await row(page,'已改名学院').filter({hasText:'branch-51'}).waitFor();
 await button(row(page,'已改名学院'),'关联用户').click();
 await row(page,'S-UI-27').waitFor();
 await button(page,'返回上一级').click();

 // The edited account remains visible even after a move across parent
 // branches. The parent page uses relationship counts, not mounted rows.
 await button(page,'清除筛选').click();
 await page.getByLabel('搜索组织',{exact:true}).fill('测试学院51');
 await button(page,'展开组织 测试学院51').click();
 const child=row(page,'已改名学院');
 await child.getByRole('cell').nth(2).getByText('1',{exact:true}).waitFor();
 await button(page,'返回上一级').click();
 await row(page,'测试学院51').waitFor();
 await page.goto(origin+hrefs[2]);
 await button(row(page,'跨页试点班'),'编辑班级').click();
 await button(dialog,'选择授课教师').click();
 await button(dialog,'授课教师下一页').click();
 await dialog.getByRole('checkbox',{name:/测试教师15 /}).check();
 await button(dialog,'已选教师').click();
 await dialog.getByRole('checkbox',{name:/测试教师0 /,checked:true}).waitFor();
 assert.equal(await dialog.getByRole('checkbox',{checked:true}).count(),2);
 await button(dialog,'保存班级').click();
 await row(page,'跨页试点班').filter({hasText:'教师 2 人'}).waitFor();

 await button(row(page,'跨页试点班'),'管理学生').click();
 await ctx.setOffline(true);
 await button(dialog,'学生下一页').click();
 await dialog.getByRole('checkbox',{name:/测试学生15 /}).check();
 await dialog.locator('summary').click();
 await dialog.getByLabel('读取文本文件').setInputFiles({name:'students.csv',mimeType:'text/csv',buffer:Buffer.from('学号,备注\n"UI-551",已确认\nS-UI-51,同一人\nUI-500,已在班级')});
 await button(dialog,'校验名单').click();
 await dialog.getByText('可添加 1 行，需处理 2 行。').waitFor();
 await dialog.getByText(/名单内重复/).waitFor();
 await dialog.getByText('第 4 行 · UI-500 · 已在班级',{exact:true}).waitFor();
 await button(dialog,'加入待保存名单').click();
 await button(dialog,'保存名单').click();
 await row(page,'跨页试点班').filter({hasText:'学生 3 人'}).waitFor();
 assert.ok(prompts.some(v=>v.includes('所属组织不同')));
 await button(row(page,'跨页试点班'),'关联课程').click();
 await button(row(page,'跨页试点课程'),'授课教师').click();
 await dialog.getByRole('checkbox',{name:/测试教师15 /}).check();
 await dialog.getByRole('checkbox',{name:/测试教师0 /}).uncheck();
 await button(dialog,'保存').click();
 await row(page,'跨页试点课程').filter({hasText:'测试教师15'}).waitFor();
 await ctx.setOffline(false);
 await page.reload();
 await find(page,'C-UITEST01');
 await row(page,'C-UITEST01').filter({hasText:'教师 2 人 · 学生 3 人'}).waitFor();
 await button(row(page,'C-UITEST01'),'管理学生').click();
 await button(dialog,'已选学生').click();
 for(const name of ['测试学生0','测试学生15','测试学生51'])await dialog.getByRole('checkbox',{name:new RegExp(name+' '),checked:true}).waitFor();
 await button(dialog,'取消').click();
 await button(row(page,'C-UITEST01'),'关联课程').click();
 await row(page,'跨页试点课程').filter({hasText:'测试教师15'}).waitFor();
 await page.goto(origin+hrefs[0]);
 await find(page,'S-UI-25');
 await row(page,'另一窗口提交').filter({hasText:'branch-51'}).waitFor();
 await row(page,'S-UI-25').getByText('湖北经济学院 / 测试学院51',{exact:true}).waitFor();
 await button(row(page,'S-UI-25'),'详情').click();
 await dialog.getByText('湖北经济学院 / 测试学院51',{exact:true}).waitFor();
 await dialog.getByText('分组教学班0',{exact:true}).waitFor();
 await button(dialog,'关联班级下一页').click();
 await dialog.getByText('分组教学班7',{exact:true}).waitFor();
 assert.equal(await dialog.getByText('未分配',{exact:true}).count(),0);
 await button(dialog,'关闭').first().click();
 await find(page,'T-UI-15');
 await button(row(page,'T-UI-15'),'详情').click();
 await button(dialog,'关联班级下一页').click();
 await button(dialog,'分组教学班7').click();
 await dialog.getByText('分组课程0').waitFor();
 await button(dialog,'关联课程下一页').click();
 await dialog.getByText('分组课程7').waitFor();
 await button(dialog,'关闭').first().click();
 await find(page,'S-UI-27');
 await row(page,'S-UI-27').getByText('湖北经济学院 / 测试学院51 / 已改名学院',{exact:true}).waitFor();
 await button(page,'重置').click();
 const header=page.getByRole('columnheader',{name:'注册时间'});
 const first=page.locator('.dm-table tbody tr').first();
 assert.equal(await header.getAttribute('aria-sort'),'none');
 await button(header,'注册时间').click();
 await first.getByText('测试学生51',{exact:true}).waitFor();
 assert.equal(await header.getAttribute('aria-sort'),'descending');
 await button(page,'下一页').click();
 await first.getByText('测试学生27',{exact:true}).waitFor();
 await button(header,'注册时间').click();
 await first.getByText('测试学生0',{exact:true}).waitFor();
 assert.equal(await header.getAttribute('aria-sort'),'ascending');
 await button(page,'下一页').click();
 await first.getByText('测试学生24',{exact:true}).waitFor();
 await button(page.locator('.dm-manager'),'访客').click();
 await button(header,'注册时间').click();
 assert.equal(await header.getAttribute('aria-sort'),'ascending');
 await button(row(page,'V001'),'详情').click();
 await dialog.getByText('注册时间',{exact:true}).waitFor();
 await button(dialog,'关闭').first().click();
 await button(row(page,'V001'),'停用').click();
 await button(row(page,'V001'),'启用').click();
 await button(row(page,'V001'),'停用').waitFor();
 assert.deepEqual(errors,[]);
 console.log('Directory manager passed cross-page edits, stale drafts, organization links, teacher assignment, offline CSV and restart.');
} catch(e){
 if(page&&!page.isClosed())console.error((await page.locator('body').innerText()).slice(-1000));
 throw e;
} finally{await browser?.close();await server.close()}
