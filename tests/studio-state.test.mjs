import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import {createServer} from 'vite';
import {studioPlanInput,studioDigestInput} from '../shared/studio-batch.mjs';
import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {createStudioTasks,startStudioTask,failStudioTask,studioTasksFor,completeAIStudioCards,deleteStudioTask,pinOutline,studioRetryAllowed} from '../src/studio-tasks.ts';
import {runningTask,setStudioRun,saveStudioItem,finishBatch} from '../src/studio-batch-state.ts';
import {readOutlineResult} from '../shared/studio-outline.mjs';
import {outlineScope,outlineText,reusableOutline} from '../src/studio-outline.ts';
import {createOutlineSampler} from '../src/studio-outline-sources.ts';

function setup(){
 let s=legacySeedStore();
 const user=activeUser(s,'S001'),course=s.courses.find(c=>c.id===1),source=course.materials[0];
 s=createStudioTasks(s,user,{courseId:course.id,materials:[source],kinds:['记忆闪卡'],cardCount:1,
  mode:'课前预习',goal:'',difficulty:'基础',batchId:'studio-receipt-test'});
 const {id}=studioTasksFor(s,user)[0];
 s=startStudioTask(s,user,id);
 const task=runningTask(s,user,id,1);
 assert.equal(task.batchVersion,1);
 const run={backend:'gateway',modelId:9,model:'fixture',revision:1,inputRate:'0.0001',outputRate:'0.0001',
  digest:'1'.repeat(64),createdAt:Date.now(),events:[]};
 s=setStudioRun(s,user,task,run);
 const item={heading:'问题',text:'答案',source,label:'第一节',evidence:'示例依据'};
 const receipt={inputTokens:1,outputTokens:0,model:run.model,points:0.0001,inputRate:run.inputRate,outputRate:run.outputRate};
 return {s,user,id,step:id+'-step-1',task:runningTask(s,user,id,1),item,receipt,run};
}

test('one minimum-priced item yields one usage row, one artifact and only the local wallet owes a debit',()=>{
 for(const remote of [true,false]){
  const {s,user,id,step,task,item,receipt,run}=setup();
  const before=s.personal[user.id];
  assert.throws(()=>finishBatch(s,user,task,[]),/数量/);
  const saved=saveStudioItem(s,user,task,step,item,receipt,run,remote);
  const current=runningTask(saved,user,id,1);
  assert.throws(()=>saveStudioItem(saved,user,current,step,item,receipt,run,remote),/进度/);
  const after=finishBatch(saved,user,current,[]);
  const account=after.personal[user.id];
  assert.equal(account.points,remote?before.points:99.9999);
  assert.equal(account.ledger.length,before.ledger.length+(remote?0:1));
  assert.equal(after.tokenUsage.filter(t=>t.id==='studio:'+user.id+':'+step).length,1);
  assert.equal(account.learningArtifacts.filter(a=>a.taskId===id).length,1);
  assert.throws(()=>finishBatch(after,user,current,[]));
 }
});

test('saving a failed server view does not authorize a resume until a user retries the failed record',()=>{
 const {s,user,id,task,run}=setup();
 const observed=setStudioRun(s,user,task,{...run,backend:'queue',queued:true,failedAttempt:3});
 assert.equal(runningTask(observed,user,id,1).run.resumeRequested,undefined);
 assert.equal(startStudioTask(observed,user,id),observed);
 const retried=startStudioTask(failStudioTask(observed,user,id,'生成中断'),user,id);
 const retry=runningTask(retried,user,id,2);
 assert.equal(retry.run.resumeRequested,true);
 assert.equal(retry.run.failedAttempt,3);
});

