import {canManageAdminPage} from './admin-roles';
import {useState} from 'react';
import type {Store,User} from './identity';
import {isFull} from './identity';
import {previewClassImport,requestClassImport,classImportsFor,reviewClassImport} from './class-import';
export function ClassImportPanel({store,user,classId,setStore,notify}:{store:Store;user:User;classId:string;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const [text,setText]=useState(''),[preview,setPreview]=useState(false),[reasons,setReasons]=useState<Record<string,string>>({});
 const rows=previewClassImport(store,user,classId,text),requests=classImportsFor(store,user,classId);
 function submit(){const next=requestClassImport(store,user,classId,text);if(next===store){notify('无可提交身份，或已在待审批名单中');return}setStore(next);setText('');setPreview(false);notify('导入申请已提交，管理员审批后生效')}
 function review(id:string,approve:boolean){const next=reviewClassImport(store,user,id,approve,reasons[id]||'');if(next===store){notify('审批失败，请核查身份及班级授权');return}setStore(next);setReasons(old=>({...old,[id]:''}));notify(approve?'名单已加入班级':'申请已拒绝')}
 return <details className="table-wrap"><summary>批量导入与审批</summary><p className="muted">每行填写一个学生账号或手机号，支持首列为账号的文本文件。教师提交申请，管理员审批后生效。</p>
 <label className="field">导入名单<textarea maxLength={100000} value={text} onChange={e=>{setText(e.target.value);setPreview(false)}}/></label>
 <label className="field">读取 UTF-8 文本或 CSV<input type="file" accept=".txt,.csv,text/plain,text/csv" onChange={async e=>{const f=e.target.files?.[0];if(!f)return;if(f.size>100000){notify('文件不能超过 100KB');return}try{setText(await f.text());setPreview(false)}catch{notify('文件读取失败')}}}/></label>
 <button disabled={!text.trim()} onClick={()=>setPreview(true)}>校验名单</button>
 {preview&&<><div className="class-member-list">{rows.map(r=><div className="class-course-line" key={r.line}><span>第 {r.line} 行 · {r.value}</span><small>{r.error||'可导入 · '+r.studentId}</small></div>)}</div><button className="primary" disabled={!rows.some(r=>!r.error)} onClick={submit}>提交有效名单</button></>}
 <h3>导入申请</h3>{requests.map(r=><article className="studio-task-row" key={r.id}><div><b>{r.studentIds.length} 人 · {r.status}</b><small>{r.studentIds.join('、')} · {r.reason||r.requesterId}</small></div>{canManageAdminPage(store,user,'课程与班级')&&r.status==='待审批'&&<div><label className="field">审批说明<input maxLength={500} value={reasons[r.id]||''} onChange={e=>setReasons(old=>({...old,[r.id]:e.target.value}))}/></label><div className="actions"><button disabled={!reasons[r.id]?.trim()} onClick={()=>review(r.id,false)}>拒绝</button><button disabled={!reasons[r.id]?.trim()} onClick={()=>review(r.id,true)}>通过</button></div></div>}</article>)}
 {!requests.length&&<p className="muted">暂无申请</p>}</details>
}
