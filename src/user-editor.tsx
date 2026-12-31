import {translate} from './i18n';
import {useState} from 'react';
import type {ManagedFields} from './directory-manager-fields';
import type {Store,User} from './identity';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {OrganizationPicker} from './organization-picker';
import {organizationPath} from './organization-tree';
import {organizationStatus} from './identity';
import {studentNumberIssue,studentIdentifierIssue,normalizeStudentNumber} from './student-number';
import {employeeNumberIssue,normalizeEmployeeNumber} from './employee-number';
import {makeAccountCredential} from './account-credentials';
import type {AccountCredential} from './account-credentials';

export function UserEditor({store,initial,roleLocked,onClose,onSave,managed}:{managed?:ManagedFields;store:Store;initial:User;roleLocked:boolean;onClose:()=>void;onSave:(u:User,credential?:AccountCredential)=>boolean}){
 const [draft,setDraft]=useState(initial),[baseline,setBaseline]=useState(initial),[error,setError]=useState(''),[conflict,setConflict]=useState(false);
 const [password,setPassword]=useState(''),[repeatPassword,setRepeatPassword]=useState(''),[showPassword,setShowPassword]=useState(false),[showRepeat,setShowRepeat]=useState(false),[busy,setBusy]=useState(false);
 const [creating]=useState(()=>!store.users.some(u=>u.id===initial.id));
 const dirty=JSON.stringify(draft)!==JSON.stringify(baseline)||!!password||!!repeatPassword;
 const close=()=>{if(!busy&&(!dirty||window.confirm('放弃尚未保存的用户信息？')))onClose()};
 const dialog=useDialogKeyboard(true,close);
 function patch(value:Partial<User>){setDraft(d=>({...d,...value}));setError('')}
 async function save(){
  if(busy)return;
  const current=store.users.find(u=>u.id===(creating?draft.id:initial.id));
  if(creating&&current){setError('账号编号已存在，请关闭后重新新增。');return}
  if(!creating&&(!current||JSON.stringify(current)!==JSON.stringify(baseline))){setConflict(true);setError('用户信息已被其他操作更新，请重新加载后编辑。');return}
  if(!draft.name.trim()){setError('请填写姓名。');return}
  if(!/^1[3-9]\d{9}$/.test(draft.phone)){setError('请输入有效的 11 位手机号。');return}
  if(creating&&(password.length<10||password.length>128)){setError('初始密码长度须为 10 至 128 位。');return}
  if(creating&&password!==repeatPassword){setError('两次输入的初始密码不一致。');return}
  if(store.users.some(u=>u.phone===draft.phone&&u.id!==initial.id)){setError('该手机号已被其他账号使用。');return}
  if(!managed&&!store.orgs.some(o=>o.id===draft.orgId&&(organizationStatus(o)==='启用'||initial.orgId===o.id&&!creating))){setError('请选择有效组织。');return}
  if(draft.role==='学生端'&&draft.admissionYear!==undefined&&(!Number.isInteger(draft.admissionYear)||draft.admissionYear<2000||draft.admissionYear>2100)){setError('入学年份须为 2000 至 2100 之间的整数。');return}
  const issue=draft.role==='学生端'?(studentIdentifierIssue(store.users,draft.id,draft.phone)||studentNumberIssue(store.users,draft.id,draft.studentNumber)):undefined;if(issue){setError(issue);return}
  const employeeIssue=draft.role==='教师端'?employeeNumberIssue(store.users,draft.id,draft.employeeNumber):undefined;if(employeeIssue){setError(employeeIssue);return}
  const next={...draft,name:draft.name.trim(),employeeNumber:draft.role==='教师端'?normalizeEmployeeNumber(draft.employeeNumber)||undefined:undefined,studentNumber:draft.role==='学生端'?normalizeStudentNumber(draft.studentNumber)||undefined:undefined,major:draft.role==='学生端'?draft.major?.trim():undefined,admissionYear:draft.role==='学生端'?draft.admissionYear:undefined};
  setBusy(true);
  try{const credential=creating?await makeAccountCredential(password):undefined;if(!onSave(next,credential))setError('保存失败，请检查账号信息和权限。')}
  catch(cause){setError(cause instanceof Error?cause.message:'初始密码保存失败，请重试。')}
  finally{setBusy(false)}
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div ref={dialog} className="modal user-editor-modal" role="dialog" aria-modal="true" aria-label={creating?'新增用户':'编辑用户'}>
 <div className="modal-head"><h2>{creating?'新增用户':'编辑用户'}</h2><button type="button" onClick={close} aria-label="关闭">×</button></div>
 <form onSubmit={e=>{e.preventDefault();save()}}>
 <div className="user-editor-section"><h3>账号信息</h3><div className="user-editor-fields">
 <label className="field">账号编号<input value={draft.id} readOnly/></label>
 <label className="field">姓名<input maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
 <label className="field">手机号<input inputMode="numeric" maxLength={11} placeholder="请输入手机号" value={draft.phone} onChange={e=>patch({phone:e.target.value})}/></label>
 <label className="field">角色<select disabled={!creating||roleLocked} value={draft.role} onChange={e=>{const role=e.target.value as User['role'];patch({role,id:(role==='教师端'?'T-':'S-')+initial.id.slice(2)})}}><option>学生端</option><option>教师端</option></select></label>
 {draft.role==='教师端'&&<label className="field">{translate('职称')}<input maxLength={80} placeholder="例如：副教授" value={draft.professionalTitle||''} onChange={e=>patch({professionalTitle:e.target.value})}/></label>}
 {draft.role==='教师端'&&<label className="field">{translate('工号')}<input maxLength={40} value={draft.employeeNumber||''} onChange={e=>patch({employeeNumber:e.target.value})}/></label>}
 {draft.role==='学生端'&&<><label className="field">学号<input maxLength={40} value={draft.studentNumber||''} onChange={e=>patch({studentNumber:e.target.value})}/></label><label className="field">入学年份<input type="number" min={2000} max={2100} value={draft.admissionYear??''} onChange={e=>patch({admissionYear:e.target.value?Number(e.target.value):undefined})}/></label>
 <label className="field">专业方向<input maxLength={80} value={draft.major||''} onChange={e=>patch({major:e.target.value})}/></label></>}
 </div></div>
 {creating&&<div className="user-editor-section"><h3>初始密码</h3><div className="user-editor-fields"><label className="field">设置初始密码<span className="user-editor-password"><input type={showPassword?'text':'password'} autoComplete="new-password" maxLength={128} value={password} onChange={e=>{setPassword(e.target.value);setError('')}} placeholder="输入 10 至 128 位密码"/><button type="button" aria-label={showPassword?'隐藏初始密码':'显示初始密码'} aria-pressed={showPassword} onClick={()=>setShowPassword(value=>!value)}>{showPassword?'隐藏':'显示'}</button></span></label><label className="field">确认初始密码<span className="user-editor-password"><input type={showRepeat?'text':'password'} autoComplete="new-password" maxLength={128} value={repeatPassword} onChange={e=>{setRepeatPassword(e.target.value);setError('')}} placeholder="再次输入初始密码"/><button type="button" aria-label={showRepeat?'隐藏确认密码':'显示确认密码'} aria-pressed={showRepeat} onClick={()=>setShowRepeat(value=>!value)}>{showRepeat?'隐藏':'显示'}</button></span></label></div><p className="muted">新账号可使用该密码登录，密码会加密保存。</p></div>}
 <div className="user-editor-section"><h3>组织归属</h3>
 <div className="field"><span>所属组织</span>{managed?managed.org('所属组织',draft.orgId,orgId=>patch({orgId})):<OrganizationPicker store={store} value={draft.orgId} label="所属组织" onChange={orgId=>patch({orgId})}/>} </div>
 {!managed&&<p className="user-editor-path">当前路径 · {organizationPath(store,draft.orgId)||'未选择'}</p>}</div>
 <p className="muted">账号可使用校园账号和密码登录；短信服务接入后，也可使用绑定手机号验证登录。班级权限需在班级管理中分配。</p>
 {managed?.feedback}{error&&<p role="alert">{translate(error)}</p>}
 {conflict&&<button type="button" disabled={!store.users.some(u=>u.id===initial.id)} onClick={()=>{const current=store.users.find(u=>u.id===initial.id);if(!current||!window.confirm(translate('重新加载将放弃当前修改，确定继续？')))return;setBaseline(current);setDraft(current);setConflict(false);setError('')}}>{translate('重新加载用户信息')}</button>}
 <div className="modal-actions"><button type="button" disabled={busy} onClick={close}>取消</button><button className="primary" type="submit" disabled={managed?.busy||busy||!creating&&!dirty}>{busy?'保存中…':'保存'}</button></div>
 </form></div></div>;
}
