import {useMemo,useState} from 'react';
import {activeUser} from './identity';
import {visitAccountHistory,historyTotal} from './account-history';
import {HistoryReadStatus,useHistoryPage} from './history-list';
import type {HistorySource} from './history-page';
import type {TokenUsage} from './token-accounting';
import type {Store} from './identity';

export function TokenUsagePanel({store,userId,admin=false}:{store:Store;userId:string;admin?:boolean}){
 const [page,setPage]=useState(1);
 const user=activeUser(store,userId);
 const source=useMemo<HistorySource<TokenUsage>|undefined>(()=>user&&(user.role==='管理端')===admin?
  (visit,signal,offset)=>visitAccountHistory(store,user,'token',visit,signal,{offset}):undefined,[store,user,admin]);
 const history=useHistoryPage(source,page,user&&source?historyTotal(store,user,'token'):undefined);
 const {rows=[],pages=1,current=1}=history.data??{};
 if(!source)return null;
 return <section className="table-wrap"><h2>其他模型调用用量</h2>
 <HistoryReadStatus {...history}/>
 {history.data&&(!rows.length?<p className="muted">暂无记录。</p>:<><table><thead><tr>{admin&&<><th>账号</th><th>计费账户</th></>}<th>场景</th><th>模型</th><th>输入 / 输出 Token</th><th>积分</th><th>时间</th></tr></thead>
 <tbody>{rows.map(x=><tr key={x.id}>{admin&&<><td>{x.userId}</td><td>{x.account}</td></>}<td>{x.scene}</td><td>{x.modelName}</td><td>{x.inputTokens} / {x.outputTokens}</td><td>{x.points.toFixed(4)}</td><td>{new Date(x.time).toLocaleString('zh-CN')}</td></tr>)}</tbody></table>
 {pages>1&&<div className="actions"><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><span>{current} / {pages}</span><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</>)}
 </section>;
}
