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
 p.courseChats=[{courseId:1,time:1798416000000,q:'为学生端生成三条课堂答疑快捷问题：测试历史',
  a:'生成一|||新问题一\n生成二|||新问题二\n生成三|||新问题三',mode:'课堂答疑',sources:[seed.courses[0].materials[0]],teachingResult:{answer:'生成一|||新问题一\n生成二|||新问题二\n生成三|||新问题三',quizzes:[],citations:[]}}];
 await page.evaluate(({seed,key,session})=>{
  localStorage.setItem(key,JSON.stringify(seed));sessionStorage.setItem(session,'T001');
  sessionStorage.setItem('teacher-free-conversation:T001','teacher-chat');
  sessionStorage.setItem('teacher-workspace-mode:T001','自由模式');
 },{seed,key:STORE_KEY,session:SESSION_KEY});
 const peer=await ctx.newPage();
 await peer.goto(origin+'/fixture');
 await peer.evaluate(session=>sessionStorage.setItem(session,'T001'),SESSION_KEY);
 async function peerWrite(change){
  return peer.evaluate(async change=>{
   const repo=await import('/src/local-persistence.ts'),{store,issue}=await repo.openLocalProject();
   if(issue)throw Error(issue);
   let next;
   if(change.artifact){
    const reader=await import('/src/artifact-reader.ts'),artifacts=await import('/src/learning-artifacts.ts'),user=store.users.find(u=>u.id==='T001');
    const row=store.personal.T001.learningArtifacts.find(a=>a.id==='lesson-edit'),body=await reader.loadArtifactBody(store,user,row);
    next=reader.runWithArtifacts(store,user,[body],s=>artifacts.updateTeachingArtifact(s,user,body.id,{title:body.title,content:change.artifact}));
   }else{
    const p=store.personal.T001;
    next={...store,personal:{...store.personal,T001:{...p,courseTeachingPrompts:{...p.courseTeachingPrompts,[change.course]:change.prompts}}}};
   }
   await repo.persistResourceEdit(next,store);
   return true;
  },change)
 }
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
 await button(row,'查看').click();await editor.waitFor();
 await editor.fill('未失焦的修改内容');
 assert.equal(await editor.evaluate(el=>el===document.activeElement),true);
 await peerWrite({artifact:'另一标签页已持久化的正文'});
 await page.waitForFunction(async()=>{
  const repo=await import('/src/local-persistence.ts'),s=repo.currentProject(),r=s.personal.T001.learningArtifacts.find(a=>a.id==='lesson-edit');
  const reader=await import('/src/artifact-reader.ts'),u=s.users.find(u=>u.id==='T001');
  try{return (await reader.loadArtifactBody(s,u,r)).content==='另一标签页已持久化的正文'}catch{return false}
 });
 await editor.waitFor();assert.match(await editor.textContent(),/未失焦的修改内容/);
 await button(page.getByRole('dialog',{name:'学习产物详情'}),'保存').click();
 await page.getByText('原产物已变化，请保留当前草稿并重新核对后保存。',{exact:true}).waitFor();
 assert.equal((await readPersistedStore(page)).personal.T001.learningArtifacts.find(a=>a.id==='lesson-edit').content,'另一标签页已持久化的正文');
 page.once('dialog',d=>d.accept());await button(page.getByRole('dialog',{name:'学习产物详情'}),'关闭产物').click();
 await nav('AI学习工作台');
 const workspace=page.locator('.teach-workspace');
 await workspace.locator('.teach-free-chat').getByRole('heading',{name:'自由对话'}).waitFor();
 await workspace.getByText('最近完整历史回答',{exact:true}).waitFor();
 await button(workspace,'上一页').click();
 await workspace.getByText('历史 1',{exact:true}).waitFor();
 await button(workspace,'下一页').click();
 await workspace.getByText('最近完整历史回答',{exact:true}).waitFor();
 const edit=workspace.locator('.market-message').filter({hasText:'最近完整历史回答'});
 // Upstream #145 exposes the two independent destinations in each original
 // reply; the knowledge entry opens the same inline editor, not a new chat.
 await button(edit,'保存到个人记忆').waitFor();
 await button(edit,'保存到知识库').click();
 const originalPrompt='原问题全文 '+'问题'.repeat(130);
 const promptEditor=workspace.getByRole('textbox',{name:'编辑原问题'});
 assert.equal(await promptEditor.inputValue(),originalPrompt);
 await promptEditor.fill('教师整理后的独立问题');
 await edit.locator('[contenteditable=true]').fill('整理后保存的独立知识正文');
 // Pause only the next local save transaction, then check that the
 // response editor, history switch and workspace switching are locked.
 await page.evaluate(()=>{
  const request=navigator.locks.request.bind(navigator.locks);
  navigator.locks.request=(name,options,...args)=>{
   if(typeof name==='string'&&name.endsWith(':migration')){
    navigator.locks.request=request;
    window.responsePaused=true;
    return new Promise(resolve=>{window.releaseResponse=()=>resolve(request(name,options,...args))});
   }
   return request(name,options,...args);
  };
 });
 await button(workspace.locator('.general-response-inline-footer'),'保存到知识库').click();
 await page.waitForFunction(()=>window.responsePaused);
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='新对话'&&b.disabled)&&document.querySelector('.general-response-rich-editor')?.getAttribute('contenteditable')==='false');
 assert.equal(await button(workspace,'新对话').isDisabled(),true);
 assert.equal(await button(workspace,'教学模式').isDisabled(),true);
 assert.equal(await workspace.locator('.general-response-rich-editor').getAttribute('contenteditable'),'false');
 assert.equal(await promptEditor.evaluate(el=>el.readOnly),true);
 await page.evaluate(()=>window.releaseResponse());
 await page.getByText('整理后的回复已保存到分身知识库，原聊天记录未修改。',{exact:true}).waitFor();
 let saved=await readPersistedStore(page);
 assert.equal(saved.personal.T001.generalChats[0].messages.at(-1).text,'最近完整历史回答');
 assert.equal(saved.personal.T001.generalChats[0].messages.at(-2).text,originalPrompt);
 assert.match(saved.personal.T001.knowledgeBases[0].entries[0].content,/教师整理后的独立问题/);
 assert.match(saved.personal.T001.knowledgeBases[0].entries[0].content,/整理后保存的独立知识正文/);
 console.log('free chat history paged and curated response saved separately');
 await button(workspace,'教学模式').click();
 // Existing drafts must not publish from initialization.
 await page.waitForTimeout(950);
 saved=await readPersistedStore(page);
 assert.equal((saved.personal.T001.learningNotes??[]).filter(n=>n.studentPrompts?.length===3).length,0);
 await button(workspace,'教学工具').click();
 await workspace.getByRole('button',{name:/^AI 教学 一键生成/}).click();
 // A history-generated set is another draft input, not a concurrent
 // writer. It must be unavailable while a previous publish is pending.
 await page.evaluate(()=>{
  const request=navigator.locks.request.bind(navigator.locks);
  navigator.locks.request=(name,options,...args)=>{
   if(typeof name==='string'&&name.endsWith(':migration')){
    navigator.locks.request=request;window.publishPaused=true;
    return new Promise(resolve=>{window.releasePublish=()=>resolve(request(name,options,...args))});
   }
   return request(name,options,...args);
  }
 });
 await button(workspace,'同步到学生端').click();
 await page.waitForFunction(()=>window.publishPaused);
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='填入右侧三条问题'&&b.disabled));
 assert.equal(await button(workspace,'填入右侧三条问题').isDisabled(),true);
 assert.equal(await workspace.getByLabel('学生快捷问题名称 1',{exact:true}).isDisabled(),true);
 await page.evaluate(()=>window.releasePublish());
 await page.getByText('课堂答疑快捷问题已更新到学生端。',{exact:true}).waitFor();
 saved=await readPersistedStore(page);
 const note=saved.personal.T001.learningNotes.find(n=>n.studentPrompts?.length===3);
 assert.ok(note?.publishedForStudents);
 await peerWrite({course:'3',prompts:['他课一|||独立一','他课二|||独立二','他课三|||独立三']}); await workspace.getByLabel('学生快捷问题名称 1',{exact:true}).fill('更新第一条');
 await button(workspace,'同步到学生端').click();
 await page.getByText('课堂答疑快捷问题已更新到学生端。',{exact:true}).waitFor();
 await page.waitForFunction(async()=>{const repo=await import('/src/local-persistence.ts');return repo.currentProject().personal.T001.learningNotes.some(n=>n.studentPrompts?.[0]?.label==='更新第一条')});
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='同步到学生端'&&!b.disabled));
 const updated=await readPersistedStore(page),publications=updated.personal.T001.learningNotes.filter(n=>n.studentPrompts?.length===3);
 assert.equal(publications.length,1);assert.equal(publications[0].id,note.id);assert.equal(publications[0].studentPrompts[0].label,'更新第一条');
 assert.equal(updated.personal.T001.courseTeachingPrompts['3'][0],'他课一|||独立一');
 // Same-course peer edit wins the durable record; the local editor
 // retains its own conflicting draft instead of overwriting it.
 await page.evaluate(()=>{
  const timeout=window.setTimeout.bind(window);
  window.setTimeout=(fn,delay,...args)=>{
   if(delay===350){window.setTimeout=timeout;window.promptPaused=true;window.releasePrompt=()=>fn(...args);return 12345}
   return timeout(fn,delay,...args)
  }
 });
 await workspace.getByLabel('学生快捷问题名称 1',{exact:true}).fill('同课本窗口待保存');
 await page.waitForFunction(()=>window.promptPaused);
 await peerWrite({course:'1',prompts:['另一窗口|||同课一','第二条|||教师已编辑第二题','第三条|||教师已编辑第三题']});
 await page.evaluate(()=>window.releasePrompt());
 await page.waitForTimeout(700);
 assert.equal(await workspace.getByLabel('学生快捷问题名称 1',{exact:true}).inputValue(),'同课本窗口待保存');
 assert.equal((await readPersistedStore(page)).personal.T001.courseTeachingPrompts['1'][0],'另一窗口|||同课一');
 // Upstream keeps published classroom shortcuts out of the teaching-material drawer.
 // The note owner withdraws the same canonical publication in Learning Notes; check the student surface on both sides.
 assert.equal(await workspace.locator('.teach-published-material-list article').filter({hasText:note.title}).count(),0);
 const learner=await ctx.newPage();await learner.goto(origin+'/fixture');
 await learner.evaluate(session=>sessionStorage.setItem(session,'S001'),SESSION_KEY);
 await learner.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('AI学习工作台'));
 await button(learner,'课堂答疑').click();
 await button(learner,publications[0].studentPrompts[0].label).waitFor();
 await peer.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('学习笔记'));
 const published=peer.locator('article.ln-note').filter({has:peer.getByRole('button',{name:note.title,exact:true})});
 await button(published,'更多操作 '+note.title).click();
 peer.once('dialog',d=>d.accept());
 await button(published,'删除').click();
 await peer.getByText('笔记已删除',{exact:true}).waitFor();
 await published.waitFor({state:'detached'});
 await learner.reload();await button(learner,'课堂答疑').click();
 await button(learner,'解释一个知识点').waitFor();
 assert.equal(await button(learner,publications[0].studentPrompts[0].label).count(),0,'the withdrawn prompt is no longer shown to its student');
 await page.reload();await workspace.getByRole('heading',{name:'教学工作台'}).waitFor();
 await page.waitForTimeout(1000);
 saved=await readPersistedStore(page);
 assert.equal((saved.personal.T001.learningNotes??[]).filter(n=>n.studentPrompts?.length===3).length,0);
 assert.equal(saved.personal.T001.courseTeachingPrompts['1'][0],'另一窗口|||同课一');
 assert.equal(saved.personal.T001.courseTeachingPrompts['3'][0],'他课一|||独立一');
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