test('late or inconsistent receipts cannot move a new attempt, changed source, rate or owner forward',()=>{
 const {s,user,id,step,task,item,receipt,run}=setup();
 const newer=startStudioTask(failStudioTask(s,user,id,'断开'),user,id);
 assert.equal(runningTask(newer,user,id,2).attempts,2);
 assert.throws(()=>saveStudioItem(newer,user,task,step,item,receipt,run,false));
 assert.throws(()=>saveStudioItem(s,activeUser(s,'S002'),task,step,item,receipt,run,false));
 assert.throws(()=>saveStudioItem(s,user,task,step,item,receipt,{...run,revision:2},false));
 assert.throws(()=>saveStudioItem(s,user,task,step,item,{...receipt,points:0},run,true));
 assert.throws(()=>saveStudioItem(s,user,task,step,item,{...receipt,inputRate:'0.0002'},{...run,inputRate:'0.0002'},false));
 assert.throws(()=>saveStudioItem(s,user,task,id+'-step-2',item,receipt,run,false));
 s.courses.find(c=>c.id===1).materialAssets[item.source].id='replacement';
 assert.throws(()=>saveStudioItem(s,user,task,step,item,receipt,run,false));
 assert.equal(s.personal[user.id].points,100);
});

test('legacy one-shot Studio cards never re-debit a server wallet, even if its balance arrived before the response',()=>{
 for(const [remote,balance] of [[false,100],[true,100],[true,0]]){
  let s=legacySeedStore();
  const user=activeUser(s,'S001'),course=s.courses.find(c=>c.id===1),source=course.materials[0],model=s.models[0];
  model.pointRates={inputRate:'1',outputRate:'2'};
  s=createStudioTasks(s,user,{courseId:course.id,materials:[source],kinds:['思维导图'],
   mode:'课前预习',goal:'',difficulty:'基础',batchId:'single-receipt-test'});
  // Simulate an existing queued v1 task loaded after the template upgrade.
  const legacy=studioTasksFor(s,user)[0];
  legacy.templateVersion=1;
  const {id}=legacy;
  s=startStudioTask(s,user,id);
  const before=s.personal[user.id];
  if(balance===0){before.points=0;before.ledger=[]}
  const output={kind:'思维导图',cards:Array.from({length:4},(_,n)=>({heading:'概念 '+n,text:'说明',source,label:'第一节',evidence:'示例依据'}))};
  const result={inputTokens:100,outputTokens:50,model:model.name,text:''};
  const complete=state=>completeAIStudioCards(state,user,id,output,model.id,result,remote);
  const saved=complete(s),account=saved.personal[user.id];
  assert.equal(studioTasksFor(saved,user)[0].status,'已完成');
  assert.equal(account.learningArtifacts.filter(a=>a.taskId===id).length,1);
  const savedTask=studioTasksFor(saved,user)[0],artifact=account.learningArtifacts.find(a=>a.taskId===id);
  assert.equal(savedTask.templateVersion,1);
  assert.equal(savedTask.outlineScope,undefined);
  assert.match(outlineText(artifact.studio),/概念 3/);
  assert.equal(account.points,remote?balance:99.8);
  if(remote)assert.equal(account.ledger,before.ledger);
  else assert.equal(account.ledger[0].amount,-0.2);
  assert.deepEqual(saved.tokenUsage.filter(row=>row.id==='studio-cards-'+id).map(row=>row.points),[0.2]);
  assert.equal(complete(saved),saved);
 }
});

function outlineFixture(kind){
 let s=legacySeedStore();
 const user=activeUser(s,'S001'),course=s.courses.find(c=>c.id===1),model=s.models[0];
 model.pointRates={inputRate:'1',outputRate:'2'};
 const materials=course.materials.slice(0,2);
 const spec={courseId:course.id,materials,mode:'课前预习',goal:'梳理课程结构',difficulty:'基础'};
 s=createStudioTasks(s,user,{...spec,kinds:[kind],batchId:'v2-initial'});
 const {id}=studioTasksFor(s,user)[0];
 s=startStudioTask(s,user,id);
 const task=runningTask(s,user,id,1);
 assert.equal(task.templateVersion,2);
 assert.equal(task.outlinePart,0);
 assert.equal(task.outlineScope,outlineScope(user,task));
 const sampler=createOutlineSampler();
 for(const [i,name] of materials.entries())sampler.add({name,assetId:task.versions[name],sections:[
  {label:'第'+(i+1)+'节',text:i?'实验包括模型训练与结果评价。':'本课程讲授人工智能概念及统计方法。'}
 ]});
 const sample=sampler.result(),{sources,coverage}=sample;
 const sourceDigest=createHash('sha256').update(JSON.stringify(sources)).digest('hex');
 const outline=['课程目标','统计方法','模型训练'].map((heading,i)=>{
  const source=sources[i===2?1:0];
  return {id:'K'+(i+1),parent:i?'K1':null,heading,text:source.text,source:source.id,evidence:source.text};
 });
 const nodes=outline.map(({id:topic,heading,text})=>({topic,heading,text}));
 const slides=[...nodes,{...nodes[0],heading:'总结'}].map(({topic,heading,text},i)=>({
  topic,heading,bullets:[text],type:['objective','concept','practice','summary'][i]
 }));
 function render(input){
  const raw=JSON.stringify({...(input.outline?{}:{outline}),...(input.kind==='思维导图'?{nodes}:{slides})});
  const parsed=readOutlineResult(input,raw);
  assert.equal(parsed.issue,null);
  return {...parsed.output,coverage,sourceDigest};
 }
 const output=render({kind,sources});
 const receipt={inputTokens:100,outputTokens:50,model:model.name,text:''};
 const finish=(state,output,taskId=id)=>completeAIStudioCards(state,user,taskId,output,model.id,receipt,false);
 return {s,user,spec,task,sample,render,output,finish,plan:{scope:task.outlineScope,sourceDigest}};
}

