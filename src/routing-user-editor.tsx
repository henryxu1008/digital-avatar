import {translate as tr, formatMessage} from './i18n';
import {useMemo,useState} from 'react';
import type {Store} from './identity';
import {eligibleRoutingUser,routingScopeUsers,updateRoutingUsers} from './routing-user-scope';
import type {RoutingUserScope} from './routing-user-scope';

export function RoutingUserEditor({store,ids,onChange}:{store:Store;ids:string[];onChange:(ids:string[])=>void}){
 const [scope,setScope]=useState<RoutingUserScope>('all'),[target,setTarget]=useState('');
 const [role,setRole]=useState('all'),[query,setQuery]=useState(''),[selectedOnly,setSelectedOnly]=useState(false);
 const [page,setPage]=useState(1),[previous,setPrevious]=useState<{before:string[];after:string}|null>(null),[message,setMessage]=useState('');
 const selected=new Set(ids),usersById=new Map(store.users.map(u=>[u.id,u]));
 const scoped=useMemo(()=>routingScopeUsers(store,scope,target),[store,scope,target]);
 const candidates=selectedOnly&&scope==='all'?ids.map(id=>usersById.get(id)).filter((u):u is NonNullable<typeof u>=>!!u):scoped;
 const filtered=candidates.filter(u=>(!selectedOnly||selected.has(u.id))&&(role==='all'||u.role===role)&&
  [u.name,u.id,u.studentNumber,u.employeeNumber].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const missing=selectedOnly&&scope==='all'?ids.filter(id=>!usersById.has(id)&&role==='all'&&id.toLowerCase().includes(query.trim().toLowerCase())):[];
 const entries=[...filtered.map(u=>({id:u.id,user:u})),...missing.map(id=>({id,user:undefined}))];
 const pages=Math.max(1,Math.ceil(entries.length/30)),current=Math.min(page,pages),visible=entries.slice((current-1)*30,current*30);
 const addIds=entries.filter(e=>e.user&&eligibleRoutingUser(e.user)&&!selected.has(e.id)).map(e=>e.id);
 const removeIds=entries.filter(e=>selected.has(e.id)).map(e=>e.id);
 function apply(next:string[],text:string){setPrevious({before:[...ids],after:JSON.stringify(next)});onChange(next);setMessage(text)}
 function bulk(add:boolean){
  const change=add?addIds:removeIds;if(!change.length)return;
  apply(updateRoutingUsers(ids,change,add),formatMessage(add?'routingAdded':'routingRemoved',{count:change.length}));
 }
 function resetPage(){setPage(1);setMessage('')}
 return <div className="routing-user-editor">
  <div className="routing-user-summary"><strong>已选 {ids.length} {tr('人')}</strong><span className="muted">按当前账号名单保存，新增成员需再次添加。</span></div>
  <div className="routing-user-filters">
   <label className="field">选择范围<select value={scope} onChange={e=>{setScope(e.target.value as RoutingUserScope);setTarget('');setRole('all');resetPage()}}>
    <option value="all">全部账号</option><option value="students">全部学生</option><option value="teachers">全部教师</option><option value="class">指定班级</option><option value="org">指定组织及下级</option>
   </select></label>
   {scope==='class'&&<label className="field">班级<select aria-label="班级" value={target} onChange={e=>{setTarget(e.target.value);resetPage()}}><option value="">选择班级</option>{store.classes.map(c=><option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}</select></label>}
   {scope==='org'&&<label className="field">组织<select aria-label="组织" value={target} onChange={e=>{setTarget(e.target.value);resetPage()}}><option value="">选择组织</option>{store.orgs.map(o=><option key={o.id} value={o.id}>{o.name} · {o.id}</option>)}</select></label>}
   {scope!=='students'&&scope!=='teachers'&&<label className="field">角色<select value={role} onChange={e=>{setRole(e.target.value);resetPage()}}><option value="all">全部角色</option><option value="教师端">教师</option><option value="学生端">学生</option></select></label>}
   <label className="field">搜索账号<input placeholder="姓名、账号、学号或工号" value={query} onChange={e=>{setQuery(e.target.value);resetPage()}}/></label>
  </div>
  <label className="source"><input type="checkbox" checked={selectedOnly} onChange={e=>{setSelectedOnly(e.target.checked);resetPage()}}/>仅查看已选账号</label>
  <div className="routing-user-actions"><span className="muted">当前筛选 {entries.length} {tr('人')}</span>
   <button disabled={!addIds.length} onClick={()=>bulk(true)}>添加筛选结果 ({addIds.length})</button>
   <button disabled={!removeIds.length} onClick={()=>bulk(false)}>移除筛选结果 ({removeIds.length})</button>
   <button disabled={!ids.length} onClick={()=>{if(window.confirm('清空全部已选账号？保存配置后生效。'))apply([],'已清空白名单，保存前需重新选择账号。')}}>清空全部</button>
   {previous&&previous.after===JSON.stringify(ids)&&<button onClick={()=>{onChange(previous.before);setPrevious(null);setMessage('已撤销上次修改。')}}>撤销上次修改</button>}
  </div>
  {message&&<p role="status" className="muted">{tr(message)}</p>}
  <div className="routing-user-list">{visible.map(({id,user})=><label className="source" key={id}>
   <input type="checkbox" checked={selected.has(id)} disabled={!selected.has(id)&&(!user||!eligibleRoutingUser(user))}
    onChange={e=>apply(updateRoutingUsers(ids,[id],e.target.checked),'已更新账号选择，保存配置后生效。')}/>
   <span>{user?.name||'账号已删除'} · {id} {user&&<small className="muted"> · {tr(user.role)}{user.status==='停用'?' · 已停用':''}</small>}</span>
  </label>)}</div>
  {!entries.length&&<p className="muted">{(scope==='class'||scope==='org')&&!target?'请先选择范围。':'没有匹配账号。'}</p>}
  {pages>1&&<div className="routing-user-actions"><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><span>{current}/{pages}</span><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}
 </div>;
}
