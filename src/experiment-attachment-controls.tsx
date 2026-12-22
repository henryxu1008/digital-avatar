import {useState} from 'react';
import type {Store,User} from './identity';
import type {ExperimentAttachment} from './experiments';
import {downloadExperimentFile,experimentAttachmentAccept,experimentFileIssue} from './experiment-attachments';

export function ExperimentAttachmentPicker({files,retained,onFiles,onRetained}:{files:File[];retained:ExperimentAttachment[];onFiles:(f:File[])=>void;onRetained:(a:ExperimentAttachment[])=>void}){
 const [error,setError]=useState('');
 return <section className="experiment-attachment-picker">
  <h3>成果附件</h3><p className="muted">支持文档、图片或 ZIP。最多 5 个，单个 5 MB，总计 20 MB。</p>
  <p className="muted">附件保存在当前浏览器，跨设备查看需接入服务端存储。</p>
  <label className="field">选择附件<input type="file" aria-label="选择成果附件" accept={experimentAttachmentAccept} multiple onChange={e=>{
   const added=Array.from(e.target.files||[]),next=[...files,...added];const issue=experimentFileIssue(next,retained);
   setError(issue||'');if(!issue)onFiles(next);e.target.value='';
  }}/></label>
  {error&&<p role="alert">{error}</p>}
  {[...retained.map((a,i)=>({key:a.id,name:a.name,size:a.size,remove:()=>{onRetained(retained.filter((_,j)=>i!==j));setError('')}})),
    ...files.map((f,i)=>({key:'new-'+i,name:f.name,size:f.size,remove:()=>{onFiles(files.filter((_,j)=>i!==j));setError('')}}))].map(a=><div className="experiment-attachment-row" key={a.key}>
     <span>{a.name} · {(a.size/1024).toFixed(0)} KB</span><button type="button" onClick={a.remove} aria-label={'移除附件 '+a.name}>移除</button>
    </div>)}
 </section>;
}

export function ExperimentAttachmentList({store,user,runId,attachments}:{store:Store;user:User;runId:string;attachments?:ExperimentAttachment[]}){
 const [error,setError]=useState('');
 if(!attachments?.length)return null;
 return <section className="experiment-attachment-list"><h3>成果附件</h3>
  {attachments.map(a=><div className="experiment-attachment-row" key={a.id}><span>{a.name} · {(a.size/1024).toFixed(0)} KB</span>
   <button type="button" onClick={()=>{setError('');void downloadExperimentFile(store,user,runId,a).catch(e=>setError(e instanceof Error?e.message:'下载失败'))}}>下载</button></div>)}
  {error&&<p role="alert">{error}</p>}
 </section>;
}
