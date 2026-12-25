import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const origin='http://127.0.0.1:4332';
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4332','--strictPort'],{stdio:'ignore'});
let browser;
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
 browser=await chromium.launch();const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin);
 await page.evaluate(async()=>{const i=await import('/src/identity.ts');localStorage.setItem(i.STORE_KEY,JSON.stringify(i.seedStore()));sessionStorage.setItem('digital-avatar-session-v2','A001')});
 await page.goto(origin+'/#/'+encodeURIComponent('管理端')+'/'+encodeURIComponent('技能管理'));await page.reload();
 const zip=await page.evaluate(async()=>{
  const p=await import('/src/skill-package.ts'),data=new Uint8Array(700*1024);
  for(let i=0;i<data.length;i+=65536)crypto.getRandomValues(data.subarray(i,Math.min(i+65536,data.length)));
  const pkg=p.makeSkillPackage('large-example','大附件示例','整理参考材料。',[p.fileFromBytes('assets/sample.bin',data)]);
  const bytes=p.exportSkillPackage(pkg);let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s);
 });
 assert.ok(Buffer.from(zip,'base64').length>512*1024);
 await page.getByRole('button',{name:'导入技能包'}).click();
 const dialog=page.getByRole('dialog',{name:'导入技能包'});
 await dialog.getByLabel('技能分类').selectOption({index:1});
 await dialog.locator('input[type=file]').setInputFiles({name:'large.zip',mimeType:'application/zip',buffer:Buffer.from(zip,'base64')});
 await dialog.getByRole('button',{name:'导入并编辑'}).click();
 await page.getByRole('button',{name:'保存草稿',exact:true}).click();
 await page.reload();
 await page.getByRole('heading',{name:'技能管理'}).waitFor();
 const result=await page.evaluate(async()=>{
  const p=await import('/src/skill-package.ts'),i=await import('/src/identity.ts');
  const raw=localStorage.getItem(i.STORE_KEY),state=JSON.parse(raw),draft=state.skillStudio.find(r=>r.data.name==='large-example');
  const file=draft.data.extras.find(f=>f.path==='assets/sample.bin');
  return {stored:raw.length,marker:file.content.startsWith('skill-asset:v1:'),bytes:p.packageFileBytes(file).length};
 });
 assert.equal(result.marker,true);assert.equal(result.bytes,700*1024);assert.ok(result.stored<200000);
 const backup=await page.evaluate(async()=>{
  const a=await import('/src/skill-asset-storage.ts'),i=await import('/src/identity.ts');
  const raw=localStorage.getItem(i.STORE_KEY),packed=await a.exportSkillAssetBackup(raw),obj=JSON.parse(packed);
  const restored=await a.restoreSkillAssetBackup(packed);
  const key=Object.keys(obj.__skillAssets)[0];obj.__skillAssets[key]='tampered';
  let rejected=false;try{await a.restoreSkillAssetBackup(JSON.stringify(obj))}catch{rejected=true}
  return {same:JSON.stringify(JSON.parse(restored))===JSON.stringify(JSON.parse(raw)),rejected};
 });
 assert.deepEqual(backup,{same:true,rejected:true});
 assert.deepEqual(errors,[]);console.log('Large skill package import, persistence and reload passed');
}finally{await browser?.close();server.kill()}
