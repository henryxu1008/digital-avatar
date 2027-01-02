import {useSchoolDirectory} from './school-directory';
import {administration} from './school-permissions';
import {useMemo,useState} from 'react';
import {useRead} from './artifact-reader';
import {directoryState} from './directory-state';
import {readAdministratorLinks} from './directory-statistics';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {isFull,activeUser} from './identity';
import {sidebarFor} from './navigation';
import {configurableGroups,saveAdminRole,pagesInGroup,rolePages} from './admin-roles';
import type {AdminRole} from './admin-roles';
import {translate,getLanguage} from './i18n';
import {adminPageLabel} from './service-terminology';
import './admin-roles.css';

const systemId='builtin-full',legacyId='builtin-limited';
const signature=(r:AdminRole)=>JSON.stringify({name:r.name,enabled:r.enabled,groups:[...r.groups].sort(),pages:[...rolePages(r)].sort()});
function Chevron({open=false}:{open?:boolean}){
 return <svg className={'role-chevron'+(open?' open':'')} viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m7 5 5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}
function RoleIcon(){return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3 4.5 6v5.5c0 4.5 3.2 7.8 7.5 9.5 4.3-1.7 7.5-5 7.5-9.5V6L12 3Z" stroke="currentColor" strokeWidth="1.7"/><path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>}

export function AdminRolesPanel({store,user,setStore,notify}:{store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void}){
 const school=!!store.school;
 const directory=useSchoolDirectory(store,user,'用户与权限');
 const roles:AdminRole[]=school?(directory.data?.grants??[]).map(g=>({
  id:g.permission,name:g.permission,pages:administration[g.permission]??[],groups:[],enabled:true
 })):store.adminRoles||[];
 const full=!school&&isFull(activeUser(store,user.id)||{...user,status:'停用'});
 const partial=full&&directoryState(store)?.partial;
 const stats=useRead(useMemo(()=>partial?(signal:AbortSignal)=>readAdministratorLinks(store,user,signal):undefined,[store,user.id,partial]));
 const legacyCount=school?0:partial?stats.data?.counts.get(legacyId):store.users.filter(u=>u.role==='管理端'&&!u.adminRoleId&&u.access==='受限管理').length;
 const [choice,select]=useState(roles[0]?.id||(full?systemId:legacyId)),[localDraft,setDraft]=useState<AdminRole|null>(roles[0]?{...roles[0],pages:rolePages(roles[0])}:null);
 const [query,setQuery]=useState(''),[expanded,setExpanded]=useState<string[]>([]),[historyOpen,setHistoryOpen]=useState(false);
 const selected=school&&!roles.some(r=>r.id===choice)?roles[0]?.id??'':choice;
 const current=roles.find(r=>r.id===selected),draft=school?current??null:localDraft,groups=sidebarFor('管理端');
 const dirty=!!draft&&(current?signature(draft)!==signature(current):!!draft.name.trim()||draft.groups.length>0||!draft.enabled);
 const linkedCount=(id:string)=>school?directory.data?.grants.find(g=>g.permission===id)?.count??0:partial?(stats.data?.counts.get(id)??0):store.users.filter(u=>u.role==='管理端'&&(id===systemId?!u.adminRoleId&&u.access==='完整管理':id===legacyId?!u.adminRoleId&&u.access==='受限管理':u.adminRoleId===id)).length;
 function resetView(){setQuery('');setExpanded([])}
 function choose(id:string){if(dirty&&!window.confirm(translate('放弃尚未保存的角色修改？')))return;select(id);const role=roles.find(r=>r.id===id);setDraft(role?{...role,pages:rolePages(role)}:null);resetView()}
 function create(){if(dirty&&!window.confirm(translate('放弃尚未保存的角色修改？')))return;const role:AdminRole={id:'R-'+crypto.randomUUID().toUpperCase(),name:'',groups:[],pages:[],enabled:true};select(role.id);setDraft(role);resetView()}
 function save(){
  if(!full||!draft||partial&&!stats.data)return;
  const linked=linkedCount(draft.id);
  if(current&&linked>0&&(!draft.enabled||JSON.stringify([...rolePages(draft)].sort())!==JSON.stringify([...rolePages(current)].sort()))&&!window.confirm(getLanguage()==='en'?`This affects ${linked} assigned accounts. Save changes?`:`此修改将同步影响关联的 ${linked} 个账号，确定保存？`))return;
  const next=saveAdminRole(store,user,draft);
  if(next===store){notify(translate('保存失败，请检查角色名称是否重复或权限是否有效。'));return}
  setStore(next);setDraft(next.adminRoles?.find(r=>r.id===draft.id)||null);notify(translate('角色权限已保存，关联账号同步生效。'));
 }
 function setPermissionPages(pages:string[]){if(!draft)return;const unique=[...new Set(pages)];setDraft({...draft,pages:unique,groups:configurableGroups().filter(g=>pagesInGroup(g).some(p=>unique.includes(p)))})}
 const selectedPages=draft?rolePages(draft):[];
 const entries=school?roles:[...roles.map(r=>({id:r.id,name:r.name,enabled:r.enabled})),{id:systemId,name:translate('系统管理员'),enabled:true},...(legacyCount?[{id:legacyId,name:translate('历史查看角色'),enabled:true}]:[]),...(draft&&!current?[{id:draft.id,name:draft.name||translate('新角色'),enabled:draft.enabled}]:[])];
 const roleName=school?draft?.name||'暂无有效授权':draft?.name||(!draft?(selected===systemId?translate('系统管理员'):translate('历史查看角色')):translate('新角色'));
 const term=query.trim().toLowerCase();
 const visibleGroups=groups.filter(g=>!term||[g.title,translate(g.title),...g.pages.flatMap(p=>[p.title,translate(adminPageLabel(p.title))])].join(' ').toLowerCase().includes(term));
 if(stats.error||school&&directory.failed)return <p role="alert">{school?directory.message:stats.error} <button onClick={school?directory.retry:stats.retry}>重试</button></p>;
 if(stats.loading||school&&directory.loading)return <p role="status">正在读取目录…</p>;
 const audits=stats.data?.audits??store.audits.filter(a=>a.action.includes('管理员角色')).slice(0,20);
 return <div className="role-center">
  <div className="heading"><div><h1>角色与权限</h1><p>{school?'按校方有效授权项查看关联账号数与对应菜单。':'创建管理员角色，勾选可管理的菜单，随后在管理员账号中绑定。'}</p></div>{full&&<button className="primary role-create" onClick={create}>＋ 添加角色</button>}</div>
  <div className="role-center-layout">
   <section className="role-center-list">
    <div className="role-list-heading"><h2>{school?'校方授权':'角色列表'}</h2><span>{entries.length}</span></div>
    <div className="role-list-items">{entries.map(r=><button key={r.id} aria-label={r.name} aria-current={selected===r.id?'true':undefined} className={'role-entry'+(selected===r.id?' active':'')} onClick={()=>choose(r.id)}>
     <span className="role-entry-icon"><RoleIcon/></span><span className="role-entry-copy"><b>{r.name}</b><small>{r.id===systemId?translate('系统保留'):r.id===legacyId?translate('历史角色'):translate(r.enabled?'启用':'停用')} · {linkedCount(r.id)} {translate('个账号')}</small></span><Chevron/>
    </button>)}</div>
   </section>
   <section className="role-center-config">
    <div className="role-config-heading"><div><span className="role-eyebrow">{school?'校方授权':'角色配置'}</span><h2>{roleName}</h2></div><span className={'role-badge'+(draft&&!draft.enabled?' disabled':'')}>{school?'只读':draft&&!draft.enabled?'已停用':draft?'已启用':'只读'}</span></div>
    {draft&&!school?<div className="role-fields"><label className="field">角色名称<input disabled={!full} maxLength={40} placeholder="请输入角色名称" value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>
     <label className="field">状态<select disabled={!full} value={draft.enabled?'启用':'停用'} onChange={e=>setDraft({...draft,enabled:e.target.value==='启用'})}><option>启用</option><option>停用</option></select></label></div>
     :<p className="role-info">{school?selectedPages.length?'该授权由学校统一维护。':'该授权没有对应的上游菜单。':selected===systemId?'系统保留角色拥有全部管理权限，负责维护账号和角色。':'历史角色仅可查看运营驾驶舱、用户目录和角色说明。建议为关联账号配置新角色。'}</p>}
    <div className="role-permission-heading"><div><h3>菜单权限</h3><p>{school?'按分组展开查看菜单。':'按分组展开，勾选需要开放的菜单。'}</p></div><span className="role-count">{school?selectedPages.length:draft?selectedPages.length+1: selected===systemId?groups.reduce((n,g)=>n+g.pages.length,0):3} {translate('项已选')}</span></div>
    <div className="role-tree-tools"><input aria-label="搜索菜单" placeholder="搜索菜单名称" value={query} onChange={e=>setQuery(e.target.value)}/><button onClick={()=>setExpanded(expanded.length===groups.length?[]:groups.map(g=>g.title))}>{expanded.length===groups.length?'收起全部':'展开全部'}</button></div>
    <div className="role-tree" role="region" aria-label="菜单权限列表" tabIndex={0}>{visibleGroups.map(g=>{
     const pages=pagesInGroup(g.title),fixed=!school&&!configurableGroups().includes(g.title);
     const chosen=draft?pages.filter(p=>selectedPages.includes(p)||!school&&p==='运营驾驶舱'):selected===systemId?pages:selected===legacyId?pages.filter(p=>['运营驾驶舱','用户管理','用户与权限'].includes(p)):[];
     const open=!!term||expanded.includes(g.title);
     const shown=pages.filter(p=>!term||[g.title,translate(g.title),p,translate(adminPageLabel(p))].join(' ').toLowerCase().includes(term));
     return <div className={'role-tree-group'+(open?' expanded':'')} key={g.title}>
      <div className="role-tree-row"><label className="role-tree-check"><input type="checkbox" aria-label={translate(g.title)} checked={chosen.length===pages.length&&pages.length>0} ref={el=>{if(el)el.indeterminate=chosen.length>0&&chosen.length<pages.length}} disabled={!full||!draft||fixed} onChange={e=>setPermissionPages(e.target.checked?[...selectedPages,...pages]:selectedPages.filter(p=>!pages.includes(p)))}/><span>{translate(g.title)}</span></label>
       {fixed&&draft&&<small className="role-fixed-label">{g.title==='运营驾驶舱'?'默认可见':'系统保留'}</small>}
       <span className="role-tree-count">{chosen.length}/{pages.length}</span><button className="role-expand" aria-label={translate(g.title)+(open?' 收起':' 展开')} aria-expanded={open} onClick={()=>setExpanded(old=>old.includes(g.title)?old.filter(x=>x!==g.title):[...old,g.title])}><Chevron open={open}/></button></div>
      {open&&<div className="role-tree-children">{shown.map(p=><label key={p}><input type="checkbox" aria-label={translate(g.title)+' / '+translate(adminPageLabel(p))} checked={chosen.includes(p)} disabled={!full||!draft||fixed} onChange={e=>setPermissionPages(e.target.checked?[...selectedPages,p]:selectedPages.filter(x=>x!==p))}/>{translate(adminPageLabel(p))}</label>)}</div>}
     </div>
    })}{!visibleGroups.length&&<p className="role-no-results">没有匹配的菜单</p>}</div>
    {draft&&full&&<div className="role-save-bar"><span>{dirty?'有未保存的修改':'权限已同步'}</span><div className="actions"><button onClick={()=>choose(current?.id||systemId)}>取消</button><button className="primary" disabled={!draft.name.trim()||!dirty} onClick={save}>保存权限</button></div></div>}
   </section>
  </div>
  {full&&<section className="role-history"><button className="role-history-toggle" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(!historyOpen)}><span>角色变更记录</span><Chevron open={historyOpen}/></button>
   {historyOpen&&<div className="role-history-content" tabIndex={0} aria-label="角色变更记录">{audits.length?audits.map(a=><p key={a.id}>{new Date(a.time).toLocaleString()} · {stats.data?.names.get(a.actorId)||store.users.find(u=>u.id===a.actorId)?.name||a.actorId} · {a.action}</p>):<p>暂无角色变更记录。</p>}</div>}</section>}
 </div>;
}
