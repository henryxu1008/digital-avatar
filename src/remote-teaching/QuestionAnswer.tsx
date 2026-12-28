import {useId} from 'react';
import {ArrowDown,ArrowUp} from 'lucide-react';
import {responseParts,validStructuredAnswer,type QuestionFace} from '../../shared/question-types';
import './question-answer.css';

type Props={item:QuestionFace;index:number;value:string;edit:(text:string)=>void;practice?:boolean};

// Adapt StudentQuiz's controls to the frozen order and option text of the
// remote paper. A partial answer must also survive closing the draft.
export function QuestionAnswer({item,index,value,edit,practice}:Props){
 const name=useId();
 const title='第 '+index+' 题';
 const {type,options=[]}=item;
 if(practice&&type==='计算题')return <label>计算结果
  <input type="text" aria-label="计算结果" required maxLength={1000} value={value}
   placeholder="请输入数值，例如 -0.25" onChange={e=>edit(e.target.value)}/>
 </label>;
 if(type==='单选题'||type==='判断题'||type==='多选题'){
  const many=type==='多选题',choices=many?responseParts(value):[];
  return <div className="rt-options">{options.map(option=><label key={option} className="rt-choice">
   <input type={many?'checkbox':'radio'} name={name} required={!many} checked={many?choices.includes(option):value===option}
    onChange={e=>edit(!many?option:JSON.stringify(e.target.checked?[...choices,option]:choices.filter(c=>c!==option)))}/>{option}
  </label>)}</div>;
 }
 if(type==='排序题'){
  const order=validStructuredAnswer(item,value)?responseParts(value):options;
  function moveOrder(i:number,delta:number){
   const next=[...order],to=i+delta;
   if(to<0||to>=next.length)return;
   [next[i],next[to]]=[next[to],next[i]];
   edit(JSON.stringify(next));
  }
  return <div className="rt-options">
   <small>请按要求调整顺序。若无需调整，请直接采用当前顺序。</small>
   <ol className="rt-answer-order">{order.map((entry,i)=><li key={entry}>
    <span>{i+1}. {entry}</span>
    <button type="button" disabled={i===0} onClick={()=>moveOrder(i,-1)} aria-label="上移"><ArrowUp/></button>
    <button type="button" disabled={i===order.length-1} onClick={()=>moveOrder(i,1)} aria-label="下移"><ArrowDown/></button>
   </li>)}</ol>
   {order===options?<button type="button" onClick={()=>edit(JSON.stringify(order))}>采用当前顺序</button>:<small>已按以上顺序作答</small>}
  </div>;
 }
 if(type==='连线题'||type==='填空题'&&item.blankCount){
  const saved=responseParts(value),left=item.matchingLeft??[];
  const answers=Array.from({length:type==='连线题'?left.length:item.blankCount!},(_,i)=>saved[i]??'');
  function update(i:number,answer:string){
   const next=[...answers];
   next[i]=answer;
   edit(JSON.stringify(next));
  }
  if(type==='连线题')return <div className="rt-options">
   <small>每项只能使用一次。若要更换，请先取消原来的选择。</small>
   {item.matchingRight?.some(option=>option.length>16)&&<details>
    <summary>查看完整匹配项</summary>
    <ol>{item.matchingRight.map(option=><li key={option}>{option}</li>)}</ol>
   </details>}
   {left.map((entry,i)=><label className="rt-match-answer" key={entry}>{entry}
    <select required aria-label={entry} value={answers[i]} onChange={e=>update(i,e.target.value)}>
     <option value="">选择对应项</option>
     {item.matchingRight?.map(option=><option key={option} value={option}
      disabled={option!==answers[i]&&answers.includes(option)}>{option}</option>)}
    </select>
   </label>)}
  </div>;
  return <div className="rt-pair">{answers.map((answer,i)=><label key={i}>第 {i+1} 空
   <input aria-label={title+'第 '+(i+1)+' 空答案'} required maxLength={200} value={answer} onChange={e=>update(i,e.target.value)}/>
  </label>)}</div>;
 }
 const prompt=title+'答案';
 return <label>{prompt}
  <textarea aria-label={prompt} required maxLength={6000} placeholder={type==='计算题'?'请写出计算步骤与结果':undefined}
   value={value} onChange={e=>edit(e.target.value)}/>
 </label>;
}
