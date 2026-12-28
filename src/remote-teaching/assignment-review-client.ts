import {parseAssignmentAdvice,parseAssignmentQuestion,type AssignmentReviewItem} from '../../shared/assignment-review.mjs';
import {reviewRequestSchema,reviewRequestsSchema,type ReviewRequest} from '../../shared/assignment-requests.ts';
import type {Me,WorkDetail} from '../../shared/teaching-api.ts';
import type {CourseAIConfig} from '../course-ai-gateway';
import {teachingInput,teachingReceiptQuery} from '../teaching-turn-recovery';
import {questionFor,reviewPrompt} from './assignment-advice';
import {actorKey,request} from './client';
import {generateReview,lookupReview,verifiedAdvice} from './review-gateway';

type Paper={me:Me;work:WorkDetail;items:AssignmentReviewItem[]};
const path=(work:WorkDetail)=>'/works/'+work.id+'/review-requests';
const target=(work:WorkDetail)=>({assignmentId:work.assignmentId,expectedRevision:work.revision});
const scope=({me,work}:Paper,{modelId,revision,id}:ReviewRequest)=>({
 id,modelId,revision,courseId:work.courseId,teachingActor:actorKey(me),
 assignment:{workId:work.id,...target(work)},
});
const sameItems=(items:AssignmentReviewItem[],record:ReviewRequest)=>
 items.length===record.itemIds.length&&items.every((item,i)=>item.itemId===record.itemIds[i]);

export const listReviews=({me,work}:Paper,signal:AbortSignal)=>request(path(work),reviewRequestsSchema,me,signal);

export async function registerReview({me,work}:Paper,model:CourseAIConfig,question:string,signal:AbortSignal,previous?:ReviewRequest,replace=false){
 const id=crypto.randomUUID();
 const {courseId}=work,{modelId,revision}=model;
 const {digest}=await teachingReceiptQuery({id,modelId,revision,courseId,...reviewPrompt(question)});
 const input=parseAssignmentQuestion(question);
 if(!input||previous&&(digest!==previous.digest||!sameItems(input.items,previous)))
  throw Error('预览、题目或模型已变化，无法复用原请求。请核对原记录。');
 signal.throwIfAborted();
 const body={...target(work),question,courseId,modelId,revision,replaceId:replace?previous?.id:undefined};
 const record=await request(path(work),reviewRequestSchema,me,signal,{id,command:{kind:'reviewRequest',body}});
 if(record.digest!==digest||record.modelId!==modelId||record.revision!==revision||!sameItems(input.items,record))
  throw Error('登记记录与预览不一致，请刷新核对。');
 return {record,fresh:record.id===id};
}

export async function readReview(paper:Paper,record:ReviewRequest,signal:AbortSignal){
 // The server verifies the registered digest, current roster and paper before
 // returning advice. Checking a receipt never resends any student text.
 const items=paper.items.filter(item=>record.itemIds.includes(item.itemId));
 if(!sameItems(items,record))throw Error('批阅题目与原记录不一致，请刷新核对。');
 const result=await lookupReview({...scope(paper,record),digest:record.digest},signal);
 signal.throwIfAborted();
 if(result.state==='unknown'||result.state==='pending')return {state:result.state};
 if(result.state!=='complete')throw Error('回执状态异常，请核对积分用量。');
 return {state:'complete' as const,...verifiedAdvice(result.result,record.digest,questionFor(items),parseAssignmentAdvice)};
}

export async function sendReview(paper:Paper,record:ReviewRequest,question:string,signal:AbortSignal){
 const result=await generateReview({...scope(paper,record),input:teachingInput(reviewPrompt(question))},signal);
 signal.throwIfAborted();
 return {state:'complete' as const,...verifiedAdvice(result,record.digest,question,parseAssignmentAdvice)};
}
export type ReviewResult=Awaited<ReturnType<typeof readReview>>;
