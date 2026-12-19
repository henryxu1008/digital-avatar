import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction,FormEvent} from 'react';
import type {Store} from './identity';
import type {VisitorAccount} from './market-conversations';
import {makeVisitorCredential,verifyVisitorCredential} from './visitor-auth';
import {checkVisitorCode,contactKind,normalizeContact,sendVisitorCode,verificationIsDemo} from './visitor-verification';
import type {VerificationChallenge} from './visitor-verification';
import {updateVisitorProfile} from './visitor-profile';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {translate} from './i18n';
import {visitorRegistrationTime} from './visitor-registration';
import {ProfilePhoto,ProfilePhotoField} from './profile-photo-field';
import {VisitorContactChoice} from './visitor-contact-choice';
import type {VisitorContactKind} from './visitor-contact-choice';
import './visitor-profile.css';

type EditMode='name'|'contact'|'password';
type Props={store:Store;visitor:VisitorAccount;setStore:Dispatch<SetStateAction<Store>>};
function maskedContact(value?:string){
 if(!value)return '未绑定';
 if(/^1\d{10}$/.test(value))return value.slice(0,3)+'****'+value.slice(-4);
 const [local,domain]=value.split('@');return domain?local.slice(0,2)+'***@'+domain:'未绑定';
}
export function VisitorProfilePanel(props:Props){
 const {visitor}=props;
 const registeredAt=visitorRegistrationTime(visitor);
 const [mode,setMode]=useState<EditMode|null>(null),[saved,setSaved]=useState(false);
 function edit(next:EditMode){setSaved(false);setMode(next)}
 return <section className="visitor-profile-panel">
  <div className="visitor-profile-panel-head"><div className="visitor-profile-identity"><ProfilePhoto className="visitor-profile-initial" photo={visitor.profilePhoto} name={visitor.name}/><div><h2>{visitor.name}</h2><p>{translate('个人资料')} · {visitor.id}</p></div></div>
   <button type="button" onClick={()=>edit('name')}>{translate('编辑资料')}</button></div>
  <dl className="visitor-profile-fields">
   <div><dt>{translate(contactKind(visitor.credential?.email||'')==='sms'?'手机号':contactKind(visitor.credential?.email||'')==='email'?'邮箱':'联系方式')}</dt><dd>{maskedContact(visitor.credential?.email)}</dd></div>
   <div><dt>{translate('注册时间')}</dt><dd>{registeredAt?new Date(registeredAt).toLocaleDateString('zh-CN'):translate('未记录')}</dd></div>
  </dl>
  <div className="visitor-profile-actions">
   <button type="button" onClick={()=>edit('contact')}>{translate('更换联系方式')}</button>
   <button type="button" onClick={()=>edit('password')}>{translate('修改密码')}</button>
  </div>
  {saved&&<p role="status">{translate('个人资料已保存')}</p>}
  {mode&&<VisitorProfileEditor key={mode} {...props} mode={mode} onClose={()=>setMode(null)} onSaved={()=>{setMode(null);setSaved(true)}}/>}
 </section>;
}

