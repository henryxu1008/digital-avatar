import {useEffect,useRef,useState} from 'react';
import type {Classroom,Course,User} from './identity';
import {courseTeacherIds} from './identity';
import {classTeacherIds} from './class-teachers';
import {previewRosterImport,rosterImportLines} from './class-roster';
import {downloadRosterTemplate} from './class-roster-editor';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {queryDirectory,readDirectoryItem,readDirectoryItems} from './directory-management';
import {MemberField,directoryError,type Access,type ManagedFields} from './directory-manager-fields';

type Props=Access&{managed:ManagedFields;onClose:()=>void};
export function CourseTeachers({store,user,course,managed,onClose,onSave}:Props&{course:Course;onSave:(row:Course)=>void}){
 const [cls,setClass]=useState<Classroom>(),[ids,setIds]=useState<string[]>([]),[error,setError]=useState('');
 const dialog=useDialogKeyboard(true,onClose);
 useEffect(()=>{
  let active=true;
  readDirectoryItem(store,user,'classes',course.classId).then(found=>{
   if(!active)return;
   if(!found){setError('班级不存在。');return}
   setClass(found.row);setIds(courseTeacherIds({...store,classes:[found.row]},course));
  },e=>{if(active)setError(directoryError(e))});
  return ()=>{active=false};
 },[course]);
 return <div className="overlay"><div ref={dialog} role="dialog" aria-modal="true" aria-label="分配授课教师" className="modal dm-dialog">
  <h2>分配授课教师</h2><p>{course.name} · {cls?.name}</p>
  {cls&&<MemberField {...{store,user,ids}} role="教师端" allowed={classTeacherIds(cls)} onChange={setIds}/>}
  {error&&<p role="alert">{error}</p>}{managed.feedback}
  <div className="modal-actions"><button onClick={onClose}>取消</button>
  <button className="primary" disabled={!cls||!ids.length||managed.busy} onClick={()=>onSave({...course,teacherIds:ids})}>保存</button></div>
 </div></div>;
}

