import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {STORE_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore,seedPersistedStore} from './persisted-store.mjs';

const vite=await createServer({cacheDir:'node_modules/.vite-learning-storage',server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
let browser;
try{
 await vite.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const ctx=await browser.newContext();
 const fixture=new URL('/storage-test.html',vite.resolvedUrls.local[0]).href;
 await ctx.route(fixture,route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Storage test</title>'}));
 async function tab(){
  const page=await ctx.newPage();
  await page.goto(fixture);
  await page.evaluate(async key=>{
   window.key=key;
   sessionStorage.setItem('digital-avatar-session-v2','S001');
   window.repo=await import('/src/local-persistence.ts');
   window.db=await import('/src/learning-database.ts');
   window.update=(edit)=>{
    const s=repo.currentProject(),p=s.personal.S001;
    repo.saveProject({...s,personal:{...s.personal,S001:{...p,...edit(p)}}});
   };
   window.append=id=>update(p=>({studioTasks:[{id,status:'失败'},...p.studioTasks]}));
  },STORE_KEY);
  return page;
 }
 const open=page=>page.evaluate(async()=>(await repo.openLocalProject()).issue);
 const a=await tab(),b=await tab();
 const seed=legacySeedStore();
 Object.assign(seed.personal.S001,{demoArtifactsSeeded:true,studioTasks:[],learningArtifacts:[]});
 await seedPersistedStore(a,seed);
 // Interrupt the legacy import after IndexedDB has already accepted a row.
 const first=await a.evaluate(async()=>{
  const original=IDBObjectStore.prototype.add,raw=localStorage.getItem(key);
  IDBObjectStore.prototype.add=function(...args){
   const req=original.apply(this,args);
   IDBObjectStore.prototype.add=original;
   req.onsuccess=()=>this.transaction.abort();
   return req;
  };
  const {issue}=await repo.openLocalProject();
  return {issue,untouched:raw===localStorage.getItem(key)};
 });
 assert.deepEqual(first,{issue:'write',untouched:true});
 assert.deepEqual(await Promise.all([open(a),open(b)]),[null,null]);
 const root=await a.evaluate(()=>JSON.parse(localStorage.getItem(key)));
 assert.equal(root.__learning.version,8);
 for(const k of ['personal','users','orgs','classes','courses','archivedCourses','archivedDemoCourses','audits'])assert.ok(!(k in root));
 assert.ok(!('tokenUsage' in root));
 // No listener in these tabs: force genuinely stale snapshots without sleeps.
 await a.evaluate(async()=>{append('a');await repo.flushLearningWrites()});
 await b.evaluate(async()=>{append('b');append('c');await repo.flushLearningWrites()});
 const ids=(await readPersistedStore(a)).personal.S001.studioTasks.map(t=>t.id);
 assert.deepEqual(ids,['c','b','a'],'an optimistic second append must retain the first merge');
 assert.equal(await open(a),null);
 await Promise.all([
  a.evaluate(async()=>{update(()=>({points:88}));await repo.flushLearningWrites()}),
  b.evaluate(async()=>{update(p=>({studioTasks:p.studioTasks.map(t=>t.id==='a'?{...t,attempts:2}:t)}));await repo.flushLearningWrites()})
 ]);
 let account=(await readPersistedStore(a)).personal.S001;
 assert.equal(account.points,88);
 assert.equal(account.studioTasks[2].attempts,2);
 await Promise.all([open(a),open(b)]);
 // A stale attempt may neither revive a deleted task nor debit the wallet.
 await a.evaluate(async()=>{update(p=>({studioTasks:p.studioTasks.slice(0,2)}));await repo.flushLearningWrites()});
 const conflict=await b.evaluate(async()=>{
  update(p=>({points:87,studioTasks:p.studioTasks.map(t=>t.id==='a'?{...t,attempts:3}:t)}));
  return repo.flushLearningWrites().then(()=>false,e=>e instanceof db.StoreConflict);
 });
 assert.ok(conflict);
 account=(await readPersistedStore(a)).personal.S001;
 assert.equal(account.points,88);
 assert.deepEqual(account.studioTasks.map(t=>t.id),['c','b']);
 // A stale mixed editor must not leave a poisoned journal on the root.
 assert.equal(await open(b),null);
 await a.evaluate(async()=>{update(()=>({points:89}));await repo.flushLearningWrites()});
 const stale=await b.evaluate(async()=>{
  const s=repo.currentProject(),root=localStorage.getItem(key);
  repo.persistEditorStore({...s,users:[],personal:{...s.personal,S001:{...s.personal.S001,points:50}}},s);
  const rejected=await repo.flushLearningWrites().then(()=>false,e=>e instanceof db.StoreConflict);
  const blocked=await repo.replaceProject(await repo.replacementBaseline(),s,true).then(()=>false,e=>e instanceof db.StoreConflict);
  return {rejected,blocked,untouched:root===localStorage.getItem(key)};
 });
 assert.deepEqual(stale,{rejected:true,blocked:true,untouched:true});
 assert.equal((await readPersistedStore(a)).personal.S001.points,89);
 for(const mixed of [true,false]){
  await Promise.all([open(a),open(b)]);
  await a.evaluate(async points=>{update(()=>({points}));await repo.flushLearningWrites()},mixed?90:89);
  const rollback=await b.evaluate(async mixed=>{
   const s=repo.currentProject(),raw=localStorage.getItem(key);
   const first={...s,personal:{...s.personal,S001:{...s.personal.S001,points:50}}};
   if(mixed)repo.persistEditorStore({...first,users:[]},s);
   else repo.saveProject(first);
   const next=repo.currentProject();
   repo.persistEditorStore({...next,users:[],personal:{...next.personal,S001:{...next.personal.S001,points:51}}},next);
   const pending=JSON.parse(localStorage.getItem(key)).__learning.pending.length;
   const rejected=await repo.flushLearningWrites().then(()=>false,e=>e instanceof db.StoreConflict);
   return {pending,rejected,untouched:localStorage.getItem(key)===raw};
  },mixed);
  assert.deepEqual(rollback,{pending:2,rejected:true,untouched:true});
  assert.equal(await open(b),null);
  assert.equal((await readPersistedStore(b)).personal.S001.points,mixed?90:89);
 }
 console.log('Migration rollback, concurrent append, independent edits, stale removal and queued conflicts passed');
 // Hold the writer before requesting the shared lock so a second tab
 // deliberately recovers the exact same committed intent first.
 for(const [newer,count,trailing] of [[false,1,false],[false,2,false],[false,2,true],[true,2,false]]){
  assert.equal(await open(a),null);
  if(!newer)await a.evaluate(async()=>{
   // The storage event can arrive while the writer is still waiting.
   // Replacing its session after it has acknowledged this exact receipt
   // would break any flush already in progress.
   window.hydrations=0;
   window.stopWatch=repo.watchProject(()=>{},()=>{},async()=>{hydrations++});
   await repo.flushLearningWrites();
   window.cleaned=new Promise(resolve=>{
    function listener(e){
     if(e.key!==key||JSON.parse(e.newValue)?.__learning.pending)return;
     window.removeEventListener('storage',listener);
     resolve(true);
    }
    window.addEventListener('storage',listener);
   });
  });
  const intent=await a.evaluate(async({count,trailing})=>{
   const pointer=JSON.parse(localStorage.getItem(key)).__learning;
   const start=(await db.readChanges(pointer.space,[])).head.sequence;
   const locks=navigator.locks,request=locks.request;
   let signal;
   const paused=new Promise(resolve=>{signal=resolve});
   const resume=new Promise(resolve=>{window.resumeWriter=resolve});
   locks.request=function(name,options,...rest){
    if(name!==db.learningDB+':migration'||options?.mode!=='shared')return request.call(this,name,options,...rest);
    locks.request=request;
    signal();
    return resume.then(()=>request.call(this,name,options,...rest));
   };
   let name;
   for(let i=1;i<=count;i++){
    const view=repo.currentProject();
    name='同一笔提交'+start+'-'+i;
    repo.persistEditorStore({...view,users:view.users.map(u=>u.id==='S001'?{...u,name}:u)},view);
   }
   if(trailing){
    const view=repo.currentProject();
    repo.saveProject({...view,users:view.users.map(u=>u.id==='S001'?{...u,name:'后续编辑'}:u)});
   }
   await paused;
   const p=JSON.parse(localStorage.getItem(key)).__learning;
   return {id:p.pending.at(-1).id,space:p.space,start,name};
  },{count,trailing});
  // The writer is paused. Start the one recovery attempt when this peer
  // sees the intended journal, including all entries of a multi-edit batch.
  await b.waitForFunction(({space,id,count})=>{
   const p=JSON.parse(localStorage.getItem(key))?.__learning;
   return p?.space===space&&p.pending?.length===count&&p.pending.at(-1).id===id&&
    p.pending.every(entry=>localStorage.getItem(db.learningDB+':journal:'+JSON.stringify([space,entry.id]))!==null);
  },{...intent,count});
  assert.equal(await open(b),null,JSON.stringify({newer,count,trailing}));
  const recovered=await b.evaluate(async newer=>{
   const s=repo.currentProject(),p=JSON.parse(localStorage.getItem(key)).__learning;
   const {head}=await db.readChanges(p.space,[]);
   if(newer){
    const {getPlatformBrand}=await import('/src/platform-brand.ts');
    repo.saveProject({...s,platformBrand:{...getPlatformBrand(s),nameZh:'新品牌'}});
    await repo.flushLearningWrites();
   }
   return {raw:localStorage.getItem(key),name:s.users.find(u=>u.id==='S001').name,last:head.last,sequence:head.sequence};
  },newer);
  assert.equal(recovered.last,intent.id);
  assert.equal(recovered.sequence,intent.start+count);
  assert.equal(recovered.name,intent.name);
  if(!newer)await a.evaluate(()=>cleaned);
  const result=await a.evaluate(async()=>{
   resumeWriter();
   let status='ok';
   try{await repo.flushLearningWrites()}catch(e){if(!(e instanceof db.StoreConflict))throw e;status='conflict'}
   const raw=localStorage.getItem(key),p=JSON.parse(raw).__learning;
   return {status,raw,sequence:(await db.readChanges(p.space,[])).head.sequence};
  });
  if(!newer)assert.equal(await a.evaluate(()=>{stopWatch();return hydrations}),0);
  assert.equal(result.raw,recovered.raw);
  assert.equal(result.status,newer?'conflict':'ok');
  assert.equal(result.sequence,intent.start+count+Number(trailing));
  assert.equal((await readPersistedStore(b)).users.find(u=>u.id==='S001').name,trailing?'后续编辑':intent.name);
 }
 console.log('Peer journal replay is idempotent and a newer project remains protected');
 // A synchronous editor that changed both scopes must survive a tab closing
 // between its root write and the transaction. Replay its journal exactly once.
 assert.equal(await open(a),null);
 const interrupted=await a.evaluate(async()=>{
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(...args){
   const request=put.apply(this,args);IDBObjectStore.prototype.put=put;
   request.onsuccess=()=>this.transaction.abort();return request;
  };
  const s=repo.currentProject(),p=s.personal.S001;
  repo.persistEditorStore({...s,users:s.users.map(u=>u.id==='S001'?{...u,name:'已修改'}:u),
   personal:{...s.personal,S001:{...p,points:90,ledger:[{id:900,amount:1,reason:'同步保存'},...p.ledger]}}},s);
  return repo.flushLearningWrites().then(()=>false,()=>JSON.parse(localStorage.getItem(key)).__learning.pending.length);
 });
 assert.equal(interrupted,1);
 // A damaged legacy field must prevent replay as well as the cleanup write.
 const invalid=await a.evaluate(async()=>{
  const raw=localStorage.getItem(key),data=JSON.parse(raw);
  data.communityWorks={};
  const broken=JSON.stringify(data);
  localStorage.setItem(key,broken);
  const {issue}=await repo.openLocalProject();
  const {cells}=await db.readRecords(data.__learning.space);
  const untouched=broken===localStorage.getItem(key)&&broken===await repo.storedBackup();
  localStorage.setItem(key,raw);
  return {issue,untouched,points:cells.get('wallet:["S001"]').value};
 });
 assert.deepEqual(invalid,{issue:'invalid',untouched:true,points:89});
 // The same failure used to be exercised by removing studentIds from
 // the root. Corrupt its physical class row without changing the pointer.
 const malformed=await a.evaluate(async()=>{
  const raw=localStorage.getItem(key),{space}=JSON.parse(raw).__learning;
  const {useTable}=await import('/src/history-storage.ts');
  const {dirKey}=await import('/src/directory-index.ts');
  const {promisifyRequest}=await import('/node_modules/idb-keyval/dist/index.js');
  const address=[space,dirKey('classes','C01')];
  const prior=await useTable('readonly',t=>promisifyRequest(t.get(address)));
  const write=row=>useTable('readwrite',t=>{
   t.put(row,address);
   return promisifyRequest(t.transaction);
  });
  const broken=structuredClone(prior);
  delete broken.value.row.studentIds;
  await write(broken);
  try{
   const {issue}=await repo.openLocalProject();
   const {entries}=await db.readChanges(space,['wallet:["S001"]']);
   return {issue,untouched:raw===localStorage.getItem(key),points:entries[0].value};
  }finally{await write(prior)}
 });
 assert.deepEqual(malformed,{issue:'invalid',untouched:true,points:89});
 await a.close();
 assert.equal(await open(b),null);
 assert.equal(await open(b),null);
 const saved=await readPersistedStore(b);
 assert.equal(saved.users.find(u=>u.id==='S001').name,'已修改');
 assert.equal(saved.personal.S001.points,90);
 assert.equal(saved.personal.S001.ledger.filter(e=>e.id===900).length,1);
 assert.ok(await b.evaluate(()=>!JSON.parse(localStorage.getItem(key)).__learning.pending));
 const c=await tab();
 assert.equal(await open(c),null);
 await c.evaluate(()=>{window.received=[];repo.watchProject(s=>received.push(s.personal.S001.points),e=>received.push(e),async()=>{})});
 const warnings=await c.evaluate(async()=>{
  const wouldWarn=()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true}));
  const before=wouldWarn();
  update(p=>({studioTasks:p.studioTasks.map((t,i)=>i?t:{...t,attempts:7})}));
  const pending=wouldWarn();
  await repo.flushLearningWrites();
  return {before,pending,after:wouldWarn()};
 });
 assert.deepEqual(warnings,{before:false,pending:true,after:false});
 await c.evaluate(async()=>{window.baseline=await repo.replacementBaseline();window.restore=repo.currentProject()});
 await b.evaluate(async()=>{update(()=>({points:91}));await repo.flushLearningWrites()});
 await c.waitForFunction(()=>received.includes(91));
 assert.equal(await c.evaluate(()=>repo.currentProject().personal.S001.points),91);
 // Another tab settled while the user was confirming a backup. Its notice
 // advanced c's live view, but must not alter the revision the user approved.
 assert.ok(await c.evaluate(()=>repo.replaceProject(baseline,restore).then(()=>false,e=>e instanceof db.StoreConflict)));
 assert.equal((await readPersistedStore(b)).personal.S001.points,91);
 // The UI retains its draft when a synchronous root write fails. Incoming
 // notices must not advance the failed session past the draft's revision.
 const quota=await c.evaluate(()=>{
  const set=Storage.prototype.setItem;
  const s=repo.currentProject();
  window.draft={...s,notices:[...s.notices,{id:999,classId:'C01',authorId:'T001',message:'未保存的通知'}]};
  Storage.prototype.setItem=function(k,v){
   if(k===key)throw new DOMException('quota','QuotaExceededError');
   return set.call(this,k,v);
  };
  try{repo.saveProject(draft)}catch(e){return [e.name,received.at(-1)]}
  finally{Storage.prototype.setItem=set}
 });
 assert.deepEqual(quota,['QuotaExceededError','write']);
 await b.evaluate(async()=>{update(()=>({points:93}));await repo.flushLearningWrites()});
 assert.ok(await c.evaluate(async()=>{
  window.dispatchEvent(new Event('focus'));
  const before=await repo.replacementBaseline();
  return repo.replaceProject(before,draft,true).then(()=>false,e=>e instanceof db.StoreConflict);
 }));
 assert.equal((await readPersistedStore(b)).personal.S001.points,93);
 await c.close();
 console.log('Mixed editor crash replay, guarded retry and cross-tab notification passed');

 // Store more than the localStorage ceiling. Count actual writes rather than
 // enforcing a device-dependent timing limit. No network during these edits.
 await ctx.setOffline(true);
 const metrics=await b.evaluate(async()=>{
  const many=Array.from({length:1800},(_,i)=>({id:'large-'+i,content:'content-'+i+'字'.repeat(4096)}));
  update(()=>({learningArtifacts:many}));
  await repo.flushLearningWrites();
  const raw=localStorage.getItem(key),put=IDBObjectStore.prototype.put,set=Storage.prototype.setItem,stringify=JSON.stringify;
  const stats={roots:0,serializations:0,max:0,keys:[]};
  JSON.stringify=function(data,...args){
   if(data?.__learning?.space||data?.courses&&data?.personal)stats.serializations++;
   return stringify(data,...args);
  };
  Storage.prototype.setItem=function(k,v){if(k===key)stats.roots++;return set.call(this,k,v)};
  IDBObjectStore.prototype.put=function(cell,...args){
   if(cell.key)stats.keys.push(cell.key.split(':')[0]);
   stats.max=Math.max(stats.max,stringify(cell).length);
   return put.call(this,cell,...args);
  };
  try{
   update(p=>({learningArtifacts:p.learningArtifacts.map((item,i)=>i===900?{...item,studyProgress:{mastered:[3]}}:item)}));
   update(p=>({studioTasks:p.studioTasks.map((t,i)=>i? t:{...t,attempts:8})}));
   update(()=>({points:92}));
   await repo.flushLearningWrites();
   return {...stats,unchanged:raw===localStorage.getItem(key)};
  }finally{IDBObjectStore.prototype.put=put;Storage.prototype.setItem=set;JSON.stringify=stringify}
 });
 assert.deepEqual(metrics.keys,['progress','task','wallet']);
 assert.equal(metrics.roots,0);assert.equal(metrics.serializations,0);
 assert.equal(metrics.unchanged,true);assert.ok(metrics.max<512);
 console.log('Offline updates of 1800 large artifacts',metrics);
 assert.equal(await open(b),null);
 await ctx.setOffline(false);
 const backup=await b.evaluate(async()=>{
  const snapshot=JSON.parse(await repo.storedBackup());
  const p=snapshot.personal.S001;
  const before=await repo.replacementBaseline();
  const space=before.space;
  await repo.replaceProject(before,snapshot);
  return {count:p.learningArtifacts.length,body:p.learningArtifacts.at(-1).content.length,
   progress:p.learningArtifacts[900].studyProgress,points:p.points,attempts:p.studioTasks[0].attempts,
   standalone:!snapshot.__learning,fresh:JSON.parse(localStorage.getItem(key)).__learning.space!==space};
 });
 assert.deepEqual(backup,{count:1800,body:4108,progress:{mastered:[3]},points:92,attempts:8,standalone:true,fresh:true});
 // Corrupt a required row. A new tab may not reseed this wallet from defaults.
 const missing=await b.evaluate(async()=>{
  const raw=localStorage.getItem(key),space=JSON.parse(raw).__learning.space;
  await new Promise((resolve,reject)=>{
   const req=indexedDB.open(db.learningDB);
   req.onsuccess=()=>{
    const tx=req.result.transaction('records','readwrite');
    tx.objectStore('records').delete([space,'wallet:["S001"]']);
    tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);req.result.close();
   };
   req.onerror=()=>reject(req.error);
  });
  const {issue}=await repo.openLocalProject();
  return {issue,untouched:raw===localStorage.getItem(key)};
 });
 assert.deepEqual(missing,{issue:'invalid',untouched:true});
 console.log('Portable large backup, clean replacement and missing wallet protection passed');
}finally{await browser?.close();await vite.close()}
