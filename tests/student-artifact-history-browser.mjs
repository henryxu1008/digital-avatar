// Display/compatibility regression only. The campus API, ownership and ledger gates
// are exercised independently in the school integration suites.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';

function archiveSeed(){
 const s=legacySeedStore();
 const artifact=(id,kind,title,content)=>({id,sourceId:id,kind,title,content,materials:[],createdAt:'2026-12-30T00:00:00.000Z'});
 const own=s.personal.S001;
 own.learningArtifacts=[
  artifact('original-card','知识卡片与学习笔记','复习：知识卡片与学习笔记','历史知识卡正文'),
  artifact('original-note','学习笔记快照','早期个人笔记','笔记内容保留'),
  artifact('original-report','自测报告','早期自测报告','报告内容保留')
 ];
 s.personal.S002.learningArtifacts=[artifact('other','知识卡片与学习笔记','另一位同学的私有卡片','不可见')];
 return s;
}

test('student artifact list preserves the old stored kind, separates archive records and opens old detail, desktop and phone', {timeout:200000},async t=>{
 const server=await startDemoServer('student-artifact-history');
 t.after(()=>server.close());
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
 t.after(()=>browser.close());
 for(const width of [1440,390]){
  const ctx=await browser.newContext({viewport:{width,height:844}}), page=await ctx.newPage();
  try{
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(key=>sessionStorage.setItem(key,'S001'),SESSION_KEY);
   const ready=page.getByRole('heading',{name:'学习产物',exact:true});
   await openDemoPage(page,server.origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习产物'),ready,{key:STORE_KEY,store:archiveSeed()});
   const root=page.locator('.artifact-table').first();
   await root.getByText('复习：知识卡片',{exact:true}).waitFor();
   assert.equal(await root.getByText('早期个人笔记').count(),0);
   assert.equal(await root.getByText('另一位同学的私有卡片').count(),0);
   assert.equal(await page.getByLabel('成果来源',{exact:true}).count(),0);
   await page.getByRole('button',{name:'查看历史笔记、报告及其他成果'}).click();
   await root.getByText('早期自测报告',{exact:true}).waitFor();
   await root.getByRole('row').filter({hasText:'早期个人笔记'}).getByRole('button',{name:'查看',exact:true}).click();
   const dialog=page.getByRole('dialog',{name:'学习产物详情'});await dialog.getByText('笔记内容保留',{exact:true}).waitFor();
   await dialog.getByRole('button',{name:'关闭产物'}).click();
   await page.getByRole('button',{name:'返回 Studio 成果'}).click();
   await root.getByText('复习：知识卡片',{exact:true}).waitFor();
   assert.deepEqual(errors,[]);
  }finally{await ctx.close()}
 }
});
