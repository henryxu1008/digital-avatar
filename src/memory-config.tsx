import {useState} from 'react';
import {declaredTasks,supportsText,validCapabilities} from './model-capabilities';
import {providerFor,stored} from './provider-catalog';
import {useProviderAccess} from './provider-access';
import type {Store} from './identity';
import type {Snapshot,Binding,Routes} from './memory-client';

type Props={s:Snapshot;busy:boolean;save:(op:string,data:object)=>void};
const kinds=['chat','extract','vector','rank'] as const;
const names={chat:'记忆对话',extract:'记忆提取',vector:'向量模型',rank:'重排序（可选）'};
const show=(b?:Binding)=>b?b.provider+' · '+b.model:'';
export function MemoryConfig({s,store,busy,save}:{store:Store}&Props){
 useProviderAccess(s.uid);
 const [draft,set]=useState<Partial<Routes>>(s.routes||{});
 function options(kind:typeof kinds[number]){
  return store.models.filter(m=>{
   const p=providerFor(m);
   if(!m.enabled||!p||!validCapabilities(m)||!stored(s.uid,p))return false;
   if(kind==='vector'||kind==='rank')return p.kind==='cloud-compatible'&&declaredTasks(m).includes(kind==='vector'?'embedding':'rerank');
   return supportsText(m);
  }).map(m=>({provider:m.provider,model:m.name}));
 }
 const valid=kinds.every(k=>k==='rank'&&!draft.rank||options(k).some(x=>show(x)===show(draft[k])));
 return <section className="oform"><h2>模型配置</h2>
 <p>只列出模型管理中已启用、能力匹配且已保存服务端密钥的供应商模型。向量和重排使用兼容协议。验证会实际调用所选模型，可能产生供应商费用。</p>
 {kinds.map(k=>{
  const list=options(k),value=show(draft[k]);
  return <label key={k}>{names[k]}<select value={value} disabled={busy} onChange={e=>set({...draft,[k]:list.find(x=>show(x)===e.target.value)})}>
   <option value="">{k==='rank'?'不使用重排序':'请选择模型'}</option>
   {value&&!list.some(x=>show(x)===value)&&<option disabled value={value}>{value}（当前目录不可用）</option>}
   {list.map(x=><option key={show(x)}>{show(x)}</option>)}
  </select></label>
 })}
 <p>发布后，平台记忆服务持续使用这组选项。修改目录前请先停用或重新发布。切换向量模型后，旧索引暂停召回，需由本人重新生成。</p>
 <div className="oactions"><button className="opr" disabled={busy||!valid} onClick={()=>save('configure',{...draft,revision:s.revision})}>验证并发布</button>
 {s.routes&&<button disabled={busy} onClick={()=>{if(confirm('停用平台记忆模型？现有内容保留，暂停对话与写入。'))save('disconnect',{revision:s.revision})}}>停用记忆模型</button>}</div></section>
}
export function MemoryPolicy({s,busy,save}:Props){
 const [draft,set]=useState(s.policy);
 return <form className="oform" onSubmit={e=>{e.preventDefault();save('policy',draft)}}>
 <section className="oform"><h2>安全与策略</h2>
 {(['read','auto'] as const).map(k=><label key={k}><input style={{width:18}} type="checkbox" checked={draft[k]} onChange={e=>set({...draft,[k]:e.target.checked})}/>{k==='read'?'允许引用记忆':'允许自动提取候选'}</label>)}
 {([['limit','每轮最多引用',1,8],['threshold','最低余弦相似度',0,1],['days','新增及编辑后保留天数（0 为长期）',0,3650],['daily','每人每天记忆请求上限（UTC）',1,1000]] as const).map(([k,label,min,max])=><label key={k}>{label}
 <input type="number" required min={min} max={max} step={k==='threshold'?0.01:1} value={Number.isNaN(draft[k])?'':draft[k]} onChange={e=>set({...draft,[k]:e.target.valueAsNumber})}/></label>)}
 <p>默认不启用个人召回。正文逐条授权，内容修改即撤销授权。审计保留 90 天，不记录正文。</p>
 <button className="opr" disabled={busy}>保存策略</button></section></form>
}
