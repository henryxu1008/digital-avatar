import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {changeOwnPhone,maskAccountPhone,validAccountPhone} from './account-phone';
import {sendVisitorCode,checkVisitorCode,verificationIsDemo} from './visitor-verification';
import type {VerificationChallenge} from './visitor-verification';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {translate} from './i18n';
import {studentIdentifierIssue} from './student-number';

type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>};
export function PhoneSettings({store,user,setStore,embedded=false}:Props&{embedded?:boolean}){
 const [open,setOpen]=useState(false),[notice,setNotice]=useState('');
 const content=<><div className="phone-settings-head"><div><h3>绑定手机号</h3><p className="muted">用于账号验证和验证码登录。</p></div><button type="button" onClick={()=>{setNotice('');setOpen(true)}}>{user.phone?'更换手机号':'绑定手机号'}</button></div>
 <p className="phone-current">{user.phone?maskAccountPhone(user.phone):translate('未配置')}</p>
 {notice&&<p role="status">{translate(notice)}</p>}
 {open&&<PhoneDialog store={store} user={user} setStore={setStore} onClose={()=>setOpen(false)} onSaved={()=>{setOpen(false);setNotice('手机号已更新')}}/>}</>;
 return embedded?<div className="account-security-item phone-settings-embedded">{content}</div>:<section className="personal-profile-card phone-settings">{content}</section>;
}

function PhoneDialog({store,user,setStore,onClose,onSaved}:Props&{onClose:()=>void;onSaved:()=>void}){
 const latestStore=useRef(store);latestStore.current=store;
 const [originalPhone]=useState(user.phone);
 const [stage,setStage]=useState<'old'|'new'>(originalPhone?'old':'new');
 const [phone,setPhone]=useState(''),[code,setCode]=useState(''),[challenge,setChallenge]=useState<VerificationChallenge>();
 const [verifiedUntil,setVerifiedUntil]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false),[now,setNow]=useState(Date.now());
 const dialog=useDialogKeyboard(true,()=>{if(!busy)onClose()});
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer)},[]);
 const target=stage==='old'?originalPhone:phone.trim(),wait=challenge?.contact===target?Math.max(0,Math.ceil((challenge.resendAt-now)/1000)):0;
 const validTarget=()=>{
  if(!validAccountPhone(target)){setError('请输入有效的 11 位手机号。');return false}
  if(stage==='new'&&(target===user.phone||store.users.some(u=>u.id!==user.id&&u.phone===target))){setError('该号码已绑定，请使用其他号码。');return false}
  if(stage==='new'&&user.role==='学生端'){const issue=studentIdentifierIssue(store.users,user.id,target);if(issue){setError(issue);return false}}
  return true;
 };
 async function send(){if(busy||wait||!validTarget())return;setBusy(true);setError('');try{setChallenge(await sendVisitorCode(target));setCode('');setNow(Date.now())}catch(e){setError(e instanceof Error?e.message:'验证码发送失败')}finally{setBusy(false)}}
 async function confirm(){
  if(busy||!validTarget())return;
  if(user.phone!==originalPhone){setError('绑定号码已变更，请关闭后重新操作。');return}
  if(stage==='new'&&originalPhone&&Date.now()>=verifiedUntil){setStage('old');setChallenge(undefined);setCode('');setError('原号码验证已过期，请重新验证。');return}
  setBusy(true);setError('');
  try{
   await checkVisitorCode(challenge,target,code);
   if(stage==='old'){setVerifiedUntil(challenge!.expiresAt);setStage('new');setChallenge(undefined);setCode('');return}
   const current=latestStore.current,next=changeOwnPhone(current,user,originalPhone,target);
   if(next===current){setError('号码已被绑定或账号状态已变更，请重新操作。');return}
   setStore(next);onSaved();
  }catch(e){setError(e instanceof Error?e.message:'验证失败')}finally{setBusy(false)}
 }
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)onClose()}}><div ref={dialog} className="modal phone-dialog" role="dialog" aria-modal="true" aria-label="手机号设置">
 <div className="modal-head"><h2>{user.phone?'更换手机号':'绑定手机号'}</h2><button type="button" disabled={busy} onClick={onClose} aria-label="关闭">×</button></div>
 <p className="muted">{stage==='old'?'先验证原绑定号码，再验证新号码。':'验证新号码后保存。'}</p>
 <form onSubmit={e=>{e.preventDefault();void confirm()}}>
 {stage==='old'?<p>原手机号 · {maskAccountPhone(user.phone)}</p>:<label className="field">新手机号<input type="tel" inputMode="numeric" autoComplete="tel" value={phone} maxLength={11} onChange={e=>{setPhone(e.target.value.replace(/\D/g,''));setChallenge(undefined);setCode('');setError('')}} placeholder="请输入手机号"/></label>}
 <label className="field">验证码<div className="phone-code-row"><input inputMode="numeric" autoComplete="one-time-code" value={code} maxLength={6} onChange={e=>setCode(e.target.value.replace(/\D/g,''))}/><button type="button" disabled={busy||wait>0||stage==='new'&&!phone} onClick={()=>void send()}>{wait?`${wait}s 后重试`:'获取验证码'}</button></div></label>
 {challenge?.demoCode&&<p className="muted" role="status">开发环境验证码：{challenge.demoCode}，不会发送短信。</p>}
 {!verificationIsDemo&&<p className="muted">验证码将通过已配置的验证服务发送。</p>}
 {error&&<p role="alert">{error}</p>}
 <div className="modal-actions"><button type="button" disabled={busy} onClick={onClose}>取消</button><button className="primary" disabled={busy||!challenge||code.length!==6}>{stage==='old'?'验证并继续':'验证并保存'}</button></div>
 </form></div></div>;
}
