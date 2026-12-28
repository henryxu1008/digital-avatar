import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-directory-batch',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const ctx=await browser.newContext();
 await ctx.route('**/*',route=>{
  const url=route.request().url();
  if(url===origin+'/batch')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
  return url.startsWith(origin+'/')?route.continue():route.abort();
 });
 async function tab(){
  const page=await ctx.newPage();
  await page.goto(origin+'/batch');
  await page.evaluate(async({key,session})=>{
   Object.assign(window,{key,session,repo:await import('/src/local-persistence.ts'),ids:await import('/src/identity.ts'),
    db:await import('/src/learning-database.ts'),dir:await import('/src/directory-index.ts'),
    manage:await import('/src/directory-management.ts'),batch:await import('/src/directory-batch-service.ts')});
   window.openAs=async actor=>{
    sessionStorage.setItem(session,actor);
    const snapshot=await repo.openLocalProject();
    if(snapshot.issue)throw Error(snapshot.issue);
   };
   window.current=repo.currentProject;
   window.actor=()=>ids.activeUser(current(),sessionStorage.getItem(session));
   window.draft=()=>batch.loadUserBatch(current());
   window.conflict=promise=>promise.then(()=>false,e=>{if(e instanceof db.StoreConflict)return true;throw e});
   window.select=async (accounts,action,org)=>{
    const rows=await manage.readDirectoryItems(current(),actor(),'users',accounts);
    return batch.saveUserBatch(current(),await draft(),rows,action,org);
   };
   window.rename=async (lane,id,name)=>{
    const {row,tag}=await manage.readDirectoryItem(current(),actor(),lane,id);
    await manage.applyDirectory(current(),actor(),{lane,row:{...row,name},expected:tag});
   };
   window.inspect=async revision=>{
    const {space}=repo.historyContext(current());
    const {head,entries}=await db.readChanges(space,[dir.dirKey('audits',revision),dir.dirKey('users','U0'),dir.dirKey('users','U499')]);
    const [audit,...users]=entries;
    return {sequence:head.sequence,receipt:audit?.value.row.id??null,
     accounts:users.map(c=>[c.value.row.orgId,c.value.row.status]),
     targets:await (await import('/src/history-storage.ts')).useTable('readonly',t=>dir.directoryCount(t,space,'users',{by:'orgId',value:'destination'}))};
   };
  },{key:STORE_KEY,session:SESSION_KEY});
  return page;
 }
 const a=await tab(),b=await tab(),c=await tab();
 const root=await a.evaluate(async()=>{
  const s=ids.initialStore();
  s.orgs.push({id:'origin',name:'原组织',parentId:'O00'},{id:'destination',name:'目标组织',parentId:'O00'});
  for(let i=0;i<=500;i++){
   const id='U'+i;
   s.users.push({id,name:'用户'+i,orgId:'origin',role:i%2?'教师端':'学生端',status:'启用',access:'普通',phone:'1990000'+String(1000+i)});
   s.personal[id]=ids.emptyPersonal();
  }
  s.users.push({...ids.activeUser(s,'A001'),id:'A-PEER',name:'另一管理员',phone:'19900009901'});
  s.personal['A-PEER']=ids.emptyPersonal();
  await repo.replaceProject(await repo.replacementBaseline(),s);
  await openAs('A001');
  return localStorage.getItem(key);
 });
 await b.evaluate(()=>openAs('A001'));
 await c.evaluate(()=>openAs('A-PEER'));
 // A request-level success is provisional until the draft transaction
 // completes. Force an abort for both selection and clearing.
 assert.deepEqual(await a.evaluate(async()=>{
  const proto=IDBObjectStore.prototype;
  const attempt=async (method,abort)=>{
   const original=proto[method];
   let complete=false,aborted=false,failed=false;
   proto[method]=function(...args){
    const req=original.apply(this,args);
    const key=args.at(-1);
    if(key?.[2]==='user-batch'){
     this.transaction.addEventListener('complete',()=>{complete=true});
     req.addEventListener('success',()=>{if(abort){aborted=true;this.transaction.abort()}});
    }
    return req;
   };
   try{
    if(method==='put')await select(['U0']);
    else await batch.saveUserBatch(current(),await draft(),[]);
   }catch(e){failed=true}
   finally{proto[method]=original}
   return [failed,complete,aborted,!!await draft()];
  };
  return [await attempt('put',true),await attempt('put',false),await attempt('delete',true),await attempt('delete',false)];
 }),[[true,false,true,false],[false,true,false,true],[true,false,true,true],[false,true,false,false]]);
 const revision=await a.evaluate(async()=>{
  let after,rows=[];
  do{
   const result=await manage.queryDirectory(current(),actor(),'users',{by:'orgId',value:'origin',limit:24,after});
   rows.push(...result.rows);after=result.after;
  }while(after);
  if(rows.length!==501||!await conflict(batch.saveUserBatch(current(),undefined,rows)))throw Error('selection limit');
  const first=await batch.saveUserBatch(current(),undefined,rows.slice(0,24));
  const queued=await batch.saveUserBatch(current(),first,rows.slice(0,500),'transfer','destination');
  if(queued.members.some(m=>m.row||m.name))throw Error('draft duplicated a profile');
  return queued.revision;
 });
 assert.equal(await b.evaluate(async()=>{
  const prior=await draft();
  return conflict(batch.saveUserBatch(current(),undefined,prior.members));
 }),true);
 assert.equal(await c.evaluate(async()=>!!await draft()),false);
 await ctx.setOffline(true);
 // Abort after the first 64 users have reached IndexedDB. The changes,
 // relation keys, receipt and draft deletion must all roll back together.
 const before=await a.evaluate(id=>inspect(id),revision);
 assert.equal(await a.evaluate(async()=>{
  const put=IDBObjectStore.prototype.put;
  let aborted=false,writes=0;
  IDBObjectStore.prototype.put=function(value,...args){
   const req=put.call(this,value,...args);
   if(value?.key?.startsWith('dir-users:')&&++writes===70)req.onsuccess=()=>{aborted=true;this.transaction.abort()};
   return req;
  };
  try{await batch.submitUserBatch(current(),await draft());return false}
  catch(e){return aborted}
  finally{IDBObjectStore.prototype.put=put}
 }),true);
 assert.deepEqual(await b.evaluate(id=>inspect(id),revision),before);
 await a.close();
 const completed=await b.evaluate(async()=>{
  await openAs('A001');
  window.sent=await draft();
  return batch.submitUserBatch(current(),sent);
 });
 assert.deepEqual(completed,{replayed:false,count:500});
 const after=await b.evaluate(id=>inspect(id),revision);
 assert.deepEqual(after,{sequence:before.sequence+1,receipt:revision,targets:500,accounts:[['destination','启用'],['destination','启用']]});
 assert.equal(await b.evaluate(async()=>!!await draft()),false);
 await c.evaluate(()=>rename('users','U500','另一次提交'));
 await b.evaluate(()=>openAs('A001'));
 // Losing the success response cannot apply the same batch again, even
 // after an unrelated transaction has advanced the head sequence.
 assert.deepEqual(await b.evaluate(()=>batch.submitUserBatch(current(),sent)),{replayed:true});
 assert.deepEqual(await b.evaluate(id=>inspect(id),revision),{...after,sequence:after.sequence+1});
 assert.equal(await b.evaluate(()=>localStorage.getItem(key)),root);
 await ctx.setOffline(false);

 // A changed destination invalidates approval. A teacher cannot resume the
 // administrator's selection. Another administrator has an independent list.
 await b.evaluate(()=>select(['U0','U499'],'transfer','origin'));
 await c.evaluate(()=>rename('orgs','origin','组织已更名'));
 assert.equal(await b.evaluate(async()=>conflict(batch.submitUserBatch(current(),await draft()))),true);
 assert.equal(await b.evaluate(async()=>{await openAs('T001');return conflict(draft())}),true);
 await b.evaluate(()=>openAs('A001'));
 assert.equal(await b.evaluate(async()=>!!await draft()),true);

 // Stop after validation but before the shared write lock. Mutating a
 // different selected row must still reject the full transaction.
 const pause=(page,checkConflict=true)=>page.evaluate(async check=>{
  const locks=navigator.locks,request=locks.request;
  let paused;
  const entered=new Promise(resolve=>{paused=resolve});
  const resume=new Promise(resolve=>{window.releaseBatch=resolve});
  locks.request=function(name,options,...args){
   if(options?.mode!=='shared')return request.call(this,name,options,...args);
   locks.request=request;
   paused();
   return resume.then(()=>request.call(this,name,options,...args));
  };
  const attempt=batch.submitUserBatch(current(),await draft());
  window.response=check?conflict(attempt):attempt;
  await Promise.race([entered,response.then(()=>{throw Error('write lock was not reached')})]);
 },checkConflict);
 const resume=page=>page.evaluate(()=>{releaseBatch();return response});
 await b.evaluate(()=>select(['U0','U499'],'disable'));
 await pause(b);
 await c.evaluate(()=>rename('users','U499','已更名'));
 assert.equal(await resume(b),true);
 assert.deepEqual((await b.evaluate(id=>inspect(id),revision)).accounts,after.accounts);
 // Superseding the very same draft during that gap also cancels the write.
 await b.evaluate(()=>select(['U0','U499'],'disable'));
 await pause(b);
 const peer=await tab();
 await peer.evaluate(async()=>{await openAs('A001');await select(['U0'],'disable')});
 assert.equal(await resume(b),true);
 assert.deepEqual((await b.evaluate(id=>inspect(id),revision)).accounts,after.accounts);
 assert.deepEqual(await b.evaluate(async()=>batch.submitUserBatch(current(),await draft())),{replayed:false,count:1});
 assert.deepEqual((await b.evaluate(id=>inspect(id),revision)).accounts,[['destination','停用'],['destination','启用']]);
 // Both tabs reach confirmation before either commits. The second tab
 // must report the first receipt, with no additional transaction.
 await b.evaluate(()=>select(['U0'],'enable'));
 await pause(b,false);
 const priorSequence=(await b.evaluate(id=>inspect(id),revision)).sequence;
 assert.deepEqual(await peer.evaluate(async()=>batch.submitUserBatch(current(),await draft())),{replayed:false,count:1});
 assert.deepEqual(await resume(b),{replayed:true});
 assert.equal((await b.evaluate(id=>inspect(id),revision)).sequence,priorSequence+1);
 assert.deepEqual((await b.evaluate(id=>inspect(id),revision)).accounts,after.accounts);
 // The batch endpoint must refuse administrators as targets. A revoked
 // actor cannot commit an earlier approval, even with a stale mounted view.
 assert.equal(await c.evaluate(async()=>{
  const d=await select(['A001'],'disable');
  const denied=await conflict(batch.submitUserBatch(current(),d));
  await batch.saveUserBatch(current(),d,[]);
  return denied;
 }),true);
 await b.evaluate(()=>select(['U499'],'disable'));
 await pause(b);
 await c.evaluate(async()=>{
  const {row,tag}=await manage.readDirectoryItem(current(),actor(),'users','A001');
  await manage.applyDirectory(current(),actor(),{lane:'users',row:{...row,status:'停用'},expected:tag});
 });
 assert.equal(await resume(b),true);
 assert.deepEqual((await c.evaluate(id=>inspect(id),revision)).accounts,after.accounts);
 assert.equal(await b.evaluate(()=>conflict(draft())),true);
 // Restoring permissions changes the administrator's version. The old
 // approval stays invalid, but the new principal can discard it.
 await c.evaluate(async()=>{
  const {row,tag}=await manage.readDirectoryItem(current(),actor(),'users','A001');
  await manage.applyDirectory(current(),actor(),{lane:'users',row:{...row,status:'启用'},expected:tag});
 });
 await b.evaluate(()=>openAs('A001'));
 assert.deepEqual(await b.evaluate(async()=>{
  const old=await draft();
  const denied=await conflict(batch.submitUserBatch(current(),old));
  const stale=await conflict(batch.saveUserBatch(current(),old,old.members,'disable'));
  await batch.saveUserBatch(current(),old,[]);
  return [denied,stale,!!await draft()];
 }),[true,true,false]);
 // Exercise the actual manager. A cross-page selection survives navigation
 // and an interrupted confirmation. Reloading never commits implicitly.
 const ui=await ctx.newPage();
 await ui.addInitScript(key=>sessionStorage.setItem(key,'A001'),SESSION_KEY);
 const href=await b.evaluate(async()=>(await import('/src/app-routes.ts')).workspaceHref('管理端','用户管理'));
 const button=name=>ui.getByRole('button',{name,exact:true});
 const checkbox=id=>ui.getByRole('checkbox',{name:'批量选择账号 '+id,exact:true});
 ui.on('pageerror',e=>console.error(e.message));
 await ui.goto(new URL(href,origin).href);
 await ui.getByLabel('查询值',{exact:true}).fill('destination');
 await button('查询').click();
 await checkbox('U0').click();
 await ui.getByText('1 / 500',{exact:true}).waitFor();
 await button('下一页').click();
 await checkbox('U25').click();
 await ui.getByText('2 / 500',{exact:true}).waitFor();
 await button('上一页').click();
 assert.equal(await checkbox('U0').isChecked(),true);
 await button('目标组织编号').click();
 await ui.getByLabel('搜索组织',{exact:true}).fill('origin');
 await button('组织已更名 · origin').click();
 await button('批量转入组织').click();
 await button('确认批量操作').waitFor();
 await ui.reload();
 await button('确认批量操作').waitFor();
 assert.equal((await b.evaluate(id=>inspect(id),revision)).targets,500);
 await ctx.setOffline(true);
 await button('确认批量操作').click();
 await ui.getByText('已更新账号数 2',{exact:true}).waitFor();
 assert.equal((await b.evaluate(id=>inspect(id),revision)).targets,498);
 assert.equal(await b.evaluate(async()=>!!await draft()),false);
 await ctx.setOffline(false);
 console.log('Cross-page user batches, offline abort and restart, durable receipts, isolated drafts and stale approvals passed');
}finally{await browser?.close();await server.close()}
