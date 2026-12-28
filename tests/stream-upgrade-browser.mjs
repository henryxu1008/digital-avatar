import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {migrateStoredData,STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore} from './persisted-store.mjs';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-stream-upgrade',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();browser=await chromium.launch();
 const context=await browser.newContext();
 await context.route('**/*',route=>route.request().url()===origin+'/test'?
  route.fulfill({contentType:'text/html',body:'<!doctype html><title>offline migration</title>'}):
  route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 async function tab(){
  const p=await context.newPage();
  await p.goto(origin+'/test');
  await p.evaluate(async({key,account})=>{
   sessionStorage.setItem(account,'S001');
   Object.assign(window,{key,account,repo:await import('/src/local-persistence.ts'),db:await import('/src/learning-database.ts'),
    historyDB:await import('/src/history-storage.ts'),search:await import('/src/search-index.ts'),
    accountAPI:await import('/src/account-history.ts'),idb:await import('/node_modules/idb-keyval/dist/index.js')});
   window.root=()=>JSON.parse(localStorage.getItem(key));
   window.head=space=>historyDB.useTable('readonly',t=>idb.promisifyRequest(t.get([space])));
   window.failAt=match=>{
    for(const op of ['add','put']){
     const original=IDBObjectStore.prototype[op];
     IDBObjectStore.prototype[op]=function(value,k){
      const req=original.call(this,value,k);
      if(match(k)&&!window.stopped){
       window.stopped=true;
       req.addEventListener('success',()=>this.transaction.abort());
      }
      return req;
     };
    }
   };
  },{key:STORE_KEY,account:SESSION_KEY});
  return p;
 }
 const a=await tab(),b=await tab();
 // Seed a physical v3 catalog, including references, an unsettled mixed
 // journal, shared chat content and a duplicate settlement guard.
 await a.evaluate(async s=>{
  const records=await import('/src/learning-records.ts'),accounts=await import('/src/account-records.ts');
  const {summarize}=await import('/src/learning-summary.ts');
  const space='source-generation',owner='S001',p=s.personal[owner];
  s.audits=[{id:'legacy-v3',actorId:'A001',action:'旧版操作记录',time:'2025-12-31T00:00:00Z'}];
  p.demoArtifactsSeeded=true;p.studioTasks=[];
  p.learningArtifacts=Array.from({length:300},(_,i)=>({id:'note-'+i,kind:'学习笔记快照',title:'标题',content:'正文'.repeat(200)+(i===286?'尾页验证':'')}));
  p.ledger=Array.from({length:300},(_,i)=>({id:900-i,amount:1,reason:i===289?'唯一账务标识':'普通',...(i===0?{voiceRequestId:'paid'}:{})}));
  p.generalChats=[{id:'old',title:'历史',messages:[{id:'m1',role:'user',text:'独立正文'}]}];
  s.visitorAccounts=[{id:'v',name:'访客',points:9,ledger:[{amount:-1,orderId:'order',time:'2025-12-31'}]}];
  s.serviceUsage=[{id:'order',buyerId:'visitor:v',ownerId:'T001',productId:'product',productName:'商品',sessionId:'old',time:'2025-12-31',points:1}];
  s.mediaUsage=[{id:'video-1',userId:owner,modelName:'历史视频',points:2,time:'2026-01-01'}];
  await historyDB.useTable('readwrite',async table=>{
   const done=idb.promisifyRequest(table.transaction);
   table.add({sequence:9,last:'v3',layout:3},[space]);
   for(const {key,value,history} of accounts.accountChanges(null,s,new Map(),true)){
    if(key.startsWith('dir-'))continue;
    if(history)await historyDB.writeHistory(table,space,0,history,true);
    const projection=summarize(space,key,space,value);
    table.add({key,tag:space,value:projection},[space,key]);
    if(projection!==value)table.add({key,tag:space,value},[space,0,key]);
   }
   // v3 did not yet have the secondary search postings.
   table.delete(IDBKeyRange.bound([space,3],[space,3,[]]));
   await done;
  });
  const cold=records.project(s);delete cold.quizAttempts;
  const pending=[{id:'in-flight',items:[{key:'wallet:["S001"]',expected:space,value:70}]}];
  localStorage.setItem(key,JSON.stringify({...cold,__learning:{version:3,space,pending}}));
 },migrateStoredData(legacySeedStore()));
 await context.setOffline(true);
 const failed=await a.evaluate(async()=>{
  const original=localStorage.getItem(key);
  failAt(k=>k[1]===1&&k[2]==='ledger');
  const attempt=await repo.openLocalProject();
  return [!!attempt.issue,stopped,original===localStorage.getItem(key),(await head('source-generation')).sequence];
 });
 assert.deepEqual(failed,[true,true,true,9]);
 // Simulate a tab terminated after IDB commit and before the pointer write.
 await a.evaluate(async()=>{
  const data=root(),old=data.__learning;delete data.__learning;
  await db.upgradeAccounts(old.space,'unpublished',data,old.pending,()=>{});
 });
 await a.close();
 const result=await b.evaluate(async()=>{
  let max=0;
  for(const op of ['getAll','getAllKeys']){
   const fn=IDBObjectStore.prototype[op];
   IDBObjectStore.prototype[op]=function(...args){
    const req=fn.apply(this,args);
    req.addEventListener('success',()=>{max=Math.max(max,req.result.length)});
    return req;
   };
  }
  const {store,issue}=await repo.openLocalProject();
  if(issue)throw Error(issue);
  const cold=root(),space=cold.__learning.space;
  let historyReads=0;
  const get=IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get=function(k){if(k[1]===1)historyReads++;return get.call(this,k)};
  const ids=[];
  await accountAPI.visitAccountHistory(store,store.users.find(u=>u.id==='S001'),'ledger',r=>{ids.push(r.id)},undefined,{term:'唯一账务标识'});
  const artifacts=[...await search.artifactCandidates(store,'S001','尾页验证')];
  const chats=[...await search.searchChats(store,'general','S001','独立正文')];
  return {max,historyReads,ids,artifacts,chats,audit:store.audits[0].id,sequence:(await head(space)).sequence,points:store.personal.S001.points,
   orphan:!!await head('unpublished'),version:cold.__learning.version,private:['独立正文','orderId','serviceUsage','mediaUsage','generalChats','旧版操作记录'].some(x=>JSON.stringify(cold).includes(x))};
 });
 assert.deepEqual(result,{max:64,historyReads:1,ids:[611],artifacts:['note-286'],chats:['old'],audit:'legacy-v3',sequence:10,points:70,orphan:false,version:6,private:false});
 console.log('Atomic v3 cutover, orphan reclamation, replay and bounded index lookup passed',result);
 const store=await readPersistedStore(b);
 assert.equal(store.serviceUsage[0].id,'order');
 assert.equal(store.mediaUsage[0].id,'video-1');
 assert.equal(store.visitorAccounts.find(v=>v.id==='v').ledger[0].orderId,'order');
 const interrupted=await b.evaluate(async()=>{
  const s=repo.currentProject(),p=s.personal.S001;
  failAt(k=>k[1]===3&&k[2]==='doc');
  const item={id:'new',title:'追加',messages:[{id:'m2',role:'user',text:'未提交正文'}]};
  repo.persistEditorStore({...s,users:s.users.map(u=>u.id==='S001'?{...u,name:'混合'}:u),
   personal:{...s.personal,S001:{...p,points:69,generalChats:[item,...p.generalChats]}}},s);
  const aborted=await repo.flushLearningWrites().then(()=>false,()=>true);
  return [aborted,stopped,root().__learning.pending.length,localStorage.getItem(key).includes('未提交正文'),(await head(root().__learning.space)).sequence];
 });
 assert.deepEqual(interrupted,[true,true,1,false,10]);
 await b.close();
 await context.setOffline(false);
 const c=await tab();
 await context.setOffline(true);
 const replay=await c.evaluate(async()=>{
  await repo.openLocalProject();
  const {store}=await repo.openLocalProject();
  const found=await search.searchChats(store,'general','S001','未提交正文');
  const clean=Object.keys(localStorage).every(k=>!k.includes(':journal:'));
  const s=repo.currentProject(),p=s.personal.S001;
  repo.saveProject({...s,personal:{...s.personal,S001:{...p,points:68,ledger:[{id:901,amount:-1,reason:'重复',voiceRequestId:'paid'},...p.ledger]}}});
  const denied=await repo.flushLearningWrites().then(()=>false,e=>e instanceof historyDB.StoreConflict);
  return {denied,clean,found:[...found],points:p.points,pending:!!root().__learning.pending,sequence:(await head(root().__learning.space)).sequence};
 });
 assert.deepEqual(replay,{denied:true,clean:true,found:['new'],points:69,pending:false,sequence:11});
 assert.equal((await readPersistedStore(c)).personal.S001.points,69);
 console.log('Offline mixed receipt replay, atomic index rollback and old settlement guard passed');
 // A repeatable, larger disk fixture in addition to the default v2
 // 100,000-row upgrade. Build it inside the browser to avoid CDP copies.
 if(process.argv.includes('--scale')){
  await context.setOffline(false);
  const large=await tab();
  await large.evaluate(async s=>{
   const time='2026-10-01T10:10:10Z';
   const list=(n,make)=>Array.from({length:n},(_,i)=>make(i));
   s.personal.S001.generalChats=[{id:'large',title:'历史',messages:list(55000,i=>({
    id:'m'+i,role:'user',text:i===4?'早期唯一问答':'消息内容'+i}))}];
   s.serviceUsage=list(20000,i=>({id:'s'+i,time,buyerId:'S001',ownerId:'T001',sessionId:'large',productId:'p',points:1,productName:i===19997?'尾页商品':'普通'}));
   s.mediaUsage=list(10000,i=>({id:'a'+i,time,userId:'S001',modelName:i===9997?'尾页转录':'普通',task:'speech',points:1}));
   s.visitorAccounts=[{id:'V001',name:'访客',points:5,ledger:list(15000,i=>({orderId:'v'+i,time,amount:1}))}];
   await repo.replaceProject(await repo.replacementBaseline(),s);
  },legacySeedStore());
  await large.close();
  const fresh=await tab();
  await fresh.evaluate(async()=>{window.commerce=await import('/src/commerce-history.ts')});
  await context.setOffline(true);
  const measured=await fresh.evaluate(async()=>{
   sessionStorage.setItem('digital-avatar-visitor','V001');
   let details=0,largest=0;
   for(const op of ['get','getAll']){
    const fn=IDBObjectStore.prototype[op];
    IDBObjectStore.prototype[op]=function(...args){
     const req=fn.apply(this,args);
     req.addEventListener('success',()=>{
      const rows=op==='get'?[req.result]:req.result;
      largest=Math.max(largest,rows.length);
      for(const row of rows)if(row?.kind||row?.key?.startsWith('chat-body:'))details++;
     });
     return req;
    };
   }
   const {store,issue}=await repo.openLocalProject();
   if(issue)throw Error(issue);
   const boot=details,ids=[...await search.searchChats(store,'general','S001','唯一问答')];
   const visit=(owner,kind,options)=>commerce.visitCommerce(store,owner,kind,row=>{ids.push(row.id??row.orderId);return false},undefined,options);
   await visit('S001','service',{term:'尾页商品'});
   await visit('S001','media',{term:'尾页转录'});
   await visit('V001','visitor',{offset:14999});
   return {boot,ids,details,largest,preview:store.personal.S001.generalChats[0].messages.length};
  });
  assert.deepEqual(measured.ids,['large','s19997','a9997','v14999']);
  assert.equal(measured.boot,0);assert.equal(measured.details,4);
  assert.equal(measured.preview,1);assert.ok(measured.largest<=64);
  console.log('100,000 additional IndexedDB rows, offline cold start, search and deep page passed',measured);
 }
}finally{await browser?.close();await server.close()}
