import type {Store,User} from './identity';
import {courseIds} from './identity';
import {quizSources} from './student-quiz-ai';
import {studioModel} from './student-studio-ai';
import {isLocalConnection,modelConnection,requestModelConnection} from './model-connection';
import {studioHash as hash,restoreStudioRecord,loadStudioRecord} from './studio-library';
import {courseAIGateway,CourseConnectionError,CourseGatewayError,studioProgress,waitForAccount} from './course-ai-gateway';
import {remoteAccountCredits,creditsChanged} from './account-credits-client';
import {spendablePoints} from './wallet-allocation';
import {quizOutputTokens} from './quiz-counts';
import {studioOutputTokens,studioSystem} from '../shared/studio-format.mjs';
import {studioItem,studioRequest,studioPlanInput,studioDigestInput,quizPrompt,courseUsageUnits,documentPlanIssue,documentOutput,isCardDeckPlan,
 type StudioPlan,type StudioDeckMode,type StudioReceipt,type StudioBatchView,type StudioProgress,type StudioStepRequest} from '../shared/studio-batch.mjs';
import type {GrsaiResult} from './grsai-client';
import {completeAIStudioCards,pinOutline,type StudioRun,type StudioTask} from './studio-tasks';
import type {prepareOutline} from './studio-outline-input';
import {batchTitles,batchSize,savedCount,runEvent,saveStudioItem,finishBatch,setStudioRun,runningTask} from './studio-batch-state';

export type BatchControl={
 user:User;signal:AbortSignal;current:()=>{store:Store;task:StudioTask};commit:(next:Store)=>Promise<void>;
 beforeSend:()=>Promise<void>;
};
type Lookup={state:'pending'|'unknown'}|{state:'complete';result:StudioReceipt};
const day=86400000;
function sameWindow(startedAt:number){
 if(!Number.isSafeInteger(startedAt)||Date.now()<startedAt||Date.now()-startedAt>=day)
  throw Error('已超出生成回执保留时间，请核对积分用量，避免重复扣费。');
}
type Configuration=Awaited<ReturnType<typeof studioModel>>;
function configuredRun(task:StudioTask,{model,local,shared,rates}:Configuration):StudioRun{
 // Old partially completed tasks already have browser-owned items. Do not
 // ask a new server job to regenerate those positions during an upgrade.
 const backend=local?'local':shared?.studioBatch&&!batchTitles(task).length?'queue':'gateway';
 return {backend,
  ...(backend==='queue'&&shared?.studioLibrary?{library:true}:{}),modelId:model.id,model:model.name,revision:shared?.revision??0,...rates,digest:'',createdAt:Date.now(),events:[]};
}
async function configure({user,signal,current}:BatchControl){
 const {store,task}=current();
 return configuredRun(task,await studioModel(store,user,task.courseId,task.mode,signal));
}

async function updateRun(ctx:BatchControl,run:StudioRun){
 const {store,task}=ctx.current();
 await ctx.commit(setStudioRun(store,ctx.user,task,run));
}
async function accept(ctx:BatchControl,plan:StudioPlan,result:StudioReceipt|GrsaiResult,run:StudioRun){
 const titles=batchTitles(ctx.current().task),request=studioRequest(plan,titles);
 if(run.backend!=='local'&&(!('digest' in result)||result.digest!==await hash(studioDigestInput(request))))
  throw Error('生成回执与原任务不匹配，请核对积分用量。');
 const item=studioItem(JSON.parse(request.input),result.text);
 if(!item)throw Error('生成内容重复或无法核对出处，请检查资料后重试。');
 const assessed=run.backend==='queue'&&'review' in result&&result.review?{...item,review:result.review}:item;
 const {store,task}=ctx.current();
 await ctx.commit(saveStudioItem(store,ctx.user,task,request.id,assessed,result,run,remoteAccountCredits));
 if(remoteAccountCredits)creditsChanged();
}

