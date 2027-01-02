import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-note-memory',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||(process.platform==='win32'?'msedge':undefined)});
 const context=await browser.newContext({viewport:{width:1440,height:900}});
 const errors=[];
 context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 await context.route('**/*',r=>r.request().url()===origin+'/test'?
  r.fulfill({contentType:'text/html',body:'<!doctype html><title>notes</title>'}):
  r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 async function tab(){
  const p=await context.newPage();
  await p.goto(origin+'/test');
  await p.evaluate(async({key,account})=>{
   Object.assign(window,{key,account,reads:[],repo:await import('/src/local-persistence.ts'),
    move:await import('/src/resource-reader.ts'),notes:await import('/src/learning-notes.ts'),
    noteReader:await import('/src/note-reader.ts'),memory:await import('/src/avatar-memory.ts'),
    memoryReader:await import('/src/memory-reader.ts')});
   const raw=IDBObjectStore.prototype.get;
   IDBObjectStore.prototype.get=function(k){
    if(Array.isArray(k)&&k[1]===0&&/^doc-(note|memory):/.test(k[2]))reads.push(k[2]);
    return raw.call(this,k);
   };
   window.openAs=async(id='S001')=>{
    sessionStorage.setItem(account,id);reads.length=0;
    const result=await repo.openLocalProject();
    if(result.issue)throw Error('open '+result.issue);
    return result.store;
   };
   window.actor=(s,id='S001')=>s.users.find(u=>u.id===id);
   window.accepts=async f=>{try{await f();return true}catch{return false}};
   window.find=async(kind,q,s=repo.currentProject())=>[...await move.searchResourceIds(s,s.personal.S001[kind],q)];
  },{key:STORE_KEY,account:SESSION_KEY});
  return p;
 }
 const a=await tab();
 const first=await a.evaluate(async s=>{
  const now='2026-12-28T01:00:00Z',p=s.personal.S001;
  const rows=(n,build)=>Array.from({length:n},(_,i)=>({id:String(i),createdAt:now,updatedAt:now,...build(i)}));
  p.notes=[];
  p.learningNotes=rows(850,i=>({title:'测试笔记 '+i,content:'原始笔记'.repeat(125)+(i===849?'尾页Ω九':'普通'),origin:'手工记录'}));
  const turn={q:'历史问题',a:'历史长回答',reusable:true};
  p.agentChats={helper:[turn]};
  Object.assign(p.learningNotes[849],{agentSnapshot:{agentId:'helper',index:0,...turn},origin:'分身对话'});
  p.memorySettings={enabled:true,disabledAvatarIds:[]};
  p.memories=rows(320,i=>({title:'记忆标题 '+i,content:'学生偏好'.repeat(30)+(i===319?'限定词ψ':'普通'),enabled:true,scope:'用户级'}));
  // The point is the complete learning fact. Both the current and legacy
  // shapes must be redacted in the governance list, including after edits.
  for(const legacy of [false,true]){
   const point=legacy?'旧归因甲':'新归因乙';
   p.memories.push({id:legacy?'legacy-point':'point',title:'待巩固知识点',scope:'分身级',
    source:'学习记录',sourceRef:'course:1:work:'+(legacy?'54':'55'),courseId:1,
    ...(!legacy&&{learningPoint:point}),content:'需复习：'+point,enabled:true,createdAt:now,updatedAt:now});
  }
  s.personal.T001.learningNotes=rows(1,()=>({title:'独立乙',content:'乙个人资料',origin:'手工记录'}));
  localStorage.setItem(key,JSON.stringify(s));
  await openAs();
  const current=await openAs(),mine=current.personal.S001;
  return [mine.learningNotes.filter(n=>/^测试笔记 /.test(n.title)).length,mine.memories.filter(m=>/^记忆标题 /.test(m.title)).length,
   mine.learningNotes.some(n=>n.content||n.agentSnapshot?.a),mine.memories.some(m=>m.content),
   !!current.personal.T001.learningNotes?.length,/尾页Ω九|限定词ψ|独立乙|原始笔记|历史长回答/.test(localStorage.getItem(key)),reads.length];
 },legacySeedStore());
 assert.deepEqual(first,[850,320,false,false,false,false,0]);
 assert.deepEqual(await a.evaluate(async()=>{
  const s=repo.currentProject(),user=actor(s);
  reads.length=0;
  const found=await find('learningNotes','尾页ω九'),hits=reads.length;
  const note=s.personal.S001.learningNotes.find(n=>n.id==='849');
  const detail=await noteReader.loadNoteBody(s,user,note);
  const temp=await memoryReader.withTestMemories(s,user,101,'限定词ψ');
  const recall=memory.recallMemory(temp,user,101,'限定词ψ');
  const entry={ownerId:user.id,avatarId:101,products:[]};
  const own=await memoryReader.marketMemory(s,user.id,entry);
  const other=await memoryReader.marketMemory(s,'T001',entry);
  return [found,hits,detail.agentSnapshot.a,notes.noteSourceAllowed(s,user,note),recall.map(m=>m.id),own.length,own.every(m=>!!m.content),other.length];
 }),[['849'],1,'历史长回答',true,['319'],3,true,0]);
 // A previously rendered editor cannot read or write after the tab switches accounts.
 assert.deepEqual(await a.evaluate(async()=>{
  const old=repo.currentProject(),u=actor(old),n=old.personal.S001.learningNotes.find(n=>n.id==='849');
  const detail=await noteReader.loadNoteBody(old,u,n);
  sessionStorage.setItem(account,'T001');
  const s=await repo.selectProjectAccount('T001');
  return [!!s.personal.S001.memories?.length,!!s.personal.S001.learningNotes?.length,
   await accepts(()=>noteReader.loadNoteBody(old,u,n)),await accepts(()=>noteReader.runWithNotes(old,u,[detail],v=>v)),
   await accepts(()=>find('memories','限定词ψ',old))];
 }),[false,false,false,false,false]);
 const b=await tab();
 const open=()=>Promise.all([a,b].map(p=>p.evaluate(async()=>{await openAs()})));
 await open();
 await context.setOffline(true);
 const change=(p,id,content)=>p.evaluate(async({id,content})=>accepts(async()=>{
  const s=repo.currentProject(),user=actor(s),summary=s.personal.S001.learningNotes.find(n=>n.id===id);
  const n=await noteReader.loadNoteBody(s,user,summary);
  const next=noteReader.runWithNotes(s,user,[n],temp=>notes.saveLearningNote(temp,user,{id,title:n.title,content}));
  if(next===s)throw Error('edit refused');
  repo.saveProject(next);
  await repo.flushLearningWrites();
 }),{id,content});
 assert.deepEqual(await Promise.all([change(a,'849','修订笔记κ'),change(b,'848','另一页τ')]),[true,true]);
 await open();
 const race=await Promise.all([change(a,'847','甲方提交'),change(b,'847','乙方提交')]);
 assert.equal(race.filter(Boolean).length,1);
 await context.setOffline(false);
 assert.deepEqual(await a.evaluate(async()=>{
  const s=await openAs(),u=actor(s),summary=s.personal.S001.learningNotes.find(n=>n.id==='849');
  const value=await noteReader.loadNoteBody(s,u,summary);
  return [await find('learningNotes','修订笔记κ'),await find('learningNotes','尾页Ω九'),await find('learningNotes','另一页τ'),
   value.agentSnapshot.a,await find('learningNotes','方提交')];
 }),[['849'],[],['848'],'历史长回答',['847']]);
 assert.deepEqual(await b.evaluate(async()=>{
  const s=await openAs('A001'),m=memory.memoryGovernanceRows(s,actor(s,'A001'),'S001').find(m=>m.id==='319');
  return [!!m,!!m.content,!!m.__learningRef?.preview,await accepts(()=>move.readResource(s,m))];
 }),[true,false,false,false]);

 for(const [id,point] of [['legacy-point','旧归因甲'],['point','新归因乙']]){
  const result=await b.evaluate(async id=>{
   const s=repo.currentProject(),admin=actor(s,'A001');
   const lookup=()=>memory.memoryGovernanceRows(repo.currentProject(),admin,'S001').find(m=>m.id===id);
   const privateRow=()=>!JSON.stringify(lookup()).includes('归因')&&!lookup().learningPoint;
   const hidden=privateRow(),unapproved=await accepts(()=>move.readResource(s,lookup()));
   const {readChanges}=await import('/src/learning-database.ts');
   const {space}=repo.historyContext(s);
   const refs=async()=>(await readChanges(space,['doc-refs:["S001"]'])).entries[0].value;
   const oldCounts=await refs();
   repo.saveProject(memory.governMemory(s,admin,'S001',id,'view','核对学习记录'));
   await repo.flushLearningWrites();
   const full=await move.readResource(repo.currentProject(),lookup());
   const patch={title:full.title,content:'已更正的学习提示'};
   repo.saveProject(memory.governMemory(repo.currentProject(),admin,'S001',id,'edit','核对学习记录',patch));
   await repo.flushLearningWrites();
   // Editing the content without moving it cannot decrement or erase
   // any of this student's course references.
   const counts=await refs();
   if(!Object.keys(oldCounts).length||JSON.stringify(counts)!==JSON.stringify(oldCounts))throw Error('course references changed');
   return [hidden,unapproved,full.learningPoint,full.content,privateRow()];
  },id);
  assert.deepEqual(result,[true,false,point,'需复习：'+point,true]);
  assert.deepEqual(await a.evaluate(async id=>{
   const s=await openAs(),m=s.personal.S001.memories.find(m=>m.id===id);
   const item=await move.readResource(s,m);
   return [m.learningPoint,item.learningPoint,item.content,item.sourceRef];
  },id),[point,point,'已更正的学习提示','course:1:work:'+(id==='legacy-point'?'54':'55')]);
 }

 // Exercise the actual editor and the audited management dialog.
 await a.goto(origin+'/#/学生端/学习笔记');
 await a.getByLabel('搜索笔记').fill('修订笔记κ');
 await a.getByRole('button',{name:'测试笔记 849',exact:true}).click();
 const detail=a.getByRole('dialog',{name:'笔记详情'});
 await detail.getByText('修订笔记κ',{exact:true}).waitFor();
 await detail.getByRole('button',{name:'查看原始回答'}).click();
 await detail.getByText('历史长回答',{exact:true}).waitFor();
 await detail.getByRole('button',{name:'编辑笔记'}).click();
 const editor=a.getByRole('dialog',{name:'编辑学习笔记'});
 assert.equal(await editor.getByLabel('笔记内容').inputValue(),'修订笔记κ');
 await editor.getByLabel('笔记内容').fill('学生改稿ρ');
 await editor.getByRole('button',{name:'保存笔记'}).click();
 await detail.getByText('学生改稿ρ',{exact:true}).waitFor();
 await b.goto(origin+'/#/管理端/记忆治理');
 await b.getByLabel('治理学生').selectOption('S001');
 await b.getByLabel('搜索治理记录').fill('记忆标题 319');
 const row=b.getByRole('row').filter({hasText:'记忆标题 319'});
 await row.getByRole('button',{name:'查看'}).click();
 const review=b.getByRole('dialog',{name:'授权记忆治理'});
 assert.equal(await review.getByRole('button',{name:'确认',exact:true}).isDisabled(),true);
 await review.getByLabel('治理原因').fill('学生授权核对');
 await review.getByRole('button',{name:'确认',exact:true}).click();
 const governed=b.getByRole('dialog',{name:'记忆治理详情'});
 assert.match(await governed.getByLabel('内容').inputValue(),/限定词ψ$/);
 await governed.getByLabel('内容').fill('治理后专用事实Δ');
 await governed.getByRole('button',{name:'保存更正'}).click();
 await governed.waitFor({state:'hidden'});
 await a.goto(origin+'/#/学生端/记忆管理');
 await a.getByLabel('搜索记忆').fill('治理后专用事实δ');
 await a.getByRole('row').filter({hasText:'治理后专用事实Δ'}).waitFor();
 // The current upstream interaction list and the existing private record
 // workspace coexist; governance must become visible to the actual owner,
 // not be converted to a new interaction record or displayed to visitors.
 await a.getByRole('heading',{name:'分身互动记忆',exact:true}).waitFor();
 const records=a.locator('.memory-records');
 await records.getByRole('heading',{name:'个人记忆记录',exact:true}).waitFor();
 const saved=records.getByRole('row').filter({hasText:'治理后专用事实Δ'});
 await saved.getByRole('button',{name:'编辑',exact:true}).click();
 const ownEditor=a.getByRole('dialog',{name:'编辑记忆'});
 assert.equal(await ownEditor.getByLabel('记忆内容').inputValue(),'治理后专用事实Δ');
 await ownEditor.getByLabel('记忆内容').fill('个人更正ε');
 await ownEditor.getByRole('button',{name:'保存',exact:true}).click();
 await ownEditor.waitFor({state:'hidden'});
 await records.getByLabel('搜索记忆').fill('个人更正ε');
 const mine=records.getByRole('row').filter({hasText:'个人更正ε'});
 await mine.getByRole('button',{name:'删除',exact:true}).click();
 const remove=a.getByRole('dialog',{name:'删除记忆',exact:true});
 await remove.getByRole('button',{name:'取消',exact:true}).click();
 await mine.waitFor();
 await mine.getByRole('button',{name:'删除',exact:true}).click();
 await remove.getByRole('button',{name:'确认删除',exact:true}).click();
 await remove.waitFor({state:'hidden'});
 await records.getByText('暂无符合条件的记忆记录',{exact:true}).waitFor();
 await a.reload();
 await records.getByLabel('搜索记忆').fill('学生偏好');
 await records.locator('tbody tr').nth(9).waitFor();
 assert.equal(await records.locator('tbody tr').count(),10);
 const page1=await records.locator('tbody tr b').allTextContents();
 await records.getByRole('button',{name:'下一页',exact:true}).click();
 await a.waitForFunction(first=>{const rows=[...document.querySelectorAll('.memory-records tbody tr b')].map(e=>e.textContent);return rows.length===10&&JSON.stringify(rows)!==JSON.stringify(first)},page1);
 assert.notDeepEqual(await records.locator('tbody tr b').allTextContents(),page1);
 await records.getByRole('button',{name:'上一页',exact:true}).click();
 await a.waitForFunction(first=>JSON.stringify([...document.querySelectorAll('.memory-records tbody tr b')].map(e=>e.textContent))===JSON.stringify(first),page1);
 assert.deepEqual(await records.locator('tbody tr b').allTextContents(),page1);
 await records.getByLabel('搜索记忆').fill('个人更正ε');
 await records.getByText('暂无符合条件的记忆记录',{exact:true}).waitFor();

 assert.deepEqual(errors,[]);
 console.log('Notes and memories: scoped lazy bodies, indexed search, offline edits, concurrent writers, snapshots, recall and governance passed.');
}finally{await browser?.close();await server.close()}
