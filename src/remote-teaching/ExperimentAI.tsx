import {useEffect,useRef,useState} from 'react';
import {ChevronDown,Sparkles} from 'lucide-react';
import {createStore,get,update} from 'idb-keyval';
import type {ExperimentRun} from '../../shared/experiment-api';
import type {Me} from '../../shared/teaching-api';
import {experimentReviewSystem,parseExperimentAdvice,parseExperimentQuestion,type ExperimentAdvice} from '../../shared/experiment-review.mjs';
import {ExperimentAdviceView} from '../experiment-advice-view';
import {maskStudentDetails} from '../experiment-preview';
import {courseAIAvailable,courseAIGateway,CourseGatewayError,type CourseAIConfig} from '../course-ai-gateway';
import {teachingQuote} from '../teaching-quote';
import {teachingInput,teachingReceiptQuery} from '../teaching-turn-recovery';
import {actorKey} from './client';

type Props={me:Me;run:ExperimentRun;submission:ExperimentRun['submissions'][number];feedback:string;
 disabled:boolean;adopt:(text:string)=>void;revalidate:(message?:string)=>void};
type Pending={id:string;started:number;modelId:number;revision:number;question:string};
type Result={text:string;points:number;digest:string};
type Lookup={state:'unknown'|'pending'}|{state:'complete';result:Result};
type Suggestion={question:string;advice:ExperimentAdvice;points:number};
const db=createStore('digital-avatar-remote-experiment-ai-v1','pending');
const remote={sameOrigin:true};
const mode='实验验收';
const usable=(m:CourseAIConfig)=>m?.enabled&&m.model&&Number.isSafeInteger(m.modelId)&&m.modelId>0&&
 Number.isSafeInteger(m.revision)&&m.revision>0&&[m.inputRate,m.outputRate].every(r=>!!r&&Number.isFinite(Number(r))&&Number(r)>=0);
const withinWindow=(p:Pending)=>Date.now()-p.started>=0&&Date.now()-p.started<24*60*60*1000;

