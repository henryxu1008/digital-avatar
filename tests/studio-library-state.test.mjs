import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {artifactsFor} from '../src/learning-artifacts.ts';
import {createStudioTasks,studioTasksFor,deleteStudioTask,startStudioTask,updateStudioProgress} from '../src/studio-tasks.ts';
import {batchSize,savedCount} from '../src/studio-batch-state.ts';
import {reusableOutline} from '../src/studio-outline.ts';
import {createOutlineSampler} from '../src/studio-outline-sources.ts';
import {courseMarkdown} from '../src/studio-course-markdown.ts';
import {checkStudioRecord,studioHash,restoreStudioRecord,applyStudioStudy} from '../src/studio-library.ts';
import {documentOutput,studioBatchOutput,studioPlanInput,studioRequest,studioDigestInput,studioItem} from '../shared/studio-batch.mjs';
import {operationKey,studioDeckActionKey} from '../src/school-paid-action.ts';

async function setup(){
 const s=legacySeedStore(),user=activeUser(s,'S001'),course=s.courses[0],id=crypto.randomUUID();
 const source={id:'D1',material:course.materials[0],section:'第 1 节',text:'先划分训练集和测试集，训练时只使用训练集。'};
 course.materialAssets={};
 const plan={id,courseId:course.id,modelId:9,revision:1,kind:'记忆闪卡',count:1,goal:'',avoidQuestion:'',sources:[source]};
 const request=studioRequest(plan,[]),text=JSON.stringify({cards:[{
  heading:'训练材料',text:'训练时只使用训练集。',source:'D1',evidence:source.text
 }]});
 const output=studioBatchOutput(plan,[studioItem(JSON.parse(request.input),text)]);
 const createdAt=new Date().toISOString();
 const step={model:'fixture',inputRate:'1',outputRate:'2',inputTokens:10,outputTokens:5,
  points:0.02,text,digest:await studioHash(studioDigestInput(request))};
 const record={id,plan,digest:await studioHash(studioPlanInput(plan)),state:'completed',attempt:1,createdAt,updatedAt:createdAt,
  steps:[step],events:[{type:'completed',step:1,at:Date.now()}],artifact:{id,output,createdAt}};
 return {s,user,course,id,record:await checkStudioRecord(record,id,course.id)};
}

test('campus task preparation rejects unsupported outputs and never recreates the same paid task',async()=>{
 const {s,user,course,id}=await setup();
 const name=course.materials[0];
 course.materialAssets={[name]:{id:'published-file'}};
 s.school={userId:user.id,role:user.role};
 const input={batchId:id,schoolIntent:'pending-receipt',courseId:course.id,materials:[name],
  mode:'课后复习',goal:'复习',difficulty:'基础'};
 for(const kinds of [['音频播客'],['知识信息图'],['知识卡片与学习笔记'],['记忆闪卡','自测题']])
  assert.equal(createStudioTasks(s,user,{...input,kinds,goal:''}),s);
 const fileId=crypto.randomUUID();
 course.materialAssets[name]={id:fileId,school:{courseId:course.id,resourceId:'teacher-'+crypto.randomUUID(),revision:1,file:{fileId}}};
 for(const kind of ['知识信息图','知识卡片与学习笔记','记忆闪卡']){
  const request={...input,kinds:[kind],goal:''};
  const refs=[{material:name,edition:course.materialAssets[name].school.resourceId,revision:1,fileId}];
  const pending=createStudioTasks(s,user,request,refs);
  const prepared=studioTasksFor(pending,user).find(t=>t.id===id);
  assert.equal(prepared?.status,'待生成');
  assert.deepEqual(prepared.sourceRefs,[{material:name,edition:course.materialAssets[name].school.resourceId,revision:1,fileId}]);
  // An editor can revise metadata without uploading a new file. Neither
  // pending generation nor its idempotency claim may silently adopt it.
  const revisions=s.courses.map(c=>c.id!==course.id?c:{...c,materialAssets:{...c.materialAssets,
   [name]:{...c.materialAssets[name],school:{...c.materialAssets[name].school,revision:2}}}});
  const revised={...pending,courses:revisions};
  assert.equal(studioTasksFor(revised,user).some(t=>t.id===id),false);
  const beforeCreation={...s,courses:revisions};
  assert.equal(beforeCreation.school,s.school,'same projected campus session');
  assert.equal(createStudioTasks(beforeCreation,user,request,refs),beforeCreation,'a version change during the original claim must reject admission');
  assert.equal(createStudioTasks(pending,user,request,refs),pending);
 }
 const valid={...input,kinds:['记忆闪卡']};
 assert.equal(createStudioTasks(s,user,valid),s,'new campus flashcards require exact original pins');
 assert.equal(createStudioTasks(s,user,{...valid,schoolIntent:undefined}),s);
 const switched={...s,school:{...s.school,userId:'S002'}};
 assert.equal(createStudioTasks(switched,user,valid),switched);
 for(const kind of ['自测题','思维导图','课件PPT']){
  const request={...input,kinds:[kind]};
  const pending=createStudioTasks(s,user,request);
  const prepared=studioTasksFor(pending,user).find(task=>task.id===id);
  assert.equal(prepared.status,'待生成');
  assert.equal(prepared.run,undefined);
  assert.equal(createStudioTasks(pending,user,request),pending);
 }
});

