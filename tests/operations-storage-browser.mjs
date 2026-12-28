import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

const size=process.argv.includes('--scale')?100000:320;
const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-operations-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch();
 const context=await browser.newContext();
 await context.route('**/*',route=>route.request().url()===origin+'/fixture'?
  route.fulfill({contentType:'text/html',body:'<!doctype html><title>operations</title>'}):
  route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 async function tab(){
  const p=await context.newPage();
  await p.goto(origin+'/fixture');
  await p.evaluate(async({key,actor})=>{
   sessionStorage.setItem(actor,'S001');
   Object.assign(window,{key,actor,repo:await import('/src/local-persistence.ts'),ops:await import('/src/operations-query.ts'),
    log:await import('/src/operations-log.ts'),biz:await import('/src/business-query.ts'),lead:await import('/src/lead-query.ts'),db:await import('/src/history-storage.ts'),
    migrate:await import('/src/activity-index.ts'),signal:new AbortController().signal,
    time:'2025-10-01T07:30:00Z',week:{start:new Date(2025,8,29).getTime(),end:new Date(2025,9,6).getTime()}});
   window.openStore=async()=>{
    const result=await repo.openLocalProject();
    if(result.issue)throw Error(result.issue);
    return result.store;
   };
   window.asUser=async id=>{sessionStorage.setItem(actor,id);await repo.selectProjectAccount(id);return repo.currentProject()};
   window.me=s=>s.users.find(u=>u.id===sessionStorage.getItem(actor));
   window.report=async()=>{const s=repo.currentProject();return (await biz.productSummary(s,me(s),ops.allTime,'',1,signal)).totals};
   window.row=async()=>{const s=repo.currentProject();return lead.leadDetail(s,me(s),'l92',signal)};
   window.save=async next=>{repo.saveProject(next);await repo.flushLearningWrites()};
   window.trySave=async fn=>{
    try{await fn();return 'ok'}catch(e){if(e instanceof db.StoreConflict)return 'conflict';throw e}
   };
   window.sale=i=>({id:'u'+i,time,buyerId:i%2?'T001':'S002',ownerId:'S001',productId:i===90?'draft':'p',
    sessionId:'sale',productName:'服务',points:0.1002,authorShare:0.0501,platformRetained:0.0501});
  },{key:STORE_KEY,actor:SESSION_KEY});
  return p;
 }
 const a=await tab(),b=await tab();
 await context.setOffline(true);
 const initial=await a.evaluate(async({s,size})=>{
  s.personal.S001.trainingProducts=[{id:'p',name:'服务',status:'已发布',policy:{}},{id:'draft',name:'草稿',status:'草稿',policy:{}}];
  s.pageVisits=Array.from({length:size},(_,i)=>({id:'v'+i,ownerId:'S001',avatarId:1,time,productId:'p',source:i%2?'分享链接':'分身主页'}));
  s.pageVisits.push({...s.pageVisits[0],id:'v-late',productId:'draft'});
  s.leads=Array.from({length:93},(_,i)=>({id:'l'+i,ownerId:'S001',avatarId:1,createdAt:time,requestId:'r'+i,
   productId:i===0?'draft':'p',productName:'服务',source:'分身主页',status:'待跟进',name:'客户',contact:'test_1',
   need:i===92?'末页咨询':'需求',followups:[]}));
  s.mediaUsage=Array.from({length:17},(_,i)=>({id:'m'+i,userId:'T001',modelName:'媒体',task:'speech-synthesis',time,
   points:1,attachment:{data:'x'.repeat(32768)}}));
  s.serviceUsage=Array.from({length:91},(_,i)=>sale(i));
  s.serviceUsage.push({...sale(91),time:'2025-10-01T07:29:59Z',courseId:1},{...sale(92),time:'2025-10-01T07:30:01Z',authorShare:undefined});
  s.creditDistributionJobs=Array.from({length:70},(_,i)=>({id:'job'+i,role:'学生端',amount:1,scopeLabel:'x',actorId:'A001',createdAt:time,updatedAt:time,sequence:i,
   batchIds:[],recipients:[{id:'S001',name:'甲',status:i%2?'pending':'failed'}]}));
  const loaded=await repo.replaceProject(await repo.replacementBaseline(),s);
  const raw=localStorage.getItem(key);
  return [loaded.pageVisits.length,loaded.leads.length,loaded.serviceUsage.length,['pageVisits','leads','serviceUsage','末页咨询'].some(k=>raw.includes(k))];
 },{s:legacySeedStore(),size});
 assert.deepEqual(initial,[0,0,0,false]);
 const first=await a.evaluate(async size=>{
  let history=0,activities=0;
  const get=IDBObjectStore.prototype.get,getAll=IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.get=function(k){
   if(k[1]===1)history++;
   if(String(k[1]).startsWith('act-'))activities++;
   return get.call(this,k);
  };
  IDBObjectStore.prototype.getAll=function(range,limit){
   if((range?.lower?.[1]===17||range?.lower?.[1]===1)&&!(limit<=64))throw Error('uncapped range');
   return getAll.call(this,range,limit);
  };
  const s=await openStore(),u=me(s);
  const overview=await report();
  const visits=await biz.productDetail(s,u,ops.allTime,'','访问',size/10,signal);
  const weekly=await biz.productSummary(s,u,week,'',1,signal);
  const buyers=await biz.productDetail(s,u,{start:Date.parse(time),end:Date.parse(time)+1000},'','使用人数',1,signal);
  const seller=await ops.settlementTotals(s,u.id,false,ops.allTime,signal);
  const mask=await ops.settlementTotals(s,u.id,true,ops.allTime,signal).then(()=>false,()=>true);
  const f={source:'全部',status:'全部',term:'',page:7};
  const page=await lead.leadPage(s,u,f,signal);
  const reads=[history,activities];
  const match=await lead.leadPage(s,u,{...f,term:'末页咨询'},signal);
  const detail=await row();
  const admin=await asUser('A001');
  const dashboardJobs=await log.jobOverview(admin,'A001',Date.parse(time),new Set(['job0']),signal);
  const filters={day:'',type:'全部',status:'失败',q:''};
  const jobs=await log.readLog(admin,'A001',[],filters,3,signal);
  const filtered=await log.readLog(admin,'A001',[],{...filters,q:'job68'},1,signal);
  const stale=await biz.productSummary(s,u,ops.allTime,'',1,signal).then(()=>false,()=>true);
  const totals=await ops.settlementTotals(admin,'A001',true,{start:Date.parse(time),end:Date.parse(time)+1000},signal);
  const dashboard=await biz.trainingPage(admin,me(admin),week,1,signal);
  history=0;
  const models=[];
  await ops.scanSettlements(admin,'A001','model',ops.allTime,signal,15,e=>{models.push(['attachment' in e.data,e.data.modelName])});
  const previews=[history,...models];
  const entries=[];
  await ops.scanOperations(admin,'A001','service',ops.allTime,signal,91,e=>{entries.push(e.data.id)});
  IDBObjectStore.prototype.get=get;
  IDBObjectStore.prototype.getAll=getAll;
  return {overview,visits:[visits.total,visits.rows.length],weekly:weekly.totals,users:buyers.total,
   seller:[seller.calls,seller.issue],mask,stale,reads,page:[page.list.total,page.list.rows.length,match.list.rows[0].id,detail.row.need],
   previews,jobs:[jobs.list.total,jobs.list.rows.length,filtered.list.rows[0].id,dashboardJobs.total,dashboardJobs.completed,dashboardJobs.alerts[0].id],
   slice:[totals.calls,totals.points,totals.share,totals.issues],entries:[entries.length,history],
   dashboard:[dashboard.visits,dashboard.leads,dashboard.usage.count,dashboard.rows[0]?.calls]};
 },size);
 const expected={visits:size,shared:size/2,users:2,calls:91,revenue:4.509,leads:92};
 assert.deepEqual(first,{overview:expected,visits:[size,10],weekly:expected,users:2,seller:[93,true],mask:true,stale:true,reads:[0,0],
  previews:[0,[false,'媒体'],[false,'媒体']],jobs:[35,5,'job68',70,35,'job2'],page:[93,3,'l92','末页咨询'],slice:[91,9.1182,4.5591,0],entries:[2,2],dashboard:[size,92,93,91]});
 const transitions=await a.evaluate(async()=>{
  await asUser('S001');
  const rows=[];
  for(const status of ['已发布','已下架','已发布']){
   const s=repo.currentProject(),person=s.personal.S001;
   await save({...s,personal:{...s.personal,S001:{...person,trainingProducts:person.trainingProducts.map(p=>p.id==='draft'?{...p,status}:p)}}});
   rows.push(await report());
  }
  return rows;
 });
 const after={...expected,visits:size+1,leads:93,calls:92,revenue:4.5591};
 assert.deepEqual(transitions,[after,after,after]);
 await Promise.all([a,b].map(p=>p.evaluate(async()=>{await openStore();window.target=(await row()).cell})));
 const edits=await Promise.all([a,b].map((p,i)=>p.evaluate(i=>trySave(()=>{
  const s=repo.currentProject();
  return lead.updateLead(s,me(s),target,'跟进中','离线编辑'+i);
 }),i)));
 assert.deepEqual(edits.sort(),['conflict','ok']);
 await Promise.all([a,b].map(p=>p.evaluate(async()=>{await openStore();await asUser('T001');window.before=repo.currentProject()})));
 const sales=await Promise.all([a,b].map(p=>p.evaluate(()=>trySave(()=>save({...before,serviceUsage:[sale(93),...before.serviceUsage]})))));
 assert.deepEqual(sales.sort(),['conflict','ok']);
 await context.setOffline(false);
 const c=await tab();
 await context.setOffline(true);
 const recovered=await c.evaluate(async()=>{
  const s=await openStore(),u=me(s),follow=await row();
  const page=await lead.leadPage(s,u,{source:'全部',status:'跟进中',term:'',page:1},signal);
  const overview=await report();
  const admin=await asUser('A001');
  const summary=await ops.settlementTotals(admin,'A001',true,ops.allTime,signal);
  return {edits:[follow.row.followups.length,page.counts.following,page.list.total],overview,sales:summary.calls};
 });
 assert.deepEqual(recovered,{edits:[1,1,1],overview:{...after,calls:93,revenue:4.6092},sales:94});
 // Force a projected-index upgrade and interrupt after a committed page,
 // before the next transaction can publish its new cursor.
 const resumed=await c.evaluate(async()=>{
  const {space}=repo.historyContext(repo.currentProject());
  const result=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
  await db.useTable('readwrite',t=>result(t.delete([space,14])));
  const stop=Error('interrupted'),proto=IDBObjectStore.prototype,put=proto.put;
  let checkpoint=false;
  proto.put=function(value,key){
   if(key?.[0]===space&&key[1]===14&&String(value.after?.[1]).startsWith('act-pageVisits:'))checkpoint=true;
   return put.apply(this,arguments);
  };
  try{
   await migrate.ensureActivities(space,undefined,()=>{if(checkpoint)throw stop}).catch(error=>{if(error!==stop)throw error});
  }finally{proto.put=put}
  const state=await db.useTable('readonly',t=>result(t.get([space,14])));
  await migrate.ensureActivities(space);
  const admin=await openStore();
  const dashboard=await biz.trainingPage(admin,me(admin),week,1,signal);
  await asUser('S001');
  return [state.ready,!!state.after,dashboard.visits,dashboard.leads,dashboard.usage.count,await report()];
 });
 assert.deepEqual(resumed,[false,true,size+1,93,94,recovered.overview]);
 console.log('Operations paging, publication, offline concurrency and interrupted projections passed ('+size+' visits)');
}finally{await browser?.close();await server.close()}
