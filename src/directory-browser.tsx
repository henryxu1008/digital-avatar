import {useEffect,useState} from 'react';
import {promisifyRequest} from 'idb-keyval';
import type {Store,User} from './identity';
import {canManageAdminPage} from './admin-roles';
import {directoryState,type DirectoryMode} from './directory-state';
import {directoryPage,directoryCount,directoryEntry} from './directory-index';
import {historyContext,selectProjectAccount} from './local-persistence';
import {StoreConflict,useTable} from './history-storage';

const sections={users:'用户管理',classes:'课程与班级',courses:'课程与班级',orgs:'组织管理'};
const labels={users:'用户',classes:'班级',courses:'课程',orgs:'组织'};
const filters={users:['orgId','phone'],classes:['orgId','studentId','teacherId'],courses:['classId','teacherId','courseGroupId'],orgs:['parentId']};
const captions:Record<string,string>={orgId:'组织编号',parentId:'上级组织编号',phone:'手机号',classId:'班级编号',studentId:'学生账号',teacherId:'教师账号',courseGroupId:'课程组编号'};
type Section=keyof typeof sections;
type Filter={by?:string;value?:string;after?:IDBValidKey};
async function pageOf(store:Store,user:User,lane:Section,filter:Filter){
 const ctx=historyContext(store);
 if(!ctx||user.id!==ctx.actor||!canManageAdminPage(store,user,sections[lane]))throw new StoreConflict();
 ctx.check();
 const result=await useTable('readonly',async table=>{
  const head=await promisifyRequest<{sequence:number}>(table.get([ctx.space]));
  if(head?.sequence!==ctx.sequence)throw new StoreConflict();
  const page=await directoryPage(table,ctx.space,lane,{...filter,limit:24});
  const total=await directoryCount(table,ctx.space,lane,{by:filter.by,value:filter.value});
  const rows=page.cells.map(cell=>{
   const {id,row}=directoryEntry(cell);
   return {id,name:String(row.name),info:String(row.role??row.orgId??row.classId??row.parentId??'—')};
  });
  return {rows,total,after:page.after};
 });
 ctx.check();
 return result;
}
export function pageDirectoryMode(role:User['role'],page:string):DirectoryMode{
 if(role==='管理端')return [
  '运维概览','服务监控','任务与事件','备份与恢复','用户管理','组织管理','用户与权限','课程与班级','官方实验项目','实训统计','记忆治理','技能管理','知识库治理','服务结算',
  '积分与账务','额度与兑换码','测试数据重置','内容审核','调用与审计','日志与审计','管理员管理','人工受理台','申诉管理',
 ].includes(page)?'admin':'';
 if(page==='个人设置')return 'orgs';
 if(role==='学生端')return '';
 if(page==='班级与学生')return 'roster';
 if(page==='实验安排')return 'experiments';
 return '';
}
export function DirectoryGate({store,user,page,mode}:{store:Store;user:User;page:string;mode:DirectoryMode}){
 const state=directoryState(store);
 const browse=state?.large&&mode==='admin'&&Object.values(sections).includes(page);
 const [lane,setLane]=useState<Section>(page==='课程与班级'?'classes':page==='组织管理'?'orgs':'users');
 const [filter,setFilter]=useState<Filter>({}),[query,setQuery]=useState(''),[by,setBy]=useState(filters[lane][0]);
 const [stack,setStack]=useState<(IDBValidKey|undefined)[]>([]);
 const [data,setData]=useState<Awaited<ReturnType<typeof pageOf>>>(),[failed,setFailed]=useState(false),[opening,setOpening]=useState(false);
 function open(){
  setOpening(true);
  void selectProjectAccount(user.id,mode).catch(()=>setFailed(true));
 }
 useEffect(()=>{
  let current=true;
  if(browse){
   setData(undefined);
   void pageOf(store,user,lane,filter).then(result=>{if(current)setData(result)},()=>{if(current)setFailed(true)});
  }else open();
  return ()=>{current=false};
 },[store,lane,filter]);
 function reset(next:Section){
  setLane(next);setFilter({});setStack([]);setQuery('');setBy(filters[next][0]);
 }
 if(failed)return <p role="alert">目录已更新，请刷新后重新确认。</p>;
 if(!browse||opening)return <p role="status">正在读取目录…</p>;
 return <section className="table-wrap">
  <div className="heading"><h1>{page}</h1><div className="actions">
   {page==='课程与班级'&&(['classes','courses'] as const).map(k=><button key={k} aria-pressed={k===lane} onClick={()=>reset(k)}>{labels[k]}</button>)}
   <button onClick={open}>载入完整目录进行管理</button>
  </div></div>
  <form className="actions" onSubmit={e=>{e.preventDefault();setStack([]);setFilter(query.trim()?{by,value:query.trim()}:{})}}>
   <select aria-label="筛选条件" value={by} onChange={e=>setBy(e.target.value)}>{filters[lane].map(k=><option key={k} value={k}>{captions[k]}</option>)}</select>
   <input aria-label="查询值" value={query} onChange={e=>setQuery(e.target.value)}/><button>查询</button>
   <button type="button" onClick={()=>reset(lane)}>重置</button>
  </form>
  {!data?<p role="status">正在读取目录…</p>:<>
   <table><thead><tr><th>编号</th><th>名称</th><th>{lane==='users'?'角色':lane==='courses'?'班级编号':'所属组织'}</th></tr></thead>
   <tbody>{data.rows.map(r=><tr key={r.id}><td>{r.id}</td><td>{r.name}</td><td>{r.info}</td></tr>)}</tbody></table>
   <div className="actions"><span>{labels[lane]} · {data.total} 条</span>
    <button disabled={!stack.length} onClick={()=>{setFilter({...filter,after:stack.at(-1)});setStack(stack.slice(0,-1))}}>上一页</button>
    <span>{stack.length+1} / {Math.ceil(data.total/24)||1}</span>
    <button disabled={!data.after} onClick={()=>{setStack([...stack,filter.after]);setFilter({...filter,after:data.after})}}>下一页</button></div>
  </>}
 </section>;
}
