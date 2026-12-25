import {useState} from 'react';
import type {Store,User} from './identity';
import {saveTeacherProfile,sameTeacherProfile} from './teacher-profile';
import {employeeNumberIssue} from './employee-number';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {translate} from './i18n';
import {OrganizationPicker} from './organization-picker';
import {selectableProfileOrganizations} from './profile-organizations';
import {ProfilePhotoField} from './profile-photo-field';

export function TeacherProfileEditor({store,user,onClose,onSave}:{store:Store;user:User;onClose:()=>void;onSave:(s:Store)=>void}){
 const [baseline,setBaseline]=useState(user),[draft,setDraft]=useState({name:user.name,professionalTitle:user.professionalTitle||'',employeeNumber:user.employeeNumber||'',orgId:user.orgId,profilePhoto:user.profilePhoto||''});
 const [error,setError]=useState(''),[conflict,setConflict]=useState(false),[photoBusy,setPhotoBusy]=useState(false);
 const dirty=draft.professionalTitle!==(baseline.professionalTitle||'')||draft.name!==baseline.name||draft.employeeNumber!==(baseline.employeeNumber||'')||draft.orgId!==baseline.orgId||draft.profilePhoto!==(baseline.profilePhoto||'');
 const close=()=>{if(!dirty||window.confirm(translate('放弃尚未保存的个人信息？')))onClose()};
 const ref=useDialogKeyboard(true,close);
 function save(){
  const current=store.users.find(u=>u.id===user.id);
  if(!current||!sameTeacherProfile(current,baseline)){setConflict(true);setError('个人信息已被其他操作更新，请重新加载后编辑。');return}
  if(!draft.name.trim()){setError('请填写姓名。');return}
  const issue=employeeNumberIssue(store.users,user.id,draft.employeeNumber);if(issue){setError(issue);return}
  const next=saveTeacherProfile(store,user,draft,baseline);
  if(next===store){setError('未保存，请检查个人信息是否有效或已发生变化。');return}
  onSave(next);
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal student-profile-editor" ref={ref} role="dialog" aria-modal="true" aria-label={translate('编辑个人信息')}>
  <div className="modal-head"><h2>{translate('编辑个人信息')}</h2><button type="button" onClick={close} aria-label={translate('关闭')}>×</button></div>
  <form onSubmit={e=>{e.preventDefault();save()}}>
  <ProfilePhotoField photo={draft.profilePhoto} name={draft.name} onChange={profilePhoto=>{setDraft(v=>({...v,profilePhoto}));setError('')}} onBusy={setPhotoBusy}/>
  <div className="student-profile-edit-fields">
   <label className="field">{translate('姓名')}<input required maxLength={80} value={draft.name} onChange={e=>{setDraft({...draft,name:e.target.value});setError('')}}/></label>
   <div className="field"><span>{translate('组织')}</span><OrganizationPicker store={store} label="组织" value={draft.orgId} allowedIds={selectableProfileOrganizations(store)} onChange={orgId=>{setDraft({...draft,orgId});setError('')}}/></div>
   <label className="field">{translate('职称')}<input maxLength={80} placeholder="例如：副教授" value={draft.professionalTitle} onChange={e=>{setDraft({...draft,professionalTitle:e.target.value});setError('')}}/></label>
   <label className="field">{translate('工号')}<input maxLength={40} value={draft.employeeNumber} onChange={e=>{setDraft({...draft,employeeNumber:e.target.value});setError('')}}/></label>
  </div><p className="muted">{translate('组织变更不会自动调整班级授权，授课关系由管理员维护。')}</p>
  {error&&<p role="alert">{translate(error)}</p>}
  {conflict&&<button type="button" onClick={()=>{const current=store.users.find(u=>u.id===user.id);if(!current||!window.confirm(translate('重新加载将放弃当前修改，确定继续？')))return;setBaseline(current);setDraft({name:current.name,professionalTitle:current.professionalTitle||'',employeeNumber:current.employeeNumber||'',orgId:current.orgId,profilePhoto:current.profilePhoto||''});setConflict(false);setError('')}}>{translate('重新加载个人信息')}</button>}
  <div className="modal-actions"><button type="button" onClick={close}>{translate('取消')}</button><button className="primary" disabled={!dirty||photoBusy}>{translate('保存')}</button></div></form>
 </div></div>;
}
