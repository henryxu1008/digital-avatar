import {useEffect,useRef,useState} from 'react';
import {z} from 'zod';
import {fileExtensions,type FilePurpose,type FileStatus} from '../../shared/resource-files.ts';
import {resourcePath,resourceSchema,type ResourceInput,type ResourceKind} from '../../shared/resource-api.ts';
import {packageLimits} from '../skill-package.ts';
import {errorMessage,TeachingError} from './client.ts';
import {blank,type EditDraft} from './resource-journal.ts';
import {fileBytes,upload,cancelUpload,inspectUpload,type Upload} from './resource-transfers.ts';
import {kinds,LibraryChoice,ResourcePins,RunChoice,type Session,useAuthorized} from './ResourceChoices';

type Props={
 session:Session;draft:EditDraft;locked:boolean;conflict:boolean;
 change:(draft:EditDraft)=>Promise<boolean>;cancel:()=>void;save:()=>void;review:(draft:EditDraft)=>void;
};

const purposeFor=(kind:ResourceKind):FilePurpose=>kind==='voice'||kind==='officialAvatar'?'avatar':
 kind==='workspace'?'workspace':kind==='skill'?'skill':'knowledge';

export default function ResourceEditor({session,draft,locked,change,save,cancel,review,conflict}:Props){
 const {body}=draft,{kind}=body;
 const official=session.me.role==='管理端';
 const {data:latest,error}=useAuthorized(session,conflict&&body.resourceId?resourcePath+'/'+body.resourceId:undefined,resourceSchema);
 const [progress,report]=useState<{phase:string;done:number;total:number}>(),[message,notify]=useState('');
 const active=useRef<AbortController|undefined>(undefined);
 const purpose=purposeFor(kind);
 const extensions=fileExtensions[purpose].filter(ext=>purpose!=='avatar'||['mp3','wav'].includes(ext)===(kind==='voice'));
 const needsLibrary=official||kind==='knowledge',needsFile=['knowledge','skill','workspace'].includes(kind);
 const valid=!!body.title.trim()&&(!needsLibrary||body.library)&&(!needsFile||body.fileId)&&
  (kind!=='voice'||body.fileId||body.text.trim())&&(!['note','officialAvatar'].includes(kind)||body.text.trim())&&
  (!body.runId||z.uuid().safeParse(body.runId).success);
 const update=(patch:Partial<ResourceInput>)=>void change({...draft,body:{...body,...patch}});
 useEffect(()=>()=>active.current?.abort(),[]);
 async function transfer(task:File|'verify'|'cancel'){
  if(active.current||locked)return;
  notify('');
  const controller=new AbortController(),{signal}=controller;
  active.current=controller;
  report({phase:'正在核对原件',done:0,total:1});
  let record=draft.upload;
  async function remember(session:Upload){
   signal.throwIfAborted();
   record=session;
   if(!await change({...draft,upload:session}))throw Error('Storage unavailable');
  }
  try{
   let status:FileStatus;
   if(typeof task==='string'){
    if(!record)return;
    if(!await change(draft)||signal.aborted)return;
    status=await (task==='cancel'?cancelUpload:inspectUpload)(session.me,record,signal);
   }else{
    if(kind==='skill'&&task.size>packageLimits.zipBytes)throw new TeachingError(400,'技能包不能超过 10 MiB。');
    if(kind==='skill'&&task.name!=='SKILL.md'&&!task.name.toLowerCase().endsWith('.zip'))
     throw new TeachingError(400,'单文件技能包的文件名必须是 SKILL.md。');
    if(!extensions.includes(task.name.slice(task.name.lastIndexOf('.')+1).toLowerCase()))
     throw new TeachingError(400,'请选择当前资源支持的文件类型。');
    status=await upload(session.me,task,purpose,record,signal,(phase,done,total)=>report({phase,done,total}),remember);
   }
   signal.throwIfAborted();
   if(status.status==='ready'){
    await change({...draft,upload:undefined,fileName:status.name,
     body:{...body,fileId:status.fileId,title:body.title||status.name.slice(0,120)}});
   }else if(status.status==='uploading'){
    if(record&&!record.fileId)await remember({...record,fileId:status.fileId});
    notify('已核对 '+status.received.length+' 个分片，请重新选择同一文件继续。');
   }else{
    await change({...draft,upload:undefined});notify('上传已取消或已过期，请重新选择文件。');
   }
  }catch(e){
   if(!signal.aborted){
    if(record&&!record.fileId&&e instanceof TeachingError&&[400,403,409,413,415,422].includes(e.status)&&
      (!draft.upload||typeof task==='string'))await change({...draft,upload:undefined});
    notify(errorMessage(e));
   }
  }finally{active.current=undefined;report(undefined)}
 }
 const disabled=locked||!!progress;
 const types:ResourceKind[]=official?['knowledge','skill','officialAvatar']:['knowledge','skill','note','voice','workspace'];
 return <>
  {conflict&&<div className="rs-warn">
   <h3>保存冲突，已保留本机草稿</h3>
   {latest&&<><p>服务器版本 {latest.revision} · {latest.title} · {latest.file?.name}</p>
    <p className="rt-copy">{latest.text}</p>
    <button disabled={disabled||!latest.canEdit} onClick={()=>review({...draft,body:{...body,expectedRevision:latest.revision}})}>
     已对比，基于最新版本继续编辑
    </button></>}
   {error&&<p>{error}</p>}
   {body.resourceId&&<button disabled={disabled} onClick={()=>review({...draft,body:{...body,resourceId:undefined,expectedRevision:0,published:false}})}>
    改为新建资源
   </button>}
   <p>请核对归属库、文件与各项关联版本。保存会提交本机草稿中的全部字段。</p>
  </div>}
  <fieldset disabled={disabled} className="rs-fields">
   <label>资源类型<select aria-label="资源类型" disabled={!!body.resourceId||!!draft.upload||!!body.fileId}
     value={kind} onChange={e=>{
      const next=blank(e.target.value as ResourceKind);
      notify('');void change({...next,body:{...next.body,title:body.title,text:body.text}});
     }}>
     {types.map(k=><option key={k} value={k}>{kinds[k]}</option>)}
   </select></label>
   {needsLibrary&&<LibraryChoice session={session} selected={body.library} change={library=>update({library})}/>}
   <label className="rs-full">资源标题<input aria-label="资源标题" required maxLength={120} value={body.title}
    onChange={e=>update({title:e.target.value})}/></label>
   {kind!=='note'&&<div className="rs-full rs-upload">
    {draft.fileName&&<p>已核对原件 · {draft.fileName}</p>}
    {draft.upload&&<p>待续传 · {draft.upload.body.name} · {fileBytes(draft.upload.body.size)}</p>}
    <label>{draft.upload?'重新选择同一文件续传':draft.fileName?'替换原件':'选择原件'}
     <input aria-label="选择原件" type="file" accept={extensions.map(e=>'.'+e).join(',')}
      onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void transfer(file)}}/>
    </label>
    <small>{kind==='skill'?'请选择带 YAML 头的 SKILL.md 或含该文件的 ZIP，最多 10 MiB。保存不会执行脚本。':
     '最多 500 MB。中断后重新选择原文件，校验摘要后只补传缺少的分片。'}</small>
    {draft.upload&&<div className="rt-row">
     <button onClick={()=>void transfer('verify')}>核对上传</button>
     <button onClick={()=>void transfer('cancel')}>取消上传</button>
    </div>}
    {message&&<p role="alert">{message}</p>}
   </div>}
   <label className="rs-full">{kind==='voice'?'音色别名或说明':'正文与说明'}
    <textarea aria-label="正文与说明" rows={4} maxLength={100000} value={body.text} onChange={e=>update({text:e.target.value})}/>
   </label>
   {kind==='workspace'&&session.me.role==='学生端'&&
    <RunChoice session={session} value={body.runId} change={runId=>update({runId})}/>}
   {(kind==='knowledge'||kind==='note')&&<label className="rs-check rs-full">
    <input type="checkbox" checked={body.indexed} onChange={e=>update({indexed:e.target.checked})}/>
    {kind==='note'?'允许此版本私人笔记进入本人检索':'将原件加入授权范围内的检索'}
   </label>}
   {kind==='officialAvatar'&&<div className="rs-full"><ResourcePins session={session} links={body.links} change={links=>update({links})}/></div>}
   {official&&<label className="rs-check rs-full"><input type="checkbox" checked={body.published}
    onChange={e=>update({published:e.target.checked})}/>确认依照官方知识库的开放范围发布当前版本</label>}
  </fieldset>
  {progress&&<div role="status" className="rt-row">
   {progress.phase}<progress value={progress.done} max={progress.total}/>
   <button onClick={()=>active.current?.abort()}>暂停上传</button>
  </div>}
  <div className="rt-row">
   <button className="rt-primary" disabled={!valid||disabled||!!draft.upload||conflict&&!!body.resourceId&&latest?.revision!==body.expectedRevision}
    onClick={save}>保存资源</button>
   <button disabled={disabled||!!draft.upload} onClick={cancel}>放弃草稿</button>
  </div>
 </>;
}
