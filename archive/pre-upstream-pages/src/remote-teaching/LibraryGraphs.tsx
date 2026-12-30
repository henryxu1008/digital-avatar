import {useEffect,useMemo,useState} from 'react';
import {History,List,Settings2,Undo2} from 'lucide-react';
import {
 libraryGraphSchema,libraryListSchema,libraryPath,libraryVersionsSchema,libraryTag,
 type LibraryFields,type LibraryGraph,type LibraryList,type LibraryScope,type LibraryVersions,type SaveLibrary,
} from '../../shared/library-api';
import {validateRemoteGraph,type KnowledgeModel} from '../../shared/knowledge-model';
import type {Me} from '../../shared/teaching-api';
import {GraphWorkspace,useCompactGraph} from '../knowledge-graph-view';
import {KnowledgeEditor} from '../knowledge-editor';
import {libraryGraph} from '../knowledge-library-data';
import {graphFile} from '../library-transfer';
import {useManagementLeaveGuard} from '../use-management-leave-guard';
import {errorMessage,request,TeachingError} from './client';
import {GraphHistory} from './GraphHistory';
import {LibraryCatalog,LibraryForm,visibilityLabel} from './LibraryCatalog';
import {useLibraryWrite} from './use-library-write';
import './remote-graph.css';
import './library-graphs.css';

type Route={view:'catalog'|'create'}|{view:'graph'|'settings'|'edit';id:string}
 |{view:'history';id:string;page:number}|{view:'preview';id:string;revision:number;expected:number;page:number};
type Snapshot={latest:LibraryGraph;preview?:LibraryGraph;versions?:LibraryVersions};
const empty={nodes:[],edges:[]};
const denied=()=>new TeachingError(404,'知识库不存在或已不可访问。');

