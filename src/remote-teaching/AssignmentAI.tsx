import {useEffect,useMemo,useRef,useState} from 'react';
import {ChevronDown,Sparkles} from 'lucide-react';
import {assignmentReviewItems,hasObjectiveReference,type AssignmentReviewItem} from '../../shared/assignment-review.mjs';
import type {ReviewRequest} from '../../shared/assignment-requests.ts';
import {redaction} from '../../shared/review-input.ts';
import type {Me,WorkDetail} from '../../shared/teaching-api';
import {CourseGatewayError} from '../course-ai-gateway';
import {TeachingError} from './client';
import {estimate,fillAdvice,hasReviewInput,questionFor,reviewBatches,type ItemAdvice} from './assignment-advice';
import {listReviews,readReview,registerReview,sendReview,type ReviewResult} from './assignment-review-client';
import {useReviewModels} from './review-gateway';
import type {Fields} from './use-journal';
import '../experiment-review-assistant.css';

type Props={me:Me;work:WorkDetail;disabled:boolean;fields:Fields;adopt:(fields:Fields,signal:AbortSignal)=>Promise<boolean>;revalidate:(message:string)=>void};
type Entry={record:ReviewRequest;result?:ReviewResult};
function Preview({item,index,checked,answer,busy,select,edit}:{
 item:AssignmentReviewItem;index:number;checked:boolean;answer:string;busy:boolean;select:()=>void;edit:(text:string)=>void;
}){
 const area=useRef<HTMLTextAreaElement>(null);
 const [hint,explain]=useState(false);
 function redact(){
  const node=area.current;
  if(!node||node.selectionStart===node.selectionEnd){explain(true);node?.focus();return}
  let start=node.selectionStart,end=node.selectionEnd;
  for(let i=answer.indexOf(redaction);i>=0;i=answer.indexOf(redaction,i+redaction.length)){
   if(start<i+redaction.length&&end>i){start=Math.min(i,start);end=Math.max(i+redaction.length,end)}
  }
  edit(answer.slice(0,start)+redaction+answer.slice(end));
  explain(false);
 }
 return <div className="rt-review-item">
  <label className="rt-choice"><input type="checkbox" checked={checked} onChange={select} disabled={busy}/>
   第 {index} 题 · {item.type} · {item.max} 分
  </label>
  {checked&&<>
   <p className="rt-copy">{item.question}</p>
   {item.materialText&&<p className="rt-copy">材料　{item.materialText}</p>}
   {item.blankCount!==undefined&&<p>共 {item.blankCount} 空</p>}
   {item.tolerance!==undefined&&<p>允许的绝对误差　{item.tolerance}</p>}
   {item.options&&<ol>{item.options.map((option,i)=><li key={i}>{option}</li>)}</ol>}
   {item.matchingLeft&&item.matchingRight&&<div className="rt-pair">
    <div>左栏<ol>{item.matchingLeft.map((entry,i)=><li key={i}>{entry}</li>)}</ol></div>
    <div>右栏<ol>{item.matchingRight.map((entry,i)=><li key={i}>{entry}</li>)}</ol></div>
   </div>}
   {item.referenceAnswer&&<p className="rt-copy">参考答案　{item.referenceAnswer}</p>}
   <label>第 {index} 题发送给 AI 的作答
    <textarea aria-label={'第 '+index+' 题发送给 AI 的作答'} readOnly ref={area} value={answer}/>
   </label>
   <div className="experiment-ai-controls">
    <button type="button" disabled={busy} onClick={redact}>隐去选中文字</button>
    {hint&&<small role="status">请先选中作答中需要隐去的文字。</small>}
    {item.answer!==answer&&<button type="button" disabled={busy} onClick={()=>edit(item.answer)}>还原预览</button>}
   </div>
  </>}
 </div>;
}

