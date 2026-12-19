import {useState} from 'react';
import type {Store,User} from './identity';
import {saveStudentProfile,sameStudentProfile} from './student-profile';
import {studentNumberIssue,normalizeStudentNumber} from './student-number';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {translate} from './i18n';
import {OrganizationPicker} from './organization-picker';
import {selectableProfileOrganizations} from './profile-organizations';
import {ProfilePhotoField} from './profile-photo-field';

export function StudentProfileEditor({store,user,onClose,onSave}:{store:Store;user:User;onClose:()=>void;onSave:(s:Store)=>void}){
 const [baseline,setBaseline]=useState(user),[conflict,setConflict]=useState(false);
 const [draft,setDraft]=useState(()=>({name:user.name,studentNumber:user.studentNumber||'',admissionYear:user.admissionYear?.toString()||'',major:user.major||'',orgId:user.orgId,profilePhoto:user.profilePhoto||''}));
 const [error,setError]=useState(''),[photoBusy,setPhotoBusy]=useState(false);
 const dirty=draft.name!==baseline.name||draft.studentNumber!==(baseline.studentNumber||'')||draft.admissionYear!==(baseline.admissionYear?.toString()||'')||draft.major!==(baseline.major||'')||draft.orgId!==baseline.orgId||draft.profilePhoto!==(baseline.profilePhoto||'');
 const close=()=>{if(!dirty||window.confirm(translate('放弃尚未保存的个人信息？')))onClose()};
 const ref=useDialogKeyboard(true,close);
 const patch=(value:Partial<typeof draft>)=>{setDraft(old=>({...old,...value}));setError('')};
 function save(){
  const current=store.users.find(u=>u.id===user.id);
  if(!current||!sameStudentProfile(current,baseline)){setConflict(true);setError('个人信息已被其他操作更新，请重新加载后编辑。');return}
  if(!draft.name.trim()){setError('请填写姓名。');return}
  const issue=studentNumberIssue(store.users,user.id,draft.studentNumber);if(issue){setError(issue);return}
  const year=draft.admissionYear?Number(draft.admissionYear):undefined;
  if(year!==undefined&&(!Number.isInteger(year)||year<2000||year>2100)){setError('入学年份须为 2000 至 2100 之间的整数。');return}
  const next=saveStudentProfile(store,user,{name:draft.name,studentNumber:normalizeStudentNumber(draft.studentNumber),admissionYear:year,major:draft.major,orgId:draft.orgId,profilePhoto:draft.profilePhoto},baseline);
  if(next===store){setError('未保存，请检查个人信息是否有效或已发生变化。');return}
  onSave(next);
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><div className="modal student-profile-editor" ref={ref} role="dialog" aria-modal="true" aria-label={translate('编辑个人信息')}>
  <div className="modal-head"><h2>{translate('编辑个人信息')}</h2><button type="button" onClick={close} aria-label={translate('关闭')}>×</button></div>
  <form onSubmit={e=>{e.preventDefault();save()}}>
   <ProfilePhotoField photo={draft.profilePhoto} name={draft.name} onChange={profilePhoto=>patch({profilePhoto})} onBusy={setPhotoBusy}/>
   <div className="student-profile-edit-fields">
    <label className="field">{translate('姓名')}<input required maxLength={80} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
    <div className="field"><span>{translate('组织')}</span><OrganizationPicker store={store} label="组织" value={draft.orgId} allowedIds={selectableProfileOrganizations(store)} onChange={orgId=>patch({orgId})}/></div>
    <label className="field">{translate('学号')}<input maxLength={40} value={draft.studentNumber} onChange={e=>patch({studentNumber:e.target.value})}/></label>
    <label className="field">{translate('入学年份')}<input type="number" min={2000} max={2100} value={draft.admissionYear} onChange={e=>patch({admissionYear:e.target.value})}/></label>
    <label className="field">{translate('专业方向')}<input maxLength={80} value={draft.major} onChange={e=>patch({major:e.target.value})}/></label>
   </div>
   <p className="muted">{translate('组织变更不会自动调整班级授权，班级名单由教师维护。')}</p>
   {error&&<p role="alert">{translate(error)}</p>}
   {conflict&&<button type="button" onClick={()=>{const current=store.users.find(u=>u.id===user.id);if(!current||!window.confirm(translate('重新加载将放弃当前修改，确定继续？')))return;setBaseline(current);setDraft({name:current.name,studentNumber:current.studentNumber||'',admissionYear:current.admissionYear?.toString()||'',major:current.major||'',orgId:current.orgId,profilePhoto:current.profilePhoto||''});setConflict(false);setError('')}}>{translate('重新加载个人信息')}</button>}
   <div className="modal-actions"><button type="button" onClick={close}>{translate('取消')}</button><button className="primary" disabled={!dirty||photoBusy}>{translate('保存')}</button></div>
  </form>
 </div></div>;
}
