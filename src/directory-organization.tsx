import {useMemo,useState} from 'react';
import {isFull,organizationStatus,type Org} from './identity';
import {canManageAdminPage} from './admin-roles';
import {useRead} from './artifact-reader';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {organizationCounts,type ManagedRow,type Section} from './directory-management';
import {useOrgPaths,usePage,type Access} from './directory-manager-fields';
import './organization-manager.css';

type Row=ManagedRow<'orgs'>;
type Props=Access&{
 busy:boolean;filter:{by:string;value:string;status?:string};setFilter:(by:string,value:string,status?:string)=>void;
 related:(lane:Section,by:string,value:string)=>void;edit:(row:Row)=>void;
 update:(row:Row,operation:'status'|'remove')=>void;
};

// Keep a single branch on screen. Descending a level swaps the page of
// children, without constructing a school-wide tree. The expanded view
// resolves the ancestry of each row on the visible page only.
export function OrganizationDirectory(props:Props){
 const {store,user,filter,setFilter,busy,edit,related,update}=props;
 const {by,value,status}=filter;
 const [detail,setDetail]=useState<Org>();
 const search=filter;
 const full=isFull(user);
 const tree=!value&&!status&&by!=='all';
 const all=by==='all';
 const page=usePage(props,'orgs',tree?{by:'parentId',value:'O00'}:
  {status,...(by==='text'?{text:value}:by==='all'?{}:{by,value})});
 const ids=JSON.stringify(page.rows.map(r=>r.id));
 const info=useRead(useMemo(()=>page.ready?(signal:AbortSignal)=>organizationCounts(store,user,JSON.parse(ids),tree,signal):
  undefined,[store,user.id,ids,tree,page.ready]));
 const rows=info.data?.root?[info.data.root,...page.rows]:page.rows;
 const paths=useOrgPaths(props,rows.map(r=>r.row.parentId||'O00'));
 const selected=rows.find(r=>r.id===detail?.id)?.row??detail;
 function change(next:{by:string;value:string;status?:string}){

  setFilter(next.by,next.value,next.status);
 }
 function reset(){change({by:'text',value:''})}
 const linked=(target:Section,id:string)=>{setDetail(undefined);related(target,target==='orgs'?'parentId':'orgId',id)};
 const relations=(id:string)=><>
  {canManageAdminPage(store,user,'用户管理')&&<button onClick={()=>linked('users',id)}>关联用户</button>}
  {canManageAdminPage(store,user,'课程与班级')&&<button onClick={()=>linked('classes',id)}>关联班级</button>}
 </>;
 return <>
  <form className="dm-filter" onSubmit={e=>{e.preventDefault();change({...search,value:search.value.trim()})}}>
   <select aria-label="筛选条件" value={search.by==='all'?'text':search.by} onChange={e=>change({...search,by:e.target.value,value:''})}>
    <option value="text">组织名称</option><option value="id">组织编号</option><option value="parentId">上级组织编号</option>
   </select>
   <input aria-label="搜索组织" placeholder="搜索组织名称或编号" value={search.value}
    onChange={e=>change({...search,by:search.by==='all'?'text':search.by,value:e.target.value})}/>
   <select aria-label="状态筛选" value={search.status??''} onChange={e=>change({...search,status:e.target.value||undefined})}>
    <option value="">全部状态</option><option>启用</option><option>停用</option></select>
   <button>查询</button><button type="button" onClick={reset}>清除筛选</button>
   <button type="button" onClick={()=>change({by:'all',value:''})}>展开全部</button>
   <button type="button" onClick={reset}>收起全部</button>
  </form>
  {page.message}
  {info.error&&<p role="alert">{info.error} <button onClick={info.retry}>重试</button></p>}
  {paths?.error&&<p role="alert">{paths.error}</p>}
  <div className="organization-table-scroll"><table>
   <thead><tr><th>组织名称</th><th>上级组织</th><th>直属用户</th><th>直属班级</th><th>状态</th><th>操作</th></tr></thead>
   <tbody>{rows.map(item=>{
    const {row,id}=item;
    const counts=info.data?.counts.get(id),current=organizationStatus(row);
    const unused=!!counts&&!counts.users&&!counts.classes;
    return <tr key={id}>
     <td>{!!counts?.children&&<button aria-label={'展开组织 '+row.name} onClick={()=>linked('orgs',id)}>›</button>}
      <strong>{row.name}</strong><small>{id}</small></td>
     <td>{id==='O00'?'—':<>{paths?.paths.get(row.parentId||'O00')}<small>{row.parentId||'O00'}</small></>}</td>
     <td>{counts?.users??'…'}</td><td>{counts?.classes??'…'}</td><td>{current}</td>
     <td><div className="actions">
      <button onClick={()=>setDetail(row)}>详情</button>{relations(id)}
      {full&&<><button onClick={()=>edit(item)}>编辑</button>
       {id!=='O00'&&<>
        <button disabled={busy||current==='启用'&&!unused} onClick={()=>update(item,'status')}>{current==='启用'?'停用':'启用'}</button>
        <button disabled={busy||!unused||!!counts?.children} onClick={()=>update(item,'remove')}>删除</button>
       </>}
      </>}
     </div></td></tr>;
   })}</tbody>
  </table></div>
  {page.navigation('',all?'显示更多':undefined)}
  {selected&&<OrganizationDetail key={selected.id} {...props} row={selected}
    close={()=>setDetail(undefined)} drill={setDetail}/>}
 </>;
}

function OrganizationDetail({row,close,drill,...props}:Props&{row:Org;close:()=>void;drill:(row:Org)=>void}){
 const dialog=useDialogKeyboard(true,close);
 const path=useOrgPaths(props,[row.id])?.paths.get(row.id);
 const children=usePage(props,'orgs',{by:'parentId',value:row.id,limit:20});
 return <div className="overlay"><div ref={dialog} className="modal dm-dialog" role="dialog" aria-modal="true" aria-label="组织详情">
  <h2>组织详情</h2><strong>{path||row.name}</strong><p>{row.id} · {organizationStatus(row)}</p>
  <div className="actions">
   {canManageAdminPage(props.store,props.user,'用户管理')&&<button onClick={()=>props.related('users','orgId',row.id)}>查看直属用户</button>}
   {canManageAdminPage(props.store,props.user,'课程与班级')&&<button onClick={()=>props.related('classes','orgId',row.id)}>查看直属班级</button>}
  </div>
  <h3>下级组织</h3>
  {children.message}
  <div className="actions">{children.rows.map(child=><button key={child.id} onClick={()=>drill(child.row)}>{child.row.name}</button>)}</div>
  {children.navigation('','显示更多')}
  <button onClick={close}>关闭</button>
 </div></div>;
}