export function AssignmentAI({me,work,fields,adopt,disabled,revalidate}:Props){
 const [open,toggle]=useState(false),[modelId,choose]=useState<number>();
 const {catalog,models}=useReviewModels(open),model=models.find(m=>m.modelId===modelId)??models[0];
 const [history,setHistory]=useState<Entry[]>([]),[message,show]=useState(''),[progress,report]=useState('');
 const [edits,change]=useState<Fields>({}),[overrides,chooseItem]=useState<Record<string,boolean>>({});
 const operation=useRef<AbortController|null>(null);
 const items=useMemo(()=>open?assignmentReviewItems(work):[],[open,work]);
 const paper={me,work,items},busy=!!progress;
 const index=(id:string)=>items.findIndex(item=>item.itemId===id)+1;
 // Only explicit teacher choices persist. Draft recovery, manual grading
 // and adopting a suggestion can all change the default after mounting.
 const checked=useMemo(()=>items.map((item,i)=>overrides[item.itemId]??
  (!hasObjectiveReference(work.items[i])&&!hasReviewInput(fields,i+1))),[items,overrides,work,fields]);
 const selected=useMemo(()=>items.filter((_,i)=>checked[i]),[items,checked]);
 const {groups,skipped}=useMemo(()=>reviewBatches(selected,edits),[selected,edits]);
 const quote=useMemo(()=>model&&groups.reduce((sum,q)=>sum+estimate(q,model),0),[groups,model]);
 function remember(record:ReviewRequest,result?:ReviewResult){
  setHistory(old=>[{record,result},...old.filter(entry=>entry.record.id!==record.id)]);
 }
 function failed(error:unknown){
  if((error instanceof CourseGatewayError||error instanceof TeachingError)&&[401,403,404].includes(error.status)){
   setHistory([]);revalidate('批阅权限或身份已变化。请重新打开作业并核对积分用量。');return;
  }
  if((error instanceof TeachingError||error instanceof CourseGatewayError)&&error.status===409){
   setHistory([]);revalidate(error.message+' 请重新打开作业并核对原请求。');return;
  }
  show(error instanceof Error?error.message:'连接中断，请先核对上次请求和积分用量。');
 }
 async function run(label:string,perform:(signal:AbortSignal)=>Promise<void>){
  if(disabled||operation.current)return;
  const controller=operation.current=new AbortController();
  report(label);show('');
  try{await perform(controller.signal)}
  catch(error){
   if(controller.signal.aborted)show('已停止等待。已发出的请求可能已计费，请先核对记录。');
   else failed(error);
  }finally{operation.current=null;report('')}
 }
 function refresh(){
  void run('正在读取本卷记录…',async signal=>{
   const data=await listReviews(paper,signal);
   signal.throwIfAborted();
   setHistory(old=>data.items.map(record=>({record,result:record.expired?undefined:old.find(e=>e.record.id===record.id)?.result})));
  });
 }
 useEffect(()=>()=>operation.current?.abort(),[]);
 async function check(record:ReviewRequest,signal:AbortSignal,chosen?:ItemAdvice){
  const result=await readReview(paper,record,signal);
  signal.throwIfAborted();
  remember(record,result);
  if(result.state==='pending'){show('上次请求仍在处理，请稍后核对。');return false}
  if(result.state!=='complete'){show('暂未查到回执。请核对积分用量，再决定是否按原编号重试。');return false}
  if(chosen){
   const current=result.advice.items.find(item=>item.itemId===chosen.itemId);
   if(!current||JSON.stringify(current)!==JSON.stringify(chosen))throw Error('建议有变化，请重新核对。');
   const next=fillAdvice(work,fields,current);
   if(!next||!await adopt(next,signal))show('草稿已更改或无法保存，未采纳建议。请核对本机草稿。');
   else show('第 '+index(current.itemId)+' 题已填入本机草稿，请核对后保存批阅。');
  }
  return true;
 }
 function generate(previous?:ReviewRequest,replace=false){
  if(!model||disabled||busy)return;
  const questions=previous?[questionFor(items.filter(item=>previous.itemIds.includes(item.itemId))
   .map(item=>({...item,answer:edits[item.itemId]??item.answer})))]:groups;
  if(!questions.length)return;
  const total=questions.reduce((sum,q)=>sum+estimate(q,model),0);
  const scope=previous?'第 '+previous.itemIds.map(index).join('、')+' 题':(selected.length-skipped.length)+' 题';
  const action=replace?'重新生成会再次计费。':previous?'请确认已核对积分用量，将按原编号重试。':'';
  if(!window.confirm(action+'使用 '+model.model+' 辅助批阅'+scope+'，共 '+questions.length+' 次请求，预估 '+total.toFixed(4)+
   ' 积分，按实际用量结算。\n将发送预览中的题目编号、题面、分值、材料、选项、连线两栏、空数、容差、参考答案和作答。请确认已移除个人信息。'))return;
  void run('正在登记请求…',async signal=>{
   for(const [i,question] of questions.entries()){
    signal.throwIfAborted();
    report('正在核对第 '+(i+1)+' / '+questions.length+' 组…');
    const {record,fresh}=await registerReview(paper,model,question,signal,previous,replace);
    signal.throwIfAborted();
    if(replace)setHistory(old=>old.filter(entry=>entry.record.id!==previous?.id));
    if(record.expired){remember(record);show('原请求已过期，请核对积分用量后再决定是否重新生成。');return}
    // Another device may own this exact input. Only the device that created
    // the request can start it automatically after the fee confirmation.
    if(!fresh&&(!previous||replace||record.id!==previous.id)){
     if(!await check(record,signal))return;
     continue;
    }
    remember(record);
    try{
     const result=await sendReview(paper,record,question,signal);
     signal.throwIfAborted();
     remember(record,result);
    }catch(error){
     // A concurrent explicit retry can hold the same gateway lease. Check
     // the original number without making a second inference request.
     if(!(error instanceof CourseGatewayError&&error.status===409))throw error;
     if(!await check(record,signal))return;
    }
   }
   show('请逐题核对建议。采纳后可修改，保存批阅才会提交。');
  });
 }
 return <section className="experiment-ai-review rt-assignment-ai" aria-label="AI 辅助批阅">
  <button type="button" className="experiment-ai-toggle" aria-expanded={open}
   onClick={()=>{if(!open&&!busy)refresh();toggle(!open)}}>
   <Sparkles aria-hidden/>AI 辅助批阅<ChevronDown aria-hidden/>
  </button>
  {!open&&<small>{progress||(history.length?'展开核对本卷建议。':'由教师逐题采纳，保存前仅写入本机草稿。')}</small>}
  {open&&<>
   {!catalog?<small>正在读取教学模型…</small>:!model?<p>暂无可用的教学模型，可继续手工批阅。</p>:<>
    <p>已填写批阅内容的题目，以及有参考答案的选择、判断、分空作答、排序、连线和计算题默认跳过。需要辅助时可手动勾选。</p>
    <p>发送前请核查材料和作答。选中作答中的个人信息后可将其隐去。其他内容含隐私时请取消勾选。</p>
    {items.map((item,i)=><Preview key={item.itemId} item={item} index={i+1} checked={checked[i]}
     answer={edits[item.itemId]??item.answer} busy={busy}
     select={()=>chooseItem(old=>({...old,[item.itemId]:!checked[i]}))}
     edit={answer=>change(old=>({...old,[item.itemId]:answer}))}/>)}
    {skipped.length>0&&<p role="alert">第 {skipped.map(index).join('、')} 题超出长度限制或缺少有效内容，已跳过，请手工批阅。</p>}
    {models.length>1&&<label>批阅模型<select disabled={busy} value={model.modelId} onChange={e=>choose(Number(e.target.value))}>
     {models.map(m=><option key={m.modelId} value={m.modelId}>{m.model}</option>)}
    </select></label>}
    <div className="experiment-ai-controls">
     <button type="button" className="rt-primary" disabled={disabled||busy||!groups.length} onClick={()=>generate()}>生成批阅建议</button>
     <small>{model.model} · {selected.length-skipped.length} 题 · {groups.length} 次请求 · 预估 {quote?.toFixed(4)} 积分</small>
    </div>
   </>}
   <div className="experiment-ai-controls">
    {busy?<><span role="status">{progress}</span><button type="button" onClick={()=>operation.current?.abort()}>停止等待</button></>:
     <button type="button" disabled={disabled} onClick={refresh}>刷新本卷请求</button>}
    <small>本人在其他设备生成的建议可在 24 小时内核对。</small>
   </div>
   {message&&<p role="status">{message}</p>}
   {history.map(({record,result})=>{
    const again=model&&record.modelId===model.modelId&&model.revision===record.revision&&
     record.itemIds.every(id=>selected.some(item=>item.itemId===id));
    return <section className="experiment-ai-advice" key={record.id}>
     <div className="experiment-ai-controls">
      <strong>第 {record.itemIds.map(index).join('、')} 题</strong>
      <span>{new Date(record.createdAt).toLocaleString('zh-CN',{hour12:false})}</span>
      {record.expired?<span>已过期，请先核对积分用量。</span>:
       <button type="button" disabled={disabled||busy} onClick={()=>void run('正在核对回执…',async signal=>{await check(record,signal)})}>核对建议</button>}
      {again&&result?.state==='unknown'&&<button type="button" disabled={disabled||busy} onClick={()=>generate(record)}>按原编号重试</button>}
      {again&&(record.expired||result?.state==='complete')&&<button type="button" disabled={disabled||busy} onClick={()=>generate(record,true)}>重新生成</button>}
      {result?.state==='complete'&&<small>已用 {result.points.toFixed(4)} 积分</small>}
     </div>
     {result?.state==='complete'&&result.advice.items.map(item=>{
      const i=index(item.itemId),canAdopt=!!fillAdvice(work,fields,item);
      return <div className="rt-review-item" key={item.itemId}>
       <strong>第 {i} 题 · {item.score===null?'待核实':'建议 '+item.score+' / '+items[i-1].max+' 分'}</strong>
       <p className="rt-copy">教师核对　{item.reason}</p>
       {item.evidence&&<p className="rt-copy">原文依据　{item.evidence}</p>}
       {item.feedback&&<p className="rt-copy">拟给学生的评语　{item.feedback}</p>}
       {item.score!==null&&(canAdopt?<button type="button" disabled={disabled||busy}
        onClick={()=>void run('正在核对答卷和建议…',async signal=>{await check(record,signal,item)})}>采纳第 {i} 题建议</button>:
        <small>本题已有得分或评语，已保留草稿。</small>)}
      </div>;
     })}
    </section>;
   })}
  </>}
 </section>;
}