async function finishDocument(ctx:BatchControl,plan:StudioPlan|undefined,receipt:StudioReceipt,run:StudioRun){
 const {user,signal}=ctx,{task}=ctx.current();
 if(!plan){
  // After a reload the server holds the original excerpts. Do not re-read
  // files, reroute the model, or silently change a submitted document.
  const record=await loadStudioRecord(user.id,task.courseId,task.id,signal);
  if(record.digest!==run.digest||!record.artifact)throw Error('云端学习产物尚未保存，请稍后重新找回。');
  plan=record.plan;
  receipt=record.steps[0];
 }
 if(!task.pendingOutline||receipt.digest!==await hash(studioDigestInput(studioRequest(plan,[]))))
  throw Error('生成回执与原任务不匹配，请核对积分用量。');
 const output=documentOutput(plan,receipt.text);
 if(!output)throw Error('云端学习产物不完整，请稍后重新找回。');
 const {courseIndex}=task.pendingOutline;
 if(courseIndex&&output.coverage?.course)output.coverage={...output.coverage,courseIndex};
 const live=ctx.current(),updated=setStudioRun(live.store,user,live.task,run);
 const next=completeAIStudioCards(updated,user,task.id,{...output,sourceDigest:task.pendingOutline.sourceDigest},
  run.modelId,receipt,remoteAccountCredits);
 if(next===updated)throw Error('资源未保存，请核对积分和课程授权。');
 await ctx.commit(next);
 if(remoteAccountCredits)creditsChanged();
}

// Keep the cursor tied to committed items. A replay may overlap a local
// checkpoint, but it may never advance past an unpaid or unverified item.
async function applyView(ctx:BatchControl,plan:StudioPlan|undefined,view:StudioProgress){
 const {task}=ctx.current(),run=task.run!,saved=savedCount(task),count=batchSize(task);
 const {from,steps,events,state}=view;
 if(view.id!==task.id||view.digest!==run.digest||!Number.isSafeInteger(from)||from<0||from>saved||
  !Array.isArray(steps)||from+steps.length>count||!Array.isArray(events)||events.length>128||
  !['waiting','running','failed','completed'].includes(state)||state==='completed'&&from+steps.length!==count)
  throw Error('后台任务与原生成记录不匹配。');
 if(from<saved&&from+steps.length<=saved&&state!=='failed'&&state!=='completed')return false;
 const observed={...run,queued:true,resumeRequested:undefined,events,
  failedAttempt:state==='failed'?view.attempt:undefined};
 const missing=steps.slice(saved-from);
 if(!plan&&run.restored){
  if(remoteAccountCredits&&missing.length)creditsChanged();
  // Imported tasks only follow the original worker. Its archive owns the
  // artifact and its receipts have already been accounted for on the server.
  if(state==='completed'){
   const record=await loadStudioRecord(ctx.user.id,task.courseId,task.id,ctx.signal);
   if(record.digest!==run.digest||!record.artifact)throw Error('云端学习产物尚未保存，请稍后重新找回。');
   const {store}=ctx.current(),next=restoreStudioRecord(store,ctx.user,record,true);
   if(next===store)throw Error('学习产物未保存，请核对课程和资料授权。');
   await ctx.commit(next);
   return true;
  }
  observed.restored={...run.restored,saved:saved+missing.length};
  if(missing.length)observed.model=missing[0].model;
 }else if(isCardDeckPlan(task)){
  if(state==='completed'){
   // The server owns the entire 4–10-card result, never a browser-paid
   // partial. Verify the exact archived original and its receipt again.
   const record=await loadStudioRecord(ctx.user.id,task.courseId,task.id,ctx.signal);
   if(record.digest!==run.digest||!record.artifact)throw Error('云端学习产物尚未保存，请稍后重新找回。');
   const {store}=ctx.current(),next=restoreStudioRecord(store,ctx.user,record,true);
   if(next===store)throw Error('学习产物未保存，请核对课程和资料授权。');
   await ctx.commit(next);
   if(remoteAccountCredits)creditsChanged();
   return true;
  }
  if(JSON.stringify(observed)!==JSON.stringify(run))await updateRun(ctx,observed);
  if(state==='failed')throw Error(view.error||'生成失败，请核对进度后重试。');
  return false;
 }else if(task.templateVersion===2){
  if(state==='completed'){
   await finishDocument(ctx,plan,steps[0],observed);
   return true;
  }
  if(JSON.stringify(observed)!==JSON.stringify(run))await updateRun(ctx,observed);
  if(state==='failed')throw Error(view.error||'生成失败，请核对进度后重试。');
  return false;
 }else if(plan){
  for(const step of missing)await accept(ctx,plan,step,observed);
 }else throw Error('缺少原任务记录。');
 if((!plan||!missing.length)&&JSON.stringify(observed)!==JSON.stringify(run))await updateRun(ctx,observed);
 if(state==='failed')throw Error(view.error||'生成失败，请核对进度后重试。');
 return state==='completed';
}

