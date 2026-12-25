export const MIN_QUIZ_COUNT=1;
export const MAX_QUIZ_COUNT=20;
export type QuizCount=number;
export function validQuizCount(value:unknown):value is number{return typeof value==='number'&&Number.isSafeInteger(value)&&value>=MIN_QUIZ_COUNT&&value<=MAX_QUIZ_COUNT}
export function quizOutputTokens(count:number){return Math.min(16384,Math.max(2048,count*1024))}
