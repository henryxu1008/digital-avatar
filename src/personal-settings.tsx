import type {Store,User} from './identity';
import {classesFor,studentGrade} from './identity';
import {translate} from './i18n';
import type {Dispatch,SetStateAction} from 'react';
import {PhoneSettings} from './phone-settings';
import {StudentProfileEditor} from './student-profile-editor';
import {TeacherProfileEditor} from './teacher-profile-editor';
import {useState} from 'react';
import {organizationPath} from './organization-tree';
import {ProfilePhoto} from './profile-photo-field';
import {makeAccountCredential,saveOwnAccountCredential,verifyAccountCredential} from './account-credentials';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './personal-settings.css';

export function PersonalSettings({store,user,setStore}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>}){
 const [editing,setEditing]=useState(false),[saved,setSaved]=useState(false);
 const classes=classesFor(store,user);
 const fields:[string,string][]=[['姓名',user.name],['身份',translate(user.role)],['账号编号',user.id],['组织',organizationPath(store,user.orgId)||translate('未配置')]];
 if(user.role==='学生端'){
  fields.push(['学号',user.studentNumber||translate('未配置')],['入学年份及年级',user.admissionYear?`${user.admissionYear} · ${studentGrade(user)}`:translate('未配置')],['专业方向',user.major||translate('未配置')]);
 }
 if(user.role==='教师端')fields.push(['工号',user.employeeNumber||translate('未配置')]);
 return <div className="personal-settings">
 <div className="heading"><div><h1>个人设置</h1><p>查看个人身份及授权信息。</p></div></div>
 <section className="personal-profile-card"><div className="personal-profile-heading"><ProfilePhoto photo={user.profilePhoto} name={user.name}/><div><h2>{user.name}</h2><span className="personal-role">{translate(user.role)}</span></div></div>
 <div className="personal-profile-section-head"><h3>个人信息</h3>{!store.school&&(user.role==='学生端'||user.role==='教师端')&&<button type="button" onClick={()=>{setSaved(false);setEditing(true)}}>{translate('编辑个人信息')}</button>}</div><dl className="personal-profile-fields">{fields.map(([label,value])=><div key={label}><dt>{translate(label)}</dt><dd>{value}</dd></div>)}</dl>{saved&&<p role="status">{translate('个人信息已保存')}</p>}</section>
 {!store.school&&editing&&user.role==='学生端'&&<StudentProfileEditor store={store} user={user} onClose={()=>setEditing(false)} onSave={next=>{setStore(next);setEditing(false);setSaved(true)}}/>}
 {!store.school&&editing&&user.role==='教师端'&&<TeacherProfileEditor store={store} user={user} onClose={()=>setEditing(false)} onSave={next=>{setStore(next);setEditing(false);setSaved(true)}}/>}
 <section className="personal-profile-card account-security-card"><div className="account-security-heading"><div><h3>账号安全</h3><p className="muted">管理登录手机号和密码。</p></div></div>{store.school?<p className="muted">手机号和密码由学校统一身份认证管理。</p>:<div className="account-security-items"><PhoneSettings embedded store={store} user={user} setStore={setStore}/><AccountPasswordSettings store={store} user={user} setStore={setStore}/></div>}</section>
 <section className="personal-profile-card"><h3>授权班级</h3>{classes.length?<ul className="personal-class-list">{classes.map(c=><li key={c.id}><b>{c.name}</b><small>{c.id}</small></li>)}</ul>:<p className="muted">暂无授权班级</p>}</section>
 </div>;
}

