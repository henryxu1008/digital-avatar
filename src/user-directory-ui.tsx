import {useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Store,User} from './identity';
import {isFull} from './identity';
import {directoryRows,directoryTypes,maskContact,setVisitorDirectoryStatus,sortDirectory} from './user-directory';
import type {DirectoryRow,DirectoryType} from './user-directory';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {visitorKey} from './market-conversations';
import {translate} from './i18n';
import './user-directory.css';

type Props={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(message:string)=>void;onCreate:(role:'学生端'|'教师端',locked:boolean,orgId?:string)=>void;onEdit:(u:User)=>void;onToggle:(u:User)=>void;onAdmin:()=>void;initialOrg?:string};
type Tab='全部用户'|DirectoryType;
export function UserDirectory({store,user,setStore,notify,onCreate,onEdit,onToggle,onAdmin,initialOrg}:Props){
 const full=isFull(user),rows=directoryRows(store);
 const [tab,setTab]=useState<Tab>('全部用户'),[query,setQuery]=useState(''),[org,setOrg]=useState(initialOrg||'全部组织'),[status,setStatus]=useState('全部状态'),[page,setPage]=useState(1),[detail,setDetail]=useState<DirectoryRow|null>(null);
 const orgName=(id?:string)=>store.orgs.find(o=>o.id===id)?.name||'—';
 const organizations=store.orgs.filter(o=>rows.some(r=>r.orgId===o.id&&(tab==='全部用户'||r.type===tab)));
 const assigned=(r:DirectoryRow)=>store.classes.filter(c=>r.type==='教师'?c.teacherId===r.id:c.studentIds.includes(r.id));
 const filtered=sortDirectory(rows.filter(r=>(tab==='全部用户'||r.type===tab)&&(org==='全部组织'||r.orgId===org)&&(status==='全部状态'||r.status===status)&&[r.id,r.name,orgName(r.orgId),...(full?[r.contact||'']:[])].join(' ').toLowerCase().includes(query.trim().toLowerCase())),'默认排序');
 const pageSize=20,pages=Math.max(1,Math.ceil(filtered.length/pageSize)),current=Math.min(page,pages),visible=filtered.slice((current-1)*pageSize,current*pageSize);
 function selectTab(next:Tab){setTab(next);if(next==='访客')setOrg('全部组织');setStatus('全部状态');setPage(1)}
 function toggleVisitor(row:DirectoryRow){
  const nextStatus=row.status==='启用'?'停用':'启用';
  if(!window.confirm(`确认${nextStatus}访客 ${row.name}？`))return;
  const next=setVisitorDirectoryStatus(store,user,row.id,nextStatus);
  if(next===store){notify('操作未完成，请检查权限和账号状态。');return}
  setStore(s=>setVisitorDirectoryStatus(s,user,row.id,nextStatus));notify(`访客账号已${nextStatus}`);
 }
 const showStatus=rows.some(r=>r.status==='停用')||status!=='全部状态';
 return <div className="user-directory"><div className="heading"><div><h1>用户管理</h1><p>查看并管理各类账号。</p></div>
 {full&&(tab==='全部用户'||tab==='教师'||tab==='学生')&&<button className="primary" onClick={()=>onCreate(tab==='教师'?'教师端':'学生端',tab!=='全部用户',org!=='全部组织'&&store.orgs.some(o=>o.id===org&&o.status!=='停用')?org:undefined)}>＋ 新增用户</button>}
 {full&&tab==='管理员'&&<button className="primary" onClick={onAdmin}>管理管理员账号</button>}</div>
 <section className="directory-table-card"><div className="user-directory-tabs" aria-label="用户分类">{(['全部用户',...directoryTypes] as const).map(t=><button type="button" key={t} aria-pressed={tab===t} onClick={()=>selectTab(t)}>{translate(t)}<span>{t==='全部用户'?rows.length:rows.filter(r=>r.type===t).length}</span></button>)}</div>
 <div className="user-directory-filters"><input aria-label="搜索用户" placeholder={full?'搜索姓名、账号或联系方式':'搜索姓名或账号'} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
 {tab!=='访客'&&(organizations.length>1||org!=='全部组织')&&<select aria-label="所属组织" value={org} onChange={e=>{setOrg(e.target.value);setPage(1)}}><option value="全部组织">全部组织</option>{(org!=='全部组织'&&!organizations.some(o=>o.id===org)?[...organizations,...store.orgs.filter(o=>o.id===org)]:organizations).map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select>}
 {showStatus&&<select aria-label="账号状态" value={status} onChange={e=>{setStatus(e.target.value);setPage(1)}}>{['全部状态','启用','停用'].map(s=><option key={s}>{s}</option>)}</select>}
 {(query||org!=='全部组织'||status!=='全部状态')&&<button onClick={()=>{setQuery('');setOrg('全部组织');setStatus('全部状态');setPage(1)}}>重置</button>}
 </div>
 <div className="user-directory-table"><table><thead><tr><th>账号</th><th>姓名</th>{tab==='全部用户'&&<th>类型</th>}{tab!=='访客'&&<th>{tab==='学生'?'所属班级':tab==='教师'?'授课班级':'所属组织'}</th>}<th>状态</th><th>操作</th></tr></thead>
 <tbody>{visible.map(row=><tr key={row.type+':'+row.id}><td>{row.id}</td><td>{row.name}</td>{tab==='全部用户'&&<td>{translate(row.type)}</td>}{tab!=='访客'&&<td>{(tab==='学生'||tab==='教师')&&row.user?assigned(row).map(c=>c.name).join('、')||'—':orgName(row.orgId)}</td>}
 <td><span className={'user-status '+(row.status==='停用'?'off':'')}>{translate(row.status)}</span></td><td><div className="actions">
 <button onClick={()=>setDetail(row)}>详情</button>
 {full&&row.user&&row.type!=='管理员'&&<><button onClick={()=>onEdit(row.user!)}>编辑</button>{row.id!==user.id&&<button onClick={()=>onToggle(row.user!)}>{row.status==='启用'?'停用':'启用'}</button>}</>}
 {full&&row.type==='访客'&&<button onClick={()=>toggleVisitor(row)}>{row.status==='启用'?'停用':'启用'}</button>}
 </div></td></tr>)}</tbody></table></div>
 {!visible.length&&<p className="empty">没有匹配的账号。</p>}
 <div className="user-directory-footer"><span>共 {filtered.length} 条</span>{pages>1&&<div><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button> {current} / {pages} <button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</div>
 </section>
 {detail&&<DirectoryDetail row={detail} full={full} store={store} onClose={()=>setDetail(null)}/>}
 </div>;
}

function DirectoryDetail({row,full,store,onClose}:{row:DirectoryRow;full:boolean;store:Store;onClose:()=>void}){
 const dialog=useDialogKeyboard(true,onClose),usage=(store.serviceUsage||[]).filter(u=>u.buyerId===visitorKey(row.id));
 return <div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label="账号详情"><div className="modal-head"><h2>账号详情</h2><button onClick={onClose} aria-label="关闭">×</button></div>
 <p>账号 · {row.id}</p><p>姓名 · {row.name}</p><p>类型 · {translate(row.type)}</p><p>状态 · {translate(row.status)}</p>
 {row.type==='管理员'&&row.user&&<p>管理范围 · {row.user.access}</p>}
 {row.user&&row.type!=='管理员'&&<><p>所属组织 · {store.orgs.find(o=>o.id===row.orgId)?.name||'—'}</p><p>关联班级 · {store.classes.filter(c=>row.type==='教师'?c.teacherId===row.id:c.studentIds.includes(row.id)).map(c=>c.name).join('、')||'未分配'}</p>{row.type==='学生'&&<><p>入学年份 · {row.user.admissionYear||'未配置'}</p><p>专业方向 · {row.user.major||'未配置'}</p></>}</>}
 {full&&<><p>联系方式 · {maskContact(row.contact)}</p>{row.visitor&&<><p>积分余额 · {row.visitor.points.toFixed(4)}</p><p>计量记录 · {usage.length} 条</p></>}</>}
 <div className="modal-actions"><button onClick={onClose}>{translate('关闭')}</button></div></div></div>;
}
