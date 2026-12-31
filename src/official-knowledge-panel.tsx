import {commitOfficial,readOfficialLibraries} from './school-official.ts';
import {KnowledgeGraphButton} from './knowledge-graph-button';
import {readOfficialMatches} from './knowledge-reader';
import {reference} from './learning-summary';
import {readResource} from './resource-reader';
import {useRead} from './artifact-reader';
import {useEffect,useMemo,useRef,useState} from 'react';
import {BookOpen,Database,Plus,ShieldCheck,Search,FileText,Link2,Globe2,LockKeyhole,Pencil,Trash2} from 'lucide-react';
import type {Course,Store,User} from './identity';
import {saveOfficialKnowledge,changeOfficialEntry,removeOfficialKnowledge,officialKnowledgeImpact} from './official-knowledge';
import type {OfficialKnowledge,OfficialKnowledgeEntry} from './official-knowledge';
import {splitKnowledgeSections} from './personal-knowledge';
import {prepareCourseFile,loadCourseFile,discardCourseFile,releaseCourseFile,checkCourseFiles} from './course-files';
import {CourseDocumentPreview} from './course-document-ui';
import type {MaterialAsset} from './course-file-meta';
import {persistResourceEdit,persistPrivateTurn} from './local-persistence';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {canManageAdminPage} from './admin-roles';
import {ManagementPagination,managementPageSlice} from './management-pagination';
import './official-management.css';
import './official-knowledge-workspace.css';
import {KnowledgeOperations} from './knowledge-operations';
import {useManagementLeaveGuard} from './use-management-leave-guard';
import type {ManagementLeaveGuard} from './use-management-leave-guard';

