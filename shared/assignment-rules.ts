import type {AssignmentItem,AssignmentQuestionInput,ItemGrade} from './teaching-api.ts';

export type {AssignmentItem,AssignmentQuestionInput,ItemGrade};
export type AssignmentType=AssignmentItem['type'];
export type QuestionSource={
 id:string;version:number;question:string;options:string[];correct:number;
 explanation:string;point:string;material?:string|null;
};
export type PaperItem=Omit<AssignmentItem,'max'|'answer'|'awarded'|'comment'|'releaseAnswer'>&{maxUnits:number};
export type PaperGrades=Record<string,{awardedUnits:number;comment:string;releaseAnswer:boolean}>;

// Store and add integer hundredths. Only convert at the API and local store boundaries.
function scoreUnits(value:number){
 const units=Math.round(value*100);
 return Number.isFinite(value)&&units>=0&&units<=10000&&units/100===value?units:undefined;
}

export function buildPaper(
 questions:AssignmentQuestionInput[],materials:string[],
 resolve:(id:string,version:number)=>QuestionSource|undefined,nextId:()=>string,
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
  const question=q?q.question:x.question.trim();
  if(!question.trim()||question.length>6000)return;
  const type=q?'单选题':x.type??'简答题';
  if(!['单选题','多选题','判断题','填空题','简答题','其他'].includes(type))return;
  const options=q?q.options.slice():type==='判断题'?['正确','错误']:
   type==='单选题'||type==='多选题'?(x.options||[]).map(o=>o.trim()).filter(Boolean):undefined;
  if(options&&(options.length<2||options.length>20||new Set(options).size!==options.length||
   options.some(o=>!o.trim()||o.length>200)))return;
  if(q&&(!Number.isInteger(q.correct)||!q.options[q.correct]))return;
  // A bank question always takes its text, choices and key from the authorized version.
  items.push({id:nextId(),question,type,maxUnits,options,
   referenceAnswer:q?q.options[q.correct]:x.referenceAnswer?.trim(),
   explanation:q?q.explanation:x.explanation?.trim(),material:q?q.material??undefined:x.material,
   point:q?.point,sourceQuestion:q?{id:q.id,version:q.version}:undefined});
  total+=maxUnits;
 }
 return total===10000?items:undefined;
}

export function studentAssignmentItem(item:AssignmentItem,published:boolean):AssignmentItem{
 const {referenceAnswer,explanation,awarded,comment,releaseAnswer,...visible}=item;
 if(!published)return visible;
 return {...visible,awarded,comment,...(releaseAnswer?{referenceAnswer,explanation,releaseAnswer:true}:{})};
}

export function projectAssignmentItems(
 items:PaperItem[],answers:Record<string,string>|null|undefined,grades:PaperGrades|null|undefined,
 published:boolean,isStudent:boolean,
):AssignmentItem[]{
 return items.map(({maxUnits,...item})=>{
  const grade=grades?.[item.id];
  const result:AssignmentItem={...item,max:maxUnits/100,
   ...(answers?{answer:answers[item.id]}:{}),
   ...(grade?{awarded:grade.awardedUnits/100,comment:grade.comment,releaseAnswer:grade.releaseAnswer}:{})};
  return isStudent?studentAssignmentItem(result,published):result;
 });
}

export function multiAnswer(value?:string):string[]{
 try{
  const answers=JSON.parse(value||'[]');
  return Array.isArray(answers)&&answers.every(x=>typeof x==='string')?answers:[];
 }catch{return []}
}
type AnswerItem=Pick<AssignmentItem,'id'|'type'|'options'>;
export function validItemAnswer(q:AnswerItem,value?:string){
 if(typeof value!=='string'||!value.trim()||value.length>6000)return false;
 if(q.type==='多选题'){
  const chosen=multiAnswer(value);
  return !!q.options&&chosen.length>0&&new Set(chosen).size===chosen.length&&chosen.every(x=>q.options!.includes(x));
 }
 return !q.options||q.options.includes(value);
}
export function formatItemAnswer(q:AnswerItem,value?:string){
 return q.type==='多选题'?multiAnswer(value).join('、'):value||'';
}
export function validateAnswers(items:AnswerItem[],answers:Record<string,string>):Record<string,string>|undefined{
 if(!items.length||Object.keys(answers).length!==items.length)return;
 const result:Record<string,string>={};
 for(const q of items){
  if(!Object.hasOwn(answers,q.id)||!validItemAnswer(q,answers[q.id]))return;
  result[q.id]=answers[q.id].trim();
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