test('restoring an artifact is idempotent, preserves study progress and never changes the ledger',async()=>{
 const {s,user,id,record}=await setup();
 const restored=restoreStudioRecord(s,user,record);
 assert.equal(artifactsFor(restored,user)[0].id,id);
 assert.equal(artifactsFor(restored,user)[0].sourceVersions,undefined);
 const studied=updateStudioProgress(restored,user,id,{mastered:[0]});
 assert.equal(restoreStudioRecord(studied,user,record),studied);
 assert.deepEqual(artifactsFor(studied,user)[0].studyProgress.mastered,[0]);
 const deleted=deleteStudioTask(studied,user,id);
 assert.equal(artifactsFor(deleted,user).length,0);
 const again=restoreStudioRecord(deleted,user,record);
 assert.equal(artifactsFor(again,user)[0].id,id);
 assert.equal(again.personal.S001.ledger,s.personal.S001.ledger);
 assert.equal(again.personal.S001.points,s.personal.S001.points);
 assert.equal(again.tokenUsage,s.tokenUsage);
 assert.equal(studioTasksFor(again,user).length,1);
});

test('ordinary campus flashcard source pins extend task identity without changing per-card requests or receipts',async()=>{
 const {s,user,course,id,record}=await setup();
 const name=record.plan.sources[0].material,ref={material:name,edition:'teacher-'+crypto.randomUUID(),revision:1,fileId:crypto.randomUUID()};
 const me=s.school={school:'fixture-school',userId:user.id,role:user.role};
 course.materialAssets[name]={id:ref.fileId,school:{courseId:course.id,resourceId:ref.edition,revision:ref.revision,file:{fileId:ref.fileId}}};
 const plan={...record.plan,sourceRefs:[ref]},context={batchId:id,mode:'课后复习',difficulty:'基础'};
 const pinned={...record,plan,context,digest:await studioHash(studioPlanInput(plan))};
 assert.notEqual(pinned.digest,record.digest);
 assert.deepEqual(studioRequest(plan,[]),studioRequest(record.plan,[]));
 assert.deepEqual(await checkStudioRecord(pinned,id,course.id),pinned);
 const restored=restoreStudioRecord(s,user,pinned),task=studioTasksFor(restored,user)[0];
 assert.deepEqual(task.sourceRefs,[ref]);assert.deepEqual(artifactsFor(restored,user)[0].sourceVersions,{[name]:ref.fileId});
 assert.equal(studioDeckActionKey(me,plan,context),operationKey(me,'studio',{courseId:course.id,kinds:['记忆闪卡'],materials:[name],mode:'课后复习',goal:'',difficulty:'基础',cardCount:1,versions:[ref.fileId]}));
 await assert.rejects(checkStudioRecord({...pinned,plan:{...plan,sourceRefs:[{...ref,revision:2}]}},id,course.id));
 await assert.rejects(checkStudioRecord({...pinned,artifact:{...pinned.artifact,output:{...pinned.artifact.output,cards:[{...pinned.artifact.output.cards[0],text:'伪造答案'}]}}},id,course.id));
 const changed={...restored,courses:restored.courses.map(c=>c.id!==course.id?c:{...c,materialAssets:{[name]:{...course.materialAssets[name],school:{...course.materialAssets[name].school,revision:2}}}})};
 assert.equal(studioTasksFor(changed,user).length,0);assert.equal(artifactsFor(changed,user).length,0);
});

