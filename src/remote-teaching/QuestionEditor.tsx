import {validOptions} from '../../shared/assignment-rules';
import {assignmentTypes} from '../../shared/question-types';
import type {AssignmentItem,AssignmentQuestionInput} from '../../shared/teaching-api';
import type {Fields} from './use-journal';

const positions=Array.from({length:10},(_,i)=>i+1);
export const questionFields=['题型','题目','分值','参考答案','解析','选项','题库','题库题干','题库版本','题库课程组',
 '编辑版本','材料正文','绝对容差','空数','配对数',...positions.flatMap(n=>['第'+n+'空备选','左项'+n+'题','右项'+n+'题'])];
const lines=(text='')=>text.split('\n').map(v=>v.trim()).filter(Boolean);

// Read only the fields of the active type. Inactive inputs may still be in a
// teacher's local draft if they changed the type while editing a question.
type ManualQuestion=AssignmentQuestionInput&Pick<AssignmentItem,'type'>;
export function manualQuestion(f:Fields,i:number,max:number):ManualQuestion|string{
 const type=assignmentTypes.find(t=>t===f['题型'+i]),question=f['题目'+i]?.trim(),title='第 '+i+' 题';
 if(!type)return '请重新选择'+title+'的题型。';
 if(!question)return '请填写'+title+'的题目。';
 const result:ManualQuestion={max,type,question,explanation:f['解析'+i]?.trim()};
 if(type==='单选题'||type==='多选题'||type==='排序题'){
  const limit=type==='排序题'?10:f['编辑版本'+i]?6:20;
  result.options=lines(f['选项'+i]);
  if(!validOptions(result.options,limit))return title+'需要 2 到 '+limit+' 个不同选项，每项最多 200 字。';
  if(type==='排序题')return result;
 }
 if(type==='连线题'){
  const pairs=positions.slice(0,Number(f['配对数'+i]??2));
  result.matchingLeft=pairs.map(n=>f['左项'+n+'题'+i]?.trim()??'');
  result.matchingRight=pairs.map(n=>f['右项'+n+'题'+i]?.trim()??'');
  if(!validOptions(result.matchingLeft,10)||!validOptions(result.matchingRight,10))
   return title+'请填满每一对连线，左侧和右侧的项目各自不能重复。';
  return result;
 }
 if(type==='填空题'&&f['空数'+i]){
  result.blankCount=Number(f['空数'+i]);
  const blanks=positions.slice(0,result.blankCount).map(n=>lines(f['第'+n+'空备选'+i]));
  if(blanks.some(row=>row.length)){
   const invalid=blanks.findIndex(row=>!row.length||row.length>10||row.some(v=>v.length>200));
   if(invalid!==-1)return title+'第 '+(invalid+1)+' 空请填写 1 到 10 个参考答案，每项最多 200 字。';
   result.blankAnswers=blanks;
  }
  return result;
 }
 if(type==='材料分析题')result.materialText=f['材料正文'+i]?.trim()||undefined;
 if(type==='计算题'&&f['绝对容差'+i])result.tolerance=Number(f['绝对容差'+i]);
 result.referenceAnswer=f['参考答案'+i]?.trim();
 return result;
}

export function QuestionEditor({f,i,change}:{f:Fields;i:number;change:(patch:Fields)=>void}){
 const title='第 '+i+' 题',type=f['题型'+i],sorting=type==='排序题',matching=type==='连线题';
 const blanks=type==='填空题'&&!!f['空数'+i];
 const bind=(key:string)=>({value:f[key+i]??'',onChange:(e:{target:{value:string}})=>change({[key+i]:e.target.value})});
 return <>
  <label>{title}题目<textarea required maxLength={6000} {...bind('题目')}/></label>
  {type==='材料分析题'&&<label>{title}材料正文
   <textarea maxLength={6000} placeholder="若题目已包含完整材料，可留空。请勿只填写文件名。" {...bind('材料正文')}/>
  </label>}
  {(type==='单选题'||type==='多选题'||sorting)&&<label>
   {title}{sorting?'排序项（按正确顺序，每行一项）':'选项（每行一项）'}
   <textarea required {...bind('选项')}/>
  </label>}
  {matching&&<>
   <label>{title}配对数<select aria-label={title+'配对数'} {...bind('配对数')} value={f['配对数'+i]??'2'}>
    {positions.slice(1).map(n=><option key={n}>{n}</option>)}
   </select></label>
   <small>每行填写一对正确匹配，学生将看到打乱后的右侧项目。</small>
   {positions.slice(0,Number(f['配对数'+i]??2)).map(n=><div className="rt-pair" key={n}>
    <label>{title}左项 {n}<input maxLength={200} required {...bind('左项'+n+'题')}/></label>
    <label>{title}右项 {n}<input maxLength={200} required {...bind('右项'+n+'题')}/></label>
   </div>)}
  </>}
  {blanks&&<>
   <label>{title}空数<select aria-label={title+'空数'} {...bind('空数')}>{positions.map(n=><option key={n}>{n}</option>)}</select></label>
   <small>每空可填写多种答案，每行一种。若暂不提供参考答案，请全部留空。</small>
   <div className="rt-pair">{positions.slice(0,Number(f['空数'+i])).map(n=><label key={n}>
    {title}第 {n} 空参考答案<textarea {...bind('第'+n+'空备选')}/>
   </label>)}</div>
  </>}
  {type==='计算题'&&<label>{title}绝对容差（可选）
   <input type="number" min="0" max="1000000" step="any" {...bind('绝对容差')}/>
  </label>}
  <div className={sorting||matching||blanks?undefined:'rt-pair'}>
   {!sorting&&!matching&&!blanks&&<label>{title}参考答案<textarea maxLength={6000} {...bind('参考答案')}/></label>}
   <label>{title}解析<textarea maxLength={2000} {...bind('解析')}/></label>
  </div>
 </>;
}
