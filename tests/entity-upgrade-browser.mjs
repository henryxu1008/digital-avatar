import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';

const server=await createServer({cacheDir:'node_modules/.vite-entity-upgrade',logLevel:'error',
 server:{host:'127.0.0.1',port:0,hmr:false}});
let browser;
try{
 await server.listen();
 const origin=new URL(server.resolvedUrls.local[0]).origin;
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const ctx=await browser.newContext();
 await ctx.route('**/*',r=>r.request().url()===origin+'/fixture'?r.fulfill({contentType:'text/html',body:'<!doctype html>'}):
  r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 async function tab(){
  const page=await ctx.newPage();
  await page.goto(origin+'/fixture');
  await page.evaluate(async()=>{
   const ids=await import('/src/identity.ts'),db=await import('/src/history-storage.ts');
   const {promisifyRequest:read}=await import('/node_modules/idb-keyval/dist/index.js');
   Object.assign(window,{ids,db,read,key:ids.STORE_KEY,root:()=>JSON.parse(localStorage.getItem(ids.STORE_KEY)),
    repo:await import('/src/local-persistence.ts'),exp:await import('/src/experiments.ts'),activity:await import('/src/activity-records.ts'),
    archive:await import('/src/project-archive.ts'),records:await import('/src/learning-database.ts'),
    get:k=>db.useTable('readonly',t=>read(t.get(k)))});
   sessionStorage.setItem(ids.SESSION_KEY,'A001');

   window.openProject=async()=>{const {store,issue}=await repo.openLocalProject();if(issue)throw Error(issue);return store};
  });
  return page;
 }
 const a=await tab(),b=await tab();
 const c=await tab();
 const seeded=await a.evaluate(async()=>{
  const data=ids.initialStore(),time='2026-12-01T00:00:00Z';
  const guests=Array.from({length:159},(_,i)=>({id:'v'+i,name:'Visitor '+i,status:'启用',createdAt:time}));
  data.visitorAccounts=guests.map((v,i)=>({...v,points:i,ledger:[]}));
  await repo.replaceProject(await repo.replacementBaseline(),data);
  const old=root(),space=old.__learning.space;
  const keyOf='dir-personal:'+JSON.stringify(['S001']),profile=await get([space,keyOf]);
  profile.value.row.trainingProducts=Array.from({length:130},(_,i)=>({
   id:'p'+i,name:'Product '+i,status:'已发布',avatarId:101,policy:{},versions:[]
  }));
  const recipients=Array.from({length:211},(_,i)=>({id:'s'+i,name:'Student '+i,status:'pending'}));
  const job=activity.activityChange('creditDistributionJobs',{id:'legacy',role:'学生端',scopeLabel:'all',
   amount:1,createdAt:time,updatedAt:time,actorId:'A001',sequence:1,batchIds:[],recipients},0);
  guests.unshift((await get([space,'guest:["V001"]'])).value.row);
  await db.useTable('readwrite',async t=>{
   t.delete(IDBKeyRange.bound([space,14],[space,21],false,true));
   for(const p of ['prod:','guest:'])t.delete(IDBKeyRange.bound([space,p],[space,p+'\uffff']));
   t.put(profile,[space,profile.key]);
   t.put({...job,tag:space},[space,job.key]);
   const shape=await read(t.get([space,activity.shapeKey]));
   shape.value=[...new Set([...shape.value,'creditDistributionJobs'])];
   t.put(shape,[space,shape.key]);
   return read(t.transaction);
  });
  const value=structuredClone(profile.value);
  value.row.trainingProducts[129].name='Pending publication';
  const patch=records.patchFor([{key:keyOf,value}],new Map([[keyOf,profile]]));
  old.visitorAccounts=guests;
  old.__learning={space,version:7,pending:[patch]};
  const raw=JSON.stringify(old);
  localStorage.setItem(key,raw);
  const proto=IDBObjectStore.prototype,add=proto.add;
  let n=0;
  proto.add=function(row,k){
   const req=add.call(this,row,k);
   if(row?.key?.startsWith('commerce-visitor:')&&++n===100)req.onsuccess=()=>this.transaction.abort();
   return req;
  };
  try{
   const failed=await repo.openLocalProject();
   const stage=await get([space,21]);
   return [n>=100,!!failed.issue,raw===localStorage.getItem(key),!!stage.after,!stage.copied,space,stage.space];
  }finally{proto.add=add}
 });
 assert.deepEqual(seeded.slice(0,5),[true,true,true,true,true]);
 await a.close();
 await ctx.setOffline(true);
 // The old client is still live. A new revision invalidates persisted pages
 // even when localStorage has not changed at all.
 const interrupted=await b.evaluate(async([space,stale])=>{
  const user='dir-users:["S001"]';
  await db.useTable('readwrite',async t=>{
   const head=await read(t.get([space])),profile=await read(t.get([space,user]));
   profile.value.row.name='Late writer';
   t.put(profile,[space,user]);t.put({...head,sequence:head.sequence+1},[space]);
   return read(t.transaction);
  });
  const proto=IDBObjectStore.prototype,add=proto.add;
  let n=0;
  proto.add=function(row,k){
   const req=add.call(this,row,k);
   if(row?.key?.startsWith('guest:')&&++n===75)req.onsuccess=()=>this.transaction.abort();
   return req;
  };
  try{
   const failed=await repo.openLocalProject(),stage=await get([space,21]);
   const checkpoint=await get([stage.space,14]),profile=await get([space,'dir-personal:["S001"]']);
   return [!!failed.issue,root().__learning.version,!await get([stale]),checkpoint.offset,
    profile.value.row.trainingProducts[129].name,(await get([space])).sequence,stage.space];
  }finally{proto.add=add}
 },seeded.slice(5));
 assert.deepEqual(interrupted.slice(0,6),[true,7,true,64,'Product 129',1]);
 await b.close();
 const resumed=await c.evaluate(async()=>{
  sessionStorage.setItem('digital-avatar-visitor','v158');
  const proto=IDBObjectStore.prototype,add=proto.add;
  let writes=0;
  proto.add=function(v,k){if(v?.key?.startsWith('guest:'))writes++;return add.call(this,v,k)};
  let s;
  try{s=await openProject()}finally{proto.add=add}
  const snapshot=root(),{space,version}=snapshot.__learning;
  const all=await repo.portableProject(s),blob=await archive.backupBlob(s);
  const migrated=await get([space,'dir-personal:["S001"]']);
  const before=localStorage.getItem(key);
  let failed=false;
  try{await archive.restoreBackupFile(blob.slice(0,blob.size-80),()=>true)}catch{failed=true}
  // Recompute the ordinary file checksum after removing one row. A file
  // checksum alone cannot detect an internally inconsistent export.
  for(const prefix of ['guest:','prod:','roster-member:']){
   const lines=(await blob.text()).trimEnd().split('\n').slice(0,-2);
   const index=lines.findIndex(line=>line.startsWith('["row",')&&JSON.parse(line.slice(0,-1))[1][1]?.startsWith?.(prefix));
   if(index<0)throw Error('Missing entity '+prefix);
   lines.splice(index,1);
   if(prefix!=='prod:'){
    const header=JSON.parse(lines[1].slice(0,-1));
    header[2].entityRows--;
    lines[1]=JSON.stringify(header)+',';
   }
   const body=lines.join('\n')+'\n';
   const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
   const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
   const corrupt=new Blob([body,JSON.stringify(['end',lines.length-1,hash]),'\n]}\n']);
   let rejected=false;
   try{await archive.restoreBackupFile(corrupt,()=>true)}catch{rejected=true}
   if(!rejected||before!==localStorage.getItem(key))throw Error('Accepted incomplete '+prefix);
  }
  const intact=before===localStorage.getItem(key);
  await archive.restoreBackupFile(blob,()=>true);
  const copy=await repo.portableProject(repo.currentProject());
  return {space,version,writes,mounted:s.visitorAccounts.map(x=>x.id),points:s.visitorAccounts[0].points,
   name:all.users.find(x=>x.id==='S001').name,products:all.personal.S001.trainingProducts.length,
   edit:copy.personal.S001.trainingProducts.at(-1).name,guests:copy.visitorAccounts.length,
   job:copy.creditDistributionJobs[0].recipients.at(-1).id,failed,intact,
   clean:!('visitorAccounts' in snapshot)&&!snapshot.__learning.pending&&!('trainingProducts' in migrated.value.row)};
 });
 assert.deepEqual(resumed,{space:interrupted[6],version:8,writes:96,mounted:['v158'],points:158,
  name:'Late writer',products:130,edit:'Pending publication',guests:160,job:'s210',failed:true,intact:true,clean:true});
 console.log('v7 entity migration resumed offline, fenced stale copy and replayed pending listing through stream restore',resumed);
}finally{await browser?.close();await server.close()}
