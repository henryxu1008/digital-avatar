import {useRef,useState,type PointerEvent} from 'react';
import type {Store,User} from './identity';
import {organizationDescendants} from './identity';
import {classRosterAccess,rosterCandidates,saveClassRoster,previewRosterImport,matchesRosterSearch} from './class-roster';
import {organizationPath} from './organization-tree';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ProfilePhoto} from './profile-photo-field';
import './class-roster-editor.css';

export function downloadRosterTemplate(){
 const url=URL.createObjectURL(new Blob(['\uFEFF学号\r\n'],{type:'text/csv;charset=utf-8'}));
 const link=document.createElement('a');link.href=url;link.download='班级学生名单模板.csv';
 document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function captureButtonPointer(e:PointerEvent<HTMLButtonElement>){
 // Focusing a button can scroll the dialog, moving it before pointer release.
 if(e.button===0)e.currentTarget.setPointerCapture(e.pointerId);
}

export function ClassRosterEditor({store,user,classId,onClose,onSave}:{store:Store;user:User;classId:string;onClose:()=>void;onSave:(s:Store)=>void}){
 const ctx=classRosterAccess(store,user,classId);
 const [ids,setIds]=useState<string[]>(()=>ctx?[...ctx.cls.studentIds]:[]),[query,setQuery]=useState(''),[onlySelected,setOnlySelected]=useState(false),[error,setError]=useState('');
 const baseline=useRef(ctx?.cls.studentIds.slice()||[]),[conflict,setConflict]=useState(false);
 const [bulk,setBulk]=useState(''),[preview,setPreview]=useState(false),[bulkMessage,setBulkMessage]=useState(''),[limit,setLimit]=useState(40);
 const importDetails=useRef<HTMLDetailsElement>(null);
 const fileReadVersion=useRef(0);
 const dirty=!!ctx&&(ids.length!==baseline.current.length||ids.some(id=>!baseline.current.includes(id)));
 function close(){if(!(dirty||bulk.trim())||window.confirm('放弃尚未保存的学生名单修改？'))onClose()}
 const ref=useDialogKeyboard(true,close);
 if(!ctx)return null;
 const candidates=rosterCandidates(store,user,classId);
 const visible=candidates.filter(x=>(!onlySelected||ids.includes(x.id))&&matchesRosterSearch(x,query));
 const removed=ctx.cls.studentIds.filter(id=>!ids.includes(id)),added=ids.filter(id=>!baseline.current.includes(id));
 const admin=ctx.actor.role==='管理端';
 const classOrgs=new Set([ctx.cls.orgId,...organizationDescendants(store,ctx.cls.orgId)]);
 const crossOrg=added.filter(id=>{const student=store.users.find(u=>u.id===id);return !!student&&!classOrgs.has(student.orgId)});
 const missing=ids.filter(id=>!candidates.some(c=>c.id===id));
 const bulkRows=preview?previewRosterImport(store,user,classId,bulk,ids):[];
 const validRows=bulkRows.filter(r=>!r.error&&r.studentId).length;
 async function readFile(file:File){
  const version=++fileReadVersion.current;setPreview(false);
  if(!/\.(csv|txt)$/i.test(file.name)){setBulkMessage('请选择 CSV 或 TXT 文件，当前输入已保留。');return}
  if(file.size>100000){setBulkMessage('文件不能超过 100KB，当前输入已保留。');return}
  try{
   const contents=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
   if(version!==fileReadVersion.current)return;
   setBulk(contents);setBulkMessage(contents.trim()?'文件已读取，请校验名单。':'文件为空，请选择包含学生信息的文件。');
  }catch{if(version===fileReadVersion.current)setBulkMessage('读取失败，请使用 UTF-8 编码的 CSV 或 TXT 文件。当前输入已保留。')}
 }
 function toggle(id:string,checked:boolean){
  setIds(old=>checked?[...new Set([...old,id])]:old.filter(x=>x!==id));setError('');
 }
 function stageBulk(){
  const additions=bulkRows.filter(r=>!r.error&&r.studentId).map(r=>r.studentId!);
  if(bulkRows.length>500||!additions.length)return;
  const unresolved=bulkRows.filter(r=>r.error&&!['名单内重复','已在班级','已在待保存名单'].includes(r.error));
  const originalLines=bulk.split(/\r\n|\n|\r/);
  fileReadVersion.current++;setIds(old=>[...new Set([...old,...additions])]);setBulk(unresolved.map(r=>originalLines[r.line-1]).join('\n'));setPreview(false);
  setBulkMessage('已加入 '+additions.length+' 名学生。'+(unresolved.length?'另有 '+unresolved.length+' 行待处理，已保留在批量输入中。':'请确认后保存。'));
  setError('');setOnlySelected(true);setQuery('');setLimit(40);if(importDetails.current)importDetails.current.open=false;
 }
 function save(){
  if(JSON.stringify([...ctx!.cls.studentIds].sort())!==JSON.stringify([...baseline.current].sort())){setConflict(true);setError('学生名单已被其他操作更新，请重新加载后编辑。');return}
  if(bulk.trim()&&!window.confirm('批量名单尚未加入待保存名单。确定忽略批量输入并保存当前名单？'))return;
  if(crossOrg.length&&!window.confirm('本次将为 '+crossOrg.length+' 名其他组织学生授予本班课程访问权限。确定保存？'))return;
  if(removed.length&&!window.confirm('移除 '+removed.length+' 名学生后，他们将失去本班课程访问权限。确定保存？'))return;
  const next=saveClassRoster(store,user,classId,ids);if(next===store){setError('名单未保存，请检查学生状态和权限。');return}onSave(next);
 }
 function reload(){
  if((dirty||bulk.trim())&&!window.confirm('重新加载将放弃当前名单修改和批量输入，确定继续？'))return;
  fileReadVersion.current++;baseline.current=[...ctx!.cls.studentIds];setIds([...ctx!.cls.studentIds]);setBulk('');setPreview(false);setBulkMessage('');setConflict(false);setError('');
 }
 return <div className="overlay class-workspace-overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
  <div className="modal roster-modal class-workspace-dialog" ref={ref} role="dialog" aria-modal="true" aria-label="管理学生">
   <div className="roster-header">
    <div className="roster-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v1"/></svg></div>
    <div className="roster-heading"><h2>管理学生</h2><p>{ctx.cls.name} <span>·</span> {organizationPath(store,ctx.cls.orgId)||'未知组织'}</p></div>
    <button type="button" className="roster-close" onClick={close} aria-label="关闭">×</button>
   </div>
   <div className="roster-body">
    <p className="roster-intro">{admin?'管理员可选择全校启用学生。跨组织授权前请核对班级和学生所属组织。':'选择本班学生以授予课程访问权限。可添加本班所属组织及其下级组织的启用学生，已有跨组织学生可保留或移除。'}</p>
    <div className="roster-toolbar">
     <div className="roster-search"><label htmlFor="roster-student-search">搜索学生</label><div className="roster-search-input"><input id="roster-student-search" value={query} onChange={e=>{setQuery(e.target.value);setLimit(40)}} placeholder="姓名、学号、账号或手机号"/>{query&&<button type="button" aria-label="清除学生搜索" onClick={()=>{setQuery('');setLimit(40)}}>×</button>}</div></div>
     <div className="roster-tabs" aria-label="名单范围">
      <button type="button" aria-pressed={!onlySelected} onClick={()=>{setOnlySelected(false);setLimit(40)}}>全部学生 <b>{candidates.length}</b></button>
      <button type="button" aria-pressed={onlySelected} onClick={()=>{setOnlySelected(true);setLimit(40)}}>已选学生 <b>{ids.length}</b></button>
     </div>
    </div>
    <details className="roster-import" ref={importDetails}>
     <summary><span>批量添加学生</span><small>文本 / CSV</small></summary>
     <div className="roster-import-body">
      <p>每行填写一名已有学生的学号、账号或手机号，也可读取 UTF-8 文本或 CSV 首列。{admin?'可添加全校启用学生。':'仅可添加本组织及下级组织的学生。'}一次最多 500 行。</p>
      <div className="roster-template"><button type="button" onClick={downloadRosterTemplate}>下载名单模板（CSV）</button><small>在首列填写学号，也可填写账号或手机号。使用表格软件时请将该列设为文本，保留前导零。</small></div>
      <label className="field">学生名单<textarea maxLength={100000} rows={4} placeholder="每行填写一名学生" value={bulk} onChange={e=>{fileReadVersion.current++;setBulk(e.target.value);setPreview(false);setBulkMessage('')}}/></label>
      <label className="roster-file">读取文本文件<input type="file" accept=".txt,.csv,text/plain,text/csv" onChange={e=>{const input=e.currentTarget,file=input.files?.[0];if(!file)return;input.value='';input.blur();void readFile(file)}}/></label>
      <button type="button" onPointerDown={captureButtonPointer} disabled={!bulk.trim()} onClick={()=>{setPreview(true);setBulkMessage('')}}>校验名单</button>
      {preview&&<><p role="status">可添加 {validRows} 行，需处理 {bulkRows.length-validRows} 行。{!bulkRows.length&&'请填写学生信息，模板表头不计入名单。'}</p>
       <div className="roster-import-results">{bulkRows.slice(0,500).map(r=><p key={r.line}>第 {r.line} 行 · {r.value||'空白'} <span>{r.error||'可添加'}</span></p>)}</div>
       {bulkRows.length>500&&<p role="alert">一次最多校验 500 行，请拆分名单。</p>}
       <button type="button" onPointerDown={captureButtonPointer} disabled={bulkRows.length>500||!validRows} onClick={stageBulk}>加入待保存名单</button></>}
     </div>
    </details>
    {bulkMessage&&<p className="roster-import-status" role="status">{bulkMessage}</p>}
    <div className="roster-list-head"><span>{onlySelected?'已选名单':'可选学生'}</span><small>{visible.length} 人</small></div>
    <div className="roster-list" role="group" aria-label="学生选择列表">
     {visible.slice(0,limit).map(x=><label className={'roster-person'+(ids.includes(x.id)?' is-selected':'')} key={x.id}>
      <input type="checkbox" aria-label={x.name+' · '+(x.studentNumber||x.id)} checked={ids.includes(x.id)} onChange={e=>toggle(x.id,e.target.checked)}/>
      <ProfilePhoto className="roster-avatar" photo={x.profilePhoto} name={x.name}/>
      <span className="roster-person-info"><b>{x.name}</b><small>{x.studentNumber?'学号 '+x.studentNumber+' · ':''}{x.id} · {organizationPath(store,x.orgId)||'未知组织'}</small></span>
      {x.status==='停用'&&<span className="roster-status">已停用</span>}
      {admin&&!classOrgs.has(x.orgId)&&<span className="roster-status">跨组织</span>}
     </label>)}
     {missing.map(id=><label className="roster-person is-selected" key={id}><input type="checkbox" checked onChange={()=>toggle(id,false)}/><span className="roster-person-info">未知或无效账号 · {id}（取消勾选以移除）</span></label>)}
     {!visible.length&&!missing.length&&<div className="roster-empty"><b>{!candidates.length?'本班暂无可选学生':query?'没有匹配的学生':onlySelected?'尚未选择学生':'暂无可选学生'}</b><small>{!candidates.length?(admin?'请在用户管理中新增或启用学生账号，并核对所属组织。':'请联系管理员，在用户管理中核对学生账号是否启用、所属组织是否为本班组织或其下级组织，并检查班级所属组织。'):query?'请尝试姓名、学号、账号或手机号，也可清除筛选查看全部学生。':onlySelected?'切换至全部学生进行选择。':'请核对班级所属组织和学生账号状态。'}</small>{(query||onlySelected)&&<button type="button" onClick={()=>{setQuery('');setOnlySelected(false);setLimit(40)}}>查看全部学生</button>}</div>}
     {visible.length>limit&&<button type="button" className="roster-more" onClick={()=>setLimit(n=>n+40)}>加载更多（{Math.min(limit,visible.length)}/{visible.length}）</button>}
    </div>
    {error&&<p className="roster-error" role="alert">{error}</p>}
    {conflict&&<button type="button" onClick={reload}>重新加载名单</button>}
   </div>
   <div className="roster-footer"><div aria-live="polite"><b>已选 {ids.length} 人</b><small>{dirty?'待保存 · 新增 '+added.length+' 人，移除 '+removed.length+' 人':'名单尚未修改'}</small></div>
    <div className="roster-footer-actions"><button type="button" onClick={close}>取消</button><button type="button" className="primary" disabled={!dirty} onClick={save}>保存名单</button></div>
   </div>
  </div>
 </div>;
}
