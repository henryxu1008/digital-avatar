import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import getPort from 'get-port';
import {chromium} from 'playwright';
import {zipSync,strToU8} from 'fflate';
import {replaceRoster} from '../server/teaching/roster.ts';
import {teachingSnapshot} from './teaching-fixture.ts';
import {openClassroom,teachingTestServer} from './teaching-test-server.mjs';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const field=(root,name)=>root.getByLabel(name,{exact:true});
const refresh=page=>page.evaluate(()=>window.dispatchEvent(new Event('focus')));
const first='加权平均值是各样本与相应权重乘积之和除以总权重。';
const second='结算时采用加权平均值计算每件商品的成本。';
const campus='比较训练误差与验证误差，记录评估指标。';
const digest=value=>createHash('sha256').update(value).digest('hex');
function textbook(text=second,repacked=false){
 const xml=t=>strToU8('<sld><p><t>'+t+'</t></p></sld>');
 const buffer=zipSync({'ppt/slides/slide1.xml':xml(first),'ppt/slides/slide2.xml':xml(text),
  ...(repacked?{'docProps/core.xml':strToU8('<metadata/>')}:{})});
 return {name:'课堂示例.pptx',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation',buffer:Buffer.from(buffer)};
}

test('two teachers review a real publication, recover a lost reply and keep proposals private',async t=>{
 const {origin,login,request,courseId,pool}=await teachingTestServer(t,{port:await getPort({host:'127.0.0.1'})});
 const endpoint='/courses/'+courseId+'/knowledge-graph';
 const browser=await chromium.launch({channel:process.env.DIGITAL_AVATAR_BROWSER_CHANNEL});
 t.after(()=>browser.close());
 const errors=[],writes=[],scripts=[],dialogs=[],gateway=[];
 async function open(id,width){
  const context=await browser.newContext({viewport:{width,height:820}});
  await login(context,id);
  const page=await context.newPage();
  await page.route('**/api/skill-gateway',route=>{
   const body=route.request().postDataJSON();
   gateway.push(body);
   if(body.action==='course-ai-available')return route.fulfill({json:{managed:true,configs:[]}});
   return route.fulfill({status:404,json:{error:'没有已生成的课件'}});
  });
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{
   const url=new URL(req.url());
   if(req.resourceType()==='script')scripts.push(url.pathname);
   if(req.method()==='POST'&&url.pathname.endsWith(endpoint))writes.push({id,body:req.postDataJSON(),key:req.headers()['idempotency-key']});
  });
  await openClassroom(page,origin);
  await field(page,'当前教学班').selectOption(String(courseId));
  await button(page.getByRole('navigation'),'知识图谱').click();
  const graph=page.getByRole('dialog',{name:'知识图谱',exact:true});
  await button(graph,'协同复核').waitFor();
  dialogs.push(graph);
  return {page,graph};
 }
 async function read(id){
  const result=await request(id,endpoint);
  assert.equal(result.status,200,JSON.stringify(result.data));
  return result.data;
 }
 async function prepare({page,graph},file=textbook()){
  await refresh(page);
  await button(graph,'协同复核').click();
  await field(graph,'第一章.pdf').setInputFiles(file);
  await button(graph,'读取并预览').click();
  await button(graph,'复核教材关系').waitFor();
  assert.ok(await button(graph,'提交提案').isDisabled());
 }
 async function propose({graph},note){
  await field(graph,'提案说明').fill(note);
  await button(graph,'提交提案').click();
  await button(graph,'查看待审提案').waitFor();
 }
 async function review({page,graph}){
  await refresh(page);
  await button(graph,'查看待审提案').click();
  await graph.getByRole('heading',{name:'待审提案'}).waitFor();
 }
 async function invalidated({page,graph},note){
  await refresh(page);
  await button(graph,'协同复核').or(graph.getByText(/提案、教材、图谱或关联试题已更新/)).waitFor();
  assert.equal(await graph.locator('.rgr').count(),0,'The invalidated proposal must leave the review pane');
  assert.ok(!(await graph.textContent()).includes(note));
  assert.equal(await button(graph,'查看待审提案').count(),0);
 }
 async function back({page,graph},discard=false){
  if(discard)page.once('dialog',d=>d.accept());
  await button(graph,'返回当前图谱').click();
  await graph.getByRole('region',{name:'协同复核'}).waitFor({state:'hidden'});
 }
 async function noOverflow(graph){
  assert.ok(await graph.evaluate(el=>[el,...el.querySelectorAll('.rgr-body,.rgr-foot,.rgr-tools,.rgr-compare,.rgr-proof,.rgr-proof code,.str-scroll')].every(x=>x.scrollWidth<=x.clientWidth+1)));
 }
 async function proof(graph,file,{change,matched,publication}={}){
  const panel=graph.locator('.rgr-proof');
  await panel.waitFor();
  if(!await panel.evaluate(el=>el.open))await panel.locator(':scope > summary').click();
  const text=await panel.innerText();
  assert.match(text,/文件指纹由提交设备计算/);
  assert.match(text,/PPTX .* B .*course-files-v1/);
  if(change)assert.ok(text.includes(change),text);
  if(matched===undefined)assert.match(text,/提交后由服务端核对校方文本/);
  else{
   assert.match(text,/校方资源 r1 · 版本 1/);
   assert.ok(text.includes('节选匹配 '+matched+' / 2'),text);
   assert.match(await panel.getByRole('alert').innerText(),/请对照原件核实/);
  }
  await panel.getByText('查看完整指纹',{exact:true}).click();
  await panel.locator('code').first().waitFor();
  const [fileDigest,catalogueDigest]=await panel.locator('code').allInnerTexts();
  assert.equal(fileDigest,digest(file.buffer));
  assert.match(catalogueDigest,/^[a-f0-9]{64}$/);
  if(publication){
   const expected=digest(JSON.stringify(publication.catalogue.map(c=>[c.material,c.section,c.digest,c.focus])));
   assert.equal(catalogueDigest,expected);
   assert.deepEqual(publication.origins,[{material:'第一章.pdf',fileDigest,catalogueDigest,format:'pptx',
    bytes:file.buffer.length,parser:'course-files-v1'}]);
  }
  await noOverflow(graph);
  return {fileDigest,catalogueDigest};
 }
 async function changedSecondOnly(graph){
  const panel=graph.locator('.rgr-compare');
  await panel.locator('.rgr-count').filter({hasText:/变更 1.*保留 1/}).waitFor();
  const section=name=>panel.locator(':scope > .rgr-list').filter({has:graph.page().locator('summary',{hasText:name})});
  assert.deepEqual(await section('受影响的知识点').locator(':scope > div').allTextContents(),['库存成本']);
  const point=name=>section('知识点与依据').locator(':scope > div').filter({has:graph.page().getByText(name,{exact:true})});
  assert.equal(await point('加权平均值').locator(':scope > small').innerText(),'保留');
  assert.equal(await point('加权平均值').getByText('之前的知识点').count(),0);
  assert.equal(await point('库存成本').locator(':scope > small').innerText(),'变更');
  assert.equal(await point('库存成本').getByText('之前的知识点').count(),1);
 }
 try{
  const a=await open('T001',1200),b=await open('T002',375);
  assert.ok(!scripts.some(path=>path.includes('course-file-reader')));
  await prepare(b);
  await field(b.graph,'提案说明').fill('另一位老师有未提交的修改');
  await prepare(a);
  // Keep the real server write and remove only its acknowledgement.
  let dropped=false;
  await a.page.route('**'+endpoint,async route=>{
   if(dropped||route.request().method()!=='POST')return route.continue();
   const result=await route.fetch();
   if(!result.ok())return route.fulfill({response:result});
   dropped=true;
   await route.fulfill({status:503,json:{error:'响应中断'}});
  });
  await field(a.graph,'提案说明').fill('初步检查');
  await button(a.graph,'提交提案').click();
  await button(a.graph,'核对回执').click();
  await button(a.graph,'查看待审提案').waitFor();
  assert.ok(dropped);
  assert.equal(writes.length,1);
  assert.ok((await read('T001')).pending.mine);
  const student=await read('S001');
  assert.equal(student.model.revision,0);
  assert.ok(!student.pending&&!student.decisions&&!student.studio);
  await refresh(b.page);
  await b.graph.getByText(/提案、教材、图谱或关联试题已更新/).waitFor();
  assert.ok(await button(b.graph,'提交提案').isDisabled());
  await back(b,true);
  await review(b);
  await b.graph.getByText('初步检查',{exact:true}).waitFor();
  await review(a);
  assert.equal(await button(a.graph,'通过并发布').count(),0);
  assert.equal(await button(a.graph,'退回修改').count(),0);
  await field(a.graph,'撤回说明').fill('补充教材说明');
  await button(a.graph,'撤回提案').click();
  await button(a.graph,'协同复核').waitFor();
  // A withdrawal and a replacement share revision zero. Observe the empty
  // state on the second device before opening the next proposal by its label.
  await invalidated(b,'初步检查');

  await prepare(a);await propose(a,'调整章节顺序');
  await review(b);
  await b.graph.getByText('调整章节顺序',{exact:true}).waitFor();
  assert.equal(await button(b.graph,'撤回提案').count(),0);
  assert.ok(await button(b.graph,'退回修改').isDisabled());
  await field(b.graph,'审核意见').fill('请补充先修依据');
  await button(b.graph,'退回修改').click();
  await button(b.graph,'协同复核').waitFor();
  assert.equal((await read('S001')).model.revision,0);

  const original=textbook();
  await prepare(a,original);
  const preview=await proof(a.graph,original);
  await button(a.graph,'复核教材关系').click();
  for(const [label,text] of [['甲章规范名','加权平均值'],['乙章规范名','库存成本'],['定义','按权重求平均。'],
   ['别名（逗号分隔）','加权均值，weighted mean'],['适用条件','权重和非零'],['反例','全部权重为零']]){
   await field(a.graph,label).fill(text);
  }
  await button(a.graph,'确认先修').click();
  await button(a.graph,'完成标注').click();
  await propose(a,'补充两章的原文和先修关系');
  await review(b);
  assert.deepEqual(await proof(b.graph,original,{matched:0,publication:(await read('T002')).pending.data}),preview);
  const comparison=await b.graph.locator('.rgr-compare').innerText();
  for(const text of [first,second,'加权平均值 → 库存成本','weighted mean','权重和非零','全部权重为零'])assert.ok(comparison.includes(text),text);
  await noOverflow(b.graph);
  await field(b.graph,'审核意见').fill('已核对教材原文');
  await button(b.graph,'通过并发布').click();
  await button(b.graph,'协同复核').waitFor();
  const published=await read('S001');
  assert.equal(published.model.revision,1);
  assert.equal(published.model.relations.length,1);
  assert.equal(published.studio.review.points.length,2);
  assert.ok(!published.decisions&&!published.pending);
  assert.ok(!published.studio.origins&&!published.materialEvidence);
  assert.ok(!JSON.stringify(published).includes(preview.fileDigest));
  const approved=await read('T002');
  assert.equal(approved.studio.origins[0].fileDigest,preview.fileDigest);
  assert.equal(approved.materialEvidence[0].matched,0);
  await button(b.graph,'协同复核').click();
  await b.graph.locator('summary').filter({hasText:'近期审核'}).click();
  for(const note of ['已核对教材原文','请补充先修依据','补充教材说明'])await b.graph.getByText(note,{exact:true}).waitFor();
  await button(b.graph,'沿用已发布教材').click();
  await b.graph.locator('.rgr-count').filter({hasText:/保留 2/}).waitFor();
  assert.deepEqual(await proof(b.graph,original,{change:'原件指纹相同'}),preview);
  await back(b,true);
  await button(b.graph,'版本历史').click();
  await button(b.graph,'预览版本 1').click();
  await button(b.graph,'返回版本历史').waitFor();
  await button(b.graph,'返回版本历史').click();
  await button(b.graph,'返回当前图谱').click();
  const repacked=textbook(second,true);
  await prepare(a,repacked);
  const metadata=await proof(a.graph,repacked,{change:'文件已变化，提取的章节内容相同'});
  assert.notEqual(metadata.fileDigest,preview.fileDigest);
  assert.equal(metadata.catalogueDigest,preview.catalogueDigest);
  await back(a,true);
  const replacement=textbook(campus),change='文件与章节内容均有变化';
  await prepare(a,replacement);
  const revised=await proof(a.graph,replacement,{change});
  assert.notEqual(revised.fileDigest,preview.fileDigest);
  assert.notEqual(revised.catalogueDigest,preview.catalogueDigest);
  await changedSecondOnly(a.graph);
  await propose(a,'更新实训示例');
  await review(b);
  await changedSecondOnly(b.graph);
  const pending=(await read('T002')).pending;
  assert.deepEqual(await proof(b.graph,replacement,{change,matched:1,publication:pending.data}),revised);
  const visible=await read('S001');
  assert.ok(!visible.studio.origins&&!visible.materialEvidence&&!visible.pending);
  assert.ok(!JSON.stringify(visible).includes(revised.fileDigest));
  const prior=published.studio.review.points[0].sources[0];
  const rebound=pending.data.review.points[0].sources[0];
  assert.notEqual(prior.assetId,rebound.assetId);
  assert.equal(prior.section,rebound.section);
  assert.equal(prior.focus,rebound.focus);
  await login(b.page.context(),'S001');
  await refresh(b.page);
  await b.graph.waitFor({state:'detached'});
  await button(b.page.getByRole('navigation'),'知识图谱').click();
  await b.graph.getByRole('heading',{name:'知识图谱'}).waitFor();
  await button(b.graph,'已发布教材').click();
  const reader=b.page.getByRole('dialog',{name:'已发布教材',exact:true});
  await reader.locator('summary').filter({hasText:/全课程大纲.*2 章/}).click();
  await button(reader,'章节目录').waitFor();
  await reader.locator('.studio-course-outline ol>li button').first().click();
  assert.match(await reader.innerText(),/加权平均值/);
  assert.doesNotMatch(await reader.textContent(),/更新实训示例|比较训练误差与验证误差|原件与校方文本核对|查看完整指纹/);
  const record=b.page.waitForRequest(req=>req.url().endsWith('/api/skill-gateway')&&req.postDataJSON()?.op==='restore');
  await button(reader,'课件PPT').click();
  await record;
  await button(reader,'刷新记录').waitFor();
  await reader.getByText(/当前未提供可用的后台生成模型/).waitFor();
  assert.equal(new Set(gateway.filter(row=>row.op==='restore').map(row=>row.id)).size,2);
  assert.ok(gateway.every(row=>row.action==='course-ai-available'||row.op==='restore'&&row.ownerId==='S001'));
  await button(reader,'关闭').click();
  assert.equal(await button(b.graph,'查看待审提案').count(),0);
  assert.equal(await button(b.graph,'协同复核').count(),0);
  assert.equal(await b.graph.locator('.rgr-proof').count(),0);
  assert.doesNotMatch(await b.graph.innerText(),/更新实训示例|比较训练误差与验证误差|原件与校方文本核对/);
  // A same-title resource replacement invalidates both the teacher's
  // preview of published excerpts and the student's open reader.
  await review(a);
  await button(a.graph,'撤回提案').click();
  await button(a.graph,'协同复核').click();
  await button(a.graph,'沿用已发布教材').click();
  await button(a.graph,'复核教材关系').waitFor();
  assert.ok((await a.graph.locator('.rgr-compare').textContent()).includes(second));
  await button(b.graph,'已发布教材').click();
  await reader.locator('summary').filter({hasText:/全课程大纲.*2 章/}).waitFor();
  const roster=teachingSnapshot(2);
  Object.assign(roster.courses[0].resources[0],{version:2,content:'替换后的课程资源。'});
  await replaceRoster(pool,roster);
  const replaced=await read('T001');
  assert.equal(replaced.model.revision,1);
  assert.deepEqual(replaced.materials,approved.materials);
  assert.notEqual(replaced.materialsDigest,approved.materialsDigest);
  assert.ok(!replaced.pending&&!replaced.studio);
  await invalidated(a,second);
  await refresh(b.page);
  // A foreground identity check temporarily hides both dialogs. Check the
  // portal itself to distinguish a hidden reader from an unmounted reader.
  await b.page.locator('.published-reader').waitFor({state:'detached'});
  await b.graph.waitFor();
  assert.equal(await button(b.graph,'已发布教材').count(),0);
  assert.deepEqual(writes.map(x=>x.body.studio.action),['propose','withdraw','propose','reject','propose','approve','propose','withdraw']);
  assert.equal(new Set(writes.map(x=>x.key)).size,writes.length);
  for(const {body} of writes.filter(x=>x.body.studio.action!=='propose'))
   assert.deepEqual([body.entities,body.relations,body.questionVersions],[[],[],[]]);
  assert.deepEqual(scripts.filter(path=>/^\/src\/(identity|course-file-store|studio-outline-input)\.ts$/.test(path)),[]);
  assert.deepEqual(errors,[]);
 }catch(error){
  for(const dialog of dialogs)if(await dialog.count())console.error((await dialog.innerText()).slice(-800));
  throw error;
 }
});
