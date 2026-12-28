import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore} from './persisted-store.mjs';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-teaching-edit',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const ctx=await browser.newContext({viewport:{width:1440,height:950}});
 await ctx.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  return url.pathname==='/fixture'?route.fulfill({contentType:'text/html',body:'<!doctype html>'}):route.continue();
 });
 const page=await ctx.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/fixture');
 const seed=legacySeedStore(),stamp='2026-12-28T00:00:00.000Z';
 const p=seed.personal.T001;
 seed.courses[0].courseGroupId='test';
 p.avatars=[{id:991,name:'教学分身',intro:'',identity:'教师',style:'清晰',visibility:'仅自己',knowledgeIds:['kb']}];
 seed.courses[0].courseAvatar={ownerId:'T001',avatarId:991,name:'教学分身',personality:{version:'fixture',identity:'教师',style:'清晰'}};
 p.knowledgeBases=[{id:'kb',name:'教学资料库',intro:'',createdAt:stamp,updatedAt:stamp,entries:[]}];
 p.learningArtifacts=[{id:'lesson-edit',sourceId:'saved',kind:'教学产物',artifactType:'教案',title:'测试完整教案',courseId:1,courseName:seed.courses[0].name,materials:[],createdAt:stamp,content:'原始教案完整正文'}];
 p.generalChats=[{id:'teacher-chat',title:'教师历史',updatedAt:stamp,messages:Array.from({length:40},(_,i)=>({id:'m'+i,role:i%2?'assistant':'user',text:i===39?'最近完整历史回答':i===38?'原问题全文 '+ '问题'.repeat(130):'历史 '+i}))}];
 p.courseTeachingPrompts={'1':['第一条|||教师已编辑第一题','第二条|||教师已编辑第二题','第三条|||教师已编辑第三题']};
 await page.evaluate(({seed,key,session})=>{
  localStorage.setItem(key,JSON.stringify(seed));sessionStorage.setItem(session,'T001');
  sessionStorage.setItem('teacher-free-conversation:T001','teacher-chat');
  sessionStorage.setItem('teacher-workspace-mode:T001','自由模式');
 },{seed,key:STORE_KEY,session:SESSION_KEY});
 const nav=name=>page.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent(name));
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true});
 await nav('学习产物');
 const row=page.locator('.artifact-table tr').filter({hasText:'测试完整教案'});
 await button(row,'查看').click();
 const editor=page.getByRole('textbox',{name:/正文/});
 await editor.waitFor();
 assert.match(await editor.textContent(),/原始教案完整正文/);
 await editor.fill('重新编辑之后的教案正文');
 await button(page.getByRole('dialog',{name:'学习产物详情'}),'保存').click();
 await page.getByText('教学产物已保存。',{exact:true}).waitFor();
 await page.reload();
 await button(row,'查看').click();
 assert.match(await editor.textContent(),/重新编辑之后的教案正文/);
 await button(page.getByRole('dialog',{name:'学习产物详情'}),'关闭产物').click();
 console.log('artifact edited and refreshed');
 await nav('AI学习工作台');
 const workspace=page.locator('.teach-workspace');
 await workspace.locator('.teach-free-chat').getByRole('heading',{name:'自由对话'}).waitFor();
 await workspace.getByText('最近完整历史回答',{exact:true}).waitFor();
 await button(workspace,'上一页').click();
 await workspace.getByText('历史 1',{exact:true}).waitFor();
 await button(workspace,'下一页').click();
 await workspace.getByText('最近完整历史回答',{exact:true}).waitFor();
 const edit=workspace.locator('.market-message').filter({hasText:'最近完整历史回答'});
 await button(edit,'编辑并保存到分身知识库').click();
 await edit.locator('[contenteditable=true]').fill('整理后保存的独立知识正文');
 await button(workspace,'保存到分身知识库').click();
 await page.getByText('整理后的回复已保存到分身知识库，原聊天记录未修改。',{exact:true}).waitFor();
 let saved=await readPersistedStore(page);
 assert.equal(saved.personal.T001.generalChats[0].messages.at(-1).text,'最近完整历史回答');
 assert.match(saved.personal.T001.knowledgeBases[0].entries[0].content,/整理后保存的独立知识正文/);
 console.log('free chat history paged and curated response saved separately');
 await button(workspace,'教学模式').click();
 // Existing drafts must not publish from initialization.
 await page.waitForTimeout(950);
 saved=await readPersistedStore(page);
 assert.equal((saved.personal.T001.learningNotes??[]).filter(n=>n.studentPrompts?.length===3).length,0);
 await button(workspace,'教学工具').click();
 await workspace.getByRole('button',{name:/^AI 教学 一键生成/}).click();
 await button(workspace,'同步到学生端').click();
 await page.getByText('课堂答疑快捷问题已更新到学生端。',{exact:true}).waitFor();
 saved=await readPersistedStore(page);
 const note=saved.personal.T001.learningNotes.find(n=>n.studentPrompts?.length===3);
 assert.ok(note?.publishedForStudents);
 await workspace.getByLabel('学生快捷问题名称 1',{exact:true}).fill('更新第一条');
 await button(workspace,'同步到学生端').click();
 await page.getByText('课堂答疑快捷问题已更新到学生端。',{exact:true}).waitFor();
 const updated=await readPersistedStore(page),publications=updated.personal.T001.learningNotes.filter(n=>n.studentPrompts?.length===3);
 assert.equal(publications.length,1);assert.equal(publications[0].id,note.id);assert.equal(publications[0].studentPrompts[0].label,'更新第一条');
 const published=workspace.locator('.teach-published-material-list article').filter({hasText:'课堂答疑快捷问题'});
 page.once('dialog',d=>d.accept());
 await button(published,'删除').click();
 await page.getByText('已撤回并删除转发资料。',{exact:true}).waitFor();
 await page.reload();await workspace.getByRole('heading',{name:'教学工作台'}).waitFor();
 await page.waitForTimeout(1000);
 saved=await readPersistedStore(page);
 assert.equal((saved.personal.T001.learningNotes??[]).filter(n=>n.studentPrompts?.length===3).length,0);
 assert.ok(saved.personal.T001.courseTeachingPrompts['1'].length===3);
 assert.deepEqual(errors,[]);
 console.log('teacher prompt draft, explicit publish, withdraw and refresh passed');
 // A transaction failure must not be acknowledged as durable success.
 // The same tab keeps a scoped recovery draft, even if the application
 // enters its normal storage-failure recovery screen.
 await nav('学习产物');await button(row,'查看').click();await editor.waitFor();
 await editor.fill('写入中断时保留草稿');
 await page.evaluate(()=>{
  const put=IDBObjectStore.prototype.put,add=IDBObjectStore.prototype.add;
  for(const [name,write] of Object.entries({put,add}))IDBObjectStore.prototype[name]=function(v,k){
   const req=write.call(this,v,k);
   if(k?.[1]===0&&typeof k[2]==='string'&&k[2].includes('lesson-edit')){
    req.addEventListener('success',()=>{window.artifactFault=true;this.transaction.abort()},{once:true});
   }
   return req;
  };
 });
 await button(page.getByRole('dialog',{name:'学习产物详情'}),'保存').click();
 await page.waitForFunction(()=>window.artifactFault);
 await page.waitForTimeout(500);
 const drafts=await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith('teaching-artifact-draft:')).map(k=>JSON.parse(sessionStorage.getItem(k))));
 assert.ok(drafts.some(d=>d.content==='写入中断时保留草稿'));
 assert.equal(await page.getByText('教学产物已保存。',{exact:true}).count(),0);
 console.log('aborted artifact commit retained current-tab draft and no success');
}finally{await browser?.close();await server.close()}