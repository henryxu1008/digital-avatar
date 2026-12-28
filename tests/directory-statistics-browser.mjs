import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {SESSION_KEY} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-directory-statistics',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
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
 const base=await page.evaluate(async session=>{
  Object.assign(window,{session,
   repo:await import('/src/local-persistence.ts'),ids:await import('/src/identity.ts'),
   stats:await import('/src/directory-statistics.ts'),summary:await import('/src/directory-statistics-store.ts'),
   practice:await import('/src/practice-statistics-query.ts'),archive:await import('/src/project-archive.ts'),
   dir:await import('/src/directory-index.ts'),db:await import('/src/history-storage.ts'),
   records:await import('/src/learning-database.ts'),routes:await import('/src/app-routes.ts')});
  const seed=ids.initialStore();
  seed.adminRoles=[{id:'R-PEER',name:'审阅角色',enabled:true,groups:[],pages:['实训统计']}];
  seed.users.push({id:'A-PEER',name:'审阅员',orgId:'O00',role:'管理端',phone:'peer',access:'受限管理',adminRoleId:'R-PEER',status:'启用'});
  seed.personal['A-PEER']=ids.emptyPersonal();
  for(let i=0;i<165;i++){
   const id='member-'+i,classId='class-'+i;
   seed.users.push({id,name:'成员'+i,orgId:'O01',role:'学生端',phone:'student-'+i,access:'普通',status:'启用'});
   seed.classes.push({id:classId,name:'教学班'+i,orgId:'O01',teacherId:'',studentIds:[id]});
   seed.courses.push({id:100+i,classId,courseGroupId:i<24?'joint':'solo-'+i,name:i<24?'共同课程':'选修'+i,academicYear:i%2?'2050—51':'2050-51',
    teacher:'',materials:[],welcome:'',thinking:false,search:false});
   seed.personal[id]=ids.emptyPersonal();
  }
  seed.courses.push({...seed.courses.at(-1),id:999,classId:'class-2',courseGroupId:'joint',name:'共同课程副本'});
  seed.audits=Array.from({length:25},(_,i)=>({id:'audit-'+i,actorId:'A-PEER',action:'编辑管理员角色',time:String(i),detail:'更新'}));
  seed.audits.unshift({id:'other',actorId:'A001',action:'编辑课程',time:'now'});
  seed.experimentAssignments=[{id:'both',teacherId:'T001',title:'联合任务',courseIds:[100,101]},
   {id:'solo',teacherId:'T001',title:'复测',courseId:101},{id:'free',teacherId:'T001',title:'自选'}];
  const run=(id,assignmentId,studentId,courseId)=>({id,assignmentId,studentId,courseId,status:'已验收',questions:[],submissions:[]});
  seed.experimentRuns=[run('r1','both','member-0',100),run('r2','both','member-1',101),run('r3','solo','member-1',101),run('r4','free','member-1')];
  await repo.replaceProject(await repo.replacementBaseline(),seed);
  window.openAdmin=async()=>{
   sessionStorage.setItem(session,'A001');
   const opened=await repo.openLocalProject();
   if(opened.issue)throw Error(opened.issue);
   const s=opened.store;
   Object.assign(window,{s,user:ids.activeUser(s,'A001'),space:repo.historyContext(s).space});
  };
  await openAdmin();
  window.lookup=options=>practice.readPracticePage(s,user,{view:'overview',query:'',status:'',year:'2050–51',groupKey:'',page:0,classPage:0,...options});
  window.totals=()=>stats.readDirectoryStatistics(s,user);
  window.projection=()=>db.useTable('readonly',table=>summary.storedStatistics(table,space));
  window.change=async entries=>{
   const keys=entries.map(([lane,id])=>dir.dirKey(lane,id));
   for(const [lane,id,row] of entries)if(lane==='courses'&&!row)keys.push('doc-course:'+JSON.stringify([lane,id]));
   const current=(await records.readChanges(space,keys)).entries;
   const changes=current.map((cell,i)=>({key:cell.key,value:entries[i]?.[2]?{...cell.value,row:{...cell.value.row,...entries[i][2]}}:undefined}));
   const patch=records.patchFor(changes,new Map(current.map(cell=>[cell.key,cell])));
   await records.transact(space,[patch],()=>{});
   await openAdmin();
   return patch;
  };
  return {users:seed.users.length,classes:seed.classes.length,courses:seed.courses.length,mount:[s.users.length,s.courses.length,Object.keys(s.personal).length]};
 },SESSION_KEY);
 assert.ok(base.mount.every(n=>n<20),JSON.stringify(base));
 const results=await page.evaluate(async()=>{
  let reads=0,max=0,source=0;
  for(const name of ['get','getAll','getAllKeys','openCursor']){
   const method=IDBObjectStore.prototype[name];
   IDBObjectStore.prototype[name]=function(...args){
    const req=method.apply(this,args);
    if(this.name==='records')req.addEventListener('success',()=>{
     const count=name==='get'||name==='openCursor'?1:req.result.length;
     reads+=count;max=Math.max(max,count);
     const key=args[0]?.lower??args[0];
     if(typeof key?.[1]==='string'&&key[1].startsWith('dir-'))source+=count;
    });
    return req;
   };
  }
  window.resetReads=()=>{source=0};
  window.reads=()=>({source,reads,max});
  const totals=await window.totals(),roles=await stats.readAdministratorLinks(s,user);
  const first=await lookup({}),second=await lookup({page:1}),last=await lookup({view:'resources',page:7});
  const cold=window.reads();
  const match=await lookup({query:'教学班23'});
  window.group=match.groups[0].key;
  const detail=await lookup({groupKey:group,view:'details',classPage:1,query:'成员1'});
  const all=await lookup({year:''});
  return {cold,source,totals,roles:[roles.counts.get('R-PEER'),roles.audits.length,roles.audits.at(-1).id,roles.names.get('A-PEER')],
   pages:[first.count,first.groups.length,second.groups.length,last.groups.length,new Set([...first.groups,...second.groups].map(g=>g.key)).size],
   empty:second.groups.every(g=>g.counts.assignments===0),group:match.groups[0],details:[detail.breakdown.length,detail.count,detail.userName('member-1'),detail.className(101)],
   scope:[first.totals.accepted,first.totals.twice,all.totals.accepted,all.totals.twice]};
 });
 assert.equal(results.source,0);
 assert.ok(results.cold.max<=20&&results.cold.reads<120,JSON.stringify(results.cold));
 for(const key of ['users','courses','classes'])assert.equal(results.totals[key],base[key]);
 assert.deepEqual(results.roles,[1,20,'audit-19','审阅员']);
 assert.deepEqual(results.pages,[142,20,20,2,40]);
 assert.equal(results.empty,true);
 assert.deepEqual([results.group.classes,results.group.courses,results.group.counts.assignments],[24,25,2]);
 assert.deepEqual(results.details,[5,2,'成员1','教学班1']);
 assert.deepEqual(results.scope,[3,1,4,1]);
 console.log('Seeded statistics and compact practice pages',results.cold);

 const ui=await ctx.newPage();
 await ui.addInitScript(key=>sessionStorage.setItem(key,'A001'),SESSION_KEY);
 ui.setDefaultTimeout(12000);
 const path=title=>page.evaluate(title=>routes.workspaceHref('管理端',title),title);
 await ui.goto(origin+await path('用户管理'));
 const metrics=ui.getByRole('group',{name:'全校统计'}).locator('strong');
 await metrics.first().waitFor();
 assert.deepEqual((await metrics.allTextContents()).map(Number),['users','students','teachers','orgs','classes','courses'].map(k=>results.totals[k]));
 await ui.goto(origin+await path('用户与权限'));
 const peer=ui.getByRole('button',{name:'审阅角色',exact:true});
 await peer.waitFor();
 assert.match(await peer.innerText(),/1 个账号/);
 await ui.getByRole('button',{name:'角色变更记录'}).click();
 assert.equal(await ui.locator('.role-history-content p').count(),20);
 assert.match(await ui.locator('.role-history-content p').last().innerText(),/审阅员/);
 await ui.goto(origin+await path('实训统计'));
 const practice=ui.locator('.practice-statistics');
 await practice.locator('.practice-table tr button').first().waitFor();
 assert.equal(await practice.locator('tbody tr').count(),20);
 const search=practice.getByRole('textbox',{name:'搜索实训记录'});
 await search.fill('教学班23');
 await practice.getByText('共同课程',{exact:true}).waitFor();
 assert.equal(await practice.locator('tbody tr').count(),1);
 await practice.getByRole('button',{name:'查看明细'}).click();
 const group=practice.locator('details');
 await group.locator('summary').click();
 assert.equal(await group.locator('tbody tr').count(),20);
 await group.getByRole('button',{name:'下一页'}).click();
 await group.getByText('教学班0',{exact:true}).waitFor();
 assert.equal(await group.locator('tbody tr').count(),5);
 await search.fill('成员1');
 await practice.locator('section tbody').getByText('成员1',{exact:true}).first().waitFor();
 assert.equal(await practice.locator('section tbody tr').count(),2);
 await ui.close();
 await ctx.setOffline(true);
 const changed=await page.evaluate(async()=>{
  const patch=await change([['users','A-PEER',{adminRoleId:undefined,name:'复审员'}],['classes','class-1',{name:'新班名'}],
   ['courses',999],['courses',100,{name:'统一实践'}],['courses',124,{courseGroupId:'joint'}]]);
  await records.transact(space,[patch],()=>{}); // repeated receipt
  resetReads();
  const roles=await stats.readAdministratorLinks(s,user);
  const results=await lookup({groupKey:group,view:'details'});
  const counts=await totals();
  let denied=false;
  sessionStorage.setItem(session,'T001');
  try{await totals()}catch(e){denied=e instanceof db.StoreConflict}
  sessionStorage.setItem(session,'A001');
  return {roles:[roles.counts.get('builtin-limited'),roles.counts.has('R-PEER'),roles.names.get('A-PEER')],
   group:[results.selected.courses,results.selected.classes,results.selected.name,results.className(101)],counts,denied,source:reads().source};
 });
 assert.equal(changed.source,0);
 assert.deepEqual(changed.roles,[1,false,'复审员']);
 assert.deepEqual(changed.group,[25,25,'统一实践','新班名']);
 assert.equal(changed.counts.courseGroups,results.totals.courseGroups-1);
 assert.equal(changed.counts.courses,base.courses-1);
 assert.equal(changed.denied,true);

 const recovery=await page.evaluate(async()=>{
  const file=await archive.backupBlob(s);
  await archive.restoreBackupFile(file,()=>true);
  await openAdmin();
  resetReads();
  const restored=await totals(),restoredReads=reads().source;
  await db.useTable('readwrite',table=>new Promise((resolve,reject)=>{
   table.transaction.oncomplete=resolve;
   table.transaction.onabort=reject;
   table.delete([space,12]);
  }));
  // Simulate a v6 database, interrupt after a committed checkpoint,
  // edit both sides of the cursor, then reopen and resume offline.
  const controller=new AbortController(),put=IDBObjectStore.prototype.put;
  let commits=0;
  IDBObjectStore.prototype.put=function(value,key){
   const req=put.call(this,value,key);
   if(key.length===2&&key[1]===12)this.transaction.addEventListener('complete',()=>{
    if(++commits===2)controller.abort();
   });
   return req;
  };
  let aborted=false;
  try{await stats.readDirectoryStatistics(s,user,controller.signal)}catch(e){aborted=e.name==='AbortError'}
  finally{IDBObjectStore.prototype.put=put}
  const checkpoint=await projection();
  await change([['audits','audit-1',{action:'不再关联'}],['users','member-5',{status:'停用'}]]);
  const saved=await projection();
  resetReads();
  const completed=await totals(),batches=reads();
  const roles=await stats.readAdministratorLinks(s,user);
  const found=await lookup({groupKey:group});
  return {restored,restoredReads,aborted,cursor:checkpoint.cursor,saved:saved.cursor,
   completed,batches,last:roles.audits.at(-1).id,distinct:found.selected.classes};
 });
 assert.deepEqual(recovery.restored,changed.counts);
 assert.equal(recovery.restoredReads,0);
 assert.equal(recovery.aborted,true);
 assert.ok(recovery.cursor?.startsWith('dir-classes:'));
 assert.equal(recovery.cursor,recovery.saved);
 assert.deepEqual(recovery.completed,{...changed.counts,enabled:changed.counts.enabled-1});
 assert.equal(recovery.batches.max,64);
 assert.equal(recovery.last,'audit-20');
 assert.equal(recovery.distinct,25);
 console.log('Offline changes, restore and resumed v6 checkpoint',recovery.cursor);

 const race=await page.evaluate(async()=>{
  const keys=[6,7,8,9].map(n=>dir.dirKey('users','member-'+n));
  const {entries}=await records.readChanges(space,keys),cells=new Map(entries.map(cell=>[cell.key,cell]));
  const disable=(i,name)=>records.patchFor([{key:keys[i],value:{...entries[i].value,row:{...entries[i].value.row,status:'停用',name}}}],cells);
  const submit=patch=>records.transact(space,[patch],()=>{});
  const start=await totals();
  await Promise.all([submit(disable(0,'甲')),submit(disable(1,'乙'))]);
  const writes=await Promise.allSettled([submit(disable(2,'丙')),submit(disable(2,'丁'))]);
  // The stale second patch must roll back the first patch and its counters.
  let rejected=false;
  try{await records.transact(space,[disable(3,'戊'),disable(2,'己')],()=>{})}
  catch(e){rejected=e instanceof db.StoreConflict}
  await openAdmin();
  resetReads();
  const before=await totals(),source=reads().source;
  // An older client can advance the database revision without maintaining
  // the new projection. Never accept a stale projection in that case.
  const saved=await projection();
  await db.useTable('readwrite',table=>new Promise((resolve,reject)=>{
   table.transaction.oncomplete=resolve;
   table.transaction.onabort=reject;
   saved.sequence--;saved.totals.enabled=0;
   table.put(saved,[space,12]);
  }));
  const rebuilt=await totals();
  return {start,before,source,rejected,rebuilt,writes:writes.map(w=>w.status).sort()};
 });
 assert.equal(race.source,0);
 assert.equal(race.rejected,true);
 assert.deepEqual(race.writes,['fulfilled','rejected']);
 assert.deepEqual(race.before,{...race.start,enabled:race.start.enabled-3});
 assert.deepEqual(race.rebuilt,race.before);
}finally{
 await browser?.close();
 await server.close();
}
