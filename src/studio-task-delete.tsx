import {useState} from 'react';
import {createPortal} from 'react-dom';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import type {StudioTask} from './studio-tasks';
import {deleteStudioTask} from './studio-tasks';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './studio-task-delete.css';

export function StudioTaskDeleteButton({task,store,user,setStore,notify,onDeleted}:{task:StudioTask;store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;onDeleted?:()=>void}){
 const [open,setOpen]=useState(false);
 const dialog=useDialogKeyboard(open,()=>setOpen(false));
 const remove=()=>{
  const next=deleteStudioTask(store,user,task.id);
  if(next===store){setOpen(false);notify('记录正在生成或已无法访问，请刷新后重试。');return}
  setStore(s=>deleteStudioTask(s,user,task.id));setOpen(false);onDeleted?.();notify(store.school&&task.run?.library?'已从本机移除生成记录':'生成记录已删除');
 };
 return <>
  <button type="button" className="studio-delete-trigger" disabled={task.status==='生成中'} title={task.status==='生成中'?'生成完成后可删除':undefined} onClick={()=>setOpen(true)}>删除</button>
  {open&&createPortal(<div className="overlay studio-delete-overlay" onClick={()=>setOpen(false)}>
   <div ref={dialog} className="modal studio-delete-dialog" role="dialog" aria-modal="true" aria-label="删除生成记录" onClick={e=>e.stopPropagation()}>
    <div className="modal-head"><h2>删除生成记录</h2><button type="button" aria-label="关闭确认" onClick={()=>setOpen(false)}>×</button></div>
    <p>确定删除「{task.courseName} · {task.kind}」的生成记录吗？</p>
    {task.run?.library&&task.run.queued?<>
     {!task.artifactId&&!task.run.failedAttempt&&<p role="alert">后台任务可能仍在运行。删除本地记录不会停止生成或计费。</p>}
     <p className="muted">{store.school?'仅从本机移除记录。云端任务、学习产物和已保存的练习进度仍可找回。':'仅删除本机记录和练习进度。云端任务和学习产物仍可找回。'}</p>
    </>:<>
    {task.run?.backend==='queue'&&!task.artifactId&&!task.run.failedAttempt&&<p role="alert">后台任务可能仍在运行。删除本地记录不会停止生成或计费，也会失去核对进度的入口。</p>}
    <p className="muted">{task.artifactId?'关联的学习产物和该产物的练习记录也会删除。已单独保存的笔记和已提交的实验快照会保留。':'此操作将移除该任务记录。'}删除后无法恢复。</p></>}
    <div className="modal-actions"><button type="button" data-dialog-initial-focus onClick={()=>setOpen(false)}>取消</button><button type="button" className="studio-delete-confirm" onClick={remove}>确认删除</button></div>
   </div>
  </div>,document.body)}
 </>;
}
