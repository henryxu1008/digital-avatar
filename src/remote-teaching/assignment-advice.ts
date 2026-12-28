import type {WorkDetail} from '../../shared/teaching-api.ts';
import {assignmentReviewSystem,parseAssignmentQuestion,type AssignmentAdvice,type AssignmentReviewItem} from '../../shared/assignment-review.mjs';
import {teachingQuestionTooLong} from '../../shared/teaching-limits.mjs';
import {teachingInput} from '../teaching-turn-recovery.ts';
import {teachingQuote} from '../teaching-quote.ts';
import type {CourseAIConfig} from '../course-ai-gateway.ts';

export type ItemAdvice=AssignmentAdvice['items'][number];
export const reviewPrompt=(question:string)=>({mode:'批阅' as const,prompt:question,hits:[]});
export const questionFor=(items:AssignmentReviewItem[])=>JSON.stringify({items});
export function estimate(question:string,model:CourseAIConfig){
 return teachingQuote([{role:'system',content:assignmentReviewSystem},
  {role:'user',content:teachingInput(reviewPrompt(question))}],model);
}

// Bound both input length and the number of answers sharing the output budget.
// Also fit the original masked paper so a different device can check excerpts
// from a receipt without storing a second copy of the teacher's preview.
export function reviewBatches(items:AssignmentReviewItem[],edits:Record<string,string>){
 const groups:string[]=[],skipped:string[]=[];
 let group:AssignmentReviewItem[]=[],originals:AssignmentReviewItem[]=[];
 const flush=()=>{
  if(group.length)groups.push(questionFor(group));
  group=[];originals=[];
 };
 for(const item of items){
  const edited={...item,answer:edits[item.itemId]??item.answer};
  if(!parseAssignmentQuestion(questionFor([edited]))||!parseAssignmentQuestion(questionFor([item]))){
   skipped.push(item.itemId);continue;
  }
  if(group.length===8||teachingQuestionTooLong('批阅',questionFor([...group,edited]))||
    teachingQuestionTooLong('批阅',questionFor([...originals,item])))flush();
  group.push(edited);originals.push(item);
 }
 flush();
 return {groups,skipped};
}

export function hasReviewInput(fields:Record<string,string>,index:number){
 return !!(fields['得分'+index]||fields['评语'+index]);
}

export function fillAdvice(work:WorkDetail,fields:Record<string,string>,advice:ItemAdvice){
 const index=work.items.findIndex(item=>item.id===advice.itemId)+1;
 if(!index||advice.score===null)return;
 const score='得分'+index,comment='评语'+index;
 // A score and its explanation belong together. Do not combine AI feedback
 // with a different mark, overwrite an explicit zero, or touch release flags.
 if(hasReviewInput(fields,index))return;
 return {...fields,[score]:String(advice.score),[comment]:advice.feedback};
}
