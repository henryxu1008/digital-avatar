import {useMemo,useState} from 'react';
import {Database,RefreshCw,Search,ShieldCheck} from 'lucide-react';
import type {Store} from './identity';
import {ManagementPagination,managementPageSlice} from './management-pagination';
import {knowledgeOperationsRows,type KnowledgeIndexStatus} from './knowledge-operations-data';

const statusClass:Record<KnowledgeIndexStatus,string>={'无资料':'neutral','已停用':'neutral','需处理':'warning','可检索':'ready'};
const statusOrder:Record<KnowledgeIndexStatus,number>={'需处理':0,'无资料':1,'已停用':2,'可检索':3};
export function KnowledgeOperations({store,onRepair}:{store:Store;onRepair:(id:string)=>Promise<boolean>}){
 const [query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[type,setType]=useState('all'),[visibility,setVisibility]=useState('all'),[sort,setSort]=useState('updated'),[page,setPage]=useState(0);
 const [feedback,setFeedback]=useState<{ok:boolean;text:string}>();
 const rows=useMemo(()=>knowledgeOperationsRows(store),[store]);
 const types=[...new Set(rows.flatMap(r=>r.types.map(([t])=>t)))].sort();
 const filtered=rows.filter(({k,status,types})=>(k.name+' '+k.updatedBy).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())&&(visibility==='all'||k.visibility===visibility)&&(type==='all'||types.some(([t])=>t===type))&&
  (filter==='all'||filter==='recorded'&&!!k.indexRebuiltAt||filter==='unrecorded'&&!k.indexRebuiltAt||status===filter))
  .sort((a,b)=>sort==='name'?a.k.name.localeCompare(b.k.name,'zh-CN'):sort==='count'?b.k.entries.length-a.k.entries.length:sort==='status'?statusOrder[a.status]-statusOrder[b.status]:(b.k.updatedAt||'').localeCompare(a.k.updatedAt||''));
 const repair=async(id:string,name:string)=>{
  if(!window.confirm('确定重建「'+name+'」的本地文本索引？未解析的内容需要重新上传资料。'))return;
  try{const ok=await onRepair(id);setFeedback({ok,text:ok?'「'+name+'」的本地文本索引已重建。':'索引重建未保存，请检查权限或存储状态后重试。'})}
  catch{setFeedback({ok:false,text:'索引重建失败，请检查存储状态后重试。'})}
 };
 const clear=()=>{setQuery('');setFilter('all');setType('all');setVisibility('all');setSort('updated');setPage(0)};
 return <div className="knowledge-ops">
  <div className="okw-section-head knowledge-ops-head"><div><h2>官方知识库运维</h2><p>查看官方知识库的本地文本索引状态，排查检索异常。</p></div><span className="knowledge-ops-count"><Database size={15}/> {rows.length} 个知识库</span></div>
  <div className="knowledge-ops-note"><ShieldCheck size={17}/><span>仅管理平台创建的官方知识库。师生个人知识库由本人维护。</span></div>
  <div className="knowledge-ops-summary">{(['需处理','无资料','已停用','可检索'] as const).map(s=><button key={s} className={filter===s?'selected':''} aria-pressed={filter===s} onClick={()=>{setFilter(filter===s?'all':s);setPage(0)}}>{s} <strong>{rows.filter(r=>r.status===s).length}</strong></button>)}</div>
  <div className="knowledge-ops-filters">
   <label className="okw-search"><Search size={17}/><input type="search" aria-label="搜索官方知识库" placeholder="搜索知识库或更新人" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
   <select aria-label="索引状态筛选" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}><option value="all">全部状态</option><optgroup label="索引状态">{(['无资料','已停用','需处理','可检索'] as const).map(s=><option key={s}>{s}</option>)}</optgroup><optgroup label="重建记录"><option value="recorded">有重建记录</option><option value="unrecorded">无重建记录</option></optgroup></select>
   <select aria-label="知识库排序" value={sort} onChange={e=>{setSort(e.target.value);setPage(0)}}><option value="updated">最近更新</option><option value="name">名称排序</option><option value="count">资料数量</option><option value="status">索引状态</option></select>
   {!!types.length&&<select aria-label="资料类型筛选" value={type} onChange={e=>{setType(e.target.value);setPage(0)}}><option value="all">全部来源类型</option>{types.map(t=><option key={t}>{t}</option>)}</select>}
   <select aria-label="使用范围筛选" value={visibility} onChange={e=>{setVisibility(e.target.value);setPage(0)}}><option value="all">全部使用范围</option><option>公开使用</option><option>内部使用</option></select>
   <small>共 {filtered.length} 项</small>
  </div>
  {feedback&&<p className={'knowledge-ops-feedback '+(feedback.ok?'success':'error')} role={feedback.ok?'status':'alert'}>{feedback.text}</p>}
  {filtered.length?<div className="knowledge-ops-table-wrap"><table className="knowledge-ops-table">
   <thead><tr><th>官方知识库</th><th>资料概况</th><th>索引状态</th><th>最近更新 / 重建</th><th>操作</th></tr></thead>
   <tbody>{managementPageSlice(filtered,page).map(({k,status,reasons,available,segments,hits,repairable,types})=><tr key={k.id}>
    <td data-label="知识库"><strong>{k.name}</strong><small>{k.visibility}</small></td>
    <td data-label="资料概况"><span>{available} / {k.entries.length} 份可检索</span><small>{segments} 分段 · {hits} 次测试命中</small><small>{types.map(([t,n])=>t+' '+n+'份').join(' · ')}</small></td>
    <td data-label="索引状态"><span className={'knowledge-index-status '+statusClass[status]}>{status}</span>{status==='无资料'&&<small>已创建知识库，尚未添加资料</small>}{!!reasons.length&&<small>{reasons.join(' · ')}</small>}</td>
    <td data-label="更新时间"><span>{k.updatedAt?new Date(k.updatedAt).toLocaleString('zh-CN',{hour12:false}):'未记录'}</span><small>重建：{k.indexRebuiltAt?new Date(k.indexRebuiltAt).toLocaleString('zh-CN',{hour12:false}):'暂无记录'}</small></td>
    <td data-label="操作">{repairable?<button title="重建本地文本索引" onClick={()=>repair(k.id,k.name)}><RefreshCw size={14}/> 重建索引</button>:<span className="knowledge-ops-muted">{status==='无资料'?'暂无资料':'缺少可重建文本'}</span>}</td>
   </tr>)}</tbody>
  </table></div>:<div className="official-empty"><Database size={24}/><b>{rows.length?'没有匹配的知识库':'暂无官方知识库'}</b><span>{rows.length?'请调整搜索或筛选条件。':'在官方知识库中创建并添加资料后，可在此查看索引状态。'}</span>{rows.length>0&&<button onClick={clear}>清除筛选</button>}</div>}
  <ManagementPagination page={page} total={filtered.length} onChange={setPage}/>
 </div>;
}
