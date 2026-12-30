import {useEffect,useRef,useState} from 'react';
import type {Me,WorkDetail} from '../../shared/teaching-api';
import {courseAIGateway,CourseGatewayError,pendingChatRequest} from '../course-ai-gateway';
import {actorKey} from './client';
import {useReviewModels} from './review-gateway';

export function HomeworkTutor({me,work,index,answer,disabled,revalidate}:{
 me:Me;work:WorkDetail;index:number;answer:string;disabled:boolean;revalidate:(message:string)=>void;
}){
 const [open,toggle]=useState(false),[prompt,edit]=useState(''),[include,attach]=useState(false);
 const [busy,wait]=useState(false),[message,show]=useState(''),[modelId,select]=useState(0);
 const {models,catalog}=useReviewModels(open,true),model=models.find(m=>m.modelId===modelId)??models[0];
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>active.current?.abort(),[]);
 const question=prompt.trim(),share=include&&!!answer.trim();
 async function ask(){
  if(!question||!model||disabled||active.current)return;
  if(!window.confirm('确认使用 '+model.model+' 发送本题、问题和最近三轮本题对话？'+
    (share?'本次附上作答。':'本次不附作答。')+'按实际用量扣除积分。'))return;
  const owner=actorKey(me),action='course-ai-chat',controller=new AbortController(),{signal}=controller;
  active.current=controller;wait(true);show('');
  try{
   const input=JSON.stringify({mode:'作业辅导',question,sources:[],tutoring:{
    actor:owner,workId:work.id,itemId:work.items[index].id,revision:work.revision,...(share?{answer}:{})
   }});
   const body={courseId:work.courseId,modelId:model.modelId,revision:model.revision,input};
   const pending=await pendingChatRequest(owner,action,body,crypto.randomUUID(),true);
   signal.throwIfAborted();
   const result=await courseAIGateway<{text:string}>(action,{...body,id:pending.id},signal,{sameOrigin:true});
   signal.throwIfAborted();
   // A successful school gateway response is already durable in course Q&A.
   const {answer:reply}=JSON.parse(result.text);
   if(typeof reply!=='string'||!reply.trim())throw Error('请从课程答疑核对回复。');
   pending.complete();show(reply);edit('');attach(false);
  }catch(error){
   if(signal.aborted)return;
   if(error instanceof CourseGatewayError&&[401,403,404,409].includes(error.status))revalidate(error.message);
   show(error instanceof Error?error.message:'请从课程答疑核对回复。');
  }finally{
   active.current=null;
   if(!signal.aborted)wait(false);
  }
 }
 return <div className="rt-entry">
  <button type="button" aria-expanded={open} aria-label={'辅导第 '+(index+1)+' 题'} onClick={()=>toggle(!open)}>作业辅导</button>
  {open&&<div>
   <p>只辅导本题，回复保存在课程答疑中，仅本人可见。</p>
   {catalog&&!model&&<p>当前课程暂无可用的辅导模型。</p>}
   {model&&<>
    {models.length>1&&<label>辅导模型<select value={model.modelId} disabled={busy} onChange={e=>select(Number(e.target.value))}>
     {models.map(m=><option key={m.modelId} value={m.modelId}>{m.model}</option>)}
    </select></label>}
    <label>辅导问题<textarea aria-label="辅导问题" value={prompt} disabled={busy} maxLength={2000} onChange={e=>edit(e.target.value)}/></label>
    <label className="rt-choice"><input type="checkbox" checked={share} disabled={busy||!answer.trim()} onChange={e=>attach(e.target.checked)}/>附上本题作答</label>
    <small>{model.model} · 每千词元输入 {model.inputRate} 积分，输出 {model.outputRate} 积分</small>
    <div><button type="button" disabled={busy||disabled||!question} onClick={()=>void ask()}>发送辅导问题</button></div>
   </>}
   <p className="rt-copy" role="status">{busy?'正在生成辅导建议…':message}</p>
  </div>}
 </div>;
}
