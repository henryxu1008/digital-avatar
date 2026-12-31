import type {ReactNode} from 'react';
import type {GraphVersions} from '../../shared/knowledge-api';
import {displayTime} from './Forms';
import {Pagination} from './Learning';

export function GraphHistory<Item extends GraphVersions['items'][number]>({versions,page,revision,back,history,preview,loading,detail}:{
 versions?:Omit<GraphVersions,'courseId'|'items'>&{items:Item[]};page:number;revision:number;back:()=>void;
 detail?:(item:Item)=>ReactNode;
 history:(page:number)=>void;preview:(revision:number)=>void;loading:ReactNode;
}){
 return <section className="kg-history">
  <div className="kg-bar"><h3>版本历史</h3><button onClick={back}>返回当前图谱</button></div>
  {versions&&versions.page===page?<div className="kg-scroll">
   {!versions.total&&<p>首次保存图谱后，可在这里预览和恢复历史版本。</p>}
   {versions.items.map(item=><div className="kg-version" key={item.revision}>
    <div><strong>版本 {item.revision}</strong>{item.revision===revision&&<b>当前版本</b>}
     {item.restoredFrom&&<small>从版本 {item.restoredFrom} 恢复</small>}
     {detail?.(item)}
     <p>{item.author} · {displayTime(item.createdAt)}</p>
     <small>{item.entityCount} 个知识点 · {item.relationCount} 条关系</small>
    </div>
    <button aria-label={'预览版本 '+item.revision} onClick={()=>preview(item.revision)}>预览</button>
   </div>)}
   <Pagination data={versions} change={history}/>
  </div>:loading}
 </section>;
}
