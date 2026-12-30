import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {teachingBase} from '../shared/request-limits.mjs';
import {teachingTestServer} from './teaching-test-server.mjs';
import {readFile} from 'node:fs/promises';
import {zipSync,strToU8} from 'fflate';
import {makeSkillPackage,importSkillPackage} from '../src/skill-package.ts';
import {chromium} from 'playwright';
import {legacySeedStore} from './legacy-demo-store.ts';
import {startDemoServer,openDemoPage} from './demo-vite.mjs';
import {SESSION_KEY,STORE_KEY} from '../src/identity.ts';
import {parseAvatarTransfer} from '../src/avatar-transfer.ts';
import {privateText} from '../src/local-inventory.ts';

const {origin,close}=await startDemoServer('avatar-transfer');
const url=origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('我的分身');
const store=legacySeedStore(),chosen=store.personal.S001.avatars[0],errors=[];
const docx=Buffer.from(zipSync({'word/document.xml':strToU8('<w:document xmlns:w="urn:example"><w:p><w:r><w:t>课堂手稿</w:t></w:r></w:p></w:document>')}));
const now=new Date().toISOString();
const asset={id:'my-paper',kind:'docx',originalName:'my-paper.docx',size:docx.length,publishedAt:now};
Object.assign(chosen,{values:'private values',boundaries:'boundaries',knowledgeIds:['owned-library']});
store.personal.S001.knowledgeBases=[{id:'owned-library',name:'导出测试库',intro:'',createdAt:now,updatedAt:now,
 entries:[{id:'own-handout',title:'课堂手稿',sourceId:asset.id,asset,sourceType:'上传文件',sourceMaterials:[],createdBy:'S001',
  enabled:true,createdAt:now,updatedAt:now,content:'课堂手稿',size:asset.size,fileType:'docx'}]}];
store.personal.S001.skills=[{id:'s-private',name:'阅读伙伴',description:'说明',kind:'prompt',config:'摘录关键句',fields:[],
 outputSchema:'{}',enabled:true,avatarIds:[101],updatedAt:now,
 skillPackage:makeSkillPackage('reading','说明','摘录关键句',[{path:'references/file.txt',encoding:'utf8',content:'随包原件'}])}];
