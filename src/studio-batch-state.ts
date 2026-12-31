import {prependLedger} from './ledger-index.ts';
import {matchesTokenReceipt} from '../shared/token-points.mjs';
import type {Store,User} from './identity.ts';
import {nextLedgerId,roundPoints} from './identity.ts';
import {debitParts} from './wallet-allocation.ts';
import {validModelPointRates} from './model-point-pricing.ts';
import {isOutlineKind} from './studio-outline.ts';
import {studioTasksFor,completeStudioTask,type StudioRun,type StudioTask} from './studio-tasks.ts';
import {studioBatchOutput,courseUsageUnits,isCardDeckPlan,type StudioEvent,type StudioCard,type StudioQuestion,type StudioSource} from '../shared/studio-batch.mjs';

export function batchTitles(task:StudioTask){
 return task.kind==='自测题'?(task.partialQuiz||[]).map(q=>q.question):(task.partialCards||[]).map(c=>c.heading);
}
// A document is committed atomically. Its nodes and slides are not checkpoints.
export const savedCount=(task:StudioTask)=>task.run?.restored?.saved??
 (isOutlineKind(task.kind)||isCardDeckPlan(task)?Number(task.status==='已完成'):batchTitles(task).length);
export const batchSize=(task:StudioTask)=>isOutlineKind(task.kind)||isCardDeckPlan(task)?1:task.kind==='自测题'?task.quizCount||5:task.cardCount||6;
export function runEvent(run:StudioRun,type:StudioEvent['type'],step:number):StudioRun{
 return {...run,events:[...run.events.slice(-127),{type,step,at:Date.now()}]};
}

// Read the latest authorized task for every commit. A reply may arrive after
// another tab saved it, the account changed, or a source was withdrawn.
export function runningTask(s:Store,u:User,id:string,attempt:number){
 const task=studioTasksFor(s,u).find(t=>t.id===id);
 if(!task||task.status!=='生成中'||task.attempts!==attempt)throw Error('生成任务、课程或资料已变化，请刷新后核对。');
 return task;
}
export function setStudioRun(s:Store,u:User,task:StudioTask,run:StudioRun):Store{
 const p=s.personal[u.id];
 if(runningTask(s,u,task.id,task.attempts)!==task)throw Error('生成记录已变化，请刷新后核对。');
 return {...s,personal:{...s.personal,[u.id]:{...p,studioTasks:p.studioTasks!.map(t=>t===task?{...task,run}:t)}}};
}

type Usage={model:string;inputTokens:number;outputTokens:number;points?:number;inputRate?:string;outputRate?:string};
export function saveStudioItem(s:Store,u:User,task:StudioTask,stepId:string,item:StudioQuestion|StudioCard,
 usage:Usage,run:StudioRun,remoteBalance:boolean):Store{
 const current=runningTask(s,u,task.id,task.attempts),titles=batchTitles(current);
 const usageId='studio:'+u.id+':'+stepId;
 if((task.kind!=='自测题'&&task.kind!=='记忆闪卡')||current!==task||!task.run||run.digest!==task.run.digest||run.modelId!==task.run.modelId||run.model!==task.run.model||
  run.inputRate!==task.run.inputRate||run.outputRate!==task.run.outputRate||
  run.backend!==task.run.backend||run.revision!==task.run.revision||titles.length>=batchSize(task)||
  stepId!==task.id+'-step-'+(titles.length+1)||task.run.pending&&task.run.pending.id!==stepId||
  (s.tokenUsage||[]).some(entry=>entry.id===usageId)||!task.materials.includes(item.source)||
  ('question' in item)!==(task.kind==='自测题'))throw Error('生成步骤与当前进度不一致，请核对生成记录。');
 const {inputTokens,outputTokens}=usage,{inputRate,outputRate,modelId,model}=run;
 if(!validModelPointRates(run)||model!==usage.model||![inputTokens,outputTokens].every(v=>Number.isSafeInteger(v)&&v>=0)||
  inputTokens+outputTokens===0)throw Error('模型或用量与生成记录不匹配。');
 if(run.backend!=='local'&&(usage.points===undefined||!matchesTokenReceipt(run,inputTokens,outputTokens,usage.points)||
  Number(usage.inputRate)!==Number(inputRate)||Number(usage.outputRate)!==Number(outputRate)))
  throw Error('结算回执与生成时的费率不一致，请核对积分用量。');
 const points=run.backend==='local'?courseUsageUnits(run,inputTokens,outputTokens)/10000:usage.points!;
 const p=s.personal[u.id],time=remoteBalance?Date.now():nextLedgerId(p.ledger);
 let personal=p;
 // Production balances are loaded from the wallet. The snapshot can arrive
 // before the answer, so applying the server's debit locally would double it.
 if(!remoteBalance){
  const parts=debitParts(p.ledger,points);
  if(!parts||p.points<points)throw Error('个人积分不足以保存本次生成，请核对用量。');
  personal={...p,points:roundPoints(p.points-points),ledger:prependLedger(p.ledger,{id:time,amount:-points,
   reason:'AI '+task.kind+'分批生成 · '+task.courseName,courseId:task.courseId,walletParts:parts})};
 }
 const partial='question' in item?{partialQuiz:[...(task.partialQuiz||[]),item]}:{partialCards:[...(task.partialCards||[]),item]};
 const updated={...task,...partial,run:{...run,pending:undefined}};
 return {...s,tokenUsage:[{id:usageId,userId:u.id,modelId,modelName:model,scene:task.mode,inputTokens,outputTokens,
  inputRate,outputRate,points,time:new Date(time).toISOString(),account:'个人'},...(s.tokenUsage||[])],
  personal:{...s.personal,[u.id]:{...personal,studioTasks:p.studioTasks!.map(t=>t===task?updated:t)}}};
}

export function finishBatch(s:Store,u:User,task:StudioTask,sources:StudioSource[]){
 if(!task.run||runningTask(s,u,task.id,task.attempts)!==task||task.run.pending||
  batchTitles(task).length!==batchSize(task))throw Error('生成数量尚未达到目标，请核对进度。');
 const {kind,goal}=task;
 if(kind!=='自测题'&&kind!=='记忆闪卡')throw Error('不支持的批量资源。');
 const output=studioBatchOutput({kind,goal,sources},kind==='自测题'?task.partialQuiz!:task.partialCards!);
 const next=completeStudioTask(s,u,task.id,output);
 if(next===s)throw Error('学习产物未保存，请核对课程和资料授权。');
 return next;
}