async function observeQueue(ctx:BatchControl,plan:StudioPlan|undefined,fresh:boolean){
 const {signal,user,current}=ctx;
 const initial=current().task.run!;
 // Only a user's explicit retry authorizes a failed job to start again.
 let op=fresh?'submit':initial.resumeRequested&&initial.failedAttempt?'resume':'read';
 let canSubmitMissing=!!plan&&op==='read'&&!initial.queued&&current().task.attempts>1;
 let failures=0;
 for(;;){
  const {task}=current(),run=task.run!;
  const cursor={id:task.id,courseId:task.courseId,ownerId:user.id,digest:run.digest,from:savedCount(task)};
  try{
   if(op!=='read'){
    const view=await courseAIGateway<StudioBatchView>('course-ai-studio-batch',{
     ...cursor,op,...(op==='submit'?{plan}:{attempt:run.failedAttempt}),
     ...(op==='submit'&&run.library?{context:{batchId:task.batchId,mode:task.mode,difficulty:task.difficulty}}:{})
    },signal,{beforeSend:ctx.beforeSend});
    if(await applyView(ctx,plan,{...view,from:cursor.from}))return;
    op='read';
    continue;
   }
   const started=Date.now();
   // The worker can stream a saved receipt before the archive transaction
   // completes. Only carry it within this connection. Reconnect from zero.
   let documentReceipt:StudioReceipt|undefined;
   for await(const frame of studioProgress(cursor,signal)){
    canSubmitMissing=false;
    const view=documentReceipt&&frame.from===1&&Array.isArray(frame.steps)&&!frame.steps.length?
     {...frame,from:0,steps:[documentReceipt]}:frame;
    if(await applyView(ctx,plan,view))return;
    if((task.templateVersion===2||isCardDeckPlan(task))&&!run.restored&&view.steps.length)documentReceipt=view.steps[0];
    if(frame.steps.length||Date.now()-started>=15000)failures=0;
   }
   // Only JSON-only gateways need the old polling interval.
   failures=0;
   await waitForAccount(1000,signal);
  }catch(e){
   signal.throwIfAborted();
   // A refresh may race the original admission. Wait briefly for it to appear.
   // Only an explicit retry of an unacknowledged job can submit it once.
   const missing=op==='read'&&!run.queued&&e instanceof CourseGatewayError&&e.status===404;
   if(missing&&canSubmitMissing){
    sameWindow(run.createdAt);canSubmitMissing=false;op='submit';continue;
   }
   // A lost submit or resume reply is ambiguous. Recover by reading only.
   const transient=missing&&failures<3||e instanceof CourseConnectionError||e instanceof CourseGatewayError&&[502,503,504].includes(e.status);
   if(!transient||++failures>6)throw e;
   op='read';
   await waitForAccount(Math.min(8000,300*2**(failures-1)),signal);
  }
 }
}

function checkCost(store:Store,user:User,task:StudioTask,run:StudioRun,request:StudioStepRequest){
 const quiz=task.kind==='自测题';
 const system=quiz?quizPrompt(task.quizType):studioSystem('记忆闪卡',1);
 const limit=quiz?quizOutputTokens(1):studioOutputTokens('记忆闪卡',1);
 const p=store.personal[user.id];
 const estimate=courseUsageUnits(run,new TextEncoder().encode(request.input+system).length+256,limit)/10000;
 if(!remoteAccountCredits&&Math.min(p.points,spendablePoints(p.ledger,task.courseId))<estimate)
  throw Error('积分不足以预留本次生成费用。');
 return {system,limit};
}

