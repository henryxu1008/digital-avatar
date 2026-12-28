import type {PoolClient} from 'pg';
import {
 bankQuestionSchema,blankRows,formatExpected,isCalculationAnswer,publicQuestion,quizIsAutoGradable,
 responseParts,validStructuredAnswer,type BankQuestion
} from '../../shared/question-types.ts';
import {fail} from './context.ts';

// Reuse the published face and answer vocabulary from the frozen assignment.
// The stored definition also contains keys and aliases, so never spread it.
export function practiceFace(q:BankQuestion){
 if(!quizIsAutoGradable(q.type))fail(409,'此题暂不支持自动判定。');
 return {...publicQuestion(q),type:q.type};
}

// Ignore spacing, case and sentence punctuation as in the upstream quiz,
// without collapsing decimal points or distinct punctuation-only answers.
function normalize(value:string){
 const input=value.normalize('NFKC').trim().toLowerCase();
 return input.replace(/\s+/gu,'').replace(/[。；;、!?！？：:]+|(?<!\d)[,.]|[,.](?!\d)/gu,'')||input;
}

export async function gradePractice(client:PoolClient,source:BankQuestion,submitted:string){
 const parsed=bankQuestionSchema.safeParse(source);
 if(!parsed.success||!parsed.data.enabled||!parsed.data.selfTestEnabled)fail(409,'自测题暂不能判定，请联系教师核对。');
 const q=parsed.data,face=practiceFace(q);
 if(!validStructuredAnswer(face,submitted))fail(400,'请按题目要求完整作答。');
 const expectedAnswer=formatExpected(q);
 let answer=submitted,isCorrect:boolean;
 switch(face.type){
  case '单选题':case '判断题':
   isCorrect=answer===expectedAnswer;
   break;
  case '多选题':case '排序题':case '连线题':{
   const values=responseParts(answer),keys=q.correctAnswers!,choices=q.matchingRight??q.options!;
   if(face.type==='多选题'){
    const selected=new Set(values);
    answer=JSON.stringify(choices.filter(choice=>selected.has(choice)));
    isCorrect=selected.size===keys.length&&keys.every(i=>selected.has(choices[i]));
   }else isCorrect=keys.every((key,i)=>values[i]===choices[key]);
   break;
  }
  case '填空题':{
   const values=responseParts(answer).map(normalize);
   isCorrect=blankRows(q).every((aliases,i)=>aliases.some(alias=>normalize(alias)===values[i]));
   break;
  }
  case '计算题':{
   answer=submitted.trim();
   if(!isCalculationAnswer(answer))fail(400,'请提交有效的有限数值。');
   // Use decimal arithmetic for boundary cases such as 0.3 - 0.2 <= 0.1.
   // Never normalize numbers as free text or round an input through JS Number.
   const {rows}=await client.query<{ok:boolean}>(
    'SELECT abs($1::numeric-$2::numeric)<=$3::numeric AS ok',[answer,expectedAnswer,q.tolerance??0]);
   isCorrect=rows[0].ok;
  }
 }
 return {answer,expectedAnswer,isCorrect};
}
