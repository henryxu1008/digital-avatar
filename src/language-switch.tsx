import {useSchoolLanguage} from './school-language';
import {setLanguage,useLanguage} from './i18n';

export function LanguageSwitch(){
 const language=useLanguage(),school=useSchoolLanguage(),choose=school?school.choose:setLanguage;
 return <div className="language-switch" role="group" aria-label="界面语言">
  <button type="button" lang="zh-CN" aria-pressed={language==='zh'} disabled={!!school&&(school.busy||!!school.error)} onClick={()=>choose('zh')}>中文</button>
  <button type="button" lang="en" aria-pressed={language==='en'} disabled={!!school&&(school.busy||!!school.error)} onClick={()=>choose('en')}>English</button>
 {school?.error&&<button type="button" title={school.error} aria-label={school.error+'，刷新语言偏好'} onClick={school.refresh}>重试</button>}
 </div>;
}

export function VisitorLanguageSelect(){
 const language=useLanguage();
 return <select className="visitor-language-select" aria-label="界面语言" value={language} onChange={e=>setLanguage(e.target.value==='en'?'en':'zh')}>
  <option value="zh">中文</option><option value="en">English</option>
 </select>;
}
