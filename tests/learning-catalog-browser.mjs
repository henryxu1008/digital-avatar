import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import getPort from 'get-port';
import {createServer} from 'vite';
import {initialStore,STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {learningDB,catalogPageSize} from '../src/learning-database.ts';
import {project,changes} from '../src/learning-records.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const vite=await createServer({cacheDir:'node_modules/.vite-learning-catalog',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await vite.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const ctx=await browser.newContext();
 await ctx.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>catalog</title>'});
  return route.continue();
 });
 await ctx.addInitScript(({name,key,session})=>{
  Object.assign(window,{key,session,reads:{details:0,max:0,catalog:0}});
  for(const method of ['get','getAll']){
   const original=IDBObjectStore.prototype[method];
   IDBObjectStore.prototype[method]=function(...args){
    const req=original.apply(this,args);
    if(this.transaction.db.name!==name)return req;
    if(method==='get'&&args[0]?.[1]===0)reads.details++;
    if(method==='getAll')req.addEventListener('success',()=>{
     reads.max=Math.max(reads.max,req.result.length);reads.catalog+=req.result.length;
     if(req.result.some(cell=>cell.key?.startsWith('artifact:')&&cell.value?.content))reads.details++;
    });
    return req;
   };
  }
 },{name:learningDB,key:STORE_KEY,session:SESSION_KEY});
 async function tab(){
  const page=await ctx.newPage();
  await page.goto(origin+'/fixture');
  await page.evaluate(async()=>{
   sessionStorage.setItem(session,'S001');
   window.repo=await import('/src/local-persistence.ts');
   window.db=await import('/src/learning-database.ts');
   window.reader=await import('/src/artifact-reader.ts');
   window.student=s=>s.users.find(u=>u.id==='S001');
   window.row=s=>s.personal.S001.learningArtifacts[0];
   window.edit=(text)=>{
    const s=repo.currentProject(),p=s.personal.S001;
    const {__learningRef,...item}=row(s);
    repo.saveProject({...s,personal:{...s.personal,S001:{...p,learningArtifacts:[{...item,content:text},...p.learningArtifacts.slice(1)]}}});
   };
  });
  return page;
 }
 const a=await tab();
 // Construct the on-disk v1 layout, including an interrupted mixed save.
 const legacy=initialStore(),space='before-pages';
 const p=legacy.personal.S001;
 p.learningArtifacts=Array.from({length:1800},(_,i)=>({id:'entry-'+i,sourceId:'note-'+i,kind:'学习笔记快照',
  title:'课程笔记 '+i,createdAt:new Date(1760000000000-i*1000).toISOString(),materials:[],content:'entry'+i}));
 const pending=[{id:'mixed-wallet',items:[{key:'wallet:["S001"]',expected:space,value:77}]}];
 const raw=JSON.stringify({...project(legacy),__learning:{version:1,space,pending}});
 const failed=await a.evaluate(async({rows,space,raw})=>{
  const open=indexedDB.open(db.learningDB,1);
  open.onupgradeneeded=()=>open.result.createObjectStore('records');
  await new Promise((resolve,reject)=>{
   open.onsuccess=()=>{
    const conn=open.result,tx=conn.transaction('records','readwrite'),table=tx.objectStore('records');
    table.add({sequence:2,last:'previous'},[space]);
    for(const row of rows){
     if(row.key.startsWith('artifact:'))row.value.content+='字'.repeat(4096);
     table.add({...row,tag:space},[space,row.key]);
    }
    tx.oncomplete=()=>{conn.close();resolve()};tx.onabort=()=>reject(tx.error);
   };
   open.onerror=()=>reject(open.error);
  });
  localStorage.setItem(key,raw);
  const add=IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add=function(value,k){
   const request=add.call(this,value,k);
   if(k?.[1]===0){
    IDBObjectStore.prototype.add=add;
    request.onsuccess=()=>this.transaction.abort();
   }
   return request;
  };
  const {issue}=await repo.openLocalProject();
  const old=await db.readChanges(space,['wallet:["S001"]','artifact:["S001","entry-1799"]']);
  return {blocked:!!issue,unchanged:raw===localStorage.getItem(key),balance:old.entries[0].value,
   last:old.entries[1].value.content.length};
 },{rows:changes(null,legacy),space,raw});
 assert.deepEqual(failed,{blocked:true,unchanged:true,balance:p.points,last:4105});
 const migrated=await a.evaluate(async()=>{
  const {store,issue}=await repo.openLocalProject();
  const pointer=JSON.parse(localStorage.getItem(key)).__learning;
  return {issue,version:pointer.version,cutover:pointer.space!=='before-pages',pending:!!pointer.pending,
   balance:store.personal.S001.points,max:reads.max};
 });
 assert.deepEqual(migrated,{issue:null,version:6,cutover:true,pending:false,balance:77,max:catalogPageSize});
 console.log('Version 1 migration abort, bounded copy and journal replay passed');
 const login=await ctx.newPage();
 await login.goto(origin);
 await login.getByRole('button',{name:'校园账号',exact:true}).waitFor();
 assert.deepEqual(await login.evaluate(()=>reads),{catalog:0,details:0,max:0});
 await login.getByRole('button',{name:'校园账号',exact:true}).click();
 await login.getByLabel('校园账号',{exact:true}).fill('S001');
 await login.getByPlaceholder('请输入密码').fill('Student@2026');
 await login.getByRole('button',{name:'登录',exact:true}).click();
 await login.getByRole('button',{name:'退出登录'}).waitFor();
 assert.equal(await login.evaluate(()=>reads.details),0);
 await login.close();

 const b=await tab();
 const opened=await b.evaluate(async()=>{
  const {store:s,issue}=await repo.openLocalProject();
  const entries=s.personal.S001.learningArtifacts;
  return {issue,trace:reads,count:entries.length,bytes:JSON.stringify(entries).length,points:s.personal.S001.points};
 });
 assert.equal(opened.issue,null);assert.equal(opened.points,77);assert.equal(opened.count,1800);
 assert.ok(opened.bytes<1800*600);
 assert.equal(opened.trace.details,0);assert.equal(opened.trace.max,catalogPageSize);
 console.log('Reopened without reading bodies',opened);
 // Force a sequence gap. An unread remote addition or replacement is not a
 // request for its body. Neither old references nor full prior results may
 // authorize a new operation against the same logical ID.
 await b.evaluate(async()=>{
  window.before=repo.currentProject();
  window.full=await reader.loadArtifactBody(before,student(before),row(before));
  reads.details=0;
 });
 await a.evaluate(async()=>{
  edit('first');await repo.flushLearningWrites();edit('replacement');await repo.flushLearningWrites();
 });
 const gap=await b.evaluate(async()=>{
  await repo.flushLearningWrites();
  const live=repo.currentProject(),u=student(live),cold=reads.details;
  const blocked=await reader.loadArtifactBody(before,u,row(before)).then(()=>false,()=>true);
  let rejected=false;
  try{reader.runWithArtifacts(live,u,[full],s=>s)}catch{rejected=true}
  const item=await reader.loadArtifactBody(live,u,row(live));
  sessionStorage.setItem(session,'T001');
  const denied=await reader.loadArtifactBody(live,u,row(live)).then(()=>false,()=>true);
  sessionStorage.setItem(session,'S001');
  return {cold,blocked,rejected,text:item.content,denied,details:reads.details};
 });
 assert.deepEqual(gap,{cold:0,blocked:true,rejected:true,text:'replacement',denied:true,details:1});
 const backup=await b.evaluate(async()=>{
  const data=JSON.parse(await repo.storedBackup());
  const old=repo.currentProject(),u=student(old);
  const restored=await repo.replaceProject(await repo.replacementBaseline(),data);
  const blocked=await reader.loadArtifactBody(old,u,row(old)).then(()=>false,()=>true);
  const item=await reader.loadArtifactBody(restored,u,row(restored));
  return {complete:data.personal.S001.learningArtifacts.at(-1).content.length,marker:!!row(data).__learningRef,blocked,text:item.content};
 });
 assert.deepEqual(backup,{complete:4105,marker:false,blocked:true,text:'replacement'});
 console.log('Offline-safe backup and stale account, version and generation guards passed');
 const missing=await b.evaluate(async()=>{
  const raw=localStorage.getItem(key),{space}=JSON.parse(raw).__learning;
  const last=repo.currentProject().personal.S001.learningArtifacts.at(-1);
  await new Promise((resolve,reject)=>{
   const open=indexedDB.open(db.learningDB);
   open.onsuccess=()=>{
    const conn=open.result,tx=conn.transaction('records','readwrite');
    tx.objectStore('records').delete([space,0,'artifact:'+JSON.stringify(['S001',last.id])]);
    tx.oncomplete=()=>{conn.close();resolve()};tx.onabort=()=>reject(tx.error);
   };
   open.onerror=()=>reject(open.error);
  });
  const s=repo.currentProject();
  const rejected=promise=>promise.then(()=>false,error=>error instanceof db.StoreConflict);
  return {detail:await rejected(reader.loadArtifactBody(s,student(s),last)),backup:await rejected(repo.storedBackup()),
   unchanged:raw===localStorage.getItem(key),balance:(await db.readChanges(space,['wallet:["S001"]'])).entries[0].value};
 });
 assert.deepEqual(missing,{detail:true,backup:true,unchanged:true,balance:77});
 console.log('Missing last-page body blocks detail and portable backup without changing wallet or pointer');
}finally{await browser?.close();await vite.close()}
