import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {SESSION_KEY} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const count=process.argv.includes('--scale')?100000:132;
const server=await createServer({cacheDir:'node_modules/.vite-experiment-candidates',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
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
  await page.evaluate(async({n,session})=>{
   Object.assign(window,{n,session,repo:await import('/src/local-persistence.ts'),identity:await import('/src/identity.ts'),
    exp:await import('/src/experiments.ts'),reader:await import('/src/experiment-page.ts'),candidates:await import('/src/experiment-candidates.ts'),
    management:await import('/src/directory-management.ts'),signal:new AbortController().signal});
   window.id=i=>'LAB-'+String(i).padStart(6,'0');
   window.teacher=async()=>{
    sessionStorage.setItem(session,'T001');
    const base=await repo.selectProjectAccount('T001','experiments');
    const user=identity.activeUser(base,'T001');
    const {store}=await reader.readExperimentPage(base,user,{view:'templates',templateId:template,course:1});
    Object.assign(window,{base,user,store});
    window.people=options=>candidates.readExperimentCandidates(store,user,options,signal);
   };
  },{n:count,session:SESSION_KEY});
  return page;
 }
 const a=await tab(),b=await tab();
 await ctx.setOffline(true);
 const cold=await a.evaluate(async()=>{
  let s=identity.initialStore();
  const sample=identity.activeUser(s,'S001'),teacherUser=identity.activeUser(s,'T001');
  const original=s.courses.find(c=>c.id===1),cls=s.classes.find(c=>c.id===original.classId);
  const add=(i,orgId,status='启用')=>s.users.push({...sample,id:id(i),name:'学生'+i,studentNumber:id(i),
   phone:i===0?'19900009998':'139'+String(i).padStart(8,'0'),status,orgId});
  s.orgs.push({id:'lab',name:'实验室',parentId:teacherUser.orgId},{id:'team',name:'实验组',parentId:'lab'},
   {id:'external',name:'外院',parentId:'O00'});
  cls.studentIds=[];
  for(let i=0;i<n;i++){
   add(i,i===2?'external':'team',i===1?'停用':'启用');
   cls.studentIds.push(id(i));
  }
  add(n,'team');add(n+1,'external');add(n+2,'team');add(n+3,'team');
  s.classes.push({...cls,id:'second',name:'第二班',studentIds:[id(n-1),id(n)]},
   {...cls,id:'third',name:'跨班',teacherId:'',teacherIds:[],studentIds:[id(n+1),id(n+2)]});
  s.courses.push({...original,id:9001,classId:'second'});
  s=exp.saveExperimentTemplate(s,teacherUser,{title:'大班实验',guide:'操作',references:'说明',acceptance:'验收',enabled:true,rewardPoints:0});
  window.template=s.experimentTemplates.find(t=>t.title==='大班实验').id;
  sessionStorage.setItem(session,'A001');
  await repo.replaceProject(await repo.replacementBaseline(),s);
  window.metrics={profiles:0,max:0};
  for(const op of ['get','getAll','getAllKeys']){
   const saved=IDBObjectStore.prototype[op];
   IDBObjectStore.prototype[op]=function(...args){
    const result=saved.apply(this,args);
    result.addEventListener('success',()=>{
     const rows=op==='get'?[result.result]:result.result;
     metrics.max=Math.max(metrics.max,rows.length);
     for(const row of rows)if(row?.key?.startsWith?.('dir-users:'))metrics.profiles++;
    });
    return result;
   };
  }
  await teacher();
  return [base.users.length,Object.keys(base.personal).length,metrics.profiles,base.classes.some(c=>c.id==='third')];
 });
 assert.ok(cold[0]<12&&cold[1]<12&&cold[2]<12&&!cold[3],JSON.stringify(cold));
 const queried=await a.evaluate(async()=>{
  metrics.profiles=0;
  const tail=await people({group:'C01',courseId:1,page:Math.floor((n-2)/24)});
  const loads=metrics.profiles;
  const all=await candidates.experimentGroups(store,user,undefined,['third','__other__'],0,signal);
  const nested=await people({group:'third'});
  const other=await people({group:'__other__'});
  const search=await people({group:'C01',courseId:1,query:id(n-1)});
  const picked=await people({courseId:1,classIds:['C01','second'],selected:[id(2),id(n-1),id(n)],only:true});
  const restricted=await people({courseId:1,classIds:['third']});
  const enrolled=await candidates.experimentClassMembers(store,user,1,'C01');
  const view=await candidates.experimentSelection(store,user,[id(n+1),id(n+2),id(n+3)],signal);
  const scopes=exp.experimentClassOptions(view,user).filter(c=>c.students.length).map(c=>c.id).sort();
  return {count:tail.count,last:tail.rows.at(-1).id,loads,groups:all.selected.map(c=>c.id).sort(),nested:nested.rows.map(u=>u.id),
   other:other.rows.some(u=>u.id===id(n+3)),outside:view.users.some(u=>u.id===id(n+1)),scopes,
   search:search.rows.map(u=>u.id),picked:picked.rows.map(u=>u.courseId),denied:restricted.count,
   whole:enrolled.length,disabled:enrolled.includes(id(1)),max:metrics.max};
 });
 const key=i=>'LAB-'+String(i).padStart(6,'0');
 assert.ok(queried.loads<=24&&queried.max<=64,JSON.stringify(queried));
 assert.equal(queried.count,count-1);
 assert.equal(queried.last,key(count-1));
 assert.deepEqual(queried.nested,[key(count+2)]);
 assert.equal(queried.other,true);
 assert.equal(queried.outside,false);
 assert.deepEqual(queried.groups,['__other__','third']);
 assert.deepEqual(queried.scopes,queried.groups);
 assert.deepEqual(queried.search,[key(count-1)]);
 assert.deepEqual(queried.picked,[1,1,9001]);
 assert.deepEqual([queried.denied,queried.whole,queried.disabled],[0,count-1,false]);
 // A draft from two non-adjacent pages and two linked classes. A concurrent
 // deactivation must reject the whole publish, then update the candidate index.
 await a.evaluate(async()=>{
  window.choose=async i=>{
   const ids=[id(i),id(n-1),id(n)];
   window.original=await candidates.experimentSelection(store,user,ids,signal);
   window.draft=exp.assignMultiExperiment(original,user,1,template,'2099-02-10',['C01','second'],ids);
   if(original===draft)throw Error(exp.experimentMultiScheduleIssue(original,user,1,template,'2099-02-10',['C01','second'],ids));
  };
  await choose(0);
 });
 await b.evaluate(async()=>{
  sessionStorage.setItem(session,'A001');
  const opened=await repo.openLocalProject();
  if(opened.issue)throw Error(opened.issue);
  const s=opened.store,actor=identity.activeUser(s,'A001');
  const {tag,row}=await management.readDirectoryItem(s,actor,'users',id(0));
  await management.applyDirectory(s,actor,{lane:'users',expected:tag,row:{...row,status:'停用'}});
 });
 await assert.rejects(a.evaluate(()=>reader.saveExperimentPage(original,draft)));
 await ctx.setOffline(false);
 const saved=await a.evaluate(async()=>{
  sessionStorage.setItem(session,'A001');
  const state=await repo.openLocalProject();
  if(state.issue)throw Error(state.issue);
  await teacher();
  const left=await people({group:'C01',courseId:1});
  await choose(2);
  const assignment=draft.experimentAssignments[0];
  await reader.saveExperimentPage(original,draft);
  const restored=await reader.readExperimentPage(repo.currentProject(),user,{view:'detail',jobId:assignment.id});
  const courses=restored.store.experimentRuns.filter(r=>r.assignmentId===assignment.id).map(r=>r.courseId).sort();
  return [left.count,left.rows.some(r=>r.id===id(0)),courses];
 });
 assert.deepEqual(saved,[count-2,false,[1,1,9001]]);
 if(!process.argv.includes('--scale')){
  // Exercise the real dialog too. A new selection must survive paging,
  // switching classes and filtering down to the checked rows.
  const ui=await ctx.newPage();
  await ui.addInitScript(session=>sessionStorage.setItem(session,'T001'),SESSION_KEY);
  await ui.goto(origin+'/#/'+encodeURIComponent('教师端')+'/'+encodeURIComponent('实验安排'),{waitUntil:'domcontentloaded',timeout:60000});
  const modal=ui.getByRole('dialog',{name:'安排实验'});
  await ui.getByRole('button',{name:'＋ 安排实验'}).click({timeout:60000});
  await modal.getByLabel('课程',{exact:true}).selectOption('1');
  await modal.getByLabel('实验项目',{exact:true}).selectOption(await a.evaluate(()=>template));
  await modal.getByLabel('截止日期').fill('2099-02-11');
  await modal.locator('.ea-class-option input').first().check();
  await modal.locator('.ea-student input').first().check();
  await modal.locator('.ea-roster').getByRole('button',{name:'下一页'}).click();
  await modal.locator('.ea-student').filter({hasText:key(26)}).getByRole('checkbox').check();
  await modal.locator('.ea-class-option').filter({hasText:'第二班'}).getByRole('checkbox').check();
  await modal.getByRole('tab',{name:/第二班/}).click();
  await modal.locator('.ea-student').filter({hasText:key(count)}).getByRole('checkbox').check();
  await modal.getByRole('tab').first().click();
  await modal.getByLabel('仅显示已选').check();
  await modal.locator('.ea-student.is-selected').nth(1).waitFor();
  await modal.getByRole('button',{name:'确认发布'}).click();
  await ui.getByText('实验已安排',{exact:true}).waitFor();
 }
 console.log('Paged experiment candidates, organization scope, linked classes and concurrent revocation passed',count);
}finally{
 await browser?.close();
 await server.close();
}
