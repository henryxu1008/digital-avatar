import {useEffect,useRef,useState} from 'react';
import type {ChangeEvent,RefObject} from 'react';
import type {Store,User} from './identity';
import {canManageAdminPage} from './admin-roles';
import {defaultPlatformBrand,getPlatformBrand,savePlatformBrand,platformBrandIssue} from './platform-brand';
import type {PlatformBrand,BrandIssue} from './platform-brand';
import {PlatformBrandMark} from './platform-brand-mark';
import {applyDefaultLanguage,useLanguage} from './i18n';
import {brandFeedbackText,brandText} from './platform-brand-text';
import {persistEditorStore} from './local-persistence';
import './platform-brand.css';

async function readLogo(file:File):Promise<string>{
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>2*1024*1024)throw new Error('file-type');
 const url=URL.createObjectURL(file);
 try{
  const img=new Image();
  await new Promise<void>((resolve,reject)=>{img.onload=()=>resolve();img.onerror=()=>reject(new Error('image-read'));img.src=url});
  if(!img.naturalWidth||!img.naturalHeight)throw new Error('image-read');
  const canvas=document.createElement('canvas');canvas.width=256;canvas.height=256;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('image-read');
  const scale=Math.min(256/img.naturalWidth,256/img.naturalHeight),w=img.naturalWidth*scale,h=img.naturalHeight*scale;
  ctx.drawImage(img,(256-w)/2,(256-h)/2,w,h);
  return canvas.toDataURL('image/png');
 }finally{URL.revokeObjectURL(url)}
}

