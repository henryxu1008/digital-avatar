import {useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import type {Dispatch,SetStateAction} from 'react';
import type {Store} from './identity';
import {marketWorkspace} from './market-workspace-data';
import {caseWrite} from './school-cases';
import {receiptFor} from './lead-query';
import type {ConsultationInput} from './consultation';
import {validateConsultation} from './consultation';
import {createServiceLead,publicServiceConsultation} from './service-consultation';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {useLanguage} from './i18n';
import {brandText} from './platform-brand-text';

export type ConsultationSelection={ownerId:string;productId:string;version:string;name:string;ownerName:string;source?:'智能服务卡片'|'分享链接'};
const blank=():ConsultationInput=>({requestId:crypto.randomUUID(),name:'',contactType:'电子邮箱',contact:'',need:'',consent:false});
export function ServiceConsultationDialog({store,setStore,selection,actorId,onClose}:{
 store:Store;setStore:Dispatch<SetStateAction<Store>>;selection:ConsultationSelection;actorId?:string;onClose:()=>void;
}){
 const {ownerId,productId,version,name,ownerName,source}=selection;
 const language=useLanguage(),t=(zh:string,en:string)=>brandText(language,zh,en);
 const errorEnglish:Record<string,string>={
  '请先确认联系方式的使用授权。':'Please consent to the use of your contact details.',
  '称呼不得超过40个字。':'Name must be at most 40 characters.',
  '请填写联系方式。':'Enter contact details.',
  '当前仅支持1990000开头的11位测试号码，请勿填写真实手机号。':'Use an 11-digit test number starting with 1990000.',
  '请使用 example.com、example.org 或 example.net 测试邮箱。':'Use a test email at example.com, example.org or example.net.',
  '请使用 test_ 开头的测试微信号。':'Use a test WeChat ID starting with test_.',
  '请选择联系方式类型。':'Choose a contact type.',
  '请填写咨询需求，最多1000字。':'Enter inquiry details, up to 1,000 characters.',
  '请求无效，请重新打开表单。':'Invalid request. Reopen the form.'
 };
 const [input,setInput]=useState(blank),[error,setError]=useState(''),[receipt,setReceipt]=useState(''),[pending,setPending]=useState('');
 const [persisted,setPersisted]=useState<boolean|null>(null);
 const service=publicServiceConsultation(store,ownerId,productId);
 const remote=marketWorkspace(store),actor=remote?.state.actor;
 const changed=remote?!actor||actor.sub===ownerId||!remote.entries.some(e=>e.ownerId===ownerId&&e.products.some(p=>p.id===productId&&p.updatedAt===version)):
  !service||service.product.updatedAt!==version||actorId===ownerId;
 useEffect(()=>{
  if(!pending||remote)return;
  let active=true;
  const timer=window.setTimeout(()=>{
   void receiptFor(ownerId,productId,pending).then(id=>{
    if(!active)return;
    if(id){setReceipt(id);setPersisted(true);setError('')}
    else setError('服务状态已变化，咨询未提交，请重新选择服务。');
    setPending('');
   }).catch(()=>{
    if(!active)return;
    setPersisted(false);setPending('');setError('提交失败，请重试。');
   });
  },0);
  return()=>{active=false;window.clearTimeout(timer)};
 },[pending,ownerId,productId]);
 const close=()=>{if(!receipt&&(input.name||input.contact||input.need||input.consent)&&!window.confirm('放弃尚未提交的咨询？'))return;onClose()};
 const ref=useDialogKeyboard(true,close);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(pending||receipt)return;if(changed){setError('服务已变更，请关闭后重新打开咨询。');return}
  const issue=validateConsultation(input);if(issue){setError(issue);return}
  if(remote&&actor){
   setPending(input.requestId);
   try{
    const {name,contact,contactType,consent,need}=input;
    const result=await caseWrite(store,{action:'ops-open',kind:'lead',productId,version:Number(version),body:need,
     inquiry:{name,contact,contactType,consent,source:source??'智能服务卡片'}},remote.visitor?actor.sub:undefined);
    setReceipt(result.targetId);setPersisted(true);setError('');
   }catch(e){setError(e instanceof Error?e.message:'提交失败，请重试。')}
   finally{setPending('')}
   return;
  }
  const metadata={id:'L-'+crypto.randomUUID(),time:new Date().toISOString(),version,source};
  const result=createServiceLead(store,ownerId,productId,input,actorId,metadata);
  if(result.error||!result.id){setError(result.error||'提交失败，请重试。');return}
  setPending(input.requestId);setStore(s=>createServiceLead(s,ownerId,productId,input,actorId,metadata).store);setError('');
 }
 return createPortal(<div className="overlay" onClick={close}><div ref={ref} className="modal consultation-modal" role="dialog" aria-modal="true" aria-label={t('服务咨询','Service inquiry')} onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><h2>{receipt?t('咨询已登记','Inquiry recorded'):t('服务咨询','Service inquiry')}</h2><button type="button" aria-label={t('关闭咨询','Close inquiry')} onClick={close}>×</button></div>
  {receipt?<><p role="status">{t('咨询编号','Inquiry ID')} {receipt}</p>{persisted===false?<p role="alert">{t('浏览器未能保存记录，关闭页面后可能丢失。请检查存储空间或其他标签页冲突。','Browser storage could not save this record. It may be lost when you close the page. Check storage space or other tabs.')}</p>:<p className="muted">{t('记录保存在当前浏览器。','Records are stored in this browser.')}</p>}<div className="modal-actions"><button className="primary" onClick={close}>{t('完成','Done')}</button></div></>:<form onSubmit={submit}>
   <p className="muted">{t('咨询服务','Service')}：{name} · {ownerName}</p>
   {changed&&<p role="alert">{t('服务已更新或下架，请关闭后重新选择服务。','This service has changed or been withdrawn. Close and select it again.')}</p>}
   <p className="muted">{t('请勿填写敏感联系方式；提交记录仅保存在当前浏览器，不会发送给管理员或跨设备同步。','Avoid sensitive contact details. Submissions are stored in this browser and are not sent to administrators or synced across devices.')}</p>
   <label className="field">{t('您的称呼','Your name')}<input maxLength={40} value={input.name} onChange={e=>setInput({...input,name:e.target.value})}/></label>
   <label className="field">{t('联系方式类型','Contact type')}<select value={input.contactType} onChange={e=>setInput({...input,contactType:e.target.value as ConsultationInput['contactType'],contact:''})}><option value="电子邮箱">{t('电子邮箱','Email')}</option><option value="手机号">{t('手机号','Mobile')}</option><option value="微信">{t('微信','WeChat')}</option></select></label>
   <label className="field">{t('联系方式','Contact details')}<input required maxLength={100} value={input.contact} onChange={e=>setInput({...input,contact:e.target.value})} placeholder={input.contactType==='电子邮箱'?'name@example.com':input.contactType==='手机号'?'19900000000':'test_wechat'}/></label>
   <label className="field">{t('咨询需求','Inquiry details')}<textarea required maxLength={1000} value={input.need} onChange={e=>setInput({...input,need:e.target.value})}/></label>
   <label className="source"><input type="checkbox" checked={input.consent} onChange={e=>setInput({...input,consent:e.target.checked})}/>{t('同意将信息提供给该服务作者用于本次咨询','I agree to share these details with the service author for this inquiry.')}</label>
   {error&&<p role="alert">{t(error,errorEnglish[error]||'The inquiry could not be submitted. Please reopen the service.')}</p>}
   <div className="modal-actions"><button type="button" onClick={close}>{t('取消','Cancel')}</button><button className="primary" type="submit" disabled={!input.consent||!!pending||changed}>{pending?t('提交中…','Submitting…'):t('提交咨询','Submit inquiry')}</button></div>
  </form>}
 </div></div>,document.body);
}