test('campus restore keeps the newest study receipt and rejects local-only, stale and revoked progress',async()=>{
 const {s,user,id,record}=await setup();
 const me=s.school={userId:user.id,role:user.role};
 const progress={answers:{},mastered:[0],revision:1};
 const read=store=>artifactsFor(store,user)[0]?.studyProgress;
 const restored=restoreStudioRecord(s,user,{...record,studyProgress:progress});
 assert.deepEqual(read(restored),progress);
 assert.equal(updateStudioProgress(restored,user,id,{mastered:[]}),restored);
 const next={...progress,revision:2,mastered:[]};
 const advanced=restoreStudioRecord(restored,user,{...record,studyProgress:next});
 assert.deepEqual(read(advanced),next);
 assert.equal(restoreStudioRecord(advanced,user,{...record,studyProgress:progress}),advanced);
 assert.equal(applyStudioStudy(advanced,user,me,id,record.digest,progress),advanced);
 assert.equal(applyStudioStudy(advanced,user,me,id,'0'.repeat(64)),advanced);
 const switched={...advanced,school:{...me,userId:'S002'}};
 assert.equal(applyStudioStudy(switched,user,me,id,record.digest),switched);
 assert.equal(restoreStudioRecord(switched,user,record),switched);
 const revoked=applyStudioStudy(advanced,user,me,id,record.digest);
 assert.equal(read(revoked),undefined);
 assert.equal(applyStudioStudy(revoked,user,me,id,record.digest,next),revoked);
 assert.equal(revoked.personal.S001.ledger,s.personal.S001.ledger);
 assert.equal(revoked.personal.S001.points,s.personal.S001.points);
});

test('a failed task stays read-only until explicitly resumed and cannot replace an active checkpoint',async()=>{
 const {s,user,id,record}=await setup();
 const failed={...record,state:'failed',error:'生成失败',steps:[],artifact:undefined};
 const restored=restoreStudioRecord(s,user,failed);
 const [task]=studioTasksFor(restored,user);
 assert.equal(task.status,'失败');
 assert.equal(task.run.failedAttempt,1);
 assert.equal(task.run.resumeRequested,undefined);
 const started=startStudioTask(restored,user,id);
 assert.equal(studioTasksFor(started,user)[0].run.resumeRequested,true);
 assert.equal(restoreStudioRecord(started,user,failed),started);
 const done=restoreStudioRecord(started,user,record,true);
 assert.equal(studioTasksFor(done,user)[0].status,'已完成');
 assert.equal(restoreStudioRecord(done,user,failed),done);
});

test('checks task identity, course, source eligibility, artifact and the original snapshot before import',async()=>{
 const {s,user,course,id,record}=await setup();
 for(const patch of [{digest:'0'.repeat(64)},{id:crypto.randomUUID()},{steps:[]},
  {plan:{...record.plan,courseId:9999}},{artifact:undefined},{artifact:{...record.artifact,id:'other'}}])
  await assert.rejects(checkStudioRecord({...record,...patch},id,course.id));
 const saved=restoreStudioRecord(s,user,record);
 course.materials=[];
 const blank=restoreStudioRecord(s,user,record);
 assert.equal(artifactsFor(blank,user)[0].id,id);
 assert.equal(restoreStudioRecord(s,{...user,role:'教师端'},record),s);
 assert.deepEqual(artifactsFor(saved,user),[]);
 assert.deepEqual(studioTasksFor(saved,user),[]);
});

