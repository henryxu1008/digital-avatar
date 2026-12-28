import {experimentContext} from './experiment-context';
import {useEffect,useMemo,useRef,useState} from 'react';
import {ChevronDown,Sparkles} from 'lucide-react';
import {parseExperimentAdvice,parseExperimentQuestion} from '../shared/experiment-review.mjs';
import {type Store,type User} from './identity';
import {isCurrentStore} from './local-persistence';
import type {ExperimentRun,ExperimentAssignment} from './experiments';
import {experimentAdviceFor,experimentReviewRef,maskStudentDetails,sameExperimentSubmission} from './experiment-review';
import {contentBlocked} from './content-safety';
import {resolveModelRoute} from './model-routing';
import {modelPointRates} from './model-point-pricing';
import {spendablePoints} from './wallet-allocation';
import {teachingMessages,teachingQuote,teachingScenes} from './teaching-intelligence';
import type {TeachingRequest} from './teaching-turn-recovery';
import {requestTeachingAI} from './teaching-ai-client';
import {useTeachingRecovery} from './use-teaching-recovery';
import {translate} from './i18n';
import {ExperimentAdviceView} from './experiment-advice-view';

type Props={
 store:Store;user:User;student?:User;setStore:(s:Store)=>void;courseId:number;
 assignment:ExperimentAssignment;run:ExperimentRun;busy:boolean;onBusy:(busy:boolean)=>void;
 feedback:string;onAdopt:(text:string)=>void;
};
const mode='实验验收';

