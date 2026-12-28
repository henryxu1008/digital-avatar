import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import getPort from 'get-port';
import {createServer} from 'vite';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {learningDB} from '../src/history-storage.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

const host='127.0.0.1',port=await getPort({host}),origin='http://'+host+':'+port;
const server=await createServer({cacheDir:'node_modules/.vite-note-archive',logLevel:'error',server:{host,port,strictPort:true,hmr:false}});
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

 // The current note headers share the chat file store, but a note-only
 // upload previously had no frame at all. Exercise five new frames in a
 // single row and deduplicate the same upload across other notes and chat.
 const noteSrc=await context(),notePage=await tab(noteSrc);
 const fixture=await notePage.evaluate(async s=>{
  const p=s.personal.S001,attachments=[];
  for(let i=0;i<5;i++)attachments.push(await chatFiles.storeChatAttachment(new File(['笔记附件 '+i],'note-'+i+'.txt',{type:'text/plain'})));
  const shared=await chatFiles.storeChatAttachment(new File(['共享附件'],'shared.txt',{type:'text/plain'}));
  const now='2026-12-21T00:00:00Z',note=(id,items)=>({id,title:id,content:'笔记正文',origin:'手工记录',createdAt:now,updatedAt:now,attachments:items});
  p.learningNotes=[note('five',attachments),note('one',[attachments[0]]),note('shared',[shared])];
  p.generalChats=[{id:'note-chat',title:'chat',updatedAt:now,messages:[{id:'shared',role:'user',text:'同一附件',attachment:shared}]}];
  await repo.replaceProject(await repo.replacementBaseline(),s);
  let missing;
  const file=await archive.backupBlob(repo.currentProject(),false,n=>missing=n);
  return {text:await file.text(),attachments,shared,missing};
 },legacySeedStore());
 assert.equal(fixture.missing,0);
 const noteDest=await context(),noteTarget=await tab(noteDest);
 const noteChecks=await noteTarget.evaluate(async({text,attachments,shared})=>{
  const lines=text.trimEnd().split('\n').slice(0,-2);
  const ids=new Set(attachments.map(a=>a.id));
  const stripped=lines.filter(line=>{
   if(!line.startsWith('["chat",')&&!line.startsWith('["bytes",')&&!line.startsWith('["file-end",'))return true;
   const [tag,key]=JSON.parse(line.slice(0,-1));return !ids.has(tag==='chat'?key.id:key)
  });
  // A new backup that promises all note frames is invalid when any are
  // dropped, even if its outer digest is otherwise correct.
  const before=localStorage.getItem(root),n=await count();
  const promised=await attempt(async()=>archive.restoreBackupFile(await repack(stripped),()=>true));
  if(!promised||localStorage.getItem(root)!==before||await count()!==n)throw Error('broken promised note archive published');
  // Old packages with note metadata but no frames were valid. Their
  // missing note refs must not reuse a destination file with the same ID.
  await uploads(t=>t.put(new File(['wrong local bytes'],attachments[0].name,{type:'text/plain'}),attachments[0].id));
  const old=stripped.slice(),header=JSON.parse(old[1].slice(0,-1));delete header[2].noteFiles;old[1]=JSON.stringify(header)+',';
  let oldMissing;
  if(!await archive.restoreBackupFile(await repack(old),count=>{oldMissing=count;return true}))throw Error('legacy restore failed');
  const oldNotes=repo.currentProject().personal.S001.learningNotes;
  const oldAttachments=oldNotes.find(n=>n.id==='five').attachments;
  const absent=await Promise.all(oldAttachments.map(a=>chatFiles.readChatAttachment(a.id)));
  if(oldAttachments[0].id===attachments[0].id||absent.some(Boolean))throw Error('old note reused destination file');
  const oldBound=oldNotes.find(n=>n.id==='one').attachments[0].id===oldAttachments[0].id;
  let missing;
  if(!await archive.restoreBackupFile(protect(new Blob([text])),n=>{missing=n;return true}))throw Error('new restore failed');
  const notes=repo.currentProject().personal.S001.learningNotes;
  const restored=notes.find(n=>n.id==='five').attachments;
  const bytes=await Promise.all(restored.map(async a=>(await chatFiles.readChatAttachment(a.id)).text()));
  const sharedNote=notes.find(n=>n.id==='shared').attachments[0];
  const chat=(await get([current(),'chat-body:["S001","general","note-chat",0]'])).value;
  return {oldMissing,oldBound,missing,bytes,one:notes.find(n=>n.id==='one').attachments[0].id===restored[0].id,
   shared:sharedNote.id===chat.attachment.id,sharedBytes:await (await chatFiles.readChatAttachment(sharedNote.id)).text(),
   local:await (await chatFiles.readChatAttachment(attachments[0].id)).text()};
 },fixture);
 assert.deepEqual(noteChecks,{oldMissing:5,oldBound:true,missing:0,bytes:Array.from({length:5},(_,i)=>'笔记附件 '+i),one:true,shared:true,sharedBytes:'共享附件',local:'wrong local bytes'});
 // Removing one saved note releases only that note's reference. Its
 // restored sibling references the same immutable upload.
 const noteUI=await noteDest.newPage();
 await noteUI.goto(origin+'/fixture');
 await noteUI.evaluate(session=>sessionStorage.setItem(session,'S001'),SESSION_KEY);
 await noteUI.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习笔记'));
 const card=noteUI.locator('.ln-note').filter({hasText:'one'});
 await card.getByRole('button',{name:'更多操作 one',exact:true}).click();
 noteUI.once('dialog',d=>d.accept());
 await card.getByRole('button',{name:'删除',exact:true}).click();
 await noteUI.getByText('笔记已删除',{exact:true}).waitFor();
 const survived=await noteTarget.evaluate(async()=>{
  const {store,issue}=await repo.openLocalProject();
  if(issue)throw Error(issue);
  const items=store.personal.S001.learningNotes,sibling=items.find(n=>n.id==='five');
  return [!items.some(n=>n.id==='one'),await (await chatFiles.readChatAttachment(sibling.attachments[0].id)).text()];
 });
 assert.deepEqual(survived,[true,'笔记附件 0']);
 await noteUI.close();
 // The older unframed Store JSON has no attachment frames. Even a
 // colliding local file with matching metadata cannot be accepted as
 // an imported note attachment, and confirmation reports missing files.
 const plain=await noteTarget.evaluate(async({seed,meta})=>{
  const time='2026-12-21T00:00:00Z';
  seed.personal.S001.learningNotes=[{id:'plain-note',title:'旧笔记',content:'旧格式正文',origin:'手工记录',createdAt:time,updatedAt:time,attachments:[meta]}];
  const blob=new Blob([JSON.stringify(seed)]),prompts=[];
  const raw=localStorage.getItem(root),declined=await archive.restoreBackupFile(blob,n=>{prompts.push(n);return false});
  if(declined||localStorage.getItem(root)!==raw)throw Error('cancelled plain JSON import changed project');
  const ok=await archive.restoreBackupFile(blob,n=>{prompts.push(n);return true});
  const store=repo.currentProject(),note=store.personal.S001.learningNotes.find(n=>n.id==='plain-note');
  const docs=await import('/src/resource-reader.ts'),body=await docs.readResource(store,note);
  return {ok,prompts,body:body.content,isolated:note.attachments[0].id!==meta.id&&!(await chatFiles.readChatAttachment(note.attachments[0].id)),
   local:await (await chatFiles.readChatAttachment(meta.id)).text()};
 },{seed:legacySeedStore(),meta:fixture.attachments[0]});
 assert.deepEqual(plain,{ok:true,prompts:[1,1],body:'旧格式正文',isolated:true,local:'wrong local bytes'});
 await noteDest.close();await noteSrc.close();
 console.log('note attachments: 5 frames, clean restore, shared IDs, legacy isolation and promised-file rollback passed');
}finally{
 await browser?.close();
 await server.close();
}
