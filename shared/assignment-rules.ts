import {blankRows,expectedParts,formatAnswerParts,formatExpected,formatStructuredAnswer,publicQuestion,responseParts,shuffled,validStructuredAnswer,
 type BankQuestion,type QuestionFace} from './question-types.ts';
import type {AssignmentItem,AssignmentQuestionInput,ItemGrade} from './teaching-api.ts';

export type {AssignmentItem,AssignmentQuestionInput,ItemGrade};
export type AssignmentType=AssignmentItem['type'];
export type PaperSource={
 id:string;version:number;question:string;options:string[]|null;correct:number|null;definition?:BankQuestion|null;
 explanation:string;point:string;material?:string|null;
};
export type PaperItem=Omit<AssignmentItem,'max'|'answer'|'awarded'|'comment'|'releaseAnswer'>&{
 maxUnits:number;answerKey?:string[];
};
export type PaperGrades=Record<string,{awardedUnits:number;comment:string;releaseAnswer:boolean}>;

// Store and add integer hundredths. Only convert at the API and local store boundaries.
function scoreUnits(value:number){
 const units=Math.round(value*100);
 return Number.isFinite(value)&&units>=0&&units<=10000&&units/100===value?units:undefined;
}

export const validOptions=(values:string[],limit:number)=>values.length>=2&&values.length<=limit&&
 new Set(values).size===values.length&&values.every(v=>v.trim()&&v.length<=200);

// Only the private paper snapshot stores these parts. Legacy papers may carry
// just a display string, which cannot be split back into its original fields.
const keyed=(face:QuestionFace,answerKey:string[])=>({answerKey,referenceAnswer:formatAnswerParts(face,answerKey)});

function manualItem(x:AssignmentQuestionInput,version:1|2):Pick<PaperItem,'type'|'options'|'referenceAnswer'|'answerKey'|
 'matchingLeft'|'matchingRight'|'materialText'|'blankCount'|'blankAnswers'|'tolerance'>|undefined{
 const type=x.type??'简答题',referenceAnswer=x.referenceAnswer?.trim();
 const {blankCount,blankAnswers,matchingLeft,matchingRight,materialText,tolerance}=x;
 if(version===1&&(!['单选题','多选题','判断题','填空题','简答题','其他'].includes(type)||
  blankCount!==undefined||blankAnswers||matchingLeft||matchingRight||materialText||tolerance!==undefined))return;
 if(type!=='填空题'&&(blankCount!==undefined||blankAnswers)||type!=='计算题'&&tolerance!==undefined||
  type!=='连线题'&&(matchingLeft||matchingRight)||type!=='材料分析题'&&materialText)return;
 if(version===2&&x.options&&!['单选题','多选题','排序题'].includes(type))return;
 switch(type){
  case '排序题':{
   const order=x.options?.map(s=>s.trim())??[];
   if(!validOptions(order,10))return;
   return {type,options:shuffled(order),...keyed({type},order)};
  }
  case '连线题':{
   if(!matchingLeft||!matchingRight||!validOptions(matchingLeft,10)||!validOptions(matchingRight,10)||
    matchingLeft.length!==matchingRight.length)return;
   return {type,matchingLeft,matchingRight:shuffled(matchingRight),...keyed({type,matchingLeft},matchingRight.slice())};
  }
  case '填空题':
   if(version===2&&blankCount!==undefined){
    if(!Number.isInteger(blankCount)||blankCount<1||blankCount>10||blankAnswers&&blankAnswers.length!==blankCount)return;
    return {type,blankCount,blankAnswers,...(blankAnswers?keyed({type},blankAnswers.map(row=>row[0])):{referenceAnswer})};
   }
   if(blankAnswers)return;
   return {type,referenceAnswer};
  case '单选题':case '多选题':{
   const rows=(x.options??[]).map(s=>s.trim());
   // The original editor allowed unused rows in a saved choice draft.
   const options=version===1?rows.filter(Boolean):rows;
   if(!validOptions(options,version===2?6:20))return;
   return {type,options,referenceAnswer};
  }
  case '判断题':return {type,options:['正确','错误'],referenceAnswer};
  case '材料分析题':
   if(x.material&&!materialText)return;
   return {type,materialText,referenceAnswer};
  case '计算题':return {type,tolerance,referenceAnswer};
  case '简答题':case '论述题':case '案例分析题':case '其他':return {type,referenceAnswer};
 }
}