store.personal.S001.avatars.push({...chosen,id:102,name:'second avatar',intro:'unselected text'});
store.personal.S002.avatars[0].id=101;
store.personal.S001.ledger[0].reason='private ledger reason';
let browser;
try{
 browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 const exported=[];
 async function device(){
  const context=await browser.newContext({viewport:{width:375,height:812}});
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(key=>{if(!sessionStorage.getItem(key))sessionStorage.setItem(key,'S001')},SESSION_KEY);
  const button=page.getByRole('button',{name:'迁移分身文本',exact:true});
  const dialog=page.getByRole('dialog',{name:'迁移分身文本'});
  const select=dialog.getByRole('combobox'),consent=dialog.getByRole('checkbox');
  const save=dialog.getByRole('button',{name:'下载私人文本'});
  await openDemoPage(page,url,button,{key:STORE_KEY,store});
  await page.evaluate(async bytes=>{
   const {promisifyRequest,createStore}=await import('/node_modules/idb-keyval/dist/index.js');
   const files=createStore('digital-avatar-course-files-v1','files');
   const old={blob:new Blob([new Uint8Array(bytes)]),sections:[{label:'页面',text:'课堂手稿'}]};
   await files('readwrite',t=>promisifyRequest(t.put(old,'my-paper')));
  },[...docx]);
  assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).__learning.version,STORE_KEY),8);
  const snapshot=()=>page.evaluate(async()=>{
   const m=await import('/src/local-persistence.ts');
   await m.flushLearningWrites();
   return m.archiveSnapshot(m.currentProject());
  });
  async function preview(){
   await button.waitFor();
   const before=await snapshot();
   await button.click();
   await select.waitFor({timeout:10000});
   assert.equal(await select.inputValue(),'');
   assert.equal(await save.isDisabled(),true);
   assert.doesNotMatch(await select.textContent(),/乙的实训伙伴/);
   await dialog.getByText('本机资料清单',{exact:true}).click();
   await dialog.getByText('本机积分流水',{exact:true}).waitFor();
   assert.deepEqual(await snapshot(),before);
   await dialog.getByText('本机资料清单',{exact:true}).click();
   await select.selectOption('101');
   assert.equal(await dialog.getByText('private values',{exact:true}).isVisible(),true);
   assert.equal(await save.isDisabled(),true);
   await consent.check();
   await select.selectOption('102');
   assert.equal(await consent.isChecked(),false);
   assert.equal(await save.isDisabled(),true);
   await select.selectOption('101');
   assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
   await consent.check();
  }
  async function download(){
   const [result]=await Promise.all([page.waitForEvent('download',{timeout:10000}),save.click()]);
   assert.equal(result.suggestedFilename(),'avatar-private.json');
   const text=await readFile(await result.path(),'utf8');
   assert.doesNotMatch(text,/随包原件|my-paper\.docx|课堂手稿|owned-library/);
   exported.push(Buffer.from(text));
   assert.doesNotMatch(text,/private ledger reason|unselected text|乙的实训伙伴|S001|19900000001|学生端/);
   const data=parseAvatarTransfer(text);
   assert.equal(data.items.length,1);
   assert.deepEqual(data.items[0].fields,privateText(chosen));
   assert.equal(data.items[0].source.legacyId,101);
   assert.ok(data.items[0].omitted.includes('音色绑定'));
   await dialog.waitFor({state:'hidden'});
   return data.items[0].source.space;
  }
  return {page,dialog,preview,download,save};
 }
 const first=await device();
 await first.preview();
 const installation=()=>first.page.evaluate(async()=>{
  const {useTable}=await import('/src/history-storage.ts');
  const {get}=await import('/node_modules/idb-keyval/dist/index.js');
  return get('avatar-transfer-installation-v1',useTable);
 });
 assert.equal(await installation(),undefined);
 await first.dialog.getByText('单独下载关联原件',{exact:true}).click();
 async function separate(title){
  await first.dialog.getByRole('button',{name:title,exact:true}).click();
  const [result]=await Promise.all([first.page.waitForEvent('download',{timeout:10000}),
   first.dialog.getByRole('button',{name:'已核对，确认下载'}).click()]);
  return {name:result.suggestedFilename(),mimeType:'application/octet-stream',buffer:await readFile(await result.path())};
 }
 const paper=await separate('下载知识原件'),skillZip=await separate('下载技能包 ZIP');
 assert.equal(paper.name,'my-paper.docx');
 assert.ok(paper.buffer.equals(docx));
 assert.equal(importSkillPackage(skillZip.buffer).files.find(f=>f.path==='references/file.txt').content,'随包原件');
 assert.equal(await first.page.evaluate(async()=>{
  const {promisifyRequest,createStore}=await import('/node_modules/idb-keyval/dist/index.js');
  const files=createStore('digital-avatar-course-files-v1','files');
  return (await files('readonly',t=>promisifyRequest(t.get('my-paper')))).version;
 }),undefined);
 assert.equal(await installation(),undefined);
 const space=await first.download();
 assert.match(await installation(),/^[0-9a-f-]{36}$/);
 await first.page.reload();
 await first.preview();
 await first.page.evaluate(async()=>(await import('/src/i18n.ts')).setLanguage('en'));
 const translated=first.page.getByRole('dialog',{name:'Transfer avatar text'});
 await translated.waitFor({timeout:5000});
 assert.equal(await translated.getByText(chosen.name,{exact:true}).first().isVisible(),true);
 assert.equal(await translated.getByRole('button',{name:'Download private text'}).isEnabled(),true);
 await first.page.evaluate(async()=>(await import('/src/i18n.ts')).setLanguage('zh'));
 assert.equal(await first.download(),space);
 const second=await device();
 await second.preview();
 assert.notEqual(await second.download(),space);

 // An actor change between preview and download invalidates even a checked consent.
 await second.preview();
 await second.page.evaluate(key=>sessionStorage.setItem(key,'S002'),SESSION_KEY);
 const downloads=[];
 second.page.on('download',file=>downloads.push(file));
 await second.save.click();
 await second.dialog.getByRole('alert').waitFor({timeout:5000});
 assert.equal(downloads.length,0);

 // Reading sizes must not trigger the old lazy v1-to-v2 document migration.
 const sizes=await first.page.evaluate(async()=>{
  const {storedCourseFileSize,saveCourseDraft}=await import('/src/course-file-store.ts');
  const {promisifyRequest,createStore}=await import('/node_modules/idb-keyval/dist/index.js');
  const files=createStore('digital-avatar-course-files-v1','files');
  const old={blob:new Blob(['old']),sections:[{label:'legacy',text:'private'}]};
  await files('readwrite',t=>promisifyRequest(t.put(old,'v1')));
  await saveCourseDraft('v2',{blob:new Blob(['draft']),sections:[]});
  await saveCourseDraft('empty',{blob:new Blob(),sections:[]});
  const sizes=await Promise.all(['v1','v2','empty','missing'].map(storedCourseFileSize));
  const row=await files('readonly',t=>promisifyRequest(t.get('v1')));
  return [...sizes,row.version,row.sections[0].label];
 });
 assert.deepEqual(sizes,[3,5,0,undefined,undefined,'legacy']);
 // Feed the exact browser downloads to a clean school HTTP server. The
 // archived standalone campus interface is not part of the upstream app.
 await test('two actual local downloads, two devices, one school owner',async t=>{
  const campus=await teachingTestServer(t,{browser:false});
  const owner='S001',peer='S002';
  async function request(path,options={},sub=owner,status=200){
   const result=await campus.request(sub,path,options);
   assert.equal(result.status,status,path+' '+result.status);
   assert.equal(result.cache,'no-store');
   return result.data;
  }
  const forbidden=path=>request(path,{},peer,404);
  const ids=[];
  assert.equal(exported.length,3);
  for(const [index,buffer] of exported.entries()){
   const [{source,fields}]=parseAvatarTransfer(buffer.toString('utf8')).items;
   const body={...fields,source,expectedRevision:0},key=randomUUID();
   const receipt=await request('/avatars',{body,key});
   assert.deepEqual(await request('/avatars',{body,key}),receipt);
   assert.deepEqual(await request('/avatars/receipts/'+key),receipt);
   await forbidden('/avatars/receipts/'+key);
   ids.push(receipt.avatarId);
   const data=await request('/avatars');
   assert.equal(data.total,index<2?1:2);
   for(const item of data.items){
    for(const [field,value] of Object.entries(privateText(chosen)))assert.equal(item[field],value);
   }
  }
  assert.equal(ids[0],ids[1]);
  assert.notEqual(ids[0],ids[2]);
  assert.equal((await request('/avatars',{},peer)).total,0);
  const avatarPath='/avatars/'+ids[0],mountPath=avatarPath+'/resources';
  const avatar=await request(avatarPath);
  await forbidden(avatarPath);
  await forbidden(mountPath);
  assert.deepEqual((await request(mountPath)).links,[]);
  const library=await request('/library-graphs',{body:{scope:'personal',name:'手稿库',intro:'',enabled:true,
   visibility:'internal',expectedRevision:0,entries:[],entities:[],relations:[]}});
  const links=[],originals=[];
  for(const [kind,file] of [['knowledge',paper],['skill',skillZip]]){
   const sha256=createHash('sha256').update(file.buffer).digest('hex');
   const upload=await request('/resource-files',{body:{name:file.name,purpose:kind,size:file.buffer.length,sha256}});
   assert.ok(file.buffer.length<=upload.partBytes);
   const path='/resource-files/'+upload.fileId;
   const response=await fetch(campus.origin+teachingBase+path+'/parts/0',{method:'POST',headers:{
    authorization:campus.authorization(owner),'content-type':file.mimeType,'x-part-sha256':sha256,
    'x-teaching-actor':encodeURIComponent(JSON.stringify([campus.env.SKILL_SESSION_ISSUER,owner,'学生端']))
   },body:file.buffer});
   assert.equal(response.status,200);
   await response.json();
   const ready=await request(path+'/complete',{body:{}});
   assert.equal(ready.status,'ready');
   assert.equal(ready.sha256,sha256);
   await forbidden(path+'/content');
   const body={kind,title:file.name,text:'',indexed:false,published:false,links:[],expectedRevision:0,fileId:upload.fileId,
    ...(kind==='knowledge'?{library:{libraryId:library.libraryId,revision:library.revision}}:{})};
   const key=randomUUID(),saved=await request('/resources',{body,key});
   assert.deepEqual(await request('/resources/receipts/'+key),saved);
   const {resourceId,revision}=saved;
   links.push({resourceId,revision});
   originals.push({path:'/resources/'+resourceId+'/content?revision='+revision,bytes:file.buffer});
  }
  const before=await request(mountPath);
  assert.deepEqual(before.links,[]);
  const body={avatarRevision:avatar.revision,expectedRevision:before.revision,links},key=randomUUID();
  const saved=await request(mountPath,{body,key});
  await campus.restart();
  assert.deepEqual(await request(mountPath,{body,key}),saved);
  const after=await request(mountPath);
  assert.equal(after.unavailable,0);
  assert.equal(after.links.length,2);
  assert.deepEqual(after.links,links);
  assert.deepEqual((await request('/avatars/'+ids[2]+'/resources')).links,[]);
  await forbidden(mountPath);
  for(const {path,bytes} of originals){
   assert.deepEqual(await request(path,{binary:true}),bytes);
   await forbidden(path);
  }
 });
 assert.deepEqual(errors,[]);
 console.log('Avatar transfer preview, ownership, device isolation and read-only legacy inventory passed.');
}finally{
 await browser?.close();
 await close();
}
