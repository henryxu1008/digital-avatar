import {compareArchives} from '../deploy/p6-archive.mjs';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import getPort from 'get-port';
import {createServer} from 'vite';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {learningDB} from '../src/history-storage.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-project-archive',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 async function context(){
  const ctx=await browser.newContext();
  await ctx.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
   if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>archive</title>'});
   return route.continue();
  });
  return ctx;
 }
 async function tab(ctx){
  const page=await ctx.newPage();
  await page.goto(origin+'/fixture');
  await page.evaluate(async({root,account,db})=>{
   Object.assign(window,{root,account,db,
    repo:await import('/src/local-persistence.ts'),archive:await import('/src/project-archive.ts'),
    chatFiles:await import('/src/chat-attachments.tsx'),
    files:await import('/src/skill-asset-storage.ts'),records:await import('/src/history-storage.ts')});
   window.uploads=action=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('digital-avatar-chat-files');
    open.onsuccess=()=>{
     const conn=open.result,tx=conn.transaction('files','readwrite'),req=action(tx.objectStore('files'));
     tx.oncomplete=()=>{conn.close();resolve(req.result)};tx.onabort=()=>reject(tx.error);
    };
    open.onerror=()=>reject(open.error);
   });
   sessionStorage.setItem(account,'S001');
   window.current=()=>JSON.parse(localStorage.getItem(root)).__learning.space;
   window.table=(action,mode='readonly')=>records.useTable(mode,t=>new Promise((resolve,reject)=>{
    const req=action(t);
    t.transaction.oncomplete=()=>resolve(req?.result);t.transaction.onabort=()=>reject(t.transaction.error);
   }));
   window.count=()=>table(t=>t.count());
   window.get=key=>table(t=>t.get(key));
   window.save=async()=>{
    const s=repo.currentProject(),p=s.personal.S001;
    repo.saveProject({...s,personal:{...s.personal,S001:{...p,points:p.points+1}}});
    await repo.flushLearningWrites();
   };
   window.attempt=async action=>{try{await action();return false}catch{return true}};
   // Reframe deliberately changed fixtures with a valid outer checksum.
   window.repack=async lines=>{
    const text=lines.join('\n')+'\n';
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
    const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    return protect(new Blob([text,JSON.stringify(['end',lines.length-1,hash]),'\n]}\n']));
   };
   window.protect=blob=>{
    const f=new File([blob],'backup.json',{type:'application/json'});
    f.text=f.arrayBuffer=()=>{throw Error('unexpected whole-file read')};
    return f;
   };
  },{root:STORE_KEY,account:SESSION_KEY,db:learningDB});
  return page;
 }

 const ctx=await context(),a=await tab(ctx);
 const sample=await a.evaluate(async s=>{
  const time='2026-01-01T00:00:00.000Z',p=s.personal.S001;
  const [attachment]=await files.externalizeSkillFiles([{content:'离线技能附件🎙\n'.repeat(800)}]);
  const upload=await chatFiles.storeChatAttachment(new File(['原始附件'.repeat(12000)],'测试.txt',{type:'text/plain'}));
  s.users[0].profilePhoto=attachment.content;
  p.points=800;
  p.ledger=Array.from({length:800},(_,i)=>({id:1800000000000-Math.floor(i/2),amount:1,reason:'归档流水'+i}));
  p.demoArtifactsSeeded=true;
  p.ledger[0].courseId=1;
  p.learningArtifacts=[{id:'result',courseId:1,sourceId:'sample',kind:'学习笔记快照',title:'课程笔记',createdAt:time,materials:[],content:'超长笔记'.repeat(8192)}];
  p.generalChats=[{id:'chat',title:'归档对话',updatedAt:time,messages:Array.from({length:1101},(_,i)=>({
   id:'m'+i,role:'user',text:'提问\n'+i+' '+(i===1099?'尾页标志':'😀'.repeat(1024))
  }))}];
  p.favoriteConversations=['general:chat'];
  p.generalChats[0].messages[0].attachment=upload;
  p.generalChats[0].messages[1].attachment={...upload,id:'absent'};
  const other='S101';
  // The last class is outside the signed-in student's projection. Back
  // it up from the authoritative rows, including its course and materials.
  const orgId='O-00000139';
  s.users.push({...s.users.find(u=>u.id==='S001'),id:other,name:'另一位学生',phone:'18800000901',orgId},
   {...s.users.find(u=>u.id==='T001'),id:'T101',name:'另一位老师',phone:'18800000902',orgId});
  s.personal.T101=structuredClone(s.personal.T001);
  for(let i=0;i<140;++i){
   const suffix=String(i).padStart(8,'0'),classId='C-'+suffix;
   s.orgs.push({id:'O-'+suffix,name:'外部组织'+i});
   s.classes.push({id:classId,name:'外部班级'+i,orgId:'O-'+suffix,teacherId:'T101',studentIds:i===139?[other]:[]});
   s.courses.push({id:2000+i,name:'外部课程'+i,courseGroupId:'group-'+suffix,classId,teacher:'另一位老师',
    welcome:'欢迎',thinking:false,search:false,materials:['外部讲义'+i]});
  }
  s.personal[other]={...p,points:0,ledger:[],learningArtifacts:[]};
  s.personal[other].generalChats=[{id:'chat',title:'另一个账户',updatedAt:time,messages:[{id:'m0',role:'user',text:'隔离正文'}]}];
  s.mediaUsage=[{id:'media0',userId:'S001',modelName:'测试媒体',points:1,time,attachment:upload}];
  s.serviceUsage=[{id:'order',sessionId:'chat',buyerId:'S001',ownerId:other,productId:'demo',productName:'测试服务',time,points:1}];
  s.visitorAccounts=[{id:'guest',name:'游客',points:5,ledger:[{orderId:'visit',amount:5,time}]}];
  s.marketConversations=[{id:'market',principalId:'S001',agentKey:'agent',updatedAt:time,messages:[
   {id:'u',role:'用户',text:'文件',attachment:upload},
   {id:'a',role:'分身',text:'引用',courseSource:{kind:'会话附件',label:'测试',attachment:upload,version:upload.id}}
  ]}];
  await repo.replaceProject(await repo.replacementBaseline(),s);
  const space=current();
  // A deleted ledger can still have a durable reservation. A stale secondary
  // search key has no place in the portable file and must not survive restore.
  await table(t=>{
   t.put(true,[space,2,'batch','old-grant']);
   t.put(true,[space,10,1,'stale']);
   t.put(true,[space,3,'doc','general','S001','stale','chat','fake']);
  },'readwrite');
  return {other,space,asset:attachment.content,upload,outside:!repo.currentProject().courses.some(c=>c.id===2139)};
 },legacySeedStore());

 assert.equal(sample.outside,true);
 await ctx.setOffline(true);
 const meta=await a.evaluate(async()=>{
  let max=0,history=0,body=0;
  const getAll=IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.getAll=function(range,n){
   const req=getAll.apply(this,arguments);
   if(this.transaction.db.name===db){
    max=Math.max(max,n??Infinity);
    req.addEventListener('success',()=>{
     history+=req.result.filter(x=>x.kind==='ledger').length;
     body+=req.result.filter(x=>x.key?.startsWith('chat-body:')).length;
    });
   }
   return req;
  };
  try{
   let missing;
   window.file=protect(await archive.backupBlob(repo.currentProject(),false,n=>{missing=n}));
   if(missing!==1)throw Error('missing file was not reported');
   return {max,history,body,size:file.size,raw:localStorage.getItem(root).length};
  }finally{IDBObjectStore.prototype.getAll=getAll}
 });
 assert.ok(meta.size>4*1024*1024&&meta.raw<meta.size/10);
 assert.equal(meta.max,64);
 assert.ok(meta.history>=800&&meta.body>=1102,JSON.stringify(meta));

 // Drive the actual file-input recovery UI in a clean browser profile. Its
 // account, IndexedDB namespace and skill asset database all start empty.
 const download=a.waitForEvent('download');
 await a.evaluate(()=>{
  const link=document.createElement('a');
  link.href=URL.createObjectURL(file);link.download=file.name;link.click();
 });
 const path=await (await download).path();
 const clean=await context(),ui=await clean.newPage();
 ui.on('pageerror',e=>console.error(e.message));
 await ui.addInitScript(key=>{if(!localStorage.getItem(key))localStorage.setItem(key,'{broken')},STORE_KEY);
 await ui.goto(origin);
 const banner=ui.getByRole('alert').filter({hasText:'数据无法读取'});
 await banner.waitFor({timeout:90000});
 let prompt;
 ui.once('dialog',dialog=>{prompt=dialog.message();return dialog.accept()});
 await banner.locator('input[type=file]').setInputFiles(path);
 await banner.waitFor({state:'hidden',timeout:60000}).catch(async error=>{
  console.error(await banner.textContent());throw error;
 });
 const restored=await tab(clean);
 assert.match(prompt,/1 个对话、媒体、知识库或课程附件/);
 const result=await restored.evaluate(async({asset,other})=>{
  const {store,issue}=await repo.openLocalProject();
  if(issue)throw Error(issue);
  const space=current(),head=await get([space]),ctx={space,sequence:head.sequence,check:()=>{}};
  const row=await get([space,'artifact:["S001","result"]']);
  const service=await records.findCommerce(ctx,'service','order','S001');
  const media=await records.findCommerce(ctx,'media','media0','S001');
  const visitor=await records.findCommerce(ctx,'visitor','visit','guest');
  const path=[space,3,'doc','general','S001','尾页','chat','chat-body:["S001","general","chat",1099]'];
  const attachment=media.attachment.id;
  const user=(await get([space,'chat-body:["S001","general","chat",0]'])).value;
  const citation=(await get([space,'chat-body:["S001","market","market",1]'])).value.courseSource;
  const binary=await chatFiles.readChatAttachment(attachment);
  return {space,asset:(await files.readBackupSkillAsset(asset.split(':').at(-1))).length,
   files:await uploads(t=>t.count()),correct:(await binary.text())==='原始附件'.repeat(12000),
   bound:user.attachment.id===attachment&&citation.attachment.id===attachment&&citation.version===attachment,
   favorites:store.personal.S001.favoriteConversations,
   ref:row.value.__learningRef.space,content:(await get([space,0,row.key])).value.content.length,
   batch:await get([space,2,'batch','old-grant']),service:service.id,media:media.id,visitor:visitor.orderId,
   seller:await table(t=>t.count(IDBKeyRange.bound([space,4,'service',other],[space,4,'service',other,[]]))),
   found:await get(path),stale:!!await get([space,3,'doc','general','S001','stale','chat','fake']),
   points:store.personal.S001.points,privateText:(await get([space,'chat-body:'+JSON.stringify([other,'general','chat',0])])).value.text,
   references:[await get([space,10,1,'bank:["S001"]']),await get([space,10,1,'catalog:["S001"]']),!!await get([space,10,1,'stale'])],
   clean:!head.__archiveStage};
 },sample);
 assert.notEqual(result.space,sample.space);
 assert.equal(result.ref,result.space);
 assert.deepEqual(result.references,[true,true,false]);
 assert.equal(result.content,'超长笔记'.length*8192);
 assert.equal(result.asset,'离线技能附件🎙\n'.length*800);
 assert.deepEqual([result.files,result.correct,result.bound,result.favorites],[1,true,true,['general:chat']]);
 assert.deepEqual([result.points,result.privateText,result.batch,result.service,result.media,result.visitor,result.seller,result.found,result.stale,result.clean],
  [800,'隔离正文',true,'order','media0','visit',1,true,false,true]);
 // Compare every authoritative record after a clean-profile import.
 const secondDownload=restored.waitForEvent('download');
 await restored.evaluate(async()=>{
  const copy=await archive.backupBlob(repo.currentProject());
  const link=document.createElement('a');
  link.href=URL.createObjectURL(copy);link.download='round-trip.json';link.click();
 });
 const comparison=await compareArchives(path,await (await secondDownload).path());
 console.log('Archive comparison',JSON.stringify(comparison));
 assert.equal(comparison.exact,true);
 assert.equal(comparison.missing,1);
 assert.equal(comparison.missingAfter,1);
 await clean.setOffline(true);
 const external=await restored.evaluate(async other=>{
  const before=repo.currentProject(),data=JSON.parse(localStorage.getItem(root));
  const s=await repo.selectProjectAccount(other);
  const course=s.courses.find(c=>c.id===2139),cl=s.classes.find(c=>c.id===course?.classId);
  const org=s.orgs.find(o=>o.id===cl?.orgId);
  return [data.__learning.version,['users','classes','courses','orgs','personal','archivedCourses','archivedDemoCourses'].every(k=>!Object.hasOwn(data,k)),
   !before.courses.some(c=>c.id===2139),course?.name,course?.materials,cl?.name,cl?.teacherId,org?.name,s.users.find(u=>u.id===other)?.name];
 },sample.other);
 assert.deepEqual(external,[8,true,true,'外部课程139',['外部讲义139'],'外部班级139','T101','外部组织139','另一位学生']);
 await clean.close();

 // Keep the repeated fault injections just above two batch boundaries.
 // The multi-megabyte restore has already run through the real UI above.
 await a.evaluate(async({s,asset,upload})=>{
  const p=s.personal.S001;
  p.points=800;p.demoArtifactsSeeded=true;
  p.ledger=Array.from({length:140},(_,i)=>({id:1800000000000-i,amount:i===0?661:1,reason:'归档'}));
  p.learningArtifacts=[{id:'small',sourceId:'sample',kind:'学习笔记快照',title:'笔记',createdAt:'2026-01-01',materials:[],content:'原文'}];
  s.users[0].profilePhoto=asset;
  s.mediaUsage=[{attachment:upload,id:'m-small',userId:'S001',time:'2026-01-01',modelName:'素材',points:1}];
  // Freeze the previous directory format from the unscoped input. Reuse
  // only the unchanged history, resource, attachment and chat frames.
  const {migrateStoredData}=await import('/src/identity.ts'),{project}=await import('/src/learning-records.ts');
  const {chatRoot}=await import('/src/chat-records.ts'),{commerceRoot}=await import('/src/commerce-index.ts');
  const {resourceRoot}=await import('/src/resource-records.ts');
  const old=project(resourceRoot(chatRoot(commerceRoot(migrateStoredData(structuredClone(s),localStorage)))));
  delete old.quizAttempts;
  old.orgs.push({id:'O-00009999',name:'第五版归档独有组织'});
  window.v5=old;
  await repo.replaceProject(await repo.replacementBaseline(),s);
  window.file=protect(await archive.backupBlob(repo.currentProject()));
  if(!await archive.restoreBackupFile(file,()=>true)||await uploads(t=>t.count())!==1)throw Error('same-file restore duplicated a local file');
  await uploads(t=>t.put(new File(['另存附件'.repeat(12000)],upload.name,{type:upload.type}),upload.id));
 },{s:legacySeedStore(),asset:sample.asset,upload:sample.upload});

 // Interrupt a real restore after multiple successful write batches. The
 // original generation must remain visible and the aborted stage removable.
 const failures=await a.evaluate(async()=>{
  const n=await count(),rootBefore=localStorage.getItem(root),add=IDBObjectStore.prototype.add;
  const restore=(f=file)=>archive.restoreBackupFile(f,()=>true);
  let rows=0,aborted=false;
  IDBObjectStore.prototype.add=function(value,key){
   if(this.transaction.db.name===db&&key?.[1]===1&&++rows===91){
    aborted=true;this.transaction.abort();
   }
   return add.apply(this,arguments);
  };
  try{if(!await attempt(()=>restore()))throw Error('aborted stage published')}
  finally{IDBObjectStore.prototype.add=add}
  if(!aborted||await count()!==n)throw Error('aborted import leaked');
  const cancelled=await archive.restoreBackupFile(file,()=>false);
  const cut=await attempt(()=>restore(protect(file.slice(0,-10))));
  const appended=await attempt(()=>restore(protect(new Blob([file,'{}\n']))));
  const source=await file.slice().text(),start=source.indexOf('["end",'),digest=source.indexOf(',"',start)+2;
  const checksum=await attempt(()=>restore(protect(new Blob([source.slice(0,digest),source[digest]==='a'?'b':'a',source.slice(digest+1)]))));
  return [cancelled,cut,appended,checksum,localStorage.getItem(root)===rootBefore,await count()===n];
 });
 assert.deepEqual(failures,[false,true,true,true,true,true]);

 // Change a validly framed file and recalculate its checksum. Structural
 // validation must still reject cross-generation keys, stale body references,
 // and untrusted derived indexes before presenting a confirmation.
 const rejected=await a.evaluate(async()=>{
  const lines=(await file.slice().text()).trimEnd().split('\n').slice(0,-2);
  const artifact=lines.findIndex(line=>line.startsWith('["row",')&&line.includes('"__learningRef"'));
  const i=lines.findIndex(line=>line.startsWith('["row",')),asset=lines.findIndex(line=>line.startsWith('["asset",'));
  const row=prefix=>lines.findIndex(line=>line.startsWith('["row",')&&line.includes('"'+prefix+':'));
  const profile=row('dir-personal'),course=row('dir-courses'),org=row('dir-orgs'),materials=row('doc-course'),wallet=row('wallet');
  if([artifact,i,asset,profile,course,org,materials,wallet].some(n=>n<0))throw Error('missing archive cells');
  async function edit(pos,mutate){
   const parts=lines.slice(),row=JSON.parse(lines[pos].slice(0,-1));
   if(mutate){mutate(row);parts[pos]=JSON.stringify(row)+','}
   else parts.splice(pos,1);
   const blob=await repack(parts);
   let asked=false;
   return await attempt(()=>archive.restoreBackupFile(blob,()=>{asked=true;return false}))&&!asked;
  }
  return [await edit(i,r=>r[1][0]='other'),await edit(i,r=>r[1][1]=3),
   await edit(artifact,r=>r[2].value.__learningRef.tag='stale'),await edit(asset,r=>r[2]+='modified'),
   await edit(1,r=>r[1]=JSON.stringify({...JSON.parse(r[1]),mediaUsage:[]})),
   await edit(1,r=>r[1]=JSON.stringify({...JSON.parse(r[1]),users:[]})),
   await edit(1,r=>r[2].directoryRows++),await edit(profile,r=>r[2].value.row.points=100),
   await edit(course,r=>r[2].value.row.materials=[]),await edit(org,r=>r[2].value.row.id='wrong'),
   await edit(materials),await edit(wallet)];
 });
 assert.deepEqual(rejected,Array(12).fill(true));

 // A write can advance only the IDB sequence. Neither an in-progress export
 // nor a restore awaiting confirmation may silently combine the revisions.
 const race=await a.evaluate(async()=>{
  const space=current(),reader=(await archive.backupStream(repo.currentProject())).getReader();
  await reader.read();
  await save();
  const stopped=await attempt(async()=>{while(!(await reader.read()).done){}});
  let saving;
  const conflict=await attempt(()=>archive.restoreBackupFile(file,()=>{saving=save();return true}));
  await saving;
  return [stopped,conflict,current()===space,repo.currentProject().personal.S001.points];
 });
 assert.deepEqual(race,[true,true,true,802]);
 const filesAfter=await a.evaluate(async upload=>{
  const initial=await uploads(t=>t.count());
  await archive.restoreBackupFile(file,()=>true);
  const c1=await uploads(t=>t.count());
  await archive.restoreBackupFile(file,()=>true);
  const space=current(),ctx={space,sequence:(await get([space])).sequence,check:()=>{}};
  const {attachment}=await records.findCommerce(ctx,'media','m-small','S001');
  const old=await chatFiles.readChatAttachment(upload.id),stored=await chatFiles.readChatAttachment(attachment.id);
  return [initial,c1,await uploads(t=>t.count()),attachment.id!==upload.id,(await old.text()).startsWith('另存附件'),(await stored.text()).startsWith('原始附件'),repo.currentProject().personal.S001.points];
 },sample.upload);
 // The two deliberate, successful restores above reset the balance to the
 // archived 800. The interrupted import below must leave these 800 intact.
 assert.deepEqual(filesAfter,[1,2,2,true,true,true,800]);

 // A v5 backup has the directory inline. Interrupt the first import while
 // writing the directory, then retry with the exact same offline file.
 const legacy=await a.evaluate(async()=>{
  const lines=(await file.slice().text()).trimEnd().split('\n').slice(0,-2).filter(line=>{
   if(!line.startsWith('["row",'))return true;
   const [,key]=JSON.parse(line.slice(0,-1));
   return typeof key[1]!=='string'||!/^(dir-|act-|activity-shape:|guest:|prod:|roster-member:)/.test(key[1]);
  });
  const [,raw,head]=JSON.parse(lines[1].slice(0,-1));
  delete head.directoryRows;delete head.activityRows;delete head.entityRows;
  v5.__learning={version:5,space:JSON.parse(raw).__learning.space};
  lines[1]=JSON.stringify(['root',JSON.stringify(v5),{...head,layout:5}])+',';
  const backup=await repack(lines),before=localStorage.getItem(root),n=await count();
  const restore=()=>archive.restoreBackupFile(backup,()=>true);
  let aborted=false;
  const proto=IDBObjectStore.prototype,methods={add:proto.add,put:proto.put};
  for(const [method,write] of Object.entries(methods))proto[method]=function(value,key){
   if(this.transaction.db.name===db&&typeof key?.[1]==='string'&&key[1].startsWith('dir-orgs:')){
    aborted=true;this.transaction.abort();
   }
   return write.apply(this,arguments);
  };
  try{if(!await attempt(restore))throw Error('partial v5 import was published')}
  finally{Object.assign(proto,methods)}
  const retained=localStorage.getItem(root)===before&&await count()===n;
  if(!await restore())throw Error('v5 retry failed');
  const data=JSON.parse(localStorage.getItem(root)),org=await get([current(),'dir-orgs:["O-00009999"]']);
  return [aborted,retained,data.__learning.version,Object.hasOwn(data,'orgs'),org?.value.row.name,repo.currentProject().personal.S001.points];
 });
 assert.deepEqual(legacy,[true,true,8,false,'第五版归档独有组织',800]);

 // Simulate a browser process disappearing before EOF. The next startup
 // can reclaim just the interrupted stage, never an unrelated generation
 // named by a forged marker.
 const n=await a.evaluate(()=>count());
 await a.evaluate(async()=>{
  const bytes=new Uint8Array(await file.slice(0,1024*1024).arrayBuffer());
  file.stream=()=>new ReadableStream({start(controller){controller.enqueue(bytes)}});
  const add=IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add=function(value,key){
   if(key?.[1]===1)this.transaction.addEventListener('complete',()=>{window.staged=true},{once:true});
   return add.apply(this,arguments);
  };
  void archive.restoreBackupFile(file,()=>true);
 });
 await a.waitForFunction(()=>window.staged);
 // Keep the browser alive when closing its last application tab on Edge.
 // No application code or database connection runs in this blank page.
 const blank=await ctx.newPage();
 await a.close();
 await ctx.setOffline(false);
 const b=await tab(ctx);
 await blank.close();
 const recovered=await b.evaluate(async()=>{
  const {store,issue}=await repo.openLocalProject();
  if(issue)throw Error(issue);
  const lock=db+':archive-restore',fake=crypto.randomUUID(),other='restore-v1:'+fake;
  const size=await count();
  await archive.recoverAbandonedImports();
  if(await count()>=size)throw Error('interrupted stage was not reclaimed at startup');
  await table(t=>{
   t.add(true,[lock,fake]);
   t.add({sequence:0,layout:4,last:''},[other]);
  },'readwrite');
  const file=protect(await archive.backupBlob(store,true));
  await archive.restoreBackupFile(file,()=>false);
  const retained=!!await get([other]),left=await count();
  const before=current();
  const ok=await archive.restoreBackupFile(file,()=>true);
  return [size,retained,left,ok,current()!==before,repo.currentProject().personal.S001.points];
 });
 assert.ok(recovered[0]>n);
 assert.deepEqual(recovered.slice(1),[true,n+1,true,true,800]);
 console.log('streamed project archive: offline cross-profile UI restore, bounded reads, checksums, staging recovery and concurrent revisions passed');
}finally{
 await browser?.close();
 await server.close();
}
