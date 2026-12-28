import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-directory-commands',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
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
   db:await import('/src/learning-database.ts'),manage:await import('/src/directory-management.ts'),
   stats:await import('/src/directory-statistics.ts')});
  const initial=ids.initialStore();
  for(let i=0;i<80;i++)initial.orgs.push({id:'branch-'+i,name:'学院'+i,parentId:'O00'});
  initial.classes.push({id:'C-ARCHIVED',orgId:'branch-79',name:'已解除授权',studentIds:[],teacherId:''});
  const materials=Array.from({length:72},(_,i)=>'资料'+i);
  initial.courses.push({id:910,classId:'C-ARCHIVED',name:'待归档课程',materials,teacher:'',sharedMaterialNames:[materials[70]],
   materialOutline:{[materials[71]]:{book:'教材',chapter:'末章'}}});
  initial.tokenUsage=['S001','T001','left'].map((userId,i)=>({
   id:'use-'+i,userId,modelId:1,scene:'test',modelName:'test',account:'个人',inputTokens:10,
   outputTokens:2,inputRate:'1',outputRate:'1',points:1,time:new Date(1700000000000+i).toISOString()
  }));
  initial.classImports=[{id:'legacy-review',status:'待审批',classId:'C01',studentIds:['S-OFFLINE']}];
  sessionStorage.setItem(session,'A001');
  localStorage.setItem(key,JSON.stringify(initial));
  window.s=repo.currentProject;
  window.actor=()=>ids.activeUser(s(),'A001');
  window.restart=async()=>{const {issue}=await repo.openLocalProject();if(issue)throw Error(issue)};
  window.one=(lane,id)=>manage.readDirectoryItem(s(),actor(),lane,id);
  window.save=(lane,row,expected,operation)=>manage.applyDirectory(s(),actor(),{lane,row,expected,operation});
  window.conflicts=p=>p.then(()=>false,e=>{if(e instanceof db.StoreConflict)return true;throw e});
  window.summary=()=>stats.readDirectoryStatistics(s(),actor());
  await restart();
 },{key:STORE_KEY,session:SESSION_KEY});
 await ctx.setOffline(true);
 const before=await page.evaluate(()=>summary());
 const result=await page.evaluate(async()=>{
  const student={id:'S-OFFLINE',name:'跨页学生',orgId:'branch-79',role:'学生端',phone:'19900008887',studentNumber:'AB-188',status:'启用',access:'普通'};
  const raw=localStorage.getItem(key);
  await save('users',student,null);
  const unchanged=localStorage.getItem(key)===raw;
  const collision=await conflicts(save('users',{...student,id:'S-DUP',phone:'19900008886'},null));
  const duplicate=await conflicts(save('users',{...student,id:'S-DUP',studentNumber:'AD-209'},null));
  const first=(await manage.queryDirectory(s(),actor(),'users',{by:'studentIdentifier',value:'ab-188'})).rows;
  const org=await one('orgs','branch-79');
  const linked=await conflicts(save('orgs',org.row,org.tag,'remove'));
  const cls=await one('classes','C01');
  // A same-window cold edit must not discard the roster decision while
  // the legacy import record and directory live in two different stores.
  const original=IDBObjectStore.prototype.get;
  let guarded=false;
  IDBObjectStore.prototype.get=function(...args){
   if(this.transaction.mode==='readwrite'&&JSON.parse(localStorage.getItem(key)).__learning.pending){
    IDBObjectStore.prototype.get=original;
    try{repo.saveProject({...s(),classImports:[]})}catch(e){if(!(e instanceof db.StoreConflict))throw e;guarded=true}
   }
   return original.apply(this,args);
  };
  try{await save('classes',{...cls.row,studentIds:[...cls.row.studentIds,student.id]},cls.tag,'roster')}
  finally{IDBObjectStore.prototype.get=original}
  if(!guarded)throw Error('staged root was not protected');
  const marked=s().classImports[0].status;
  for(const order of ['newest','oldest']){
   const first=await manage.queryDirectory(s(),actor(),'users',{order,limit:1});
   const second=await manage.queryDirectory(s(),actor(),'users',{order,limit:1,after:first.after});
   if(!first.after||first.rows[0].id===second.rows[0].id)throw Error('registration order did not advance');
   const selected=await manage.queryDirectory(s(),actor(),'users',{order,by:'studentIdentifier',value:'AB-188'});
   if(selected.rows[0].id!==student.id)throw Error('registration filter failed');
  }
  const stale=await conflicts(save('classes',cls.row,cls.tag,'roster'));
  const own=await one('users','A001');
  const locked=await conflicts(save('users',{...own.row,status:'停用'},own.tag));
  await restart();
  const empty=await one('classes','C-ARCHIVED');
  await save('classes',empty.row,empty.tag,'remove');
  const totals=await summary(),full=await repo.portableProject(s());
  const archived=full.archivedCourses.find(c=>c.id===910);
  return {unchanged,collision,duplicate,linked,stale,locked,marked,matched:first.map(x=>x.id),totals,
   decision:full.classImports[0].status,roster:full.classes.find(c=>c.id==='C01').studentIds.includes(student.id),
   account:full.personal[student.id].points,removed:!full.classes.some(c=>c.id===empty.id)&&!full.courses.some(c=>c.id===910),
   archive:[archived.materials.length,archived.sharedMaterialNames,archived.materialOutline['资料71'].chapter],
   mounted:[s().users.length,s().classes.length,s().courses.length,Object.keys(s().personal).length]};
 });
 for(const key of ['unchanged','collision','duplicate','linked','stale','locked','removed','roster'])assert.equal(result[key],true,key);
 assert.deepEqual(result.matched,['S-OFFLINE']);
 assert.deepEqual(result.archive,[72,['资料70'],'末章']);
 assert.deepEqual(result.mounted,[1,0,0,1]);
 assert.equal(result.marked,'已通过');assert.equal(result.decision,'已通过');assert.equal(result.account,0);
 assert.equal(result.totals.classes,before.classes-1);assert.equal(result.totals.users,before.users+1);
 assert.equal(result.totals.courses,before.courses-1);assert.equal(result.totals.studentMemberships,before.studentMemberships+1);
 await ctx.setOffline(false);
 const modes=await page.evaluate(async()=>{
  const rows=[];
  for(const mode of ['finance','distribution','settlement','reviews','memory','audit','support','backup','appeals','reset','']){
   const next=await repo.selectProjectAccount('A001',mode);
   if(mode==='finance'||mode==='distribution'){
    const finance=await import('/src/directory-finance.ts'),signal=new AbortController().signal;
    if(next.courses.length||mode==='finance'&&next.classes.length)throw Error('eager teaching data');
    if(mode==='finance'){
     const labels=await finance.ledgerLabels(next,{courseId:1,classId:'C01'},signal);
     if(!labels.course||!labels.cls)throw Error('ledger metadata');
    }else{
     const {previewAutomation}=await import('/src/directory-automation.ts');
     const rule=(await import('/src/credit-automation-engine.ts')).defaultCreditAutomation();
     rule.teacherCourse=2;
     const schedule=await previewAutomation(next,rule,'','',0,signal);
     if(!schedule.count||schedule.awards.some(row=>row.materials))throw Error('unexpected preview data');
    }
   }
   if(mode==='settlement'){
    const {historyTotal}=await import('/src/account-history.ts'),{visitAdminEntries}=await import('/src/commerce-history.ts');
    const entries=[];
    await visitAdminEntries(next,'A001','token',e=>{entries.push(e.owner)},new AbortController().signal,0);
    if(historyTotal(next,actor(),'token')!==3||entries.join(',')!=='left,T001,S001')throw Error('missing usage '+entries);
   }
   rows.push({mode,points:next.personal.S001?.points,visible:next.users.length,orgs:next.orgs.length,contacts:!!next.personal['S-OFFLINE']});
  }
  return rows;
 });
 assert.ok(modes[0].points===undefined&&!modes[1].contacts&&modes[1].orgs<10);
 assert.ok(modes.filter(m=>m.mode!=='distribution').every(m=>m.orgs<10));
 assert.equal(modes.at(-1).visible,1);
 assert.equal(modes.at(-1).contacts,false);
 const races=await page.evaluate(async()=>{
  const {startJob,prepareDistribution,advanceDistribution}=await import('/src/points-distribution.ts');
  const {dirKey,directoryPage}=await import('/src/directory-index.ts'),{useTable}=await import('/src/history-storage.ts');
  const {space}=repo.historyContext(s());
  const c=await useTable('readonly',async table=>{
   const key=dirKey('classes','C01');
   const entries=(await directoryPage(table,space,'classes',{by:'teacherId',value:'T001'})).cells;
   const cls=entries.find(c=>c.key===key);
   const courses=await directoryPage(table,space,'courses',{by:'classId',value:'C01'});
   const cells=new Map([cls,...courses.cells].map(c=>[c.key,c]));
   const row={...cls.value.row,teacherId:'T-NEW',teacherIds:['T-NEW']};
   return db.patchFor([{key,value:{...cls.value,row}}],cells);
  });
  await save('users',{id:'T-NEW',phone:'19900009982',name:'新教师',role:'教师端',orgId:'O01',status:'启用',access:'普通'},null);
  sessionStorage.setItem(session,'T001');await restart();
  const teacher=ids.activeUser(s(),'T001'),added=ids.addCourse(s(),teacher,'C01','交接期间新建');
  if(added===s())throw Error('course was not created');
  await repo.persistPrivateTurn(added,s());
  const handoff=await conflicts(db.transact(space,[c],()=>{}));
  sessionStorage.setItem(session,'A001');await restart();
  const old=await repo.selectProjectAccount('A001','distribution');
  await startJob(old,{id:'stale',role:'学生端',recipientIds:['S-OFFLINE'],scopeLabel:'离线',amount:5});
  const view=s(),{patch}=await prepareDistribution(view,'stale');
  if(!patch)throw Error('allocation unexpectedly blocked');
  const userKey=dirKey('users','S-OFFLINE'),prior=(await db.readChanges(space,[userKey])).entries[0];
  const disabled={...prior.value,row:{...prior.value.row,status:'停用'}};
  await db.transact(space,[db.patchFor([{key:userKey,value:disabled}],new Map([[userKey,prior]]))],()=>{});
  const blocked=await conflicts(repo.commitActivity(view,patch));
  await restart();
  const full=await repo.portableProject(s());
  return {handoff,blocked,balance:full.personal['S-OFFLINE'].points,status:full.users.find(u=>u.id==='S-OFFLINE').status,
   recorded:!!full.creditAllocationBatches?.some(b=>b.id==='stale:1')};
 });
 assert.deepEqual(races,{handoff:true,blocked:true,balance:0,status:'停用',recorded:false});
 const issuance=await page.evaluate(async()=>{
  const {startJob,prepareDistribution,advanceDistribution}=await import('/src/points-distribution.ts');
  const {dirKey}=await import('/src/directory-index.ts');
  const original=(await repo.portableProject(s())).personal.S001;
  const initial=await repo.selectProjectAccount('A001','distribution');
  const allocate=(store,id)=>startJob(store,{id,role:'学生端',recipientIds:['S001'],scopeLabel:'授权',amount:5});
  await allocate(initial,'permitted');
  await advanceDistribution(s(),'permitted');
  await allocate(s(),'after-revocation');
  const ready=s(),{patch}=await prepareDistribution(ready,'after-revocation');
  const {space}=repo.historyContext(ready);
  const key=dirKey('users','A001'),prior=(await db.readChanges(space,[key])).entries[0];
  const disabled={...prior.value,row:{...prior.value.row,status:'停用'}};
  await db.transact(space,[db.patchFor([{key,value:disabled}],new Map([[key,prior]]))],()=>{});
  const rejected=await conflicts(repo.commitActivity(ready,patch));
  sessionStorage.setItem(session,'S001');await restart();
  const full=await repo.portableProject(s());
  return [rejected,full.personal.S001.points-original.points,full.creditAllocationBatches.map(b=>b.id),
   JSON.stringify(full.personal.S001.avatars)===JSON.stringify(original.avatars)];
 });
 assert.deepEqual(issuance,[true,5,['permitted:1'],true]);
 console.log('Offline account, unique keys, roster approval, course archive, scope switching and counters passed');
}finally{await browser?.close();await server.close()}