async function documentFixture(kind,part=0){
 const {s,user,course,id,record:seed}=await setup();
 const sampler=createOutlineSampler({part});
 const [primary,unsampled]=course.materials;
 const sections=part?Array.from({length:12},(_,i)=>({label:'单元 '+i,text:'单元 '+i+' 的教学要点。'})):[];
 sections.push({label:'第一节',text:'课程共计 64 学时，含实践。课堂涵盖统计分析、模型训练与结果评价。'});
 sampler.add({name:primary,assetId:'original',sections});
 sampler.add({name:unsampled,assetId:'blank',sections:[]});
 const {sources,coverage}=sampler.result();
 const outline=['课程概览','统计分析','模型训练','结果评价'].map((heading,i)=>({
  id:'K'+(i+1),parent:[null,'K1','K1','K2'][i],heading,text:'按教学计划安排课堂和实践。',source:'D1',evidence:sources[0].text
 }));
 const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
 const slides=nodes.map(({topic,heading,text},i)=>({topic,heading,bullets:[text],type:['objective','concept','example','summary'][i]}));
 const context={batchId:'documents',mode:'课前预习',difficulty:'进阶'};
 const map=kind==='思维导图';
 const plan={...seed.plan,kind,sources,goal:'掌握课程实践内容',
  document:{version:2,mode:context.mode,difficulty:context.difficulty,coverage,...(map?{}:{outline})}};
 const text=JSON.stringify(map?{outline,nodes}:{slides});
 const step={...seed.steps[0],text,digest:await studioHash(studioDigestInput(studioRequest(plan,[])))};
 const output=documentOutput(plan,text);
 assert.ok(output);
 // Simulate a JSONB round trip that changes property order at every level.
 const wire=JSON.stringify({...seed,plan,context,steps:[step],digest:await studioHash(studioPlanInput(plan)),
  artifact:{...seed.artifact,output}},(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).reverse()):v);
 const record=await checkStudioRecord(JSON.parse(wire),id,course.id);
 return {s,user,course,id,record,primary,unsampled,output};
}

test('cloud recovery keeps the selected chapter range even without local materials',async()=>{
 const {s,user,record,course}=await documentFixture('课件PPT',2);
 course.materials=[];
 const restored=restoreStudioRecord(s,user,record);
 const [task]=studioTasksFor(restored,user),[item]=artifactsFor(restored,user);
 assert.equal(task.outlinePart,2);
 assert.match(item.title,/分册 2$/);
 assert.deepEqual(item.studio.coverage.selection,{available:13,part:2});
});

for(const kind of ['思维导图','课件PPT'])test(kind+' restores the complete snapshot once, with no local files, payment or reusable scope',async()=>{
 const {s,user,course,id,record,primary,unsampled,output}=await documentFixture(kind);
 course.materials=[];
 // The plan digest still covers mode and difficulty without a batch context.
 const snapshot=await checkStudioRecord({...record,context:undefined},id,course.id);
 const restored=restoreStudioRecord(s,user,snapshot);
 const [task]=studioTasksFor(restored,user),[item]=artifactsFor(restored,user);
 assert.equal(task.kind,kind);
 assert.equal(task.status,'已完成');
 assert.equal(task.templateVersion,2);
 assert.equal(task.outlinePart,0);
 assert.equal(task.cardCount,undefined);
 assert.equal(task.outlineScope,undefined);
 assert.equal(task.mode,record.plan.document.mode);
 assert.equal(task.difficulty,record.plan.document.difficulty);
 assert.deepEqual(task.materials,[primary,unsampled]);
 assert.deepEqual(task.versions,{});
 assert.equal(batchSize(task),1);
 assert.equal(savedCount(task),1);
 assert.equal(savedCount({...task,run:undefined}),1);
 assert.equal(savedCount({...task,run:undefined,status:'生成中'}),0);
 assert.equal(savedCount({...task,status:'生成中'}),1);
 assert.equal(item.id,id);
 assert.equal(item.sourceVersions,undefined);
 assert.deepEqual(item.studio,output);
 assert.equal(item.studio.sourceDigest,undefined);
 assert.match(item.content,/统计分析/);
 assert.ok(item.content.includes(primary));
 assert.equal(reusableOutline(user,task,[task]),undefined);
 assert.equal(restoreStudioRecord(restored,user,snapshot),restored);
 assert.equal(restored.personal.S001.ledger,s.personal.S001.ledger);
 assert.equal(restored.personal.S001.points,s.personal.S001.points);
 assert.equal(restored.tokenUsage,s.tokenUsage);
});

