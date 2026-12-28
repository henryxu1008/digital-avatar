import {useRef,useState,useMemo,type ReactNode} from 'react';
import {isFull,organizationStatus,type Classroom,type Course,type Org,type User} from './identity';
import {classTeacherIds} from './class-teachers';
import {canManageAdminPage} from './admin-roles';
import {AdminAccountDialog} from './admin-accounts-ui';
import {ClassEditor} from './class-editor';
import {OrganizationDirectory} from './directory-organization';
import {OrganizationEditor} from './organization-manager';
import {UserEditor} from './user-editor';
import {DirectoryDetail} from './user-directory-ui';
import {directoryDateTime,directoryRows} from './user-directory';
import {guestDirectoryPage,guestDetail,changeGuestStatus} from './visitor-commands';
import type {GuestListing} from './visitor-store';
import {useHistoryRead,HistoryReadStatus} from './history-list';
import {UserBatchImport} from './user-batch-import';
import {DirectoryBatch} from './directory-batch';
import {DirectoryStatistics} from './directory-statistics-ui';
import {applyDirectory,readDirectoryItem,type Section,type ManagedRow} from './directory-management';
import {OrgField,MemberField,useOrgPaths,usePage,directoryError,type Access,type ManagedFields} from './directory-manager-fields';
import {DirectoryRoster,CourseTeachers} from './directory-manager-roster';
import './directory-manager.css';

type Props=Access&{page:string;setStore:(s:Access['store'])=>void};
type Draft=(
 | {lane:'users';row:User;mode:'create'|'edit'|'password';expected:string|null}
 | {lane:'orgs';row?:Org;expected:string|null}
 | {lane:'classes';row:Classroom;roster?:boolean;expected:string|null}
 | {lane:'courses';row:Course;expected:string}
);
type Action=Parameters<typeof applyDirectory>[2];
type View={lane:Section;by:string;value:string;role?:string;status?:string;access?:string;order?:'newest'|'oldest'};
const fields:Record<Section,Record<string,string>>={
 users:{orgId:'组织编号',id:'账号编号',studentIdentifier:'学号',employeeNumber:'工号',phone:'手机号',text:'姓名或联系方式'},
 orgs:{parentId:'上级组织编号',id:'组织编号',text:'组织名称'},
 classes:{orgId:'组织编号',id:'班级编号',teacherId:'教师账号',studentId:'学生账号',text:'班级名称'},
 courses:{classId:'班级编号',id:'课程编号',teacherId:'指定教师账号',courseGroupId:'课程组编号',text:'课程名称'}
};
const titles={users:'用户管理',orgs:'组织管理',classes:'班级',courses:'课程'};
function initial(lane:Section,admin=false):View{
 return {lane,by:admin||lane==='orgs'?'text':Object.keys(fields[lane])[0],value:'',role:admin?'管理端':undefined};
}
const newId=(prefix:string)=>prefix+'-'+crypto.randomUUID().slice(0,8).toUpperCase();
const opposite=(status:string)=>status==='启用'?'停用':'启用';