export function ExperimentReviewAssistant({store,user,student,setStore,courseId,assignment,run,busy,onBusy,feedback,onAdopt}:Props){
 const current=useRef(store),operation=useRef<AbortController|null>(null);
 current.current=store;
 const base=experimentContext(store)?.base;
 const recovery=useTeachingRecovery(user,courseId,current,setStore,base?next=>next===store?base:{
  ...base,teachingUsage:next.teachingUsage,personal:{...base.personal,[user.id]:next.personal[user.id]}
 }:undefined);
 useEffect(()=>()=>operation.current?.abort(),[]);
 const saved=useMemo(()=>experimentAdviceFor(store,user,run.id),[store,user,run.id]);
 const checks=useRef<HTMLHeadingElement>(null);
 const lastRead=useRef(saved?.requestId);
 const [expanded,setExpanded]=useState(false),[notice,setNotice]=useState('');
 const [text,setText]=useState(()=>saved?parseExperimentQuestion(saved.question)!.submission:maskStudentDetails(run.result||'',student));
 const experiment=experimentReviewRef(run);
 const question=JSON.stringify({acceptance:assignment.acceptance,submission:text.trim(),attachmentCount:run.attachments?.length??0});
 const advice=saved?.question===question?saved.advice:undefined;
 useEffect(()=>{
  if(!advice||!expanded||lastRead.current===saved?.requestId)return;
  lastRead.current=saved?.requestId;
  checks.current?.focus({preventScroll:true});
  checks.current?.scrollIntoView({block:'start'});
 },[advice,expanded,saved]);
 const usage=advice&&store.teachingUsage?.find(t=>t.id===saved?.requestId);

 const retry=recovery.reviewed&&!recovery.reviewed.settled&&sameExperimentSubmission(recovery.reviewed.request.experiment,experiment)
  &&recovery.reviewed.request.question===question?recovery.reviewed.request:null;
 const route=useMemo(()=>resolveModelRoute(store,user,teachingScenes[mode],courseId,true),[store,user,courseId]);
 const evidence=useMemo(()=>run.evidence?.map(e=>({id:e.id,content:maskStudentDetails(e.content,student)})),[run.evidence,student]);
 const model=store.models.find(m=>m.id===route.modelId),rates=model&&modelPointRates(store,model.id);
 const unavailable=route.error||(!model||!rates?translate('模型尚未配置输入和输出积分费率'):'');

 async function perform(action:(signal:AbortSignal)=>Promise<void>){
  if(operation.current)return;
  const controller=new AbortController();
  operation.current=controller;onBusy(true);setNotice('');
  try{await action(controller.signal)}
  catch(e){setNotice(controller.signal.aborted?translate('已停止等待。模型服务可能已处理请求，请核对上次请求。'):
   e instanceof Error?translate(e.message):translate('生成失败，请重试。'))}
  finally{operation.current=null;onBusy(false);recovery.refresh()}
 }

 async function reconcile(signal:AbortSignal){
  const previous=recovery.read();
  if(!previous)return;
  if(!sameExperimentSubmission(previous.experiment,experiment)){
   setNotice(translate('本课程另有待核对的请求，请先在教学工作台核对。'));return;
  }
  const receipt=await recovery.reconcile(signal);
  if(receipt.state==='empty')return;
  if(receipt.state==='pending'){setNotice(translate('上次请求仍在处理中，请稍后再次核对。'));return}
  if(!sameExperimentSubmission(receipt.request.experiment,experiment))return;
  const input=parseExperimentQuestion(receipt.request.question);
  if(input)setText(input.submission);
  setNotice(receipt.state==='complete'?translate('已恢复验收建议，本次未调用模型。'):translate('暂未查到回执。核对积分用量后，可按原内容重试。'));
 }
 async function generate(signal:AbortSignal){
  if(!model||!rates)return;
  if(!parseExperimentQuestion(question)){setNotice(translate('请检查验收标准和成果文本，缩短过长的内容。'));return}
  if(contentBlocked(store,question,'对话输入')){setNotice(translate('问题未通过内容安全规则。'));return}
  const messages=teachingMessages(mode,question,[],[]);
  const estimate=teachingQuote(messages,rates),wallet=store.personal[user.id];
  if(!wallet||Math.min(wallet.points,spendablePoints(wallet.ledger))<estimate){
   setNotice(translate('可用积分不足，预计需 ')+estimate.toFixed(4)+translate(' 积分。'));return;
  }
  const confirmation=(retry?translate('上次请求暂无回执，将使用原编号重试。'):'')+
   translate('将验收标准、预览中的成果文本和附件数量发送给模型 ')+model.name+'。\n'+
   translate('请确认已移除个人信息。预计消耗 ')+estimate.toFixed(4)+translate(' 积分，实际按返回用量结算。继续吗？');
  if(!window.confirm(confirmation))return;
  const request:TeachingRequest={id:retry?.id??crypto.randomUUID(),userId:user.id,courseId,mode,experiment,
   prompt:question,question,hits:[],modelId:model.id,modelFingerprint:JSON.stringify(model)};
  const result=await requestTeachingAI(store,user,model,request,messages,signal,retry,()=>{
   signal.throwIfAborted();
   if(current.current!==store||!isCurrentStore(base??store))
    throw Error(translate('实验提交或课程权限已变化，请重新核对。'));
  });
  signal.throwIfAborted();
  if(!parseExperimentAdvice(result.text,question))throw Error(translate('模型回复缺少有效的验收建议或原文依据，请人工核对。'));
  await recovery.finish(request,result,signal);
 }

 return <section className="experiment-ai-review">
  <button className="experiment-ai-toggle" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
   <Sparkles size={17} aria-hidden="true"/>AI 辅助验收<ChevronDown size={16} aria-hidden="true"/>
  </button>
  {!expanded&&<p>{busy?'正在核对成果…':recovery.pending?'有一笔教学请求待核对。':saved?'已有验收建议，展开查看。':'按标准核对成果，生成可编辑的反馈草稿。'}</p>}
  {expanded&&<>
   <p>请核对验收标准和以下文本，移除个人信息。AI 仅收到这两项及附件数量，附件内容需人工核实。</p>
   <label className="field">发送给 AI 的成果文本
    <textarea aria-label="发送给 AI 的成果文本" readOnly={busy||recovery.pending} value={text}
     onChange={e=>{setText(e.target.value);setNotice('')}}/>
   </label>
   <div className="experiment-ai-controls">
    {!busy&&!recovery.pending&&evidence?.map((e,i)=><button key={e.id} type="button"
     disabled={!e.content.trim()||text.includes(e.content)}
     onClick={()=>setText([text,e.content].filter(Boolean).join('\n\n'))}>加入关联成果 {i+1}</button>)}
    <small className={text.length>16000?'over-limit':''}>{text.length}/16000</small>
   </div>
   {text.length>16000&&<p role="alert">请缩短成果文本后再生成。原始提交不会改变。</p>}
   {busy?<div className="experiment-ai-controls" role="status">正在核对成果…<button onClick={()=>operation.current?.abort()}>停止等待</button></div>:<>
    {recovery.pending&&<div className="experiment-ai-controls">
     <button onClick={()=>void perform(reconcile)}>核对上次请求</button>
     {recovery.reviewed&&<button onClick={()=>void perform(recovery.dismiss)}>清除已核对记录</button>}
    </div>}
    {(!recovery.pending||retry)&&(unavailable?<p role="status">{translate(unavailable)}。请联系管理员配置教学模型，或继续人工验收。</p>:
     <button className="primary" disabled={!text.trim()||text.length>16000} onClick={()=>void perform(generate)}>
      {retry?'按原编号重试':advice?'重新生成验收建议':'生成验收建议'}
     </button>)}
   </>}
   {notice&&<p role="status">{notice}</p>}
   {advice&&<ExperimentAdviceView advice={advice} feedback={feedback} busy={busy} onAdopt={onAdopt} checks={checks} usage={usage}/>}
  </>}
 </section>;
}
