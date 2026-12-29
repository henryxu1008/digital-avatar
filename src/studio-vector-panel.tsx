import {useEffect,useRef,useState} from 'react';
import type {CourseIndex,SemanticPair} from '../shared/studio-course.mjs';
import {translate} from './i18n';
type Match={from:number;to:number;score:number};
type Props={index:CourseIndex;part:number;allowed:()=>boolean;complete:(pairs:SemanticPair[])=>void};

// Suggestions are local to this read. They never alter task scopes, chapter
// quotas, prior model receipts, or the teacher's graph.
export function StudioVectorPanel({index,part,allowed,complete}:Props){
 const running=useRef<Worker|null>(null);
 const [progress,setProgress]=useState<number>();
 const [message,setMessage]=useState('');
 const access=useRef(allowed);access.current=allowed;
 function stop(){
  running.current?.terminate();running.current=null;
 }
 useEffect(()=>{setProgress(undefined);setMessage('');return stop},[index,part]);
 function start(){
  if(running.current)return;
  if(!allowed()){setMessage(translate('原资料已不可访问，无法下载全课程大纲。'));return}
  setMessage('');
  function fail(){
   stop();setProgress(undefined);
   setMessage(translate('本机向量模型不可用，仍可查阅术语和章节关系。'));
  }
  try{
   const job=new Worker(new URL('./studio-vector-worker.ts',import.meta.url),{type:'module'});
   running.current=job;setProgress(0);
   job.onerror=e=>{e.preventDefault();fail()};
   job.onmessageerror=fail;
   job.onmessage=({data}:{data:{progress?:number;matches?:Match[]}})=>{
    if(job!==running.current)return;
    if(!access.current()){stop();setProgress(undefined);return}
    if(data.progress!==undefined){setProgress(data.progress);return}
    if(!data.matches){fail();return}
    stop();setProgress(undefined);
    const pairs:SemanticPair[]=[];
    for(const {from,to,score} of data.matches){
     const a=index.chapters[from-1],b=index.chapters[to-1];
     if(!a||!b||a===b||!Number.isFinite(score))continue;
     pairs.push({from,to,kind:'related',left:a.focus||a.section,right:b.focus||b.section,
      term:a.section,other:b.section,reason:translate('本机向量余弦相似度')+' '+score.toFixed(3)+' · '+translate('仅供对照，不代表同义或先修。')});
    }
    complete(pairs);
    setMessage(translate('本机检索完成，候选数')+' '+pairs.length);
   };
   job.postMessage({part,rows:index.chapters});
  }catch{fail()}
 }
 if(index.chapters.length<2)return null;
 if(index.chapters.length>1000)return <small>本机向量检索支持至多 1000 章。</small>;
 return <div className="studio-course-export">
  <small>比较当前册和全课程的章节重点。首次加载约 158 MB，文本仅在本机处理。</small>
  {progress===undefined?<button type="button" onClick={start}>查找语义相近章节</button>:
   <button type="button" onClick={()=>{stop();setProgress(undefined)}}>取消检索 · {progress}%</button>}
  {message&&<small role="status">{message}</small>}
 </div>;
}
