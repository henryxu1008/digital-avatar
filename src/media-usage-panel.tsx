import {visitCommerce} from './commerce-history';
import {mediaTotal} from './commerce-index';
import {HistoryReadStatus,useHistoryPage} from './history-list';
import {filterHistory,type HistorySource} from './history-page';
import type {MediaUsage} from './media-billing';
import {useMemo,useState} from 'react';
import type {Store} from './identity';
import {mediaTaskLabels,mediaUnits} from './media-billing';

export function MediaUsagePanel({store,userId}:{store:Store;userId:string}){
 const [query,setQuery]=useState(''),[page,setPage]=useState(1);
 const name=(id:string)=>store.users.find(u=>u.id===id)?.name||id;
 const term=query.trim().toLowerCase();
 const source=useMemo(()=>{
  const prefilter=term&&!/\s/.test(term)&&![...store.users.map(u=>u.name),...Object.values(mediaTaskLabels)].some(x=>x.toLowerCase().includes(term))?term:undefined;
  const all:HistorySource<MediaUsage>=(visit,signal,offset)=>visitCommerce(store,userId,'media',visit,signal,{mode:'admin',offset,term:prefilter});
  return term?filterHistory(all,r=>[r.modelName,r.provider,r.userId,name(r.userId),mediaTaskLabels[r.task]].join(' ').toLowerCase().includes(term)):all;
 },[term,store,userId]);
 const history=useHistoryPage(source,page,term?undefined:mediaTotal(store));
 const {rows=[],total=0,current=1,pages=1}=history.data??{};
 return <section className="table-wrap"><h2>媒体生成计量</h2>
  <div className="course-filters"><input aria-label="搜索媒体计量" placeholder="搜索用户或模型" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>
   {query&&<button onClick={()=>{setQuery('');setPage(1)}}>清除筛选</button>}</div>
  {!history.data?<HistoryReadStatus {...history}/>:total?<><table><thead><tr><th>用户</th><th>模型</th><th>用途</th><th>用量</th><th>费率</th><th>扣除积分</th><th>时间</th></tr></thead>
   <tbody>{rows.map(r=><tr key={r.id}><td>{name(r.userId)}</td><td>{r.modelName}<small className="muted">{r.provider}</small></td><td>{mediaTaskLabels[r.task]}</td><td>{r.units} {mediaUnits[r.task]}</td><td>{r.rate} 积分 / {mediaUnits[r.task]}</td><td>{r.points.toFixed(4)}</td><td>{new Date(r.time).toLocaleString('zh-CN')}</td></tr>)}</tbody></table>
   <div className="course-filters"><span>共 {total} 条 · 第 {current}/{pages} 页</span>{pages>1&&<><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></>}</div></>:<p className="muted">{query?'没有匹配的记录。':'暂无媒体生成记录。'}</p>}
 </section>;
}
