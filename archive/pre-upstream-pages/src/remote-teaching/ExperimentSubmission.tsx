import {useEffect,useRef,useState} from 'react';
import {schoolFetch} from '../school-session.ts';
import {Download} from 'lucide-react';
import {experimentInputs,type ExperimentRun} from '../../shared/experiment-api';
import type {Me} from '../../shared/teaching-api';
import {actorKey,base,experimentRunPath} from './client';
import {displayTime} from './Forms';
import type {Fields,Sync,Target} from './use-journal';

type Attachment=ExperimentRun['submissions'][number]['attachments'][number];
function readFile(file:File){
 return new Promise<{name:string;type:string;base64:string}>((resolve,reject)=>{
  const reader=new FileReader();
  reader.onerror=()=>reject(reader.error);
  reader.onload=()=>resolve({name:file.name,type:file.type,base64:String(reader.result).split(',')[1]});
  reader.readAsDataURL(file);
 });
}

export function ExperimentSubmission({run,sync,target,overdue}:{run:ExperimentRun;sync:Sync;target:Target;overdue:boolean}){
 const [files,select]=useState<File[]>([]),[error,warn]=useState(''),[preparing,prepare]=useState(false);
 const row=sync.rows[target.key],f:Fields=row?.fields??{成果说明:'',材料数量:'0',附件:''};
 const missing=!!f.附件&&!files.length,locked=overdue||preparing||sync.busy||!!sync.storageError||!!row?.attempt;
 const count=Number(f.材料数量),indices=Array.from({length:count},(_,i)=>i+1);
 const current=useRef(false);
 useEffect(()=>{current.current=true;return ()=>{current.current=false}},[]);
 function edit(patch:Fields){warn('');sync.edit(target,{...f,...patch})}
 function add(){
  const i=count+1;
  edit({材料数量:String(i),['材料标题'+i]:'',['材料类别'+i]:'实验记录',['材料内容'+i]:''});
 }
 function remove(i:number){
  const next:Fields={...f,材料数量:String(count-1)};
  for(const field of ['材料标题','材料类别','材料内容']){
   for(let j=i;j<count;j++)next[field+j]=next[field+(j+1)];
   delete next[field+count];
  }
  sync.edit(target,next);
 }
 async function submit(){
  if(locked||missing)return;
  if(!f.成果说明.trim()&&!files.length&&!count)return warn('请填写成果说明，或添加材料、附件。');
  if(files.length>5||files.some(v=>!v.size||v.size>5*1024*1024)||files.reduce((n,v)=>n+v.size,0)>20*1024*1024)
   return warn('最多 5 个非空附件，每个不超过 5 MB，合计不超过 20 MB。');
  prepare(true);warn('');
  try{
   const attachments=await Promise.all(files.map(readFile));
   if(!current.current)return;
   const parsed=experimentInputs.expSubmit.safeParse({
    runId:run.id,expectedRevision:run.revision,result:f.成果说明,attachments,
    evidence:indices.map(i=>({title:f['材料标题'+i],kind:f['材料类别'+i],content:f['材料内容'+i]})),
   });
   if(!parsed.success)return warn('请核对佐证材料是否填写完整，以及附件名称、格式和大小是否有效。');
   await sync.send(target,f,{kind:'expSubmit',courseId:run.courseId,body:parsed.data});
  }catch{warn('附件读取失败，请重新选择文件。')}
  finally{if(current.current)prepare(false)}
 }
 return <section className="rt-entry">
  <h3>{run.submissionVersion?'补充并重新提交':'提交实验成果'}</h3>
  {run.submissionVersion>0&&<p>每次提交独立保存，请附上本轮完整成果。</p>}
  <form onSubmit={e=>{e.preventDefault();void submit()}}>
   <fieldset disabled={preparing||!!row?.attempt}>
    <label>成果说明<textarea rows={5} maxLength={10000} value={f.成果说明} onChange={e=>edit({成果说明:e.target.value})}/></label>
    {indices.map(i=><fieldset key={i}><legend>佐证材料 {i}</legend>
     <div className="rt-pair"><label>标题<input required maxLength={200} value={f['材料标题'+i]} onChange={e=>edit({['材料标题'+i]:e.target.value})}/></label>
      <label>类别<input required maxLength={64} value={f['材料类别'+i]} onChange={e=>edit({['材料类别'+i]:e.target.value})}/></label></div>
     <label>内容<textarea required maxLength={16000} value={f['材料内容'+i]} onChange={e=>edit({['材料内容'+i]:e.target.value})}/></label>
     <div><button type="button" onClick={()=>remove(i)}>移除材料</button></div>
    </fieldset>)}
    <div><button type="button" disabled={count>=20} onClick={add}>添加佐证材料</button></div>
    <label>附件<input type="file" multiple aria-label="选择成果附件" onChange={e=>{
     const next=Array.from(e.target.files??[]);select(next);edit({附件:next.map(v=>v.name).join('\n')});
    }}/></label>
    <small>最多 5 个，每个不超过 5 MB，合计不超过 20 MB。发送前只保存文件名，离开后需要重新选择。</small>
    {f.附件&&<p className="rt-copy">{f.附件}</p>}
    {missing&&<div>请重新选择附件，或 <button type="button" onClick={()=>edit({附件:''})}>移除附件记录</button></div>}
   </fieldset>
   {error&&<p role="alert">{error}</p>}
   <button className="rt-primary" disabled={locked||missing}>{preparing?'正在整理成果…':'提交成果'}</button>
  </form>
 </section>;
}

