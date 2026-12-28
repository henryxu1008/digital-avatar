import {z} from 'zod';

// Course quiz vocabulary and answer semantics from upstream course-quiz.ts.
// The presentation is versioned. Choices use their unique immutable text as
// keys, just like existing submitted assignments, never the live bank index.
export const quizTypes=['单选题','多选题','判断题','填空题','简答题','论述题','案例分析题','排序题','连线题','计算题','材料分析题'] as const;
export const assignmentTypes=[...quizTypes,'其他'] as const;
export const practiceTypes=['单选题','多选题','判断题','填空题','排序题','连线题','计算题'] as const;
export function quizIsAutoGradable(type:string):type is typeof practiceTypes[number]{
 return practiceTypes.some(t=>t===type);
}
export function isCalculationAnswer(value:string){
 const input=value.trim();
 const match=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e([+-]?\d+))?$/i.exec(input);
 return input.length<=1000&&!!match&&Math.abs(Number(match[1]??0))<=10000&&Number.isFinite(Number(input));
}
const safe=z.string().refine(s=>!/[\u0000\ud800-\udfff]/u.test(s));
const label=(limit:number)=>safe.trim().min(1).max(limit);
const choices=z.array(label(200)).min(2).max(10).refine(values=>new Set(values).size===values.length);
export const blanks=z.array(z.array(label(200)).min(1).max(10)).min(1).max(10);
export const questionFaceSchema=z.strictObject({
 type:z.enum(assignmentTypes),options:z.array(safe).optional(),matchingLeft:z.array(safe).optional(),
 matchingRight:z.array(safe).optional(),blankCount:z.int().min(1).max(10).optional(),materialText:safe.optional(),
});
export type QuestionFace=z.infer<typeof questionFaceSchema>;
const fields=z.strictObject({
 id:label(128),version:z.int().positive().max(2147483647),type:z.enum(quizTypes),
 enabled:z.boolean(),assignmentEnabled:z.boolean(),selfTestEnabled:z.boolean(),
 question:label(6000),point:label(512),explanation:safe.max(2000),material:label(512).optional(),materialText:label(6000).optional(),
 options:choices.optional(),matchingLeft:choices.optional(),matchingRight:choices.optional(),
 correct:z.int().min(-1).max(19).optional(),correctAnswers:z.array(z.int().min(0)).max(10).optional(),answer:label(6000).optional(),
 blankAnswers:blanks.optional(),blankCount:z.int().min(1).max(10).optional(),tolerance:z.number().min(0).max(1000000).optional()
});
export type BankQuestion=z.infer<typeof fields>;

function validQuestion(q:BankQuestion){
 const {type,options,matchingLeft,matchingRight,correctAnswers:keys,answer}=q;
 if(q.selfTestEnabled&&!quizIsAutoGradable(type))return false;
 // A mutable file name alone cannot supply the passage on a frozen paper.
 if(type==='材料分析题'&&q.material&&!q.materialText)return false;
 const choices=type==='单选题'||type==='判断题'||type==='多选题';
 if((choices||type==='排序题')!==!!options||choices&&options!.length>6)return false;
 if(type!=='连线题'&&(matchingLeft||matchingRight)||type!=='计算题'&&q.tolerance!==undefined||
  type!=='填空题'&&(q.blankAnswers||q.blankCount!==undefined))return false;
 if(type==='单选题'||type==='判断题'){
  if(type==='判断题'&&(options!.length!==2||options![0]!=='正确'||options![1]!=='错误'))return false;
  return !answer&&!keys&&q.correct!==undefined&&q.correct>=0&&q.correct<options!.length;
 }
 if(type==='多选题'||type==='排序题'||type==='连线题'){
  if(type==='连线题'&&(!matchingRight||matchingLeft?.length!==matchingRight.length))return false;
  const n=(type==='连线题'?matchingRight!:options!).length;
  return !!keys?.length&&(type==='多选题'||keys.length===n)&&new Set(keys).size===keys.length&&keys.every(i=>i<n);
 }
 if(keys)return false;
 if(type==='填空题'){
  const rows=q.blankAnswers??(answer?[answer.split(/\r?\n/)]:[]);
  return blanks.safeParse(rows).success&&(q.blankCount===undefined||q.blankCount===rows.length);
 }
 if(type==='计算题')return !!answer&&isCalculationAnswer(answer);
 return !!answer;
}
// Upstream exports empty editor arrays and a redundant "correct" index
// even for non-choice questions. Strip only those legacy placeholders.
export const bankQuestionSchema=z.preprocess(raw=>{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return raw;
 const q={...raw} as Record<string,unknown>;
 for(const key of ['options','matchingLeft','matchingRight','blankAnswers','correctAnswers'])
  if(Array.isArray(q[key])&&!q[key].length)delete q[key];
 if(q.answer==='')delete q.answer;
 if(q.type!=='单选题'&&q.type!=='判断题'&&(q.correct===0||q.correct===-1||
   Array.isArray(q.correctAnswers)&&q.correct===q.correctAnswers[0]))delete q.correct;
 return q;
},fields.refine(q=>validQuestion(q)&&(['单选题','判断题'].includes(q.type)||q.correct===undefined),
 '题型、选项、答案或用途不一致'));

export function publicQuestion(q:BankQuestion):QuestionFace{
 const {type,options,matchingLeft,matchingRight,materialText}=q;
 return {type,...(options?{options}:{}),...(matchingLeft&&matchingRight?{matchingLeft,matchingRight}:{}),
  ...(type==='填空题'?{blankCount:q.blankAnswers?.length??1}:{}),...(materialText?{materialText}:{})};
}

