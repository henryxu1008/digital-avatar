import {useRef,useState} from 'react';
import type {Store,User} from './identity';
import {classRosterAccess,rosterCandidates,saveClassRoster,previewRosterImport} from './class-roster';
import {useDialogKeyboard} from './use-dialog-keyboard';
export function ClassRosterEditor({store,user,classId,onClose,onSave}:{store:Store;user:User;classId:string;onClose:()=>void;onSave:(s:Store)=>void}){
 const ctx=classRosterAccess(store,user,classId);
 const [ids,setIds]=useState<string[]>(()=>ctx?[...ctx.cls.studentIds]:[]),[query,setQuery]=useState(''),[onlySelected,setOnlySelected]=useState(false),[error,setError]=useState('');
 const baseline=useRef(ctx?.cls.studentIds.slice()||[]),[conflict,setConflict]=useState(false);
 const [bulk,setBulk]=useState(''),[preview,setPreview]=useState(false),[bulkMessage,setBulkMessage]=useState('');
 const dirty=!!ctx&&(ids.length!==baseline.current.length||ids.some(id=>!baseline.current.includes(id)));
 function close(){if(!(dirty||bulk.trim())||window.confirm('放弃尚未保存的学生名单修改？'))onClose()}
 const ref=useDialogKeyboard(true,close);
 if(!ctx)return null;
 const candidates=rosterCandidates(store,user,classId),visible=candidates.filter(x=>(!onlySelected||ids.includes(x.id))&&[x.name,x.id,x.studentNumber,x.phone].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const removed=ctx.cls.studentIds.filter(id=>!ids.includes(id));
 const missing=ids.filter(id=>!candidates.some(c=>c.id===id));
 const bulkRows=preview?previewRosterImport(store,user,classId,bulk):[];
 function stageBulk(){
  const additions=bulkRows.filter(r=>!r.error&&r.studentId).map(r=>r.studentId!);
  if(bulkRows.length>500||!additions.length)return;
  setIds(old=>[...new Set([...old,...additions])]);setBulk('');setPreview(false);setBulkMessage('已加入待保存名单，请确认后保存。');setError('');
 }
 function save(){
  if(JSON.stringify([...ctx!.cls.studentIds].sort())!==JSON.stringify([...baseline.current].sort())){setConflict(true);setError('学生名单已被其他操作更新，请重新加载后编辑。');return}
  if(bulk.trim()&&!window.confirm('批量名单尚未加入待保存名单。确定忽略批量输入并保存当前名单？'))return;
  if(removed.length&&!window.confirm('移除 '+removed.length+' 名学生后，他们将失去本班课程访问权限。确定保存？'))return;
  const next=saveClassRoster(store,user,classId,ids);if(next===store){setError('名单未保存，请检查学生状态和权限。');return}onSave(next);
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label="管理学生">
 <div className="modal-head"><h2>管理学生</h2><button type="button" onClick={close} aria-label="关闭">×</button></div>
 <p>{ctx.cls.name} · 已选 {ids.length} 人</p><p className="muted">名单决定本班课程访问权限。教师可添加本组织及下级组织学生，已有跨组织学生可保留或移除。</p>
 <label className="field">搜索学生<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="姓名、学号、账号或手机号"/></label>
 <label className="source"><input type="checkbox" checked={onlySelected} onChange={e=>setOnlySelected(e.target.checked)}/>仅显示已选学生</label>
 <details className="table-wrap"><summary>批量添加学生</summary><p className="muted">每行填写学号、账号或手机号，也可读取 UTF-8 文本或 CSV 首列。校验后加入待保存名单。</p>
 <label className="field">学生名单<textarea maxLength={100000} value={bulk} onChange={e=>{setBulk(e.target.value);setPreview(false);setBulkMessage('')}}/></label>
 <label className="field">读取文本文件<input type="file" accept=".txt,.csv,text/plain,text/csv" onChange={async e=>{const file=e.target.files?.[0];if(!file)return;if(file.size>100000){setBulkMessage('文件不能超过 100KB。');return}try{setBulk(await file.text());setPreview(false);setBulkMessage('')}catch{setBulkMessage('文件读取失败。')}e.target.value=''}}/></label>
 <button type="button" disabled={!bulk.trim()} onClick={()=>{setPreview(true);setBulkMessage('')}}>校验名单</button>
 {preview&&<><div className="class-member-list">{bulkRows.map(r=><p key={r.line}>第 {r.line} 行 · {r.value} · {r.error||'可添加'}</p>)}</div>
 {bulkRows.length>500&&<p role="alert">一次最多校验 500 行，请拆分名单。</p>}
 <button type="button" disabled={bulkRows.length>500||!bulkRows.some(r=>!r.error&&r.studentId)} onClick={stageBulk}>加入待保存名单</button></>}
 {bulkMessage&&<p role="status">{bulkMessage}</p>}</details>
 <div className="class-member-list">{visible.map(x=><label className="source" key={x.id}><input type="checkbox" checked={ids.includes(x.id)} onChange={e=>{setIds(e.target.checked?[...ids,x.id]:ids.filter(id=>id!==x.id));setError('')}}/>{x.name} · {x.studentNumber||x.id}{x.status==='停用'?'（已停用）':''}</label>)}{missing.map(id=><label className="source" key={id}><input type="checkbox" checked onChange={()=>setIds(ids.filter(x=>x!==id))}/>未知或无效账号 · {id}（取消勾选以移除）</label>)}{!visible.length&&!missing.length&&<p className="muted">没有匹配的学生。</p>}</div>
 {error&&<p role="alert">{error}</p>}{conflict&&<button onClick={()=>{if((dirty||bulk.trim())&&!window.confirm('重新加载将放弃当前名单修改和批量输入，确定继续？'))return;baseline.current=[...ctx.cls.studentIds];setIds([...ctx.cls.studentIds]);setBulk('');setPreview(false);setBulkMessage('');setConflict(false);setError('')}}>重新加载名单</button>}<div className="modal-actions"><button onClick={close}>取消</button><button className="primary" disabled={!dirty} onClick={save}>保存名单</button></div>
 </div></div>;
}