test('a same-name local file cannot become the original, and restored access follows course, role and unsampled files',async()=>{
 const {s,user,course,record,primary,unsampled}=await documentFixture('思维导图');
 course.materialAssets={[primary]:{id:'other-version'}};
 const restored=restoreStudioRecord(s,user,record);
 const [task]=studioTasksFor(restored,user),[item]=artifactsFor(restored,user);
 assert.deepEqual(task.run.restored.localSources,[primary,unsampled]);
 assert.equal(task.versions[primary],undefined);
 assert.equal(item.sourceVersions,undefined);
 assert.equal(item.studio.cards[0].source,primary);
 assert.equal(restoreStudioRecord(s,{...user,role:'教师端'},record),s);
 const revoked={...s,classes:[]};
 assert.equal(restoreStudioRecord(revoked,user,record),revoked);
 assert.deepEqual(artifactsFor({...restored,classes:[]},user),[]);
 course.materials=[primary];
 assert.deepEqual(artifactsFor(restored,user),[]);
 assert.deepEqual(studioTasksFor(restored,user),[]);
 assert.equal(restoreStudioRecord(restored,user,record),restored);
});

test('a failed document resumes only the original job and cannot overwrite a saved receipt or completed artifact',async()=>{
 const {s,user,course,id,record}=await documentFixture('课件PPT');
 const failed=await checkStudioRecord({...record,state:'failed',error:'生成失败',steps:[],artifact:undefined},id,course.id);
 const initial=restoreStudioRecord(s,user,failed);
 const retry=startStudioTask(initial,user,id);
 const [running]=studioTasksFor(retry,user);
 assert.equal(running.run.resumeRequested,true);
 assert.equal(running.templateVersion,2);
 assert.equal(running.outlineScope,undefined);
 assert.equal(savedCount(running),0);
 assert.equal(batchSize(running),1);
 assert.equal(restoreStudioRecord(retry,user,failed),retry);
 const pending=await checkStudioRecord({...record,state:'running',artifact:undefined},id,course.id);
 const saved=restoreStudioRecord(s,user,pending);
 assert.equal(savedCount(studioTasksFor(saved,user)[0]),1);
 assert.deepEqual(artifactsFor(saved,user),[]);
 assert.equal(restoreStudioRecord(saved,user,failed,true),saved);
 const done=restoreStudioRecord(saved,user,record,true);
 assert.equal(studioTasksFor(done,user)[0].batchId,record.context.batchId);
 assert.deepEqual(artifactsFor(done,user)[0].studio,record.artifact.output);
 assert.equal(restoreStudioRecord(done,user,pending,true),done);
 assert.equal(done.tokenUsage,s.tokenUsage);
});