export function PlatformBrandPanel({store,user,setStore,notify,leaveGuard}:{store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;leaveGuard:RefObject<(()=>boolean)|null>}){
 const language=useLanguage(),t=(zh:string,en:string)=>brandText(language,zh,en);
 const current=getPlatformBrand(store);
 const [draft,setDraft]=useState<PlatformBrand>(current),[error,setError]=useState<BrandIssue|'file-type'|'image-read'|'save'|'storage'|'conflict'|''>(''),[loading,setLoading]=useState(false);
 const [previewLanguage,setPreviewLanguage]=useState<PlatformBrand['defaultLanguage']>(current.defaultLanguage);
 useEffect(()=>setPreviewLanguage(draft.defaultLanguage),[draft.defaultLanguage]);
 const fileRef=useRef<HTMLInputElement>(null),zhRef=useRef<HTMLInputElement>(null),enRef=useRef<HTMLInputElement>(null),uploadVersion=useRef(0),baseline=useRef(JSON.stringify(current));
 const dirty=JSON.stringify(draft)!==baseline.current,conflict=JSON.stringify(current)!==baseline.current;
 const canRestore=JSON.stringify(draft)!==JSON.stringify(defaultPlatformBrand);
 useEffect(()=>{
  const guard=()=>!(dirty||loading)||window.confirm(t('品牌配置尚未保存，确认离开？','You have unsaved brand changes. Leave this page?'));
  leaveGuard.current=guard;
  const unload=(e:BeforeUnloadEvent)=>{if(dirty||loading){e.preventDefault();e.returnValue=''}};
  window.addEventListener('beforeunload',unload);
  return()=>{if(leaveGuard.current===guard)leaveGuard.current=null;window.removeEventListener('beforeunload',unload)};
 },[dirty,loading,language,leaveGuard]);
 if(!canManageAdminPage(store,user,'品牌与语言'))return <p role="alert">{t('没有品牌设置权限。','You do not have permission to manage branding.')}</p>;
 async function upload(e:ChangeEvent<HTMLInputElement>){
  const file=e.target.files?.[0];e.target.value='';if(!file)return;
  const version=++uploadVersion.current;setLoading(true);setError('');
  try{const logo=await readLogo(file);if(version===uploadVersion.current)setDraft(d=>({...d,logo}))}
  catch(err){if(version===uploadVersion.current)setError(err instanceof Error&&err.message==='file-type'?'file-type':'image-read')}
  finally{if(version===uploadVersion.current)setLoading(false)}
 }
 function save(){
  const issue=platformBrandIssue(draft);
  if(issue){setError(issue);if(issue==='name-required')(!draft.nameZh.trim()?zhRef:enRef).current?.focus();return}
  if(conflict){setError('conflict');return}
  const next=savePlatformBrand(store,user,draft);
  if(next===store){setError('save');return}
  try{persistEditorStore(next,store)}catch{setError('storage');return}
  const saved=getPlatformBrand(next);baseline.current=JSON.stringify(saved);setStore(next);setDraft(saved);setError('');
  applyDefaultLanguage(saved.defaultLanguage);notify(t('品牌与语言配置已保存','Brand and language settings saved'));
 }
 function restore(){
  if(!window.confirm(t('恢复默认品牌名称、标志和语言设置？保存后生效。','Restore the default brand, logo and language? Save to apply.')))return;
  ++uploadVersion.current;setLoading(false);setDraft({...defaultPlatformBrand});setError('');
 }
 return <div className="brand-settings">
  <div className="brand-settings-heading"><div><div className="brand-settings-kicker">{t('平台设置','Platform settings')}</div><h1>{t('品牌与语言','Brand and language')}</h1><p>{t('统一维护平台名称、标志和默认语言。','Manage the platform name, logo and default language.')}</p></div></div>
  <div className="brand-settings-grid">
   <div className="brand-settings-form">
    <section className="brand-settings-card"><div className="brand-section-title"><span className="brand-section-icon" aria-hidden="true">◇</span><div><h2>{t('平台品牌','Platform brand')}</h2><p>{t('名称与标志用于平台入口、导航和门户。','The name and logo appear on entry pages, navigation and portals.')}</p></div></div>
     <div className="brand-fields"><label>{t('中文名称','Chinese name')}<input ref={zhRef} required maxLength={40} value={draft.nameZh} aria-invalid={error==='name-required'&&!draft.nameZh.trim()} aria-describedby={error==='name-required'&&!draft.nameZh.trim()?'brand-settings-error':undefined} onChange={e=>{setDraft({...draft,nameZh:e.target.value});setError('')}} placeholder={t('请输入中文名称','Enter Chinese name')}/></label>
      <label>{t('英文名称','English name')}<input ref={enRef} required maxLength={80} value={draft.nameEn} aria-invalid={error==='name-required'&&!draft.nameEn.trim()} aria-describedby={error==='name-required'&&!draft.nameEn.trim()?'brand-settings-error':undefined} onChange={e=>{setDraft({...draft,nameEn:e.target.value});setError('')}} placeholder="Enter English name"/></label></div>
     <div className="brand-logo-field"><div className="brand-field-label">{t('平台标志','Platform logo')}</div><div className="brand-logo-row"><PlatformBrandMark brand={draft} className="brand-upload-mark"/><div><div className="brand-logo-actions"><button type="button" onClick={()=>{if(loading){++uploadVersion.current;setLoading(false)}else fileRef.current?.click()}}>{loading?t('取消上传','Cancel upload'):t('上传标志','Upload logo')}</button>{draft.logo&&<button type="button" onClick={()=>{++uploadVersion.current;setLoading(false);setDraft(d=>({...d,logo:undefined}));setError('')}}>{t('使用默认标志','Use default logo')}</button>}</div><p>{t('支持 PNG、JPG、WebP，最大 2 MB。建议使用正方形透明图片。','PNG, JPG or WebP up to 2 MB. A square transparent image is recommended.')}</p></div></div>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={upload}/></div>
    </section>
    <section className="brand-settings-card"><div className="brand-section-title"><span className="brand-section-icon" aria-hidden="true">文</span><div><h2>{t('默认语言','Default language')}</h2><p>{t('首次访问时使用此语言，用户可自行切换。','New visitors use this language and can switch it at any time.')}</p></div></div>
     <div className="brand-language-options">{(['zh','en'] as const).map(lang=><label key={lang} className={draft.defaultLanguage===lang?'selected':''}><input type="radio" name="brand-language" checked={draft.defaultLanguage===lang} onChange={()=>setDraft({...draft,defaultLanguage:lang})}/><span>{lang==='zh'?'简体中文':'English'}</span></label>)}</div>
    </section>
    {conflict&&<div className="brand-error" role="alert">{t('配置已在其他页面更新。','Settings changed in another tab.')} <button type="button" onClick={()=>{if(dirty&&!window.confirm(t('重新加载将放弃当前修改，继续？','Reloading discards your changes. Continue?')))return;baseline.current=JSON.stringify(current);setDraft(current);setError('');++uploadVersion.current;setLoading(false)}}>{t('重新加载','Reload settings')}</button></div>}
    {error&&<p id="brand-settings-error" className="brand-error" role="alert">{brandFeedbackText[error][language==='en'?1:0]}</p>}
    <div className="brand-settings-actions">{canRestore&&<button type="button" onClick={restore}>{t('恢复默认','Restore defaults')}</button>}<div><span className="brand-save-status" role="status">{loading?t('图片处理中','Processing image'):dirty?t('有未保存的修改','Unsaved changes'):t('已与保存的配置一致','All changes saved')}</span><button type="button" disabled={!dirty||loading} onClick={()=>{baseline.current=JSON.stringify(current);setDraft(current);setError('');++uploadVersion.current;setLoading(false)}}>{t('撤销修改','Undo changes')}</button><button className="primary" type="button" disabled={!dirty||loading||conflict} onClick={save}>{t('保存配置','Save settings')}</button></div></div>
   </div>
   <section className="brand-preview"><div className="brand-preview-title"><div><h2>{t('实时预览','Live preview')}</h2><p>{t('修改内容会即时显示在下方。','Changes appear below immediately.')}</p></div><span>{t('预览','Preview')}</span></div>
    <div className="brand-preview-languages" role="group" aria-label={t('预览语言','Preview language')}>{(['zh','en'] as const).map(lang=><button type="button" key={lang} aria-pressed={previewLanguage===lang} className={previewLanguage===lang?'selected':''} onClick={()=>setPreviewLanguage(lang)}>{lang==='zh'?'中文':'English'}</button>)}</div>
    <div className="brand-preview-window"><div className="brand-preview-nav"><PlatformBrandMark brand={draft}/><strong>{(previewLanguage==='zh'?draft.nameZh:draft.nameEn)||t('平台名称','Platform name')}</strong></div><div className="brand-preview-body"><div className="brand-preview-banner"><small>{previewLanguage==='zh'?'学习门户':'Learning portal'}</small><strong>{previewLanguage==='zh'?'让 AI 成为你的学习伙伴':'Your AI learning companion'}</strong></div><div className="brand-preview-lines"><i/><i/><i/></div></div></div>
    <p className="brand-preview-note">{t('中英文名称分别随界面语言显示。已选择语言的用户会保留个人偏好。','The name follows the interface language. Existing language preferences are preserved.')}</p>
   </section>
  </div>
 </div>;
}
