import assert from 'node:assert/strict';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {STORE_KEY,SESSION_KEY,migrateStoredData} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-directory-upgrade',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const ctx=await browser.newContext();
 await ctx.route('**/*',r=>r.request().url()===origin+'/fixture'?r.fulfill({contentType:'text/html',body:'<!doctype html>'}):
  r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 async function tab(){
  const page=await ctx.newPage();
  await page.goto(origin+'/fixture');
  await page.evaluate(async({root,session})=>{
   sessionStorage.setItem(session,'S001');
   Object.assign(window,{root,session,old:'physical-v5',noteKey:'doc-note:["S001","n"]',
    db:await import('/src/history-storage.ts'),repo:await import('/src/local-persistence.ts'),
    docs:await import('/src/resource-reader.ts'),files:await import('/src/course-file-store.ts'),
    dir:await import('/src/directory-index.ts'),idb:await import('/node_modules/idb-keyval/dist/index.js')});
   window.read=key=>db.useTable('readonly',t=>idb.promisifyRequest(t.get(key)));
   window.journal=db.learningDB+':journal:'+JSON.stringify([old,'edit-title']);
  },{root:STORE_KEY,session:SESSION_KEY});
  return page;
 }
 const first=await tab(),retry=await tab();
 // Build the actual v5 layout. Directory rows live only in the old root,
 // with separate resources and a header newer than its immutable body.
 await first.evaluate(async s=>{
  const {accountChanges}=await import('/src/account-records.ts'),{project}=await import('/src/learning-records.ts');
  const {chatRoot}=await import('/src/chat-records.ts'),{commerceRoot}=await import('/src/commerce-index.ts');
  const {resourceRoot}=await import('/src/resource-records.ts'),{seedResources}=await import('/src/learning-database.ts');
  const {summarize}=await import('/src/learning-summary.ts');
  const asset=id=>({id,kind:'pdf',size:8,originalName:id+'.pdf',publishedAt:'2026-01-01T00:00:00Z'});
  const a=asset('course-v5'),b=asset('hidden-v5');
  for(const {id} of [a,b]){
   await files.saveCourseDraft(id,{blob:new Blob(['original']),sections:[{label:'页',text:'原始讲义'}]});
   await files.releaseCourseDraft(id,Promise.resolve());
  }
  s.personal.S001.ledger[0].courseId=1;
  s.personal.S001.learningArtifacts=[{id:'artifact',kind:'学习笔记快照',sourceId:'n',courseId:1,
   title:'课程笔记',createdAt:'2026-01-01',materials:[],content:'学习产物'}];
  const course=s.courses.find(c=>c.id===1);
  course.materials.push(a.originalName);
  course.materialAssets={...course.materialAssets,[a.originalName]:a};
  s.personal.S001.learningNotes=[{id:'n',title:'初始',content:'离线保留的独特正文',courseId:1,material:a.originalName}];
  s.personal.T001.knowledgeBases=[{id:'db',name:'独立资料',intro:'',entries:[{
   id:'entry',title:'教师资料',enabled:true,content:'教师隐私',sourceType:'上传文件',sourceId:b.id,asset:b,sourceMaterials:[]}]}];
  for(let i=0;i<140;i++)s.orgs.push({id:'O-new-'+i,name:'异地组织'+i});
  const cold=project(resourceRoot(chatRoot(commerceRoot(s))));
  delete cold.quizAttempts;
  await db.useTable('readwrite',async table=>{
   const done=idb.promisifyRequest(table.transaction);
   table.add({layout:5,sequence:9,last:'previous-title'},[old]);
   for(const {key,value,history} of accountChanges(null,s,new Map())){
    if(key.startsWith('doc-')||key.startsWith('dir-'))continue;
    if(history)await db.writeHistory(table,old,0,history,true);
    const summary=summarize(old,key,old,value);
    table.add({key,value:summary,tag:old},[old,key]);
    if(value!==summary)table.add({key,value,tag:old},[old,0,key]);
   }
   await seedResources(table,old,s);
   const note=await idb.promisifyRequest(table.get([old,noteKey]));
   note.tag='previous-title';note.value.title='已提交标题';
   table.put(note,[old,noteKey]);
   // Stale lookup entries must not be copied wholesale during the move.
   table.put(true,[old,6,'stale','unused']);
   table.put(true,[old,3,'doc','doc-note','S001','过期','n',noteKey]);
   await done;
  });
  const row=await read([old,noteKey]),id='edit-title';
  localStorage.setItem(journal,JSON.stringify({id,items:[{key:noteKey,expected:row.tag,value:{...row.value,title:'离线新标题'}}]}));
  localStorage.setItem(root,JSON.stringify({...cold,__learning:{version:5,space:old,pending:[{id}]}}));
 },migrateStoredData(legacySeedStore()));
 await ctx.setOffline(true);

 // A foreign generation is never a valid body source, even with matching
 // document IDs. A valid journal must then survive an interrupted cutover.
 const interrupted=await first.evaluate(async()=>{
  const raw=localStorage.getItem(root),intent=localStorage.getItem(journal),invalid=JSON.parse(intent);
  invalid.items[0].value.__learningRef.space='foreign';
  localStorage.setItem(journal,JSON.stringify(invalid));
  const rejected=!!(await repo.openLocalProject()).issue&&localStorage.getItem(root)===raw;
  localStorage.setItem(journal,intent);
  let stage;
  const put=Storage.prototype.setItem,remove=IDBObjectStore.prototype.delete;
  Storage.prototype.setItem=function(key,value){
   if(key===root){
    stage=JSON.parse(value).__learning.space;
    throw new DOMException('interrupted','QuotaExceededError');
   }
   return put.apply(this,arguments);
  };
  IDBObjectStore.prototype.delete=function(key){
   // Model a tab disappearing before its cleanup handler finishes.
   if(stage&&key==='learning-stage:'+stage)throw Error('closed');
   return remove.apply(this,arguments);
  };
  try{
   const {issue}=await repo.openLocalProject(),head=stage&&await read([stage]);
   const original=await read([old,noteKey]);
   return {rejected,failed:!!issue,stage,partial:!!head?.stage&&head.sequence===10,
    untouched:localStorage.getItem(root)===raw&&localStorage.getItem(journal)===intent&&
     original.value.title==='已提交标题'&&original.value.__learningRef.space===old};
  }finally{Storage.prototype.setItem=put;IDBObjectStore.prototype.delete=remove}
 });
 assert.ok(interrupted.stage,JSON.stringify(interrupted));
 assert.deepEqual(interrupted,{rejected:true,failed:true,stage:interrupted.stage,partial:true,untouched:true});
 await first.close();

 const recovered=await retry.evaluate(async stage=>{
  const {store,issue}=await repo.openLocalProject();
  if(issue)throw Error(issue);
  // Wait behind the exclusive post-publication collection sweep.
  await navigator.locks.request(db.learningDB+':migration',()=>{});
  const data=JSON.parse(localStorage.getItem(root)),{space}=data.__learning,head=await read([space]);
  const note=store.personal.S001.learningNotes.find(n=>n.id==='n');
  const full=await docs.readResource(store,note),hits=[...await docs.searchResourceIds(store,[note],'独特正文')];
  const asset=store.courses.find(c=>c.id===1).materialAssets['course-v5.pdf'];
  const links=await db.useTable('readonly',t=>idb.promisifyRequest(t.getAllKeys(IDBKeyRange.bound([space,6],[space,6,[]]),8)));
  const classes=await db.useTable('readonly',t=>dir.directoryPage(t,space,'classes',{by:'studentId',value:'S001'}));
  const courseFile=await files.readStoredCourseFile(asset.id),hiddenFile=await files.readStoredCourseFile('hidden-v5');
  return {layout:head.layout,sequence:head.sequence,last:head.last,root:data.__learning.version,
   compact:!Object.hasOwn(data,'orgs')&&!data.__learning.pending&&!localStorage.getItem(journal),
   retired:!await read([old])&&!await read([stage])&&!await read('learning-stage:'+stage),
   body:full.content,title:full.title,ref:note.__learningRef.space===space&&note.__learningRef.tag===old,hits,
   files:[await courseFile.blob.text(),await hiddenFile.blob.text()],links:links.map(k=>k[2]),
   classes:classes.cells.map(c=>c.value.row.id),org:(await read([space,'dir-orgs:["O-new-139"]'])).value.row.name,
   refs:[await read([space,10,1,'bank:["S001"]']),await read([space,10,1,'catalog:["S001"]'])],
   stale:!!await read([space,3,'doc','doc-note','S001','过期','n',noteKey])};
 },interrupted.stage);
 assert.deepEqual(recovered,{layout:6,sequence:10,last:'edit-title',root:8,compact:true,retired:true,
  body:'离线保留的独特正文',title:'离线新标题',ref:true,hits:['n'],files:['original','original'],
  links:['course-v5','hidden-v5'],classes:['C01'],org:'异地组织139',refs:[true,true],stale:false});
 console.log('directory upgrade: v5 metadata journal, offline restart, attachment and index rebuild passed');
}finally{
 await browser?.close();
 await server.close();
}
