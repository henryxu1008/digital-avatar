import {useMemo} from 'react';
import {useRead} from './artifact-reader';
import {activityPartial} from './activity-records';
import {experimentContext} from './experiment-context';
import {readExperimentPage,type ExperimentFilter,scheduleConflict,type ScheduleCheck} from './experiment-page';
import type {Store,User} from './identity';

export function useExperimentPage(store:Store,user:User,options:ExperimentFilter,enabled=true){
 const base=experimentContext(store)?.base??store;
 const partial=activityPartial(base,'experimentRuns');
 const key=JSON.stringify(options);
 const request=useMemo(()=>partial&&enabled?(signal:AbortSignal)=>readExperimentPage(base,user,options,signal):
  undefined,[base,user.id,key,partial,enabled]);
 return {...useRead(request),partial};
}
type Window={count:number;size:number;index:number};
export function ExperimentPager({page,change}:{page?:Window;change:(page:number)=>void}){
 if(!page||page.count<=page.size)return null;
 const pages=Math.ceil(page.count/page.size);
 return <div className="actions">
  <span className="muted">{page.count} · {page.index+1} / {pages}</span>
  <button type="button" disabled={!page.index} onClick={()=>change(page.index-1)}>上一页</button>
  <button type="button" disabled={page.index>=pages-1} onClick={()=>change(page.index+1)}>下一页</button>
 </div>;
}
export function ExperimentReadStatus({read}:{read:Pick<ReturnType<typeof useExperimentPage>,'error'|'loading'|'retry'>}){
 if(read.loading)return <p role="status">正在读取目录…</p>;
 return read.error?<p role="alert">{read.error} <button onClick={read.retry}>重试</button></p>:null;
}

export function useScheduleConflict(store:Store,user:User,input?:ScheduleCheck){
 const base=experimentContext(store)?.base;
 const key=JSON.stringify(input);
 const read=useRead(useMemo(()=>base&&input&&(input.members.length||input.jobId)?
  (signal:AbortSignal)=>scheduleConflict(base,user,input,signal):undefined,[base,user.id,key]));
 return read.error||read.data;
}