function AccountPasswordSettings({store,user,setStore}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>}){
 const [open,setOpen]=useState(false),[notice,setNotice]=useState('');
 const configured=!!store.accountCredentials?.[user.id];
 return <div className="account-security-item"><div className="account-security-item-head"><div><h3>登录密码</h3><p className="muted">用于校园账号登录。</p></div><button type="button" onClick={()=>{setNotice('');setOpen(true)}}>{configured?'修改密码':'设置密码'}</button></div><p className="account-security-value">{configured?'已设置':'尚未设置'}</p>{notice&&<p className="account-security-notice" role="status">{notice}</p>}{open&&<AccountPasswordDialog store={store} user={user} setStore={setStore} configured={configured} onClose={()=>setOpen(false)} onSaved={()=>{setOpen(false);setNotice(configured?'登录密码已更新':'登录密码已设置')}}/>}</div>;
}

function VisibilityIcon({visible}:{visible:boolean}){
 return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{visible?<><path d="m3 3 18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.5 0 9 7 9 7a15 15 0 0 1-3 3.8M6.2 6.2C3.9 7.7 3 12 3 12s3.5 7 9 7a10.3 10.3 0 0 0 3-.5"/></>:<><path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z"/><circle cx="12" cy="12" r="3"/></>}</svg>;
}

function AccountPasswordDialog({store,user,setStore,configured,onClose,onSaved}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;configured:boolean;onClose:()=>void;onSaved:()=>void}){
 const [current,setCurrent]=useState(''),[next,setNext]=useState(''),[repeat,setRepeat]=useState(''),[showCurrent,setShowCurrent]=useState(false),[showNext,setShowNext]=useState(false),[showRepeat,setShowRepeat]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const dialog=useDialogKeyboard(true,()=>{if(!busy)onClose()});
 async function save(){
  if(busy)return;
  if(configured&&!await verifyAccountCredential(store.accountCredentials?.[user.id],current)){setError('当前密码不正确，请重新输入。');return}
  if(next.length<10||next.length>128){setError('新密码长度须为 10 至 128 位。');return}
  if(next!==repeat){setError('两次输入的新密码不一致。');return}
  if(configured&&await verifyAccountCredential(store.accountCredentials?.[user.id],next)){setError('新密码不能与当前密码相同。');return}
  setBusy(true);setError('');
  try{const credential=await makeAccountCredential(next),updated=saveOwnAccountCredential(store,user,credential);if(updated===store){setError('密码未能保存，请刷新后重试。');return}setStore(updated);onSaved()}catch(e){setError(e instanceof Error?e.message:'密码保存失败，请重试。')}finally{setBusy(false)}
 }
 const passwordField=(label:string,value:string,set:(value:string)=>void,visible:boolean,toggle:()=>void,autocomplete:string)=><label className="field">{label}<span className="account-password-input"><input type={visible?'text':'password'} autoComplete={autocomplete} maxLength={128} value={value} onChange={e=>set(e.target.value)}/><button type="button" aria-label={visible?'隐藏密码':'显示密码'} aria-pressed={visible} onClick={toggle}><VisibilityIcon visible={visible}/></button></span></label>;
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)onClose()}}><div ref={dialog} className="modal account-password-dialog" role="dialog" aria-modal="true" aria-label={configured?'修改登录密码':'设置登录密码'}><div className="modal-head"><div><h2>{configured?'修改登录密码':'设置登录密码'}</h2><p className="muted">密码须为 10 至 128 位。</p></div><button type="button" disabled={busy} onClick={onClose} aria-label="关闭">×</button></div><form onSubmit={e=>{e.preventDefault();void save()}}>{configured&&passwordField('当前密码',current,setCurrent,showCurrent,()=>setShowCurrent(v=>!v),'current-password')}{passwordField(configured?'新密码':'登录密码',next,setNext,showNext,()=>setShowNext(v=>!v),'new-password')}{passwordField('确认密码',repeat,setRepeat,showRepeat,()=>setShowRepeat(v=>!v),'new-password')}{error&&<p role="alert" className="account-password-error">{error}</p>}<div className="modal-actions"><button type="button" disabled={busy} onClick={onClose}>取消</button><button className="primary" disabled={busy}>{busy?'保存中…':'保存密码'}</button></div></form></div></div>;
}
