import {bankQuestionSchema,quizIsAutoGradable,type BankQuestion} from './question-types.ts';

// The old browser bank used enabled as a master switch. Missing per-use
// flags meant both uses for an objective question. School snapshots have
// a different legacy contract and must never be guessed from the shape.
type Usage={enabled:boolean;type?:string;selfTestEnabled?:boolean;assignmentEnabled?:boolean};
export function upstreamPracticeEnabled(q:Usage){
 return q.enabled&&quizIsAutoGradable(q.type??'单选题')&&q.selfTestEnabled!==false;
}
export function upstreamAssignmentEnabled(q:Usage){
 return q.enabled&&q.assignmentEnabled!==false;
}

export function normalizeUpstreamQuestion(input:unknown):BankQuestion{
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('上游题目格式无效。');
 const {courseId,courseGroupId,...q}=input as Record<string,unknown>;
 if(q.type===undefined)q.type='单选题';
 if(q.assignmentEnabled===undefined)q.assignmentEnabled=true;
 if(q.selfTestEnabled===undefined)q.selfTestEnabled=quizIsAutoGradable(String(q.type));
 // Earlier multiple-choice questions could carry just the first correct index.
 if(q.type==='多选题'&&q.correctAnswers===undefined&&Number.isInteger(q.correct))q.correctAnswers=[q.correct];
 const parsed=bankQuestionSchema.safeParse(q);
 if(!parsed.success)throw Error(q.type==='计算题'?'计算题须提供单独的数值参考答案，请先拆分评分说明。':
  '上游题型、用途、选项或答案格式无效，请核对原题。');
 return parsed.data;
}
