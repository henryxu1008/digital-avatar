import type {Learning,Intervention} from '../../shared/teaching-api';
import {formatStructuredAnswer,isCalculationAnswer,validStructuredAnswer,type QuestionFace} from '../../shared/question-types';
import {QuestionAnswer} from './QuestionAnswer';
import type {Fields} from './use-journal';

type PracticeItem=Partial<QuestionFace>&{question:string};
type Result=NonNullable<Learning['quizzes'][number]['latest']>|NonNullable<NonNullable<Intervention['quiz']>['result']>;

// A historical single-choice draft stores the choice text. Keep reading it
// even when a version first imported under the previous format now has a type.
export function practiceDraft(q:PracticeItem,fields:Fields){
 const value=fields.我的作答??fields.我的选择??'';
 const item={...q,type:q.type??'单选题'};
 const invalidNumber=q.type==='计算题'&&!!value&&!isCalculationAnswer(value.trim());
 const ready=validStructuredAnswer(item,value)&&!invalidNumber;
 const submission=!ready?undefined:q.type?
  {format:2 as const,answer:value.trim()}:{selected:q.options!.indexOf(value)};
 const record=(next:string):Fields=>q.type?{我的作答:next}:{我的选择:next};
 return {item,value,invalidNumber,submission,record};
}

export function PracticeAnswer({draft,index,edit,disabled}:{
 draft:ReturnType<typeof practiceDraft>;index:number;edit:(fields:Fields)=>void;disabled:boolean;
}){
 const {item,value,invalidNumber,record}=draft;
 return <fieldset disabled={disabled}>
  <legend>{item.question}</legend>
  {item.materialText&&<p className="rt-copy">材料　{item.materialText}</p>}
  <QuestionAnswer item={item} index={index} value={value} edit={text=>edit(record(text))} practice/>
  {invalidNumber&&<small role="alert">请只填写有限数值，不要附带单位、公式或计算过程。</small>}
 </fieldset>;
}

export function PracticeSnapshot({q}:{q:PracticeItem}){
 return <>
  {q.materialText&&<p className="rt-copy">材料　{q.materialText}</p>}
  {q.options&&<ol>{q.options.map(option=><li key={option}>{option}</li>)}</ol>}
  {q.matchingLeft&&q.matchingRight&&<div className="rt-pair">
   <div>左侧项目<ul>{q.matchingLeft.map(v=><li key={v}>{v}</li>)}</ul></div>
   <div>可选匹配项<ul>{q.matchingRight.map(v=><li key={v}>{v}</li>)}</ul></div>
  </div>}
 </>;
}

export function PracticeFeedback({q,result,retest=false}:{q:PracticeItem;result:Result;retest?:boolean}){
 const structured='isCorrect' in result;
 const answer=structured?formatStructuredAnswer({...q,type:q.type??'单选题'},result.answer):q.options![result.selected];
 const expected=structured?result.expectedAnswer:q.options![result.correct];
 return <>
  <p className="rt-copy">{retest?'复测':'我的'}{structured?'作答':'选择'}　{answer}</p>
  <p className="rt-copy">{q.type==='填空题'||q.type==='计算题'?'参考答案':'正确答案'}　{expected}</p>
  {result.explanation&&<p className="rt-copy">解析　{result.explanation}</p>}
 </>;
}
