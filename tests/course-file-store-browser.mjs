import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import getPort from 'get-port';
import {createServer} from 'vite';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-course-file-store',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const context=await browser.newContext();
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>attachments</title>'});
  return route.continue();
 });
 async function tab(){
  const page=await context.newPage();
  await page.goto(origin+'/fixture');
  await page.evaluate(async()=>{
   Object.assign(window,{
    files:await import('/src/course-file-store.ts'),
    archive:await import('/src/course-file-archive.ts'),
    projectArchive:await import('/src/project-archive.ts'),
    repo:await import('/src/local-persistence.ts'),
    knowledge:await import('/src/personal-knowledge.ts'),
    search:await import('/src/course-assistant-retrieval.ts'),
    identity:await import('/src/identity.ts'),
    meta:id=>({id,originalName:'课程资料.docx',kind:'docx',size:70000,publishedAt:'2026-12-01'}),
    doc:(text='离线正文')=>({blob:new Blob(['a'.repeat(70000)],{type:'application/octet-stream'}),sections:[{label:'文档正文',text}]}),
    db:fn=>new Promise((resolve,reject)=>{
     const open=indexedDB.open('digital-avatar-course-files-v1',1);
     open.onupgradeneeded=()=>open.result.createObjectStore('files');
     open.onsuccess=()=>{
      const conn=open.result,tx=conn.transaction('files','readwrite'),r=fn(tx.objectStore('files'));
      tx.oncomplete=()=>{conn.close();resolve(r?.result)};
      tx.onabort=()=>{conn.close();reject(tx.error)};
     };
     open.onerror=()=>reject(open.error);
    }),
    extract:async id=>{
     const records=[];
     for await(const record of archive.exportCourseFile(meta(id)))records.push(record);
     return records;
    },
    restore:async(token,records,keep=true)=>{
     let i=1,success=false;
     try{
      const result=await archive.importCourseFile(token,records[0],async()=>records[i++]);
      if(i!==records.length||result.target!==records[0][1].id)throw Error('record mismatch');
      success=true;
      return true;
     }catch{return false}
     finally{await files.finishRestoredCourseFiles(token,success&&keep)}
    }
   });
  });
  return page;
 }
 const page=await tab(),peer=await tab();
 await context.setOffline(true);

 // v1 lazy upgrade interrupted after the new text records were issued.
 // Aborting must leave a single readable v1 original, with no partial index.
 const interrupted=await page.evaluate(async()=>{
  const data=doc('重复内容\n'.repeat(100000)+'孤立针尖段落');
  await db(t=>{t.add(data,'large');t.add(doc('尚未访问'),'untouched')});
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(value,key){
   const row=put.call(this,value,key);
   if(key==='large')this.transaction.abort();
   return row;
  };
  let rejected=false;
  try{await files.readStoredSections('large')}catch{rejected=true}
  finally{IDBObjectStore.prototype.put=put}
  return [rejected,(await db(t=>t.get('large'))).sections[0].text.endsWith('孤立针尖段落'),await db(t=>t.count())];
 });
 assert.deepEqual(interrupted,[true,true,2]);
 assert.deepEqual(await Promise.all([page,peer].map(p=>p.evaluate(async()=>{
  const matches=[];
  await files.visitCourseText('large',['针尖'],()=>false,(_,text)=>matches.push(text.includes('孤立针尖段落')),()=>{});
  return matches;
 }))),[[true],[true]]);

 // Check the public course answer path and count physical body reads, not
 // just the number of excerpts shown by the UI.
 assert.deepEqual(await page.evaluate(async()=>{
  const s=identity.seedStore(),course=s.courses[0],teacher=identity.activeUser(s,'T001');
  const name='课程资料.docx';
  course.materials=[name];course.materialAssets={[name]:meta('large')};
  const calls={blob:0,text:0};
  const get=IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get=function(key){
   if(key[0]==='file'&&key[2] in calls)calls[key[2]]++;
   return get.call(this,key);
  };
  try{
   const {hit}=await search.searchCourseFiles(s,teacher,course.id,[name],'针尖');
   const denied=await search.searchCourseFiles(s,{...teacher,id:'unrelated'},course.id,[name],'针尖').then(()=>false,()=>true);
   return [hit?.excerpt,calls,denied,(await db(t=>t.get('untouched'))).sections[0].text];
  }finally{IDBObjectStore.prototype.get=get}
 }),['孤立针尖段落',{blob:0,text:1},true,'尚未访问']);

 // Draft lease survives a concurrent sweep and closes with the tab. A
 // reference belonging to another account must also protect the original.
 await peer.evaluate(()=>files.saveCourseDraft('draft',doc()));
 await page.evaluate(()=>files.sweepCourseFiles(async()=>false));
 assert.equal(await page.evaluate(()=>files.collectCourseFile('draft')),false);
 assert.equal(await page.evaluate(async()=>restore('live',await extract('draft'))),false);
 await peer.close();
 // Closing a page and releasing its browser-process Web Locks are distinct
 // notifications. Synchronize with the latter rather than adding a timeout.
 await page.evaluate(()=>navigator.locks.request('digital-avatar-course-files:draft',()=>{}));
 // After a crash, a stale marker must not prevent comparing an identical
 // backup. Cancelled recovery retains the marker for ordinary garbage collection.
 assert.equal(await page.evaluate(async()=>restore('crashed',await extract('draft'),false)),true);
 await page.evaluate(()=>files.sweepCourseFiles(async()=>false));
 assert.deepEqual(await page.evaluate(async()=>{
  await files.sweepCourseFiles(async id=>id==='large',true);
  return files.checkStoredCourseFiles(['draft','large','untouched']);
 }),[undefined,'large',undefined]);

 // A failed commit can be replayed after a reload. Never drop an unconfirmed
 // original before checking durable references.
 assert.deepEqual(await page.evaluate(async()=>{
  await files.saveCourseDraft('stale',doc());
  await files.releaseCourseDraft('stale',Promise.resolve());
  await files.saveCourseDraft('journal',doc());
  await files.releaseCourseDraft('journal',Promise.reject(Error('interrupted'))).catch(()=>{});
  await files.sweepCourseFiles(async id=>id==='journal');
  await files.sweepCourseFiles(async()=>false);
  await files.discardCourseDraft('journal');
  return files.checkStoredCourseFiles(['journal','stale']);
 }),['journal',undefined]);

 // Missing files, corruption, conflicting IDs, active restore pins and
 // interrupted new imports must never clobber local or historical versions.
 assert.deepEqual(await page.evaluate(async()=>{
  const records=await extract('large');
  const existing=await restore('same',records);
  const collision=await restore('missing',[['courseFile',meta('large'),'missing']]);
  const damaged=structuredClone(records);
  damaged.find(r=>r[0]==='course-text')[2]='x';
  const invalid=await restore('invalid',damaged);
  await files.collectCourseFile('large');
  await db(t=>t.add(doc('其他版本'),'large'));
  const different=await restore('conflict',records);
  const original=(await files.readStoredSections('large'))[0].text;
  await files.collectCourseFile('large');
  let i=1;
  await archive.importCourseFile('incomplete',records[0],async()=>records[i++]);
  const removed=await files.collectCourseFile('large');
  await files.finishRestoredCourseFiles('incomplete',false);
  const cleared=!(await files.readStoredCourseFile('large'));
  const restored=await restore('complete',records);
  const doc2=await files.readStoredCourseFile('large');
  const text=doc2.sections[0].text.endsWith('孤立针尖段落');
  const blob=doc2.blob.size;
  await files.collectCourseFile('large');
  await files.collectCourseFile('journal');
  const left=await db(t=>t.count());
  return {existing,collision,invalid,different,original,removed,cleared,restored,text,blob,left};
 }),{existing:true,collision:false,invalid:false,different:false,original:'其他版本',removed:false,cleared:true,restored:true,text:true,blob:70000,left:0});
 // A workbook can expand well beyond its zipped size. Stream the exported
 // frames into a pinned restore, including empty sheets and multi-block rows.
 const scale=process.argv.includes('--scale');
 const workbook=await page.evaluate(async scale=>{
  const id='workbook',asset={...meta(id),kind:'xlsx',originalName:'资料.xlsx'};
  const sheetCount=scale?9:3;
  async function* sheets(){
   yield {label:'空表',text:'',rows:[]};
   const cell='x'.repeat(scale?4000:1000),rows=Array.from({length:scale?2000:360},()=>[cell]);
   const text=rows.map(r=>r[0]).join('\n');
   for(let i=0;i<sheetCount;i++)yield {label:'表'+i,rows,text};
  }
  await files.stageRestoredCourseFile(id,{blob:doc().blob},'seed-book',sheets());
  await files.finishRestoredCourseFiles('seed-book',true);
  const reader=archive.exportCourseFile(asset);
  const first=(await reader.next()).value;
  const original=IDBObjectStore.prototype.getAll;
  let unbounded=0,chars=0,sections=0;
  IDBObjectStore.prototype.getAll=function(range,count){
   if(this.name==='files'&&range?.lower?.[1]===id&&(!count||count>32))unbounded++;
   return original.apply(this,arguments);
  };
  try{
   await archive.importCourseFile('verify-book',first,async()=>{
    const frame=(await reader.next()).value;
    if(frame[0]==='course-section'){chars+=frame[2];sections++}
    return frame;
   });
  }finally{IDBObjectStore.prototype.getAll=original;await files.finishRestoredCourseFiles('verify-book',false)}
  const finished=(await reader.next()).done;
  if(scale){await files.collectCourseFile(id);return {sections,unbounded,chars,finished}}
  const data=[];
  for await(const frame of archive.exportCourseFile(asset))data.push(frame);
  await files.collectCourseFile(id);
  // Fail after several committed section writes, before the final digest.
  const broken=await restore('broken-book',data.slice(0,-1));
  const partial=await db(t=>t.count(IDBKeyRange.bound(['file',id],['file',id,[]])));
  const ok=await restore('valid-book',data);
  const restored=await files.readStoredCourseFile(id);
  await files.collectCourseFile(id);
  return {sections,unbounded,finished,broken,partial,ok,rows:restored.sections.map(s=>s.rows.length)};
 },scale);
 if(scale){
  assert.ok(workbook.chars>128*1024*1024&&workbook.finished&&workbook.sections===10&&workbook.unbounded===0);
  console.log('Validated multi-sheet archive',workbook);
 }else assert.deepEqual(workbook,{sections:4,unbounded:0,finished:true,broken:false,partial:0,ok:true,rows:[0,360,360,360]});
 // Exercise the actual project archive and reference index. While the teacher
 // removes their copy, the student's private library is not mounted.
 const integration=await page.evaluate(async()=>{
  const {SESSION_KEY,activeUser,seedStore,publishCourseMaterial,removeCourseMaterial}=identity;
  sessionStorage.setItem(SESSION_KEY,'T001');
  const asset=meta('shared'),name=asset.originalName;
  let seed=seedStore();
  const teacher=activeUser(seed,'T001'),student=activeUser(seed,'S001'),cid=seed.courses[0].id;
  seed=publishCourseMaterial(seed,teacher,{courseId:cid,name,book:'',chapter:'',asset});
  seed=knowledge.saveKnowledge(seed,student,{name:'私有资料',intro:''});
  const baseId=seed.personal.S001.knowledgeBases[0].id;
  seed=knowledge.addKnowledgeDocument(seed,student,baseId,{title:name,asset,size:asset.size,fileType:asset.kind,sections:doc().sections,courseId:cid,material:name});
  if(!seed.personal.S001.knowledgeBases[0].entries.length)throw Error('knowledge entry not created');
  await db(t=>t.add(doc(),asset.id));
  await repo.replaceProject(await repo.replacementBaseline(),seed);
  const settle=async()=>{
   await repo.flushLearningWrites();
   await navigator.locks.request('digital-avatar-learning-v1:migration',()=>{});
  };
  await settle();
  const original=repo.currentProject();
  const backup=await projectArchive.backupBlob(original);
  const frames=JSON.parse(await backup.text()).records.filter(row=>row[0]==='courseFile'&&row[1].id===asset.id);
  const beforeSearch=await search.searchCourseFiles(original,teacher,cid,[name],'离线正文');
  repo.persistEditorStore(removeCourseMaterial(original,teacher,cid,name),original);
  await settle();
  const shared=!!await files.readStoredCourseFile(asset.id);
  sessionStorage.setItem(SESSION_KEY,'S001');
  const own=await repo.selectProjectAccount('S001');
  const denied=await search.searchCourseFiles(original,teacher,cid,[name],'离线正文').then(()=>false,()=>true);
  repo.persistEditorStore(knowledge.removeKnowledge(own,student,baseId),own);
  await settle();
  const released=!await files.readStoredCourseFile(asset.id);
  // An editor left open before deletion must not bind a now-dead ID.
  const stale=repo.currentProject();
  const reattach={...stale,personal:{...stale.personal,S001:{...stale.personal.S001,knowledgeBases:[{
   id:'new-base',name:'副本',entries:[{id:'old-source',asset,title:name,content:'资料副本',sourceType:'上传文件',sourceMaterials:[]}]
  }]}}};
  if(await repo.persistPrivateTurn(reattach,stale).then(()=>true,()=>false))throw Error('retired file was re-linked');
  if((await repo.openLocalProject()).issue)throw Error('could not reload after stale attachment conflict');
  const restored=await projectArchive.restoreBackupFile(backup,()=>true);
  await settle();
  const entry=repo.currentProject().personal.S001.knowledgeBases.find(k=>k.id===baseId)?.entries[0];
  const restoredText=(await files.readStoredSections(entry.asset.id))[0].text;
  return {count:frames.length,answer:beforeSearch.hit?.excerpt,shared,denied,released,restored,restoredText};
 });
 assert.deepEqual(integration,{count:1,answer:'离线正文',shared:true,denied:true,released:true,restored:true,restoredText:'离线正文'});
 console.log('Offline course file storage, indexed retrieval, lifecycle and archive checks passed');
}finally{
 await browser?.close();
 await server.close();
}
