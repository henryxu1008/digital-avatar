import {useState} from 'react';
import type {Store} from './identity';
import {activeUser} from './identity';
import {canManageAdminPage} from './admin-roles';

export function SkillCreationUsagePanel({store,userId,admin=false}:{store:Store;userId:string;admin?:boolean}){
 const [page,setPage]=useState(1);
 const actor=activeUser(store,userId);
 if(!actor||(admin?!canManageAdminPage(store,actor,'订单管理'):!['学生端','教师端'].includes(actor.role)))return null;
 const rows=(store.skillCreationUsage||[]).filter(r=>admin||r.userId===userId);
 const pages=Math.max(1,Math.ceil(rows.length/15)),current=Math.min(page,pages);
 return <section className="training-table"><h2>AI 技能创建用量</h2>
  <p className="muted">按模型实际返回的 Token 和调用时费率扣费，积分由平台留存。</p>
  {rows.length?<><div className="table-wrap"><table><thead><tr>{admin&&<th>调用者</th>}<th>模型</th><th>输入 / 输出 Token</th><th>扣费积分</th><th>时间</th></tr></thead><tbody>
   {rows.slice((current-1)*15,current*15).map(r=><tr key={r.id}>
    {admin&&<td>{store.users.find(u=>u.id===r.userId)?.name||r.userId}</td>}
    <td>{r.modelName}<small className="training-sub">{r.provider} · 输入 {r.inputRate} / 输出 {r.outputRate} 积分 / 1000 Token</small></td>
    <td>{r.inputTokens} / {r.outputTokens}</td><td>{r.points.toFixed(4)}</td><td>{new Date(r.time).toLocaleString('zh-CN')}</td>
   </tr>)}
  </tbody></table></div><div className="course-filters"><span>共 {rows.length} 条 · 第 {current}/{pages} 页</span>
   <button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button>
  </div></>:<p className="muted">暂无技能创建计费记录。</p>}
 </section>;
}
