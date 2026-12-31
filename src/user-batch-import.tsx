import {useMemo,useState} from 'react';
import type {Store,User} from './identity';
import {OrganizationPicker} from './organization-picker';
import {organizationDescendants,saveClass,saveCourseTeachers,saveUser,courseTeacherIds} from './identity';
import {classTeacherIds} from './class-teachers';
import {studentIdentifierIssue,studentNumberIssue,normalizeStudentNumber} from './student-number';
import {employeeNumberIssue,normalizeEmployeeNumber} from './employee-number';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {makeAccountCredential} from './account-credentials';
import type {AccountCredential} from './account-credentials';
import './user-batch-import.css';

type Role='学生端'|'教师端';
type Entry={name:string;phone:string;studentNumber?:string;admissionYear?:number;major?:string;employeeNumber?:string;professionalTitle?:string;line:number;issue:string};
type BatchOptions={credentials:AccountCredential[]};
type Props={store:Store;user:User;initialRole:Role;initialOrg?:string;onClose:()=>void;onSave:(role:Role,orgId:string,rows:Entry[],classIds:string[],options:BatchOptions)=>boolean};

function csvLine(line:string){
 const cells:string[]=[];let value='',quoted=false;
 for(let i=0;i<line.length;i++){const c=line[i];if(quoted){if(c==='"'&&line[i+1]==='"'){value+='"';i++}else if(c==='"')quoted=false;else value+=c}else if(c==='"'&&!value)quoted=true;else if(c===','||c==='，'||c==='\t'){cells.push(value.trim());value=''}else value+=c}
 cells.push(value.trim());return {cells,invalid:quoted};
}
async function readCsvFile(file:File){
 const bytes=await file.arrayBuffer(),view=new Uint8Array(bytes);
 if(view[0]===0xff&&view[1]===0xfe)return new TextDecoder('utf-16le').decode(bytes);
 if(view[0]===0xfe&&view[1]===0xff)return new TextDecoder('utf-16be').decode(bytes);
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{return new TextDecoder('gb18030').decode(bytes)}
}
function randomAccountId(role:Role,users:User[]){let id='';do{id=(role==='教师端'?'T-':'S-')+crypto.randomUUID().slice(0,8).toUpperCase()}while(users.some(user=>user.id===id));return id}
function makeEntries(text:string,role:Role,store:Store):Entry[]{
 const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).map((line,index)=>({line:index+1,...csvLine(line)})).filter(row=>row.cells.some(cell=>cell));
 if(!lines.length)return [];
 const headers=lines[0].cells.map(value=>value.trim());
 const required=role==='学生端'?['姓名','手机号','学号','入学年份','专业方向']:['姓名','手机号','工号','职称'];
 const hasHeader=required.some(name=>headers.includes(name));
 const keys=hasHeader?headers:required,records=hasHeader?lines.slice(1):lines,seenPhones=new Set<string>(),seenNumbers=new Set<string>();
 return records.map(record=>{
  const values=Object.fromEntries(keys.map((key,index)=>[key,record.cells[index]||'']));
  const name=values['姓名']||'',phone=values['手机号']||'',studentNumber=normalizeStudentNumber(values['学号']),employeeNumber=normalizeEmployeeNumber(values['工号']);
  const admissionText=values['入学年份']||'',admissionYear=admissionText?Number(admissionText):undefined;
  let issue=record.invalid?'CSV 引号格式有误。':record.cells.length!==keys.length?'列数与模板不一致。':'';
  if(!issue&&!name)issue='缺少姓名。';
  if(!issue&&!/^1[3-9]\d{9}$/.test(phone))issue='请输入有效的 11 位手机号。';
  if(!issue&&seenPhones.has(phone))issue='本批次手机号重复。';
  if(!issue&&store.users.some(user=>user.phone===phone))issue='手机号已被现有账号使用。';
  if(!issue&&role==='学生端'&&studentNumber){issue=studentNumberIssue(store.users,'__new__',studentNumber)||'';if(!issue&&seenNumbers.has(studentNumber))issue='本批次学号重复。'}
  if(!issue&&role==='学生端'&&studentIdentifierIssue(store.users,'__new__',phone))issue='手机号与现有学生账号或学号冲突。';
  if(!issue&&role==='学生端'&&admissionYear!==undefined&&(!Number.isInteger(admissionYear)||admissionYear<2000||admissionYear>2100))issue='入学年份须为 2000 至 2100 的整数。';
  if(!issue&&role==='教师端'&&employeeNumber){issue=employeeNumberIssue(store.users,'__new__',employeeNumber)||'';if(!issue&&seenNumbers.has(employeeNumber))issue='本批次工号重复。'}
  seenPhones.add(phone);if(studentNumber)seenNumbers.add(studentNumber);if(employeeNumber)seenNumbers.add(employeeNumber);
  return {name,phone,...(studentNumber?{studentNumber}:{}),...(admissionYear!==undefined?{admissionYear}:{}),...(values['专业方向']?{major:values['专业方向']}:{ }),...(employeeNumber?{employeeNumber}:{}),...(values['职称']?{professionalTitle:values['职称']}:{ }),line:record.line,issue};
 });
}

