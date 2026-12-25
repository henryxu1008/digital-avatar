import {useState} from 'react';
import {BookOpen,Bot,Check,Layers3,Plug,Search,PackageOpen,X} from 'lucide-react';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './resource-picker.css';

export type ResourceOption={id:string;name:string;description:string;source?:string;disabled?:boolean;locked?:boolean};
export function ResourcePicker({title,options,selected,onConfirm,onClose}:{title:string;options:ResourceOption[];selected:string[];onConfirm:(ids:string[])=>void;onClose:()=>void}){
 const [ids,setIds]=useState(selected),[query,setQuery]=useState(''),[source,setSource]=useState(''),[page,setPage]=useState(1);
 const category=title.includes('知识')?'知识库':title.includes('技能')?'技能':title.includes('MCP')?'工具':'分身';
 const Icon=category==='知识库'?BookOpen:category==='技能'?Layers3:category==='工具'?Plug:Bot;
 const sources=[...new Set(options.map(o=>o.source).filter((s):s is string=>!!s))];
 const filtered=options.filter(o=>(!source||o.source===source)&&[o.name,o.description,o.source].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const pageSize=6,pages=Math.max(1,Math.ceil(filtered.length/pageSize)),current=Math.min(page,pages);
 const chosen=ids.map(id=>options.find(o=>o.id===id)).filter((o):o is ResourceOption=>!!o);
 const changed=[...ids].sort().join('|')!==[...selected].sort().join('|');
 const invalid=chosen.some(o=>o.disabled)||chosen.length!==ids.length;
 const close=()=>{if(changed&&!window.confirm('放弃本次资源选择？'))return;onClose()};
 const dialog=useDialogKeyboard(true,close);
 const toggle=(id:string)=>setIds(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id]);
 return <div className="overlay resource-picker-overlay" onClick={close}>
  <div ref={dialog} className="modal resource-picker" role="dialog" aria-modal="true" aria-label={title} onClick={e=>e.stopPropagation()}>
   <header className="resource-picker-head"><span className="resource-picker-icon"><Icon size={21}/></span><div><h2>{title}</h2><p>选择要关联的{category}，确认后在能力配置页保存。</p></div><button className="resource-picker-close" aria-label="关闭选择" onClick={close}><X size={18}/></button></header>
   <div className="resource-picker-body">
    <section className="resource-picker-available"><div className="resource-picker-section-title"><h3>可选{category}</h3><span>{filtered.length} 项</span></div>
     <div className="resource-picker-filters"><label className="resource-picker-search"><Search size={16}/><input type="search" aria-label="搜索资源" placeholder={'搜索'+category+'名称或用途'} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></label>
      {sources.length>1&&<select aria-label="资源来源" value={source} onChange={e=>{setSource(e.target.value);setPage(1)}}><option value="">全部来源</option>{sources.map(s=><option key={s}>{s}</option>)}</select>}
     </div>
     <div className="resource-picker-list">{filtered.slice((current-1)*pageSize,current*pageSize).map(o=><label key={o.id} className={'resource-picker-option'+(ids.includes(o.id)?' is-selected':'')+(o.disabled?' is-disabled':'')}>
      <span className="resource-picker-option-icon"><Icon size={17}/></span><span className="resource-picker-option-copy"><span className="resource-picker-option-heading"><strong>{o.name}</strong>{o.source&&<small className="resource-picker-source">{o.source}</small>}</span>{o.description&&<span className="resource-picker-description">{o.description}</span>}{o.disabled&&<small>当前不可用</small>}</span>
      <input type="checkbox" checked={ids.includes(o.id)} disabled={o.disabled||o.locked} onChange={()=>toggle(o.id)}/>
     </label>)}
     {!filtered.length&&<div className="resource-picker-empty"><PackageOpen size={25}/><strong>{query||source?'没有匹配结果':'暂无可选'+category}</strong><span>{query||source?'请调整搜索或来源筛选。':'可在对应资源页面创建或等待平台开放。'}</span>{(query||source)&&<button type="button" onClick={()=>{setQuery('');setSource('');setPage(1)}}>清除筛选</button>}</div>}
     </div>
     {pages>1&&<div className="resource-picker-pages"><span>{current} / {pages}</span><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}
    </section>
    <div className="resource-picker-chosen"><div className="resource-picker-section-title"><h3>已选</h3><span className="resource-picker-count">{ids.length}</span></div>
     <div className="resource-picker-chosen-list">{chosen.map(o=><div className="resource-picker-chosen-row" key={o.id}><Check size={15}/><span>{o.name}{o.disabled&&<small>不可用，请移除</small>}</span><button disabled={o.locked} title={o.locked?'此项暂不可解除':undefined} aria-label={'移除 '+o.name} onClick={()=>toggle(o.id)}><X size={15}/></button></div>)}
      {ids.filter(id=>!options.some(o=>o.id===id)).map(id=><div className="resource-picker-chosen-row" key={id}><span>已失效的资源</span><button aria-label="移除失效资源" onClick={()=>toggle(id)}><X size={15}/></button></div>)}
      {!ids.length&&<div className="resource-picker-chosen-empty"><Check size={20}/><span>选择左侧资源后<br/>将在此显示</span></div>}
     </div>
     {chosen.some(o=>!o.locked)&&ids.length>1&&<button className="resource-picker-clear" onClick={()=>setIds(old=>old.filter(id=>options.some(o=>o.id===id&&o.locked)))}>清空可移除项</button>}
    </div>
   </div>
   <footer className="resource-picker-footer"><span>{invalid?'请移除已失效的资源。':'选择将在保存能力配置后生效。'}</span><div><button onClick={close}>取消</button><button className="primary" disabled={!changed||invalid} onClick={()=>onConfirm(ids)}>确认选择</button></div></footer>
  </div>
 </div>;
}