test('v2 commits only a consistent projection of the pinned map or deck and clears the checkpoint once',()=>{
 for(const kind of ['思维导图','课件PPT']){
  const {s,user,task,output,plan,finish}=outlineFixture(kind);
  assert.equal(finish(s,output),s);
  assert.throws(()=>pinOutline(s,user,task,{...plan,scope:'another scope'}));
  const pinned=pinOutline(s,user,task,plan);
  assert.throws(()=>pinOutline(pinned,user,runningTask(pinned,user,task.id,1),plan));
  assert.equal(finish(pinned,{kind,cards:output.cards}),pinned);
  const key=kind==='思维导图'?'nodes':'slides';
  for(const change of [
   o=>{o.sourceDigest='0'.repeat(64)},
   o=>{o.coverage.selection={available:13,part:1}},
   o=>{o.coverage.files.reverse()},
   o=>{o.coverage.files[0].sentChunks=0},
   o=>{o.cards[0].label='不存在的章节'},
   o=>{o.cards[0].evidence='伪造的引文'},
   o=>{o.cards[0].text='错位的正文'},
   o=>{o[key].pop()},
   o=>{o[key][0].heading='不匹配的标题'},
   o=>{o[key][0].topic='K9'},
   o=>{if(o.nodes)o.cards[2].parent=1;else o.slides[1].bullets=['被替换的要点']}
  ]){
   const invalid=structuredClone(output);
   change(invalid);
   assert.equal(finish(pinned,invalid),pinned,String(change));
  }
  const saved=finish(pinned,output),done=studioTasksFor(saved,user)[0];
  assert.equal(done.status,'已完成');
  assert.equal(done.pendingOutline,undefined);
  assert.equal(done.outlineScope,plan.scope);
  assert.deepEqual(saved.personal[user.id].learningArtifacts.find(a=>a.id===done.artifactId).studio,output);
  assert.equal(saved.personal[user.id].points,99.8);
  assert.equal(finish(saved,output),saved);
 }
});

test('queued documents use the original settled rates after repricing and never debit a synced wallet',()=>{
 for(const kind of ['思维导图','课件PPT']){
  const {s,user,task,output,plan}=outlineFixture(kind);
  const model=s.models[0],run={backend:'queue',queued:true,library:true,model:model.name,modelId:model.id,
   ...model.pointRates,revision:1,digest:'1'.repeat(64),createdAt:Date.now(),events:[]};
  const pinned=pinOutline(s,user,task,plan);
  const queued=setStudioRun(pinned,user,runningTask(pinned,user,task.id,1),run);
  const state={...queued,models:queued.models.map(m=>({...m,enabled:false,pointRates:{inputRate:'9',outputRate:'9'}}))};
  const finish=(store,change)=>completeAIStudioCards(store,user,task.id,output,model.id,{
   model:run.model,inputRate:'1.0000',outputRate:'2',inputTokens:100,outputTokens:50,points:0.2,text:'',...change
  },true);
  for(const change of [{model:'other'},{points:undefined},{points:0.1},{inputRate:'9'},{outputRate:undefined},
   {inputTokens:0,outputTokens:0,points:0}])assert.equal(finish(state,change),state);
  // An imported plan may list its topic fields in PostgreSQL JSONB order.
  const reversed=output.outline.map(topic=>Object.fromEntries(Object.entries(topic).reverse()));
  const withOutline=pinOutline(s,user,task,{...plan,outline:reversed});
  const saved=finish(setStudioRun({...withOutline,models:state.models},user,runningTask(withOutline,user,task.id,1),run));
  assert.equal(studioTasksFor(saved,user)[0].artifactId,task.id);
  assert.equal(saved.personal[user.id].points,state.personal[user.id].points);
  assert.equal(saved.personal[user.id].ledger,state.personal[user.id].ledger);
  const usage=saved.tokenUsage.filter(t=>t.id==='studio-cards-'+task.id);
  assert.deepEqual(usage.map(u=>[u.modelName,u.inputRate,u.outputRate,u.points]),[[run.model,'1','2',0.2]]);
  assert.equal(finish(saved),saved);
 }
});