export function buildPaper(
 questions:AssignmentQuestionInput[],materials:string[],
 resolve:(id:string,version:number)=>PaperSource|undefined,nextId:()=>string,paperVersion:1|2=1,
 // The local editor can combine a structured bank with classic manual rows.
 manualVersion:1|2=paperVersion,
):PaperItem[]|undefined{
 if(!Array.isArray(questions)||!questions.length)return;
 const items:PaperItem[]=[];
 let total=0;
 for(const x of questions){
  const maxUnits=scoreUnits(x.max);
  if(!maxUnits||(x.referenceAnswer?.length||0)>6000||(x.explanation?.length||0)>2000)return;
  if(x.material&&!materials.includes(x.material))return;
  const source=x.sourceQuestion;
  const q=source&&resolve(source.id,source.version);
  if(source&&(!q||source.id!==q.id||source.version!==q.version))return;
  if(q?.material&&!materials.includes(q.material))return;
  const bank=q?.definition;
  if(bank&&(!bank.enabled||!bank.assignmentEnabled||paperVersion!==2))return;
  const question=q?q.question:x.question.trim();
  if(!question.trim()||question.length>6000)return;
  const base={id:nextId(),question,maxUnits,point:q?.point,sourceQuestion:q?{id:q.id,version:q.version}:undefined,
   explanation:q?q.explanation:x.explanation?.trim(),material:q?q.material??undefined:x.material};
  if(bank){
   // Never merge browser overrides into a bank snapshot. The answer, all
   // acceptable aliases and the displayed columns refer to this revision.
   const parts=expectedParts(bank);
   items.push({...base,...publicQuestion(bank),...(parts?keyed(bank,parts):{referenceAnswer:formatExpected(bank)}),
    ...(bank.type==='填空题'?{blankAnswers:blankRows(bank)}:{}),...(bank.tolerance!==undefined?{tolerance:bank.tolerance}:{})});
  }else if(q){
   if(!q.options||q.correct===null||!Number.isInteger(q.correct)||!q.options[q.correct]||
    !validOptions(q.options,20))return;
   items.push({...base,type:'单选题',options:q.options.slice(),referenceAnswer:q.options[q.correct]});
  }else{
   const manual=manualItem(x,manualVersion);
   if(!manual)return;
   items.push({...base,...manual});
  }
  total+=maxUnits;
 }
 return total===10000?items:undefined;
}

export function studentAssignmentItem(item:AssignmentItem,published:boolean):AssignmentItem{
 // A new private field must never become public by object spread.
 const visible:AssignmentItem={id:item.id,question:item.question,type:item.type,max:item.max};
 for(const key of ['options','matchingLeft','matchingRight','materialText','blankCount','point','material','sourceQuestion','answer'] as const){
  if(item[key]!==undefined)Object.assign(visible,{[key]:item[key]});
 }
 if(!published)return visible;
 return {...visible,awarded:item.awarded,comment:item.comment,...(item.releaseAnswer?
  {referenceAnswer:item.referenceAnswer,explanation:item.explanation,releaseAnswer:true}:{})};
}

export function projectAssignmentItems(
 items:PaperItem[],answers:Record<string,string>|null|undefined,grades:PaperGrades|null|undefined,
 published:boolean,isStudent:boolean,
):AssignmentItem[]{
 return items.map(({maxUnits,answerKey,...item})=>{
  const grade=grades?.[item.id];
  const result:AssignmentItem={...item,max:maxUnits/100,
   ...(answerKey?{referenceAnswer:formatAnswerParts(item,answerKey)}:{}),
   ...(answers?{answer:answers[item.id]}:{}),
   ...(grade?{awarded:grade.awardedUnits/100,comment:grade.comment,releaseAnswer:grade.releaseAnswer}:{})};
  return isStudent?studentAssignmentItem(result,published):result;
 });
}

export const multiAnswer=responseParts;
type AnswerItem=QuestionFace&{id:string};
export function validItemAnswer(q:AnswerItem,value?:string){
 return validStructuredAnswer(q,value??'');
}
export function formatItemAnswer(q:AnswerItem,value?:string){
 return formatStructuredAnswer(q,value??'');
}
export function validateAnswers(items:AnswerItem[],answers:Record<string,string>,paperVersion=1):Record<string,string>|undefined{
 if(!items.length||Object.keys(answers).length!==items.length)return;
 const result:Record<string,string>={};
 for(const q of items){
  if(!Object.hasOwn(answers,q.id)||!validItemAnswer(q,answers[q.id]))return;
  const value=answers[q.id].trim();
  if(paperVersion===2&&q.type==='多选题'){
   const chosen=new Set(responseParts(value));
   result[q.id]=JSON.stringify(q.options!.filter(v=>chosen.has(v)));
  }else result[q.id]=value;
 }
 return result;
}

export function gradePaper(
 items:(Pick<PaperItem,'id'|'maxUnits'>|Pick<AssignmentItem,'id'|'max'>)[],
 grades:Record<string,ItemGrade>,comment:string,
){
 if(!items.length||Object.keys(grades).length!==items.length||comment.length>3000)return;
 const normalized:PaperGrades={};
 let score=0;
 for(const q of items){
  const g=grades[q.id];
  if(!Object.hasOwn(grades,q.id)||!g||typeof g.comment!=='string'||g.comment.length>2000||
   typeof g.releaseAnswer!=='boolean')return;
  const max='maxUnits' in q?q.maxUnits:scoreUnits(q.max);
  const awardedUnits=scoreUnits(g.awarded);
  if(!max||awardedUnits===undefined||awardedUnits>max||(awardedUnits<max&&!g.comment.trim()))return;
  normalized[q.id]={awardedUnits,comment:g.comment.trim(),releaseAnswer:g.releaseAnswer};
  score+=awardedUnits;
 }
 return {grades:normalized,scoreUnits:score,comment:comment.trim()};
}
