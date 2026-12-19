import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {isFull,activeUser} from './identity';
import {sidebarFor} from './navigation';
import {configurableGroups,saveAdminRole,pagesInGroup,rolePages} from './admin-roles';
import type {AdminRole} from './admin-roles';
import {translate,getLanguage} from './i18n';

export function AdminRolesPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void}){
 const roles=store.adminRoles||[],full=isFull(activeUser(store,user.id)||{...user,status:'停用'});
 const [selected,select]=useState('builtin-full'),[draft,setDraft]=useState<AdminRole|null>(null);
 const current=roles.find(r=>r.id===selected),groups=sidebarFor('管理端');
 const signature=(r:AdminRole)=>JSON.stringify({name:r.name,enabled:r.enabled,groups:[...r.groups].sort(),pages:[...rolePages(r)].sort()});
 const dirty=!!draft&&(current?signature(draft)!==signature(current):!!draft.name.trim()||draft.groups.length>0||!draft.enabled);
 function choose(id:string){if(dirty&&!window.confirm(translate('放弃尚未保存的角色修改？')))return;select(id);const role=roles.find(r=>r.id===id);setDraft(role?{...role,pages:rolePages(role)}:null)}
 function create(){if(dirty&&!window.confirm(translate('放弃尚未保存的角色修改？')))return;const role:AdminRole={id:'R-'+crypto.randomUUID().toUpperCase(),name:'',groups:[],pages:[],enabled:true};select(role.id);setDraft(role)}
 function save(){
  if(!draft)return;
  const linked=store.users.filter(u=>u.adminRoleId===draft.id).length;
  if(current&&linked>0&&(!draft.enabled||JSON.stringify([...rolePages(draft)].sort())!==JSON.stringify([...rolePages(current)].sort()))&&!window.confirm(getLanguage()==='en'?`This affects ${linked} assigned accounts. Save changes?`:`此修改将同步影响关联的 ${linked} 个账号，确定保存？`))return;
  const next=saveAdminRole(store,user,draft);
  if(next===store){notify(translate('保存失败，请检查角色名称是否重复或权限是否有效。'));return}
  setStore(next);setDraft(next.adminRoles?.find(r=>r.id===draft.id)||null);notify(translate('角色权限已保存，关联账号同步生效。'));
 }
 function setPermissionPages(pages:string[]){if(!draft)return;const unique=[...new Set(pages)];setDraft({...draft,pages:unique,groups:configurableGroups().filter(g=>pagesInGroup(g).some(p=>unique.includes(p)))})}
 return <><div className="heading"><div><h1>角色与权限</h1><p>创建管理员角色，勾选可管理的菜单，随后在管理员账号中绑定。</p></div>{full&&<button className="primary" onClick={create}>＋ 添加角色</button>}</div>
 <div className="role-permission-layout"><section className="table-wrap"><h2>角色列表</h2>
 {[{id:'builtin-full',name:translate('完整管理')},{id:'builtin-limited',name:translate('受限管理')},...roles.map(r=>({...r,name:r.name+(r.enabled?'':translate('（已停用）'))})),...(draft&&!current&&!roles.some(r=>r.id===draft.id)?[{id:draft.id,name:draft.name||translate('新角色')}]:[])].map(r=><button key={r.id} className={'role-list-item '+(selected===r.id?'selected':'')} onClick={()=>choose(r.id)}>{r.name}</button>)}
 </section><section className="table-wrap"><h2>{draft?'角色配置':selected==='builtin-full'?'完整管理':'受限管理'}</h2>
 {draft?<><label className="field">角色名称<input disabled={!full} maxLength={40} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
 <label className="field">状态<select disabled={!full} value={draft.enabled?'启用':'停用'} onChange={e=>setDraft({...draft,enabled:e.target.value==='启用'})}><option>启用</option><option>停用</option></select></label></>:<p className="muted">系统内置角色，权限固定。完整管理拥有全部菜单，受限管理可查看驾驶舱、用户目录和角色说明。</p>}
 <h3>菜单权限</h3><p className="muted">勾选分组可授权当前子菜单。新增菜单默认不授权，半选表示该组有未授权菜单。运营驾驶舱默认可见，用户与权限仅完整管理员可管理。</p>
 <div className="role-menu-grid">{groups.map(g=>{
  const fixed=!configurableGroups().includes(g.title);
  const groupPages=pagesInGroup(g.title),selectedPages=draft?rolePages(draft):[];
  const count=groupPages.filter(p=>selectedPages.includes(p)).length;
  const limitedIdentity=!draft&&selected==='builtin-limited'&&g.title==='用户与权限';
  const checked=draft?g.title==='运营驾驶舱'||count===groupPages.length&&count>0:selected==='builtin-full'||g.title==='运营驾驶舱';
  return <div className="role-menu-option" key={g.title}><label className="role-menu-heading"><input type="checkbox" aria-label={translate(g.title)} checked={checked} ref={el=>{if(el)el.indeterminate=limitedIdentity||!!draft&&!fixed&&count>0&&count<groupPages.length}} disabled={!full||!draft||fixed} onChange={e=>setPermissionPages(e.target.checked?[...selectedPages,...groupPages]:selectedPages.filter(p=>!groupPages.includes(p)))}/><span><b>{translate(g.title)}</b><small>{limitedIdentity?translate('用户管理、角色与权限（只读）'):g.pages.map(p=>translate(p.title)).join(' · ')}</small></span></label>
  {!fixed&&groupPages.length>1&&<details><summary>子菜单</summary><div className="role-submenus">{groupPages.map(p=><label key={p}><input type="checkbox" aria-label={translate(g.title)+' / '+translate(p)} checked={draft?selectedPages.includes(p):selected==='builtin-full'} disabled={!full||!draft} onChange={e=>setPermissionPages(e.target.checked?[...selectedPages,p]:selectedPages.filter(x=>x!==p))}/>{translate(p)}</label>)}</div></details>}</div>
 })}</div>
 {draft&&full&&<div className="modal-actions"><button onClick={()=>choose(current?.id||'builtin-full')}>取消</button><button className="primary" disabled={!draft.name.trim()||!dirty} onClick={save}>保存权限</button></div>}
 </section></div>
 {full&&<section className="table-wrap"><h2>角色变更记录</h2>{store.audits.filter(a=>a.action.includes('管理员角色')).slice(0,20).map(a=><p key={a.id}>{new Date(a.time).toLocaleString()} · {store.users.find(u=>u.id===a.actorId)?.name||a.actorId} · {a.action}</p>)}{!store.audits.some(a=>a.action.includes('管理员角色'))&&<p className="muted">暂无角色变更记录。</p>}</section>}
 </>;
}
