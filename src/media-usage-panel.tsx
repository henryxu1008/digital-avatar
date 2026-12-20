import {useState} from 'react';
import type {Store} from './identity';
import {mediaTaskLabels,mediaUnits} from './media-billing';

export function MediaUsagePanel({store}:{store:Store}){
 const [query,setQuery]=useState(''),[page,setPage]=useState(1);
 const name=(id:string)=>store.users.find(u=>u.id===id)?.name||id;
 const rows=(store.mediaUsage||[]).filter(r=>[r.modelName,r.provider,r.userId,name(r.userId),mediaTaskLabels[r.task]].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const pages=Math.max(1,Math.ceil(rows.length/15)),current=Math.min(page,pages);
 return <section className="table-wrap"><h2>媒体生成计量</h2>
  <div className="course-filters"><input aria-label="搜索媒体计量" placeholder="搜索用户或模型" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
   {query&&<button onClick={()=>{setQuery('');setPage(1)}}>清除筛选</button>}</div>
  {rows.length?<><table><thead><tr><th>用户</th><th>模型</th><th>用途</th><th>用量</th><th>费率</th><th>扣除积分</th><th>时间</th></tr></thead>
   <tbody>{rows.slice((current-1)*15,current*15).map(r=><tr key={r.id}><td>{name(r.userId)}</td><td>{r.modelName}<small className="muted">{r.provider}</small></td><td>{mediaTaskLabels[r.task]}</td><td>{r.units} {mediaUnits[r.task]}</td><td>{r.rate} 积分 / {mediaUnits[r.task]}</td><td>{r.points.toFixed(4)}</td><td>{new Date(r.time).toLocaleString('zh-CN')}</td></tr>)}</tbody></table>
   <div className="course-filters"><span>共 {rows.length} 条 · 第 {current}/{pages} 页</span>{pages>1&&<><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></>}</div></>:<p className="muted">{query?'没有匹配的记录。':'暂无媒体生成记录。'}</p>}
 </section>;
}