export function DirectoryManager(props:Props){
 const {store,user,page}=props;
 if(!canManageAdminPage(store,user,page))return <p role="alert">当前账号无权管理该目录。</p>;
 return <Manager key={user.id+':'+page} {...props}/>;
}
function Manager({store,user,page,setStore}:Props){
 const admin=page==='管理员账号',full=isFull(user),access={store,user};
 const start=initial(page==='课程与班级'?'classes':page==='组织管理'?'orgs':'users',admin);
 const [view,setView]=useState(start),[search,setSearch]=useState(start);
 const [trail,setTrail]=useState<View[]>([]);
 const [detail,setDetail]=useState<string>();
 const [draft,setDraft]=useState<Draft>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [importing,setImporting]=useState(false);
 const [importCount,setImportCount]=useState(0);
 const saving=useRef(false);
 const {lane,role,status,by,value}=view;
 const classes=canManageAdminPage(store,user,'课程与班级');
 const visitors=role==='访客';
 const results=usePage(access,lane,{role,status,access:view.access,order:view.order,...(by==='text'?{text:value}:{by,value})},!visitors&&lane!=='orgs');
 const change=(next:View)=>{
  setView(next);setSearch(next);setError('');results.first();
 };
 function related(lane:Section,by:string,value:string){
  setTrail([...trail,view]);change({lane,by,value});
 }
 const open=(editor?:Draft)=>{if(!saving.current){setError('');setDraft(editor)}};
 const onClose=()=>open();
 async function save(action:Action){
  if(saving.current)return;
  saving.current=true;setBusy(true);setError('');
  try{
   await applyDirectory(store,user,action);
   setDraft(undefined);
   // Reparenting can move the edited row outside the visible branch.
   if(action.expected===null||action.lane==='orgs'&&!action.operation)change({lane,role:admin?'管理端':undefined,by:'id',value:String(action.row.id)});
  }catch(e){setError(directoryError(e))}
  finally{setBusy(false);saving.current=false}
 }
 async function reload(){
  if(!draft?.row||saving.current||!window.confirm('重新加载将放弃本次修改，是否继续？'))return;
  saving.current=true;setBusy(true);
  try{
   const latest=await readDirectoryItem(store,user,draft.lane,draft.row.id);
   if(!latest){setError('当前记录已删除或不可访问，请关闭窗口。');return}
   setDraft({...draft,row:latest.row,expected:latest.tag} as Draft);setError('');
  }catch(e){setError(directoryError(e))}
  finally{setBusy(false);saving.current=false}
 }
 const managed:ManagedFields={
  busy,feedback:error?<p role="alert">{error} {draft?.expected&&<button type="button" disabled={busy} onClick={reload}>重新加载</button>}</p>:null,
  org:(label,value,onChange,exclude)=><OrgField {...{store,user,label,value,onChange,exclude}}/>,
  teachers:(ids,onChange)=><MemberField {...{store,user,ids,onChange}} role="教师端"/>
 };
 function createUser(){
  const role=admin?'管理端':view.role==='教师端'?'教师端':'学生端';
  open({lane:'users',mode:'create',expected:null,row:{id:newId(admin?'A':role==='教师端'?'T':'S'),name:'',phone:'',role,
   orgId:by==='orgId'&&value||'O00',status:'启用',access:admin?'受限管理':'普通',adminRoleId:admin?store.adminRoles?.find(r=>r.enabled)?.id:undefined}});
 }
 const next=(action:Action)=>{void save(action);return true};
 const props={managed,onClose,store,user};
 function editor(d:Draft){
  const {expected}=d;
  switch(d.lane){
   case 'users':return d.row.role==='管理端'?
    <AdminAccountDialog {...props} draft={{mode:d.mode,account:d.row}} onSave={(row:User,credential?:import('./admin-accounts').AdminCredential)=>save({lane:'users',row,expected,credential})}/>:
    <UserEditor {...props} initial={d.row} roleLocked={!!role} store={{...store,users:d.expected?[d.row]:[]}} onSave={row=>next({lane:'users',row,expected})}/>;
   case 'orgs':return <OrganizationEditor {...props} initial={d.row} onSave={row=>next({lane:'orgs',row,expected})}/>;
   case 'classes':return d.roster?
    <DirectoryRoster {...props} cls={d.row} onSave={row=>next({lane:'classes',row,expected,operation:'roster'})}/>:
    <ClassEditor {...props} store={{...store,classes:d.expected?[d.row]:[]}} initial={d.row} onSave={row=>next({lane:'classes',row,expected})}/>;
   case 'courses':return <CourseTeachers {...props} course={d.row} onSave={row=>next({lane:'courses',row,expected:d.expected})}/>;
  }
 }
 function renderUser({row,tag,id}:ManagedRow<'users'>,checkbox?:(id:string)=>ReactNode){
  const status=opposite(row.status),isAdmin=row.role==='管理端';
  return <tr key={id}>{checkbox&&<td>{checkbox(id)}</td>}
   <td><strong>{row.name}</strong><small>{id}</small></td>
   <td>{row.role}<small>{isAdmin?store.adminRoles?.find(r=>r.id===row.adminRoleId)?.name||(!row.adminRoleId&&row.access==='完整管理'?'系统管理员':'历史查看角色'):row.studentNumber||row.employeeNumber}</small></td>
   <td><span>{paths?.paths.get(row.orgId)}</span><small>{row.orgId}{full&&row.phone&&' · '+row.phone}</small></td>
   <td>{directoryDateTime(row.createdAt)||'注册时间未记录'}</td><td>{row.status}</td>
   <td><div className="actions">
    <button onClick={()=>setDetail(id)}>详情</button>
    {full&&<><button onClick={()=>open({lane:'users',row,expected:tag,mode:'edit'})}>编辑</button>
     {isAdmin&&<button onClick={()=>open({lane:'users',row,expected:tag,mode:'password'})}>重置密码</button>}
     {id!==user.id&&<button disabled={busy} onClick={()=>window.confirm('确认'+status+'账号 '+row.name+'？')&&next({lane:'users',row:{...row,status},expected:tag})}>{status}</button>}</>}
    {!isAdmin&&classes&&<button onClick={()=>related('classes',row.role==='教师端'?'teacherId':'studentId',id)}>关联班级</button>}
   </div></td>
  </tr>;
 }
 const rows=lane==='users'?results.rows as ManagedRow<'users'>[]:[];
 const paths=useOrgPaths(access,rows.map(({row})=>row.orgId));
 const current=detail&&rows.find(r=>r.id===detail)?.row;
 const users=(checkbox?:(id:string)=>ReactNode)=><div className="dm-table"><table>
  <thead><tr>{checkbox&&<th>选择</th>}<th>姓名 / 账号</th><th>角色 / 编号</th><th>{full?'组织 / 手机号':'所属组织'}</th>
   <RegistrationHeader order={view.order} sort={order=>{setView({...view,order});setSearch({...search,order});results.first()}}/>
   <th>状态</th><th>操作</th></tr></thead>
  <tbody>{rows.map(row=>renderUser(row,checkbox))}</tbody>
 </table></div>;
 function renderClass({row,tag,id}:ManagedRow<'classes'>){
  return <tr key={id}><td><strong>{row.name}</strong><small>{id}</small></td><td>{row.orgId}</td>
   <td>教师 {classTeacherIds(row).length} 人 · 学生 {row.studentIds.length} 人</td>
   <td><div className="actions">
    <button onClick={()=>open({lane:'classes',row,expected:tag})}>编辑班级</button>
    <button onClick={()=>open({lane:'classes',row,expected:tag,roster:true})}>管理学生</button>
    <button onClick={()=>related('courses','classId',id)}>关联课程</button>
    <button disabled={busy} onClick={()=>window.confirm('确认删除班级 '+row.name+'？请先移除授权学生并解除课程关联，历史课程将归档。')&&next({lane:'classes',row,expected:tag,operation:'remove'})}>删除班级</button>
   </div></td></tr>;
 }
 function renderCourse({row,tag,id}:ManagedRow<'courses'>){
  return <tr key={id}><td><strong>{row.name}</strong><small>{id}</small></td><td>{row.classId}</td><td>{row.teacher}</td>
   <td><div className="actions"><button onClick={()=>open({lane:'courses',row,expected:tag})}>授课教师</button>
    <button onClick={()=>related('classes','id',row.classId)}>查看班级</button></div></td></tr>;
 }
 const records=lane==='users'?admin||!full?users():<DirectoryBatch {...access} rows={rows}>{users}</DirectoryBatch>:
  <div className="dm-table"><table><thead><tr><th>名称 / 编号</th><th>{lane==='classes'?'所属组织':'班级编号'}</th>
   <th>{lane==='classes'?'成员':'授课教师'}</th><th>操作</th></tr></thead>
   <tbody>{lane==='classes'?(results.rows as ManagedRow<'classes'>[]).map(renderClass):(results.rows as ManagedRow<'courses'>[]).map(renderCourse)}</tbody>
  </table></div>;
 return <div className="dm-manager">
  <div className="heading"><h1>{trail.length?titles[lane]:page}</h1><div className="actions">
   {trail.length>0&&<button onClick={()=>{change(trail.at(-1)!);setTrail(trail.slice(0,-1))}}>返回上一级</button>}
   {lane==='users'&&full&&!admin&&!visitors&&role!=='管理端'&&<button onClick={()=>{setImportCount(0);setImporting(true)}}>批量导入</button>}
   {lane==='users'&&full&&!visitors&&<button className="primary" onClick={createUser}>{admin?'新增管理员':'新增用户'}</button>}
   {lane==='orgs'&&full&&<button className="primary" onClick={()=>open({lane:'orgs',expected:null})}>新增组织</button>}
   {lane==='classes'&&<button className="primary" onClick={()=>open({lane:'classes',row:{id:newId('C'),orgId:by==='orgId'&&value||'O00',name:'',teacherId:'',studentIds:[]},expected:null})}>新增班级</button>}
  </div></div>
  {importing&&<UserBatchImport {...access} paged initialRole={role==='教师端'?'教师端':'学生端'} initialOrg={by==='orgId'?value:undefined}
   onClose={()=>setImporting(false)} onSaved={count=>{setImportCount(count);results.first()}}/>}
  {importCount>0&&<p role="status">已创建 {importCount} 个账号</p>}
  <DirectoryStatistics {...access}/>
  <section>
   {lane==='users'&&!admin&&<div className="actions">{['','学生端','教师端','管理端','访客'].map(r=>
    <button key={r} aria-pressed={(role||'')===r} onClick={()=>change({...initial('users'),role:r||undefined})}>
     {r==='管理端'?'管理员':r.replace('端','')||'全部用户'}</button>)}</div>}
   {(lane==='courses'||lane==='classes')&&<div className="actions">
    <button aria-pressed={lane==='classes'} onClick={()=>change(initial('classes'))}>班级</button>
    <button aria-pressed={lane==='courses'} onClick={()=>change(initial('courses'))}>课程</button></div>}
   {lane==='orgs'?<>
    {!draft&&managed.feedback}
    <OrganizationDirectory {...access} busy={busy} filter={view} setFilter={(by,value,status)=>change({lane,by,value,status})}
     related={related} edit={({row,tag})=>open({lane:'orgs',row,expected:tag})}
     update={({row,tag},operation)=>{
      const status=opposite(organizationStatus(row));
      if(window.confirm('确认'+(operation==='status'?status:'删除')+'组织 '+row.name+'？')){
       next({lane:'orgs',row:operation==='status'?{...row,status}:row,expected:tag,operation});
      }
     }}/>
   </>:visitors?<Visitors {...{store,user,setStore}}/>:<>
    <form className="dm-filter" onSubmit={e=>{e.preventDefault();change({...search,value:search.value.trim()})}}>
     <select aria-label="筛选条件" value={search.by} onChange={e=>setSearch({...search,by:e.target.value})}>
      {Object.entries(fields[lane]).map(([id,label])=><option key={id} value={id}>{label}</option>)}
     </select>
     <input aria-label="查询值" value={search.value} placeholder={fields[lane][search.by]} onChange={e=>setSearch({...search,value:e.target.value})}/>
     {admin&&<select aria-label="管理范围筛选" value={search.access||''} onChange={e=>setSearch({...search,access:e.target.value||undefined})}>
      <option value="">全部管理范围</option><option value="完整管理">系统管理员</option><option value="受限管理">业务角色</option></select>}
     {lane==='users'&&<select aria-label="状态筛选" value={search.status||''} onChange={e=>setSearch({...search,status:e.target.value||undefined})}>
      <option value="">全部状态</option><option>启用</option><option>停用</option></select>}
     <button className="primary">查询</button><button type="button" onClick={()=>change({...initial(lane,admin),role})}>重置</button>
    </form>
    {!draft&&managed.feedback}{paths?.error&&<p role="alert">{paths.error}</p>}{results.message}{records}{results.navigation()}
   </>}
  </section>
  {draft&&<div key={draft.expected}>{editor(draft)}</div>}
  {current&&<DirectoryDetail store={store} full={full} row={directoryRows({...store,users:[current],visitorAccounts:[]})[0]}
   orgPath={paths?.paths.get(current.orgId)||current.orgId} onClose={()=>setDetail(undefined)}
   relations={classes&&current.role!=='管理端'&&<UserRelations {...access} member={current}/>}/>}

 </div>;
}

