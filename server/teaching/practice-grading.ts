import type {PoolClient} from 'pg';
import {
 bankQuestionSchema,formatExpected,gradeStructuredAnswer,isCalculationAnswer,publicQuestion,quizIsAutoGradable,
 type BankQuestion
} from '../../shared/question-types.ts';
import {fail} from './context.ts';

// Reuse the published face and answer vocabulary from the frozen assignment.
// The stored definition also contains keys and aliases, so never spread it.
export function practiceFace(q:BankQuestion){
 if(!quizIsAutoGradable(q.type))fail(409,'此题暂不支持自动判定。');
 return {...publicQuestion(q),type:q.type};
}

export async function gradePractice(client:PoolClient,source:BankQuestion,submitted:string){
 const parsed=bankQuestionSchema.safeParse(source);
 if(!parsed.success||!parsed.data.enabled||!parsed.data.selfTestEnabled)fail(409,'自测题暂不能判定，请联系教师核对。');
 const q=parsed.data;
 if(q.type!=='计算题'){
  const result=gradeStructuredAnswer(q,submitted);
  if(!result)fail(400,'请按题目要求完整作答。');
  return result;
 }
 if(typeof submitted!=='string'||submitted.length>6000||!isCalculationAnswer(submitted))fail(400,'请提交有效的有限数值。');
 const expectedAnswer=formatExpected(q),answer=submitted.trim();
 // Use decimal arithmetic for boundary cases such as 0.3 - 0.2 <= 0.1.
 // Never normalize numbers as free text or round an input through JS Number.
 const {rows}=await client.query<{ok:boolean}>(
  'SELECT abs($1::numeric-$2::numeric)<=$3::numeric AS ok',[answer,expectedAnswer,q.tolerance??0]);
 return {answer,expectedAnswer,isCorrect:rows[0].ok};
}