type Preview=ReturnType<typeof previewRosterImport>;
export function DirectoryRoster({store,user,cls,managed,onClose,onSave}:Props&{cls:Classroom;onSave:(value:Classroom)=>void}){
 const [ids,setIds]=useState(cls.studentIds),[text,setText]=useState(''),[preview,setPreview]=useState<Preview>();
 const [error,setError]=useState(''),[checking,setChecking]=useState(false);
 const version=useRef(0);
 const selected=new Set(ids),original=new Set(cls.studentIds);
 const added=ids.filter(id=>!original.has(id)),removed=cls.studentIds.filter(id=>!selected.has(id));
 const dirty=added.length+removed.length>0;
 const close=()=>{if(!checking&&(!dirty&&!text||window.confirm('放弃尚未保存的学生名单修改？')))onClose()};
 const dialog=useDialogKeyboard(true,close);
 function change(value:string){version.current++;setText(value);setPreview(undefined);setError('')}
 async function upload(file:File){
  const ticket=++version.current;
  if(!/\.(txt|csv)$/i.test(file.name)||file.size>100000){setError('请选择不超过 100KB 的 CSV 或 TXT 文件。');return}
  try{
   const value=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
   if(ticket===version.current)change(value);
  }catch{if(ticket===version.current)setError('读取失败，请使用 UTF-8 编码的 CSV 或 TXT 文件。当前输入已保留。')}
 }
 async function validate(){
  const lines=rosterImportLines(text);
  if(lines.length>500){setError('一次最多校验 500 行，请拆分名单。');return}
  const keys=[...new Set(lines.filter(l=>!l.invalid&&l.value).map(l=>l.value.normalize('NFKC').replace(/\s+/g,'')))];
  const users=new Map<string,User>([[user.id,user]]);
  setError('');setChecking(true);
  const ticket=++version.current;
  try{
   // Fetch only matching rows. Keep ambiguous identifiers visible to
   // the same CSV validator used by the in-memory roster.
   for(let i=0;i<keys.length;i+=12){
    const pages=await Promise.all(keys.slice(i,i+12).map(value=>queryDirectory(store,user,'users',{by:'studentIdentifier',value,status:'启用',limit:2})));
    for(const page of pages)for(const item of page.rows)users.set(item.id,item.row);
   }
   if(ticket===version.current)setPreview(previewRosterImport({...store,users:[...users.values()],classes:[cls]},user,cls.id,text,ids));
  }catch(e){setError(directoryError(e))}finally{setChecking(false)}
 }
 const valid=preview?.flatMap(r=>r.studentId&&!r.error?[r.studentId]:[])??[];
 function stage(){
  const lines=text.split(/\r\n?|\n/);
  change((preview??[]).filter(r=>r.error&&!['名单内重复','已在班级','已在待保存名单'].includes(r.error)).map(r=>lines[r.line-1]).join('\n'));
  setIds(current=>[...new Set([...current,...valid])]);
 }
 async function save(){
  if(checking||managed.busy)return;
  if(text.trim()&&!window.confirm('批量名单尚未加入待保存名单。确定忽略批量输入并保存当前名单？'))return;
  setChecking(true);setError('');
  try{
   let outside=0;
   for(let start=0;start<added.length;start+=48){
    const group=added.slice(start,start+48);
    const members=await readDirectoryItems(store,user,'users',group);
    if(group.length!==members.length||members.some(({row})=>row.status!=='启用'||row.role!=='学生端'))throw Error('名单未保存，请检查学生状态和权限。');
    outside+=members.filter(({row})=>row.orgId!==cls.orgId).length;
   }
   if(outside&&!window.confirm('本次将为 '+outside+' 名所属组织不同的学生授予本班课程访问权限。确定保存？'))return;
   if(removed.length&&!window.confirm('移除 '+removed.length+' 名学生后，他们将失去本班课程访问权限。确定保存？'))return;
   onSave({...cls,studentIds:ids});
  }catch(e){setError(directoryError(e))}finally{setChecking(false)}
 }
 return <div className="overlay"><div className="modal dm-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label="管理学生">
  <h2>管理学生</h2><p>{cls.name} · {cls.orgId}</p>
  <fieldset disabled={checking||managed.busy}>
   <details><summary>批量添加学生</summary>
    <p>每行填写学号、账号或手机号，可读取 UTF-8 文本或 CSV 首列。一次最多 500 行。</p>
    <button type="button" onClick={downloadRosterTemplate}>下载名单模板（CSV）</button>
    <label className="field">学生名单<textarea rows={4} maxLength={100000} value={text} onChange={e=>change(e.target.value)}/></label>
    <label className="field">读取文本文件<input type="file" accept=".txt,.csv" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void upload(file)}}/></label>
    <button type="button" disabled={!text.trim()} onClick={()=>void validate()}>校验名单</button>
    {preview&&<><p role="status">可添加 {valid.length} 行，需处理 {preview.length-valid.length} 行。</p>
     <div className="roster-import-results">{preview.map(row=><p key={row.line}>第 {row.line} 行 · {row.value} · {row.error||'可添加'}</p>)}</div>
     <button type="button" onClick={stage} disabled={!valid.length}>加入待保存名单</button></>}
   </details>
   <MemberField {...{store,user,ids}} role="学生端" onChange={next=>{setPreview(undefined);setIds(next)}}/>
  </fieldset>
  {error&&<p role="alert">{error}</p>}{managed.feedback}
  <div className="modal-actions"><span>新增 {added.length} 人 · 移除 {removed.length} 人</span>
   <button onClick={close}>取消</button><button className="primary" disabled={!dirty||checking||managed.busy} onClick={()=>void save()}>保存名单</button>
  </div>
 </div></div>;
}
