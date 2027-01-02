import equal from 'fast-deep-equal';
import {verifyDocumentStep,documentPlanIssue,isDocumentPlan,isCardDeckPlan,hasStudioSourceRefs,cardDeckOutput,studioDigestInput,studioMaterials,studioPlanInput,
 studioRequest,studioItem,studioBatchOutput,type StudioCard,type StudioRecord} from '../shared/studio-batch.mjs';
import {matchesTokenReceipt} from '../shared/token-points.mjs';
import {validModelPointRates} from './model-point-rates.ts';

export async function studioHash(body:string){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

async function checkDocumentRecord({plan,context,steps,artifact}:StudioRecord){
 if(!isDocumentPlan(plan)||!Number.isSafeInteger(plan.modelId)||plan.modelId<1||
  !Number.isSafeInteger(plan.revision)||plan.revision<1||
  context&&(context.mode!==plan.document.mode||context.difficulty!==plan.document.difficulty||
   typeof context.batchId!=='string'||!context.batchId))
  throw Error('云端生成记录与原任务不匹配。');
 if(!steps.length)return;
 // A worker may already have saved the receipt when the final artifact
 // transaction is still pending. Verify that receipt on every import.
 const prior:string[]=[];
 for(const step of steps){
  if(!step||step.digest!==await studioHash(studioDigestInput(studioRequest(plan,prior)))||
   typeof step.model!=='string'||!step.model.trim()||
   ![step.inputTokens,step.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||
   !step.inputTokens&&!step.outputTokens||!validModelPointRates(step)||
   !matchesTokenReceipt(step,step.inputTokens,step.outputTokens,step.points))
   throw Error('生成回执与原任务不匹配，请核对积分用量。');
  const part=verifyDocumentStep(plan,prior,step.text);
  // JSONB preserves array positions, but can reorder every object's keys.
  if(part.issue||(artifact&&part.output&&!equal(part.output,artifact.output)))
   throw Error('云端学习产物不完整，请稍后重新找回。');
  prior.push(step.text);
 }
}

async function checkCardDeckRecord({plan,context,steps,artifact}:StudioRecord){
 if(!isCardDeckPlan(plan)||plan.count!==1||!Array.isArray(plan.sourceRefs)||!plan.sourceRefs.length||
  new Set(plan.sourceRefs.map(r=>r.material)).size!==plan.sourceRefs.length||
  studioMaterials(plan).length!==plan.sourceRefs.length||!plan.sourceRefs.every(r=>studioMaterials(plan).includes(r.material)&&
    typeof r.edition==='string'&&!!r.edition&&typeof r.fileId==='string'&&!!r.fileId&&Number.isSafeInteger(r.revision)&&r.revision>0)||
  !['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺'].includes(plan.deckMode)||context&&context.mode!==plan.deckMode)
  throw Error('云端课程原件版本与原任务不匹配。');
 if(!steps.length)return;
 const step=steps[0];
 if(step.digest!==await studioHash(studioDigestInput(studioRequest(plan,[])))||
  typeof step.model!=='string'||!step.model.trim()||
  ![step.inputTokens,step.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||
  !step.inputTokens&&!step.outputTokens||!validModelPointRates(step)||
  !matchesTokenReceipt(step,step.inputTokens,step.outputTokens,step.points))
  throw Error('生成回执与原任务不匹配，请核对积分用量。');
 const output=cardDeckOutput(plan,step.text);
 if(!output||artifact&&!equal(output,artifact.output))throw Error('云端学习产物不完整，请稍后重新找回。');
}

async function checkPinnedFlashcards({plan,steps,artifact}:StudioRecord){
 if(plan.kind!=='记忆闪卡'||plan.deckMode!==undefined||!Array.isArray(plan.sourceRefs)||!plan.sourceRefs.length||
  new Set(plan.sourceRefs.map(r=>r.material)).size!==plan.sourceRefs.length||studioMaterials(plan).length!==plan.sourceRefs.length||
  !plan.sourceRefs.every(r=>studioMaterials(plan).includes(r.material)&&typeof r.edition==='string'&&!!r.edition&&
   typeof r.fileId==='string'&&!!r.fileId&&Number.isSafeInteger(r.revision)&&r.revision>0))throw Error('云端闪卡原件版本与原任务不匹配。');
 const titles:string[]=[],cards:StudioCard[]=[];
 for(const step of steps){
  const request=studioRequest(plan,titles),card=studioItem(JSON.parse(request.input),step.text);
  if(!card||!('heading' in card)||step.digest!==await studioHash(studioDigestInput(request))||!validModelPointRates(step)||
   typeof step.model!=='string'||!step.model.trim()||![step.inputTokens,step.outputTokens].every(n=>Number.isSafeInteger(n)&&n>=0)||
   !step.inputTokens&&!step.outputTokens||!matchesTokenReceipt(step,step.inputTokens,step.outputTokens,step.points))
   throw Error('生成回执与原任务不匹配，请核对积分用量。');
  cards.push(step.review?{...card,review:step.review} as StudioCard:card);titles.push(card.heading);
 }
 if(artifact&&!equal(studioBatchOutput(plan,cards),artifact.output))throw Error('云端闪卡与原生成回执不匹配。');
}

// Verify the authenticated snapshot before changing any local records. Neither
// the server's source plan nor the original receipts are kept in this device.
export async function checkStudioRecord(record:StudioRecord,id:string,courseId:number){
 const {plan,steps,artifact,state}=record;
 if(!plan||plan.id!==id||record.id!==id||plan.courseId!==courseId||
  (isDocumentPlan(plan)?documentPlanIssue(plan):plan.document!==undefined||!isCardDeckPlan(plan)&&!['自测题','记忆闪卡'].includes(plan.kind))||
  !Number.isSafeInteger(plan.count)||plan.count<1||plan.count>20||
  !Array.isArray(steps)||steps.length>plan.count||!Array.isArray(record.events)||record.events.length>128||
  !['waiting','running','completed','failed'].includes(state)||!Array.isArray(plan.sources)||!plan.sources.length||
  record.digest!==await studioHash(studioPlanInput(plan)))throw Error('云端生成记录与原任务不匹配。');
 if(state==='completed'){
  if(!artifact||artifact.id!==id||artifact.output?.kind!==plan.kind||steps.length!==plan.count)
   throw Error('云端学习产物不完整，请稍后重新找回。');
 }else if(artifact)throw Error('任务尚未完成，无法读取学习产物。');
 if(isDocumentPlan(plan))await checkDocumentRecord(record);
 else if(isCardDeckPlan(plan))await checkCardDeckRecord(record);
 else if(hasStudioSourceRefs(plan))await checkPinnedFlashcards(record);
 else if(artifact){
  const {output}=artifact,items=plan.kind==='自测题'?output.quiz:output.cards;
  const materials=new Set(studioMaterials(plan));
  if(!output.cards?.length||items?.length!==plan.count||
   ![...output.cards,...items].every(item=>materials.has(item.source)))
   throw Error('云端学习产物不完整，请稍后重新找回。');
 }
 return record;
}
