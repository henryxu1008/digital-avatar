import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';
import {readPersistedStore} from './persisted-store.mjs';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-commerce-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch();
 const context=await browser.newContext();
 await context.route('**/*',route=>route.request().url()===origin+'/test'?
  route.fulfill({contentType:'text/html',body:'<!doctype html><title>commerce storage</title>'}):
  route.request().url().startsWith(origin+'/')?route.continue():route.abort());
 async function tab(){
  const p=await context.newPage();
  await p.goto(origin+'/test');
  await p.evaluate(async({key,actor})=>{
   sessionStorage.setItem(actor,'S001');sessionStorage.setItem('digital-avatar-visitor','V001');
   Object.assign(window,{key,actor,repo:await import('/src/local-persistence.ts'),commerce:await import('/src/commerce-history.ts'),
    stats:await import('/src/commerce-index.ts'),historyDB:await import('/src/history-storage.ts')});
   window.visit=async(id,kind,options={},store=repo.currentProject())=>{
    const rows=[];
    await commerce.visitCommerce(store,id,kind,(r,owner,label)=>{
     rows.push([r.id??r.orderId,owner,label??null]);if(rows.length===15)return false;
    },undefined,options);
    return rows;
   };
   window.openStore=async()=>{
    const opened=await repo.openLocalProject();
    if(opened.issue)throw Error(opened.issue);
    return opened.store;
   };
   window.charge=async(id,amount)=>{
    const s=repo.currentProject(),v=s.visitorAccounts[0],time=new Date().toISOString();
    const next={...s,visitorAccounts:[{...v,points:v.points-amount,ledger:[{orderId:id,time,amount:-amount},...v.ledger]},...s.visitorAccounts.slice(1)],
     serviceUsage:[{id,points:amount,time,buyerId:'visitor:V001',ownerId:'T001',productId:'p',productName:'新增用量',sessionId:id},...s.serviceUsage]};
    try{repo.saveProject(next);await repo.flushLearningWrites();return 'ok'}
    catch(e){if(e instanceof historyDB.StoreConflict)return 'conflict';throw e}
   };
  },{key:STORE_KEY,actor:SESSION_KEY});
  return p;
 }
 const a=await tab(),b=await tab();
 await a.evaluate(s=>{
  const time='2025-10-01T00:00:00Z';
  s.users.push({...s.users.find(u=>u.id==='S002'),id:'S004',name:'同学四'});
  s.personal.S004=s.personal.S002;
  s.visitorAccounts=[{id:'V001',name:'访客甲',points:18,ledger:[{orderId:'purchase',amount:-2,time},{orderId:'opening:V001',amount:20,time}]},
   {id:'v2',name:'访客乙',points:30,ledger:[{orderId:'opening:v2',amount:30,time}]}];
  s.serviceUsage=Array.from({length:700},(_,i)=>({id:'u'+i,time,buyerId:i%2?'S004':'S001',ownerId:'T001',sessionId:'s',
   productId:'p',productName:i===698?'尾页复习':'普通',points:1}));
  s.serviceUsage.push({id:'purchase',time,buyerId:'visitor:V001',ownerId:'T001',productId:'p',productName:'访客资源',sessionId:'s',points:2});
  s.mediaUsage=Array.from({length:340},(_,i)=>({id:'m'+i,time,userId:i%2?'S004':'S001',modelName:i===338?'尾页语音':'普通',
   points:1,task:'speech-synthesis',attachment:{name:'私有正文'+i,data:'x'.repeat(1024)}}));
  localStorage.setItem(key,JSON.stringify(s));
 },legacySeedStore());
 await context.setOffline(true);
 const out=await a.evaluate(async()=>{
  const s=await openStore(),raw=localStorage.getItem(key);
  let reads=0;
  const get=IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get=function(k){if(k[1]===1)reads++;return get.call(this,k)};
  const services=await visit('S001','service',{term:'尾页复习'}),media=await visit('S001','media',{term:'尾页语音'});
  const searches=reads;
  const tail=await visit('S001','media',{offset:168}),ledger=await visit('V001','visitor',{visitorLabels:true});
  const foreign=await visit('v2','visitor').then(()=>false,()=>true);
  const denied=await visit('S004','media').then(()=>false,()=>true);
  const seller=await visit('T001','service',{mode:'seller'}).then(()=>false,()=>true);
  const guest=await commerce.buyerService(s,'visitor:V001','u0');
  return {services,media,searches,tail,ledger,foreign,denied,seller,guest:!!guest,empty:!s.serviceUsage.length&&!s.mediaUsage.length&&!s.visitorAccounts[0].ledger.length,
   cold:['serviceUsage','mediaUsage','purchase','私有正文','orderId'].some(k=>raw.includes(k)),count:stats.serviceTotals(s,'T001','seller').count};
 });
 assert.deepEqual(out,{services:[['u698','S001',null]],media:[['m338','S001',null]],searches:2,
  tail:[['m336','S001',null],['m338','S001',null]],ledger:[['purchase','V001','访客资源'],['opening:V001','V001',null]],
  foreign:true,denied:true,seller:true,guest:false,empty:true,cold:false,count:701});
 const switched=await a.evaluate(async()=>{
  const previous=repo.currentProject();
  sessionStorage.setItem(actor,'T001');await repo.selectProjectAccount('T001');
  const seller=await visit('T001','service',{mode:'seller',offset:699});
  const stale=await visit('S001','service',{},previous).then(()=>false,()=>true);
  sessionStorage.setItem('digital-avatar-visitor','v2');await repo.selectProjectVisitor();
  const rows=await visit('v2','visitor'),denied=await visit('V001','visitor').then(()=>false,()=>true);
  sessionStorage.setItem('digital-avatar-visitor','V001');await repo.selectProjectVisitor();
  return {seller,stale,rows,denied};
 });
 assert.deepEqual(switched,{seller:[['u699','S004',null],['purchase','visitor:V001',null]],stale:true,rows:[['opening:v2','v2',null]],denied:true});
 await b.evaluate(async()=>{await openStore()});
 const attempts=await Promise.all([a,b].map(p=>p.evaluate(()=>charge('once',3))));
 assert.deepEqual(attempts.sort(),['conflict','ok']);
 const saved=await readPersistedStore(a);
 assert.equal(saved.visitorAccounts[0].points,15);
 assert.equal(saved.visitorAccounts[0].ledger.filter(l=>l.orderId==='once').length,1);
 assert.equal(saved.serviceUsage.filter(x=>x.id==='once').length,1);
 // A different account's pre-existing usage id must also roll back the
 // visitor debit. Neither the failed charge nor its search entry may leak.
 await b.evaluate(async()=>{await openStore()});
 assert.equal(await b.evaluate(()=>charge('u1',1)),'conflict');
 await context.setOffline(false);
 const c=await tab();
 await context.setOffline(true);
 const recovered=await c.evaluate(async()=>{
  const s=await openStore();
  return [s.visitorAccounts[0].points,await visit('visitor:V001','service',{term:'新增用量'}),stats.visitorTotals(s,s.visitorAccounts[0]).count];
 });
 assert.deepEqual(recovered,[15,[['once','visitor:V001',null]],3]);
 console.log('Commerce paging, indexed search, account switching and concurrent offline settlement passed');
}finally{await browser?.close();await server.close()}
