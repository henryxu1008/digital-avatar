import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {STORE_KEY,SESSION_KEY,migrateStoredData} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore} from './persisted-store.mjs';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-resource-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 async function profile(){
  const ctx=await browser.newContext();
  await ctx.route('**/*',r=>r.request().url()===origin+'/test'?r.fulfill({contentType:'text/html',body:'<!doctype html>'}):
   r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  return ctx;
 }
 const context=await profile();
 async function tab(ctx=context){
  const page=await ctx.newPage();
  await page.goto(origin+'/test');
  await page.evaluate(async({root,session})=>{
   sessionStorage.setItem(session,'S001');
   Object.assign(window,{root,session,repo:await import('/src/local-persistence.ts'),db:await import('/src/history-storage.ts'),
    docs:await import('/src/resource-reader.ts'),archive:await import('/src/project-archive.ts'),idb:await import('/node_modules/idb-keyval/dist/index.js')});
   window.pointer=()=>JSON.parse(localStorage.getItem(root)).__learning;
   window.openStore=async()=>{
    const {issue,store}=await repo.openLocalProject();
    if(issue)throw Error(issue);
    return store;
   };
   window.library=s=>s.personal.S001.knowledgeBases.find(b=>b.id==='db');
   window.edit=(s,map)=>{
    const p=s.personal.S001,knowledgeBases=p.knowledgeBases.map(b=>b.id==='db'?{...b,entries:map(b.entries)}:b);
    return {...s,personal:{...s.personal,S001:{...p,knowledgeBases}}};
   };
   window.trace=()=>{
    const io=window.io={max:0,read:0,write:0,post:0,hidden:0};
    for(const name of ['get','put','add','getAll','getAllKeys']){
     const original=IDBObjectStore.prototype[name];
     IDBObjectStore.prototype[name]=function(...args){
      const k=args[name==='put'||name==='add'?1:0];
      if(this.name==='records'&&k instanceof IDBKeyRange){
       io.max=Math.max(io.max,args[1]??Infinity);
       if(k.lower?.[1]?.toString().includes('doc-entry:["T001"'))io.hidden++;
      }
      if(Array.isArray(k)&&k[1]===0&&k[2]?.startsWith('doc-'))io[name==='get'?'read':'write']++;
      if(Array.isArray(k)&&k[1]===3&&name!=='get')io.post++;
      return original.apply(this,args);
     };
    }
   };
  },{root:STORE_KEY,session:SESSION_KEY});
  return page;
 }
 const a=await tab(),b=await tab();
 // Construct the previous layout, including a pending editor journal and
 // existing chat postings. Do not rely on the new writer to produce v4.
 await a.evaluate(async s=>{
  const accounts=await import('/src/account-records.ts'),records=await import('/src/learning-records.ts');
  const {chatRoot}=await import('/src/chat-records.ts'),{commerceRoot}=await import('/src/commerce-index.ts');
  const {summarize}=await import('/src/learning-summary.ts'),{indexDocument}=await import('/src/search-records.ts');
  const space='physical-v4',p=s.personal.S001;
  s.audits=[{id:'legacy-v4',actorId:'A001',action:'旧版审计',time:'2025-12-31T00:00:00Z'}];
  const entry=(id,hit)=>({id,title:'普通',enabled:true,content:'文'.repeat(240),sourceType:'手工文本',sourceMaterials:[],
   sections:[{label:'原文',text:hit?'文档末尾独特Ω':'文'.repeat(240)}]});
  p.knowledgeBases=[{id:'db',name:'知识库',intro:'示例',entries:Array.from({length:1600},(_,i)=>entry('k'+i,i===1599))}];
  p.generalChats=[{id:'search',title:'会话',messages:[{id:'m',role:'user',text:'保留独立分词'}]}];
  s.personal.T001.knowledgeBases=[{id:'hidden',name:'独立',entries:[{...entry('k1599',true),content:'乙的私人正文'}]}];
  s.personal.T001.learningNotes=[{id:'link',title:'笔记',content:'私人资料',courseId:1,material:'隐藏的引用'}];
  s.courses[0].materials.push('隐藏的引用');
  await db.useTable('readwrite',async t=>{
   const done=idb.promisifyRequest(t.transaction);
   t.add({sequence:4,last:'v4',layout:4},[space]);
   for(const {key,value,history} of accounts.accountChanges(null,s,new Map())){
    if(key.startsWith('doc-')||key.startsWith('dir-'))continue;
    if(history)await db.writeHistory(t,space,0,history,true);
    const summary=summarize(space,key,space,value);
    t.add({key,value:summary,tag:space},[space,key]);
    if(value!==summary)t.add({key,value,tag:space},[space,0,key]);
    indexDocument(t,space,key,value);
   }
   await done;
  });
  const cold=records.project(chatRoot(commerceRoot(s)));delete cold.quizAttempts;
  const id='pending-payment';
  window.retiredKey=db.learningDB+':journal:'+JSON.stringify([space,'already-committed']);
  localStorage.setItem(retiredKey,'old payload');
  // A pre-upgrade portable file has no separate resource frames. Keep it
  // for an independent restore after the in-place migration has completed.
  const [keys,values]=await db.useTable('readonly',t=>{
   const range=IDBKeyRange.bound([space],[space,[]],true,true);
   return Promise.all([idb.promisifyRequest(t.getAllKeys(range)),idb.promisifyRequest(t.getAll(range))]);
  });
  const rows=[['root',JSON.stringify({...cold,__learning:{space,version:4}}),{layout:4,sequence:4,last:'v4',chatFiles:1}]];
  keys.forEach((key,i)=>{
   if(typeof key[1]==='string'||key[1]===0||key[1]===1)rows.push(['row',key,values[i]]);
  });
  async function pack(){
   const start='{"format":"digital-avatar-v4","records":[\n'+rows.map(row=>JSON.stringify(row)+',\n').join('');
   const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(start)));
   const hash=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
   return new Blob([start,JSON.stringify(['end',rows.length,hash]),'\n]}\n']);
  }
  window.v4=await pack();
  // A compact pre-upgrade backup with four distinct original files. One is
  // shared across the course and a hidden library spanning two index pages.
  const legacy=JSON.parse(rows[0][1]),course=legacy.courses[0];
  const stamp='2026-01-01T00:00:00Z';
  const asset=id=>({id,originalName:id+'.pdf',size:8,kind:'pdf',publishedAt:stamp});
  const shared=asset('shared'),demo={...asset('demo-ai-pdf'),size:0,demo:true};
  course.materials.push(shared.originalName,demo.originalName);
  course.materialAssets={...course.materialAssets,[shared.originalName]:shared,[demo.originalName]:demo};
  legacy.courseMaterialArchive=[{courseId:course.id,name:'archived.pdf',asset:asset('archived'),archivedAt:stamp}];
  const uploaded=(id,file)=>({...entry(id,false),sourceType:'上传文件',asset:file,sourceId:file.id});
  legacy.personal.S001.knowledgeBases[0].entries=[uploaded('private',asset('private'))];
  legacy.personal.T001.knowledgeBases[0].entries=Array.from({length:68},(_,i)=>uploaded('copy'+i,shared));
  legacy.officialKnowledge=[{id:'official',name:'官方资料',intro:'',visibility:'内部使用',enabled:true,
   createdAt:stamp,updatedAt:stamp,updatedBy:'A001',entries:[{...entry('document',false),asset:asset('official'),
    createdAt:stamp,updatedAt:stamp,updatedBy:'A001',hitCount:0}]}];
  legacy.personal.S001.learningNotes=[{id:'inline-note',title:'旧笔记',content:'旧正文',origin:'手工记录',createdAt:stamp,updatedAt:stamp,
   attachments:[{id:'legacy-note-file',name:'old.txt',type:'text/plain',size:8}]}];
  rows[0][1]=JSON.stringify(legacy);
  window.v4Files=await pack();
  // Read-only stored export of a still-unmigrated layout-4 project.
  // The old root note has no associated frame row, so the writer must
  // report it as missing without claiming the new-layout noteFiles flag.
  const oldRoot={...cold,__learning:{space,version:4}};
  oldRoot.personal.S001.learningNotes=legacy.personal.S001.learningNotes;
  localStorage.setItem(root,JSON.stringify(oldRoot));
  window.v4Export=await archive.backupBlob(s,true,n=>window.v4Missing=n);
  const exported=JSON.parse((await v4Export.text()).split('\n')[1].slice(0,-1));
  if(v4Missing!==1||exported[2].noteFiles!==undefined)throw Error('layout4 export promised absent note file');
  delete cold.personal.S001.learningNotes;
  localStorage.setItem(db.learningDB+':journal:'+JSON.stringify([space,id]),JSON.stringify({id,items:[{key:'wallet:["S001"]',expected:space,value:43}]}));
  localStorage.setItem(root,JSON.stringify({...cold,__learning:{version:4,space,pending:[{id}]}}));
  Object.assign(window,{search:await import('/src/search-index.ts'),materials:await import('/src/course-materials.ts')});
 },migrateStoredData(legacySeedStore()));
 await context.setOffline(true);
 const rollback=await a.evaluate(async()=>{
  const raw=localStorage.getItem(root),original=IDBObjectStore.prototype.add;
  let aborted=false;
  IDBObjectStore.prototype.add=function(row,k){
   const req=original.call(this,row,k);
   if(!aborted&&k?.[1]===0&&k[2]?.includes('k600"')){
    aborted=true;req.addEventListener('success',()=>this.transaction.abort());
   }
   return req;
  };
  const {issue}=await repo.openLocalProject();
  IDBObjectStore.prototype.add=original;
  const intact=localStorage.getItem(root)===raw&&localStorage.getItem(retiredKey)==='old payload';
  const s=await openStore();
  if(localStorage.getItem(retiredKey)!==null)throw Error('retired journal still present');
  const found=await search.searchChats(s,'general','S001','独立分词');
  return [aborted,!!issue,intact,pointer().version,!!pointer().pending,s.personal.S001.points,[...found],
   materials.materialReferenceCount(s,1,'隐藏的引用'),s.audits[0].id,/隐藏的引用|文档末尾|旧版审计|knowledgeBases|learningNotes|materialAssets|memories/.test(localStorage.getItem(root))];
 });
 assert.deepEqual(rollback,[true,true,true,8,false,43,['search'],1,'legacy-v4',false]);
 const reads=await a.evaluate(async()=>{
  trace();
  const s=await openStore(),rows=library(s).entries,cold={...io};
  const hit=await docs.searchResourceIds(s,rows,'末尾独特Ω');
  return {cold,ids:[...hit],read:io.read,n:rows.length,hot:rows.some(r=>r.content||r.sections?.length),hidden:!!s.personal.T001.knowledgeBases};
 });
 assert.deepEqual(reads,{cold:{max:64,read:0,write:0,post:0,hidden:0},ids:['k1599'],read:1,n:1600,hot:false,hidden:false});
 const meta=await a.evaluate(async()=>{
  const before=localStorage.getItem(root),s=repo.currentProject();
  const next=await repo.persistPrivateTurn(edit(s,rows=>rows.map(x=>x.id==='k1599'?{...x,hitCount:1}:x)),s);
  return [localStorage.getItem(root)===before,io.read,io.write,io.post,(await docs.readResource(next,library(next).entries.at(-1))).hitCount];
 });
 assert.deepEqual(meta,[true,1,0,0,1]);
 await b.evaluate(()=>openStore().then(()=>true));
 const change=async id=>{
  const s=repo.currentProject(),body=await docs.readResource(s,library(s).entries.find(e=>e.id===id));
  window.draft=edit(s,rows=>rows.map(e=>e.id===id?{...body,content:'改写'+id,sections:[]}:e));
 };
 // Load the editors before the peer commit. Different IDs merge; a stale
 // editor for the very same ID must not replace a newer body or posting.
 const c=await context.setOffline(false).then(tab);
 await c.evaluate(()=>openStore().then(()=>true));
 await context.setOffline(true);
 await Promise.all([a.evaluate(change,'k1599'),b.evaluate(change,'k2'),c.evaluate(change,'k1599')]);
 const save=()=>repo.persistPrivateTurn(draft,repo.currentProject()).then(()=>true,()=>false);
 assert.ok(await a.evaluate(save));
 assert.ok(await b.evaluate(save));
 assert.equal(await c.evaluate(save),false);
 const result=await a.evaluate(async()=>{
  await repo.flushLearningWrites();
  const s=repo.currentProject(),rows=library(s).entries;
  const changed=[...await docs.searchResourceIds(s,rows,'改写')].sort();
  const stale=[...await docs.searchResourceIds(s,rows,'末尾独特Ω')];
  const old=rows.at(-1);
  const file=await archive.backupBlob(s);
  sessionStorage.setItem(session,'T001');
  const switched=await repo.selectProjectAccount('T001');
  const denied=await docs.readResource(switched,old).then(()=>false,()=>true);
  const mine=await docs.readResource(switched,switched.personal.T001.knowledgeBases[0].entries[0]);
  const restored=await archive.restoreBackupFile(file,()=>true);
  return [changed,stale,denied,mine.content,!!switched.personal.S001.knowledgeBases,restored];
 });
 assert.deepEqual(result,[['k1599','k2'],[],true,'乙的私人正文',false,true]);
 const full=await readPersistedStore(a);
 assert.equal(full.personal.S001.knowledgeBases[0].entries.at(-1).content,'改写k1599');
 assert.equal(full.personal.S001.knowledgeBases[0].entries.at(-1).hitCount,1);
 assert.deepEqual(await a.evaluate(async()=>{
  const ok=await archive.restoreBackupFile(v4,()=>true);
  sessionStorage.setItem(session,'S001');
  const s=await repo.selectProjectAccount('S001');
  return [ok,pointer().version,[...await docs.searchResourceIds(s,library(s).entries,'独特Ω')],
   materials.materialReferenceCount(s,1,'隐藏的引用'),!!s.personal.T001.learningNotes?.length];
 }),[true,8,['k1599'],1,false]);
 const fresh=await profile(),device=await tab(fresh);
 await fresh.setOffline(true);
 const legacyFiles=await device.evaluate(async text=>{
  const backup=new Blob([text]),prompts=[];
  const restore=accept=>archive.restoreBackupFile(backup,n=>{prompts.push(n);return accept});
  const declined=await restore(false);
  const files=idb.createStore('digital-avatar-course-files-v1','files');
  const original={blob:new Blob(['original']),sections:[{label:'正文',text:'本机原件'}]};
  await idb.set('shared',original,files);
  const noteFiles=idb.createStore('digital-avatar-chat-files','files');
  await idb.set('legacy-note-file',new File(['local-id'],'old.txt',{type:'text/plain'}),noteFiles);
  const again=await restore(false);
  const untouched=localStorage.getItem(root)===null&&(await idb.get('shared',files)).sections[0].text==='本机原件';
  const released=await idb.get(['file','shared','restore'],files)===undefined;
  const ok=await restore(true);
  await navigator.locks.request(db.learningDB+':migration',()=>{});
  const preserved=await idb.get('shared',files);
  const {store}=await repo.openLocalProject(),note=store.personal.S001.learningNotes.find(n=>n.id==='inline-note');
  const originalNote=await docs.readResource(store,note);
  const noteIsolated=note.attachments[0].id!=='legacy-note-file'&&!(await idb.get(note.attachments[0].id,noteFiles));
  const noteLocal=await (await idb.get('legacy-note-file',noteFiles)).text();
  return {prompts,declined,again,untouched,released,ok,version:pointer().version,body:await preserved.blob.text(),noteBody:originalNote.content,noteIsolated,noteLocal,
   unpinned:await idb.get(['file','shared','restore'],files)===undefined};
 },await a.evaluate(()=>v4Files.text()));
 assert.deepEqual(legacyFiles,{prompts:[5,4,4],declined:false,again:false,untouched:true,released:true,
  ok:true,version:8,body:'original',noteBody:'旧正文',noteIsolated:true,noteLocal:'local-id',unpinned:true});
 const exported=await device.evaluate(async text=>{
  let missing;
  const ok=await archive.restoreBackupFile(new Blob([text]),n=>{missing=n;return true});
  const store=repo.currentProject(),note=store.personal.S001.learningNotes.find(n=>n.id==='inline-note');
  const original=await docs.readResource(store,note);
  const files=idb.createStore('digital-avatar-chat-files','files');
  return {ok,missing,body:original.content,isolated:note.attachments[0].id!=='legacy-note-file'&&!(await idb.get(note.attachments[0].id,files))};
 },await a.evaluate(()=>v4Export.text()));
 assert.deepEqual(exported,{ok:true,missing:1,body:'旧正文',isolated:true});
 await fresh.close();
 console.log('v4 interrupted migration, journal, offline concurrent library edits, projection isolation, incremental lookup and restore passed',reads);
}finally{
 await browser?.close();await server.close();
}
