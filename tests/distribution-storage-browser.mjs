import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-distribution-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
const count=process.argv.includes('--scale')?100000:1201;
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
 const initial=await page.evaluate(async({count,session,key})=>{
  Object.assign(window,{count,session,key,repo:await import('/src/local-persistence.ts'),ids:await import('/src/identity.ts'),
   commands:await import('/src/points-distribution.ts'),activity:await import('/src/activity-records.ts'),
   roster:await import('/src/roster-records.ts'),guests:await import('/src/visitor-store.ts'),
   historyDb:await import('/src/history-storage.ts'),records:await import('/src/points-records.ts'),
   remote:await import('/src/points-remote-awards.ts'),schedule:await import('/src/directory-automation.ts'),
   engine:await import('/src/credit-automation-engine.ts'),signal:new AbortController().signal});
  window.mount=async(actor='A001')=>{
   sessionStorage.setItem(session,actor);
   const opened=await repo.openLocalProject();
   if(opened.issue)throw Error(opened.issue);
   return repo.selectProjectAccount(actor,'distribution');
  };
  window.s=repo.currentProject;
  window.person=i=>'guest-'+String(i).padStart(6,'0');
  window.filter={role:'访客端',cls:'',org:'',query:'',page:0,onlySelected:false};
  window.request={id:'offline-school',scopeLabel:'全选访客',role:filter.role,amount:1.25,recipientIds:[]};
  window.dbRead=fn=>historyDb.useTable('readonly',table=>fn(table,repo.historyContext(s()).space));
  const store=ids.initialStore(),now=new Date().toISOString();
  store.visitorAccounts=Array.from({length:count},(_,i)=>({id:person(i),name:'访客'+i,status:'启用',points:0,ledger:[],createdAt:now}));
  store.visitorAccounts.push({id:'V001',name:'Disabled',status:'停用',points:0,ledger:[]});
  // Imported failures straddling the retry batch boundary, including an
  // absent owner who must fail just once per retry pass.
  store.creditDistributionJobs=[{...request,id:'retry',amount:2,actorId:'A001',createdAt:now,updatedAt:now,sequence:0,batchIds:[],
   recipients:Array.from({length:1002},(_,i)=>({id:i?person(i):'absent',name:'访客'+i,status:'failed',error:'未入账'}))}];
  await repo.replaceProject(await repo.replacementBaseline(),store);
  const view=await mount();
  return {mounted:view.visitorAccounts?.length??0,jobs:view.creditDistributionJobs?.length??0,partial:activity.activityPartial(view,'creditDistributionJobs')};
 },{count,session:SESSION_KEY,key:STORE_KEY});
 assert.deepEqual(initial,{mounted:0,jobs:0,partial:true});
 await ctx.setOffline(true);
 const selected=await page.evaluate(async()=>{
  let draft=await commands.editSelection(s(),filter,'include',signal);
  const changed=await Promise.allSettled([0,1].map(i=>commands.editSelection(s(),{...filter,draft},{id:person(i),checked:true},signal)));
  const rejected=changed.filter(r=>r.status==='rejected'&&r.reason instanceof historyDb.StoreConflict).length;
  draft=changed.find(r=>r.status==='fulfilled').value;
  const deep=await commands.recipientPage(s(),{...filter,draft,onlySelected:true,page:Math.ceil(count/10)-1},signal);
  window.selected={...request,draft};
  const preview=await commands.previewJob(s(),selected,Math.ceil(count/20)-1,signal);
  const old=s();
  await mount('S001');
  const denied=await Promise.all([old,s()].map(store=>commands.previewJob(store,selected,0,signal).then(()=>false,()=>true)));
  await mount();
  return {count:draft.count,token:JSON.stringify(draft).length,rejected,deep:deep.rows.at(-1)?.id,checked:deep.checked.size,last:preview.ids.at(-1),denied};
 });
 const last='guest-'+String(count-1).padStart(6,'0');
 assert.ok(selected.token<250&&selected.checked>0);
 assert.deepEqual([selected.count,selected.rejected,selected.deep,selected.last,selected.denied],[count,1,last,last,[true,true]]);
 const created=await page.evaluate(async()=>{
  const add=IDBObjectStore.prototype.add;
  let aborted=false,written=0;
  IDBObjectStore.prototype.add=function(value,key){
   if(typeof key?.[1]==='string'&&key[1].startsWith('roster-member:')&&++written===65)this.transaction.abort();
   return add.call(this,value,key);
  };
  try{await commands.startJob(s(),selected)}catch{aborted=true}finally{IDBObjectStore.prototype.add=add}
  const absent=!(await commands.jobDetail(s(),request.id,signal));
  const retained=(await commands.previewJob(s(),selected,0,signal)).ids.length;
  await commands.startJob(s(),selected);
  const consumed=await commands.previewJob(s(),selected,0,signal).then(()=>false,()=>true);
  const head=await dbRead(async(table,space)=>{
   await roster.validateRosters(table,space);
   const key=activity.activityKey('creditDistributionJobs',request.id);
   return new Promise(resolve=>{table.get([space,key]).onsuccess=e=>resolve(e.target.result.value)});
  });
  const get=IDBObjectStore.prototype.get,all=IDBObjectStore.prototype.getAll;
  let fetched=0;
  IDBObjectStore.prototype.get=function(k){
   if(typeof k?.[1]==='string'&&k[1].startsWith('roster-member:'))fetched++;
   return get.call(this,k);
  };
  IDBObjectStore.prototype.getAll=function(range,limit){
   if(typeof range?.lower?.[1]==='string'&&range.lower[1].startsWith('roster-member:'))fetched+=limit??Infinity;
   return all.call(this,range,limit);
  };
  let tail;
  try{tail=await commands.jobDetail(s(),request.id,signal,Math.ceil(count/20)-1,'pending')}
  finally{IDBObjectStore.prototype.get=get;IDBObjectStore.prototype.getAll=all}
  return {aborted,written,absent,retained,consumed,header:head.row.recipients.length,total:head.roster.counts.total,
   leaked:localStorage.getItem(key).includes(person(count-1)),last:tail.recipients.at(-1).id,fetched};
 });
 assert.deepEqual(created,{aborted:true,written:65,absent:true,retained:20,consumed:true,header:0,total:count,leaked:false,last,fetched:count%20||20});
 const result=await page.evaluate(async()=>{
  const view=s(),id=request.id;
  const turns=await Promise.all([0,1].map(()=>commands.prepareDistribution(view,id)));
  const committed=await Promise.allSettled(turns.map(t=>repo.commitActivity(view,t.patch)));
  const after=await mount();
  const progress=await commands.jobDetail(after,id,signal,49,'success');
  const stats=await dbRead((table,space)=>guests.guestTotals(table,space));
  const searched={role:'访客端',source:'manual',query:person(999),from:'',to:''};
  const list=await records.allocationRecordsPage(s(),searched,1,signal);
  const detail=await records.allocationRecordDetail(s(),list.rows[0].summary,signal,49);
  let chunks=0,accounts=0;
  await records.exportAllocations(s(),searched)(batch=>{
   if(batch.recipients.length>64)throw Error('unbounded export');
   chunks++;accounts+=batch.recipients.length;
  },signal,0);
  const resumed=await commands.advanceDistribution(s(),id);
  await dbRead(roster.validateRosters);
  return {successes:committed.filter(r=>r.status==='fulfilled').length,total:progress.counts.total,
   success:progress.counts.success,deep:progress.recipients.at(-1).id,balance:stats.units/10000,
   list:list.total,detail:detail.recipients.length,tail:detail.recipients.at(-1).id,chunks,accounts,resumed:resumed.counts.success};
 });
 assert.deepEqual(result,{successes:1,total:count,success:1000,deep:'guest-000999',balance:1250,
  list:1,detail:20,tail:'guest-000999',chunks:16,accounts:1000,resumed:Math.min(count,2000)});
 await ctx.setOffline(false);
 const retry=await page.evaluate(async()=>{
  const first=await commands.advanceDistribution(s(),'retry',true);
  const state=await mount();
  await dbRead(roster.validateRosters);
  const remaining=await commands.jobDetail(state,'retry',signal,0,'pending');
  const second=await commands.advanceDistribution(state,'retry');
  const again=await commands.advanceDistribution(s(),'retry');
  const after=await dbRead((table,space)=>guests.guestLabel(table,space,person(1001)));
  return [first.counts,remaining.recipients.map(r=>r.id),second.counts,again.counts,after.points];
 });
 const completed={failed:1,pending:0,success:1001,total:1002};
 assert.deepEqual(retry,[{failed:1,pending:2,success:999,total:1002},['guest-001000','guest-001001'],completed,completed,3.25]);
 const linked=await page.evaluate(()=>dbRead(async(table,space)=>{
  const owner=person(1001);
  const entries=async lane=>{
   const p=roster.rosterIndex(space,'owner',lane,owner);
   const keys=await new Promise((resolve,reject)=>{
    const req=table.getAllKeys(IDBKeyRange.bound(p,[...p,[]]),10);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
   });
   return keys.map(key=>key.at(-1));
  };
  return [await entries('creditDistributionJobs'),await entries('creditAllocationBatches')];
 }));
 assert.deepEqual(linked,[['offline-school','retry'],['offline-school:2','retry:2']]);
 if(count<10000){
  const repeated=await page.evaluate(async()=>{
   const draft=await commands.editSelection(s(),filter,'include',signal);
   const duplicate=await commands.previewJob(s(),{...request,id:'repeated',draft},1,signal);
   const without=await commands.editSelection(s(),{...filter,draft,query:person(0)},'exclude',signal);
   const distinct=await commands.previewJob(s(),{...request,id:'different',draft:without},0,signal);
   const visible=await commands.recipientPage(s(),{...filter,draft:without,query:person(0)},signal);
   return [duplicate.matching,distinct.matching,without.count,visible.total,visible.inFilter];
  });
  assert.deepEqual(repeated,[true,false,count-1,1,0]);
  const grants=await page.evaluate(async()=>{
   const owner=person(count-1);
   const awards=[{id:'auto:sync:'+owner,accountId:owner,role:'访客端',period:'2026-12',kind:'monthly',
    amount:3,lines:[{label:'补录',amount:3}],createdAt:new Date().toISOString(),ruleVersion:'sync'}];
   const before=await remote.checkRemoteAwards(s(),awards,signal);
   await remote.syncRemoteAwards(s(),ids.activeUser(s(),'A001'),awards);
   const known=await remote.checkRemoteAwards(s(),awards,signal);
   const rule=engine.defaultCreditAutomation();
   rule.enabled=true;rule.registration.访客端=1;
   const all=await schedule.previewAutomation(s(),rule,'','访客端',0,signal);
   repo.saveProject({...s(),creditAutomationActorId:'A001',creditAutomationRule:rule});
   await repo.flushLearningWrites();
   let turns=0;
   while(turns<10){
    const plan=await repo.prepareLocalAutomation(s());
    if(!plan)break;
    plan.commit();
    await repo.flushLearningWrites();
    turns++;
   }
   await mount();
   const after=await dbRead((table,space)=>guests.guestLabel(table,space,owner));
   return [before.eligible.size,known.known.size,all.matched,turns,after.points];
  });
  assert.deepEqual(grants,[1,1,count,Math.ceil(count/256),5.25]);
 }
 console.log('Paged distribution, frozen selection, rollback, account switching and offline concurrent retry passed',count);
}finally{await browser?.close();await server.close()}
