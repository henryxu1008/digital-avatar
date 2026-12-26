import {useState} from 'react';
import {BookOpen,Library,Network,Pencil,Plus,Trash2} from 'lucide-react';
import type {LibraryFields,LibraryGraph,LibraryList,LibraryScope,LibrarySummary} from '../../shared/library-api';
import {libraryTransferSchema} from '../../shared/library-api';
import {parseModel,type KnowledgeModel} from '../../shared/knowledge-model';
import {Pagination} from './Learning';
import {displayTime} from './Forms';

export const visibilityLabel=(item:Pick<LibraryGraph,'enabled'|'visibility'|'scope'>)=>item.scope==='personal'?'仅自己可见':
 !item.enabled?'已停用':item.visibility==='public'?'校内公开':'内部使用';

export function LibraryCatalog({manager,scope,data,select,open,create}:{
 manager:boolean;scope:LibraryScope;data?:LibraryList;select:(scope:LibraryScope,page:number)=>void;
 open:(item:LibrarySummary,settings:boolean)=>void;create:()=>void;
}){
 const personal=scope==='personal';
 return <>
  <div className="kg-bar">
   {manager?<strong>官方知识库</strong>:<div className="kg-switch">
    <button aria-pressed={personal} onClick={()=>select('personal',1)}>个人知识库</button>
    <button aria-pressed={!personal} onClick={()=>select('official',1)}>官方知识库</button>
   </div>}
   {(manager||personal)&&<div className="kg-actions"><button className="primary" onClick={create}><Plus size={16}/>新建知识库</button></div>}
  </div>
  {!data?<div className="kg-empty" role="status">正在读取知识库…</div>:
   !data.total?<div className="kg-empty"><Library size={40}/>
    <h3>{personal?'暂无个人知识库':manager?'暂无官方知识库':'暂无公开的官方知识库'}</h3>
    <p>{personal||manager?'新建知识库后，可以添加资料、知识点和关系。':'管理员发布后，可在这里查看知识图谱。'}</p>
   </div>:<section className="kg-scroll kg-history kg-catalog">
    {data.items.map(item=><article className="kg-version" key={item.libraryId}>
     <BookOpen size={21}/>
     <div className="kg-summary">
      <strong>{item.name}</strong>{item.canEdit&&<b>{visibilityLabel(item)}</b>}
      {item.intro&&<p>{item.intro}</p>}
      <small>版本 {item.revision} · {item.entryCount} 份资料 · {item.entityCount} 个知识点 · {item.relationCount} 条关系 · {displayTime(item.updatedAt)}</small>
     </div>
     <div className="kg-actions">
      {item.canEdit&&<button aria-label={'编辑知识库 '+item.name} onClick={()=>open(item,true)}><Pencil size={15}/>编辑知识库</button>}
      <button className="kg-manage" aria-label={'查看图谱 '+item.name} onClick={()=>open(item,false)}><Network size={15}/>查看图谱</button>
     </div>
    </article>)}
    <Pagination data={data} change={page=>select(scope,page)}/>
   </section>}
 </>;
}

