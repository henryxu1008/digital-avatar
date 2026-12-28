import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {SESSION_KEY} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const count=process.argv.includes('--scale')?100000:160;
const server=await createServer({cacheDir:'node_modules/.vite-experiment-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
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
 const load=async()=>{
  const page=await ctx.newPage();
  await page.goto(origin+'/fixture');
  await page.evaluate(async session=>{
   Object.assign(window,{session,repo:await import('/src/local-persistence.ts'),ids:await import('/src/identity.ts'),
    practice:await import('/src/practice-statistics-query.ts'),runs:await import('/src/experiment-page.ts'),
    roster:await import('/src/experiment-roster-page.ts'),exp:await import('/src/experiments.ts'),activity:await import('/src/activity-records.ts')});
   const get=IDBObjectStore.prototype.get;
   window.loaded=[];window.taskReads=0;
   IDBObjectStore.prototype.get=function(key){
    if(typeof key?.[1]==='string'&&key[1].startsWith('act-experimentRuns:'))loaded.push(key[1]);
    if(key?.[1]===15&&key[2]==='run')window.taskReads++;
    return get.call(this,key);
   };
   window.openAs=async actor=>{
    sessionStorage.setItem(session,actor);
    const state=await repo.openLocalProject();
    if(state.issue)throw Error(state.issue);
    const s=state.store;
    Object.assign(window,{s,user:ids.activeUser(s,actor)});
    return [s.experimentRuns?.length,s.experimentAssignments?.length,activity.activityCount(s,'experimentRuns')];
   };
   window.lookup=options=>practice.readPracticePage(s,user,{view:'details',query:'',status:'',year:'',groupKey:'',page:0,classPage:0,...options});
   window.details=options=>runs.readExperimentPage(s,user,{view:'detail',...options});
   window.prepare=async()=>{
    window.record=(await details({runId:'last'})).store;
    window.paid=exp.finalizeExperimentReview(record,user,'last',true,'通过验收');
    if(paid===record)throw Error('Expected settlement');
    return ['S001','T001'].map(id=>record.personal[id].points);
   };
   window.settle=async()=>{
    try{await runs.saveExperimentPage(record,paid);return 'ok'}catch(e){return String(e)}
   };
  },SESSION_KEY);
  return page;
 };
 const page=await load();
 const rawCount=count+Number(count<100000);
 const start=Date.now();
 await page.evaluate(async n=>{
  const seed=ids.initialStore(),submittedAt='2026-12-01T01:00:00.000Z';
  const proof={submittedAt,result:'private-submission-body',attachments:[],evidence:[]};
  seed.experimentAssignments=[{id:'job',templateId:'template',title:'独立任务',teacherId:'T001',dueDate:'2027-01-01',
   guide:'guide',references:'references',acceptance:'criteria',platformRewards:true,rewardPoints:8,teacherRewardPoints:3}];
  seed.experimentRuns=Array.from({length:n},(_,i)=>({id:i?'r-'+i:'last',assignmentId:'job',studentId:i?'member-'+i:'S001',
   status:i?'已验收':'待平台终验',questions:[],submissions:[proof],result:proof.result,submittedAt,
   reviews:[{stage:'teacher',passed:true,submissionAt:submittedAt}]}));
  const upload={id:'upload',name:'fixture.txt',type:'text/plain',size:5};
  const evidence={id:'linked',title:'关联成果',kind:'学习笔记',createdAt:submittedAt,content:'fixture'};
  Object.assign(seed.experimentRuns[2],{attachments:[upload]});
  Object.assign(seed.experimentRuns[3],{submissions:[{...proof,attachments:[upload]}]});
  Object.assign(seed.experimentRuns[4],{evidence:[evidence]});
  Object.assign(seed.experimentRuns[5],{attachments:[upload],evidence:[evidence]});
  // Across a checkpoint boundary, two legacy submissions to the same
  // assignment still count as one, and the original ranked row wins.
  if(n<100000)seed.experimentRuns.push({...seed.experimentRuns[1],id:'duplicate',questions:[{id:'late'}]});
  seed.selfExperimentRuns=[];seed.demoExperimentsSeeded=true;
  await repo.replaceProject(await repo.replacementBaseline(),seed);
  if(n<100000){
   // A v6 browser can close after the first committed window. Abort a
   // later write inside a real transaction. Neither derived totals nor
   // the row that was aborted may become visible until migration resumes.
   const db=await import('/src/history-storage.ts'),{promisifyRequest:read}=await import('/node_modules/idb-keyval/dist/index.js');
   const root=JSON.parse(localStorage.getItem(ids.STORE_KEY)),space=root.__learning.space;
   for(const key of activity.activityLanes)if(seed[key])root[key]=seed[key];
   root.__learning.version=6;
   await db.useTable('readwrite',t=>{
    t.delete(IDBKeyRange.bound([space,14],[space,18],false,true));
    t.delete(IDBKeyRange.bound([space,'act-'],[space,'act-\uffff']));
    t.delete([space,activity.shapeKey]);
    return read(t.transaction);
   });
   localStorage.setItem(ids.STORE_KEY,JSON.stringify(root));
   const put=IDBObjectStore.prototype.put;
   let interrupted=false;
   IDBObjectStore.prototype.put=function(v,k){
    const req=put.call(this,v,k);
    if(k?.[1]===15&&k[2]==='run'&&k[3]==='r-70'){
     req.addEventListener('success',()=>{interrupted=true;this.transaction.abort()});
    }
    return req;
   };
   try{
    const opened=await repo.openLocalProject();
    const {space:target}=await db.useTable('readonly',t=>read(t.get([space,21])));
    const checkpoint=await db.useTable('readonly',t=>read(t.get([target,14])));
    if(!opened.issue||!interrupted||checkpoint.ready||checkpoint.counts.experimentRuns!==64)throw Error('Partial migration was published');
    if(JSON.parse(localStorage.getItem(ids.STORE_KEY)).experimentRuns.length!==seed.experimentRuns.length)throw Error('Legacy data lost');
   }finally{IDBObjectStore.prototype.put=put}
   await openAs('A001');
   if(JSON.parse(localStorage.getItem(ids.STORE_KEY)).experimentRuns)throw Error('Snapshot still holds experiment records');
  }
  if(n<100000){
   // The previous schema counted only linked evidence. Reopening an
   // existing v8 project must rebuild its compact statistics, not require
   // a new write to every experiment.
   const db=await import('/src/history-storage.ts'),{promisifyRequest:read}=await import('/node_modules/idb-keyval/dist/index.js');
   const {space}=JSON.parse(localStorage.getItem(ids.STORE_KEY)).__learning;
   await db.useTable('readwrite',async t=>{
    const state=await read(t.get([space,14]));t.put({...state,schema:8},[space,14]);
    const keys=await read(t.getAllKeys(IDBKeyRange.bound([space,15,'counts'],[space,15,'counts',[]],false,true)));
    for(const key of keys){const total=await read(t.get(key));t.put({...total,attachments:2},key)}
   });
  }
  loaded.length=0;
 },count);
 console.log('Indexed',count,'experiment runs in',Date.now()-start,'ms');
 const compact=await page.evaluate(async n=>{
  const mount=await openAs('A001');
  const a=await lookup({}),b=await lookup({page:n/20-1}),pending=await lookup({view:'reviews'});
  return {mount,loaded,counts:[a.count,a.totals.accepted,a.totals.pending,a.totals.participants,a.totals.twice,a.totals.questions,a.totals.attachments],
   pages:[a.pageRows.length,b.pageRows.length,new Set([...a.pageRows,...b.pageRows].map(r=>r.id)).size],pending:pending.pageRows.map(r=>r.id),
   body:a.pageRows.some(r=>!!r.submissions?.length||!!r.result)};
 },count);
 assert.deepEqual(compact,{mount:[0,0,rawCount],loaded:[],counts:[count,count-1,1,count,0,0,4],pages:[20,20,40],pending:['last'],body:false});
 const peer=await load();
 const teacher=await peer.evaluate(async()=>{
  await openAs('T001');
  const p=await details({view:'jobs',jobId:'job',progressPage:1});
  return [p.count,p.progressCount,p.store.experimentRuns.length,p.state.totals.get('job').accepted,loaded.length];
 });
 assert.deepEqual(teacher,[1,rawCount,20,rawCount-1,0]);
 const rosterDetails=await peer.evaluate(async()=>{
  window.taskReads=0;
  const p=await details({jobId:'job',roster:true});
  const last=await roster.readExperimentRoster(p.store,user,'job',999999,'',true);
  let locked=false;
  try{await roster.editExperimentRoster(p.store,user,'job',[],['S001'])}catch{locked=true}
  return [p.store.experimentRuns.length,p.store.users.length,last.count,last.index,last.rows.length,
   last.rows.every(r=>r.locked),locked,loaded.length,taskReads];
 });
 assert.equal(rosterDetails[0],0);
 assert.ok(rosterDetails[1]<64&&rosterDetails[8]<=33,JSON.stringify(rosterDetails));
 assert.deepEqual(rosterDetails.slice(2,8),[rawCount,Math.ceil(rawCount/32)-1,rawCount%32||32,true,true,0]);
 const student=await peer.evaluate(async()=>{
  await openAs('S001');
  const p=await details({view:'runs'});
  let denied=false;
  try{await details({runId:'r-1'})}catch{denied=true}
  await openAs('A001');
  return [p.count,p.store.experimentRuns[0].id,denied,p.store.experimentRuns[0].result??null];
 });
 assert.deepEqual(student,[1,'last',true,null]);
 const initial=await page.evaluate(()=>prepare());
 assert.deepEqual(await peer.evaluate(()=>prepare()),initial);
 assert.equal(await page.evaluate(()=>loaded.length),1);
 await ctx.setOffline(true);
 const result=await Promise.all([page,peer].map(tab=>tab.evaluate(()=>settle())));
 assert.equal(result.filter(v=>v==='ok').length,1,JSON.stringify(result));
 const saved=await page.evaluate(async()=>{
  await openAs('A001');
  const {store}=await details({runId:'last'});
  const current=await lookup({});
  const rewards=await details({view:'project',projectId:'template'});
  return {totals:[current.totals.accepted,current.totals.pending],
   rewards:[rewards.paidStudents,rewards.paidTeachers,rewards.totals.accepted,rewards.paid.has('student:last'),rewards.paid.has('teacher:job')],
   repeated:exp.finalizeExperimentReview(store,user,'last',true,'通过验收')===store};
 });
 assert.deepEqual(saved.totals,[count,0]);assert.ok(saved.repeated);
 assert.deepEqual(saved.rewards,[1,1,rawCount,true,true]);
 await ctx.setOffline(false);
 for(const [i,id] of ['S001','T001'].entries()){
  const wallet=await peer.evaluate(async id=>{
   await openAs(id);
   return [s.personal[id].points,s.personal[id].ledger.filter(r=>r.grantId?.startsWith('exp-')).length];
  },id);
  assert.deepEqual(wallet,[initial[i]+(i?3:8),1]);
 }
 if(rawCount!==count){
  const replaced=await page.evaluate(async()=>{
   await openAs('A001');
   const db=await import('/src/learning-database.ts'),key=activity.activityKey('experimentRuns','r-1');
   const {space}=repo.historyContext(s),{entries}=await db.readChanges(space,[key]);
   await db.transact(space,[db.patchFor([{key}],new Map([[key,entries[0]]]))],()=>{});
   await openAs('A001');
   const detail=await lookup({});
   return [detail.count,detail.totals.accepted,detail.totals.twice,detail.totals.questions];
  });
  assert.deepEqual(replaced,[count,count,0,1]);
 }
 // A stale teacher cannot undo a concurrently saved participant change.
 // Only untouched tasks can be removed. The final removal uses the complete
 // acceptance count to settle the teacher exactly once.
 if(count<100000){
  await page.evaluate(async()=>{
   const seed=ids.initialStore();
   seed.experimentAssignments=[{id:'change',templateId:'roster',title:'Roster',teacherId:'T001',dueDate:'2099-01-01',
    guide:'guide',references:'references',acceptance:'criteria',platformRewards:true,teacherRewardPoints:3,studentLimit:68}];
   seed.experimentRuns=Array.from({length:67},(_,i)=>({id:'edit-'+i,assignmentId:'change',studentId:'u'+i,status:i<65?'已验收':'待开始'}));
   seed.demoExperimentsSeeded=true;
   await repo.replaceProject(await repo.replacementBaseline(),seed);
  });
  const prepare=async tab=>tab.evaluate(async()=>{
   await openAs('T001');
   const view=(await details({jobId:'change',roster:true})).store;
   const candidates=await roster.readExperimentRoster(view,user,'change',0,'S001',false);
   window.change=await roster.editExperimentRoster(view,user,'change',['S001'],['u65']);
   return [view.personal.T001.points,candidates.rows.some(r=>r.id==='S001'&&!r.member)];
  });
  const [a,b]=await Promise.all([page,peer].map(prepare));
  assert.deepEqual(a,b);assert.equal(a[1],true);
  const writes=await Promise.all([page,peer].map(t=>t.evaluate(async()=>{
   try{await runs.saveExperimentPage(change.before,change.next);return true}catch{return false}
  })));
  assert.equal(writes.filter(Boolean).length,1);
  const settled=await page.evaluate(async()=>{
   await openAs('T001');
   const view=(await details({jobId:'change',roster:true})).store;
   const members=await roster.removableStudents(view,user,'change');
   const {before,next}=await roster.editExperimentRoster(view,user,'change',[],[...members]);
   await runs.saveExperimentPage(before,next);
   await openAs('T001');
   const result=await details({jobId:'change'});
   return [[...members].sort(),result.state.totals.get('change').total,s.personal.T001.points];
  });
  assert.deepEqual(settled,[['S001','u66'],65,a[0]+3]);
 }
 console.log('Compact pages, role isolation, offline settlement and exactly-once rewards passed');
}finally{
 await browser?.close();
 await server.close();
}
