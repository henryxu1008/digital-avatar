import {formatStructuredAnswer,validStructuredAnswer,type QuestionFace} from '../shared/question-types.ts';
import type {QuizAttempt} from './course-quiz.ts';

// The original course catalog stores option indexes, unlike the immutable
// paper's text keys. Resolve them against the attempt, never the current bank.
export function quizAttemptIsCorrect(a:QuizAttempt){
 return a.isCorrect??a.selected===a.correct;
}
const choice=(items:string[],i:number)=>Number.isInteger(i)&&i>=0&&i<items.length;
function asTextKeys(a:QuizAttempt,expected:boolean){
 const options=a.type==='连线题'?a.matchingRight:a.options;
 if(!Array.isArray(options))return;
 let keys:unknown=expected?a.correctAnswers??[a.correct]:undefined;
 if(!expected){
  try{keys=JSON.parse(a.submittedAnswer??'')}catch{return}
 }
 if(!Array.isArray(keys)||!keys.every(i=>choice(options,i)))return;
 return JSON.stringify(keys.map(i=>options[i]));
}
function face(a:QuizAttempt):QuestionFace{
 return {type:a.type??'单选题',matchingLeft:a.matchingLeft,matchingRight:a.matchingRight,
  options:a.options,blankCount:a.schoolFeedback?.blankCount??a.blankAnswers?.length};
}

export function validAnswer(a:QuizAttempt){
 if(typeof a.questionId!=='string'||!a.questionId.trim())return false;
 if(a.schoolFeedback)return typeof a.isCorrect==='boolean'&&typeof a.expectedAnswer==='string'&&
  validStructuredAnswer(face(a),a.submittedAnswer??'');
 if(!a.type||a.type==='单选题'||a.type==='判断题')return Array.isArray(a.options)&&a.options.length>=2&&
  a.options.every(o=>typeof o==='string'&&!!o.trim())&&choice(a.options,a.selected)&&choice(a.options,a.correct);
 if(a.selected!==-1||typeof a.isCorrect!=='boolean'||typeof a.submittedAnswer!=='string')return false;
 if(a.type==='填空题'||a.type==='计算题')return validStructuredAnswer(face(a),a.submittedAnswer);
 if(a.type==='多选题'||a.type==='排序题'||a.type==='连线题'){
  const actual=asTextKeys(a,false),expected=asTextKeys(a,true);
  return !!actual&&!!expected&&validStructuredAnswer(face(a),actual)&&validStructuredAnswer(face(a),expected);
 }
 return false;
}

function render(a:QuizAttempt,expected:boolean){
 // Formal feedback contains the server's formatted reference, not index keys.
 if(a.schoolFeedback)return expected?a.expectedAnswer??'':formatStructuredAnswer(face(a),a.submittedAnswer??'');
 if(a.type==='多选题'||a.type==='排序题'||a.type==='连线题')
  return formatStructuredAnswer(face(a),asTextKeys(a,expected)??'');
 if(a.type==='填空题'&&a.blankAnswers?.length){
  const value=expected?JSON.stringify(a.blankAnswers.map(row=>row[0])):a.submittedAnswer;
  return formatStructuredAnswer(face(a),value??'');
 }
 const fallback=expected?a.expectedAnswer:a.submittedAnswer;
 if(a.type==='填空题'||a.type==='计算题')return fallback??'';
 return a.options[expected?a.correct:a.selected]??fallback??'';
}
export const quizAttemptAnswer=(a:QuizAttempt)=>render(a,false);
export const quizAttemptExpectedAnswer=(a:QuizAttempt)=>render(a,true);