export default function LibraryGraphs({me,tick,close}:{me:Me;tick:number;close:()=>void}){
 const manager=!!me.knowledgeManager;
 const [scope,setScope]=useState<LibraryScope>(manager?'official':'personal');
 const [page,setPage]=useState(1),[route,navigate]=useState<Route>({view:'catalog'});
 const [catalog,setCatalog]=useState<LibraryList>(),[snapshot,setSnapshot]=useState<Snapshot>();
 const [error,setError]=useState(''),[reload,retry]=useState(0);
 const [dirty,setDirty]=useState(false),[paths,setPaths]=useState(false),[saved,setSaved]=useState(false);
 const [source,setSource]=useState<LibraryGraph>(),[documentId,read]=useState<string>();
 const [draft,setDraft]=useState<KnowledgeModel>();
 const compact=useCompactGraph();
 const latest=snapshot?.latest,preview=snapshot?.preview;
 const shown=source??preview??latest;
 const graph=useMemo(()=>shown?libraryGraph({id:shown.libraryId,name:shown.name,intro:shown.intro,
  entries:shown.entries.filter(e=>e.enabled)},shown.model):empty,[shown]);
 const stale=!!latest&&(!!source&&latest.model.revision!==source.model.revision||
  route.view==='preview'&&route.expected!==latest.model.revision);
 const document=shown?.entries.find(e=>e.enabled&&e.id===documentId);
 function reset(next:Route){
  setSource(undefined);setDraft(undefined);setDirty(false);setSaved(false);setError('');read(undefined);
  setSnapshot(undefined);setCatalog(undefined);setPaths(false);navigate(next);
 }
 function revoked(){
  reset({view:'catalog'});setError('知识库已不可访问，请核对当前身份和授权。');
 }
 const write=useLibraryWrite(me,receipt=>{
  reset({view:'graph',id:receipt.libraryId});setSaved(true);setPaths(route.view==='edit'||route.view==='preview');
 },revoked);
 const discard=()=>!write.busy&&(!(dirty||draft||write.pending)||window.confirm(write.pending?
  '上次保存结果未确认。离开后请先核对服务端版本，确认离开？':'放弃尚未保存的修改？'));
 useManagementLeaveGuard(dirty||!!draft||write.locked,undefined,{busy:write.busy,notify:()=>{}});
 function go(next:Route){
  if(write.locked||!discard())return;
  write.clear();reset(next);
 }
 function list(next=scope,n=page){
  setScope(next);setPage(n);go({view:'catalog'});
 }
 useEffect(()=>{
  if(write.busy||route.view==='create')return;
  const controller=new AbortController(),signal=controller.signal;
  async function load(){
   if(!('id' in route)){
    const data=await request(libraryPath+'?scope='+scope+'&page='+page+'&pageSize=12',libraryListSchema,me,signal);
    if(signal.aborted)return;
    if(data.items.some(item=>item.scope!==scope||item.canEdit!==(manager||scope==='personal')))throw denied();
    setCatalog(data);
    return;
   }
   const path=libraryPath+'/'+route.id;
   const previous=snapshot?.latest;
   const latest=await request(path,libraryGraphSchema,me,signal,undefined,
    previous?.libraryId===route.id?{tag:libraryTag(previous),data:previous}:undefined);
   if(signal.aborted)return;
   if(latest===previous){
    setError('');
    return;
   }
   if(latest.libraryId!==route.id||latest.scope!==scope||latest.canEdit!==(manager||scope==='personal')||
     !latest.canEdit&&(!latest.enabled||latest.visibility!=='public'||route.view!=='graph'))throw denied();
   const next:Snapshot={latest};
   if(route.view==='history'){
    next.versions=await request(path+'/versions?page='+route.page+'&pageSize=12',libraryVersionsSchema,me,signal);
    if(next.versions.libraryId!==route.id)throw denied();
   }else if(route.view==='preview'){
    next.preview=await request(path+'/versions/'+route.revision,libraryGraphSchema,me,signal);
    if(next.preview.libraryId!==route.id||next.preview.scope!==scope||next.preview.model.revision!==route.revision)throw denied();
   }
   if(signal.aborted)return;
   // Never rebase an open form onto a newer revision during a background poll.
   if(route.view==='settings'||route.view==='edit')setSource(original=>original??latest);
   setSnapshot(next);setError('');
  }
  void load().catch(e=>{
   if(signal.aborted)return;
   if(e instanceof TeachingError&&[401,403,404].includes(e.status)){
    if('id' in route){revoked();return}
    setCatalog(undefined);
   }
   setError(errorMessage(e));
  });
  return ()=>controller.abort();
 },[me,tick,reload,route,scope,page,manager,write.busy]);

 function save(fields:LibraryFields,model?:KnowledgeModel){
  if(stale||write.locked)return;
  if(manager&&fields.enabled&&fields.visibility==='public'&&
   !window.confirm('本校师生将可查看全部知识点、关系和已启用资料，确认公开此版本？'))return;
  const {name,intro,enabled,visibility,entries}=fields;
  const body:SaveLibrary={scope,name,intro,enabled,visibility,entries,expectedRevision:source?.model.revision??0,
   entities:model?.entities.map(({id,name,description,keyword})=>({id,name,description,keyword}))??[],relations:model?.relations??[]};
  if(source)write.send({kind:'save',libraryId:source.libraryId,body});
  else if(route.view==='create')write.send({kind:'create',body});
 }
 function restore(){
  if(route.view!=='preview'||stale||!preview||!latest?.canEdit||write.locked)return;
  if(!window.confirm('将版本 '+route.revision+' 的库信息、资料和图谱一起恢复为新版本？'+
   (manager?'恢复后将转为内部使用，需重新确认公开。':'历史版本将保留。')))return;
  write.send({kind:'restore',libraryId:route.id,body:{revision:route.revision,expectedRevision:route.expected}});
 }
 const history=(page=1)=>{if(latest?.canEdit)go({view:'history',id:latest.libraryId,page})};
 const current=()=>{if(latest)go({view:'graph',id:latest.libraryId})};
 const actions=<div className="kg-actions">
  {route.view==='preview'?<>
   <button disabled={write.locked} onClick={()=>history(route.page)}>返回版本历史</button>
   {latest?.canEdit&&preview?.model.revision!==latest.model.revision&&<button className="kg-manage"
    onClick={restore} disabled={write.locked||stale}><Undo2 size={15}/>恢复此版本</button>}
  </>:<>
   <button onClick={()=>list()}><List size={15}/>知识库列表</button>
   {latest?.canEdit&&<>
    <button onClick={()=>history()}><History size={15}/>版本历史</button>
    <button className="kg-manage" onClick={()=>{go({view:'edit',id:latest.libraryId});setSource(latest);setSnapshot({latest})}}>
     <Settings2 size={16}/>管理图谱
    </button>
   </>}
  </>}
 </div>;
 const banner=error||write.issue||write.locked||stale?<div className="kg-info" role="alert">
  {error&&<><span>{error}</span><button onClick={()=>{setError('');retry(n=>n+1)}}>重新加载</button></>}
  {stale&&<span>知识库已更新。旧稿无法覆盖新版本，请返回核对后再编辑。</span>}
  {stale&&draft&&<a download={'graph-v'+draft.revision+'.json'}
   href={'data:application/json;charset=utf-8,'+encodeURIComponent(graphFile(scope,draft))}>下载图谱草稿</a>}
  {write.issue&&<span>{write.issue}</span>}
  {write.busy?<span>正在保存…</span>:write.pending&&<>
   <button onClick={()=>write.check()}>核对回执</button>
   <button onClick={()=>write.check(true)}>按原内容重试</button>
  </>}
 </div>:null;
 const loading=<div className="kg-empty" role="status">{error?'暂时无法读取知识库':'正在读取知识库…'}</div>;
 const heading=route.view==='catalog'||route.view==='create'||route.view==='settings'?(manager?'知识库治理':'知识库'):'知识图谱';
 const title=shown?shown.name+' · '+visibilityLabel(shown)+(preview?' · 预览版本 ':' · 版本 ')+shown.model.revision:
  manager?'管理本校官方知识库及发布范围':scope==='personal'?'个人知识库仅自己可见，保存后可跨设备查看。':'查看本校已公开的资料与知识图谱';
 return <GraphWorkspace graph={graph} course={false} remote compact={compact} paths={paths} setPaths={setPaths}
  heading={heading} title={title} actions={actions} banner={banner} saved={saved}
  onClose={()=>{if(discard())close()}} onSource={read}>
  {route.view==='catalog'?<LibraryCatalog manager={manager} scope={scope} data={catalog} select={list}
    open={(item,settings)=>go({view:settings?'settings':'graph',id:item.libraryId})} create={()=>go({view:'create'})}/>:
   route.view==='create'||route.view==='settings'&&source?<LibraryForm source={source} manager={manager}
    disabled={stale||write.locked} dirty={()=>setDirty(true)} save={(fields,imported)=>save(fields,source?.model??imported)} back={()=>list()}/>:
   !latest?loading:route.view==='history'?<GraphHistory versions={snapshot.versions} page={route.page}
    detail={item=><span className="kg-version-detail">{item.name} · {visibilityLabel({...item,scope})} · {item.entryCount} 份资料</span>}
    revision={latest.model.revision} back={current} history={history} loading={loading} preview={revision=>{
     go({view:'preview',id:latest.libraryId,page:route.page,revision,expected:latest.model.revision});setPaths(true);
    }}/>:
   route.view==='edit'&&source?<KnowledgeEditor original={source.model} graph={graph} validate={validateRemoteGraph}
    compact={compact} scope={manager?'management':'personal'} onDraft={setDraft} onDirty={setDirty}
    onFinish={model=>model?save(source,model):current()} disabled={stale||write.locked}/>:
   document?<><div className="kg-bar"><strong>资料原文</strong><button onClick={()=>read(undefined)}>返回图谱</button></div>
    <article className="kg-scroll kg-document-view"><h3>{document.title}</h3><p>{document.content}</p></article></>:null}
 </GraphWorkspace>;
}