export function ExperimentHistory({me,run,revalidate}:{me:Me;run:ExperimentRun;revalidate:()=>void}){
 const [error,warn]=useState(''),[waiting,setWaiting]=useState('');
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 async function download(file:Attachment){
  if(request.current)return;
  const controller=request.current=new AbortController();
  warn('');setWaiting(file.id);
  try{
   const path=experimentRunPath(run.courseId,run.id)+'/attachments/'+encodeURIComponent(file.id);
   const response=await schoolFetch(base+path,{headers:{'X-Teaching-Actor':actorKey(me)},cache:'no-store',
    credentials:'same-origin',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])});
   if([401,403,404].includes(response.status)){revalidate();return}
   if(!response.ok)throw Error();
   const blob=await response.blob();
   if(controller.signal.aborted)return;
   if(blob.size!==file.size)throw Error();
   const link=document.createElement('a');
   link.href=URL.createObjectURL(blob.slice(0,blob.size,'application/octet-stream'));
   link.download=file.name;
   link.click();
   setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  }catch{if(!controller.signal.aborted)warn('附件下载失败，请刷新后重试。')}
  finally{request.current=null;setWaiting('')}
 }
 return <>{error&&<p role="alert">{error}</p>}{[...run.submissions].sort((a,b)=>b.version-a.version).map(s=>
  <section className="rt-entry" key={s.version}>
   <div className="rt-row rt-end"><h3>实验成果 · 第 {s.version} 版</h3><small>{displayTime(s.submittedAt)} 提交</small></div>
   {s.result&&<p className="rt-copy">{s.result}</p>}
   {s.evidence.map(e=><details key={e.id}><summary>{e.kind} · {e.title}</summary><p className="rt-copy">{e.content}</p></details>)}
   <div className="rt-row">{s.attachments.map(file=><button key={file.id} disabled={!!waiting} aria-label={'下载 '+file.name}
    onClick={()=>void download(file)}><Download/>{waiting===file.id?'下载中…':file.name} · {Math.ceil(file.size/1024)} KB</button>)}</div>
   {run.reviews.filter(r=>r.submissionVersion===s.version).map(r=><div className="rt-feedback" key={r.stage}>
    <strong>{r.stage==='teacher'?'教师初验':'平台终验'} · {r.passed?'通过':'需补充'}</strong>
    <p className="rt-copy">{r.feedback}</p><small>{displayTime(r.reviewedAt)} · {r.reviewerId}</small>
   </div>)}
  </section>)}</>;
}