function RegistrationHeader({order,sort}:{order:View['order'];sort:(order:'oldest'|'newest')=>void}){
 return <th aria-sort={order==='newest'?'descending':order==='oldest'?'ascending':'none'}>
  <button className="directory-sort" onClick={()=>sort(order==='newest'?'oldest':'newest')}>
   注册时间 <span aria-hidden="true">{order==='newest'?'↓':order==='oldest'?'↑':'↕'}</span>
  </button>
 </th>;
}

function UserRelations({store,user,member}:Access&{member:User}){
 const teacher=member.role==='教师端';
 const classes=usePage({store,user},'classes',{by:teacher?'teacherId':'studentId',value:member.id,limit:6});
 const [selected,setSelected]=useState<string>();
 const current=classes.rows.find(r=>r.id===selected)??classes.rows[0];
 const courses=usePage({store,user},'courses',{by:'classId',value:current?.id,limit:6},teacher&&!!current);
 return <>
  <dt>关联班级</dt><dd>
   {classes.message}
   <div className="actions">{classes.rows.map(({id,row})=>teacher?
    <button key={id} aria-pressed={current?.id===id} onClick={()=>{setSelected(id);courses.first()}}>{row.name}</button>:<span key={id}>{row.name}</span>)}</div>
   {classes.navigation('关联班级')}
  </dd>
  {teacher&&current&&<><dt>关联课程</dt><dd>
   <strong>{current.row.name}</strong>
   {courses.message}
   {courses.rows.map(({id,row})=><div key={id}>{row.name}</div>)}
   {courses.navigation('关联课程')}
  </dd></>}
 </>;
}

