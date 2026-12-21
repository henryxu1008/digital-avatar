import {useState} from 'react';
import type {Store} from './identity';

export function TokenUsagePanel({store,userId,admin=false}:{store:Store;userId:string;admin?:boolean}){
 const [page,setPage]=useState(1);
 const rows=(store.tokenUsage||[]).filter(x=>admin||x.account==='个人'&&x.userId===userId);
 const pages=Math.max(1,Math.ceil(rows.length/15)),current=Math.min(page,pages);
 return <section className="table-wrap"><h2>其他模型调用用量</h2>
 {!rows.length?<p className="muted">暂无记录。</p>:<><table><thead><tr>{admin&&<><th>账号</th><th>计费账户</th></>}<th>场景</th><th>模型</th><th>输入 / 输出 Token</th><th>积分</th><th>时间</th></tr></thead>
 <tbody>{rows.slice((current-1)*15,current*15).map(x=><tr key={x.id}>{admin&&<><td>{x.userId}</td><td>{x.account}</td></>}<td>{x.scene}</td><td>{x.modelName}</td><td>{x.inputTokens} / {x.outputTokens}</td><td>{x.points.toFixed(4)}</td><td>{new Date(x.time).toLocaleString('zh-CN')}</td></tr>)}</tbody></table>
 {pages>1&&<div className="actions"><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><span>{current} / {pages}</span><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</>}
 </section>;
}