test('v2 reuse requires the same account, source versions, range, scene, goal and difficulty',()=>{
 const {s,user,task,output,plan,finish}=outlineFixture('思维导图');
 const saved=finish(pinOutline(s,user,task,plan),output),history=studioTasksFor(saved,user);
 const deck={...task,kind:'课件PPT'};
 assert.equal(reusableOutline(user,deck,history),history[0].artifactId);
 for(const change of [{id:'other'},{orgId:'other'},{role:'教师端'}])
  assert.equal(reusableOutline({...user,...change},deck,history),undefined);
 for(const change of [
  {templateVersion:1},{freshOutline:true},{goal:'新目标'},{difficulty:'进阶'},{mode:'课堂答疑'},
  {outlinePart:1},{outlinePart:undefined},
  {materials:[...task.materials].reverse()},{versions:{...task.versions,[task.materials[0]]:'v2'}}
 ])assert.equal(reusableOutline(user,{...deck,...change},history),undefined);
 saved.courses.find(c=>c.id===task.courseId).materialAssets[task.materials[0]].id='replaced';
 assert.ok(!studioTasksFor(saved,user).some(t=>t.id===task.id));
});

test('part selection survives retry and keeps the pre-upgrade scope distinct from overview and parts',()=>{
 const {s,user,task,spec}=outlineFixture('思维导图');
 const legacy={...task};
 delete legacy.outlinePart;
 const old=JSON.stringify([2,user.id,user.role,user.orgId,task.courseId,task.mode,task.goal,task.difficulty,
  task.materials.map(m=>[m,task.versions[m]])]);
 assert.equal(outlineScope(user,legacy),createHash('sha256').update(old).digest('hex'));
 const request={...spec,kinds:['课件PPT'],batchId:'selected-part',outlinePart:2,outlinePreviewDigest:'c'.repeat(64)};
 for(const outlinePart of [-1,0.5,NaN,null,'2'])
  assert.equal(createStudioTasks(s,user,{...request,outlinePart}),s);
 let state=createStudioTasks(s,user,request);
 const [draft]=studioTasksFor(state,user);
 assert.equal(draft.outlinePart,2);
 state=startStudioTask(state,user,draft.id);
 const running=runningTask(state,user,draft.id,1);
 const scopes=[legacy,task,{...draft,outlinePart:1},running].map(t=>outlineScope(user,t));
 assert.equal(new Set(scopes).size,4);
 assert.equal(running.outlineScope,scopes[3]);
 state=pinOutline(state,user,running,{scope:running.outlineScope,sourceDigest:'1'.repeat(64)});
 state=failStudioTask(state,user,draft.id,'响应中断');
 state=startStudioTask(structuredClone(state),user,draft.id);
 const retry=runningTask(state,user,draft.id,2);
 assert.equal(retry.outlinePart,2);
 assert.equal(retry.outlinePreviewDigest,request.outlinePreviewDigest);
 assert.equal(retry.pendingOutline.scope,outlineScope(user,retry));
});

