import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {pagePath} from '../src/semantic-paths.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore} from './persisted-store.mjs';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-chat-records',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();browser=await chromium.launch();
 const context=await browser.newContext();
 const errors=[];
 await context.route('**/*',r=>r.request().url()===origin+'/test'?
  r.fulfill({contentType:'text/html',body:'<!doctype html><title>chats</title>'}):
  r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 async function tab(){
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/test');
  await page.evaluate(async({key,account})=>{
   Object.assign(window,{key,account,reads:[],repo:await import('/src/local-persistence.ts'),
    api:await import('/src/search-index.ts'),chat:await import('/src/chat-records.ts')});
   for(const op of ['get','getAll']){
    const original=IDBObjectStore.prototype[op];
    IDBObjectStore.prototype[op]=function(...args){
     const req=original.apply(this,args);
     req.addEventListener('success',()=>{
      for(const row of op==='getAll'?req.result:[req.result])if(row?.key?.startsWith('chat-'))reads.push(row.key);
     });
     return req;
    };
   }
   window.openAs=async(id='S001')=>{
    sessionStorage.setItem(account,id);reads.length=0;
    const {store,issue}=await repo.openLocalProject();
    if(issue)throw Error('open '+issue);
    return store;
   };
   window.find=async(term,owner='S001',kind='general',s=repo.currentProject())=>[...await api.searchChats(s,kind,owner,term)];
   window.append=(id,text)=>{
    const s=repo.currentProject(),p=s.personal.S001;
    const generalChats=p.generalChats.map(c=>c.id!==id?c:{...c,messages:[...c.messages,{id:text,role:'user',text}]});
    repo.saveProject({...s,personal:{...s.personal,S001:{...p,generalChats}}});
   };
   window.accepted=async promise=>promise.then(()=>true,()=>false);
  },{key:STORE_KEY,account:SESSION_KEY});
  return page;
 }
 const a=await tab();
 const first=await a.evaluate(async s=>{
  const item=(id,length,title)=>({id,title,updatedAt:'2026-12-26T00:00:00Z',messages:Array.from({length},(_,n)=>({
   id:id+n,role:n%2?'assistant':'user',text:n===19?'曾经的答案Ω甲':title+'-'+n}))});
  s.personal.S001.generalChats=[item('a',1200,'历史会话甲'),item('b',4,'历史会话乙')];
  s.personal.T001.generalChats=[item('a',100,'私密乙方')];
  s.visitorAccounts=[{id:'v',name:'体验者',points:0,ledger:[]}];
  s.marketConversations=[{id:'a',principalId:'visitor:v',agentKey:'service:v:1',updatedAt:'2026-12-27T00:00:00Z',
   messages:[{id:'v1',role:'用户',text:'访客第一条'},{id:'v2',role:'分身',text:'访客答复'},{id:'v3',role:'用户',text:'访客第三条'}]}];
  localStorage.setItem(key,JSON.stringify(s));
  const view=await openAs();
  window.raw=localStorage.getItem(key);
  return [chat.chatProjection(view.personal.S001.generalChats[0]).count,view.personal.S001.generalChats[0].messages.length,
   !!view.personal.T001.generalChats,!!view.marketConversations,/generalChats|marketConversations|courseChats|agentChats|曾经的答案/.test(raw),
   reads.filter(k=>k.startsWith('chat-body:')).length];
 },legacySeedStore());
 assert.deepEqual(first,[1200,1,false,false,false,0]);
 assert.deepEqual(await a.evaluate(async()=>{
  reads.length=0;
  const result=await find('答案ω甲');
  return [result,reads.filter(k=>k.startsWith('chat-body:')).length,await accepted(find('私密','T001'))];
 }),[['a'],1,false]);
 // Sign-out revokes the browser identity immediately. Account remounting
 // and aborting a model request can finish later, in either order.
 assert.deepEqual(await a.evaluate(async()=>{
  const mounted=repo.currentProject(),p=mounted.personal.S001;
  const [c,...others]=p.generalChats;
  const late={...c,messages:[...c.messages,{id:'late',role:'assistant',text:'迟到校园回答'}]};
  const next={...mounted,personal:{...mounted.personal,S001:{...p,generalChats:[late,...others]}}};
  sessionStorage.removeItem(account);
  const read=await accepted(find('答案','S001','general',mounted));
  const write=await accepted(repo.persistPrivateTurn(next,mounted));
  sessionStorage.setItem(account,'S001');
  return [read,write,repo.currentProject()===mounted,await find('迟到校园回答')];
 }),[false,false,true,[]]);
 assert.deepEqual(await a.evaluate(async()=>{
  const stale=repo.currentProject();
  sessionStorage.setItem(account,'T001');
  const other=await repo.selectProjectAccount('T001');
  return [!!other.personal.S001.generalChats,await find('私密乙方','T001'),await accepted(find('答案','S001','general',stale))];
 }),[false,['a'],false]);
 assert.deepEqual(await a.evaluate(async()=>{
  sessionStorage.removeItem(account);
  sessionStorage.setItem('digital-avatar-visitor','v');
  const view=await repo.selectProjectAccount(null);
  const matches=await find('访客答复','visitor:v','market');
  const [c]=view.marketConversations;
  const next={...view,marketConversations:[{...c,messages:[...c.messages,{id:'late',role:'分身',text:'迟到访客回答'}]}]};
  sessionStorage.removeItem('digital-avatar-visitor');
  const read=await accepted(find('访客','visitor:v','market',view));
  const write=await accepted(repo.persistPrivateTurn(next,view));
  const unchanged=repo.currentProject()===view;
  await repo.selectProjectVisitor();
  return [view.marketConversations[0].principalId,matches,read,write,unchanged,await accepted(find('访客','visitor:v','market'))];
 }),['visitor:v',['a'],false,false,true,false]);
 const b=await tab();
 await Promise.all([a,b].map(p=>p.evaluate(async()=>{await openAs()})));
 await context.setOffline(true);
 const write=(p,id,text)=>p.evaluate(async([id,text])=>{
  append(id,text);return accepted(repo.flushLearningWrites());
 },[id,text]);
 assert.deepEqual(await Promise.all([write(a,'a','并发甲'),write(b,'b','并发乙')]),[true,true]);
 await Promise.all([a,b].map(p=>p.evaluate(async()=>{await openAs()})));
 const race=await Promise.all([write(a,'a','争用甲'),write(b,'a','争用乙')]);
 assert.equal(race.filter(Boolean).length,1);
 assert.deepEqual(await a.evaluate(async()=>{
  await openAs();append('b','连续一');append('b','连续二');
  await repo.flushLearningWrites();
  return [await find('连续二'),await find('并发甲'),await find('并发乙'),raw===localStorage.getItem(key)];
 }),[['b'],['a'],['b'],true]);
 assert.deepEqual(await a.evaluate(async()=>{
  const update=async fn=>{
   const s=repo.currentProject(),p=s.personal.S001;
   await repo.persistPrivateTurn({...s,personal:{...s.personal,S001:{...p,generalChats:fn(p.generalChats)}}},s);
  };
  await update(chats=>[{id:'temp',title:'临时标题',updatedAt:new Date().toISOString(),
   messages:[{id:'note',role:'user',text:'仅用于清理索引'}]},...chats]);
  const inserted=await find('临时标题');
  await update(([c,...others])=>[{...c,title:'新标题'},...others]);
  const retired=await find('临时标题'),renamed=await find('新标题'),message=await find('清理索引');
  await update(chats=>chats.filter(c=>c.id!=='temp'));
  return [inserted,retired,renamed,message,await find('清理索引'),await find('新标题'),raw===localStorage.getItem(key)];
 }),[['temp'],[],['temp'],['temp'],[],[],true]);
 await context.setOffline(false);
 const restored=await readPersistedStore(a);
 const long=restored.personal.S001.generalChats.find(c=>c.id==='a');
 const short=restored.personal.S001.generalChats.find(c=>c.id==='b');
 assert.equal(long.messages.length,1202);
 assert.equal(long.messages.at(-1).text,race[0]?'争用甲':'争用乙');
 assert.deepEqual(short.messages.slice(-3).map(m=>m.text),['并发乙','连续一','连续二']);
 assert.equal(restored.personal.T001.generalChats[0].messages.length,100);
 assert.equal(restored.marketConversations[0].messages.length,3);
 await b.close();
 await a.goto(origin+pagePath('学生端','学习驾驶仓'));
 const workspace=a.locator('.conversation-home'),log=workspace.getByRole('log');
 await workspace.waitFor().catch(async e=>{throw Error(e.message+' '+JSON.stringify({url:a.url(),errors,body:(await a.locator('body').innerText()).slice(0,400)}))});
 await workspace.getByRole('button',{name:/历史会话甲/}).first().click();
 await log.getByText(long.messages.at(-1).text,{exact:true}).waitFor();
 assert.equal(await log.locator('.market-message').count(),32);
 await log.getByRole('button',{name:'上一页'}).click();
 await log.getByText('历史会话甲-1169',{exact:true}).waitFor();
 assert.equal(await log.locator('.market-message').count(),32);
 await workspace.getByLabel('搜索会话',{exact:true}).fill('答案Ω甲');
 await workspace.getByRole('button',{name:/历史会话甲/}).first().waitFor();
 assert.equal(await workspace.getByRole('button',{name:/历史会话乙/}).count(),0);
 assert.deepEqual(errors,[]);
 console.log('Private chat migration, account boundaries, indexed search, offline recovery, concurrent edits and bounded history passed');
}finally{await browser?.close();await server.close()}