async function runStep(ctx:BatchControl,plan:StudioPlan){
 const {user,signal,current}=ctx;
 const initial=current().task,titles=batchTitles(initial),step=titles.length+1;
 const request=studioRequest(plan,titles),digest=await hash(studioDigestInput(request));
 const run=initial.run!,pending=run.pending;
 if(pending){
  if(pending.id!==request.id||pending.digest!==digest)throw Error('待核对的生成步骤或资料已变化。');
  if(run.backend==='gateway'){
   const receipt=await courseAIGateway<Lookup>('course-ai-studio-receipt',{
    ownerId:user.id,id:request.id,operation:request.action,modelId:plan.modelId,courseId:plan.courseId,revision:plan.revision,digest
   },signal);
   if(receipt.state==='complete'){
    await accept(ctx,plan,receipt.result,runEvent(runEvent(run,'recovered',step),'saved',step));
    return;
   }
   if(receipt.state!=='unknown')throw Error('上次生成仍在处理，请稍后核对。');
   sameWindow(pending.startedAt);
  }
  if(initial.attempts<=pending.attempt)throw Error('上次生成结果尚未确认，请先核对用量再重试。');
 }
 const {store,task}=current();
 const model=store.models.find(m=>m.id===run.modelId&&m.enabled&&m.name===run.model);
 const connection=model&&modelConnection(model);
 if(!connection||!model||Number(model.pointRates?.inputRate)!==Number(run.inputRate)||
  Number(model.pointRates?.outputRate)!==Number(run.outputRate))throw Error('模型配置已变更，请核对原生成记录。');
 const {system,limit}=checkCost(store,user,task,run,request);
 const dispatched=runEvent({...run,pending:{id:request.id,digest,startedAt:pending?.startedAt??Date.now(),attempt:task.attempts}},'dispatched',step);
 // Persist the exact pending ID and digest before allowing any paid call.
 await updateRun(ctx,dispatched);
 let result:StudioReceipt|GrsaiResult;
 if(run.backend==='local'){
  if(!import.meta.env.DEV||!isLocalConnection(connection))throw Error('原本地模型不可用。');
  await ctx.beforeSend();
  result=await requestModelConnection(connection,model.name,'',[
   {role:'system',content:system},{role:'user',content:request.input}
  ],signal,true,undefined,limit);
 }else{
  const {action,...params}=request;
  result=await courseAIGateway<StudioReceipt>(action,{...params,ownerId:user.id,
   ...(import.meta.env.DEV?{localDemoCourseIds:courseIds(store,user)}:{})},signal,{beforeSend:ctx.beforeSend});
 }
 await accept(ctx,plan,result,runEvent(dispatched,'saved',step));
}

// Return a configuration only for a direct request. A v2 task pinned before
// queue support used its task ID for billing. Never switch it to a step ID.
export async function runStudioDocument(ctx:BatchControl,prepared:Awaited<ReturnType<typeof prepareOutline>>){
 const {user,signal,current,commit}=ctx,{task,store}=current();
 const configuration=task.run?undefined:await studioModel(store,user,task.courseId,task.mode,signal);
 const {scope,sourceDigest,input,coverage}=prepared;
 const pin=()=>{
  const live=current();
  return pinOutline(live.store,user,live.task,{scope,sourceDigest,outline:input.outline,...(input.semantic?{semantic:input.semantic}:{}),...(prepared.courseIndex?{courseIndex:prepared.courseIndex}:{})});
 };
 const shared=configuration?.shared;
 if(store.school&&configuration&&(!shared?.studioOutlineBatch||!shared.studioBatch||!shared.studioLibrary))
  throw Error('当前任务需要平台生成队列和作品归档。');
 if(configuration&&(task.pendingOutline||!shared?.studioOutlineBatch||!shared.studioBatch||!shared.studioLibrary)){
  if(!task.pendingOutline)await commit(pin());
  return configuration;
 }
 const run=task.run??configuredRun(task,configuration!);
 const {kind,mode,difficulty,sources,goal,outline}=input;
 const plan:StudioPlan={id:task.id,courseId:task.courseId,kind,count:1,goal,avoidQuestion:'',sources,
  modelId:run.modelId,revision:run.revision,document:{version:2,mode,difficulty,coverage,...(input.semantic?{semantic:input.semantic}:{}),...(outline?{outline}:{})}};
 const issue=documentPlanIssue(plan);
 if(issue)throw Error(issue);
 const digest=await hash(studioPlanInput(plan));
 if(run.backend!=='queue'||!run.library||task.run&&(!task.pendingOutline||run.digest!==digest))
  throw Error('任务配置或课程资料已变化，无法恢复本次生成。');
 if(!task.run){
  // Persist the plan and its billing route in the same transaction.
  const pinned=pin();
  await commit(setStudioRun(pinned,user,runningTask(pinned,user,task.id,task.attempts),runEvent({...run,digest},'queued',0)));
 }
 await observeQueue(ctx,plan,!task.run);
}