export function UserBatchImport({store,user,initialRole,initialOrg,onClose,onSave}:Props){
 const [role,setRole]=useState<Role>(initialRole),[orgId,setOrgId]=useState(initialOrg||user.orgId||'O00'),[classIds,setClassIds]=useState<string[]>([]),[text,setText]=useState(''),[fileName,setFileName]=useState(''),[initialPassword,setInitialPassword]=useState(''),[repeatPassword,setRepeatPassword]=useState(''),[showPassword,setShowPassword]=useState(false),[showRepeat,setShowRepeat]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const dialog=useDialogKeyboard(true,()=>{if(!text.trim()||window.confirm('关闭后将清除当前导入名单，确定关闭？'))onClose()});
 const entries=useMemo(()=>makeEntries(text,role,store),[text,role,store]),invalid=entries.filter(entry=>entry.issue),scope=new Set([orgId,...organizationDescendants(store,orgId)]);
 const classes=store.classes.filter(cls=>scope.has(cls.orgId)&&store.orgs.some(org=>org.id===cls.orgId&&org.status!=='停用'));
 const template=role==='学生端'?'姓名,手机号,学号,入学年份,专业方向':'姓名,手机号,工号,职称';
 function downloadTemplate(){const blob=new Blob(['\uFEFF'+template+'\r\n'],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=role==='学生端'?'学生批量导入模板.csv':'教师批量导入模板.csv';link.style.display='none';document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30_000)}
 function toggleClass(id:string){setClassIds(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id])}
 async function save(){if(busy)return;if(!entries.length){setError('请先上传或粘贴名单。');return}if(invalid.length){setError(`还有 ${invalid.length} 行需要修正，当前名单未导入。`);return}if(initialPassword.length<10||initialPassword.length>128){setError('初始密码长度须为 10 至 128 位。');return}if(initialPassword!==repeatPassword){setError('两次输入的初始密码不一致。');return}if(!store.orgs.some(org=>org.id===orgId&&org.status!=='停用')){setError('请选择有效组织。');return}setBusy(true);setError('');try{const credentials=await Promise.all(entries.map(()=>makeAccountCredential(initialPassword)));if(!onSave(role,orgId,entries,classIds,{credentials})){setError('未能完成导入，请检查账号或班级权限后重试。');return}onClose()}catch(cause){setError(cause instanceof Error?cause.message:'初始密码保存失败，请重试。')}finally{setBusy(false)}}
 return <div className="overlay" onMouseDown={event=>{if(event.target===event.currentTarget&&(!text.trim()||window.confirm('关闭后将清除当前导入名单，确定关闭？')))onClose()}}><section ref={dialog} className="modal user-batch-dialog" role="dialog" aria-modal="true" aria-label="批量新增用户">
  <header className="modal-head"><div><span className="user-batch-eyebrow">用户管理 · 批量开通</span><h2>批量新增账号</h2><p>上传名单，一次创建多位教师或学生，并可同时关联班级。</p></div><button type="button" aria-label="关闭批量新增" onClick={()=>{if(!text.trim()||window.confirm('关闭后将清除当前导入名单，确定关闭？'))onClose()}}>×</button></header>
  <div className="user-batch-controls"><label className="field">账号类型<select value={role} onChange={event=>{setRole(event.target.value as Role);setClassIds([]);setError('')}}><option value="学生端">学生</option><option value="教师端">教师</option></select></label><div className="field"><span>所属组织</span><OrganizationPicker store={store} value={orgId} label="批量账号所属组织" onChange={value=>{setOrgId(value);setClassIds([])}}/></div><div className="user-batch-actions"><button type="button" onClick={downloadTemplate}>下载 CSV 模板</button><label className="user-batch-file">上传名单<input type="file" accept=".csv,text/csv" onChange={async event=>{const input=event.currentTarget,file=input.files?.[0];if(!file)return;try{if(file.size>1_000_000)throw new Error('名单文件不能超过 1 MB。');setText(await readCsvFile(file));setFileName(file.name);setError('')}catch(cause){setError(cause instanceof Error?cause.message:'文件读取失败，请使用 UTF-8 或 Excel CSV 文件。')}finally{input.value=''}}}/></label></div></div>
  <section className="user-batch-guide" aria-label="名单字段说明"><div><b>名单字段</b><span><strong>必填：</strong>姓名、手机号 <i>·</i> <strong>选填：</strong>{role==='学生端'?'学号、入学年份、专业方向':'工号、职称'}</span></div><code>{role==='学生端'?'张同学,手机号,示例学号,2026,经济学':'李老师,手机号,示例工号,讲师'}</code><small>示例仅供参考，请替换为真实名单；账号编号由系统生成，组织和班级在本窗口单独设置。</small></section>
  <div className="user-batch-workspace"><div className="user-batch-primary"><p className="user-batch-format-hint">模板只有表头，不含示例账号；请保留表头并从第二行开始填写，每行一位账号。</p>
  <label className="field user-batch-text-label">名单内容<textarea aria-label="批量账号 CSV 内容" rows={10} value={text} onChange={event=>{setText(event.target.value);setFileName('');setError('')}} placeholder={role==='学生端'?'姓名,手机号,学号,入学年份,专业方向':'姓名,手机号,工号,职称'}/></label></div>
  <aside className="user-batch-secondary"><section className="user-batch-login-options"><h3>登录方式</h3><label className="field">初始密码<span className="user-batch-password"><input type={showPassword?'text':'password'} autoComplete="new-password" maxLength={128} value={initialPassword} onChange={event=>setInitialPassword(event.target.value)} placeholder="为本次导入账号设置统一初始密码"/><button type="button" aria-label={showPassword?'隐藏初始密码':'显示初始密码'} aria-pressed={showPassword} onClick={()=>setShowPassword(value=>!value)}>{showPassword?'隐藏':'显示'}</button></span></label><label className="field">确认初始密码<span className="user-batch-password"><input type={showRepeat?'text':'password'} autoComplete="new-password" maxLength={128} value={repeatPassword} onChange={event=>setRepeatPassword(event.target.value)} placeholder="再次输入初始密码"/><button type="button" aria-label={showRepeat?'隐藏确认密码':'显示确认密码'} aria-pressed={showRepeat} onClick={()=>setShowRepeat(value=>!value)}>{showRepeat?'隐藏':'显示'}</button></span></label><small>每个账号分别加密保存。建议通知用户首次登录后修改密码。</small><p className="user-batch-sms-note">短信服务接入后，新账号可使用绑定手机号和验证码登录。</p></section>
  {classes.length>0&&<fieldset className="user-batch-classes"><legend>关联班级（可多选）</legend><p>学生将加入所选班级；教师将获得所选班级及其课程的授课权限。</p><div>{classes.map(cls=><label key={cls.id}><input type="checkbox" checked={classIds.includes(cls.id)} onChange={()=>toggleClass(cls.id)}/><span><b>{cls.name}</b><small>{cls.orgId===orgId?'当前组织':'下级组织'} · {cls.studentIds.length} 名学生</small></span></label>)}</div></fieldset>}
  <div className="user-batch-summary"><span>{fileName||'CSV 名单预览'}</span><b>{entries.length} 条</b><small>{invalid.length?`${invalid.length} 条需修正`:'仅导入有效账号'}</small></div>
  {entries.length>0&&<div className="user-batch-preview" role="region" aria-label="导入预览"><table><thead><tr><th>行</th><th>姓名</th><th>手机号</th><th>{role==='学生端'?'学号':'工号'}</th><th>检查结果</th></tr></thead><tbody>{entries.slice(0,12).map(entry=><tr key={entry.line}><td>{entry.line}</td><td>{entry.name||'—'}</td><td>{entry.phone||'—'}</td><td>{role==='学生端'?entry.studentNumber||'—':entry.employeeNumber||'—'}</td><td className={entry.issue?'is-invalid':'is-valid'}>{entry.issue||'可导入'}</td></tr>)}</tbody></table>{entries.length>12&&<small>仅预览前 12 行，共 {entries.length} 行。</small>}</div>}</aside></div>
  <p className="user-batch-note">账号将使用上方初始密码；短信服务接入后，也可使用绑定手机号登录。</p>
  {error&&<p className="user-batch-error" role="alert">{error}</p>}
  <footer className="modal-actions"><button type="button" onClick={onClose}>取消</button><button type="button" className="primary" disabled={!entries.length||!!invalid.length} onClick={save}>{entries.length?`创建 ${entries.length} 个账号`:'等待导入名单'}</button></footer>
 </section></div>;
}