test('a change from PDF chapters to pages cannot change a confirmed part before dispatch',async t=>{
 const vite=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false,ws:false,watch:null},appType:'custom'});
 t.after(()=>vite.close());
 const {prepareOutline}=await vite.ssrLoadModule('/src/studio-outline-input.ts');
 const {s,user,spec,task}=outlineFixture('思维导图');
 const name=task.materials[0],pages=Array.from({length:50},(_,i)=>({label:'第 '+(i+1)+' 页',text:'统计方法与实践 '+i}));
 function sample(sections){
  const sampler=createOutlineSampler({part:2});
  sampler.add({name,assetId:task.versions[name],sections});
  return sampler.result();
 }
 const chapters=sample(pages.map((p,i)=>({...p,chapter:'第 '+(Math.floor(i/2)+1)+' 章'})));
 const fallback=sample(pages);
 assert.equal(chapters.sources[0].section,'第 13 章');
 assert.equal(fallback.sources[0].section,'第 13 页');
 const outlinePreviewDigest=createHash('sha256').update(JSON.stringify([chapters.sources,chapters.coverage])).digest('hex');
 let state=createStudioTasks(s,user,{...spec,kinds:['思维导图'],batchId:'preview',materials:[name],outlinePart:2,outlinePreviewDigest});
 const [{id}]=studioTasksFor(state,user);
 state=startStudioTask(state,user,id);
 const selected=runningTask(state,user,id,1);
 const plan=await prepareOutline(state,user,selected,chapters);
 assert.deepEqual(plan.input.sources,chapters.sources);
 assert.ok(!('outlinePreviewDigest' in plan.input));
 for(const sample of [fallback,{...chapters,coverage:fallback.coverage},
  {...chapters,sources:chapters.sources.map(row=>({...row,text:row.text+' 修订'}))}]){
  await assert.rejects(prepareOutline(state,user,selected,sample),/重新确认生成范围/);
 }
 assert.equal(studioRetryAllowed({...selected,status:'失败',error:'预览后的资料已变更，请重新确认生成范围。'}),false);
});

