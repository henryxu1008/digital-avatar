import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-points-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
const count=process.argv.includes('--scale')?100000:1050;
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
 const page=await ctx.newPage();
 await page.goto(origin+'/fixture');
 await page.evaluate(async({key,session})=>{
  Object.assign(window,{key,session,repo:await import('/src/local-persistence.ts'),ids:await import('/src/identity.ts'),
   db:await import('/src/learning-database.ts'),wallet:await import('/src/student-wallet.ts'),historyApi:await import('/src/account-history.ts'),
   credits:await import('/src/credit-governance.ts'),commands:await import('/src/points-distribution.ts'),
   read:await import('/src/points-query.ts'),accounts:await import('/src/points-accounts.ts'),
   records:await import('/src/points-records.ts'),historyDb:await import('/src/history-storage.ts'),
   remote:await import('/src/points-remote-awards.ts'),schedule:await import('/src/directory-automation.ts'),engine:await import('/src/credit-automation-engine.ts')});
  window.open=async(actor='A001',mode='finance')=>{
   sessionStorage.setItem(session,actor);
   const opened=await repo.openLocalProject();
   if(opened.issue)throw Error(opened.issue);
   return repo.selectProjectAccount(actor,mode);
  };
  window.signal=new AbortController().signal;
  window.s=repo.currentProject;
 },{key:STORE_KEY,session:SESSION_KEY});
 const seed=await page.evaluate(async n=>{
  const store=ids.initialStore(),template=store.users.find(u=>u.id==='S001');
  for(let i=0;i<295;i++){
   const id='points-'+i;
   store.users.push({...template,id,name:'学生'+i,studentNumber:'PN'+i,phone:'P'+i,createdAt:new Date().toISOString()});
   store.personal[id]=ids.emptyPersonal();
  }
  const person=store.personal['points-294'];
  person.points=n;
  person.ledger=Array.from({length:n},(_,i)=>({id:1700000000000+n-i,amount:1,reason:'积分'+i,walletKind:'赠送'}));
  store.visitorAccounts=[{id:'V001',name:'小林',status:'启用',points:0,ledger:[]}];
  store.creditCodes=[{code:'ONCE-123',amount:8,kind:'赠送',limit:1,enabled:true,createdAt:new Date().toISOString(),expiresAt:'2100-01-01T00:00:00.000Z'}];
  store.creditDistributionJobs=Array.from({length:85},(_,i)=>({
   id:'job-'+i,role:'学生端',scopeLabel:'任务'+i,actorId:'A001',amount:2,sequence:1,batchIds:['job-'+i+':1'],
   recipients:[{id:'points-294',name:'学生294',status:'success'}],createdAt:new Date(1690000000000-i).toISOString(),updatedAt:new Date().toISOString()
  }));
  const total=store.users.filter(u=>['学生端','教师端'].includes(u.role)).reduce((n,u)=>n+(store.personal[u.id]?.points??0),0)+(store.visitorAccounts??[]).reduce((n,v)=>n+v.points,0);
  await repo.replaceProject(await repo.replacementBaseline(),store);
  const view=await open();
  const raw=localStorage.getItem(key);
  return {total,users:view.users.length,personal:Object.keys(view.personal).length,jobs:view.creditDistributionJobs.length,leak:raw.includes('creditDistributionJobs')};
 },count);
 assert.ok(seed.users<20&&seed.personal<20&&!seed.jobs&&!seed.leak,JSON.stringify(seed));
 await ctx.setOffline(true);
 const result=await page.evaluate(async n=>{
  const original=IDBObjectStore.prototype.get,counted={wallet:0,bank:0,job:0};
  IDBObjectStore.prototype.get=function(key){
   if(Array.isArray(key)&&typeof key[1]==='string'){
    if(key[1].startsWith('wallet:'))counted.wallet++;
    if(key[1].startsWith('bank:'))counted.bank++;
    if(key[1].startsWith('act-creditDistributionJobs:'))counted.job++;
   }
   return original.call(this,key);
  };
  const view=s(),accounts=await read.accountsPage(view,1,'','',signal);
  const ledger=await read.ledgerPage(view,Math.floor(n/15),undefined,signal);
  const selected=await read.ledgerPage(view,Math.ceil(n/15),undefined,signal,{id:'points-294',role:'学生端'});
  if(selected.total!==n||selected.rows.at(-1).reason!=='积分'+(n-1))throw Error('owner ledger deep page missing');
  const actor=ids.activeUser(view,'A001');
  const adminTotal=historyApi.historyTotal(view,actor,'ledger');
  let owner;
  await historyApi.visitAccountHistory(view,actor,'ledger',(_row,id)=>{owner=id;return false},signal,{offset:n-1});
  if(adminTotal<n||owner!=='points-294')throw Error('cross-page admin ledger missing');
  const jobs=await commands.jobPage(view,9,signal);
  const rows=await records.allocationRecordsPage(view,{role:'',source:'',from:'',to:'',query:''},9,signal);
  IDBObjectStore.prototype.get=original;
  const detail=await records.allocationRecordDetail(view,rows.rows[0].summary,signal);
  return {balance:accounts.balance,count:accounts.rows.length,ledger:ledger.rows.length,total:ledger.total,owner:ledger.rows.at(-1).id,
   jobs:jobs.total,jobsLast:jobs.rows.length,receipts:rows.total,recipient:detail.recipients[0].id,counted};
 },count);
 assert.equal(result.balance,seed.total);
 assert.equal(result.count,15);assert.equal(result.ledger,15);assert.ok(result.total>=count);assert.equal(result.owner,'points-294');
 assert.deepEqual(result.counted,{wallet:0,bank:0,job:0});assert.equal(result.jobs,85);assert.equal(result.jobsLast,5);
 assert.ok(result.receipts>=85);assert.equal(result.recipient,'points-294');
 // Two disjoint bank rows can pass per-account CAS together. The last code
 // use must be reserved within the same transaction as the balance delta.
 const race=await page.evaluate(async()=>{
  const store=s(),{space}=repo.historyContext(store);
  const patches=await Promise.all(['points-0','points-1'].map(id=>historyDb.useTable('readonly',async table=>{
   const {view,cells}=await accounts.readWallets(table,space,store,[id]);
   const next=wallet.redeemWalletCode(view,ids.activeUser(view,id),'ONCE-123');
   if(next===view)throw Error('unexpectedly unavailable');
   return db.patchFor(accounts.walletChanges(view,next,cells),cells);
  })));
  const results=await Promise.all(patches.map(p=>db.transact(space,[p],()=>{},store).then(()=>'ok',e=>{if(e instanceof db.StoreConflict)return 'conflict';throw e})));
  const view=await open();
  const totals=await read.accountsPage(view,1,'','',signal);
  return [results.sort(),credits.codeUses(view,'ONCE-123'),totals.balance];
 });
 assert.deepEqual(race,[['conflict','ok'],1,seed.total+8]);
 const resumed=await page.evaluate(async()=>{
  const store=await open('A001','distribution');
  await commands.startJob(store,{id:'offline',role:'学生端',recipientIds:['points-0','points-294'],amount:3,scopeLabel:'离线'});
  const pending=await commands.prepareDistribution(s(),'offline');
  const {space}=repo.historyContext(s());
  const original=IDBObjectStore.prototype.put;
  let interrupted=false;
  try{
   IDBObjectStore.prototype.put=function(v,key){
    if(!interrupted&&key?.[1]===16&&key[2]==='entries'){
     interrupted=true;
     this.transaction.abort();
    }
    return original.call(this,v,key);
   };
   await db.transact(space,[pending.patch],()=>{},s());
  }catch(e){if(!interrupted)throw e}
  finally{IDBObjectStore.prototype.put=original}
  const after=await open('A001','distribution');
  const before=(await commands.jobDetail(after,'offline',signal)).sequence;
  const retry=await commands.advanceDistribution(after,'offline');
  const duplicate=await commands.advanceDistribution(s(),'offline');
  const value=await read.accountsPage(s(),1,'','',signal);
  const receipts=await records.allocationRecordsPage(s(),{role:'',source:'',from:'',to:'',query:'offline'},1,signal);
  return [interrupted,before,retry.counts.success,duplicate.counts.success,value.balance,receipts.total];
 });
 assert.deepEqual(resumed,[true,0,2,2,seed.total+14,1]);
 await ctx.setOffline(false);
 const automatic=await page.evaluate(async()=>{
  const store=await open('A001','distribution');
  const rule=engine.defaultCreditAutomation();
  rule.enabled=true;rule.registration.学生端=1;rule.monthly.学生端=2;
  const preview=await schedule.previewAutomation(store,rule,'学生29','学生端',1,signal);
  const all=await schedule.previewAutomation(store,rule,'','',0,signal);
  repo.saveProject({...store,creditAutomationActorId:'A001',creditAutomationRule:rule});
  await repo.flushLearningWrites();
  let turns=0,issued=0;
  for(;turns<10;turns++){
   const plan=await repo.prepareLocalAutomation(s());
   if(!plan)break;
   issued+=plan.next.creditAutomationAwards.length;
   plan.commit();
   await repo.flushLearningWrites();
  }
  const after=await open();
  const balance=(await read.accountsPage(after,1,'','',signal)).balance;
  const again=await repo.prepareLocalAutomation(after);
  return {turns,issued,expected:all.count,preview:preview.awards.length,matched:preview.matched,amount:all.total,balance,repeated:!!again};
 });
 assert.ok(automatic.turns>=2&&automatic.turns<10,JSON.stringify(automatic));
 assert.equal(automatic.issued,automatic.expected);assert.equal(automatic.balance,seed.total+14+automatic.amount);
 assert.equal(automatic.repeated,false);assert.ok(automatic.matched>10&&automatic.preview>0&&automatic.preview<=10);
 const sync=await page.evaluate(async()=>{
  const store=await open('A001','distribution');
  const awards=['points-294','V001'].map((id,i)=>({id:'auto:sync:'+id,accountId:id,role:i?'访客端':'学生端',period:'2026-12',
   kind:'monthly',amount:12,lines:[{label:'补录',amount:12}],createdAt:new Date().toISOString(),ruleVersion:'old'}));
  const before=await remote.checkRemoteAwards(store,awards,signal);
  await remote.syncRemoteAwards(store,ids.activeUser(store,'A001'),awards);
  const after=await remote.checkRemoteAwards(s(),awards,signal);
  const balance=(await read.accountsPage(s(),1,'','',signal)).balance;
  return [before.eligible.size,after.eligible.size,after.known.size,balance];
 });
 assert.deepEqual(sync,[2,0,2,automatic.balance+24]);
 console.log('Paged points, one-use code concurrency, offline rollback/retry and automatic grant cursor passed',count);
}finally{await browser?.close();await server.close()}