export function OfficialKnowledgePanel({commitGraph,store,user,setStore,notify,leaveGuard}:{commitGraph:(next:Store)=>void;store:Store;user:User;setStore:(s:Store)=>void;notify:(m:string)=>void;leaveGuard?:ManagementLeaveGuard}){
 const [tab,setTab]=useState('官方知识库'),[selected,setSelected]=useState(''),[query,setQuery]=useState(''),[draft,setDraft]=useState<{id?:string;name:string;intro:string;visibility:OfficialKnowledge['visibility'];enabled:boolean}|null>(null);
 const [entry,setEntry]=useState(false),[title,setTitle]=useState(''),[content,setContent]=useState(''),[file,setFile]=useState<File>(),[mode,setMode]=useState<'text'|'file'>('text'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[preview,setPreview]=useState<MaterialAsset>();
 const [textPreview,setContentPreview]=useState<{title:string;content:string}>();
 const [editId,setEditId]=useState(''),[searchTest,setSearchTest]=useState(''),[testQuery,setTestQuery]=useState('');
 const baseline=useRef(''),working=useRef(false);
 const [page,setPage]=useState(0);
 const latest=useRef(store);latest.current=store;
 const me=store.school;
 useEffect(()=>{
  if(!me||store.officialKnowledge)return;
  const ac=new AbortController();
  const read=()=>readOfficialLibraries(me,ac.signal).then(officialKnowledge=>{
   if(!ac.signal.aborted&&latest.current.school===me)setStore({...latest.current,officialKnowledge});
  }).catch(e=>{if(!ac.signal.aborted)notify(e instanceof Error?e.message:'官方资料暂时无法读取。')});
  void read();
  window.addEventListener('online',read);
  return ()=>{ac.abort();window.removeEventListener('online',read)};
 },[me,store.officialKnowledge]);
 const bases=store.officialKnowledge||[],base=bases.find(k=>k.id===selected);
 const test=useRead(useMemo(()=>base&&testQuery?(signal:AbortSignal)=>readOfficialMatches(store,[base.id],testQuery,user,signal):undefined,[base,testQuery,store,user]));
 const editingVersion=useRef('');
 const view=async(row:OfficialKnowledgeEntry,edit=false)=>{
  if(working.current)return;
  working.current=true;setBusy(true);setError('');
  try{
   const current=row.asset?row:await readResource(store,row);
   if(latest.current!==store)return;
   if(!edit){setContentPreview({title:current.title,content:current.content});return}
   const mode=row.asset?'file':'text';
   baseline.current=JSON.stringify({title:row.title,content:current.content,mode,editId:row.id});
   editingVersion.current=row.updatedAt;
   setEditId(row.id);setTitle(row.title);setContent(current.content);setFile(undefined);setMode(mode);setEntry(true);
  }catch(e){setError(e instanceof Error?e.message:'保存失败')}finally{working.current=false;setBusy(false)}
 };
 const repair=async(id:string)=>{
  const library=bases.find(b=>b.id===id);
  if(!library||working.current)return false;
  working.current=true;setBusy(true);setError('');
  try{
   if(me){
    const next={...store,officialKnowledge:bases.map(k=>k===library?{...k}:k)};
    const rebuilt=await commitOfficial(store,next,undefined,true);
    latest.current=rebuilt;setStore(rebuilt);notify('索引已重建');return true;
   }
   let current=store;
   for(let i=0;i<library.entries.length;i+=4){
    const active=current.officialKnowledge?.find(b=>b.id===id);
    if(!active||active.updatedAt!==library.updatedAt||active.entries.length!==library.entries.length)return false;
    const chunk=active.entries.slice(i,i+4);
    if(chunk.some((e,j)=>e.id!==library.entries[i+j].id||e.updatedAt!==library.entries[i+j].updatedAt))return false;
    const batch=await Promise.all(chunk.map(e=>readResource(current,e)));
    const next=changeOfficialEntry(current,user,id,{type:'repair',batch,more:i+4<library.entries.length});
    if(next===current)return false;
    current=await persistPrivateTurn(next,current);
    latest.current=current;setStore(current);
   }
   notify('索引已重建');return true;
  }catch(e){setError(e instanceof Error?e.message:'保存失败');return false}
  finally{working.current=false;setBusy(false)}
 };
 const [fileStates,setFileStates]=useState<Record<string,string>>({});
 const assetKey=JSON.stringify(base?.entries.flatMap(e=>e.asset?[e.asset]:[])||[]);
 useEffect(()=>{let live=true;const assets:MaterialAsset[]=JSON.parse(assetKey);if(assets.length)void checkCourseFiles(assets).then(result=>{if(live)setFileStates(result)}).catch(()=>{if(live)setFileStates({})});else setFileStates({});return()=>{live=false}},[assetKey]);
 const dirty=draft?JSON.stringify(draft)!==baseline.current:entry?JSON.stringify({title,content,mode,editId})!==baseline.current||!!file:false;
 useManagementLeaveGuard(dirty||busy,leaveGuard,{busy,notify});
 const close=()=>{if(working.current)return;if(dirty&&!window.confirm('放弃当前未保存的修改？'))return;setDraft(null);setEntry(false);setError('')};
 const dialog=useDialogKeyboard(!!draft||entry,close);
 const commit=async(next:Store,message:string)=>{
  if(working.current)return false;
  if(next===store){setError('操作未完成，请检查名称是否重复、资料内容和权限。');return false}
  working.current=true;setBusy(true);
  try{
   const compact=me?await commitOfficial(store,next):await persistResourceEdit(next,store);
   latest.current=compact;setStore(compact);notify(message);setError('');return true;
  }catch(e){setError(e instanceof Error?e.message:'保存失败');notify('保存失败');return false}
  finally{working.current=false;setBusy(false)}
 };
 const edit=(k?:OfficialKnowledge)=>{const value=k?{id:k.id,name:k.name,intro:k.intro,visibility:k.visibility,enabled:k.enabled}:{name:'',intro:'',visibility:'公开使用' as const,enabled:true};baseline.current=JSON.stringify(value);setError('');setDraft(value)};
 const add=()=>{baseline.current=JSON.stringify({title:'',content:'',mode:'text',editId:''});setEditId('');setTitle('');setContent('');setFile(undefined);setMode('text');setError('');setEntry(true)};
 const confirmImpact=(id:string,action:string,force=false)=>{
  const impact=officialKnowledgeImpact(latest.current,id);
  if(!force&&!impact.publishedOfficial&&!impact.publishedPersonal)return true;
  const affected=impact.publishedOfficial||impact.publishedPersonal?' 当前关联 '+impact.publishedOfficial+' 个已发布官方分身、'+impact.publishedPersonal+' 个已发布师生商品。官方分身使用最新资料，已变更的授权资料需要师生重新确认。':'';
  return window.confirm(action+'。'+affected+' 确认继续？');
 };
 const addEntry=async()=>{
  if(!base||working.current)return;
  if(mode==='text'&&(!title.trim()||!content.trim())||mode==='file'&&!file){setError('请填写标题和正文，或选择文件。');return}
  if(!confirmImpact(base.id,editId?'更新资料':'添加资料'))return;
  working.current=true;setBusy(true);let asset:MaterialAsset|undefined;
  try{
   let sections=splitKnowledgeSections([{label:'正文',text:content}]),indexLimited=false;
   if(mode==='file'){const previous=base.entries.find(e=>e.id===editId)?.asset;if(previous&&!file!.name.toLowerCase().endsWith('.'+previous.kind))throw new Error('替换文件须与原文件格式一致。');asset=await prepareCourseFile(file!);const data=await loadCourseFile(asset);sections=data.sections;indexLimited=!!data.indexLimited;if(!sections.some(s=>s.text.trim()))throw new Error('文件没有可检索的文字。扫描件请先进行文字识别，再上传。')}
   const current=latest.current;
   if(editId&&current.officialKnowledge?.find(b=>b.id===base.id)?.entries.find(e=>e.id===editId)?.updatedAt!==editingVersion.current)throw Error('资料已变更、重复或无法编辑，请关闭后重新打开核对。');
   const next=changeOfficialEntry(current,user,base.id,editId&&asset?{type:'replace',id:editId,sections,asset,indexLimited}:editId?{type:'edit',id:editId,title,content}:{type:'add',title:mode==='file'?file!.name:title,sections,asset,indexLimited});
   if(next===current)throw new Error('资料未保存，请检查文件是否可解析、正文是否超过 10 万字或名称是否重复。');
   const staged=asset;asset=undefined;
   try{
    const compact=me?await commitOfficial(current,next,file):await persistPrivateTurn(next,current);
    latest.current=compact;setStore(compact);notify(editId?'资料已更新':'资料已添加');
   }finally{if(staged){if(me)await discardCourseFile(staged).catch(()=>{});else releaseCourseFile(staged)}}
   setEntry(false);setContent('');setFile(undefined);if(indexLimited)notify('资料已保存。文件较长，仅部分内容可检索。');
  }catch(e){if(asset)await discardCourseFile(asset).catch(()=>{});setError(e instanceof Error?e.message:'资料处理失败')}finally{working.current=false;setBusy(false)}
 };
 const removeBase=async(k:OfficialKnowledge)=>{if(!window.confirm('删除此官方知识库及其资料？已挂载的知识库须先解除关联。'))return;if(await commit(removeOfficialKnowledge(store,user,k.id),'知识库已删除'))setSelected('')};
 const removeEntry=async(id:string)=>{if(!base||!confirmImpact(base.id,'删除资料后无法恢复',true))return;await commit(changeOfficialEntry(store,user,base.id,{type:'remove',id}),'资料已删除')};
 if(!canManageAdminPage(store,user,'知识库治理'))return <p>当前账号无知识库管理权限。</p>;

 const filteredBases=bases.filter(k=>k.name.toLowerCase().includes(query.trim().toLowerCase()));
 const filteredEntries=(base?.entries||[]).filter(e=>e.title.toLowerCase().includes(query.trim().toLowerCase()));

 return <section className="official-panel official-knowledge-workspace">
  <div className="okw-page-head"><div className="okw-page-icon"><BookOpen size={24}/></div><div><h1>知识库管理</h1><p>维护官方知识资料，查看授权范围内的知识库状态。</p></div></div>
  <div className="official-tabs okw-tabs" aria-label="知识库管理分区">{['官方知识库','官方运维'].map(t=><button key={t} className={tab===t?'active':''} aria-pressed={tab===t} onClick={()=>{setTab(t);setPage(0);setSelected('');setQuery('');setError('')}}>{t==='官方知识库'?<BookOpen size={16}/>:<ShieldCheck size={16}/>} {t}</button>)}</div>
  {tab==='官方知识库'&&!base&&<><div className="official-toolbar okw-section-head"><div><h2>官方知识库</h2><p>创建可供官方分身挂载的知识库。</p></div><button className="primary" onClick={()=>edit()}><Plus size={16}/> 新建知识库</button></div>
   <div className="official-filters okw-filters"><label className="okw-search"><Search size={17}/><input type="search" aria-label="搜索官方知识库" placeholder="搜索知识库名称" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label><small>共 {filteredBases.length} 个知识库</small></div>
   <div className="official-grid okw-grid">{managementPageSlice(filteredBases,page).map(k=>{
    const impact=officialKnowledgeImpact(store,k.id);
    return <article className="official-card okw-card" key={k.id}>
     <div className="okw-card-heading"><span className="official-icon"><BookOpen size={21}/></span><span className={'official-status '+(k.enabled?'live':'')}>{k.enabled?'已启用':'已停用'}</span></div>
     <div className="okw-card-copy"><h3 title={k.name}>{k.name}</h3><p>{k.intro||'暂无简介'}</p></div>
     <div className="okw-metrics"><span title="使用范围">{k.visibility==='公开使用'?<Globe2 size={15}/>:<LockKeyhole size={15}/>} {k.visibility}</span><span title="资料数量"><FileText size={15}/> {k.entries.length} 份资料</span><span title="挂载分身数量"><Link2 size={15}/> {impact.mountedOfficial+impact.mountedPersonal} 个分身</span></div>
     <div className="official-actions okw-card-actions"><button className="okw-view" onClick={()=>{setSelected(k.id);setQuery('');setPage(0)}}>查看资料</button><button onClick={()=>edit(k)}><Pencil size={14}/> 编辑</button><button className="okw-delete" disabled={busy||!impact.canDelete} title={!impact.canDelete?'请先解除分身关联':'删除知识库及全部资料'} onClick={()=>removeBase(k)}><Trash2 size={14}/> 删除</button></div>
    </article>})}</div>
   <ManagementPagination page={page} total={filteredBases.length} onChange={setPage}/>
   {!filteredBases.length&&<div className="official-empty"><BookOpen size={28}/><b>{bases.length?'暂无匹配的官方知识库':'还没有官方知识库'}</b><span>{bases.length?'调整搜索条件后重试。上方可清除搜索内容。':'新建知识库后添加资料。'}</span></div>}</>}
  {tab==='官方知识库'&&base&&<><div className="official-toolbar"><div><button onClick={()=>{setSelected('');setQuery('');setSearchTest('');setTestQuery('');setError('')}}>← 返回知识库</button><h2>{base.name}</h2><p>{base.intro} · {base.visibility} · {base.enabled?'已启用':'已停用'}</p></div><div className="official-actions">{base.enabled&&<KnowledgeGraphButton leaveGuard={leaveGuard} commitGraph={async next=>{
   if(me){const updated=await commitOfficial(store,next);latest.current=updated;setStore(updated);return}
   commitGraph(next);latest.current=next;
  }} scope="management" store={store} user={user} baseId={base.id} onSource={id=>{const item=base.entries.find(e=>e.id===id&&e.enabled);if(item)void view(item)}}/>}<button onClick={()=>edit(base)}>编辑信息</button><button className="primary" onClick={add}><Plus size={16}/> 添加资料</button></div></div>
   <details className="official-retrieval"><summary>测试知识检索</summary><div className="official-filters"><input aria-label="检索测试问题" placeholder="输入问题或关键词" value={searchTest} onChange={e=>{setSearchTest(e.target.value);setTestQuery('')}}/><button disabled={!searchTest.trim()} onClick={()=>setTestQuery(searchTest.trim())}>检索</button></div>{testQuery&&<div>{test.error?<p role="alert">{test.error}<button onClick={test.retry}>重试</button></p>:test.loading?<p role="status">加载中…</p>:test.data?.map(h=><p key={h.entryId+h.label}><b>{h.label}</b><br/>{h.text}</p>)}{test.data?.length===0&&<p className="muted">未命中启用资料。</p>}</div>}</details>
   <div className="official-filters"><input aria-label="搜索资料" placeholder="搜索资料名称" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/><button disabled={!base.entries.length} title="重建文本索引并保留资料版本" onClick={()=>void repair(base.id)}>重建索引</button>{base.indexRebuiltAt&&<small>上次重建 {new Date(base.indexRebuiltAt).toLocaleString()}</small>}</div>
   <div className="official-grid">{managementPageSlice(filteredEntries,page).map(e=><article className="official-card" key={e.id}><div className="official-card-top"><span className="official-icon"><Database size={20}/></span><span className={'official-status '+(e.enabled?'live':'')}>{e.enabled?'已启用':'已停用'}</span></div><h3>{e.title}</h3><p>{e.asset&&fileStates[e.asset.id]!=='ready'?(fileStates[e.asset.id]==='missing'?'原文缺失 · ':'原文待检查 · '):''}{e.indexLimited?'部分内容可检索 · ':''}{reference(e)?.sections??e.sections?.length??0} 个文本片段 · {new Date(e.updatedAt).toLocaleDateString()}</p><div className="official-actions"><button onClick={()=>void view(e,true)}>{e.asset?'替换文件':'编辑文本'}</button><button disabled={!!e.asset&&fileStates[e.asset.id]!=='ready'} onClick={()=>e.asset?setPreview(e.asset):void view(e)}>预览</button><button disabled={busy} onClick={async()=>{if(confirmImpact(base.id,e.enabled?'停用资料':'启用资料'))await commit(changeOfficialEntry(store,user,base.id,{type:'toggle',id:e.id}),'资料状态已更新')}}>{e.enabled?'停用':'启用'}</button><button disabled={busy} onClick={()=>removeEntry(e.id)}>删除</button></div></article>)}</div>
   <ManagementPagination page={page} total={filteredEntries.length} onChange={setPage}/>
   {!filteredEntries.length&&<div className="official-empty">{base.entries.length?'暂无匹配资料，请调整搜索。':'暂无资料，请添加文本或文件。'}</div>}</>}
  {tab==='官方运维'&&<KnowledgeOperations store={store} onRepair={repair}/>}
  {error&&!draft&&!entry&&<p role="alert" className="official-error">{error}</p>}
  {(draft||entry)&&<div className="overlay" onClick={close}><div ref={dialog} className="modal official-dialog compact" role="dialog" aria-modal="true" aria-label={entry?'添加资料':'知识库信息'} onClick={e=>e.stopPropagation()}>
   <div className="official-dialog-head"><h2>{entry?(editId?'编辑资料':'添加资料'):draft?.id?'编辑知识库':'新建知识库'}</h2><button aria-label="关闭" onClick={close} disabled={busy}>×</button></div>
   <div className="official-dialog-body">
   {draft&&<><label className="field">知识库名称<input disabled={busy} maxLength={80} value={draft.name} onChange={e=>{setError('');setDraft({...draft,name:e.target.value})}}/></label><label className="field">简介<textarea disabled={busy} maxLength={500} value={draft.intro} onChange={e=>{setError('');setDraft({...draft,intro:e.target.value})}}/></label>
    <label className="field">使用范围<select disabled={busy} value={draft.visibility} onChange={e=>setDraft({...draft,visibility:e.target.value as OfficialKnowledge['visibility']})}><option>公开使用</option><option>内部使用</option></select></label><p className="muted">公开使用允许挂载到公开分身。停用或改为内部使用会暂停依赖它的公开分身。</p>
    <label><input disabled={busy} type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/> 启用知识库</label></>}
   {entry&&<>{!editId&&<div className="official-tabs">{(['text','file'] as const).map(m=><button key={m} className={mode===m?'active':''} onClick={()=>setMode(m)}>{m==='text'?'手动录入':'上传文件'}</button>)}</div>}
    {mode==='text'?<><label className="field">资料标题<input maxLength={200} value={title} onChange={e=>{setError('');setTitle(e.target.value)}}/></label><label className="field">正文<textarea rows={8} maxLength={100000} value={content} onChange={e=>{setError('');setContent(e.target.value)}}/></label></>:<label className="field">PDF、DOCX、PPTX、XLSX（25 MB 内）<input type="file" accept=".pdf,.docx,.pptx,.xlsx" onChange={e=>{const f=e.target.files?.[0];setError('');if(f&&(!f.size||f.size>25*1024*1024)){setFile(undefined);e.target.value='';setError('请选择 25 MB 内的非空文件。')}else setFile(f)}}/></label>}</>}
   {error&&<p role="alert" className="official-error">{error}</p>}</div>
   <div className="official-dialog-foot"><button disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy||!dirty||!!draft&&!draft.name.trim()||entry&&(mode==='text'?(!title.trim()||!content.trim()):!file)} onClick={async()=>{
    if(!draft)return addEntry();
    if(draft.id&&!confirmImpact(draft.id,'更新知识库信息'))return;
    if(await commit(saveOfficialKnowledge(store,user,draft),'知识库已保存'))setDraft(null);
   }}>{busy?'处理中…':entry?(editId?'保存资料':'添加资料'):draft?.id?'保存修改':'保存'}</button></div>
  </div></div>}
  {preview&&<CourseDocumentPreview course={{name:'官方知识库',materials:[preview.originalName],materialAssets:{[preview.originalName]:preview}} as Course} name={preview.originalName} onClose={()=>setPreview(undefined)} fitToWidth/>}
  {textPreview&&<TextPreview value={textPreview} onClose={()=>setContentPreview(undefined)}/>}
 </section>;
}
function TextPreview({value,onClose}:{value:{title:string;content:string};onClose:()=>void}){
 const ref=useDialogKeyboard(true,onClose);
 return <div className="overlay" onClick={onClose}><div ref={ref} className="modal official-dialog compact" role="dialog" aria-modal="true" aria-label="资料预览" onClick={e=>e.stopPropagation()}><div className="official-dialog-head"><h2>{value.title}</h2><button onClick={onClose}>关闭</button></div><div className="official-dialog-body"><pre className="official-answer">{value.content}</pre></div></div></div>
}
