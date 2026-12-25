import {useEffect,useState} from 'react';
import type {Store} from './identity';
import {activeUser} from './identity';
import {canManageAdminPage} from './admin-roles';
import {managedSkillUsage} from './managed-skill-client';
import type {ManagedSkillUsage} from './managed-skill-client';

export function SkillCreationUsagePanel({store,userId,admin=false}:{store:Store;userId:string;admin?:boolean}){
 const [page,setPage]=useState(1),[pages,setPages]=useState(1),[total,setTotal]=useState(0);
 const [rows,setRows]=useState<ManagedSkillUsage[]>([]),[error,setError]=useState('');
 const [loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0);
 const actor=activeUser(store,userId);
 const allowed=!!actor&&(admin?canManageAdminPage(store,actor,'服务结算'):['学生端','教师端'].includes(actor.role));
 useEffect(()=>{
  if(!allowed)return;const abort=new AbortController();setLoading(true);setError('');setRows([]);
  managedSkillUsage(page,abort.signal).then(r=>{setRows(r.usage);setPages(r.pages);setTotal(r.total);if(r.page!==page)setPage(r.page)})
   .catch(e=>{if(!abort.signal.aborted)setError(e.message)})
   .finally(()=>{if(!abort.signal.aborted)setLoading(false)});
  return()=>abort.abort();
 },[allowed,userId,page,refresh]);
 if(!allowed)return null;
 return <section className="training-table"><div className="cap-toolbar"><h2>AI 技能创建用量</h2>
  <button disabled={loading} onClick={()=>{setPage(1);setRefresh(x=>x+1)}}>{loading?'加载中…':'刷新用量'}</button></div>
  <p className="muted">按模型实际返回的输入和输出 Token 计量。师生调用扣除个人可用积分，管理端用量记入平台。</p>
  {error&&<p className="muted" role="alert">{error}</p>}
  {rows.length>0&&<div className="table-wrap"><table><thead><tr>{admin&&<th>调用账号</th>}<th>模型</th><th>输入 / 输出 Token</th><th>计量积分</th><th>时间</th></tr></thead><tbody>
   {rows.map(r=><tr key={r.id}>{admin&&<td>{r.userId}</td>}<td>{r.model}
    <small className="training-sub">{r.kind==='connection-test'?'连接测试':r.inputRate&&r.outputRate?'输入 '+r.inputRate+' / 输出 '+r.outputRate+' 积分 / 1000 Token':''}</small></td>
    <td>{r.inputTokens} / {r.outputTokens}</td><td>{(r.units/10000).toFixed(4)}</td><td>{new Date(r.time).toLocaleString('zh-CN')}</td></tr>)}
  </tbody></table></div>}
  {!rows.length&&!error&&!loading&&<p className="muted">暂无技能创建计费记录。</p>}
  {!error&&pages>1&&<div className="course-filters"><span>共 {total} 条 · 第 {page}/{pages} 页</span>
   <button disabled={loading||page===1} onClick={()=>setPage(x=>x-1)}>上一页</button>
   <button disabled={loading||page===pages} onClick={()=>setPage(x=>x+1)}>下一页</button>
  </div>}
 </section>;
}
