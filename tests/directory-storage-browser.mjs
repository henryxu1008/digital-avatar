import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-directory-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
const count=process.argv.includes('--scale')?25000:1050;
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
  const page=await ctx.newPage();
  await page.goto(origin+'/fixture');
  await page.evaluate(async({key,session})=>{
   Object.assign(window,{key,session,
    repo:await import('/src/local-persistence.ts'),ids:await import('/src/identity.ts'),
    manager:await import('/src/directory-management.ts'),stats:await import('/src/directory-statistics.ts'),
    dir:await import('/src/directory-index.ts'),db:await import('/src/history-storage.ts'),
    records:await import('/src/learning-database.ts'),engine:await import('/src/credit-automation-engine.ts'),routes:await import('/src/app-routes.ts')});
   window.openAs=async actor=>{
    if(actor)sessionStorage.setItem(session,actor);else sessionStorage.removeItem(session);
    const opened=await repo.openLocalProject();
    if(opened.issue)throw Error(opened.issue);
    return opened.store;
   };
   window.choose=async actor=>{
    const state=await repo.selectProjectAccount(actor);
    if(actor)sessionStorage.setItem(session,actor);else sessionStorage.removeItem(session);
    return state;
   };
   window.pageOf=async(lane,filter)=>db.useTable('readonly',async table=>{
    const space=JSON.parse(localStorage.getItem(key)).__learning.space;
    const page=await dir.directoryPage(table,space,lane,filter);
    return page.cells.map(c=>dir.directoryEntry(c).row);
   });
  },{key:STORE_KEY,session:SESSION_KEY});
  return page;
 }
 const a=await tab(),b=await tab();
 const seed=await a.evaluate(async n=>{
  const store=ids.initialStore();
  // Use the real import path. No synthetic index writes, JSON snapshots
  // or giant arrays passed through the browser automation protocol.
  for(let i=0;i<n;i++){
   const id='student-'+i,orgId='org-'+i,classId='class-'+i;
   store.orgs.push({id:orgId,name:'专业'+i,parentId:'O00'});
   store.users.push({id,name:'成员'+i,orgId,role:'学生端',phone:i===n-2?'19900008666':'phone-'+i,access:'普通',status:'启用'});
   store.classes.push({id:classId,orgId,name:'教学班'+i,teacherId:'',studentIds:[id]});
   store.courses.push({id:100+i,classId,courseGroupId:'g-'+i,name:'专属课程'+i,teacher:'',materials:[],welcome:'',thinking:false,search:false});
   if(i===n-1)store.users.at(-1).createdAt=new Date().toISOString();
   store.personal[id]=ids.emptyPersonal();
  }
  const mounted=await repo.replaceProject(await repo.replacementBaseline(),store);
  const raw=localStorage.getItem(key),cold=JSON.parse(raw);
  return {root:raw.length,version:cold.__learning.version,actors:mounted.users.length,
   leaked:['users','personal','orgs','classes','courses','archivedCourses','archivedDemoCourses','audits'].filter(k=>k in cold)};
 },count);
 assert.deepEqual(seed.leaked,[]);assert.equal(seed.version,8);
 assert.ok(seed.root<200000&&seed.actors<20,JSON.stringify(seed));
 const reads=await b.evaluate(async n=>{
  let max=0,received=0;
  for(const name of ['get','getAll','getAllKeys']){
   const method=IDBObjectStore.prototype[name];
   IDBObjectStore.prototype[name]=function(...args){
    const req=method.apply(this,args);
    if(this.name==='records')req.addEventListener('success',()=>{
     const count=name==='get'?1:req.result.length;
     received+=count;max=Math.max(max,count);
    });
    return req;
   };
  }
  const id='student-'+(n-1),signedOut=await openAs(null);
  const candidate=await repo.loginDirectory(signedOut,'phone','phone-'+(n-1));
  const mine=await choose(id),student=await choose('S001'),teacher=await choose('T001'),admin=await choose('A001');
  const actor=ids.activeUser(admin,'A001'),first=await manager.queryDirectory(admin,actor,'users');
  const last=await manager.queryDirectory(admin,actor,'users',{by:'orgId',value:'org-'+(n-1)});
  const summary=await stats.readDirectoryStatistics(admin,actor);
  const practice=await repo.selectProjectAccount('A001','reviews');
  return {page:first.rows.length,last:last.rows[0].id,users:summary.users,classes:summary.classes,courses:summary.courses,
   practice:[practice.courses.length,practice.classes.length,Object.keys(practice.personal).length],
   id:candidate.users[0].id,course:mine.courses[0].id,org:mine.classes[0].orgId,
   allowed:ids.courseIds(mine,ids.activeUser(mine,id)),max,received,
   mounts:[mine,student,teacher,admin].map(s=>[s.users.length,s.classes.length,s.orgs.length,s.courses.length,Object.keys(s.personal).length]),
   crossed:[student,teacher,admin].some(s=>s.personal[id]||s.courses.some(c=>c.id===n+99))};
 },count);
 assert.equal(reads.page,24);assert.equal(reads.last,reads.id);
 assert.ok(reads.users>=count&&reads.courses>=count&&reads.classes>=count&&reads.practice.every(n=>n<20));
 assert.equal(reads.id,'student-'+(count-1));assert.equal(reads.course,count+99);assert.equal(reads.org,'org-'+(count-1));
 assert.deepEqual(reads.allowed,[count+99]);assert.equal(reads.crossed,false);
 assert.ok(reads.max<=64&&reads.received<1200&&reads.mounts.flat().every(n=>n<20),JSON.stringify(reads));
 console.log(JSON.stringify({directoryEntities:count*4,profiles:count,seed,reads}));
 const ui=await ctx.newPage();
 await ui.addInitScript(key=>sessionStorage.setItem(key,'A001'),SESSION_KEY);
 await ui.goto(origin+await b.evaluate(()=>routes.workspaceHref('管理端','用户管理')));
 await ui.getByRole('button',{name:'下一页',exact:true}).waitFor();
 assert.equal(await ui.getByRole('button',{name:'载入完整目录进行管理'}).count(),0);
 await ui.getByRole('button',{name:'下一页',exact:true}).click();
 await ui.getByText('成员24',{exact:true}).waitFor();
 await ui.getByLabel('查询值').fill('org-'+(count-1));
 await ui.getByRole('button',{name:'查询',exact:true}).click();
 await ui.getByText('成员'+(count-1),{exact:true}).waitFor();
 assert.equal(await ui.getByText('成员24',{exact:true}).count(),0);
 await ui.close();
 await ctx.setOffline(true);
 // Both transactions start with identical revisions and no watcher.
 const openAdmin=p=>p.evaluate(async()=>{await openAs('A001')});
 await Promise.all([a,b].map(openAdmin));
 const raw=await a.evaluate(()=>localStorage.getItem(key));
 const create=(p,id,name)=>p.evaluate(async({id,name})=>{
  const s=repo.currentProject(),u=ids.activeUser(s,'A001');
  const next=ids.saveOrganization(s,u,{id,name,parentId:'O00'});
  if(s===next)throw Error('unexpected no-op');
  try{await repo.persistPrivateTurn(next,s);return 'ok'}catch(e){if(e instanceof db.StoreConflict)return 'conflict';throw e}
 },{id,name});
 assert.deepEqual(await Promise.all([create(a,'O-NEW00001','机构甲'),create(b,'O-NEW00002','机构乙')]),['ok','ok']);
 assert.equal(await a.evaluate(()=>localStorage.getItem(key)),raw);
 await Promise.all([a,b].map(openAdmin));
 const race=await Promise.all([create(a,'O-NEW00003','机构丙'),create(b,'O-NEW00003','机构丁')]);
 assert.deepEqual(race.sort(),['conflict','ok']);
 const recovered=await b.evaluate(async()=>{
  const s=await openAs('A001');
  const rows=await pageOf('audits',{limit:10});
  const teacher=await choose('T001');
  const t=ids.activeUser(teacher,'T001'),next=ids.addCourse(teacher,t,'C01','离线课程');
  await repo.persistPrivateTurn(next,teacher);
  const student=await choose('S001');
  return {actions:rows.filter(r=>r.action.startsWith('新增组织 机构')).length,visible:s.users.length,course:student.courses.find(c=>c.name==='离线课程')?.id};
 });
 assert.equal(recovered.actions,3);assert.ok(recovered.visible<20);
 assert.equal(recovered.course,count+100);
 // Editing a record from a distant page may race another administrator.
 // Old tags cannot overwrite the winner. Neither page mounts its profile.
 const loadDraft=p=>p.evaluate(async id=>{
  const s=await openAs('A001'),user=ids.activeUser(s,'A001');
  window.draft=await manager.readDirectoryItem(s,user,'users',id);
  return [draft.row.id,Object.hasOwn(s.personal,id)];
 },'student-'+(count-2));
 const drafts=await Promise.all([a,b].map(loadDraft));
 assert.deepEqual(drafts,[['student-'+(count-2),false],['student-'+(count-2),false]]);
 const edit=(p,name)=>p.evaluate(async name=>{
  const s=repo.currentProject();
  try{
   await manager.applyDirectory(s,ids.activeUser(s,'A001'),{lane:'users',expected:draft.tag,row:{...draft.row,name,status:'停用'}});
   return 'ok';
  }catch(e){if(e instanceof db.StoreConflict)return 'conflict';throw e}
 },name);
 const edited=await Promise.all([edit(a,'甲获准'),edit(b,'乙获准')]);
 assert.deepEqual([...edited].sort(),['conflict','ok']);
 await ctx.setOffline(false);
 const winner=await b.evaluate(async id=>{
  const s=await openAs('A001'),user=ids.activeUser(s,'A001');
  const saved=await manager.readDirectoryItem(s,user,'users',id);
  const summary=await stats.readDirectoryStatistics(s,user);
  return [saved.row.name,saved.row.status,summary.users,s.users.length];
 },'student-'+(count-2));
 assert.deepEqual(winner.slice(0,3),[edited[0]==='ok'?'甲获准':'乙获准','停用',reads.users]);
 assert.ok(winner[3]<20);
 assert.equal(await a.evaluate(async()=>{const s=await openAs('S001');return s.courses.find(c=>c.name==='离线课程')?.id}),count+100);
 // An enabled scheduler must not turn every mount into a global account
 // projection. A hidden recipient is credited exactly once in the same WAL.
 assert.deepEqual(await b.evaluate(async n=>{
  const s=await openAs('A001'),rule=engine.defaultCreditAutomation(),id='student-'+(n-1);
  rule.enabled=true;rule.registration.学生端=7;
  repo.saveProject({...s,creditAutomationActorId:'A001',creditAutomationRule:rule});
  await repo.flushLearningWrites();
  const login=await openAs(null);
  const plan=await repo.prepareLocalAutomation(login);
  if(!plan)throw Error('no scheduled award');
  plan.commit();
  await repo.flushLearningWrites();
  const again=await openAs(null),repeated=!!await repo.prepareLocalAutomation(again);
  const visible=await choose(id);
  return [Object.keys(login.personal).length,Object.keys(again.personal).length,repeated,visible.personal[id].points];
 },count),[0,0,false,7]);
 // Removing teaching access changes only the classroom revision. A
 // suspended teacher with a still-current course tag cannot edit through it.
 await a.evaluate(async()=>{await openAs('T001')});
 await b.evaluate(async()=>{
  const space=JSON.parse(localStorage.getItem(key)).__learning.space,k=dir.dirKey('classes','C01');
  const prior=(await records.readChanges(space,[k])).entries[0];
  const value={...prior.value,row:{...prior.value.row,teacherId:'',teacherIds:[]}};
  await records.transact(space,[records.patchFor([{key:k,value}],new Map([[k,prior]]))],()=>{});
 });
 assert.equal(await a.evaluate(async()=>{
  const s=repo.currentProject(),courses=s.courses.map(c=>c.name==='离线课程'?{...c,name:'越权修改'}:c);
  try{await repo.persistPrivateTurn({...s,courses},s);return false}
  catch(e){return e instanceof db.StoreConflict}
 }),true);
 assert.equal(await b.evaluate(async()=>{const s=await openAs('S001');return s.courses.some(c=>c.name==='离线课程')}),true);
 console.log('Directory pages, role isolation, offline admin conflicts, independent audits and global course ids passed');
}finally{await browser?.close();await server.close()}
