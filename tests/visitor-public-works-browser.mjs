import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {openDemoPage,startDemoServer} from './demo-vite.mjs';

// Simulate previously approved snapshots from before quotations and internal
// planning data were removed from the public projection.
const cards=['课程概览','统计分析','模型评估'].map((heading,i)=>({
 heading,text:heading+'的学习要点',source:'公开课教材',label:'第'+(i+1)+'节',
 parent:i?0:null,evidence:'私有教材摘录'
}));
const snapshot=kind=>'STUDIO_ARTIFACT_V1\n'+JSON.stringify({kind,cards,outline:[{text:'私有大纲'}]});
const works=[
 ['map','课程导图','思维导图',snapshot('思维导图')],
 ['ppt','课程讲义','课件PPT',snapshot('课件PPT')],
 ['invalid','旧版导图','思维导图','STUDIO_ARTIFACT_V1\n{"evidence":"私有教材摘录"}'],
 ['note','笔记示例','学习笔记','公开笔记原文']
].map(([id,title,kind,content])=>({
 id,title,description:title,kind,content,ownerId:'S001',sourceId:'',status:'已公开',serverManaged:true,
 updatedAt:'2026-10-12T00:00:00Z'
}));

process.env.VITE_CONTENT_SAFETY_SERVER='true';
const vite=await startDemoServer('visitor-public-works');
let browser;
try{
 browser=await chromium.launch();
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/api/community-publications**',route=>route.fulfill({json:{works}}));
 const card=title=>page.locator('.public-work-card').filter({has:page.getByRole('heading',{name:title,exact:true})});
 const visibleOnly=async()=>assert.doesNotMatch(await page.locator('.public-works-page').textContent(),/STUDIO_ARTIFACT|私有教材摘录|私有大纲|"evidence"/);
 async function open(title){
  await card(title).getByRole('button',{name:/查看作品/}).click();
  const dialog=page.getByRole('dialog',{name:title,exact:true});
  await dialog.waitFor();
  await visibleOnly();
  return dialog;
 }
 async function close(dialog){
  await dialog.getByRole('button',{name:'关闭作品详情'}).click();
  await dialog.waitFor({state:'hidden'});
 }
 await openDemoPage(page,vite.origin+'/visitor/works',card('课程导图'));
 await visibleOnly();
 for(const title of ['课程导图','课程讲义'])assert.match(await card(title).innerText(),/课程概览的学习要点/);
 const map=await open('课程导图');
 await map.getByLabel('定位节点').selectOption('1');
 const detail=map.getByRole('region',{name:'节点详情'});
 await detail.getByText('统计分析的学习要点',{exact:true}).waitFor();
 await detail.getByText('来源：公开课教材 · 第2节',{exact:true}).waitFor();
 assert.equal(await map.locator('.studio-map-files,.wb-citation,blockquote').count(),0);
 await visibleOnly();
 await close(map);
 const deck=await open('课程讲义');
 assert.match(await deck.innerText(),/第 2 页 · 统计分析\s+统计分析的学习要点\s+来源：公开课教材 · 第2节/);
 await close(deck);
 const invalid=await open('旧版导图');
 assert.match(await invalid.innerText(),/作品内容格式无效/);
 await close(invalid);
 const note=await open('笔记示例');
 await note.getByText('公开笔记原文',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('Public visitor map, slides, invalid snapshot and plain note passed');
}finally{await browser?.close();await vite.close()}
