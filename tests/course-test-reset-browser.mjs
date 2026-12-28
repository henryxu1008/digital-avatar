import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import getPort from 'get-port';
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {readPersistedStore} from './persisted-store.mjs';
import {STORE_KEY,initialStore} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-course-reset',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});const page=await browser.newPage();
 const button=name=>page.getByRole('button',{name,exact:true});
 const seed=initialStore();
 seed.personal.S001.courseChats=[{courseId:1,q:'test',a:'answer',time:1,sources:[],mode:'课堂答疑'}];
 seed.quizAttempts=[{id:'q-attempt',studentId:'S001',courseId:1,questionId:'q',version:1,point:'章',question:'测试',
  options:['a','b'],selected:0,correct:0,explanation:'解析',createdAt:'2026-12-03T00:00:00.000Z'}];
 await page.addInitScript(({key,seed})=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(seed))},{key:STORE_KEY,seed});
 await page.goto(origin);await button('管理端').click();await button('校园账号').click();
 await page.getByLabel('校园账号',{exact:true}).fill('A001');
 await page.getByPlaceholder('请输入密码').fill('Admin@2026');await button('登录').click();
 await button('系统运维').click();await button('备份与恢复').click();await button('测试数据重置').click();
 await page.getByRole('heading',{name:'课程测试数据'}).waitFor();
 const read=()=>readPersistedStore(page);
 const before=await read();assert.ok(before.courses.length>0);
 const metric=label=>page.locator('.course-reset-panel .metric').filter({hasText:label}).locator('strong').innerText();
 assert.equal(await metric('课程对话'),'1');
 assert.match(await metric('题库 / 作答'),/ \/ 1$/);
 const download=page.waitForEvent('download');
 await button('导出 JSON 快照').click();
 const file=await download,path=await file.path();
 assert.equal(file.suggestedFilename(),'digital-avatar-before-course-reset.json');
 assert.equal(JSON.parse(await readFile(path,'utf8')).format,'digital-avatar-v4');
 await button('重置课程数据').click();assert.equal(await button('确认重置').isDisabled(),true);
 await button('取消').click();assert.equal((await read()).courses.length,before.courses.length);
 await button('重置课程数据').click();await page.getByLabel('输入重置课程确认').fill('重置课程');await button('确认重置').click();
 await page.getByText('课程测试数据已重置。',{exact:true}).waitFor();
 await page.reload();const after=await read();assert.equal(after.courses.length,0);
 assert.equal(after.personal.S001.courseChats.length,0);
 assert.equal(after.quizAttempts.length,0);
 assert.deepEqual(after.users,before.users);assert.deepEqual(after.orgs,before.orgs);assert.deepEqual(after.classes,before.classes);
 assert.deepEqual(after.personal.S001.ledger,before.personal.S001.ledger);
 // Use a clean profile so the download cannot rely on the original database.
 const fresh=await browser.newPage();
 await fresh.addInitScript(key=>{if(!localStorage.getItem(key))localStorage.setItem(key,'{broken')},STORE_KEY);
 await fresh.goto(origin);
 const banner=fresh.getByRole('alert').filter({hasText:'数据无法读取'});
 fresh.once('dialog',dialog=>dialog.accept());
 await banner.locator('input[type=file]').setInputFiles(path);
 await banner.waitFor({state:'hidden'});
 const recovered=await readPersistedStore(fresh);
 assert.deepEqual(recovered.courses,before.courses);
 assert.deepEqual(recovered.users,before.users);
 assert.deepEqual(recovered.personal.S001.ledger,before.personal.S001.ledger);
 console.log('课程重置浏览器测试通过');
}finally{await browser?.close();await server.close()}