export function ExperimentAI({me,run,submission,feedback,disabled,adopt,revalidate}:Props){
 const [open,toggle]=useState(false);
 const [text,edit]=useState(()=>maskStudentDetails(submission.result,{id:run.studentId,name:run.studentName}));
 const [models,setModels]=useState<CourseAIConfig[]>([]),[modelId,choose]=useState<number>();
 const [notice,show]=useState(''),[suggestion,setSuggestion]=useState<Suggestion>();
 const [ready,enable]=useState(false),[catalog,loaded]=useState(false),[busy,setBusy]=useState(false);
 const [pending,remember]=useState<Pending>(),[unknown,allowRetry]=useState(false);
 const operation=useRef<AbortController|null>(null);
 const {courseId,submissionVersion,revision:expectedRevision}=run;
 const teachingActor=actorKey(me),experiment={runId:run.id,submissionVersion,expectedRevision};
 const key=JSON.stringify([teachingActor,courseId,experiment]);
 const acceptance=run.assignment.acceptance,attachmentCount=submission.attachments.length;
 const question=JSON.stringify({acceptance,submission:text.trim(),attachmentCount});
 const model=models.find(m=>m.modelId===(pending?.modelId??modelId))??(!pending?models[0]:undefined);
 const input=teachingInput({mode,prompt:question,hits:[]});
 const quote=model&&teachingQuote([{role:'system',content:experimentReviewSystem},{role:'user',content:input}],model);
 const current=suggestion?.question===question?suggestion:undefined;

 function restore(p:Pending){
  const preview=parseExperimentQuestion(p.question);
  if(!preview||preview.attachmentCount!==attachmentCount||preview.acceptance!==acceptance)throw Error('原请求与当前实验不符。');
  remember(p);edit(preview.submission);
 }
 useEffect(()=>{
  let live=true;
  void get<Pending>(key,db).then(p=>{
   if(!live)return;
   if(p)restore(p);
   enable(true);
  }).catch(()=>{if(live)show('无法读取本机请求记录，请先核对积分用量。可继续人工验收。')});
  return ()=>{live=false;operation.current?.abort()};
 },[key]);
 useEffect(()=>{
  if(!open||catalog)return;
  const controller=new AbortController();
  void courseAIAvailable(controller.signal,remote).then(data=>{
   if(!controller.signal.aborted&&data.managed)setModels(data.configs.filter(usable));
  }).catch(()=>{}).finally(()=>{if(!controller.signal.aborted)loaded(true)});
  return ()=>controller.abort();
 },[open,catalog]);
 async function clear(p:Pending){
  await update<Pending|undefined>(key,old=>old?.id===p.id?undefined:old,db);
  remember(undefined);allowRetry(false);
 }
 async function execute(lookup:boolean){
  if(!ready||operation.current||disabled||lookup&&!pending)return;
  if(!lookup){
   if(!model||!quote||!parseExperimentQuestion(question)||pending&&(!unknown||!withinWindow(pending)||
    pending.revision!==model.revision||pending.question!==question))return;
   if(!window.confirm('使用 '+model.model+' 核对第 '+submissionVersion+' 版实验成果，预估 '+quote.toFixed(4)+' 积分，按实际用量结算。\n将发送验收标准、预览文本和附件数量。请确认已移除个人信息。'))return;
  }
  const controller=operation.current=new AbortController(),signal=controller.signal;
  const p=pending??{id:crypto.randomUUID(),started:Date.now(),modelId:model!.modelId,revision:model!.revision,question};
  setBusy(true);show('');allowRetry(false);setSuggestion(undefined);
  try{
   const request={id:p.id,modelId:p.modelId,revision:p.revision,courseId,mode:'实验验收' as const,prompt:p.question,hits:[]};
   const query=await teachingReceiptQuery(request);
   signal.throwIfAborted();
   let result:Result;
   if(lookup){
    const receipt=await courseAIGateway<Lookup>('course-ai-teaching-receipt',{...query,teachingActor,experiment},signal,remote);
    if(receipt.state==='pending')return show('请求仍在处理，请稍后再核对。');
    if(receipt.state==='unknown'){
     allowRetry(true);
     return show(withinWindow(p)?'暂未查到结果，请先核对积分用量。':'已超过 24 小时，请核对积分用量。原编号已停止重试。');
    }
    if(receipt.state!=='complete')throw Error('回执状态异常，请稍后核对。');
    result=receipt.result;
   }else{
    // Reserve before sending, even if another tab opened the same submission.
    let conflict:Pending|undefined;
    await update<Pending|undefined>(key,old=>{
     if(old?.id!==pending?.id){conflict=old;if(!old)throw Error('请求已在其他页面处理，请刷新。');return old}
     return p;
    },db);
    signal.throwIfAborted();
    if(conflict){restore(conflict);return show('其他页面已发起请求，请核对结果。')}
    remember(p);
    result=await courseAIGateway<Result>('course-ai-teaching',{id:p.id,modelId:p.modelId,revision:p.revision,
     courseId,input,teachingActor,experiment},signal,remote);
   }
   signal.throwIfAborted();
   const advice=result?.digest===query.digest&&typeof result.text==='string'&&parseExperimentAdvice(result.text,p.question);
   if(!advice||!Number.isFinite(result.points)||result.points<0)throw Error('建议或回执与原请求不符，请核对积分用量。');
   await clear(p);
   setSuggestion({advice,points:result.points,question:p.question});
  }catch(error){
   if(error instanceof CourseGatewayError&&[401,403,404,409].includes(error.status)){
    setSuggestion(undefined);revalidate('实验版本、模型配置或访问权限已变化。请重新打开实验，并在再次生成前核对积分流水。');return;
   }
   show(signal.aborted?'已停止等待。请先核对上次请求和积分用量。':error instanceof Error?error.message:'请核对上次请求和积分用量。');
  }finally{operation.current=null;setBusy(false)}
 }
 return <section className="experiment-ai-review">
  <button type="button" className="experiment-ai-toggle" aria-expanded={open} onClick={()=>toggle(!open)}>
   <Sparkles aria-hidden/>AI 辅助验收<ChevronDown aria-hidden/>
  </button>
  {!open&&<small>{pending?'有一笔教学请求待核对。':current?'已有验收建议，展开查看。':'逐项对照正文与验收标准，结论由教师决定。'}</small>}
  {open&&<>
   <p>请检查上方验收标准及下方正文，移除个人信息。AI 仅收到这两项和附件数量（{attachmentCount}）。佐证材料和附件需人工核实。</p>
   <label>发送给 AI 的成果文本<textarea maxLength={16000} value={text} readOnly={!ready||busy||!!pending}
    onChange={e=>{edit(e.target.value);show('')}}/></label>
   {models.length>1&&!pending&&<label>验收模型<select disabled={busy} value={model?.modelId} onChange={e=>choose(Number(e.target.value))}>
    {models.map(m=><option key={m.modelId} value={m.modelId}>{m.model}</option>)}
   </select></label>}
   {busy?<div className="experiment-ai-controls" role="status">正在核对成果…<button onClick={()=>operation.current?.abort()}>停止等待</button></div>:
    <div className="experiment-ai-controls">
     {pending&&<button disabled={disabled} onClick={()=>void execute(true)}>核对上次请求</button>}
     {pending&&unknown&&<button disabled={disabled} onClick={()=>{
      if(window.confirm('请确认已核对积分用量。清除后再次生成可能产生新的费用。'))void clear(pending).catch(()=>show('清除失败，请重新核对。'));
     }}>清除已核对记录</button>}
     {(!pending||unknown&&withinWindow(pending)&&pending.revision===model?.revision)&&model&&<>
      <button className="rt-primary" disabled={disabled||!ready||!parseExperimentQuestion(question)} onClick={()=>void execute(false)}>
       {pending?'按原编号重试':current?'重新生成验收建议':'生成验收建议'}
      </button>
      <small>{model.model} · 预估 {quote?.toFixed(4)} 积分</small>
     </>}
     {!pending&&!model&&<small>{catalog?'暂无可用的教学模型，可继续人工验收。':'正在读取教学模型…'}</small>}
    </div>}
   {notice&&<p role="status">{notice}</p>}
   {current&&<ExperimentAdviceView advice={current.advice} feedback={feedback} onAdopt={adopt} busy={busy||disabled} usage={current}/>}
  </>}
 </section>;
}
