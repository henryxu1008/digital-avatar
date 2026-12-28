import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-visitor-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
const count=process.argv.includes('--scale')?100000:325;
let browser;
try{
 await server.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const ctx=await browser.newContext();
 await ctx.route('**/*',route=>{
  const url=route.request().url();
  if(url===origin+'/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
  return url.startsWith(origin+'/')?route.continue():route.abort();
 });
 async function tab(){
  const p=await ctx.newPage();
  await p.goto(origin+'/fixture');
  await p.evaluate(async({key,session,n})=>{
   Object.assign(window,{key,session,n,repo:await import('/src/local-persistence.ts'),identity:await import('/src/identity.ts'),
    auth:await import('/src/visitor-auth.ts'),db:await import('/src/learning-database.ts'),historyDB:await import('/src/history-storage.ts'),
    guests:await import('/src/visitor-store.ts'),commands:await import('/src/visitor-commands.ts'),points:await import('/src/points-query.ts'),
    commerce:await import('/src/commerce-index.ts'),allocation:await import('/src/visitor-credit-allocation.ts'),
    visits:await import('/src/commerce-history.ts'),idb:await import('/node_modules/idb-keyval/dist/index.js'),
    signal:new AbortController().signal,guestSession:'digital-avatar-visitor'});
   window.store=repo.currentProject;
   window.root=()=>JSON.parse(localStorage.getItem(key));
   window.start=async(actor='A001',visitor='')=>{
    if(actor)sessionStorage.setItem(session,actor);else sessionStorage.removeItem(session);
    if(visitor)sessionStorage.setItem(guestSession,visitor);else sessionStorage.removeItem(guestSession);
    const r=await repo.openLocalProject();
    if(r.issue)throw Error(r.issue);
    return r.store;
   };
   window.person=i=>'G-'+String(i).padStart(6,'0');
   window.seed=async size=>{
    const s=identity.initialStore();
    const credential=await auth.makeVisitorCredential('tail@example.org','Visitor@2026');
    s.visitorAccounts=Array.from({length:size},(_,i)=>({
     id:i?person(i):'V001',name:'访客'+i,status:i===2?'停用':'启用',createdAt:new Date(1700000000000+i*1000).toISOString(),
     credential:i===size-1?credential:i===1?{...credential,email:'13812345678'}:undefined,
     points:i===size-1?5:i===3?1:0,ledger:i===size-1?[{orderId:'opening:'+person(i),amount:5,time:'2023-11-01'}]:[]
    }));
    s.serviceUsage=[{buyerId:'visitor:'+person(size-1),ownerId:'T001',productId:'abc',time:'2025-01-01',
     id:'call',sessionId:'session',points:0,authorShare:0,platformRetained:0}];
    sessionStorage.setItem(session,'A001');
    await repo.replaceProject(await repo.replacementBaseline(),s);
    return s;
   };
   window.summary=()=>points.withPoints(store(),'积分与账务',({table,space})=>guests.guestTotals(table,space));
   window.admin=()=>identity.activeUser(store(),'A001');
   window.find=async term=>(await commands.guestDirectoryPage(store(),1,'注册时间',term,signal)).rows[0];
  },{key:STORE_KEY,session:SESSION_KEY,n:count});
  return p;
 }
 const a=await tab(),b=await tab();
 await ctx.setOffline(true);
 // Reconstruct the v7 primary ranges. Crash in the second profile page and
 // require the previously committed checkpoint to survive with the old root.
 const resumed=await a.evaluate(async()=>{
  const data=await seed(139),raw=root(),{space}=raw.__learning;
  raw.visitorAccounts=data.visitorAccounts.map(({ledger,points,...profile})=>profile);
  raw.__learning.version=7;
  await historyDB.useTable('readwrite',async t=>{
   t.delete(IDBKeyRange.bound([space,'guest:'],[space,'guest:\uffff']));
   t.delete(IDBKeyRange.bound([space,19],[space,20],false,true));
   await idb.promisifyRequest(t.transaction);
  });
  const original=JSON.stringify(raw);
  localStorage.setItem(key,original);
  const previous=IDBObjectStore.prototype.add;
  let seen=0;
  IDBObjectStore.prototype.add=function(value,k){
   const request=previous.call(this,value,k);
   if(String(k[1]).startsWith('guest:')&&++seen===73)request.addEventListener('success',()=>this.transaction.abort());
   return request;
  };
  let failed;
  try{failed=(await repo.openLocalProject()).issue}finally{IDBObjectStore.prototype.add=previous}
  const kept=localStorage.getItem(key)===original;
  const checkpoint=await historyDB.useTable('readonly',async table=>{
   const stage=await idb.promisifyRequest(table.get([space,21]));
   return [stage.space,(await idb.promisifyRequest(table.get([stage.space,14]))).offset];
  });
  await start();
  return [!!failed,kept,checkpoint[1],checkpoint[0]===root().__learning.space,root().__learning.version,
   (await summary()).count,(await find('tail@example.org')).id];
 });
 assert.deepEqual(resumed,[true,true,64,true,8,139,'G-000138']);

 const large=await a.evaluate(async()=>{
  await seed(n);
  const raw=localStorage.getItem(key);
  const max={page:0,profiles:0,wallets:0};
  for(const op of ['get','getAll','getAllKeys']){
   const old=IDBObjectStore.prototype[op];
   IDBObjectStore.prototype[op]=function(...args){
    const request=old.apply(this,args);
    request.addEventListener('success',()=>{
     const rows=op==='get'?[request.result]:request.result;
     max.page=Math.max(max.page,rows.length);
     for(const row of rows){
      if(typeof row?.key!=='string')continue;
      if(row.key.startsWith('guest:'))max.profiles++;
      if(row.key.startsWith('commerce-visitor:'))max.wallets++;
     }
    });
    return request;
   };
  }
  const first=await start(),stats=await summary();
  const rows=await commands.guestDirectoryPage(first,Math.ceil(n/24),'注册时间升序','',signal);
  const wallets=await points.accountsPage(first,Math.ceil(n/15),'访客端','',signal);
  const tail=await find('tail@example.org');
  const cold={...max};
  const detail=await commands.guestDetail(first,tail.id,signal);
  const mismatches=await points.differencesPage(first,1,signal);
  const active=await points.withPoints(first,'额度与兑换码',async({table,space})=>{
   const result=[];
   await guests.guestScan(table,space,n-3,true,batch=>{result.push(...batch.map(r=>r.id))});
   return result;
  });
  return {partial:guests.guestPartial(first),loaded:first.visitorAccounts.length,stats,active,
   leaked:raw.includes('visitorAccounts')||raw.includes('tail@example.org')||raw.includes('G-000001'),
   tail:tail.id,last:rows.rows.at(-1).id,wallet:wallets.rows.at(-1),cold,loadedDetail:max.profiles-cold.profiles,
   mismatch:mismatches.rows.find(r=>r.ownerId==='visitor:'+person(3))?.difference,
   credential:!!detail.row.visitor.credential,usage:detail.usage};
 });
 const tail='G-'+String(count-1).padStart(6,'0');
 assert.equal(large.partial,true);
 assert.equal(large.loaded,0);
 assert.equal(large.leaked,false);
 assert.deepEqual(large.stats,{count,active:count-1,units:60000});
 assert.equal(large.active.at(-1),tail);
 assert.equal(large.active.length,2);
 assert.equal(large.tail,tail);assert.equal(large.last,tail);
 assert.equal(large.wallet.id,tail);assert.equal(large.wallet.balance,5);
 assert.ok(large.cold.page<=64&&!large.cold.profiles&&!large.cold.wallets,JSON.stringify(large.cold));
 assert.equal(large.loadedDetail,2);
 assert.equal(large.credential,false);assert.equal(large.usage,1);
 assert.equal(large.mismatch,1);


 // Session switches must never inherit the previous account or its balance.
 const switched=await b.evaluate(async()=>{
  await start('');
  const tail=await commands.authenticateGuest(store(),'tail@example.org',false,'Visitor@2026',true);
  sessionStorage.setItem(guestSession,tail);
  const first=await repo.selectProjectVisitor();
  const a=first.visitorAccounts[0];
  await commands.editGuest(first,a,{name:'更名后的访客'});
  const changed=store();
  sessionStorage.setItem(guestSession,await commands.authenticateGuest(changed,'13812345678',false,'Visitor@2026',true));
  const second=await repo.selectProjectVisitor();
  let denied=false;
  try{await commands.editGuest(changed,a,{name:'旧账号'})}catch{denied=true}
  sessionStorage.removeItem(guestSession);
  const blank=await repo.selectProjectVisitor();
  const id=await commands.authenticateGuest(blank,tail.toLowerCase(),true,'Visitor@2026',true);
  sessionStorage.setItem(guestSession,id);
  await repo.selectProjectVisitor();
  return [first.visitorAccounts.length,a.id,a.points,second.visitorAccounts.map(v=>v.id),denied,
   blank.visitorAccounts.length,store().visitorAccounts[0].name];
 });
 assert.deepEqual(switched,[1,tail,5,['G-000001'],true,0,'更名后的访客']);

 // Keep the buyer suspended while an administrator revokes access. Its old
 // wallet tag is still current, so only the profile anchor prevents the debit.
 const revoked=await a.evaluate(async()=>{
  await start();
  const row=await find('tail@example.org');
  await commands.changeGuestStatus(store(),admin(),row,'停用');
  let stale=false;
  try{await commands.changeGuestStatus(store(),admin(),row,'启用')}catch{stale=true}
  return [stale,(await summary()).active];
 });
 assert.deepEqual(revoked,[true,count-2]);
 const blocked=await b.evaluate(async()=>{
  const s=store(),v=s.visitorAccounts[0];
  let rejected=false,login=false;
  try{
   repo.saveProject({...s,visitorAccounts:[{...v,points:4,ledger:[{orderId:'stale',amount:-1,time:new Date().toISOString()}]}]});
   await repo.flushLearningWrites();
  }catch{rejected=true}
  await start('',v.id);
  try{await commands.authenticateGuest(store(),'tail@example.org',false,'Visitor@2026',true)}catch{login=true}
  return [rejected,login,store().visitorAccounts.length];
 });
 assert.deepEqual(blocked,[true,true,0]);
 await a.evaluate(async()=>{
  const row=await find('tail@example.org');
  await commands.changeGuestStatus(store(),admin(),row,'启用');
 });
 // A pair of tabs submits the same contact concurrently. The unique contact
 // key must abort the losing profile and wallet, even after both preflights.
 for(const p of [a,b])await p.evaluate(async()=>{
  await start('');
  window.credential=await auth.makeVisitorCredential('same@example.org','Visitor@2026');
  await commands.checkGuestContact(store(),credential.email);
 });
 const registered=await Promise.allSettled([a,b].map(p=>p.evaluate(()=>commands.registerGuest(store(),'同一联系人',credential))));
 assert.equal(registered.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(registered));
 for(const p of [a,b])await p.evaluate(async()=>{
  await start();
  const before=store(),id=person(n-1);
  window.turn=await points.withPoints(before,'额度与兑换码',async({table,space})=>{
   const {view,cells}=await guests.guestRead(table,space,before,[id]);
   const next=allocation.allocateVisitorPoints(view,admin(),id,3,'same');
   return db.patchFor(commerce.commerceChanges(view,next,cells),cells);
  });
 });
 const granted=await Promise.allSettled([a,b].map(p=>p.evaluate(()=>repo.commitActivity(store(),turn))));
 assert.equal(granted.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(granted));
 await ctx.setOffline(false);
 const recovered=await a.evaluate(async()=>{
  await start();
  const current=store(),stats=await summary();
  const registered=await commands.guestDirectoryPage(current,1,'姓名','same@example.org',signal);
  const row=await commands.guestDetail(current,person(n-1),signal);
  const ledger=await points.ledgerPage(current,1,undefined,signal,{id:person(n-1),role:'访客端'});
  const adminEntries=[],allocated=[];
  await visits.visitCommerce(current,'A001','visitor',r=>{adminEntries.push(r.orderId)},signal,{mode:'admin'});
  await visits.visitVisitorAllocations(current,'A001',r=>{allocated.push(r.orderId)},signal);
  return [stats,registered.total,row.row.visitor.points,ledger.rows[0].name,ledger.total,adminEntries,allocated];
 });
 assert.deepEqual(recovered,[{count:count+1,active:count,units:90000},1,8,'更名后的访客',2,
  ['allocation:same','opening:'+tail],['allocation:same']]);
 console.log('Visitor entity migration, bounded reads, account switching, revocation, concurrent registration and offline settlement passed',count);
}finally{
 await browser?.close();
 await server.close();
}