function Visitors({store,user}:Omit<Props,'page'>){
 const [query,setQuery]=useState(''),[order,setOrder]=useState('注册时间'),[detail,setDetail]=useState('');
 const [page,setPage]=useState(1),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const list=useHistoryRead(useMemo(()=>(signal:AbortSignal)=>guestDirectoryPage(store,page,order,query,signal),[store,page,order,query]));
 const account=useHistoryRead(useMemo(()=>detail?(signal:AbortSignal)=>guestDetail(store,detail,signal):undefined,[store,detail]));
 const {rows=[],total=0,current=1,pages=1}=list.data??{};
 async function toggle(row:GuestListing,status:'启用'|'停用'){
  if(busy||!window.confirm('确认'+status+'访客 '+row.name+'？'))return;
  setBusy(true);setError('');
  try{await changeGuestStatus(store,user,row,status)}
  catch(e){setError(directoryError(e));list.retry()}
  finally{setBusy(false)}
 }
 return <>
  <HistoryReadStatus {...list}/><HistoryReadStatus {...account}/>
  {error&&<p role="alert">{error}</p>}
  <div className="dm-filter"><input aria-label="搜索访客" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
   <select aria-label="访客排序" value={order} onChange={e=>{setOrder(e.target.value);setPage(1)}}>
    <option value="注册时间">注册时间从新到旧</option><option value="注册时间升序">注册时间从旧到新</option><option>姓名</option><option>状态</option>
   </select></div>
  <div className="dm-table"><table><thead><tr><th>访客</th>{isFull(user)&&<th>联系方式</th>}
   <RegistrationHeader order={order==='注册时间'?'newest':order==='注册时间升序'?'oldest':undefined}
    sort={direction=>{setOrder(direction==='newest'?'注册时间':'注册时间升序');setPage(1)}}/>
   <th>状态</th><th>操作</th></tr></thead>
   <tbody>{rows.map(row=>{
    const status=opposite(row.status);
    return <tr key={row.id}><td><strong>{row.name}</strong><small>{row.id}</small></td>{isFull(user)&&<td>{row.contact}</td>}<td>{directoryDateTime(row.createdAt)||'注册时间未记录'}</td><td>{row.status}</td>
     <td><div className="actions"><button onClick={()=>setDetail(row.id)}>详情</button>
      {isFull(user)&&<button disabled={busy} onClick={()=>void toggle(row,status)}>{status}</button>}
     </div></td></tr>;
   })}</tbody></table></div>
  <div className="dm-pages"><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><span>共 {total} 条</span>
   <button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div>
  {account.data&&<DirectoryDetail store={store} row={account.data.row} usageCount={account.data.usage} full={isFull(user)} onClose={()=>setDetail('')}/>}
 </>;
}