for(const kind of ['思维导图','课件PPT'])test(kind+' rejects a different plan, receipt, evidence or document despite JSONB key order',async()=>{
 const {course,id,record}=await documentFixture(kind);
 const reject=bad=>assert.rejects(checkStudioRecord(bad,id,course.id));
 for(const edit of [
  r=>{r.plan.document.coverage.files[1].material='替换未采样文件.pdf'},
  r=>{r.context.difficulty='基础'},
  r=>{r.steps[0].digest='0'.repeat(64)},
  r=>{r.steps[0].points=99},
  r=>{Object.assign(r.steps[0],{inputRate:'0',outputRate:'0',points:0})},
  r=>{r.steps[0].text='{"cards":[]}'},
  r=>{r.steps=[]},
  r=>{r.steps.push(r.steps[0])},
  r=>{r.artifact.output.cards[0].evidence='其他摘录'},
  r=>{r.artifact.output.cards[0].source='冒名文件.pdf'},
  r=>{r.artifact.output.outline[0].text='改写后的内容'},
  r=>{r.artifact.output.coverage.files.reverse()},
  r=>{r.artifact.output.sourceDigest='local-only'},
  r=>{const output=r.artifact.output;(output.nodes??output.slides).reverse()},
  r=>{delete r.artifact.output.nodes;delete r.artifact.output.slides}
 ]){
  const bad=structuredClone(record);
  edit(bad);
  await reject(bad);
 }
 for(const edit of [p=>{p.count=2},p=>{p.document.coverage.sentChunks=8}]){
  const bad=structuredClone(record);
  edit(bad.plan);
  bad.digest=await studioHash(studioPlanInput(bad.plan));
  await reject({...bad,state:'waiting',steps:[],artifact:undefined});
 }
 const badStep={...record.steps[0],text:'{"cards":[]}'};
 await reject({...record,steps:[badStep],state:'running',artifact:undefined});
});