type Entry=LibraryFields['entries'][number];
export function LibraryForm({source,manager,disabled,dirty,save,back}:{
 source?:LibraryGraph;manager:boolean;disabled:boolean;dirty:()=>void;save:(fields:LibraryFields,imported?:KnowledgeModel)=>void;back:()=>void;
}){
 const [fields,setFields]=useState<LibraryFields>(()=>({
  name:source?.name??'',intro:source?.intro??'',visibility:source?.visibility??'internal',
  enabled:source?.enabled??true,entries:source?.entries??[],
 }));
 const {name,intro,enabled,visibility,entries}=fields;
 const [imported,setImported]=useState<KnowledgeModel>();
 const [issue,setIssue]=useState(''),[reading,setReading]=useState(false);
 function change(values:Partial<LibraryFields>){dirty();setFields({...fields,...values})}
 function edit(id:string,values:Partial<Entry>){change({entries:entries.map(e=>e.id===id?{...e,...values}:e)})}
 async function transfer(file:File){
  if(file.size>4*1024*1024){setIssue('图谱文件不能超过 4 MiB。');return}
  setReading(true);setIssue('');
  try{
   const {scope,entities,relations}=libraryTransferSchema.parse(JSON.parse(await file.text()));
   if(scope!==(manager?'official':'personal')){setIssue('请选择与当前知识库类型一致的图谱文件。');return}
   const model=parseModel({revision:0,entities,relations});
   setImported(model);change({visibility:'internal'});
  }catch{setIssue('图谱文件无效，请核对知识点、先修和依赖关系。')}
  finally{setReading(false)}
 }
 const complete=!issue&&!reading&&name.trim()&&entries.every(e=>e.title.trim()&&e.content.trim());
 return <form className="kg-library-form" onSubmit={event=>{event.preventDefault();if(complete&&!disabled)save(fields,imported)}}>
  <div className="kg-bar">
   <strong>{source?'编辑知识库':'新建知识库'}</strong>
   <div className="kg-actions">
    <button type="button" onClick={back}>取消</button>
    <button type="submit" className="primary" disabled={!complete||disabled}>保存知识库</button>
   </div>
  </div>
  <div className="kg-scroll">
   <fieldset disabled={disabled||reading}>
    <label>知识库名称<input required maxLength={80} value={name} onChange={e=>change({name:e.target.value})}/></label>
    <label>简介<textarea rows={2} maxLength={500} value={intro} onChange={e=>change({intro:e.target.value})}/></label>
    {manager&&<>
     <div className="kg-publish">
      <label>可见范围<select aria-label="可见范围" disabled={!!imported} value={visibility} onChange={e=>change({visibility:e.target.value==='public'?'public':'internal'})}>
       <option value="internal">内部使用</option><option value="public">校内公开</option>
      </select></label>
      <label><input type="checkbox" checked={enabled} onChange={e=>change({enabled:e.target.checked})}/>启用知识库</label>
     </div>
     <p>校内公开后，师生可查看图谱和启用的资料。停用资料会隐藏原文，已整理的知识点和关系仍会显示。</p>
    </>}
    {!source&&<details className="kg-import" open={imported||issue?true:undefined}>
     <summary>从本机导入图谱（可选）</summary>
     <p>选择同类型知识库导出的 JSON 文件。只导入知识点和关系，保存时才上传。{manager?'导入后请先核对图谱，再到编辑知识库中公开。':''}</p>
     {!imported&&!issue?<input type="file" accept=".json,application/json" aria-label="导入图谱"
      onChange={e=>{const file=e.target.files?.[0];if(file)void transfer(file)}}/>:
      <div className="kg-publish">
       {issue&&<span role="alert">{issue}</span>}
       {imported&&<span role="status">已导入 {imported.entities.length} 个知识点 · {imported.relations.length} 条关系</span>}
       <button type="button" onClick={()=>{setImported(undefined);setIssue('')}}>清除文件</button>
      </div>}
     {imported&&<p>{imported.entities.slice(0,8).map(entity=>entity.name).join(' · ')}{imported.entities.length>8?'…':''}</p>}
    </details>}
    {entries.map((entry,index)=><section className="kg-document" key={entry.id}>
     <div className="kg-publish">
      <strong>资料 {index+1}</strong>
      <label><input type="checkbox" checked={entry.enabled} onChange={e=>edit(entry.id,{enabled:e.target.checked})}/>启用资料</label>
      <button type="button" aria-label={'移除资料 '+(entry.title||index+1)} onClick={()=>{
       if(!entry.content&&!entry.title||window.confirm('从当前版本移除此资料？已保存的历史版本将保留。'))
        change({entries:entries.filter(e=>e.id!==entry.id)});
      }}><Trash2 size={16}/>移除</button>
     </div>
     <label>资料标题<input required maxLength={200} value={entry.title} onChange={e=>edit(entry.id,{title:e.target.value})}/></label>
     <label>资料正文<textarea required rows={4} maxLength={100000} value={entry.content} onChange={e=>edit(entry.id,{content:e.target.value})}/></label>
    </section>)}
    <button type="button" disabled={entries.length>=200} onClick={()=>{
     change({entries:[...entries,{id:crypto.randomUUID(),title:'',content:'',enabled:true}]});
    }}><Plus size={16}/>添加资料</button>
    <p>可以先保存空库，再进入图谱整理知识点。资料标题和正文节选会用于提取关键词。</p>
   </fieldset>
  </div>
 </form>;
}