function VisitorProfileEditor({store,visitor,setStore,mode,onClose,onSaved}:Props&{mode:EditMode;onClose:()=>void;onSaved:()=>void}){
 const latest=useRef(store);latest.current=store;
 const [name,setName]=useState(visitor.name),[contact,setContact]=useState(''),[current,setCurrent]=useState(''),[password,setPassword]=useState(''),[repeat,setRepeat]=useState('');
 const [contactType,setContactType]=useState<VisitorContactKind>(()=>contactKind(visitor.credential?.email||'')||'sms');
 const [photo,setPhoto]=useState(visitor.profilePhoto||''),[photoBusy,setPhotoBusy]=useState(false);
 const [challenge,setChallenge]=useState<VerificationChallenge>(),[code,setCode]=useState(''),[clock,setClock]=useState(Date.now);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const active=challenge?.contact===normalizeContact(contact)?challenge:undefined;
 const cooldown=active?Math.max(0,Math.ceil((active.resendAt-clock)/1000)):0;
 const dialog=useDialogKeyboard(true,()=>{if(!busy)onClose()});
 useEffect(()=>{if(!challenge)return;const timer=window.setInterval(()=>setClock(Date.now()),1000);return()=>window.clearInterval(timer)},[challenge]);
 function contactIssue(){
  const normalized=normalizeContact(contact);
  if(contactKind(normalized)!==contactType)return contactType==='sms'?'请输入有效手机号':'请输入有效邮箱';
  if(latest.current.visitorAccounts?.some(v=>v.credential?.email===normalized))return '该手机号或邮箱已注册';
 }
 async function sendCode(){
  const issue=contactIssue();if(issue){setError(issue);return}
  if(busy||cooldown)return;setBusy(true);setError('');
  try{setChallenge(await sendVisitorCode(contact));setCode('');setClock(Date.now())}
  catch(e){setError(e instanceof Error?e.message:'验证码发送失败')}
  finally{setBusy(false)}
 }
 async function save(e:FormEvent){
  e.preventDefault();if(busy||photoBusy)return;setError('');
  if(mode==='name'&&(!name.trim()||name.trim().length>40)){setError('请输入不超过40字的称呼');return}
  if(mode==='contact'){const issue=contactIssue();if(issue){setError(issue);return}if(!active){setError('请先向新联系方式发送验证码');return}}
  if(mode==='password'&&password!==repeat){setError('两次密码不一致');return}
  setBusy(true);
  try{
   const change:{name?:string;profilePhoto?:string;credential?:VisitorAccount['credential']}={};
   if(mode==='name'){change.name=name;change.profilePhoto=photo}
   else{
    if(!visitor.credential||!await verifyVisitorCredential(visitor.credential,current))throw Error('当前密码错误');
    if(mode==='contact'){await checkVisitorCode(active,contact,code);change.credential=await makeVisitorCredential(contact,current)}
    else change.credential=await makeVisitorCredential(visitor.credential.email,password);
   }
   const next=updateVisitorProfile(latest.current,visitor.id,visitor,change);
   if(next===latest.current)throw Error('资料已变更或账号不可用，请关闭后重新编辑');
   setStore(s=>updateVisitorProfile(s,visitor.id,visitor,change));onSaved();
  }catch(e){setError(e instanceof Error?e.message:'保存失败')}
  finally{setBusy(false)}
 }
 const title=mode==='name'?'编辑资料':mode==='contact'?'更换联系方式':'修改密码';
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)onClose()}}>
  <div ref={dialog} className="modal visitor-profile-dialog" role="dialog" aria-modal="true" aria-label={translate(title)}>
   <div className="modal-head"><h2>{translate(title)}</h2><button type="button" disabled={busy} onClick={onClose} aria-label={translate('关闭')}>×</button></div>
   <form onSubmit={save}>
    {mode==='name'?<><ProfilePhotoField photo={photo} name={name} onChange={setPhoto} onBusy={setPhotoBusy}/><label>{translate('称呼')}<input value={name} maxLength={40} onChange={e=>setName(e.target.value)} required/></label></>:<>
     <label>{translate('当前密码')}<input type="password" autoComplete="current-password" value={current} onChange={e=>setCurrent(e.target.value)} required/></label>
     {mode==='contact'?<>
      <VisitorContactChoice kind={contactType} value={contact} disabled={busy} onKindChange={kind=>{setContactType(kind);setChallenge(undefined);setCode('');setError('')}} onChange={value=>{setContact(value);setChallenge(undefined);setCode('');setError('')}}/>
      <button type="button" disabled={busy||!!cooldown} onClick={()=>void sendCode()}>{cooldown?cooldown+'s':translate('获取验证码')}</button>
      {active&&<p role="status">{verificationIsDemo?'本地演示验证码 '+active.demoCode+'，未发送短信或邮件。':'验证码已发送，请查收短信或邮件。'}</p>}
      <label>{translate('验证码')}<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value)} required/></label>
     </>:<>
      <label>{translate('新密码')}<input type="password" autoComplete="new-password" minLength={8} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} required/></label>
      <label>{translate('确认密码')}<input type="password" autoComplete="new-password" maxLength={128} value={repeat} onChange={e=>setRepeat(e.target.value)} required/></label>
     </>}
    </>}
    {error&&<p role="alert">{translate(error)}</p>}
    <div className="modal-actions"><button type="button" disabled={busy} onClick={onClose}>{translate('取消')}</button><button className="primary" disabled={busy||photoBusy} type="submit">{translate('保存')}</button></div>
   </form>
  </div>
 </div>;
}