export async function runStudioCardDeck(ctx:BatchControl,files:Parameters<typeof quizSources>[0]){
 const {task,store}=ctx.current();
 if(!store.school||!isCardDeckPlan(task))throw Error('当前任务缺少正式课程授权。');
 const sources=quizSources(files).map((s,i)=>({...s,section:'片段'+(i+1)}));
 if(!sources.length||new Set(sources.map(s=>s.material)).size!==task.materials.length)
  throw Error('每次最多引用12份有可核实原文的课程资料。');
 const course=store.courses.find(c=>c.id===task.courseId);
 const sourceRefs=task.sourceRefs;
 if(sourceRefs?.length!==task.materials.length||!sourceRefs.every(ref=>{
  const asset=course?.materialAssets?.[ref.material],meta=asset?.school;
  return !!asset&&asset.id===task.versions[ref.material]&&asset.id===ref.fileId&&
   meta?.courseId===task.courseId&&meta.resourceId===ref.edition&&meta.revision===ref.revision&&meta.file?.fileId===ref.fileId;
 }))throw Error('课程原件版本已变更，请核对原资料。');
 const run=task.run??await configure(ctx);
 if(run.backend!=='queue'||!run.library)throw Error('当前任务需要平台生成队列和作品归档。');
 const plan:StudioPlan={id:task.id,courseId:task.courseId,kind:task.kind,count:1,goal:'',avoidQuestion:'',sources,
  sourceRefs,deckMode:task.mode as StudioDeckMode,modelId:run.modelId,revision:run.revision};
 const digest=await hash(studioPlanInput(plan));
 if(task.run&&run.digest!==digest)throw Error('任务配置或课程资料已变化，无法恢复本次生成。');
 if(!task.run)await updateRun(ctx,runEvent({...run,digest},'queued',0));
 await observeQueue(ctx,plan,!task.run);
}

export async function runStudioBatch(ctx:BatchControl,files:Parameters<typeof quizSources>[0]){
 const {task}=ctx.current();
 if(task.run?.backend==='queue'&&(task.run.restored||task.templateVersion===2||isCardDeckPlan(task)))return observeQueue(ctx,undefined,false);
 if(task.kind!=='自测题'&&task.kind!=='记忆闪卡')throw Error('不支持的批量资源。');
 const sources=quizSources(files,task.goal);
 if(!sources.length)throw Error('所选资料没有可用文本。');
 const sourceRefs=task.kind==='记忆闪卡'?task.sourceRefs:undefined;
 if(sourceRefs){
  const live=ctx.current(),course=live.store.courses.find(c=>c.id===live.task.courseId);
  if(new Set(sources.map(s=>s.material)).size!==sourceRefs.length||!sourceRefs.every(ref=>{
   const asset=course?.materialAssets?.[ref.material],meta=asset?.school;
   return sources.some(s=>s.material===ref.material)&&asset?.id===ref.fileId&&live.task.versions[ref.material]===ref.fileId&&
    meta?.courseId===task.courseId&&meta.resourceId===ref.edition&&meta.revision===ref.revision&&meta.file?.fileId===ref.fileId;
  }))throw Error('课程原件版本已变更或部分资料没有可用原文，请核对原资料。');
 }
 const run=task.run??await configure(ctx);
 if(ctx.current().store.school&&(run.backend!=='queue'||!run.library))throw Error('当前任务需要平台生成队列和作品归档。');
 const plan:StudioPlan={id:task.id,courseId:task.courseId,kind:task.kind,count:batchSize(task),
  goal:task.goal,avoidQuestion:task.avoidQuestion||'',...(task.quizType?{quizType:task.quizType}:{}),sources,modelId:run.modelId,revision:run.revision,...(sourceRefs?{sourceRefs}:{})};
 const digest=await hash(studioPlanInput(plan));
 if(task.run&&run.digest!==digest)throw Error('任务配置或课程资料已变化，无法恢复本次生成。');
 if(!task.run)await updateRun(ctx,runEvent({...run,digest},'queued',0));
 if(run.backend==='queue'){
  await observeQueue(ctx,plan,!task.run);
 }else{
  await updateRun(ctx,runEvent(ctx.current().task.run!,'started',batchTitles(task).length+1));
  while(batchTitles(ctx.current().task).length<plan.count)await runStep(ctx,plan);
  await updateRun(ctx,runEvent(ctx.current().task.run!,'completed',plan.count));
 }
 const last=ctx.current();
 await ctx.commit(finishBatch(last.store,ctx.user,last.task,sources));
}
