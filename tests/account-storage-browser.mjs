import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {learningDB} from '../src/history-storage.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-account-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();browser=await chromium.launch();
 const context=await browser.newContext();
 await context.route('**/*',route=>route.request().url()===origin+'/test'?
  route.fulfill({contentType:'text/html',body:'<!doctype html><title>history</title>'}):
  route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 async function tab(){
  const p=await context.newPage();
  await p.goto(origin+'/test');
  await p.evaluate(async({root,account,db})=>{
   Object.assign(window,{root,account,db,
    repo:await import('/src/local-persistence.ts'),community:await import('/src/community.ts'),
    deletion:await import('/src/course-deletion.ts'),
    api:await import('/src/account-history.ts'),records:await import('/src/learning-records.ts'),
    voice:await import('/src/local-voice-credit.ts'),wallet:await import('/src/wallet-allocation.ts'),ledger:await import('/src/ledger-index.ts')});
   window.setAccount=id=>id?sessionStorage.setItem(account,id):sessionStorage.removeItem(account);
   window.openAs=async id=>{
    setAccount(id);
    const {issue,store}=await repo.openLocalProject();
    if(issue)throw Error(issue);
    return store;
   };
   window.person=(s,id=sessionStorage.getItem(account))=>s.users.find(u=>u.id===id);
   window.trace=()=>window.io={rows:0,max:0,history:0,private:0,byKind:{}};
   trace();
   for(const op of ['get','getAll']){
    const original=IDBObjectStore.prototype[op];
    IDBObjectStore.prototype[op]=function(...args){
     const req=original.apply(this,args);
     if(this.transaction.db.name===db)req.addEventListener('success',()=>{
      const rows=op==='getAll'?req.result:[req.result];
      const group=String((args[0]?.lower??args[0])?.[1]??'head').split(':')[0];
      if(rows.length)io.byKind[group]=(io.byKind[group]??0)+rows.length;
      io.rows+=rows.length;io.max=Math.max(io.max,rows.length);
      for(const row of rows){
       if(row?.kind&&row?.owner)io.history++;
       if(row?.key?.includes('"S001"')&&/^(quizzes|progress|tasks?|artifacts?):/.test(row.key))io.private++;
      }
     });
     return req;
    };
   }
   window.pageOf=async(kind,offset=0,extra={})=>{
    const s=repo.currentProject(),rows=[];
    await api.visitAccountHistory(s,person(s),kind,row=>{rows.push(row.id);if(rows.length===15)return false},undefined,{offset,...extra});
    return rows;
   };
   window.debit=(id,n=1)=>{
    const s=repo.currentProject(),p=s.personal.S001;
    const spend={id:ledger.ledgerIndex(p.ledger).maxId+1,amount:-n,reason:'使用'+id,walletParts:{赠送:n}};
    repo.saveProject({...s,personal:{...s.personal,S001:{...p,points:p.points-n,ledger:ledger.prependLedger(p.ledger,spend)}},
     tokenUsage:[{id,userId:'S001',modelId:1,modelName:'local',scene:'task',account:'个人',time:new Date().toISOString(),
      points:n,inputRate:'1',outputRate:'1',inputTokens:8,outputTokens:5},...s.tokenUsage]});
   };
   window.attempt=async promise=>promise.then(()=>true,()=>false);
  },{root:STORE_KEY,account:SESSION_KEY,db:learningDB});
  return p;
 }
 const a=await tab();
 // Real version 2 records, including its localStorage quiz snapshots, duplicate
 // timestamps and global token order. Upgrade once, then measure steady state.
 await a.evaluate(async s=>{
  const owner='S001',p=s.personal[owner],space='original-v2';
  s.users.push({...person(s,owner),id:'S101',phone:'18800998001',name:'其他学生'});
  s.personal.S101={...p,demoArtifactsSeeded:true,points:0,ledger:[],learningArtifacts:[],studioTasks:[]};
  p.demoArtifactsSeeded=true;p.studioTasks=[{id:'old-job',status:'失败'}];p.learningArtifacts=[];
  p.points=50000;
  p.ledger=Array.from({length:50000},(_,i)=>({id:1700000000000-Math.floor(i/2),amount:1,reason:'历史流水'+i}));
  s.tokenUsage=Array.from({length:45000},(_,i)=>({id:'token-'+i,userId:owner,modelId:1,modelName:'local',scene:'task',
   time:new Date(1700000000000-i).toISOString(),account:'个人',inputRate:'1',outputRate:'1',points:1,inputTokens:2,outputTokens:1}));
  s.quizAttempts=Array.from({length:5000},(_,i)=>({id:'quiz-'+i,studentId:owner,courseId:1,questionId:'q',version:1,
   point:'章',question:'测试',options:['a','b'],selected:i%2,correct:0,explanation:'完整解析',createdAt:new Date(1700000000000-i).toISOString()}));
  const open=indexedDB.open(db,1);
  open.onupgradeneeded=()=>open.result.createObjectStore('records');
  await new Promise((resolve,reject)=>{
   open.onsuccess=()=>{
    const conn=open.result,tx=conn.transaction('records','readwrite'),t=tx.objectStore('records');
    t.add({sequence:3,last:'v2',layout:2},[space]);
    for(const r of records.changes(null,s))t.add({...r,tag:space},[space,r.key]);
    tx.oncomplete=()=>{conn.close();resolve()};tx.onabort=()=>reject(tx.error);
   };
   open.onerror=()=>reject(open.error);
  });
  localStorage.setItem(root,JSON.stringify({...records.project(s),__learning:{space,version:2}}));
  setAccount('S101');
 },legacySeedStore());
 const migration=await a.evaluate(async()=>{
  const raw=localStorage.getItem(root),add=IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add=function(row,...args){
   const req=add.call(this,row,...args);
   if(row.kind==='ledger'){
    IDBObjectStore.prototype.add=add;
    req.onsuccess=()=>this.transaction.abort();
   }
   return req;
  };
  const failed=await repo.openLocalProject();
  const unchanged=localStorage.getItem(root)===raw;
  await openAs('S101');
  const data=JSON.parse(localStorage.getItem(root));
  return [!!failed.issue,unchanged,data.__learning.version,Object.hasOwn(data,'quizAttempts')];
 });
 assert.deepEqual(migration,[true,true,8,false]);
 const b=await tab();
 const cold=await b.evaluate(async()=>{
  trace();
  const other=await openAs('S101');
  const first={...io};
  const hidden=await pageOf('ledger');
  const denied=await api.tokenById(other,person(other),'token-44999');
  const stale=person(other);
  trace();
  const current=await repo.selectProjectAccount('S001');
  setAccount('S001');
  return {first,second:io,hidden,denied,previous:await attempt(api.visitAccountHistory(other,stale,'token',()=>{})),
   points:current.personal.S001.points,balance:wallet.spendablePoints(current.personal.S001.ledger),
   count:api.historyTotal(current,person(current),'ledger'),tokens:api.historyTotal(current,person(current),'token'),
   otherCatalog:other.personal.S001.studioTasks,attempts:current.quizAttempts.length};
 });
 assert.equal(cold.first.private,0);
 for(const io of [cold.first,cold.second]){assert.equal(io.history,0);assert.equal(io.byKind[21]??0,0);assert.ok(io.rows<100,JSON.stringify(io));assert.ok(io.max<=64)}
 assert.deepEqual(cold.hidden,[]);assert.equal(cold.denied,undefined);assert.equal(cold.previous,false);
 assert.equal(cold.otherCatalog,undefined);assert.equal(cold.points,50000);assert.equal(cold.balance,50000);
 assert.equal(cold.count,50000);assert.equal(cold.tokens,45000);assert.ok(cold.attempts<10);
 const pages=await b.evaluate(async()=>{
  trace();
  const ledgerPage=await pageOf('ledger',49995),tokenPage=await pageOf('token',44995),quizPage=await pageOf('quiz',4995,{courseId:1});
  return {ledgerPage,tokenPage,quizPage,read:io.history};
 });
 assert.deepEqual(pages.ledgerPage,[1699999975003,1699999975002,1699999975002,1699999975001,1699999975001]);
 assert.deepEqual(pages.tokenPage,Array.from({length:5},(_,i)=>'token-'+(44995+i)));
 assert.deepEqual(pages.quizPage,Array.from({length:5},(_,i)=>'quiz-'+(4995+i)));
 assert.equal(pages.read,15);
 console.log('100,000-row v2 upgrade, abort, unrelated account isolation, summary and indexed deep pages passed',cold.first,cold.second);
 await a.evaluate(()=>openAs('S001').then(()=>true));
 await context.setOffline(true);
 const settle=page=>page.evaluate(async()=>{debit('concurrent');return attempt(repo.flushLearningWrites())});
 const outcomes=await Promise.all([settle(a),settle(b)]);
 assert.equal(outcomes.filter(Boolean).length,1);
 await b.evaluate(()=>openAs('S001').then(()=>true));
 const replay=await b.evaluate(async()=>{
  trace();debit('token-44999');
  const saved=await attempt(repo.flushLearningWrites());
  const s=await openAs('S001');
  return {saved,points:s.personal.S001.points,tokens:api.historyTotal(s,person(s),'token'),count:api.historyTotal(s,person(s),'ledger'),reads:io.history};
 });
 assert.deepEqual(replay,{saved:false,points:49999,tokens:45001,count:50001,reads:0});
 const interrupted=await b.evaluate(async()=>{
  const s=repo.currentProject(),p=s.personal.S001;
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(...args){
   const req=put.apply(this,args);IDBObjectStore.prototype.put=put;
   req.onsuccess=()=>this.transaction.abort();return req;
  };
  const draft={...s,personal:{...s.personal,S001:{...p,points:50001,
   ledger:ledger.prependLedger(p.ledger,{id:1700000000010,reason:'中断后到账',amount:2}),
   studioTasks:[{id:'new-job',status:'失败'},...p.studioTasks]}}};
  repo.persistEditorStore(draft,s);
  const saved=await attempt(repo.flushLearningWrites());
  const backup=await repo.portableProject(draft);
  return [saved,JSON.parse(localStorage.getItem(root)).__learning.pending?.length,backup?.personal.S001.ledger.length];
 });
 assert.deepEqual(interrupted,[false,1,50002]);
 const recovered=await a.evaluate(async()=>{
  const login=await openAs(null);
  const other=await openAs('S101');
  const owner=await openAs('S001');
  return {login:login.personal.S001.studioTasks,hidden:other.personal.S001.studioTasks,
   ids:owner.personal.S001.studioTasks.map(t=>t.id),points:owner.personal.S001.points,pending:JSON.parse(localStorage.getItem(root)).__learning.pending};
 });
 assert.deepEqual(recovered,{login:undefined,hidden:undefined,ids:['new-job','old-job'],points:50001,pending:undefined});
 await context.setOffline(false);
 const archive=await a.evaluate(async()=>{
  await openAs('S101');
  const data=JSON.parse(await repo.storedBackup());
  return {ledger:data.personal.S001.ledger.length,first:data.personal.S001.ledger[0].reason,tail:data.personal.S001.ledger.at(-1).reason,
   usages:data.tokenUsage.length,quiz:data.quizAttempts.length,last:data.quizAttempts.at(-1).explanation,stats:!!data.quizAttempts[0].__quizStats};
 });
 assert.deepEqual(archive,{ledger:50002,first:'中断后到账',tail:'历史流水49999',usages:45001,quiz:5000,last:'完整解析',stats:false});
 console.log('Concurrent debit, duplicate deep receipt rollback, offline cross-account journal recovery and portable export passed');
 // A transaction may finish while another tab awaits an external reply.
 await a.evaluate(async()=>{window.stale={...await openAs('S001')}});
 await b.evaluate(async()=>{await openAs('S001');debit('after-reconnect');await repo.flushLearningWrites()});
 const late=await a.evaluate(async()=>{
  await repo.flushLearningWrites();
  const points=repo.currentProject().personal.S001.points;
  const saved=await attempt(Promise.resolve().then(()=>repo.saveProject(stale)));
  return [points,saved,await attempt(repo.portableProject(stale))];
 });
 assert.deepEqual(late,[50000,false,false]);
 const duplicate=await a.evaluate(async()=>{
  const id='a1234567-1234-1234-1234-123456789abc';
  const charge=()=>voice.recordLocalVoiceCharge(repo.currentProject(),'S001',id,1);
  await openAs('S001');
  repo.saveProject(charge());await repo.flushLearningWrites();
  const repeated=charge();
  repo.saveProject(repeated);
  const saved=await attempt(repo.flushLearningWrites());
  const exported=await attempt(repo.portableProject(repeated));
  const replaced=await attempt(repo.replaceProject(await repo.replacementBaseline(),repeated));
  const actual=await openAs('S001');
  return [saved,exported,replaced,actual.personal.S001.points,api.historyTotal(actual,person(actual),'ledger')];
 });
 assert.deepEqual(duplicate,[false,false,false,49999,50004]);
 console.log('Delayed editor refresh and duplicate voice receipt cannot roll back or double-settle the wallet on retry');
 // An approval may follow only the referenced summary and task. Losing
 // access or removing the source must invalidate the public work on refresh.
 const review=await a.evaluate(async s=>{
  const owner='S001',p=s.personal[owner];
  const artifact={id:'published',kind:'学习笔记快照',courseId:1,sourceId:'test',taskId:'used-job',
   title:'可公开',content:'正文',materials:[],createdAt:new Date().toISOString()};
  p.demoArtifactsSeeded=true;
  p.studioTasks=[{id:'used-job',status:'已完成',courseId:1,materials:[],versions:{},artifactId:artifact.id}];
  p.learningArtifacts=[artifact,{...artifact,id:'private',taskId:undefined,courseId:98765}];
  s.communityWorks=[{id:'post',ownerId:owner,sourceId:artifact.id,sourceType:'学习产物',status:'待审核',title:'可公开',description:'介绍',content:'正文'}];
  setAccount('A001');
  await repo.replaceProject(await repo.replacementBaseline(),s);
  trace();
  const admin=await openAs('A001'),work=admin.communityWorks[0];
  const reads=io.private;
  const visible=community.communitySourceAvailable(admin,work);
  const hidden=admin.personal[owner].learningArtifacts;
  const protectedCourse=deletion.courseReferenceLabels(admin,98765).length>0;
  const revoked={...admin,courses:admin.courses.filter(c=>c.id!==1)};
  const revokedVisible=community.communitySourceAvailable(revoked,work);
  repo.saveProject({...admin,communityWorks:[{...work,status:'已公开'}]});await repo.flushLearningWrites();
  const guest=await openAs(null);
  return {reads,visible,hidden,protectedCourse,revokedVisible,guest:community.guestPublicWorks(guest).length};
 },legacySeedStore());
 assert.deepEqual(review,{reads:2,visible:true,hidden:undefined,protectedCourse:true,revokedVisible:false,guest:1});
 await b.evaluate(async()=>{
  const s=await openAs('S001'),p=s.personal.S001;
  repo.saveProject({...s,personal:{...s.personal,S001:{...p,learningArtifacts:p.learningArtifacts.filter(a=>a.id!=='published')}}});
  await repo.flushLearningWrites();
 });
 assert.equal(await a.evaluate(async()=>{await repo.flushLearningWrites();return community.guestPublicWorks(repo.currentProject()).length}),0);
 const roster=await a.evaluate(async()=>{
  const teacher=await openAs('T001');
  const visible=teacher.personal.S001.studioTasks?.length;
  const classes=teacher.classes.map(c=>({...c,studentIds:c.studentIds.filter(id=>id!=='S001')}));
  repo.saveProject({...teacher,classes});
  await repo.flushLearningWrites();
  const removed=repo.currentProject();
  const hidden=removed.personal.S001.studioTasks;
  repo.saveProject({...removed,classes:teacher.classes});
  await repo.flushLearningWrites();
  return [visible,hidden,repo.currentProject().personal.S001.studioTasks?.length];
 });
 assert.deepEqual(roster,[1,undefined,1]);
 console.log('Scoped publication review, roster changes, hidden course protection and cross-tab source revocation passed');
}finally{await browser?.close();await server.close()}
