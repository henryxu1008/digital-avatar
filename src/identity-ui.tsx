import {schoolLoginPath,schoolSession} from './school-session';
import {mode as workspaceMode} from './teaching-mode';
import {loginDirectory} from './local-persistence';
import {getPlatformBrand} from './platform-brand';
import {brandName,PlatformBrandMark} from './platform-brand-mark';
import {ClassManagement} from './class-management';
import {canManageAdminPage} from './admin-roles';
import {AdminRolesPanel} from './admin-roles-ui';
import {OrganizationManager} from './organization-manager';
import type {OrganizationView} from './organization-manager';
import {ClassEditor} from './class-editor';
import {UserEditor} from './user-editor';
import {UserDirectory} from './user-directory-ui';
import type {Dispatch,SetStateAction} from 'react';
import {verifyAdminCredential} from './admin-accounts';
import {accountRoleEnabled} from './admin-roles';
import {verifyAccountCredential} from './account-credentials';
import {translate} from './i18n';
import {ClassImportPanel} from './class-import-panel';
import {useEffect,useState} from 'react';
import {checkVisitorCode,sendVisitorCode,smsVerificationAvailable} from './visitor-verification';
import type {VerificationChallenge} from './visitor-verification';
import type {Role} from './navigation';
import {roles} from './navigation';
import {isFull,classesFor,saveUser,saveClass,audit,campusTestUser} from './identity';
import type {User,Store,Classroom} from './identity';
// Campus learning ecosystem: layered perspective, floating modules and accessible reduced motion.
function EducationVisual(){
 const nodes=[
 {id:'teaching',name:'课程服务',caption:'课程知识 · 智能答疑'},
 {id:'knowledge',name:'知识学习',caption:'教材章节 · 学习资源'},
 {id:'avatar',name:'个人分身',caption:'人格设定 · 长期记忆'},
 {id:'practice',name:'智能体实训',caption:'技能开发 · 沙盒实践'}
 ] as const;
 return <div className="auth-visual edu-visual" aria-hidden="true"
 onPointerMove={e=>{if(e.pointerType==='touch'||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;const r=e.currentTarget.getBoundingClientRect();const x=(e.clientX-r.left)/Math.max(r.width,1)-.5;const y=(e.clientY-r.top)/Math.max(r.height,1)-.5;e.currentTarget.style.setProperty('--edu-rx',(-y*7).toFixed(2)+'deg');e.currentTarget.style.setProperty('--edu-ry',(x*10).toFixed(2)+'deg')}}
 onPointerLeave={e=>{e.currentTarget.style.setProperty('--edu-rx','0deg');e.currentTarget.style.setProperty('--edu-ry','0deg')}}>
 <div className="edu-scene">
  <div className="edu-ground"><div className="edu-grid"/><div className="edu-ring edu-ring-outer"/><div className="edu-ring edu-ring-inner"/><div className="edu-platform"><i/><i/><i/></div></div>
  <svg className="edu-links" viewBox="0 0 600 300" preserveAspectRatio="none" fill="none">
   <defs><linearGradient id="edu-link"><stop stopColor="#91acd8"/><stop offset=".5" stopColor="#627ed0"/><stop offset="1" stopColor="#a1b8e9"/></linearGradient></defs>
   <path className="edu-link-track" d="M125 63 C201 63 222 95 300 128 M475 63 C399 63 378 95 300 128 M125 237 C201 237 222 173 300 145 M475 237 C399 237 378 173 300 145"/>
   <path className="edu-link-flow" d="M125 63 C201 63 222 95 300 128 M475 63 C399 63 378 95 300 128 M125 237 C201 237 222 173 300 145 M475 237 C399 237 378 173 300 145"/>
   <ellipse cx="300" cy="160" rx="166" ry="64" className="edu-orbit-line"/>
  </svg>
  <div className="edu-hub"><div className="edu-hub-float"><div className="edu-cube"><div className="edu-cube-side edu-cube-back"/><div className="edu-cube-side edu-cube-right"/><div className="edu-cube-side edu-cube-top"/><div className="edu-cube-face"><span className="edu-core-mark"><svg viewBox="0 0 48 48" fill="none"><path d="M4 12c7-3 14-2 20 4 6-6 13-7 20-4v23c-7-3-14-2-20 4-6-6-13-7-20-4V12Z" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round"/><path d="M24 16v23M10 19l8 3m-8 3 8 3m12-6 8-3m-8 9 8-3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/><path d="m24 1 1.6 4.4L30 7l-4.4 1.6L24 13l-1.6-4.4L18 7l4.4-1.6Z" fill="currentColor"/></svg></span><strong>AI</strong><span>教学实训中枢</span><i/></div></div></div></div>
  {nodes.map(node=><div className={'edu-node edu-node-'+node.id} key={node.id}><div className="edu-node-card"><span className="edu-node-icon"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
  {node.id==='teaching'?<><path d="m3 10 13-6 13 6-13 6-13-6Zm5 3v8c4 4 12 4 16 0v-8M29 10v9"/><path d="M20 25h7l3 3v-8h-4" opacity=".7"/></>:node.id==='knowledge'?<><path d="M3 6c5-2 9 0 13 4 4-4 8-6 13-4v20c-5-2-9 0-13 3-4-3-8-5-13-3V6Zm13 4v19"/><path d="m7 13 5 2m-5 4 5 2m8-6 5-2m-5 8 5-2"/></>:node.id==='avatar'?<><circle cx="12" cy="10" r="4.5"/><path d="M3 25v-2a9 9 0 0 1 18 0v2H3Z"/><path d="M21 5h5v5M23 13a4 4 0 0 0 0 8m2 2 4 2m0-10-4-2" strokeDasharray="2 2"/><path d="m25 3 1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3Z" fill="currentColor" stroke="none"/></>:<><rect x="3" y="5" width="26" height="22" rx="4"/><path d="m11 12-5 4 5 4m10-8 5 4-5 4m-3-10-4 12M4 9h24"/></>}
  </svg></span><span className="edu-node-copy"><b>{node.name}</b><small>{node.caption}</small></span></div></div>)}
  <span className="edu-spark edu-spark-a"/><span className="edu-spark edu-spark-b"/><span className="edu-spark edu-spark-c"/>
 </div>
 </div>
}
export function Login({store,role,onRole,onLogin,onRegister,error}:{store:Store;role:Role;onRole:(r:Role)=>void;onLogin:(id:string)=>void;onRegister:(phone:string)=>void;error:string}){
 const [account,setAccount]=useState('');const [password,setPassword]=useState('');const [showPassword,setShowPassword]=useState(false);const [method,setMethod]=useState<'otp'|'sso'>('sso');const [phone,setPhone]=useState('');const [code,setCode]=useState('');const [challenge,setChallenge]=useState<VerificationChallenge>();const [smsReady,setSmsReady]=useState(false);const [sending,setSending]=useState(false);const [clock,setClock]=useState(Date.now());const [message,setMessage]=useState('');
 const target=phone.trim(),smsEnabled=role!=='管理端',wait=challenge?.contact===target?Math.max(0,Math.ceil((challenge.resendAt-clock)/1000)):0;
 useEffect(()=>{if(schoolSession||workspaceMode!=='demo')return;let active=true;void smsVerificationAvailable().then(enabled=>{if(active)setSmsReady(enabled)});return()=>{active=false}},[]);
 useEffect(()=>{if(!challenge)return;const timer=window.setInterval(()=>setClock(Date.now()),1000);return()=>window.clearInterval(timer)},[challenge]);
 async function sendCode(){
  if(schoolSession||workspaceMode!=='demo'||role==='管理端'||wait||sending)return;
  if(!/^1[3-9]\d{9}$/.test(target)){setMessage('请输入有效的 11 位手机号。');return}
  if(!smsReady){setMessage('短信验证码服务暂不可用，请先使用校园账号登录。');return}
  setSending(true);setMessage('');
  try{
   const candidate=await loginDirectory(store,'phone',target);
   if(!candidate.users.some(u=>u.phone===target&&u.role===role&&u.status==='启用'&&accountRoleEnabled(candidate,u))){setMessage('该手机号没有启用中的对应身份，请联系管理员。');return}
   setChallenge(await sendVisitorCode(target));setCode('');setClock(Date.now());setMessage('验证码已发送，请查收短信。');
  }catch(e){setMessage(e instanceof Error?e.message:'验证码发送失败，请稍后重试。')}finally{setSending(false)}
 }
 async function submit(){
  if(schoolSession){location.assign(schoolLoginPath(location));return}
  if(workspaceMode!=='demo'){location.reload();return}
  if(method==='sso'){
   let u;
   try{
    const id=account.trim().toUpperCase(),candidate=await loginDirectory(store,'id',id);
    if(role==='管理端'&&candidate.adminCredentials?.[id])u=await verifyAdminCredential(candidate,id,password);
    else if(candidate.accountCredentials?.[id]){
     const ok=await verifyAccountCredential(candidate.accountCredentials[id],password);
     if(ok)u=candidate.users.find(x=>x.id===id&&x.role===role&&x.status==='启用'&&accountRoleEnabled(candidate,x));
    }else u=campusTestUser(candidate,role,account,password);
   }catch{setMessage('账号验证失败，请重试');return}
   if(!u){setMessage('账号或密码错误，或当前角色未获授权');return}
   onLogin(u.id);return;
  }
  if(role==='管理端'){setMethod('sso');return}
 try{await checkVisitorCode(challenge,target,code)}catch(e){setMessage(e instanceof Error?e.message:'验证码错误或已过期，请重新获取。');return}
 try{
  const candidate=await loginDirectory(store,'phone',target);
  const u=candidate.users.find(u=>u.phone===target&&u.role===role&&u.status==='启用'&&accountRoleEnabled(candidate,u));if(u){onLogin(u.id);return}
 }catch{setMessage('账号验证失败，请重试');return}
 setMessage(role==='学生端'?'尚未绑定有效学生身份，请联系校方完成身份认证。':'当前手机号未获对应角色授权，请联系管理员。')}
 return <div className="auth-screen"><div className="auth-intro">
 <div className="auth-school"><div className="auth-school-emblem" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><path d="M24 4 44 15v3H4v-3L24 4Z" fill="currentColor"/><path d="M9 21h5v15H9zm12.5 0h5v15h-5zM34 21h5v15h-5zM5 39h38v4H5z" fill="currentColor"/><circle cx="24" cy="12" r="2.4" fill="white"/></svg></div><div><div className="auth-school-name">湖北经济学院</div><div className="auth-school-en">HUBEI UNIVERSITY OF ECONOMICS</div></div></div>
 <div className="auth-hero"><div className="auth-product"><PlatformBrandMark brand={getPlatformBrand(store)}/>{brandName(getPlatformBrand(store))} · AI 教学实训平台</div><h1>课程学习<br/><span>一人一分身</span></h1><p>面向教学、学习与智能体工程实训的校园 AI 工作空间。</p>
 <EducationVisual/></div>
 <div className="auth-features"><div><b>智慧教学</b><small>课程服务</small></div><div><b>自主学习</b><small>个人分身</small></div><div><b>实训创新</b><small>智能体工程</small></div></div>
 </div><div className="auth-main"><div className="auth-box"><div className="auth-role-tabs">{roles.map(r=><button key={r} className={r===role?'selected':''} onClick={()=>{setMethod('sso');setMessage('');onRole(r)}}>{translate(r)}</button>)}</div><h1>{translate(role+'登录')}</h1><p className="muted">欢迎登录{brandName(getPlatformBrand(store))}</p>{workspaceMode==='demo'&&<div className="auth-methods"><button className={method==='sso'?'selected':''} onClick={()=>{setMethod('sso');setMessage('')}}>校园账号</button>{smsEnabled&&<button className={method==='otp'?'selected':''} onClick={()=>{setMethod('otp');setMessage('')}}>短信验证码</button>}</div>}<form onSubmit={e=>{e.preventDefault();void submit()}}>{workspaceMode==='demo'&&(method==='sso'?<><label className="field">校园账号<input autoComplete="username" value={account} placeholder="请输入学号或校园账号" onChange={e=>{setAccount(e.target.value);setMessage('')}}/></label><label className="field">密码<div className="otp-row"><input autoComplete="current-password" type={showPassword?'text':'password'} value={password} placeholder="请输入密码" onChange={e=>{setPassword(e.target.value);setMessage('')}}/><button type="button" onClick={()=>setShowPassword(v=>!v)}>{showPassword?'隐藏':'显示'}</button></div></label></>:<><label className="field">手机号<input autoComplete="tel" inputMode="tel" maxLength={11} value={phone} placeholder="请输入手机号" onChange={e=>{setPhone(e.target.value);setChallenge(undefined);setCode('');setMessage('')}}/></label><label className="field">验证码<div className="otp-row"><input aria-label="验证码" autoComplete="one-time-code" inputMode="numeric" value={code} onChange={e=>setCode(e.target.value)} maxLength={6} placeholder="请输入验证码"/><button type="button" disabled={sending||wait>0} onClick={()=>void sendCode()}>{sending?'发送中…':wait?`${wait}s 后重试`:'获取验证码'}</button></div></label></>)}{(message||error)&&<p role="status" className="auth-info">{message||error}</p>}<button type="submit" className="primary auth-submit">登录</button></form>{(smsEnabled||schoolSession)&&<p className="muted auth-disclaimer">{schoolSession?'请使用学校统一身份认证登录。':workspaceMode!=='demo'?'请确认学校会话后重试。':'当前仅支持本地测试账号，请勿输入真实校园密码。'}</p>}</div></div></div>
}
export function IdentityPanel({store,user,page,setStore,notify,initialClassId,onAdmin,organizationTarget,organizationView,onOrganizationRecords,onOrganizationBack}:{store:Store;user:User;page:string;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;initialClassId?:string;onAdmin:()=>void;organizationTarget?:{page:string;id:string};organizationView?:OrganizationView;onOrganizationRecords:(page:"用户管理"|"课程与班级",id:string,view:OrganizationView)=>void;onOrganizationBack:()=>void}){
 const [editing,setEditing]=useState<User|null>(null);const [roleLocked,setRoleLocked]=useState(false);
 function submit(next:Store){if(store.school||next===store){notify('操作未保存：请检查授权、重复身份及必填字段');return false}setStore(next);notify('数据已保存');return true}
 const back=organizationTarget&&organizationTarget.page===page?<button className="back-link" onClick={onOrganizationBack}>← 返回组织管理</button>:null;
 if(page==='用户管理')return <>{back}<UserDirectory initialOrg={organizationTarget?.page==='用户管理'?organizationTarget.id:undefined} store={store} user={user} setStore={setStore} notify={notify} onAdmin={onAdmin} onCreate={(role,locked,orgId)=>{setRoleLocked(locked);setEditing({id:(role==='教师端'?'T-':'S-')+crypto.randomUUID().slice(0,8).toUpperCase(),name:'',phone:'',role,orgId:orgId||'O00',status:'启用',access:'普通'})}} onEdit={u=>{setRoleLocked(true);setEditing({...u})}} onToggle={u=>{if(window.confirm('确认'+(u.status==='启用'?'停用':'启用')+'此账号？'))submit(saveUser(store,user,{...u,status:u.status==='启用'?'停用':'启用'}))}}/>{!store.school&&editing&&<UserEditor key={editing.id} store={store} initial={editing} roleLocked={roleLocked} onClose={()=>setEditing(null)} onSave={(u,credential)=>{const saved=saveUser(store,user,u);if(saved===store){submit(saved);return false}const next=credential?{...saved,accountCredentials:{...saved.accountCredentials,[u.id]:credential}}:saved;const ok=submit(next);if(ok)setEditing(null);return ok}}/>}</>;
 if(page==='组织管理')return <OrganizationManager store={store} user={user} setStore={setStore} notify={notify} onRecords={onOrganizationRecords} initialView={organizationView}/>;
 if(page==='用户与权限')return <AdminRolesPanel store={store} user={user} setStore={setStore} notify={notify}/>;
 return <ClassManagement store={store} user={user} setStore={setStore} notify={notify} page={page} initialClassId={initialClassId} initialOrg={organizationTarget?.page===page?organizationTarget.id:undefined} onBack={organizationTarget?.page===page?onOrganizationBack:undefined}/>;
}
