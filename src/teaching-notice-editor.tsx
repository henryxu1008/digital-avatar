import {useRef,useState,useEffect} from 'react';
import type {RefObject} from 'react';
import type {Store,Classroom} from './identity';
import type {AnnouncementMedia} from './announcement-media';
import {announcementMediaKind,announcementMediaLimit,saveAnnouncementMedia,removeAnnouncementMedia} from './announcement-media';
import {AnnouncementMediaView} from './announcement-editor';
import {organizationPath} from './organization-tree';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './announcement-editor.css';
import './teaching-notice-editor.css';

type Props={store:Store;classes:Classroom[];initialClassId?:string;leaveGuard:RefObject<(()=>boolean)|null>;onClose:()=>void;onPublish:(classIds:string[],title:string,message:string,media:AnnouncementMedia[])=>boolean};
export function TeachingNoticeEditor({store,classes,initialClassId,leaveGuard,onClose,onPublish}:Props){
 const [classIds,setClassIds]=useState<string[]>(()=>{const id=classes.find(c=>c.id===initialClassId)?.id||classes[0]?.id;return id?[id]:[]});
 const [title,setTitle]=useState(''),[message,setMessage]=useState(''),[files,setFiles]=useState<File[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[discard,setDiscard]=useState(false),[preview,setPreview]=useState(false),[query,setQuery]=useState('');
 const initial=useRef(classIds.slice().sort().join('|')),selectedClasses=classes.filter(c=>classIds.includes(c.id)),dirty=!!title.trim()||!!message.trim()||files.length>0||classIds.slice().sort().join('|')!==initial.current;
 const close=()=>{if(busy)return;if(dirty)setDiscard(true);else onClose()};
 const dialog=useDialogKeyboard(true,()=>discard?setDiscard(false):close());
 useEffect(()=>{
  const guard=()=>!dirty&&!busy||!busy&&window.confirm('通知尚未发布，确认放弃？');
  leaveGuard.current=guard;return()=>{if(leaveGuard.current===guard)leaveGuard.current=null};
 },[dirty,busy,leaveGuard]);
 useEffect(()=>{
  if(!dirty&&!busy)return;
  const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};
  window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);
 },[dirty,busy]);
 const courses=store.courses.filter(c=>classIds.includes(c.classId));
 const recipients=new Set(store.users.filter(u=>u.role==='学生端'&&u.status==='启用'&&selectedClasses.some(c=>c.studentIds.includes(u.id))).map(u=>u.id)).size;
 const matches=classes.filter(c=>[c.name,c.id,organizationPath(store,c.orgId),...store.courses.filter(x=>x.classId===c.id).map(x=>x.name)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 function add(list:FileList|null){
  if(!list)return;const next=Array.from(list);
  if(files.length+next.length>3){setError('最多添加 3 个媒体文件。');return}
  if(next.some(f=>!announcementMediaKind(f.name)||!f.size||f.size>announcementMediaLimit||f.name.length>200)){setError('请选择支持的图片、音频或视频，每个不超过 10 MB。');return}
  setFiles([...files,...next]);setError('');
 }
 async function publish(){
  if(busy||!classIds.length||!recipients||!title.trim()||!message.trim())return;
  setBusy(true);setError('');const added:AnnouncementMedia[]=[];
  try{
   for(const file of files)added.push(await saveAnnouncementMedia(file));
   if(!onPublish(classIds,title,message,added))throw Error('发布失败，请检查班级授权及内容。');
  }catch(e){await Promise.all(added.map(m=>removeAnnouncementMedia(m.id).catch(()=>{})));setError(e instanceof Error?e.message:'媒体保存失败。')}
  finally{setBusy(false)}
 }
 return <div className="overlay"><div ref={dialog} className="announcement-dialog" role="dialog" aria-modal="true" aria-label="发布学习通知">
  <div className="announcement-dialog-head"><div><h2>发布学习通知</h2><p>选择授权班级，编辑内容并预览学生收到的通知。</p></div><button className="announcement-close" aria-label="关闭通知编辑" disabled={busy} onClick={close}>×</button></div>
  {discard?<div className="announcement-discard"><h3>放弃未保存的通知？</h3><p>已填写的内容和媒体将不会发布。</p><div className="announcement-actions"><button onClick={()=>setDiscard(false)}>继续编辑</button><button className="danger" onClick={onClose}>放弃修改</button></div></div>:
   <div className="announcement-dialog-body">
    <div className="announcement-mobile-toggle"><button onClick={()=>setPreview(!preview)}>{preview?'返回编辑':'查看预览'}</button></div>
    <div className={'announcement-form'+(preview?' mobile-hidden':'')}>
     <section><h3>接收班级</h3>
      {classes.length>5&&<label className="field">搜索班级<input type="search" value={query} disabled={busy} placeholder="班级、编号、组织或课程" onChange={e=>setQuery(e.target.value)}/></label>}
      {!!query.trim()&&<small className="announcement-count">匹配 {matches.length} 个班级，已选班级会保留。</small>}
      <div className="announcement-class-toolbar"><strong>授权班级</strong><span>已选 {classIds.length} / {classes.length}</span><button type="button" disabled={busy||!matches.length} onClick={()=>setClassIds(old=>matches.every(c=>old.includes(c.id))?old.filter(id=>!matches.some(c=>c.id===id)):[...new Set([...old,...matches.map(c=>c.id)])])}>{matches.length&&matches.every(c=>classIds.includes(c.id))?'取消选择结果':'选择筛选结果'}</button></div>
      <div className="announcement-class-list" role="group" aria-label="选择接收班级">{matches.map(c=>{const checked=classIds.includes(c.id),count=store.users.filter(u=>u.role==='学生端'&&u.status==='启用'&&c.studentIds.includes(u.id)).length;return <label className={'announcement-class-option'+(checked?' selected':'')} key={c.id}><input type="checkbox" checked={checked} disabled={busy} onChange={()=>setClassIds(old=>checked?old.filter(id=>id!==c.id):[...old,c.id])}/><span><b>{c.name}</b><small>{c.id} · {organizationPath(store,c.orgId)||'未设置组织'} · {count} 位启用学生</small></span></label>})}{!matches.length&&<p className="muted">{classes.length?'没有匹配的班级。':'暂无授权班级。'}</p>}</div>
      {!!selectedClasses.length&&<div className="teaching-class-summary"><b>通知范围概览</b>
       <p>覆盖 {selectedClasses.length} 个班级 · {recipients} 位不重复的启用学生</p>
       <p>关联课程 · {courses.map(c=>c.name).filter((name,i,all)=>all.indexOf(name)===i).join('、')||'暂无关联课程'}</p>
       {!recipients&&<p role="status">已选班级暂无启用学生，请调整班级选择或先维护学生名单。</p>}
      </div>}
     </section>
     <section><h3>通知内容</h3><label className="field">通知标题<input value={title} maxLength={80} disabled={busy} placeholder="例如：公共经济学第三章作业提醒" onChange={e=>setTitle(e.target.value)}/></label>
      <label className="field">正文<textarea rows={6} maxLength={1000} value={message} disabled={busy} placeholder="填写课程安排、作业提醒或其他教学事项" onChange={e=>setMessage(e.target.value)}/></label>
      <small className="announcement-count">{message.length} / 1000 字</small></section>
     <section><h3>媒体附件 <small>{files.length} / 3</small></h3>
      <label className="announcement-upload-zone"><span><b>选择图片、音频或视频</b><small>最多 3 个文件，每个不超过 10 MB</small></span>
       <input type="file" aria-label="图片、音频或视频" accept=".png,.jpg,.jpeg,.gif,.webp,.mp3,.wav,.m4a,.ogg,.mp4,.webm,.mov" multiple disabled={busy||files.length>=3} onChange={e=>{add(e.target.files);e.target.value=''}}/>
      </label>
      {files.map((f,i)=><div className="announcement-file" key={i}><span>{f.name}</span><button aria-label={'移除 '+f.name} disabled={busy} onClick={()=>setFiles(files.filter((_,n)=>n!==i))}>移除</button></div>)}
     </section>
    </div>
    <div className={'announcement-preview-wrap'+(!preview?' desktop-preview':'')}><div className="announcement-preview-heading">学生通知预览</div>
     <div className="announcement-preview-card"><span className="announcement-preview-tag">教学通知</span><h3>{title.trim()||'通知标题将在这里显示'}</h3>
      <small>{selectedClasses.length?selectedClasses.map(c=>c.name).join('、'):'未选择班级'} · {selectedClasses.length} 个班级 · {recipients} 位学生</small><p>{message.trim()||'通知内容将在这里显示。'}</p>
      {files.map((f,i)=><AnnouncementMediaView key={i} file={f}/>)}
     </div>
    </div>
   </div>}
  {error&&<p role="alert" className="announcement-error">{error}</p>}
  {!discard&&<div className="announcement-dialog-footer"><button disabled={busy} onClick={close}>取消</button>
   <button className="primary" disabled={busy||!classIds.length||!recipients||!title.trim()||!message.trim()} onClick={()=>void publish()}>{busy?'发布中…':'发布通知'}</button></div>}
 </div></div>;
}
