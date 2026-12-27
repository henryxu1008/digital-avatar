import type {Store,User} from './identity';
import {courseIds} from './identity';
import {quizSources} from './student-quiz-ai';
import {studioModel} from './student-studio-ai';
import {isLocalConnection,modelConnection,requestModelConnection} from './model-connection';
import {courseAIGateway,CourseGatewayError,waitForAccount} from './course-ai-gateway';
import {remoteAccountCredits,creditsChanged} from './account-credits-client';
import {spendablePoints} from './wallet-allocation';
import {quizOutputTokens} from './quiz-counts';
import {studioOutputTokens,studioSystem} from '../shared/studio-format.mjs';
import {studioItem,studioRequest,studioPlanInput,studioDigestInput,quizSystem,courseUsageUnits,
 type StudioPlan,type StudioReceipt,type StudioBatchView,type StudioStepRequest} from '../shared/studio-batch.mjs';
import type {GrsaiResult} from './grsai-client';
import type {StudioRun,StudioTask} from './studio-tasks';
import {batchTitles,batchSize,runEvent,saveStudioItem,finishBatch,setStudioRun} from './studio-batch-state';

export type BatchControl={
 user:User;signal:AbortSignal;current:()=>{store:Store;task:StudioTask};commit:(next:Store)=>Promise<void>;
 beforeSend:()=>Promise<void>;
};
type Lookup={state:'pending'|'unknown'}|{state:'complete';result:StudioReceipt};
const day=86400000;
async function hash(body:string){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
function sameWindow(startedAt:number){
 if(!Number.isSafeInteger(startedAt)||Date.now()<startedAt||Date.now()-startedAt>=day)
  throw Error('已超出生成回执保留时间，请核对积分用量，避免重复扣费。');
}
async function configure({user,signal,current}:BatchControl):Promise<StudioRun>{
 const {store,task}=current();
 const {model,local,shared,rates}=await studioModel(store,user,task.courseId,task.mode,signal);
 // Old partially completed tasks already have browser-owned items. Do not
 // ask a new server job to regenerate those positions during an upgrade.
 return {backend:local?'local':shared?.studioBatch&&!batchTitles(task).length?'queue':'gateway',
  modelId:model.id,model:model.name,revision:shared?.revision??0,...rates,digest:'',createdAt:Date.now(),events:[]};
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

async function observeQueue(ctx:BatchControl,plan:StudioPlan,fresh:boolean){
 const {signal,user,current}=ctx;
 // A tab can close after saving a failure view but before showing the
 // failed status. Only the user's retry action authorizes a server resume.
 const initial=current().task.run!;
 let op=fresh?'submit':initial.resumeRequested&&initial.failedAttempt?'resume':'read';
 for(;;){
  const {task}=current(),run=task.run!,from=batchTitles(task).length;
  let view:StudioBatchView;
  try{
   view=await courseAIGateway<StudioBatchView>('course-ai-studio-batch',{
    op,id:task.id,courseId:task.courseId,ownerId:user.id,digest:run.digest,from,
    ...(op==='submit'?{plan}:op==='resume'?{attempt:run.failedAttempt}:{})
   },signal,op==='read'?undefined:{beforeSend:ctx.beforeSend});
  }catch(e){
   // The initial POST may have been lost before admission. Once a job was
   // observed, a 404 must never turn into a new job (revocation or removal).
   if(op==='read'&&!run.queued&&task.attempts>1&&e instanceof CourseGatewayError&&e.status===404){
    sameWindow(run.createdAt);op='submit';continue;
   }
   throw e;
  }
  if(view.id!==task.id||view.digest!==run.digest||!Array.isArray(view.steps)||from+view.steps.length>plan.count||
   !Array.isArray(view.events)||view.events.length>128||!['waiting','running','failed','completed'].includes(view.state))
   throw Error('后台任务与原生成记录不匹配。');
  const observed={...run,queued:true,resumeRequested:undefined,events:view.events,
   failedAttempt:view.state==='failed'?view.attempt:undefined};
  for(const step of view.steps)await accept(ctx,plan,step,observed);
  if(!view.steps.length&&JSON.stringify(observed)!==JSON.stringify(run))await updateRun(ctx,observed);
  if(view.state==='failed')throw Error(view.error||'生成失败，请核对进度后重试。');
  if(view.state==='completed')return;
  op='read';
  await waitForAccount(1000,signal);
 }
}

function checkCost(store:Store,user:User,task:StudioTask,run:StudioRun,request:StudioStepRequest){
 const quiz=task.kind==='自测题';
 const system=quiz?quizSystem:studioSystem('记忆闪卡',1);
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

export async function runStudioBatch(ctx:BatchControl,files:Parameters<typeof quizSources>[0]){
 const {task}=ctx.current();
 if(task.kind!=='自测题'&&task.kind!=='记忆闪卡')throw Error('不支持的批量资源。');
 const sources=quizSources(files,task.goal);
 if(!sources.length)throw Error('所选资料没有可用文本。');
 const run=task.run??await configure(ctx);
 const plan:StudioPlan={id:task.id,courseId:task.courseId,kind:task.kind,count:batchSize(task),
  goal:task.goal,avoidQuestion:task.avoidQuestion||'',sources,modelId:run.modelId,revision:run.revision};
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
