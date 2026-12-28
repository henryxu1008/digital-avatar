import {formatItemAnswer,type AssignmentItem} from './assignment-rules.ts';

// The model can label text as out of scope or unreliable. Discard that
// text before it can reappear as a trusted answer in a later conversation.
export function courseAnswerFallback(basis:unknown,insufficient:boolean){
 if(basis==='out')return '我只能协助当前课程相关的学习问题，请围绕本课程提问。';
 if(insufficient)return '暂时无法可靠回答这个课程问题，请补充具体知识点或联系教师。';
}

export const homeworkGuidance='这是作业辅导，只围绕 payload.homework 选中的这一题回答，不要混入同份作业的其他题。按题型调整方法：选择题先引导辨析、不要一开始报选项；填空题提示相关概念；计算题逐步检查公式和计算；简答题先梳理要点；材料分析题先找材料证据；论述题先搭结构。优先给一个下一步提示，等待学生回应后继续；学生明确要求检查作答时，依据题目要求指出正确处与待改进处。资料不足时坦诚说明，不编造课程依据。不要输出未提供的标准答案。';

export type StudentHomeworkContext={title:string;kind:string;questionNumber:number;questionCount:number;questionType:string;question:string;points:number;options?:string[];matchingLeft?:string[];matchingRight?:string[];materialText?:string;blankCount?:number;studentAnswer?:string};

// Project only the selected question's public face. An assignment item can
// contain a released answer, explanations and grading notes after publication.
export function projectHomework(work:{title:string;kind?:string;items:AssignmentItem[]},index:number,answer?:string):StudentHomeworkContext|undefined{
 const items=work.items,item=items[index];
 if(!item)return;
 const {type,question,max,options,matchingLeft,matchingRight,blankCount,materialText}=item;
 const studentAnswer=answer?.trim()?formatItemAnswer(item,answer):undefined;
 return {title:work.title,kind:work.kind||'作业',questionNumber:index+1,questionCount:items.length,
  questionType:type,question,points:max,options,matchingLeft,matchingRight,blankCount,materialText,studentAnswer};
}
