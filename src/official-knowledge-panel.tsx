import {commitOfficial,readOfficialLibraries,readOfficialText} from './school-official.ts';
import {KnowledgeGraphButton} from './knowledge-graph-button';
import {readOfficialMatches} from './knowledge-reader';
import {reference} from './learning-summary';
import {readResource} from './resource-reader';
import {useRead} from './artifact-reader';
import {useEffect,useMemo,useRef,useState} from 'react';
import {BookOpen,RefreshCw,Plus,ShieldCheck,Search,FileText,Link2,Globe2,LockKeyhole,Pencil,Trash2} from 'lucide-react';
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
import {ModelTestResponse} from './model-test-response';
import './official-knowledge-workspace.css';
import './knowledge-panel.css';
import './teacher-knowledge-sources.css';
import {KnowledgeOperations} from './knowledge-operations';
import {useManagementLeaveGuard} from './use-management-leave-guard';
import type {ManagementLeaveGuard} from './use-management-leave-guard';

export function OfficialKnowledgePanel({commitGraph,store,user,setStore,notify,leaveGuard}:{commitGraph:(next:Store)=>void;store:Store;user:User;setStore:(s:Store)=>void;notify:(m:string)=>void;leaveGuard?:ManagementLeaveGuard}){
 const [tab,setTab]=useState('官方知识库'),[selected,setSelected]=useState(''),[query,setQuery]=useState(''),[draft,setDraft]=useState<{id?:string;name:string;intro:string;visibility:OfficialKnowledge['visibility'];enabled:boolean}|null>(null);
 const [entry,setEntry]=useState(false),[title,setTitle]=useState(''),[content,setContent]=useState(''),[file,setFile]=useState<File>(),[mode,setMode]=useState<'text'|'file'>('text'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[preview,setPreview]=useState<MaterialAsset>();
 const [previewText,setContentPreview]=useState<{key:string;title:string;content:string}>();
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
 const textKey=(e:OfficialKnowledgeEntry)=>JSON.stringify([me?.school,user.id,base?.id,base?.knowledgeModel?.revision,e.id,e.updatedAt]);
 const textPreview=previewText&&base?.entries.some(e=>textKey(e)===previewText.key)?previewText:undefined;
 useEffect(()=>{if(previewText&&!textPreview)setContentPreview(undefined)},[previewText,textPreview]);
 const test=useRead(useMemo(()=>base&&testQuery?(signal:AbortSignal)=>readOfficialMatches(store,[base.id],testQuery,user,signal):undefined,[base,testQuery,store,user]));
 const editingVersion=useRef('');
 const view=async(row:OfficialKnowledgeEntry,edit=false)=>{
  if(working.current)return;
  working.current=true;setBusy(true);setError('');
  try{
   const current=row.asset?row:me&&base?await readOfficialText(me,base.id,base.knowledgeModel?.revision,row.id,new AbortController().signal):await readResource(store,row);
   if(latest.current!==store)return;
   if(!edit){setContentPreview({key:textKey(row),title:current.title,content:current.content});return}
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
  {tab==='官方知识库'&&base&&<><button className="okw-back-link" onClick={()=>{setSelected('');setQuery('');setSearchTest('');setTestQuery('');setError('')}}>← 返回知识库列表</button><div className="okw-detail-layout"><section className="okw-detail-hero"><span className="okw-detail-icon"><BookOpen size={24}/></span><div className="okw-detail-copy"><div className="okw-detail-title-row"><h2>{base.name}</h2><span className={'official-status '+(base.enabled?'live':'')}>{base.enabled?'已启用':'已停用'}</span><span className="okw-visibility-pill">{base.visibility==='公开使用'?<Globe2 size={14}/>:<LockKeyhole size={14}/>} {base.visibility}</span></div><p>{base.intro||'官方知识库资料管理与检索配置'}</p><div className="okw-detail-meta"><span><FileText size={14}/>{base.entries.length} 份资料</span><span><Link2 size={14}/>{officialKnowledgeImpact(store,base.id).mountedOfficial+officialKnowledgeImpact(store,base.id).mountedPersonal} 个已挂载分身</span></div></div>{base.enabled&&<KnowledgeGraphButton leaveGuard={leaveGuard} commitGraph={async next=>{
   if(me){const updated=await commitOfficial(store,next);latest.current=updated;setStore(updated);return}
   commitGraph(next);latest.current=next;
  }} scope="management" store={store} user={user} baseId={base.id} onSource={id=>{const item=base.entries.find(e=>e.id===id&&e.enabled);if(item)void view(item)}}/>}<button className="okw-detail-edit" onClick={()=>edit(base)}><Pencil size={15}/>编辑信息</button></section><section className="okw-retrieval"><div className="okw-retrieval-heading"><span className="okw-retrieval-icon"><Search size={17}/></span><span className="okw-retrieval-copy"><b>测试知识检索</b><small>输入问题，查看此知识库会返回哪些资料片段</small></span></div><div className="okw-retrieval-body"><div className="okw-retrieval-input"><input aria-label="检索测试问题" placeholder="输入一个与知识库内容相关的问题" value={searchTest} onChange={e=>{setSearchTest(e.target.value);setTestQuery('')}}/><button className="primary" disabled={!searchTest.trim()} onClick={()=>setTestQuery(searchTest.trim())}><Search size={15}/>开始检索</button></div>{testQuery&&<div className="okw-retrieval-results"><div className="okw-retrieval-result-heading">“{testQuery}” 的检索结果</div>{test.error?<p role="alert">{test.error}<button onClick={test.retry}>重试</button></p>:test.loading?<p role="status">检索中…</p>:test.data?.map(h=><article key={h.entryId+h.label}><b>{h.label}</b><p>{h.text}</p></article>)}{test.data?.length===0&&<p className="muted">未命中启用资料。可以换一个更贴近资料原文的问法，或检查资料是否已启用。</p>}</div>}</div></section></div>
   <section className="table-wrap knowledge-table official-entry-table"><div className="course-list-toolbar"><h2>资料管理 <span>{filteredEntries.length}</span></h2><div className="course-filters"><input aria-label="搜索官方知识库资料" placeholder="搜索资料名称" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/><span className="official-index-control">{base.indexRebuiltAt&&<small>索引更新于 {new Date(base.indexRebuiltAt).toLocaleString('zh-CN')}</small>}<button type="button" className="official-rebuild-button" disabled={busy||!base.entries.length} title="重新整理已保存资料的检索分段，不修改原文。" onClick={()=>void repair(base.id)}><RefreshCw size={14}/>重建索引</button></span><button className="primary" onClick={add}><Plus size={16}/> 添加资料</button></div></div><div className="knowledge-table-scroll"><table><thead><tr><th>资料名称</th><th>类型</th><th>分段数</th><th>处理状态</th><th>启用</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{managementPageSlice(filteredEntries,page).map(e=><tr key={e.id}><td className="knowledge-title-cell">{e.title}</td><td>{e.asset?'文件':'文本'}<small className="muted knowledge-source">{e.asset?e.asset.kind.toUpperCase():'手工文本'}</small></td><td>{reference(e)?.sections??e.sections?.length??0}</td><td><span className={'knowledge-index-status '+((e.asset&&fileStates[e.asset.id]!=='ready')||e.indexLimited?'warning':'ready')}>{e.asset&&fileStates[e.asset.id]!=='ready'?(fileStates[e.asset.id]==='missing'?'原文缺失':'原文待检查'):e.indexLimited?'部分文本':'文本可检索'}</span></td><td><label className="official-entry-enabled"><input type="checkbox" disabled={busy} checked={e.enabled} onChange={()=>{if(confirmImpact(base.id,e.enabled?'停用资料':'启用资料'))commit(changeOfficialEntry(store,user,base.id,{type:'toggle',id:e.id}),'资料状态已更新')}}/> {e.enabled?'启用':'停用'}</label></td><td>{new Date(e.updatedAt).toLocaleString('zh-CN')}</td><td><div className="official-entry-actions"><button disabled={busy||!!e.asset&&fileStates[e.asset.id]!=='ready'} onClick={()=>e.asset?setPreview(e.asset):void view(e)}>查看</button><button disabled={busy} onClick={()=>void view(e,true)}>{e.asset?'替换文件':'编辑文本'}</button><button className="is-danger" disabled={busy} onClick={()=>removeEntry(e.id)}>删除</button></div></td></tr>)}</tbody></table></div></section>
   <ManagementPagination page={page} total={filteredEntries.length} onChange={setPage}/>
   {!filteredEntries.length&&<div className="official-empty">{base.entries.length?'暂无匹配资料，请调整搜索。':'暂无资料，请添加文本或文件。'}</div>}</>}
  {tab==='官方运维'&&<KnowledgeOperations store={store} onRepair={repair}/>}
  {error&&!draft&&!entry&&<p role="alert" className="official-error">{error}</p>}
  {(draft||entry)&&<div className="overlay" onClick={close}><div ref={dialog} className={'modal '+(entry?'knowledge-wide-modal teacher-knowledge-modal official-entry-modal':'official-dialog compact')} role="dialog" aria-modal="true" aria-label={entry?'添加资料':'知识库信息'} onClick={e=>e.stopPropagation()}>
   <div className={entry?'modal-head':'official-dialog-head'}><div><h2>{entry?(editId?'编辑资料':'添加资料'):draft?.id?'编辑知识库':'新建知识库'}</h2>{entry&&<p className="teacher-modal-subtitle">选择资料来源，整理到当前官方知识库。</p>}</div><button aria-label="关闭" onClick={close} disabled={busy}>×</button></div>
   {draft&&<div className="official-dialog-body"><label className="field">知识库名称<input disabled={busy} maxLength={80} value={draft.name} onChange={e=>{setError('');setDraft({...draft,name:e.target.value})}}/></label><label className="field">简介<textarea disabled={busy} maxLength={500} value={draft.intro} onChange={e=>{setError('');setDraft({...draft,intro:e.target.value})}}/></label>
    <label className="field">使用范围<select disabled={busy} value={draft.visibility} onChange={e=>setDraft({...draft,visibility:e.target.value as OfficialKnowledge['visibility']})}><option>公开使用</option><option>内部使用</option></select></label><p className="muted">公开使用允许挂载到公开分身。停用或改为内部使用会暂停依赖它的公开分身。</p>
    <label><input disabled={busy} type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/> 启用知识库</label></div>}
   {entry&&<div className="teacher-source-layout official-entry-layout"><nav className="teacher-knowledge-nav" aria-label="官方资料来源">{(['text','file'] as const).map(m=><div key={m}><button type="button" disabled={!!editId||busy} aria-pressed={mode===m} className={mode===m?'active':''} onClick={()=>{setMode(m);setError('')}}><span className="teacher-source-icon">{m==='text'?<Pencil size={18}/>:<FileText size={18}/>}</span><span><b>{m==='text'?'手动录入':'本地文件'}</b><small>{m==='text'?'编写官方知识条目':'上传教材与讲义'}</small></span></button></div>)}</nav><div className="teacher-source-content"><div className="teacher-source-heading"><span className="teacher-content-mark">{mode==='text'?<Pencil size={22}/>:<FileText size={22}/>}</span><div><h3>{mode==='text'?'手动录入':'本地文件'}</h3><p>{mode==='text'?'录入可复用的官方知识点、概念解释或问答。':'上传 PDF、DOCX、PPTX 或 XLSX，解析后加入当前官方知识库。'}</p></div></div>{mode==='text'?<><label className="field">资料标题<input disabled={busy} maxLength={200} value={title} onChange={e=>{setError('');setTitle(e.target.value)}}/></label><label className="field">正文<textarea disabled={busy} className="note-edit-content" rows={8} maxLength={100000} value={content} onChange={e=>{setError('');setContent(e.target.value)}}/></label><p className="muted">正文最多 10 万字；保存后自动分段并建立检索索引。</p></>:<><label className="knowledge-upload official-entry-upload"><span className="teacher-upload-icon" aria-hidden="true">↑</span><strong>{file?file.name:'选择文件或拖放到此处'}</strong><span className="teacher-upload-action">浏览本地文件</span><input type="file" aria-label="上传官方知识库资料" disabled={busy} accept=".pdf,.docx,.pptx,.xlsx" onChange={e=>{const f=e.target.files?.[0];setError('');if(f&&(!f.size||f.size>25*1024*1024)){setFile(undefined);e.target.value='';setError('请选择 25 MB 内的非空文件。')}else setFile(f)}}/><small>PDF、DOCX、PPTX、XLSX，单个文件不超过 25 MB。</small></label>{file&&<div className="knowledge-file-row"><span>{file.name} · {Math.ceil(file.size/1024)} KB</span><button type="button" disabled={busy} onClick={()=>setFile(undefined)}>移除</button></div>}</>}</div></div>}
   {error&&<p role="alert" className="official-error">{error}</p>}
   <div className={entry?'modal-actions':'official-dialog-foot'}>{entry&&<span className="teacher-selection-count" role="status">{mode==='text'?'手动录入':file?`已选择 ${file.name}`:'尚未选择文件'}</span>}<button disabled={busy} onClick={close}>取消</button><button className="primary" disabled={busy||!dirty||!!draft&&!draft.name.trim()||entry&&(mode==='text'?(!title.trim()||!content.trim()):!file)} onClick={async()=>{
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
 return <div className="overlay" onClick={onClose}><div ref={ref} className="modal knowledge-wide-modal official-text-preview" role="dialog" aria-modal="true" aria-label="资料预览" onClick={e=>e.stopPropagation()}><div className="modal-head"><div><h2>{value.title}</h2><p>官方知识库资料 · 文本预览</p></div><button aria-label="关闭资料预览" onClick={onClose}>×</button></div><div className="official-text-preview-body"><ModelTestResponse text={value.content} organize/></div><div className="modal-actions"><button className="primary" onClick={onClose}>关闭</button></div></div></div>
}