test('pre-inference v2 previews and retries retain their exact plan, while new companion tasks keep the new index',async t=>{
 const vite=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false,ws:false,watch:null},appType:'custom'});
 t.after(()=>vite.close());
 const {prepareOutline}=await vite.ssrLoadModule('/src/studio-outline-input.ts');
 const {s,user,task,spec,output,finish,sample}=outlineFixture('思维导图');
 const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
 const sampler=createOutlineSampler({course:true,semantic:true});
 for(const {material:name,section:label,text} of sample.sources)
  sampler.add({name,assetId:task.versions[name],sections:[{label,text}]});
 const current=sampler.result(),legacy=structuredClone(current);
 assert.ok(Array.isArray(current.courseIndex.inferred));
 delete legacy.courseIndex.inferred;
 legacy.coverage.course.digest=digest(legacy.courseIndex);
 const preview=row=>digest([row.sources,row.coverage]);
 const source=row=>digest([row.sources,row.coverage.course]);
 function start(state,kind,row){
  state=createStudioTasks(state,user,{...spec,kinds:[kind],batchId:'semantic-'+kind,courseVersion:2,outlinePreviewDigest:preview(row)});
  const [{id}]=studioTasksFor(state,user);
  state=startStudioTask(state,user,id);
  return [state,runningTask(state,user,id,1)];
 }
 const [started,old]=start(s,'思维导图',legacy);
 const first=await prepareOutline(started,user,old,current);
 assert.deepEqual(first.courseIndex,legacy.courseIndex);
 assert.deepEqual(first.coverage,legacy.coverage);
 assert.equal(first.sourceDigest,source(legacy));
 const pinned=pinOutline(started,user,old,{scope:first.scope,sourceDigest:first.sourceDigest,courseIndex:first.courseIndex});
 const state=startStudioTask(failStudioTask(pinned,user,old.id,'响应中断'),user,old.id);
 const retry=runningTask(state,user,old.id,2);
 for(const record of [retry,{...retry,outlinePreviewDigest:undefined}]){
  assert.deepEqual(await prepareOutline(state,user,record,current),first);
  const changed=structuredClone(current);
  changed.sources[0].text+='修订内容';
  await assert.rejects(prepareOutline(state,user,record,changed),/资料已变更/);
  const renamed=structuredClone(current);
  renamed.courseIndex.chapters[0].section+='（修订）';
  renamed.coverage.course.digest=digest(renamed.courseIndex);
  await assert.rejects(prepareOutline(state,user,record,renamed),/资料已变更/);
  const inconsistent=structuredClone(current);
  inconsistent.coverage.course.digest='f'.repeat(64);
  await assert.rejects(prepareOutline(state,user,record,inconsistent),/资料已变更/);
 }
 const changedCoverage=structuredClone(current);
 changedCoverage.coverage.files[0].totalChunks++;
 changedCoverage.coverage.totalChunks++;
 await assert.rejects(prepareOutline(state,user,retry,changedCoverage),/重新确认生成范围/);
 await assert.rejects(prepareOutline(state,user,{...retry,outlinePreviewDigest:preview(current)},current),/资料已变更/);
 await assert.rejects(prepareOutline(state,user,{...retry,pendingOutline:{...retry.pendingOutline,sourceDigest:source(current)}},current),/资料已变更/);
 const saved=finish(state,{...output,sourceDigest:first.sourceDigest,coverage:{...first.coverage,courseIndex:first.courseIndex}},old.id);
 const [next,deck]=start(saved,'课件PPT',current);
 const companion=await prepareOutline(next,user,deck,current);
 assert.deepEqual(companion.input.outline,output.outline);
 assert.deepEqual(companion.courseIndex,current.courseIndex);
 assert.equal(companion.sourceDigest,source(current));
 assert.notEqual(companion.sourceDigest,first.sourceDigest);
 const linked=createOutlineSampler({course:true,semantic:true});
 for(const [i,name] of task.materials.entries())linked.add({name,assetId:task.versions[name],sections:[
  i?{label:'模型评价',text:'模型评价使用线性回归计算目标变量的预测值。'}:{label:'线性回归',text:'线性回归用直线拟合样本的输入和输出。'}
 ]});
 const latest=linked.result(),prior=structuredClone(latest);
 assert.equal(latest.courseIndex.inferred.length,1);
 delete prior.courseIndex.inferred;
 prior.coverage.course.digest=digest(prior.courseIndex);
 const [initial,document]=start(s,'思维导图',prior);
 const restored=await prepareOutline(initial,user,document,latest);
 const planInput=coverage=>studioPlanInput({...document,count:1,modelId:1,revision:1,avoidQuestion:'',sources:latest.sources,
  document:{version:2,mode:document.mode,difficulty:document.difficulty,coverage}});
 assert.notEqual(planInput(prior.coverage),planInput(latest.coverage));
 assert.equal(planInput(restored.coverage),planInput(prior.coverage));
});

test('v2 retry retains the pinned plan after deleting the original map and rejects a changed outline',async t=>{
 const vite=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false,ws:false,watch:null},appType:'custom'});
 t.after(()=>vite.close());
 const {prepareOutline}=await vite.ssrLoadModule('/src/studio-outline-input.ts');
 const {s,user,task,spec,render,sample,output,plan,finish}=outlineFixture('思维导图');
 let state=finish(pinOutline(s,user,task,plan),output);
 state=createStudioTasks(state,user,{...spec,kinds:['课件PPT'],batchId:'companion'});
 const {id}=studioTasksFor(state,user)[0];
 state=startStudioTask(state,user,id);
 const deck=runningTask(state,user,id,1);
 const first=await prepareOutline(state,user,deck,sample);
 assert.deepEqual(first.input.outline,output.outline);
 state=pinOutline(state,user,deck,{...plan,outline:first.input.outline});
 state=failStudioTask(state,user,id,'响应中断');
 state=deleteStudioTask(state,user,task.id);
 assert.ok(!studioTasksFor(state,user).some(t=>t.id===task.id));
 state=startStudioTask(structuredClone(state),user,id);
 const retry=runningTask(state,user,id,2);
 await assert.rejects(prepareOutline(state,user,retry,{...sample,sources:[...sample.sources].reverse()}),/资料已变更/);
 await assert.rejects(prepareOutline(state,user,retry,{...sample,
  coverage:{...sample.coverage,selection:{available:13,part:2}}}),/资料已变更/);
 const recovered=await prepareOutline(state,user,retry,sample);
 assert.deepEqual(recovered.input,first.input);
 const result=render(recovered.input),changed=structuredClone(result);
 changed.outline[0].text='已替换的大纲';
 assert.equal(finish(state,changed,id),state);
 const saved=finish(state,result,id),done=studioTasksFor(saved,user)[0];
 assert.equal(done.status,'已完成');
 assert.equal(done.pendingOutline,undefined);
 assert.deepEqual(saved.personal[user.id].learningArtifacts.find(a=>a.id===done.artifactId).studio.outline,output.outline);
});

