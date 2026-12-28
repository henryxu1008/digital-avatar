import {useEffect,useState} from 'react';
import {courseAIAvailable,courseAIGateway,type CourseAIConfig} from '../course-ai-gateway';

const remote={sameOrigin:true};
type Result={text:string;points:number;digest:string};
type Lookup={state:'unknown'|'pending'}|{state:'complete';result:Result};
const usable=(m:CourseAIConfig)=>m?.enabled&&m.model&&Number.isSafeInteger(m.modelId)&&m.modelId>0&&
 Number.isSafeInteger(m.revision)&&m.revision>0&&[m.inputRate,m.outputRate].every(r=>!!r&&Number.isFinite(Number(r))&&Number(r)>=0);

// The two teacher review tools share the school's managed catalog and receipt
// protocol. Never send either kind of student work to a static demo gateway.
export function useReviewModels(open:boolean,tutoring=false){
 const [models,setModels]=useState<CourseAIConfig[]>([]),[catalog,loaded]=useState(false);
 useEffect(()=>{
  if(!open||catalog)return;
  const controller=new AbortController();
  void courseAIAvailable(controller.signal,remote).then(data=>{
   if(!controller.signal.aborted&&data.managed&&(!tutoring||data.homeworkTutoring))setModels(data.configs.filter(usable));
  }).catch(()=>{}).finally(()=>{if(!controller.signal.aborted)loaded(true)});
  return ()=>controller.abort();
 },[open,catalog,tutoring]);
 return {models,catalog};
}

export const lookupReview=(query:object,signal:AbortSignal)=>
 courseAIGateway<Lookup>('course-ai-teaching-receipt',query,signal,remote);
export const generateReview=(query:object,signal:AbortSignal)=>
 courseAIGateway<Result>('course-ai-teaching',query,signal,remote);

export function verifiedAdvice<T>(result:Result,digest:string,question:string,parse:(raw:string,question:string)=>T|null){
 const advice=result?.digest===digest&&typeof result.text==='string'&&parse(result.text,question);
 if(!advice||!Number.isFinite(result.points)||result.points<0)throw Error('建议或回执与原请求不符，请核对积分用量。');
 return {advice,points:result.points};
}
