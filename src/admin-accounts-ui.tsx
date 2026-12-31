import {useSchoolDirectory} from './school-directory';
import {canReadSchoolDirectory} from './identity';
import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {activeUser,isFull,organizationStatus} from './identity';
import {makeAdminCredential,saveAdminAccount} from './admin-accounts';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {ProfilePhoto,ProfilePhotoField} from './profile-photo-field';
import {OrganizationPicker} from './organization-picker';

type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(message:string)=>void};
type Draft={account:User;mode:'create'|'edit'};

function AccountIcon({kind}:{kind:'users'|'active'|'shield'}){
 const paths={users:<><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5v1"/></>,active:<><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></>,shield:<><path d="M12 3 4 6v6c0 5 4 8 8 10 4-2 8-5 8-10V6Z"/><path d="m9 12 2 2 4-5"/></>};
 return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[kind]}</svg>;
}

function PasswordVisibilityIcon({visible}:{visible:boolean}){
 return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{visible?<><path d="m3 3 18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.5 0 9 7 9 7a15 15 0 0 1-3 3.8M6.2 6.2C3.9 7.7 3 12 3 12s3.5 7 9 7a10.3 10.3 0 0 0 3-.5"/></>:<><path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z"/><circle cx="12" cy="12" r="3"/></>}</svg>;
}

export function AdminAccounts({store,user,setStore,notify}:Props){
 const [query,setQuery]=useState(''),[scope,setScope]=useState('全部'),[status,setStatus]=useState('全部'),[draft,setDraft]=useState<Draft|null>(null);
 const school=!!store.school;
 const {data,message}=useSchoolDirectory(store,user,'管理员账号',{pageSize:100,role:'管理端',q:query,status,
  permission:scope==='全部'?undefined:scope});
 const actor=activeUser(store,user.id);if(!actor||(school?!canReadSchoolDirectory(store,user,'管理员账号'):!isFull(actor)))return <p role="alert">仅完整管理员可以管理管理员账号。</p>;
 const grants=new Map(data?.items.map(r=>[r.id,r.permissions.join('、')||'无有效授权']));
 const accounts=school?[]:store.users.filter(u=>u.role==='管理端');
 const rows:User[]=school?(data?.items??[]).map(r=>({id:r.id,name:r.name,role:'管理端',orgId:'school',
  phone:'',status:r.enabled?'启用':'停用',access:'受限管理'})):accounts.filter(u=>(scope==='全部'||u.access===scope)&&(status==='全部'||u.status===status)&&[u.name,u.id,u.phone].join(' ').includes(query.trim()));
 function toggle(u:User){
  if(school||u.id===user.id)return;
  const nextStatus=u.status==='启用'?'停用':'启用';
  if(!window.confirm(`确认${nextStatus}管理员 ${u.name}？`))return;
  const next=saveAdminAccount(store,user,{...u,status:nextStatus});
  if(next===store){notify('操作失败，请检查权限和账号状态。');return}
  setStore(next);notify(`管理员已${nextStatus}`);
 }
 function create(){if(school)return;setDraft({mode:'create',account:{id:'A-'+crypto.randomUUID().slice(0,8).toUpperCase(),name:'',phone:'',role:'管理端',orgId:'O00',status:'启用',access:'受限管理',adminRoleId:store.adminRoles?.find(r=>r.enabled)?.id}})}
 return <div className="admin-accounts"><div className="heading"><div><h1>管理员账号</h1><p>{school?'按校方名册查看管理员及其有效授权。':'管理管理员身份、角色和登录凭据。'}</p></div>{!school&&<button className="primary" onClick={create}><span aria-hidden="true">＋</span> 新增管理员</button>}</div>
 <div className="admin-account-summary">
 {([{kind:'users',label:'管理员总数',value:school?data?.counts.admins??'—':accounts.length},{kind:'active',label:school?'有效授权账号':'启用账号',value:school?data?.counts.activeAdmins??'—':accounts.filter(u=>u.status==='启用').length},{kind:'shield',label:school?'校方授权项':'系统管理员',value:school?data?.grants.length??'—':accounts.filter(u=>u.status==='启用'&&isFull(u)).length}] as const).map(item=><div key={item.kind} className={'admin-stat admin-stat-'+item.kind}><span className="admin-stat-icon"><AccountIcon kind={item.kind}/></span><div><small>{item.label}</small><strong>{item.value}</strong></div></div>)}
 </div>
 <section className="admin-account-directory"><div className="admin-directory-heading"><h2>账号列表 <span>{data?.total??rows.length}</span></h2><p>{school?'按姓名、账号、授权或状态筛选。':'查看和维护管理员账号'}</p></div>
 <div className="admin-account-filters"><input aria-label="搜索管理员" placeholder={school?'搜索姓名或账号':'搜索姓名、账号或手机号'} value={query} onChange={e=>setQuery(e.target.value)}/><label>管理范围<select aria-label="管理范围筛选" value={scope} onChange={e=>setScope(e.target.value)}><option>全部</option>{school?Array.from(new Set([...(data?.grants??[]).map(g=>g.permission),...(scope==='全部'?[]:[scope])])).map(p=><option key={p}>{p}</option>):<><option value="完整管理">系统管理员</option><option value="受限管理">业务角色</option></>}</select></label><label>账号状态<select aria-label="账号状态筛选" value={status} onChange={e=>setStatus(e.target.value)}>{['全部','启用','停用'].map(v=><option key={v}>{v}</option>)}</select></label>{(query||scope!=='全部'||status!=='全部')&&<button onClick={()=>{setQuery('');setScope('全部');setStatus('全部')}}>重置筛选</button>}</div>
 <div className="admin-account-table-wrap"><table><thead><tr><th>管理员</th><th>账号</th>{!school&&<th>手机号</th>}<th>管理角色</th><th>状态</th>{!school&&<th>操作</th>}</tr></thead><tbody>{rows.map(u=><tr key={u.id}><td data-label="管理员"><div className="admin-account-person"><ProfilePhoto className="admin-account-avatar" photo={u.profilePhoto} name={u.name}/><span><b>{u.name}</b>{u.id===user.id&&<small>本人</small>}</span></div></td><td data-label="账号"><span className="admin-account-id">{u.id}</span></td>{!school&&<td data-label="手机号">{u.phone||'—'}</td>}<td data-label="管理角色">{school?grants.get(u.id):store.adminRoles?.find(r=>r.id===u.adminRoleId)?.name||(!u.adminRoleId&&u.access==='完整管理'?'系统管理员':'历史查看角色')}</td><td data-label="状态"><span className={'admin-account-status '+(u.status==='启用'?'enabled':'disabled')}>{u.status}</span></td>{!school&&<td data-label="操作"><div className="actions"><button onClick={()=>setDraft({mode:'edit',account:{...u}})}>编辑</button>{u.id!==user.id&&<button onClick={()=>toggle(u)}>{u.status==='启用'?'停用':'启用'}</button>}</div></td>}</tr>)}</tbody></table></div>
 {!rows.length&&<p className="admin-account-empty">{school&&message||'没有匹配的管理员账号。'}</p>}
 <p className="admin-account-hint">{school?data&&data.total>rows.length?'已显示前 100 个账号，请缩小筛选范围或在用户管理中分页查看。':'校方授权仅供查阅。':'业务角色的菜单权限可在「角色与权限」中配置。'}</p></section>
 {!school&&draft&&<AdminAccountDialog key={draft.mode+draft.account.id} {...{store,user,setStore,notify,draft}} onClose={()=>setDraft(null)}/>}
 </div>;
}

type AccountProps=Pick<Props,'store'|'user'>&{draft:Draft;onClose:()=>void}&(
 |{managed:import('./directory-manager-fields').ManagedFields;onSave:(row:User,credential?:import('./admin-accounts').AdminCredential)=>Promise<void>}
 |{managed?:undefined;setStore:Props['setStore'];notify:Props['notify']}
);
export function AdminAccountDialog(props:AccountProps){
 const {store,user,draft,onClose,managed}=props;
 const [account,setAccount]=useState(draft.account),[password,setPassword]=useState(''),[repeat,setRepeat]=useState(''),[showPassword,setShowPassword]=useState(false),[showRepeat,setShowRepeat]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[photoBusy,setPhotoBusy]=useState(false);
 const dialog=useDialogKeyboard(true,()=>{if(!busy)onClose()});
 const self=account.id===user.id;
 const patch=(value:Partial<User>)=>setAccount(old=>({...old,...value}));
 async function save(){
  if(busy)return;
  if(photoBusy){setError('头像还在处理中，请稍候再保存。');return}
  const needsPassword=draft.mode==='create';
  if(needsPassword||password||repeat){
   if(password.length<10||password.length>128){setError('密码长度须为 10 至 128 位。');return}
   if(password!==repeat){setError('两次输入的密码不一致。');return}
  }
  if(!account.name.trim()||!/^1[3-9]\d{9}$/.test(account.phone)||draft.mode==='create'&&!/^A[A-Z0-9-]{2,23}$/.test(account.id)){setError('请填写有效的管理员账号、姓名和手机号。');return}
  if(store.users.some(existing=>existing.id!==account.id&&existing.phone===account.phone)){setError('该手机号已绑定其他账号，请更换手机号。');return}
  if(draft.mode==='create'&&store.users.some(existing=>existing.id===account.id)){setError('管理员账号编号已存在，请重新创建。');return}
  if(draft.mode==='create'&&!account.adminRoleId){setError('请先创建并选择业务角色。');return}
  if(draft.mode==='create'&&!store.adminRoles?.some(role=>role.id===account.adminRoleId&&role.enabled)){setError('所选管理角色已停用，请选择其他角色。');return}
  if(!managed&&!store.orgs.some(org=>org.id===account.orgId&&organizationStatus(org)==='启用')){setError('所选组织已停用，请选择一个启用中的组织。');return}
  setBusy(true);setError('');
  try{
   const credential=password?await makeAdminCredential(password):undefined;
   if(props.managed){await props.onSave(account,credential);return}
   const {setStore,notify}=props;
   const next=saveAdminAccount(store,user,account,credential,draft.mode==='create');
   if(next===store){setError('保存未完成，请确认当前管理员具有完整管理权限，并检查组织和角色状态。');return}
   setStore(s=>saveAdminAccount(s,user,account,credential,draft.mode==='create'));notify('管理员账号已保存');onClose();
  }catch(e){setError(e instanceof Error?e.message:'保存失败。')}finally{setBusy(false)}
 }
 return <div className="overlay admin-account-overlay" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)onClose()}}><div ref={dialog} className="modal admin-account-dialog" role="dialog" aria-modal="true" aria-label="管理员账号设置">
 <div className="modal-head"><div><span className="admin-dialog-eyebrow">用户与权限 · 管理员账号</span><h2>{draft.mode==='create'?'新增管理员':'编辑管理员'}</h2><p>维护管理员资料、组织归属和登录安全设置。</p></div><button disabled={busy} onClick={onClose} aria-label="关闭">×</button></div>
 <form className="admin-account-dialog-form" onSubmit={e=>{e.preventDefault();void save()}}>
  <aside className="admin-account-dialog-side">
   <div className="admin-account-photo"><ProfilePhotoField photo={account.profilePhoto} name={account.name||'管理员'} onChange={profilePhoto=>patch({profilePhoto:profilePhoto||undefined})} onBusy={setPhotoBusy}/></div>
   <div className="admin-account-org"><div className="field"><span>所属组织</span>{managed?managed.org('所属组织',account.orgId,orgId=>patch({orgId})):<OrganizationPicker store={store} label="所属组织" value={account.orgId} allowedIds={store.orgs.filter(o=>organizationStatus(o)==='启用'||o.id===account.orgId).map(o=>o.id)} onChange={orgId=>patch({orgId})} portal/>}</div><p>组织归属用于管理员资料标识；具体可见菜单由管理角色控制。</p></div>
  </aside>
  <div className="admin-account-dialog-main">
   <div className="admin-account-fields">
    <label className="field">管理员账号<input value={account.id} readOnly={draft.mode!=='create'} onChange={e=>patch({id:e.target.value.toUpperCase()})}/></label>
    <label className="field">姓名<input required maxLength={80} value={account.name} onChange={e=>patch({name:e.target.value})}/></label>
    <label className="field">手机号<input required inputMode="numeric" autoComplete="tel" maxLength={11} placeholder="请输入手机号" value={account.phone} onChange={e=>patch({phone:e.target.value.replace(/\D/g,'').slice(0,11)})}/></label>
    <label className="field">管理角色<select disabled={self} value={account.adminRoleId||(draft.mode==='create'?'':account.access==='完整管理'?'builtin-full':'builtin-limited')} onChange={e=>{const id=e.target.value;patch({adminRoleId:id.startsWith('builtin-')||!id?undefined:id,access:id==='builtin-full'?'完整管理':'受限管理'})}}>
     {draft.mode==='create'&&<option value="">请选择业务角色</option>}
     {draft.mode!=='create'&&account.access==='完整管理'&&!account.adminRoleId&&<option value="builtin-full">系统管理员</option>}
     {draft.mode!=='create'&&!account.adminRoleId&&account.access==='受限管理'&&<option value="builtin-limited">历史查看角色</option>}
     {(store.adminRoles||[]).filter(r=>r.enabled||r.id===account.adminRoleId).map(r=><option key={r.id} value={r.id} disabled={!r.enabled}>{r.name}{r.enabled?'':'（已停用）'}</option>)}</select></label>
    <label className="field">账号状态<select disabled={self} value={account.status} onChange={e=>patch({status:e.target.value as User['status']})}><option>启用</option><option>停用</option></select></label>
   </div>
   <div className="admin-account-credentials"><div><h3>登录凭据</h3><p>{draft.mode==='edit'?'留空表示保留当前密码。':'设置此管理员登录管理端时使用的密码。'}</p></div><div className="admin-account-fields"><div className="field"><label htmlFor="admin-account-password">{draft.mode==='edit'?'新密码（留空保持原密码）':'登录密码'}</label><span className="admin-password-input"><input id="admin-account-password" type={showPassword?'text':'password'} autoComplete="new-password" value={password} maxLength={128} onChange={e=>setPassword(e.target.value)}/><button type="button" className="admin-password-toggle" aria-label={showPassword?'隐藏登录密码':'显示登录密码'} aria-pressed={showPassword} onClick={()=>setShowPassword(value=>!value)}><PasswordVisibilityIcon visible={showPassword}/></button></span></div><div className="field"><label htmlFor="admin-account-password-repeat">确认密码</label><span className="admin-password-input"><input id="admin-account-password-repeat" type={showRepeat?'text':'password'} autoComplete="new-password" value={repeat} maxLength={128} onChange={e=>setRepeat(e.target.value)}/><button type="button" className="admin-password-toggle" aria-label={showRepeat?'隐藏确认密码':'显示确认密码'} aria-pressed={showRepeat} onClick={()=>setShowRepeat(value=>!value)}><PasswordVisibilityIcon visible={showRepeat}/></button></span></div></div><p className="muted">密码须为 10 至 128 位。</p></div>
   {managed?.feedback}{error&&<p role="alert" className="admin-account-dialog-error">{error}</p>}
   <div className="modal-actions"><button type="button" disabled={busy||photoBusy} onClick={onClose}>取消</button><button className="primary" disabled={busy||photoBusy}>{busy?'保存中…':'保存'}</button></div>
  </div>
 </form></div></div>;
}