export function shuffled(values:string[]){
 return values.map(value=>({value,key:crypto.randomUUID()})).sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0).map(row=>row.value);
}

export function shuffleQuestion(q:BankQuestion):BankQuestion{
 if(q.type!=='排序题'&&q.type!=='连线题')return q;
 const field=q.type==='排序题'?'options':'matchingRight';
 const previous=q[field]!,order=shuffled(previous);
 return {...q,[field]:order,correctAnswers:q.correctAnswers!.map(i=>order.indexOf(previous[i]))};
}

export function responseParts(value?:string):string[]{
 try{
  const entries:unknown=JSON.parse(value||'[]');
  if(Array.isArray(entries)&&entries.every(x=>typeof x==='string'&&!/[\u0000\ud800-\udfff]/u.test(x)))return entries;
 }catch{/* A partial draft is not a complete submission. */}
 return [];
}

export function validStructuredAnswer(face:QuestionFace,answer:string){
 if(typeof answer!=='string'||!answer.trim()||answer.length>6000||/[\u0000\ud800-\udfff]/u.test(answer))return false;
 const {type,options,matchingRight,blankCount}=face;
 if(type==='单选题'||type==='判断题')return !!options?.includes(answer);
 if(type==='多选题'||type==='排序题'||type==='连线题'){
  const parts=responseParts(answer),allowed=type==='连线题'?matchingRight:options;
  return !!allowed&&parts.length>0&&(type==='多选题'||parts.length===allowed.length)&&
   (type!=='连线题'||face.matchingLeft?.length===parts.length)&&
   new Set(parts).size===parts.length&&parts.every(x=>allowed.includes(x));
 }
 if(type==='填空题'&&blankCount!==undefined){
  const parts=responseParts(answer);
  return parts.length===blankCount&&parts.every(s=>s.trim()&&s.length<=200);
 }
 return assignmentTypes.includes(type);
}

// Keep simple answers and their receipt text unchanged. Quote a field that
// contains a separator, including literal quotes, as in a delimited file.
export function displayPart(value:string){
 return /[、；→"\r\n]/u.test(value)?'"'+value.replaceAll('"','""')+'"':value;
}
export function formatAnswerParts(face:QuestionFace,parts:string[]){
 const values=parts.map(displayPart);
 if(face.type==='连线题'){
  const pairs=(numbered:boolean)=>values.map((value,i)=>{
   const label=numbered?String(i+1):displayPart(face.matchingLeft?.[i]??'');
   return label+' → '+value;
  }).join('；');
  const full=pairs(false);
  // Even a column made entirely of quotes must fit the reference text limit.
  return full.length<=6000?full:pairs(true);
 }
 return values.join(face.type==='多选题'?'、':face.type==='排序题'?' → ':'；');
}
export function formatStructuredAnswer(face:QuestionFace,answer:string){
 const {type}=face;
 return type==='多选题'||type==='排序题'||type==='连线题'||type==='填空题'&&face.blankCount?
  formatAnswerParts(face,responseParts(answer)):answer;
}
export const blankRows=(q:BankQuestion)=>q.blankAnswers??[q.answer!.split(/\r?\n/).map(x=>x.trim())];
export function expectedParts(q:BankQuestion){
 if(q.type==='填空题')return blankRows(q).map(row=>row[0]);
 return q.correctAnswers?.map(i=>(q.matchingRight??q.options)![i]);
}

export function formatExpected(q:BankQuestion):string{
 if(q.type==='单选题'||q.type==='判断题')return q.options![q.correct!];
 const parts=expectedParts(q);
 return parts?formatAnswerParts(q,parts):q.answer!;
}

// Only ignore a trailing full stop in prose. Punctuation inside an expression
// (including a leading decimal point, a ratio or a factorial) is significant.
function normalizeBlank(value:string){
 // Fold full-width input but preserve superscripts and separate numbers.
 return value.normalize('NFC').replace(/[！-～]/gu,c=>c.normalize('NFKC')).toLowerCase()
  .replace(/\s+/gu,' ').replace(/(?<!\p{N}) | (?!\p{N})/gu,'').replace(/(?<=\p{L})[。.]$/u,'');
}

// Callers provide an authorized, validated snapshot. Decimal arithmetic stays
// with the storage adapter so its precision never depends on JS Number.
export function gradeStructuredAnswer(q:BankQuestion,submitted:string){
 if(!validStructuredAnswer(publicQuestion(q),submitted))return;
 const expectedAnswer=formatExpected(q);
 let answer=submitted,isCorrect:boolean;
 switch(q.type){
  case '单选题':case '判断题':
   isCorrect=answer===expectedAnswer;
   break;
  case '多选题':case '排序题':case '连线题':{
   const values=responseParts(answer),keys=q.correctAnswers!,choices=q.matchingRight??q.options!;
   if(q.type==='多选题'){
    const selected=new Set(values);
    answer=JSON.stringify(choices.filter(choice=>selected.has(choice)));
    isCorrect=selected.size===keys.length&&keys.every(i=>selected.has(choices[i]));
   }else isCorrect=keys.every((key,i)=>values[i]===choices[key]);
   break;
  }
  case '填空题':{
   const values=responseParts(answer).map(normalizeBlank);
   isCorrect=blankRows(q).every((aliases,i)=>aliases.some(alias=>normalizeBlank(alias)===values[i]));
   break;
  }
  default:return;
 }
 return {answer,expectedAnswer,isCorrect};
}
