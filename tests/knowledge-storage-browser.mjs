import {readPersistedStore} from './persisted-store.mjs';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {startDemoServer} from './demo-vite.mjs';
import {initialStore,STORE_KEY,SESSION_KEY} from '../src/identity.ts';

const {origin,close}=await startDemoServer('knowledge-storage');
let browser;
try{
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 const context=await browser.newContext();
 await context.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin||url.pathname.startsWith('/api/'))return route.abort();
  if(url.pathname==='/fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>knowledge</title>'});
  return route.continue();
 });
 async function tab(){
  const page=await context.newPage();
  await page.goto(origin+'/fixture');
  await page.evaluate(async({key,session})=>{
   Object.assign(window,{key,session,reads:0,repo:await import('/src/local-persistence.ts'),
    kb:await import('/src/personal-knowledge.ts'),reader:await import('/src/knowledge-reader.ts'),
    resources:await import('/src/resource-reader.ts'),official:await import('/src/official-knowledge-browse.ts'),
    safety:await import('/src/content-safety.ts')});
   const get=IDBObjectStore.prototype.get;
   IDBObjectStore.prototype.get=function(key){
    if(key?.[1]===0&&/^doc-(official|entry):/.test(key[2]))reads++;
    return get.apply(this,arguments);
   };
   window.openAs=async(id='S001')=>{
    sessionStorage.setItem(session,id);reads=0;
    const {store,issue}=await repo.openLocalProject();
    if(issue)throw Error(String(issue));
    return store;
   };
   window.student=s=>s.users.find(u=>u.id==='S001');
   window.row=s=>s.personal.S001.knowledgeBases[0].entries.at(-1);
   window.find=async q=>{
    const s=repo.currentProject();
    return [...await reader.searchEntries(s,student(s),'library',q)];
   };
   window.edit=text=>{
    const s=repo.currentProject(),e=row(s);
    const next=kb.updateKnowledgeText(s,student(s),'library',e.id,{title:e.title,updatedAt:e.updatedAt,content:text});
    if(next===s)throw Error('Unexpected unchanged edit');
    return repo.persistPrivateTurn(next,s);
   };
   window.accepted=async p=>p.then(()=>true,()=>false);
  },{key:STORE_KEY,session:SESSION_KEY});
  return page;
 }
 const a=await tab();
 const count=950;
 const started=await a.evaluate(async({seed,count})=>{
  const time='2026-12-26T12:00:00Z';
  const entry=(i,content)=>({id:'row-'+i,title:'资料'+i,sourceType:'手工文本',sourceMaterials:[],enabled:true,
   content,sections:[{label:'资料段',text:content}],createdAt:time,updatedAt:time});
  const base={id:'library',name:'个人总结',intro:'',createdAt:time,updatedAt:time};
  seed.personal.S001.knowledgeBases=[{...base,entries:Array.from({length:count},(_,i)=>
   entry(i,'学习'.repeat(500)+(i===count-1?'孤立锚点Ω甲':'')))}];
  seed.personal.T001.knowledgeBases=[{...base,entries:[entry(count-1,'另一账户隐私内容')]}];
  seed.officialKnowledge=[{...base,id:'official',name:'公开资料库',enabled:true,visibility:'公开使用',entries:[
   {...entry('a','平台示范内容'),hitCount:0,updatedBy:'A001'},
   {...entry('b','不可用内容'),enabled:false,hitCount:0,updatedBy:'A001'}]}];
  const raw=JSON.stringify(seed);
  localStorage.setItem(key,raw);sessionStorage.setItem(session,'S001');
  // Abort the first body transaction during migration. No partial directory
  // may be selected, and the next load must start from the same legacy root.
  let interrupted=false;
  for(const op of ['add','put']){
   const original=IDBObjectStore.prototype[op];
   IDBObjectStore.prototype[op]=function(value,k){
    const result=original.apply(this,arguments);
    if(!interrupted&&k?.[1]===0&&k[2].startsWith('doc-entry:')){
     interrupted=true;result.addEventListener('success',()=>this.transaction.abort());
    }
    return result;
   };
  }
  const first=await repo.openLocalProject();
  const untouched=raw===localStorage.getItem(key);
  const view=await openAs(),stored=localStorage.getItem(key);
  return [interrupted,!!first.issue,untouched,view.personal.S001.knowledgeBases[0].entries.length,
   !!view.personal.T001.knowledgeBases,row(view).content,row(view).sections.length,
   /knowledgeBases|officialKnowledge|孤立锚点/.test(stored),view.officialKnowledge[0].entries.length];
 },{seed:initialStore(),count});
 assert.deepEqual(started,[true,true,true,count,false,'',0,false,1]);
 assert.deepEqual(await a.evaluate(async()=>{
  const s=await openAs(),cold=reads;
  const match=await find('孤立锚点ω甲'),indexed=reads;
  const e=row(s),body=await resources.readResource(s,e);
  const duplicate=kb.addKnowledgeEntry(s,student(s),'library',{sourceType:'手工文本',title:e.title,content:body.content});
  const hit=await repo.persistPrivateTurn(kb.recordKnowledgeIds(s,student(s),'library',new Set(match)),s);
  const metadata=row(hit),text=(await resources.readResource(hit,metadata)).content;
  return [cold,match,indexed,duplicate===s,metadata.hitCount,metadata.content,text===body.content];
 }),[0,['row-949'],1,true,1,'',true]);
 assert.deepEqual(await a.evaluate(async()=>{
  const before=repo.currentProject(),old=row(before);
  sessionStorage.setItem(session,'T001');
  const teacher=await repo.selectProjectAccount('T001');
  const other=teacher.personal.T001.knowledgeBases[0].entries[0];
  return [!!teacher.personal.S001.knowledgeBases,await accepted(resources.readResource(teacher,old)),
   await accepted(resources.readResource(before,old)),(await resources.readResource(teacher,other)).content];
 }),[false,false,false,'另一账户隐私内容']);
 // The active safety policy must apply to unopened documents, including
 // content whose first characters have never been shown to this account.
 assert.deepEqual(await a.evaluate(async()=>{
  const s=await openAs('A001'),admin=s.users.find(u=>u.id==='A001');
  const next=safety.saveSafetyRule(s,admin,{term:'示范内容',scope:'公开发布',enabled:true});
  const blocked=await repo.persistPrivateTurn(next,s);
  const before=official.publicOfficialKnowledge(blocked).length;
  const restored=await repo.persistPrivateTurn(safety.removeSafetyRule(blocked,admin,blocked.safetyRules[0].id),blocked);
  return [before,official.publicOfficialKnowledge(restored).length];
 }),[0,1]);
 const b=await tab();
 await Promise.all([a,b].map(p=>p.evaluate(async()=>{await openAs()})));
 await context.setOffline(true);
 const audit=async()=>a.evaluate(audits=>{
  const s=JSON.parse(localStorage.getItem(key));
  const journals=Object.keys(localStorage).filter(k=>k.startsWith('digital-avatar-learning-v1:journal:'));
  return [audits.length,audits[0]?.action,!!s.__learning.pending,journals.length];
 },(await readPersistedStore(a)).audits);
 const [original]=await audit();
 // Force both tabs to arrive while another holder is still migrating.
 // Neither mixed editor may publish a root or journal until it owns the
 // lock. Two localStorage caches can otherwise both pass the initial
 // comparison, then lose their guards when IDB starts.
 await a.evaluate(()=>new Promise(resolve=>{
  window.blocker=navigator.locks.request('digital-avatar-learning-v1:migration',()=>new Promise(release=>{
   window.release=release;resolve();
  }));
 }));
 const unchanged=await Promise.all([a,b].map((p,i)=>p.evaluate(text=>{
  const raw=localStorage.getItem(key);
  window.saving=accepted(edit(text));
  return raw===localStorage.getItem(key);
 },'离线获胜版本'+i)));
 await a.evaluate(async()=>{release();await blocker});
 const race=await Promise.all([a,b].map(p=>p.evaluate(()=>saving)));
 assert.deepEqual(unchanged,[true,true]);
 assert.equal(race.filter(Boolean).length,1);
 assert.deepEqual(await audit(),[original+1,'编辑知识库资料 资料949',false,0]);
 await context.setOffline(false);
 assert.deepEqual(await a.evaluate(async version=>{
  const s=await openAs(),item=row(s);
  const old=await find('孤立锚点Ω甲'),next=await find(version);
  const hidden=kb.setKnowledgeEntryEnabled(s,student(s),'library',item.id,false);
  await repo.persistPrivateTurn(hidden,s);
  const disabled=await find(version);
  const current=repo.currentProject();
  await repo.persistPrivateTurn(kb.removeKnowledgeEntry(current,student(current),'library',item.id),current);
  const restored=await openAs();
  return [old,next,disabled,await accepted(resources.readResource(restored,item)),await find(version)];
 },'离线获胜版本'+race.indexOf(true)),[[],['row-949'],[],false,[]]);
 console.log('Knowledge migration, indexed reads, body retention, policy changes, account switching and offline conflict passed');
}finally{await browser?.close();await close()}
