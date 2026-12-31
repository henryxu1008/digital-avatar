import {useEffect,useRef,useState} from 'react';
import type {Avatar,Store,User} from './identity';
import {saveAvatarProfile} from './personal-avatar';
import {AvatarProfileView} from './consultation-ui';
import {AvatarImageField} from './avatar-image-field';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {contentBlocked} from './content-safety';
import {useLanguage} from './i18n';
import './avatar-homepage.css';

type Profile={name:string;intro:string;image?:string};
type Guard={current:(()=>boolean)|null};
type Props={store:Store;user:User;avatar:Avatar;commit:(s:Store,label:string,portrait:{image?:string})=>boolean|Promise<boolean>;navigationGuard?:Guard};
const same=(a:Profile,b:Profile)=>a.name===b.name&&a.intro===b.intro&&a.image===b.image;
const profileOf=(a:Avatar):Profile=>({name:a.name,intro:a.intro,image:a.image});

export function AvatarHomepage({store,user,avatar,commit,navigationGuard}:Props){
 const [mode,setMode]=useState<'view'|'edit'|null>(null);
 const language=useLanguage(),t=(zh:string,en:string)=>language==='en'?en:zh;
 return <section className="avatar-home-setting" aria-label={t('分身主页设置','Avatar profile settings')}>
  <div className="avatar-home-heading"><div><h2>{t('分身主页','Avatar profile')}</h2><p>{t('查看和编辑主页展示信息，访问权限保持原有设置。','View and edit profile details. Access permissions remain unchanged.')}</p></div></div>
  <div className="avatar-home-card">
   <div className="avatar-home-banner" aria-hidden="true"><span/><span/><span/></div>
   <div className="avatar-home-card-body">
    <div className="avatar-home-face">{avatar.image?<img src={avatar.image} alt=""/>:avatar.name.slice(0,1)||'AI'}</div>
    <div className="avatar-home-description"><h3>{avatar.name}</h3><p>{avatar.intro||t('暂无主页简介','No profile description yet')}</p></div>
    <div className="avatar-home-actions"><button onClick={()=>setMode('view')}>{t('查看主页','View profile')}</button><button className="primary" onClick={()=>setMode('edit')}>{t('编辑主页','Edit profile')}</button></div>
   </div>
  </div>
  {mode&&<HomepageDialog key={mode} mode={mode} avatar={avatar} navigationGuard={navigationGuard} onEdit={()=>setMode('edit')} onClose={()=>setMode(null)} onSave={async draft=>{
   if(avatar.visibility==='公开'&&contentBlocked(store,draft.name+' '+draft.intro,'公开发布'))return t('主页内容未通过公开内容安全规则。','The profile does not meet public content safety rules.');
   // This is a private profile edit only. Never change visibility or submit a service.
   const next=saveAvatarProfile(store,user,{id:avatar.id,...draft,image:store.school?undefined:draft.image,visibility:avatar.visibility});
   if(!await commit(next,t('主页已保存','Profile saved'),{image:draft.image}))return t('保存失败，请检查信息或重新加载后重试。','Unable to save. Check your information or reload and try again.');
   setMode(null);return '';
  }}/>}
 </section>;
}

function HomepageDialog({mode,avatar,onClose,onEdit,onSave,navigationGuard}:{mode:'view'|'edit';avatar:Avatar;onClose:()=>void;onEdit:()=>void;onSave:(draft:Profile)=>Promise<string>;navigationGuard?:Guard}){
 const language=useLanguage(),t=(zh:string,en:string)=>language==='en'?en:zh;
 const [draft,setDraft]=useState<Profile>(()=>profileOf(avatar)),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [saving,setSaving]=useState(false);
 const baseline=useRef<Profile>(profileOf(avatar)),revision=useRef(avatar.school?.revision);
 const dirty=!same(draft,baseline.current),conflict=!same(avatar,baseline.current)||revision.current!==avatar.school?.revision;
 const canClose=()=>!saving&&(mode!=='edit'||(!dirty&&!busy)||window.confirm(t('放弃尚未保存的主页修改？','Discard unsaved profile changes?')));
 const close=()=>{if(canClose())onClose()};
 const guardRef=useRef(canClose);guardRef.current=canClose;
 useEffect(()=>{if(!navigationGuard)return;navigationGuard.current=()=>guardRef.current();return()=>{navigationGuard.current=null}},[navigationGuard]);
 const dialog=useDialogKeyboard(true,close);
 async function save(e:React.FormEvent){
  e.preventDefault();
  if(conflict||saving||busy||!dirty||!draft.name.trim())return;
  setSaving(true);
  try{setError(await onSave(draft))}
  finally{setSaving(false)}
 }
 function reload(){
  if((dirty||busy)&&!window.confirm(t('重新加载将放弃当前修改，确定继续？','Reloading will discard your changes. Continue?')))return;
  const latest=profileOf(avatar);baseline.current=latest;revision.current=avatar.school?.revision;setDraft(latest);setError('');
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
  <div ref={dialog} className="modal avatar-home-dialog" role="dialog" aria-modal="true" aria-label={mode==='view'?t('查看主页','View profile'):t('编辑主页','Edit profile')}>
   <div className="modal-head"><h2>{mode==='view'?t('主页预览','Profile preview'):t('编辑主页','Edit profile')}</h2><button aria-label={t('关闭主页窗口','Close profile dialog')} onClick={close}>×</button></div>
   {mode==='view'?<>
    <div className="avatar-home-preview"><AvatarProfileView profile={{id:avatar.id,...profileOf(avatar)}}/></div>
    <div className="modal-actions"><button className="primary" onClick={onEdit}>{t('编辑主页','Edit profile')}</button></div>
   </>:<form onSubmit={save} inert={saving} aria-busy={saving}>
    <AvatarImageField image={draft.image} name={draft.name} onImage={image=>setDraft(d=>({...d,image}))} onBusy={setBusy}/>
    <label className="field">{t('分身名称','Avatar name')}<input data-dialog-initial-focus maxLength={60} value={draft.name} onChange={e=>{setError('');setDraft(d=>({...d,name:e.target.value}))}}/></label>
    <label className="field">{t('主页简介','Profile description')}<textarea maxLength={300} value={draft.intro} onChange={e=>setDraft(d=>({...d,intro:e.target.value}))} placeholder={t('介绍分身的用途和特点','Describe the avatar’s purpose and strengths')}/></label>
    <div className="avatar-home-count">{draft.intro.length}/300</div>
    <p className="avatar-home-hint">{t('保存后同步至基本信息和现有主页。智能服务的已发布资料按各自流程更新。','Changes sync to basic information and the profile. Published services follow their own update process.')}</p>
    {conflict&&<div className="avatar-home-conflict" role="alert">{t('主页已在其他位置更新。','The profile was updated elsewhere.')}<button type="button" onClick={reload}>{t('重新加载','Reload')}</button></div>}
    {error&&!conflict&&<p role="alert" className="consult-error">{error}</p>}
    <div className="modal-actions"><button type="button" onClick={close}>{t('取消','Cancel')}</button><button type="submit" className="primary" disabled={saving||!dirty||busy||conflict||!draft.name.trim()}>{t('保存主页','Save profile')}</button></div>
   </form>}
  </div>
 </div>;
}
