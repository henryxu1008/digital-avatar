import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import getPort from 'get-port';
import {STORE_KEY,SESSION_KEY,activeUser} from '../src/identity.ts';
import {saveAvatarProfile} from '../src/personal-avatar.ts';
import {bindSkill} from '../src/student-skills.ts';
import {saveTrainingProduct,changeTrainingProduct,reviewTrainingProduct,productsFor} from '../src/training-commerce.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

function sample(){
 let store=legacySeedStore();
 const seller=activeUser(store,'S001'),admin=activeUser(store,'A001');
 store=saveAvatarProfile(store,seller,{name:'服务分身',intro:'学习伙伴',visibility:'仅自己'});
 const avatarId=store.personal.S001.avatars.at(-1).id;
 store=bindSkill(store,seller,'builtin-outline',avatarId,true);
 const policy={category:'经济学与管理学',inputRate:'1',outputRate:'2',freeCourseIds:[]};
 store=saveTrainingProduct(store,seller,{name:'服务',description:'资料提纲',avatarId,skillId:'builtin-outline',price:'1',policy});
 const id=productsFor(store,seller)[0].id;
 store=changeTrainingProduct(store,seller,id,'submit');
 store=reviewTrainingProduct(store,admin,seller.id,id,true,'通过');
 assert.equal(productsFor(store,seller)[0].status,'已发布');
 store.users.push({...activeUser(store,'S002'),id:'Outside',phone:'19900000088',studentNumber:'20249999'});
 store.personal.Outside=store.personal.S002;
 const teacher=activeUser(store,'T001');
 store=saveAvatarProfile(store,teacher,{name:'课程分身',intro:'课程答疑',visibility:'仅自己'});
 const courseAvatar=store.personal.T001.avatars.at(-1).id;
 store=bindSkill(store,teacher,'builtin-outline',courseAvatar,true);
 store=saveTrainingProduct(store,teacher,{name:'课程助教',description:'课程答疑',avatarId:courseAvatar,skillId:'builtin-outline',price:'1',policy:{...policy,courseId:1}});
 store=changeTrainingProduct(store,teacher,productsFor(store,teacher)[0].id,'submit');
 assert.equal(productsFor(store,teacher)[0].status,'已发布');
 return store;
}
const size=process.argv.includes('--scale')?100000:151;
const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-product-storage',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();browser=await chromium.launch();
 const context=await browser.newContext();
 await context.route('**/*',r=>r.request().url()===origin+'/fixture'?
  r.fulfill({contentType:'text/html',body:'<!doctype html><title>products</title>'}):
  r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 async function tab(){
  const p=await context.newPage();
  await p.goto(origin+'/fixture');
  await p.evaluate(async({key,actor,size})=>{
   sessionStorage.setItem(actor,'S001');
   Object.assign(window,{key,actor,size,db:await import('/src/history-storage.ts'),repo:await import('/src/local-persistence.ts'),
    dir:await import('/src/directory-state.ts'),market:await import('/src/market-conversations.ts'),
    assets:await import('/src/skill-asset-storage.ts'),migrate:await import('/src/activity-index.ts'),index:await import('/src/product-index.ts'),consult:await import('/src/service-consultation.ts'),biz:await import('/src/business-query.ts')});
   window.pageOf=s=>dir.directoryState(s).productPage;
   window.rows=s=>s.personal.S001?.trainingProducts??[];
   window.readPage=async window=>repo.selectProductWindow(window).catch(e=>{throw Error('Window failed '+JSON.stringify(window)+': '+e.stack)});
   window.openStore=async()=>{
    const result=await repo.openLocalProject();
    if(result.issue)throw Error(result.issue);
    return result.store;
   };
   window.asUser=async id=>{sessionStorage.setItem(actor,id);return repo.selectProjectAccount(id).catch(e=>{throw Error('Switch failed '+id+': '+e.stack)})};
   window.save=async(id,name)=>{
    const s=repo.currentProject(),profile=s.personal.S001;
    if(!rows(s).some(p=>p.id===id))throw Error('missing edit target '+id);
    const trainingProducts=rows(s).map(p=>p.id===id?{...p,name}:p);
    try{
     repo.saveProject({...s,personal:{...s.personal,S001:{...profile,trainingProducts}}});
     await repo.flushLearningWrites();
     return 'ok';
    }catch(e){if(e instanceof db.StoreConflict)return 'conflict';throw e}
   };
  },{key:STORE_KEY,actor:SESSION_KEY,size});
  return p;
 }
 const a=await tab(),b=await tab();
 await context.setOffline(true);
 const installed=await a.evaluate(async store=>{
  const seller=store.personal.S001,template=seller.trainingProducts[0];
  const content='Published file '.repeat(512);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(content));
  const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  await assets.restoreBackupSkillAsset(hash,content);
  window.marker='skill-asset:v1:'+hash;
  seller.trainingProducts=Array.from({length:size},(_,i)=>({...template,id:'p'+i,name:'商品 '+i,
   ...(i===size-1?{versions:[{...template,files:[{path:'guide.txt',content:marker}],description:'历史证据'.repeat(16000)}]}:{})}));
  seller.trainingProducts.push({...template,id:'private',status:'草稿',name:'未公开内容'});
  const s=await repo.replaceProject(await repo.replacementBaseline(),store);
  const raw=localStorage.getItem(key),space=JSON.parse(raw).__learning.space;
  const shell=await db.useTable('readonly',async t=>new Promise(resolve=>{
   const req=t.get([space,'dir-personal:["S001"]']);
   req.onsuccess=()=>resolve(req.result.value.row);
  }));
  return [rows(s).length,'trainingProducts' in shell,raw.includes('未公开内容'),raw.includes('历史证据')];
 },sample());
 assert.deepEqual(installed,[0,false,false,false]);
 const loaded=await a.evaluate(async()=>{
  let reads=0;
  const proto=IDBObjectStore.prototype,get=proto.get,getAll=proto.getAll;
  proto.getAll=function(range,limit){
   if(range?.lower?.[1]==='prod:')throw Error('Unscoped product value scan');
   return getAll.apply(this,arguments);
  };
  proto.get=function(k){if(String(k[1]).startsWith('prod:'))reads++;return get.call(this,k)};
  try{
   const s=await openStore(),before=reads;
   const course=market.courseServiceEntry(s,s.users.find(u=>u.id==='S001'),1);
   const end=await readPage({kind:'market',page:Math.ceil(size/20)});
   const last=market.marketEntries(end,[]).at(-1),marketReads=reads-before;
   if(assets.skillAssetContent(marker).length!==7680)throw Error('Missing file on last page');
   const query=await readPage({kind:'market',query:'商品 '+(size-1),source:'学生'});
   const own=await readPage({kind:'owner',status:'草稿'});
   const present=()=>{try{return !!assets.skillAssetContent(marker)}catch{return false}};
   if(present())throw Error('Old page retained its attachments');
   const switched=await asUser('T001');
   const direct=await readPage({kind:'service',keys:['service:S001:private','service:S001:p'+(size-1)]});
   if(!present())throw Error('Requested file was not reloaded');
   const review=await readPage({kind:'review'}).then(()=>false,()=>true);
   await asUser('A001');
   if(present())throw Error('Previous account retained its attachments');
   const admin=await readPage({kind:'review',status:'已发布',page:2});
   const foreign=await asUser('Outside');
   return {cold:[before,rows(s).length,course?.name,foreign.personal.T001?.trainingProducts?.length??0],market:[pageOf(end).total,last?.key,marketReads],
    query:[pageOf(query).total,rows(query).length],draft:rows(own).map(p=>p.id),
    switched:rows(switched).length,keys:rows(direct).map(p=>p.id),denied:review,
    review:[pageOf(admin).total,rows(admin).length]};
  }finally{proto.get=get;proto.getAll=getAll}
 });
 const last='p'+(size-1);
 assert.deepEqual(loaded,{cold:[1,0,'课程助教',0],market:[size,'service:S001:'+last,(size%20||20)+1],query:[1,1],
  draft:['private'],switched:0,keys:[last],denied:true,review:[size+1,20]});
 const reopen=async(p,id)=>p.evaluate(async id=>{
  sessionStorage.setItem(actor,'S001');await openStore();await readPage({kind:'owner',id});
 },id);
 async function concurrent(idA,idB,label){
  await Promise.all([reopen(a,idA),reopen(b,idB)]);
  return (await Promise.all([a.evaluate(([id,name])=>save(id,name),[idA,label+' A']),
   b.evaluate(([id,name])=>save(id,name),[idB,label+' B'])])).sort();
 }
 assert.deepEqual(await concurrent('p0',last,'独立编辑'),['ok','ok']);
 assert.deepEqual(await concurrent('p1','p1','同一商品'),['conflict','ok']);
 await context.setOffline(false);
 const c=await tab();
 await context.setOffline(true);
 const recovered=await c.evaluate(async()=>{
  await openStore();
  const s=await readPage({kind:'owner',id:'p'+(size-1)});
  return [pageOf(s).total,rows(s)[0].name,rows(s).at(-1).name,rows(s).at(-1).versions[0].description.length,
   await save('p0','商品 100')];
 });
 assert.deepEqual(recovered,[size+1,'独立编辑 A','独立编辑 B',64000,'conflict']);
 // An author withdraws while another tab holds a valid consultation form.
 await reopen(a,'p2');
 await b.evaluate(async()=>{
  await openStore();await asUser('T001');
  const s=await readPage({kind:'service',keys:['service:S001:p2']});
  const draft=consult.createServiceLead(s,'S001','p2',{requestId:'stale',name:'测试',contactType:'微信',contact:'test_abc',need:'咨询',consent:true},'T001');
  if(!draft.id)throw Error(draft.error);
  window.stale=draft.store;
 });
 await a.evaluate(async()=>{
  const s=repo.currentProject();
  const trainingProducts=rows(s).map(p=>p.id==='p2'?{...p,status:'已下架'}:p);
  repo.saveProject({...s,personal:{...s.personal,S001:{...s.personal.S001,trainingProducts}}});
  await repo.flushLearningWrites();
 });
 assert.equal(await b.evaluate(async()=>{
  try{repo.saveProject(stale);await repo.flushLearningWrites();return false}
  catch(e){if(e instanceof db.StoreConflict)return true;throw e}
 }),true);
 const removed=await a.evaluate(async()=>{
  const s=await readPage({kind:'service',keys:['service:S001:p2']});
  const list=await readPage({kind:'market',page:1});
  const report=await readPage({kind:'business'});
  return [rows(s).length,pageOf(list).total,pageOf(report).total];
 });
 assert.deepEqual(removed,[0,size-1,size]);
 if(size<1000){
  const recoveredIndex=await a.evaluate(async()=>{
   const {space}=repo.historyContext(repo.currentProject());
   const result=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
   await db.useTable('readwrite',t=>result(t.delete([space,14])));
   const stop=Error('interrupted'),proto=IDBObjectStore.prototype,put=proto.put;
   let interrupted=false;
   proto.put=function(value,key){
    if(key?.[0]===space&&key[1]===14&&String(value.after?.[1]).startsWith('prod:'))interrupted=true;
    return put.apply(this,arguments);
   };
   try{
    await migrate.ensureActivities(space,undefined,()=>{if(interrupted)throw stop}).catch(e=>{if(e!==stop)throw e});
   }finally{proto.put=put}
   const checkpoint=await db.useTable('readonly',t=>result(t.get([space,14])));
   await migrate.ensureActivities(space);
   await openStore();
   const end=await readPage({kind:'market'});
   return [interrupted,checkpoint.ready,checkpoint.after[1].startsWith('prod:'),pageOf(end).total,pageOf(end).refs.get(JSON.stringify(['public-category','经济学与管理学']))];
  });
  assert.deepEqual(recoveredIndex,[true,false,true,size-1,size-1]);
 }
 if(size<1000){
  await context.setOffline(false);
  const ui=await context.newPage(),errors=[];
  ui.on('pageerror',e=>errors.push(e.message));
  await ui.goto(origin+'/visitor');
  await ui.getByText('独立编辑 A',{exact:true}).first().waitFor();
  await ui.locator('.runtime-pagination').getByRole('button',{name:'下一页'}).click();
  await ui.getByText('商品 18',{exact:true}).first().waitFor();
  await ui.getByLabel('搜索公开资源').fill('独立编辑 B');
  await ui.getByText('独立编辑 B',{exact:true}).first().waitFor();
  assert.equal(await ui.getByText('商品 18',{exact:true}).count(),0);
  await ui.evaluate(k=>sessionStorage.setItem(k,'S001'),SESSION_KEY);
  await ui.goto(origin+'/student/products');
  await ui.getByText('独立编辑 A',{exact:true}).first().waitFor();
  await ui.getByLabel('搜索服务',{exact:true}).fill('独立编辑 B');
  await ui.getByText('独立编辑 B',{exact:true}).first().waitFor();
  await ui.goto(origin+'/student/business');
  await ui.locator('.product-performance .sw-pages').getByRole('button',{name:'下一页'}).click();
  await ui.locator('.product-performance').getByText('商品 26',{exact:true}).first().waitFor();
  await ui.evaluate(k=>sessionStorage.setItem(k,'A001'),SESSION_KEY);
  await ui.goto(origin+'/admin/products');
  await ui.getByRole('button',{name:'师生商品审核'}).click();
  await ui.getByLabel('搜索师生服务').fill('独立编辑 B');
  await ui.getByText('独立编辑 B',{exact:true}).first().waitFor();
  assert.deepEqual(errors,[]);
  await ui.close();
 }
 console.log('Product entity pagination, authorization, offline concurrency and recovery passed:',size);
}finally{await browser?.close();await server.close()}