test('coverage reports distinct selected and cited chapters within each material',async t=>{
 const vite=await createServer({configFile:false,esbuild:{jsx:'automatic'},optimizeDeps:{noDiscovery:true,include:[]},
  server:{middlewareMode:true,hmr:false,ws:false,watch:null},appType:'custom'});
 t.after(()=>vite.close());
 const {OutlineCoverageView}=await vite.ssrLoadModule('/src/studio-outline-view.tsx');
 const coverage={totalChunks:30,sentChunks:4,sectionCount:27,selection:{available:27,part:3},files:[
  {material:'甲',totalChunks:15,sentChunks:3,sections:['导论','实践']},
  {material:'乙',totalChunks:14,sentChunks:1,sections:['导论']},
  {material:'丙',totalChunks:1,sentChunks:0,sections:[]}
 ]};
 // The root cites a separate chapter. It cannot stand in for a lesson on it.
 const outline=['D3','D1','D2','D4'].map((source,i)=>({
  id:'K'+(i+1),parent:i?'K1':null,heading:'小节'+i,text:'正文',evidence:'无需展示原文',source
 }));
 const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
 const cards=outline.map(({heading,text,evidence},i)=>({
  heading,text,evidence,source:i===3?'乙':'甲',label:i?'导论':'实践',parent:i?0:null
 }));
 const render=output=>renderToStaticMarkup(createElement(OutlineCoverageView,{coverage,output}));
 const map={kind:'思维导图',outline,cards,nodes},html=render(map);
 assert.match(render(),/选入的章节或页面可能不会全部讲到/);
 assert.match(html,/分册 3 · 章节或页面 · 选入 3\/27 · 实际引用 2 · 已选未引用 1/);
 assert.match(html,/甲<\/b> · 3\/15 · 已引用 1\/2/);
 assert.match(html,/已选未引用 · 实践/);
 assert.equal(html.match(/引用位置 · 导论/g)?.length,2);
 assert.match(html,/未纳入本次抽样/);
 assert.doesNotMatch(html,/无需展示原文|未引用 0\/0/);
 const slides=nodes.map(({topic,heading,text},i)=>({topic,heading,bullets:[text],
  type:['objective','concept','example','summary'][i]}));
 const deck={kind:'课件PPT',outline,cards,slides};
 assert.match(render(deck),/实际引用 1 · 已选未引用 2/);
 const damaged=structuredClone(deck);
 delete damaged.cards[1].evidence;
 for(const incomplete of [damaged,{cards},{...map,cards:cards.slice(1)},
  {...map,outline:outline.map((t,i)=>i===3?{...t,source:'D1'}:t)}]){
  const unknown=render(incomplete);
  assert.match(unknown,/引用信息不完整/);
  assert.doesNotMatch(unknown,/实际引用|已选未引用|未引用 0\//);
 }
});

test('the full course download uses stable item positions, escaped source text and two-way evidence links',()=>{
 const chapters=Array.from({length:14},(_,i)=>({id:i+1,part:i<12?1:2,
  section:i===0?'标题\n### 伪造章节':'单元 '+(i+1),material:'<img src="x">.docx',
  focus:'重点\r\n![伪图](javascript:bad)'}));
 const index={chapters,repeats:[{from:2,to:13}],concepts:[{from:3,to:13,term:'性能 < 100'}],
  links:[{from:1,to:13,kind:'requires',evidence:'先学第一章。\n<script>bad()</script>'},
   {from:4,to:14,kind:'reference',evidence:'参见第四章。'}]};
 const md=courseMarkdown(index);
 assert.equal(md.match(/^### /gm).length,14);
 assert.equal(md.match(/^## /gm).length,2);
 assert.ok(md.includes('全部 14 个章节或页面，共 2 册'));
 assert.ok(md.includes('先修章节：[第1册第1项](#第1册第1项)'));
 assert.ok(md.includes('以本章为先修：[第2册第1项](#第2册第1项)'));
 assert.ok(md.includes('依据（第2册第1项）：先学第一章。 &lt;script&gt;bad()&lt;/script&gt;'));
 assert.ok(md.includes('共同概念「性能 &lt; 100」：[第1册第3项]'));
 assert.ok(md.includes('本章引用：[第1册第4项]'));
 assert.ok(md.includes('首讲：[第1册第2项]'));
 assert.doesNotMatch(md,/<|>|\!\[伪图\]|^### 伪造章节/m);
 assert.throws(()=>courseMarkdown({...index,chapters:[{...chapters[0],part:'2](bad)'}]}),/编号无效/);
});

test('the private course outline renders one part, keeps evidence closed and falls back safely on another device',async t=>{
 const vite=await createServer({configFile:false,esbuild:{jsx:'automatic'},optimizeDeps:{noDiscovery:true,include:[]},
  server:{middlewareMode:true,hmr:false,ws:false,watch:null},appType:'custom'});
 t.after(()=>vite.close());
 const {OutlineDetails,OutlinePartSelector}=await vite.ssrLoadModule('/src/studio-outline-view.tsx');
 const {output}=await documentFixture('思维导图');
 const chapters=Array.from({length:12012},(_,i)=>({
  id:i+1,part:Math.floor(i/12)+1,material:'课本',section:'章节「'+(i+1)+'」',focus:'仅点开章节才读到的原句'
 }));
 const index={chapters,repeats:[],concepts:[{from:1,to:13,term:'共用术语'}],
  links:chapters.slice(12).map(c=>({from:1,to:c.id,kind:'reference',evidence:'未展示的引用依据'}))};
 const coverage={...output.coverage,selection:{available:chapters.length,part:0}};
 const preview={part:0,ranges:chapters.filter(c=>c.id%12===1).map(c=>({first:c.section,last:c.section})),
  data:{courseIndex:index,coverage},selectPart:()=>assert.fail('render cannot change the selection')};
 const html=renderToStaticMarkup(createElement(OutlinePartSelector,{preview}));
 assert.match(html,/全课程大纲 · 12012 章 · 1001 册/);
 assert.equal(html.match(/class="studio-course-topic"/g)?.length,12);
 assert.match(html,/选择生成分册/);
 assert.doesNotMatch(html,/章节「12012」|未展示的引用依据|仅点开章节才读到的原句|共用术语/);
 const render=coverage=>renderToStaticMarkup(createElement(OutlineDetails,{output:{...output,coverage}}));
 assert.doesNotMatch(render(output.coverage),/全课程大纲|仅保留在原设备/);
 const local={...coverage,selection:{available:25,part:2},course:{version:1,part:2,total:25},
  courseIndex:{...index,chapters:chapters.slice(0,25),links:index.links.slice(0,13)}};
 const saved=render(local);
 assert.match(saved,/全课程大纲 · 25 章 · 3 册/);
 assert.match(saved,/第2册第1项/);
 assert.match(saved,/章节「13」/);
 assert.doesNotMatch(saved,/设为生成范围|仅保留在原设备|章节「1」/);
 const cloud=render({...local,courseIndex:undefined});
 assert.match(cloud,/完整课程大纲仅保留在原设备/);
 assert.doesNotMatch(cloud,/章节「13」|共用术语|未展示的引用依据|下载全课程大纲/);
 const large=render({...coverage,course:{version:1,part:0,total:chapters.length}});
 assert.match(large,/完整大纲可在原资料的生成预览中查看或下载/);
 assert.doesNotMatch(large,/仅保留在原设备|下载全课程大纲/);
});

test('document history reports progress and checks the linked artifact on demand',async t=>{
 const vite=await createServer({configFile:false,esbuild:{jsx:'automatic'},optimizeDeps:{noDiscovery:true,include:[]},
  server:{middlewareMode:true,hmr:false,ws:false,watch:null},appType:'custom'});
 t.after(()=>vite.close());
 const {StudioRunHistory,StudioDocumentHints}=await vite.ssrLoadModule('/src/studio-run-history.tsx');
 for(const [status,queued] of [['生成中',false],['生成中',true],['失败',true],['已完成',true]]){
  const task={id:'document',status,kind:'课件PPT',run:{queued,backend:'queue',events:[{type:'dispatched',step:1,at:1000}]}};
  const html=renderToStaticMarkup(createElement(StudioRunHistory,{task,store:{},user:{id:'S001'}}));
  assert.equal(html.includes('正在核对后台任务，请暂时保留此页面。'),status==='生成中'&&!queued);
  assert.equal(html.includes('后台任务可在页面关闭后继续。'),status==='生成中'&&queued);
  assert.equal(html.includes('1/1'),status==='已完成');
  assert.equal(html.includes('0/1'),status!=='已完成');
 }
 const panel=output=>renderToStaticMarkup(createElement(StudioDocumentHints,{output}));
 const {output,id}=await documentFixture('课件PPT');
 const task={id,kind:output.kind,artifactId:id,status:'已完成',templateVersion:2};
 const artifact={id,taskId:id,kind:task.kind,studio:output};
 const history=(patch={},item=artifact)=>renderToStaticMarkup(createElement(StudioRunHistory,{
  task:{...task,...patch},store:{},user:{id:'S001'},artifact:item
 }));
 assert.match(history(),/教学质量初筛/);
 assert.doesNotMatch(history(),/生成进度记录|studio-quality|统计分析/);
 assert.match(history({run:{backend:'queue',events:[{type:'completed',at:1000,step:1}]}}),/生成进度记录 · 教学质量初筛/);
 assert.equal(history({templateVersion:1}),'');
 assert.equal(history({status:'生成中'}),'');
 assert.equal(history({},{...artifact,taskId:'another-task'}),'');
 assert.equal(panel({kind:'课件PPT',cards:output.cards}),'');
 assert.match(panel(output),/未检出常见问题/);

 // Two findings on the same slide count once. Never count a slide as a paid step.
 output.outline[0].evidence='原文中的 SAMPLE 关键词。';
 Object.assign(output.slides[1],{type:'practice',bullets:['答案：使用 SAMPLE']});
 Object.assign(output.slides[2],{type:'practice',bullets:['如何训练模型？']});
 const html=panel(output);
 assert.match(html,/建议复核 2\/4/);
 assert.match(html,/幻灯片 2.*统计分析.*练习可能缺少题干.*方法名或关键词/);
 assert.match(html,/幻灯片 3.*模型训练.*参考答案或核对提示/);
 assert.doesNotMatch(html,/独立语义复核|GPT-5.4|SAMPLE/);
 const {output:map}=await documentFixture('思维导图');
 map.outline[0].evidence=output.outline[0].evidence;
 map.nodes[2].text='使用 SAMPLE 方法。';
 assert.match(panel(map),/导图节点 3.*模型训练.*方法名或关键词/);
 const {setLanguage}=await vite.ssrLoadModule('/src/i18n.ts');
 setLanguage('en');
 try{
  assert.match(panel(output),/Review suggested 2\/4.*Slide 2.*missing a question.*different topic.*Slide 3.*sample answer/);
  assert.match(panel(map),/Mind map node 3.*Check the cited passage/);
 }finally{setLanguage('zh')}
});