export function saveImportedUsers(store:Store,actor:User,role:Role,orgId:string,entries:Entry[],classIds:string[],options:BatchOptions){
 if(options.credentials.length!==entries.length)return store;
 let next=store;const created:string[]=[];const ids=new Set(store.users.map(account=>account.id));
 for(const [index,entry] of entries.entries()){let id=randomAccountId(role,next.users);while(ids.has(id))id=randomAccountId(role,next.users);ids.add(id);
  const account:User={id,name:entry.name.trim(),phone:entry.phone.trim(),role,orgId,status:'启用',access:'普通',...(role==='学生端'?{studentNumber:entry.studentNumber,admissionYear:entry.admissionYear,major:entry.major}:{employeeNumber:entry.employeeNumber,professionalTitle:entry.professionalTitle})};
  const saved=saveUser(next,actor,account);if(saved===next)return store;next=saved;created.push(id);next={...next,accountCredentials:{...next.accountCredentials,[id]:options.credentials[index]}};
 }
 for(const classId of classIds){const cls=next.classes.find(row=>row.id===classId);if(!cls)return store;
  const updated=role==='学生端'?{...cls,studentIds:[...new Set([...cls.studentIds,...created])]}:{...cls,teacherIds:[...new Set([...classTeacherIds(cls),...created])]};
  const saved=saveClass(next,actor,updated);if(saved===next)return store;next=saved;
  if(role==='教师端')for(const course of next.courses.filter(row=>row.classId===classId)){const current=courseTeacherIds(next,course),savedCourse=saveCourseTeachers(next,actor,course.id,[...new Set([...current,...created])]);if(savedCourse===next)return store;next=savedCourse}
 }
 return next;
}