test('Studio waits for durable checkpoints and rechecks authorization before a paid step',async t=>{
 const vite=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,hmr:false,ws:false,watch:null},appType:'custom'});
 const original=globalThis.fetch;
 t.after(async()=>{globalThis.fetch=original;delete globalThis.location;await vite.close()});
 const {runStudioBatch}=await vite.ssrLoadModule('/src/studio-batch-client.ts');
 globalThis.location={href:'http://127.0.0.1/'};
 const hash=data=>createHash('sha256').update(data).digest('hex');
 for(const mode of ['abort','revoked','save','recover']){
  const {s,user,task,id,step,run,receipt,item}=setup();
  const source={id:'D1',material:item.source,section:item.label,text:'示例依据来自已授权课程的第一节原文。'};
  const files=[{name:item.source,assetId:task.versions[item.source],sections:[{label:source.section,text:source.text}]}];
  s.models.push({id:run.modelId,name:run.model,enabled:true,provider:'fixture',connection:{kind:'cloud-compatible',endpoint:'https://example.com/v1'},
   pointRates:{inputRate:run.inputRate,outputRate:run.outputRate}});
  run.digest=hash(studioPlanInput({id,courseId:task.courseId,modelId:run.modelId,revision:run.revision,
   kind:task.kind,count:1,goal:task.goal,avoidQuestion:'',sources:[source]}));
  let stored=s,saving=false,calls=0,checked=0,paid,lookups=0;
  const current=()=>({store:stored,task:runningTask(stored,user,id,1)});
  globalThis.fetch=async(_,init)=>{
   const body=JSON.parse(init.body),pending=current().task.run.pending;
   assert.equal(saving,false);
   assert.equal(checked,1);
   assert.equal(body.id,step);
   assert.equal(pending.id,body.id);
   if(body.action==='course-ai-studio-receipt'){
    lookups++;
    assert.equal(body.digest,paid.digest);
    return Response.json({state:'complete',result:paid});
   }
   calls++;
   assert.equal(pending.digest,hash(studioDigestInput(body)));
   paid={...receipt,digest:pending.digest,text:JSON.stringify({cards:[{...item,source:source.id}]})};
   return Response.json(paid);
  };
  const generate=()=>runStudioBatch({user,signal:new AbortController().signal,current,
   async commit(next){
    assert.equal(saving,false);
    saving=true;
    await setImmediate();
    saving=false;
    if(mode==='abort'&&next.personal[user.id].studioTasks[0].run.pending)throw Error('storage aborted');
    if(mode==='recover'&&!lookups&&next.tokenUsage?.length)throw Error('settlement write aborted');
    stored=next;
   },
   async beforeSend(){
    await setImmediate();
    checked++;
    if(mode==='revoked')stored.courses.find(c=>c.id===task.courseId).materialAssets[item.source].id='replaced';
    current();
   }
  },files);
  if(mode==='recover'){
   await assert.rejects(generate(),/settlement write aborted/);
   assert.equal(current().task.run.pending.id,step);
   assert.equal(current().task.run.pending.digest,paid.digest);
  }
  if(mode==='save'||mode==='recover'){
   await generate();
   assert.equal(saving,false);
   assert.equal(stored.personal[user.id].studioTasks[0].status,'已完成');
   assert.equal(stored.personal[user.id].learningArtifacts.filter(a=>a.taskId===id).length,1);
   assert.equal(stored.tokenUsage.filter(row=>row.id==='studio:'+user.id+':'+step).length,1);
  }else await assert.rejects(generate(),mode==='abort'?/storage aborted/:/资料已变化/);
  assert.equal(calls,mode==='save'||mode==='recover'?1:0);
  assert.equal(lookups,mode==='recover'?1:0);
  assert.equal(checked,mode==='abort'?0:1);
 }
});
