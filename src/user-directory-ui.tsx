import {serviceTotals} from './commerce-index.ts';
import {useEffect,useState} from 'react';
import {asDirectoryRow,useSchoolDirectory} from './school-directory';
import type {Dispatch,SetStateAction,ReactNode} from 'react';
import type {Store,User} from './identity';
import {isFull,organizationDescendants} from './identity';
import {directoryRows,directoryTypes,directoryContact,setVisitorDirectoryStatus,sortDirectory,directoryInformation,directoryClasses,directoryDateTime,directoryRoleName} from './user-directory';
import type {DirectoryRow,DirectoryType} from './user-directory';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {visitorKey} from './market-conversations';
import {translate,getLanguage} from './i18n';
import {OrganizationPicker} from './organization-picker';
import {organizationPath,organizationPathItems} from './organization-tree';
import {rolePages} from './admin-roles';
import {ProfilePhoto} from './profile-photo-field';
import {UserBatchImport} from './user-batch-import';
import './user-directory.css';

type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(message:string)=>void;onCreate:(role:'学生端'|'教师端',locked:boolean,orgId?:string)=>void;onEdit:(u:User)=>void;onToggle:(u:User)=>void;onAdmin:()=>void;initialOrg?:string};
type Tab='全部用户'|DirectoryType;
const infoHead:Record<Tab,string>={'全部用户':'关联信息','管理员':'管理角色','教师':'授课信息','学生':'学籍与班级','访客':'账户信息'};
function UserIdentity({row,showType=false}:{row:DirectoryRow;showType?:boolean}){
 return <div className="directory-person"><ProfilePhoto className={'directory-avatar '+row.type} photo={row.user?.profilePhoto||row.visitor?.profilePhoto} name={row.name}/>
  <span className="directory-person-copy"><b>{row.name}</b><small><span className="directory-id">{row.id}</span>{showType&&<> · {translate(row.type)}</>}</small>{row.user?.studentNumber&&<small>{translate('学号')} · {row.user.studentNumber}</small>}{!row.schoolPermissions&&row.type==='教师'&&<small>{translate('工号')} · {row.user?.employeeNumber||translate('未配置')}</small>}</span>
 </div>;
}
function OrganizationCell({store,id}:{store:Store;id?:string}){
 const path=id?organizationPathItems(store,id):[];
 if(!path.length)return <span className="directory-muted">—</span>;
 return <div className="directory-org-cell" title={organizationPath(store,id!)}><b>{path[path.length-1].name}</b>
  {path.length>1&&<small>{path.slice(0,-1).map(o=>o.name).join(' / ')}</small>}
 </div>;
}
function InformationCell({store,row,full}:{store:Store;row:DirectoryRow;full:boolean}){
 const info=directoryInformation(store,row,full);
 let primary=translate(info.primary),secondary=translate(info.secondary);
 if(row.schoolPermissions){
  primary=row.type==='管理员'?directoryRoleName(store,row):translate(row.type);
  secondary=store.school?.school??'';
 }else if(getLanguage()==='en'){
  const classes=directoryClasses(store,row);
  if(row.type==='管理员'){
   const role=store.adminRoles?.find(r=>r.id===row.user?.adminRoleId);
   secondary=role?(role.enabled?'Business role · '+rolePages(role).length+' menus':'Role disabled'):row.user?.access==='完整管理'?'System role · All menus':'Legacy viewer · Read only';
  }
  if(row.type==='教师'){const ids=new Set(classes.map(c=>c.id));secondary=classes.length+' classes · '+store.courses.filter(c=>ids.has(c.classId)).length+' courses'}
  if(row.type==='学生')secondary=[row.user?.admissionYear?'Class of '+row.user.admissionYear:'',row.user?.major||'',classes.length>1?(classes.length-1)+' more classes':''].filter(Boolean).join(' · ')||translate('学籍信息未配置');
  if(row.type==='访客'){primary=full&&row.visitor?row.visitor.points.toFixed(2)+' credits':translate('访客账号');secondary=directoryDateTime(row.createdAt)?'Registered '+directoryDateTime(row.createdAt):translate('注册时间未记录')}
 }
 return <div className="directory-info-cell"><b>{primary}</b><small>{secondary}</small></div>;
}
function ContactCell({value}:{value?:string}){
 const contact=directoryContact(value);
 return <div className="directory-contact">{contact}</div>;
}
export function UserDirectory({store,user,setStore,notify,onCreate,onEdit,onToggle,onAdmin,initialOrg}:Props){
 const school=!!store.school,full=!school&&isFull(user);
 const [tab,setTab]=useState<Tab>('全部用户'),[query,setQuery]=useState(''),[org,setOrg]=useState(initialOrg||''),[includeChildren,setIncludeChildren]=useState(!initialOrg),[status,setStatus]=useState('全部状态'),[page,setPage]=useState(1),[detail,setDetail]=useState<DirectoryRow|null>(null),[batchOpen,setBatchOpen]=useState(false),[batchRole,setBatchRole]=useState<'学生端'|'教师端'>('学生端');
 const pageSize=20;
 const {data,message}=useSchoolDirectory(store,user,'用户管理',{page,pageSize,status,q:query,
  role:tab==='管理员'?'管理端':tab==='教师'?'教师端':tab==='学生'?'学生端':undefined});
 useEffect(()=>{if(data&&data.page!==page)setPage(data.page)},[data,page]);
 const rows=school?(data?.items??[]).map(asDirectoryRow):directoryRows(store);
 const counts=data?.counts;
 function count(t:Tab){
  if(!school)return t==='全部用户'?rows.length:rows.filter(r=>r.type===t).length;
  if(!counts)return '—';
  return t==='管理员'?counts.admins:t==='教师'?counts.teachers:t==='学生'?counts.students:counts.admins+counts.teachers+counts.students;
 }
 const currentDetail=detail?rows.find(r=>r.id===detail.id&&r.type===detail.type):undefined;
 const [registrationSort,setRegistrationSort]=useState<'ascending'|'descending'|undefined>();
 const orgScope=new Set(org?[org,...(includeChildren?organizationDescendants(store,org):[])]:[]);
 const term=query.trim().toLowerCase();
 const filtered=school?rows:sortDirectory(rows.filter(r=>{
  if(tab!=='全部用户'&&r.type!==tab||org&&(!r.orgId||!orgScope.has(r.orgId))||status!=='全部状态'&&r.status!==status)return false;
  if(!term)return true;
  const info=directoryInformation(store,r,full);
  return [r.id,r.name,r.user?.studentNumber||'',r.user?.employeeNumber||'',r.orgId?organizationPath(store,r.orgId):'',info.primary,info.secondary,...(full?[r.contact||'']:[])].join(' ').toLowerCase().includes(term);
 }),tab==='访客'&&registrationSort?(registrationSort==='ascending'?'注册时间升序':'注册时间'):'默认排序');
 const total=data?.total??filtered.length,pages=Math.max(1,Math.ceil(total/pageSize)),current=Math.min(data?.page??page,pages),visible=school?filtered:filtered.slice((current-1)*pageSize,current*pageSize);
 const showOrg=tab!=='访客';
 function selectTab(next:Tab){if(next===tab)return;setTab(next);if(next==='访客')setOrg('');setQuery('');setRegistrationSort(undefined);setStatus('全部状态');setPage(1)}
 function reset(){setQuery('');setOrg('');setStatus('全部状态');setRegistrationSort(undefined);setPage(1)}
 function toggleVisitor(row:DirectoryRow){
  if(school)return;
  const nextStatus=row.status==='启用'?'停用':'启用';
  if(!window.confirm(`确认${nextStatus}访客 ${row.name}？`))return;
  const next=setVisitorDirectoryStatus(store,user,row.id,nextStatus);
  if(next===store){notify('操作未完成，请检查权限和账号状态。');return}
  setStore(s=>setVisitorDirectoryStatus(s,user,row.id,nextStatus));notify(`访客账号已${nextStatus}`);
 }
 return <div className="user-directory">
  <div className="heading"><div><h1>用户管理</h1><p>{school?'按身份查看校方名册与管理员授权。':'按身份查看账号及其组织、教学和管理信息。'}</p></div>
   {full&&(tab==='全部用户'||tab==='教师'||tab==='学生')&&<div className="user-directory-heading-actions"><button onClick={()=>{setBatchRole(tab==='教师'?'教师端':'学生端');setBatchOpen(true)}}>批量导入</button><button className="primary" onClick={()=>onCreate(tab==='教师'?'教师端':'学生端',tab!=='全部用户',org&&store.orgs.some(o=>o.id===org&&o.status!=='停用')?org:undefined)}>＋ 新增用户</button></div>}
   {(full||school)&&tab==='管理员'&&<button className="primary" onClick={onAdmin}>{school?'查看管理员账号':'管理管理员账号'}</button>}
  </div>
  <section className="directory-table-card">
   <div className="user-directory-tabs" aria-label="用户分类">{(['全部用户',...directoryTypes] as const).filter(t=>!school||t!=='访客').map(t=><button type="button" key={t} aria-pressed={tab===t} onClick={()=>selectTab(t)}>{translate(t)}<span>{count(t)}</span></button>)}</div>
   <div className="user-directory-filters"><input aria-label="搜索用户" placeholder={school?'搜索姓名或账号':full?'搜索姓名、学号、工号、账号或联系方式':'搜索姓名、学号、工号或账号'} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
    {showOrg&&<OrganizationPicker store={store} value={org} label="所属组织" allowAll onChange={id=>{setOrg(id);setIncludeChildren(true);setPage(1)}}/>}
    <select aria-label="账号状态" value={status} onChange={e=>{setStatus(e.target.value);setPage(1)}}>{['全部状态','启用','停用'].map(s=><option key={s}>{s}</option>)}</select>
    {(query||org||status!=='全部状态'||registrationSort)&&<button onClick={reset}>重置</button>}
   </div>
   {!school&&org&&showOrg&&<label className="directory-scope"><input type="checkbox" checked={includeChildren} onChange={e=>{setIncludeChildren(e.target.checked);setPage(1)}}/>包含下级组织</label>}
   <div className="user-directory-table" role="region" aria-label="用户列表" tabIndex={0}>
    <table className={showOrg?'directory-internal':'directory-visitor'}>
     <colgroup><col className="col-person"/>{showOrg&&<col className="col-org"/>}<col className="col-info"/>{tab==='访客'&&<col className="col-registered"/>}{full&&<col className="col-contact"/>}<col className="col-status"/><col className="col-actions"/></colgroup>
     <thead><tr><th>用户</th>{showOrg&&<th>所属组织</th>}<th>{translate(school&&tab!=='管理员'?'关联信息':infoHead[tab])}</th>{tab==='访客'&&<th aria-sort={registrationSort||'none'}><button className="directory-sort" onClick={()=>{setRegistrationSort(registrationSort==='descending'?'ascending':'descending');setPage(1)}}>{translate('注册时间')} <span aria-hidden="true">{registrationSort==='ascending'?'↑':registrationSort==='descending'?'↓':'↕'}</span></button></th>}{full&&<th>联系方式</th>}<th>状态</th><th>操作</th></tr></thead>
     <tbody>{visible.map(row=><tr key={row.type+':'+row.id}>
      <td><UserIdentity row={row} showType={tab==='全部用户'}/></td>
      {showOrg&&<td><OrganizationCell store={store} id={row.orgId}/></td>}
      <td>{tab==='访客'?<span className="directory-balance">{full&&row.visitor?row.visitor.points.toFixed(2)+' '+translate('积分'):translate('访客账号')}</span>:<InformationCell store={store} row={row} full={full}/>}</td>
      {tab==='访客'&&<td className="directory-date">{directoryDateTime(row.createdAt)||<span title={translate('历史账号缺少可核实的注册时间')}>{translate('注册时间未记录')}</span>}</td>}
      {full&&<td><ContactCell value={row.contact}/></td>}
      <td><span className={'user-status '+(row.status==='停用'?'off':'')}>{translate(row.status)}</span></td>
      <td><div className="directory-actions">
       <button onClick={()=>setDetail(row)}>详情</button>
       {full&&row.user&&row.type!=='管理员'&&<><button onClick={()=>onEdit(row.user!)}>编辑</button>{row.id!==user.id&&<button className="directory-status-action" onClick={()=>onToggle(row.user!)}>{row.status==='启用'?'停用':'启用'}</button>}</>}
       {full&&row.type==='访客'&&<button className="directory-status-action" onClick={()=>toggleVisitor(row)}>{row.status==='启用'?'停用':'启用'}</button>}
      </div></td>
     </tr>)}</tbody>
    </table>
   </div>
   {!visible.length&&<p className="empty">{school&&message||'没有匹配的账号。'}</p>}
   <div className="user-directory-footer"><span>共 {total} 条</span>{pages>1&&<div><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button> {current} / {pages} <button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</div>
   <p className="directory-scroll-hint">表格可横向滚动查看完整字段。</p>
  </section>
  {currentDetail&&<DirectoryDetail row={currentDetail} full={full} store={store} onClose={()=>setDetail(null)}/>}
  {full&&batchOpen&&<UserBatchImport store={store} user={user} initialRole={batchRole} initialOrg={org&&store.orgs.some(o=>o.id===org&&o.status!=='停用')?org:undefined} onClose={()=>setBatchOpen(false)} onSaved={(count,role,linked)=>notify(`已创建 ${count} 个${role==='学生端'?'学生':'教师'}账号${linked?'，并完成班级关联':''}。`)}/>}
 </div>;
}

export function DirectoryDetail({row,full,store,onClose,orgPath,relations,usageCount}:{row:DirectoryRow;usageCount?:number;full:boolean;store:Store;onClose:()=>void;orgPath?:string;relations?:ReactNode}){
 const dialog=useDialogKeyboard(true,onClose),usage=serviceTotals(store,visitorKey(row.id));
 const classes=directoryClasses(store,row),date=directoryDateTime(row.createdAt);
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div ref={dialog} className="modal directory-detail" role="dialog" aria-modal="true" aria-label="账号详情">
  <div className="modal-head"><h2>账号详情</h2><button onClick={onClose} aria-label="关闭">×</button></div>
  <UserIdentity row={row} showType/>
  <dl className="directory-detail-grid"><dt>状态</dt><dd>{translate(row.status)}</dd>
   {row.orgId&&<><dt>所属组织</dt><dd>{orgPath||organizationPath(store,row.orgId)||'—'}</dd></>}
   {row.type==='管理员'&&<><dt>管理角色</dt><dd>{directoryRoleName(store,row)}</dd></>}
   {!row.schoolPermissions&&row.type==='教师'&&<><dt>{translate('工号')}</dt><dd>{row.user?.employeeNumber||translate('未配置')}</dd></>}
   {!row.schoolPermissions&&(relations??<>{(row.type==='教师'||row.type==='学生')&&<><dt>关联班级</dt><dd>{classes.map(c=>c.name).join('、')||'未分配'}</dd></>}
   {row.type==='教师'&&<><dt>关联课程</dt><dd>{store.courses.filter(c=>classes.some(cls=>cls.id===c.classId)).map(c=>c.name).join('、')||'未分配'}</dd></>}</>)}
   {!row.schoolPermissions&&row.type==='学生'&&<><dt>学号</dt><dd>{row.user?.studentNumber||'未配置'}</dd><dt>入学年份</dt><dd>{row.user?.admissionYear||'未配置'}</dd><dt>专业方向</dt><dd>{row.user?.major||'未配置'}</dd></>}
   {!row.schoolPermissions&&<><dt>注册时间</dt><dd>{date||'未记录'}</dd></>}
   {full&&<><dt>联系方式</dt><dd>{directoryContact(row.contact)}</dd>{row.visitor&&<><dt>积分余额</dt><dd>{row.visitor.points.toFixed(4)}</dd><dt>计量记录</dt><dd>{usageCount??usage.count} 条</dd></>}</>}
  </dl>
  <div className="modal-actions"><button onClick={onClose}>{translate('关闭')}</button></div>
 </div></div>;
}
