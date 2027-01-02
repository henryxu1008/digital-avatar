import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {STORE_KEY,SESSION_KEY} from '../src/identity.ts';
import {legacySeedStore} from './legacy-demo-store.ts';

test('student downloads a complete, searchable paginated PDF from the original flashcard detail', {timeout:150000},async t=>{
 const site=await createServer({cacheDir:process.env.VITE_CACHE_DIR||'node_modules/.vite-flashcard-pdf',
  server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
 await site.listen();t.after(()=>site.close());
 const origin='http://127.0.0.1:'+site.httpServer.address().port;
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL||
  (!existsSync(chromium.executablePath())&&process.platform==='win32'?'msedge':undefined)});
 t.after(()=>browser.close());
 const page=await browser.newPage({acceptDownloads:true,serviceWorkers:'block',viewport:{width:390,height:844}});
 page.setDefaultTimeout(30000);
 const store=legacySeedStore(),owner='S001',title='离线/复习卡';
 const short={heading:'A short first question?',text:'First answer.',evidence:'Direct quotation.',source:'Original.md',label:'Chapter A'};
 const varied=Array.from({length:350},(_,i)=>String.fromCodePoint(0x4e00+i)).join('');
 const full={heading:'第一题：'+varied+' QEND',text:('学习：每一条回答都要保存。 Each answer remains intact.\n').repeat(90)+'AEND 🚀',
  evidence:('引用资料必须完整。 Original evidence.\n').repeat(40)+'EEND',source:'原资料 '+('Reference-'.repeat(14))+'SEND',
  label:'原始版本 '+('Chapter-Detailed-'.repeat(15))+'LEND'};
 const item={id:'pdf-long',sourceId:'flashcard-original',kind:'记忆闪卡',title,courseId:1,courseName:store.courses[0].name,
  createdAt:'2026-12-01T00:00:00Z',materials:[],content:'',studio:{kind:'记忆闪卡',cards:[short,full]}};
 store.personal[owner].demoArtifactsSeeded=true;
 store.personal[owner].learningArtifacts=[item,{...item,id:'pdf-other-course',courseId:2,title:'OTHER_COURSE_PRIVATE'}];
 const api=[];
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==origin)return route.abort();
  if(url.pathname==='/seed.html')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Seed</title>'});
  if(['/__pdf.mjs','/__pdf.worker.mjs'].includes(url.pathname))return route.fulfill({contentType:'text/javascript',path:path.resolve(
   'node_modules/pdfjs-dist/build',url.pathname.includes('worker')?'pdf.worker.mjs':'pdf.mjs')});
  if(url.pathname.startsWith('/api/')){api.push(url.pathname);return route.abort()}
  return route.continue();
 });
 await page.goto(origin+'/seed.html');
 await page.evaluate(({store,key,session,owner})=>{localStorage.setItem(key,JSON.stringify(store));sessionStorage.setItem(session,owner)},
  {store,key:STORE_KEY,session:SESSION_KEY,owner});
 await page.goto(origin+'/#/'+encodeURIComponent('学生端')+'/'+encodeURIComponent('学习产物'));
 const row=page.getByRole('row').filter({hasText:title});
 await row.waitFor();
 assert.equal(await page.getByText('OTHER_COURSE_PRIVATE',{exact:true}).count(),0);
 await row.getByRole('button',{name:'开始复习',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'学习产物详情'});
 const button=dialog.getByRole('button',{name:'导出闪卡 PDF',exact:true});
 await button.waitFor();
 const requestsBefore=api.length;
 const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
 assert.equal(file.suggestedFilename(),'离线_复习卡.pdf');
 assert.equal(browser.contexts()[0].pages().length,1,'direct export must not open a print popup');
 const stream=await file.createReadStream(),chunks=[];for await(const part of stream)chunks.push(part);
 const bytes=Buffer.concat(chunks);
 assert.ok(bytes.subarray(0,8).equals(Buffer.from('%PDF-1.4')));
 const sheets=await page.evaluate(async base64=>{
  const {getDocument,GlobalWorkerOptions}=await import('/__pdf.mjs');
  GlobalWorkerOptions.workerSrc='/__pdf.worker.mjs';
  const doc=await getDocument({data:Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),useSystemFonts:false}).promise;
  const sheets=[];
  try {
   for(let i=1;i<=doc.numPages;i++){
    const pg=await doc.getPage(i),viewport=pg.getViewport({scale:1}),text=await pg.getTextContent({disableNormalization:true});
    const canvas=document.createElement('canvas');canvas.width=viewport.width;canvas.height=viewport.height;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    await pg.render({canvasContext:ctx,viewport}).promise;
    const raster=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    const body=text.items.filter(x=>x.str?.trim()&&x.transform[5]>40&&x.transform[5]<750);
    let missingInk=0,lastBaseline=undefined;
    for(const run of body){
     const [,,,,x,y]=run.transform,top=Math.max(0,Math.floor(viewport.height-y-1.15*run.height));
     const bottom=Math.ceil(viewport.height-y+3),right=Math.min(canvas.width,Math.ceil(x+run.width+3));
     let ink=false;
     for(let row=top;row<bottom&&!ink;row++)for(let col=Math.max(0,Math.floor(x)-2);col<right&&!ink;col++){
      const n=(row*canvas.width+col)*4;ink=raster[n]<170&&raster[n+1]<170&&raster[n+2]<195;
     }
     if(!ink||x<35||right>canvas.width-30||bottom>canvas.height-48)missingInk++;
     // Runs in one line may be split across fonts. Separate lines must not overlap.
     if(lastBaseline!==undefined&&Math.abs(y-lastBaseline)>1&&lastBaseline-y<run.height*.9)missingInk++;
     lastBaseline=y;
    }
    const rows=new Map();for(const r of body){const y=r.transform[5];rows.set(y,(rows.get(y)||'')+r.str)}
    sheets.push({body:[...rows.values()],missingInk});
   }
   return sheets;
  } finally {await doc.destroy()}
 },bytes.toString('base64'));
 assert.ok(sheets.length>=5,'long fields need continuation pages; got '+sheets.length);
 assert.ok(sheets.every(s=>s.body.length&&s.missingInk===0),JSON.stringify(sheets.map(s=>s.missingInk)));
 const labels=new Set(['记忆闪卡','回忆问题','答案与理解','原文依据','资料依据','来源位置']);
 const normalized=s=>s.replace(/\s+/gu,'');
 const content=normalized(sheets.flatMap(s=>s.body.filter(x=>!labels.has(x.replace(/（续）$/,'')))).join(''));
 for(const card of [short,full])for(const [field,value] of Object.entries(card)){
  assert.ok(content.includes(normalized(value)),'missing or truncated '+field+' ('+value.slice(-30)+')');
 }
 assert.equal(api.length,requestsBefore,'export must not call a model or fetch external assets');
 console.log('Flashcard detail PDF: '+sheets.length+' rendered/searchable pages; all five fields preserved in both cards.');
});
