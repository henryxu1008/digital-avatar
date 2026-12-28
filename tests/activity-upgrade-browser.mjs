import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';

const server=await createServer({cacheDir:'node_modules/.vite-activity-upgrade',logLevel:'error',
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
   window.visit=i=>({id:'visit-'+i,ownerId:'S001',avatarId:101,productId:'p',time:'2026-09-01T10:00:00Z'});
   window.openProject=async()=>{const {store,issue}=await repo.openLocalProject();if(issue)throw Error(issue);return store};
  });
  return page;
 }
 const a=await tab(),b=await tab();
 await b.evaluate(async()=>{window.ledgerIndex=await import('/src/ledger-index.ts')});
 const seed=await a.evaluate(async()=>{
  const store=await openProject(),before=await repo.portableProject(store);
  const data=root(),space=data.__learning.space;
  // Restore a physical v6 layout. Its activity arrays belong only to the
  // JSON root. Other catalogs, wallet receipts and directory rows stay live.
  for(const lane of activity.activityLanes)if(before[lane])data[lane]=before[lane];
  data.pageVisits=Array.from({length:193},(_,i)=>visit(i));
  data.__learning.version=6;
  await db.useTable('readwrite',t=>{
   t.delete(IDBKeyRange.bound([space,14],[space,18],false,true));
   t.delete(IDBKeyRange.bound([space,'act-'],[space,'act-\uffff']));
   t.delete([space,activity.shapeKey]);
   return read(t.transaction);
  });
  localStorage.setItem(key,JSON.stringify(data));
  const add=IDBObjectStore.prototype.add;
  let writes=0,aborted=false;
  IDBObjectStore.prototype.add=function(v,k){
   const req=add.call(this,v,k);
   if(v?.key?.startsWith('act-pageVisits:')&&++writes===70)
    req.addEventListener('success',()=>{aborted=true;this.transaction.abort()});
   return req;
  };
  try{
   const opened=await repo.openLocalProject();
   const target=(await get([space,21])).space;
   const checkpoint=await get([target,14]);
   return {aborted,failed:!!opened.issue,version:root().__learning.version,legacy:root().pageVisits.length,
    count:checkpoint.counts.pageVisits,visible:checkpoint.ready,last:!!await get([target,activity.activityKey('pageVisits','visit-69')])};
  }finally{IDBObjectStore.prototype.add=add}
 });
 assert.deepEqual(seed,{aborted:true,failed:true,version:6,legacy:193,count:64,visible:false,last:false});
 await a.close();
 const c=await tab();
 await ctx.setOffline(true);
 const resumed=await b.evaluate(async()=>{
  const add=IDBObjectStore.prototype.add;
  let writes=0;
  IDBObjectStore.prototype.add=function(v,k){if(v?.key?.startsWith('act-pageVisits:'))writes++;return add.call(this,v,k)};
  try{
   const s=await openProject(),data=root(),ctx=repo.historyContext(s);
   const copy=await repo.portableProject(s);
   return {version:data.__learning.version,writes,inRoot:activity.activityLanes.filter(k=>Object.hasOwn(data,k)),
    mounted:s.pageVisits?.length,partial:activity.activityPartial(s,'pageVisits'),count:activity.activityCount(s,'pageVisits'),
    first:copy.pageVisits[0].id,last:copy.pageVisits.at(-1).id,space:ctx.space};
  }finally{IDBObjectStore.prototype.add=add}
 });
 const {space,...facts}=resumed;
 assert.deepEqual(facts,{version:8,writes:129,inRoot:[],mounted:0,partial:true,count:193,first:'visit-0',last:'visit-192'});
 await c.evaluate(async()=>{await openProject()});
 // Two independently loaded activity lists can prepend without replacing
 // each other. Retrying the same primary ID cannot increment a second time.
 async function prepend(page,id){
  return page.evaluate(async id=>{
   const s=repo.currentProject(),ctx=repo.historyContext(s);
   const change=activity.activityChange('pageVisits',visit(id),-id);
   const p=records.patchFor([change],new Map());
   try{await repo.commitActivity(s,p);return true}catch(e){if(e instanceof db.StoreConflict)return false;throw e}
  },id);
 }
 assert.deepEqual(await Promise.all([prepend(b,500),prepend(c,501)]),[true,true]);
 await b.evaluate(()=>repo.flushLearningWrites());
 assert.equal(await prepend(b,500),false);
 const checked=await b.evaluate(async()=>{
  const original=await openProject(),source=await repo.portableProject(original);
  const raw=localStorage.getItem(key),blob=await archive.backupBlob(original);
  const incomplete=blob.slice(0,blob.size-40);
  let failed=false;
  try{await archive.restoreBackupFile(incomplete,()=>true)}catch{failed=true}
  const intact=localStorage.getItem(key)===raw;
  await archive.restoreBackupFile(blob,()=>true);
  const restored=repo.currentProject(),copy=await repo.portableProject(restored);
  const ctx=repo.historyContext(restored);
  return {count:activity.activityCount(restored,'pageVisits'),values:copy.pageVisits.slice(0,2).map(v=>v.id),
   unchanged:JSON.stringify(copy.pageVisits)===JSON.stringify(source.pageVisits),failed,intact,space:ctx.space,
   rootHasData:activity.activityLanes.some(k=>Object.hasOwn(root(),k))};
 });
 assert.notEqual(checked.space,space);
 assert.deepEqual({...checked,space:undefined},{space:undefined,count:195,values:['visit-501','visit-500'],unchanged:true,
  failed:true,intact:true,rootHasData:false});
 // A different v6 root can replace a suspended import in the same space.
 // Persist an inline editor patch, then fail the very last publication.
 const failedPublish=await b.evaluate(async()=>{
  const old=root(),space=old.__learning.space;
  const userKey='dir-users:'+JSON.stringify(['S001']);
  const cell=await get([space,userKey]),value=structuredClone(cell.value);
  value.row.name='Edited during upgrade';
  const patch=records.patchFor([{key:userKey,value}],new Map([[userKey,cell]]));
  const sequence=(await get([space])).sequence;
  old.__learning={space,version:6,pending:[patch]};
  old.pageVisits=[visit(900),visit(901)];
  const write=Storage.prototype.setItem;
  const raw=JSON.stringify(old);
  localStorage.setItem(key,raw);
  let stopped=false;
  Storage.prototype.setItem=function(k,v){
   if(k===key&&JSON.parse(v).__learning.version===8){stopped=true;throw new DOMException('quota','QuotaExceededError')}
   return write.call(this,k,v);
  };
  try{
   const failed=await repo.openLocalProject();
   const head=await get([(await get([space,21])).space]);
   if((await get([space])).sequence!==sequence)throw Error('Changed the active legacy generation');
   return {failed:!!failed.issue,stopped,raw:localStorage.getItem(key)===raw,replayed:head.last===patch.id,delta:head.sequence-sequence,seq:head.sequence};
  }finally{Storage.prototype.setItem=write}
 });
 assert.deepEqual({...failedPublish,seq:undefined},{failed:true,stopped:true,raw:true,replayed:true,delta:1,seq:undefined});
 const replay=await c.evaluate(async()=>{
  const s=await openProject(),ctx=repo.historyContext(s);
  return {pointer:root().__learning.version,seq:ctx.sequence,edited:s.users.find(u=>u.id==='S001').name,
   pending:!!root().__learning.pending,visits:s.pageVisits.map(v=>v.id)};
 });
 assert.deepEqual(replay,{pointer:8,seq:failedPublish.seq,edited:'Edited during upgrade',pending:false,visits:['visit-900','visit-901']});
 // Replacing the v6 source without changing the database sequence must
 // invalidate its checkpoint. One task can still have a school-sized roster.
 const changed=await c.evaluate(async()=>{
  const data=root(),space=data.__learning.space,time='2026-09-01T10:00:00Z';
  data.__learning.version=6;
  data.pageVisits=[visit(902)];
  data.creditDistributionJobs=[{id:'school',role:'学生端',amount:1,scopeLabel:'school',actorId:'A001',
   createdAt:time,updatedAt:time,sequence:1,batchIds:[],recipients:Array.from({length:1000},(_,i)=>({id:'s'+i,name:'S'+i,status:'pending'}))}];
  localStorage.setItem(key,JSON.stringify(data));
  const view=await openProject(),copy=await repo.portableProject(view);
  return {seq:repo.historyContext(view).sequence,visits:view.pageVisits.map(r=>r.id),
   count:activity.activityCount(view,'creditDistributionJobs'),loaded:view.creditDistributionJobs.length,
   size:copy.creditDistributionJobs[0].recipients.length};
 });
 assert.deepEqual(changed,{seq:failedPublish.seq,visits:['visit-902'],count:1,loaded:0,size:1000});
 // Two small-school reviewers can finish different learners in the same
 // assignment. Each stale view believes the other learner is still pending.
 const balances=await b.evaluate(async()=>{
  const s=ids.initialStore(),first=s.users.find(u=>u.id==='S001');
  s.users.push({...first,id:'S912',phone:'13800000991',studentNumber:'A002'});
  s.personal.S912=ids.emptyPersonal();
  s.experimentAssignments=[{id:'pair',templateId:'template',title:'pair',teacherId:'T001',dueDate:'2027-01-01',
   guide:'guide',references:'references',acceptance:'criteria',platformRewards:true,rewardPoints:8,teacherRewardPoints:3}];
  const submittedAt='2026-12-01T01:00:00.000Z';
  s.experimentRuns=['S001','S912'].map(studentId=>({id:studentId,studentId,assignmentId:'pair',status:'待平台终验',submittedAt,
   submissions:[{submittedAt,result:'done',attachments:[],evidence:[]}],reviews:[{stage:'teacher',passed:true,submissionAt:submittedAt}]}));
  s.demoExperimentsSeeded=true;
  await repo.replaceProject(await repo.replacementBaseline(),s);
  return ['S001','S912','T001'].map(id=>s.personal[id].points);
 });
 async function prepare(page,id){
  await page.evaluate(async id=>{
   const before=await openProject(),actor=ids.activeUser(before,'A001');
   const next=exp.finalizeExperimentReview(before,actor,id,true,'通过验收');
   if(next===before||activity.activityPartial(before,'experimentRuns'))throw Error('expected small directory review');
   window.finish=async()=>{
    try{repo.saveProject(next);await repo.flushLearningWrites();return 'ok'}
    catch(e){if(e instanceof db.StoreConflict)return 'conflict';throw e}
   };
  },id);
 }
 await Promise.all([prepare(b,'S001'),prepare(c,'S912')]);
 assert.equal(await b.evaluate(()=>finish()),'ok');
 assert.equal(await c.evaluate(()=>finish()),'conflict');
 await prepare(c,'S912');
 assert.equal(await c.evaluate(()=>finish()),'ok');
 const rewards=await b.evaluate(async()=>{
  const s=await repo.portableProject(await openProject());
  return ['S001','S912','T001'].map(id=>[s.personal[id].points,s.personal[id].ledger.filter(l=>l.grantId?.startsWith('exp-')).length]);
 });
 assert.deepEqual(rewards,balances.map((balance,i)=>[balance+(i===2?3:8),1]));
 // A history reset removes derived keys as it walks the source cursor.
 // Interrupt it after a full page, then replay the unchanged patch.
 const purge=await b.evaluate(async()=>{
  const store=ids.initialStore(),person=store.personal.S001;
  const rows=Array.from({length:193},(_,i)=>({id:1790000000000-i,amount:1,reason:'entry',walletKind:'赠送'}));
  person.points=rows.length;person.ledger=rows;
  const view=await repo.replaceProject(await repo.replacementBaseline(),store);
  const {space}=repo.historyContext(view);
  const bank='bank:["S001"]',prior=await get([space,bank]);
  const replacement=[{id:1791000000000,amount:rows.length,reason:'opening',walletKind:'赠送'}];
  const patch=records.patchFor([{key:bank,value:ledgerIndex.buildLedgerIndex(replacement),
   history:{kind:'ledger',owner:'S001',clear:true,rows:replacement}}],new Map([[bank,prior]]));
  const count=()=>db.useTable('readonly',t=>Promise.all([[space,1,'ledger','S001'],[space,16,'ledger']].map(p=>
   read(t.count(IDBKeyRange.bound(p,[...p,[]]))))));
  const before=await count();
  const remove=IDBCursor.prototype.delete;
  let removed=0,stopped=false;
  IDBCursor.prototype.delete=function(){
   const request=remove.call(this);
   if(this.key[1]===1&&++removed===67)request.addEventListener('success',()=>this.source.transaction.abort());
   return request;
  };
  try{await records.transact(space,[patch],()=>{},view)}catch{stopped=true}
  finally{IDBCursor.prototype.delete=remove}
  const after=await count();
  await records.transact(space,[patch],()=>{},view);
  const [primary,all]=await count();
  const full=await repo.portableProject(await openProject());
  return {removed,stopped,intact:JSON.stringify(before)===JSON.stringify(after),before:before[0],primary,
   delta:all-before[1],ids:full.personal.S001.ledger.map(l=>l.id)};
 });
 assert.deepEqual(purge,{removed:67,stopped:true,intact:true,before:193,primary:1,delta:-192,ids:[1791000000000]});
 await ctx.setOffline(false);
 console.log('v6 checkpoint, offline resume, concurrent appends, duplicate rollback and interrupted archive passed',facts);
}finally{await browser?.close();await server.close()}
