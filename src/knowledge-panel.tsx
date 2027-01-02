import {formatMessage} from './i18n';
import {knowledgeFileKey as fileKey,knowledgeFileHash,mergeKnowledgeFiles} from './knowledge-file-dedupe';
import {SchoolLibraryFragments} from './school-library-fragments.tsx';
import {rankedLibraryEntries} from './school-knowledge-results.ts';
import {checkPdfTextLayer,type PdfTextCoverage} from './knowledge-ocr.ts';
import {commitPrivate,searchSchoolLibrarySources} from './school-private-save.ts';
import {directoryState} from './directory-state';
import {readOperations} from './operations-query';
import {useHistoryRead} from './history-list';
import {promisifyRequest as read} from 'idb-keyval';
import {productIndex,productRange} from './product-index';
import {KnowledgeGraphButton} from './knowledge-graph-button';
import {useKnowledgeBody} from './use-knowledge';
import {matchingSegment,searchEntries} from './knowledge-reader';
import {loadNoteBody,runWithNotes,useNoteBody} from './note-reader';
import type {LearningNote} from './learning-notes';
import {persistResourceEdit,persistPrivateTurn} from './local-persistence';
import {useState,useRef,useEffect,useLayoutEffect,useMemo} from 'react';
import type {Store,User,Course} from './identity';
import {loadArtifactBody,runWithArtifacts,useArtifactBody} from './artifact-reader';
import type {LearningArtifact} from './learning-artifacts';
import {knowledgeFor,saveKnowledge,removeKnowledge,knowledgeNameIssue,updateKnowledgeText,knowledgeRefreshSource,refreshKnowledgeEntry,knowledgeSourceChoices,knowledgeCourseSources,knowledgeCourseChoices,knowledgeAvatarIds,knowledgeSourceIssue,knowledgeSegments,addKnowledgeEntry,addKnowledgeDocument,setKnowledgeEntryEnabled,removeKnowledgeEntry,matchesEntryText,segmentCount,recordKnowledgeIds} from './personal-knowledge';
import type {KnowledgeSourceType,KnowledgeEntry} from './personal-knowledge';
import {prepareCourseFile,loadCourseFile,discardCourseFile,releaseCourseFile} from './course-files';
import {CourseDocumentPreview} from './course-document-ui';
import {ModelTestResponse} from './model-test-response';
import './knowledge-panel.css';
import {addDemoKnowledgeFixtures} from './demo-knowledge-fixtures';
import type {SearchResult} from '../shared/resource-search.ts';
import {KnowledgeIllustration,KnowledgeIcon} from './knowledge-visuals';
import {TeacherKnowledgeSources,teacherSourceTitle,teacherSourceDescription,TeacherSourceMark} from './teacher-knowledge-sources';
import {TeacherSourcePreview} from './teacher-source-preview';
import './teacher-knowledge-sources.css';
import type {ReactNode} from 'react';
import {OfficialKnowledgeCatalog} from './official-knowledge-catalog';
type Props={commitGraph:(next:Store)=>void;leaveGuard?:import('./use-management-leave-guard').ManagementLeaveGuard;store:Store;user:User;setStore:React.Dispatch<React.SetStateAction<Store>>;notify:(s:string)=>void;onAvatars:()=>void};
const date=(s?:string)=>s?new Date(s).toLocaleString('zh-CN'):'—';
const kind=(e:KnowledgeEntry)=>e.fileType?.toUpperCase()||'文本';
const fileProblem=(f:File)=>!f.size?'文件为空':!/\.(pdf|docx|pptx|xlsx|txt)$/i.test(f.name)?'格式不支持':/\.txt$/i.test(f.name)?f.size>400000?'TXT 超过400KB':'':f.size>25*1024*1024?'文件超过25MB':'';
const checkExtractedText=(sections:{text:string}[])=>{const text=sections.map(s=>s.text.trim()).filter(Boolean).join('\n');if(!text)throw Error('未提取到正文。扫描版资料请先进行 OCR，再上传含文字的文件。');if(text.length>100000)throw Error('提取文本超过 10 万字符，请拆分资料后添加。')};
export function KnowledgePanel(props:Props){
 const [tab,setTab]=useState<'个人知识库'|'官方知识库'>('个人知识库');
 const nav=<nav className="knowledge-catalog-tabs" aria-label="知识库分类">
  {(['个人知识库','官方知识库'] as const).map(t=><button key={t} type="button" aria-pressed={tab===t} onClick={()=>setTab(t)}>{t}</button>)}
 </nav>;
 return tab==='官方知识库'?<OfficialKnowledgeCatalog store={props.store} nav={nav} onAvatars={props.onAvatars}/>:<PersonalKnowledgePanel key={props.user.id} {...props} nav={nav}/>;
}
function ArtifactPreview({store,user,item,onClose}:{store:Store;user:User;item:LearningArtifact;onClose:()=>void}){
 const body=useArtifactBody(store,user,item);
 if(body.error)return <div role="alert">{body.error} <button type="button" onClick={body.retry}>重试</button></div>;
 if(body.loading||!body.item)return <p role="status">加载中…</p>;
 return <TeacherSourcePreview name={item.title} courseName={item.courseName||''} content={body.item.content} onClose={onClose}/>;
}
function NotePreview({store,user,item,onClose}:{store:Store;user:User;item:LearningNote;onClose:()=>void}){
 const body=useNoteBody(store,user,item);
 if(body.error)return <div role="alert">{body.error} <button type="button" onClick={body.retry}>重试</button></div>;
 if(!body.item)return <p role="status">加载中…</p>;
 return <TeacherSourcePreview name={item.title} courseName={item.courseName||''} content={body.item.content} onClose={onClose}/>;
}
function PdfTextLayerCheck({file,disabled}:{file:File;disabled:boolean}){
 const [state,setState]=useState<'idle'|'reading'|'done'|'error'>('idle'),[report,setReport]=useState<PdfTextCoverage>(),[error,setError]=useState('');
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[]);
 const inspect=async()=>{setState('reading');try{const result=await checkPdfTextLayer(file);if(mounted.current){setReport(result);setState('done')}}catch{if(mounted.current){setError('无法读取此 PDF 的文字层，请检查文件是否受密码保护或损坏。');setState('error')}}};
 return <div><button type="button" disabled={disabled||state==='reading'} onClick={inspect}>{state==='reading'?'正在本机检查…':'检查文字层'} · {file.name}</button>
 {state==='error'&&<p role="alert">{error}</p>}{state==='done'&&report&&<p role="status">共 {report.pages} 页，已检查 {report.checked} 页。{report.empty.length?'未读到文字的页码：'+report.empty.slice(0,12).join('、')+(report.empty.length>12?' 等 '+report.empty.length+' 页。':'。'):'检查范围内每页均有可提取文字。'}{report.pages>report.checked?'后续页未检查。':''}</p>}</div>;
}
function HitPreview({store,entry,query}:{store:Store;entry:KnowledgeEntry;query:string}){
 const body=useKnowledgeBody(store,entry);
 if(body.error)return <p role="alert">{body.error} <button onClick={body.retry}>重试</button></p>;
 return <p>{body.data?matchingSegment(body.data,query)?.text||'命中资料名称或来源信息，正文未找到完全相同的关键词。':'加载中…'}</p>;
}
function PersonalKnowledgePanel({commitGraph,leaveGuard,store,user,setStore,notify,nav}:Props&{nav:ReactNode}){
 const teacher=user.role==='教师端';
 const [courseFilter,setCourseFilter]=useState(''),[sourcePreview,setSourcePreview]=useState('');
 const bases=knowledgeFor(store,user),avatars=store.personal[user.id]?.avatars||[],courses=knowledgeCourseSources(store,user);
 const [selected,setSelected]=useState(''),[query,setQuery]=useState(''),[type,setType]=useState('全部'),[sort,setSort]=useState('最新更新'),[status,setStatus]=useState('全部状态'),[sourceQuery,setSourceQuery]=useState(''),[page,setPage]=useState(1),[draft,setDraft]=useState<{id?:string;name:string;intro:string}|null>(null),[adding,setAdding]=useState(false),[sourceType,setSourceType]=useState<KnowledgeSourceType>('上传文件'),[sourceIds,setSourceIds]=useState<string[]>([]),[title,setTitle]=useState(''),[content,setContent]=useState(''),[detail,setDetail]=useState(''),[search,setSearch]=useState(''),[executed,setExecuted]=useState(''),[testing,setTesting]=useState(false),[remove,setRemove]=useState(false),[confirmName,setConfirmName]=useState(''),[files,setFiles]=useState<File[]>([]),[busy,setBusy]=useState(false),[errors,setErrors]=useState<string[]>([]),[fileErrors,setFileErrors]=useState<Record<string,string>>({}),[sourceErrors,setSourceErrors]=useState<Record<string,string>>({}),[progress,setProgress]=useState({done:0,total:0}),[preview,setPreview]=useState(false),[segmentPage,setSegmentPage]=useState(1),[listQuery,setListQuery]=useState(''),[listPage,setListPage]=useState(1),[sourcePage,setSourcePage]=useState(1),[entryToRemove,setEntryToRemove]=useState(''),[resultPage,setResultPage]=useState(1),[fromSearch,setFromSearch]=useState(false),[hitSegment,setHitSegment]=useState(-1);
 const base=bases.find(b=>b.id===selected),header=base?.entries.find(e=>e.id===detail);
 const entryResource=store.school&&header&&store.schoolAssets?.resources.find(r=>r.resourceId===header.id&&r.library?.libraryId===selected);
 const allowed=!!header&&!knowledgeSourceIssue(store,user,header);
 const body=useKnowledgeBody(store,allowed?header:undefined),entry=body.data??header;
 const [pendingToggle,setPendingToggle]=useState<{base:string;entry:string;enabled:boolean}>();
 const [serverSearch,setServerSearch]=useState<SearchResult>();
 const [hits,setHits]=useState<Map<string,string>>(new Map());
 const [searching,setSearching]=useState(false);
 useEffect(()=>{
  if(!fromSearch||!body.data)return;
  const hit=knowledgeSegments(body.data).findIndex(s=>s.text.toLowerCase().includes(executed.toLowerCase()));
  setHitSegment(hit);setSegmentPage(hit<0?1:Math.floor(hit/10)+1);
 },[fromSearch,body.data,executed]);
 const browsing=adding&&(sourceType==='学习产物'||sourceType==='学习笔记')||entry?.sourceType==='学习产物'||entry?.sourceType==='学习笔记';
 const choices=useMemo(()=>browsing?knowledgeSourceChoices(store,user):undefined,[browsing,store,user]);
 const sources=choices?.sources||[];
 const availableTypes=Array.from(new Set((base?.entries||[]).map(kind)));
 const latest=useRef(store),activeBase=useRef('');
 useLayoutEffect(()=>{latest.current=store;activeBase.current=selected;return()=>{activeBase.current=''}},[store,selected]);
 const readSelectedArtifact=async(id:string)=>{
  const summary=choices?.artifacts.get(id);
  if(!summary||activeBase.current!==selected)throw Error('来源或权限已变化、资料重复或超出文本上限，请关闭后重新核对。');
  const body=await loadArtifactBody(latest.current,user,summary);
  if(activeBase.current!==selected)throw Error('来源或权限已变化、资料重复或超出文本上限，请关闭后重新核对。');
  return body;
 };
 const readSelectedNote=async(id:string)=>{
  const summary=choices?.notes.get(id);
  if(!summary||activeBase.current!==selected)throw Error('来源或权限已变化、资料重复或超出文本上限，请关闭后重新核对。');
  const note=await loadNoteBody(latest.current,user,summary);
  if(activeBase.current!==selected)throw Error('来源或权限已变化、资料重复或超出文本上限，请关闭后重新核对。');
  return note;
 };
 const submitting=useRef(false);
 const [refreshOpen,setRefreshOpen]=useState(false),[refreshBusy,setRefreshBusy]=useState(false),[refreshError,setRefreshError]=useState('');
 const [textEdit,setTextEdit]=useState<{id:string;title:string;content:string;updatedAt:string}|null>(null);
 const [textEditError,setTextEditError]=useState('');
 const commit=async(next:Store,message='已保存')=>{
  if(submitting.current||busy)return false;
  if(next===store){notify('未保存：请检查权限、重复资料及必填内容');return false}
  submitting.current=true;setBusy(true);
  try{
   if(store.school){
    const result=await commitPrivate(store,next,'knowledge');
    latest.current=result.next;setStore(result.apply);notify(message);return true;
   }
   const compact=await persistResourceEdit(next,store);
   latest.current=compact;setStore(compact);notify(message);return true;
  }catch(e){notify(e instanceof Error?e.message:'存储失败，本次操作未保存');return false}
  finally{submitting.current=false;setBusy(false)}
 };
 const saveBodies=async(next:Store,previous:Store,message:string,original?:File)=>{
  if(next===previous||activeBase.current!==selected)throw Error('资料重复、超出本地文本上限（10万字符）或授权已失效');
  if(previous.school){
   const result=await commitPrivate(previous,next,'knowledge',undefined,original);
   if(activeBase.current!==selected)throw Error('来源或权限已变化，请重新打开。');
   latest.current=result.next;setStore(result.apply);notify(message);return result.next;
  }
  const compact=await persistPrivateTurn(next,previous);
  if(activeBase.current!==selected)throw Error('来源或权限已变化、资料重复或超出文本上限，请关闭后重新核对。');
  latest.current=compact;setStore(compact);notify(message);
  return compact;
 };
 useEffect(()=>{if(store.school)return;const current=latest.current,next=addDemoKnowledgeFixtures(current,user);if(next!==current){latest.current=next;setStore(next)}},[store,user.id]);
 const attached=(id:string)=>knowledgeAvatarIds(store,user,id);
 const entryStatus=(e:KnowledgeEntry)=>{
  const record=store.school&&store.schoolAssets?.resources.find(r=>r.resourceId===e.id);
  if(record?.status==='ocr')return '待 OCR';
  if(record&&!record.indexed)return record.status==='ready'?'未索引':'未能提取正文';
  const issue=knowledgeSourceIssue(store,user,e);if(issue&&e.sourceType==='课程资料'&&base&&knowledgeRefreshSource(store,user,base.id,e.id))return '来源已更新';return issue||(e.indexLimited?'部分文本':'文本可检索')};
 const needsAttention=(e:KnowledgeEntry)=>entryStatus(e)!=='文本可检索';
 const enabled=(e:KnowledgeEntry)=>!!base&&e.enabled&&!knowledgeSourceIssue(store,user,e);
 const visible=(base?.entries||[]).filter(e=>(status==='全部状态'||(status==='已启用'?enabled(e):status==='已停用'?!e.enabled&&!!base&&!knowledgeSourceIssue(store,user,e):status==='待处理'?needsAttention(e):entryStatus(e)===status))&&(type==='全部'||!availableTypes.includes(type)||kind(e)===type)&&[e.title,e.courseName,e.sourceType].join(' ').toLowerCase().includes(query.trim().toLowerCase())).sort((a,b)=>sort==='资料名称'?a.title.localeCompare(b.title,'zh-CN'):sort==='测试命中次数'?(b.hitCount||0)-(a.hitCount||0):b.updatedAt.localeCompare(a.updatedAt));
 const pages=Math.max(1,Math.ceil(visible.length/10)),current=Math.min(page,pages);
 const grantRequest=useMemo(()=>base&&directoryState(store)?.productPage?(signal:AbortSignal)=>
  readOperations(store,user.id,'author',signal,async(table,space)=>{
   const ids=new Set([...visible.slice((current-1)*10,current*10).map(e=>e.id),detail,entryToRemove,textEdit?.id]);
   const counts=new Map<string,number>();
   counts.set('',await read<number|undefined>(table.get([space,productIndex,'count','granted',user.id,base.id]))??0);
   const whole=await read<number>(table.count(productRange(space,'grant',user.id,base.id,'*')));
   await Promise.all([...ids].map(async id=>{
    if(id)counts.set(id,whole+await read<number>(table.count(productRange(space,'grant',user.id,base.id,id))));
   }));
   return counts;
  }):undefined,[store,user.id,base,current,detail,entryToRemove,textEdit?.id,query,status,type,sort]);
 const grants=useHistoryRead(grantRequest);
 const dependentProducts=(baseId:string,entryId?:string)=>grants.data?.get(entryId??'')??
  (store.personal[user.id]?.trainingProducts||[]).filter(p=>['已发布','待审核'].includes(p.status)&&p.knowledgeGrants?.some(g=>g.baseId===baseId&&(!entryId||g.entryId==='*'||g.entryId===entryId))).length;
 const listed=bases.filter(b=>[b.name,b.intro].join(' ').toLowerCase().includes(listQuery.trim().toLowerCase())),listPages=Math.max(1,Math.ceil(listed.length/12)),listCurrent=Math.min(listPage,listPages);
 const courseChoices=useMemo(()=>adding&&sourceType==='课程资料'?knowledgeCourseChoices(store,user):[],[adding,sourceType,store,user]);
 const courseKey=(c:typeof courseChoices[number])=>c.key;
 const allSourceOptions=useMemo(()=>{
  if(!adding||!base)return [];
  const existing=choices?.existing(base.entries);
  const indexed=new Set(base.entries.filter(e=>e.sourceType==='课程资料').map(e=>JSON.stringify([e.courseId,e.sourceId,e.title])));
  return sourceType==='课程资料'?courseChoices.map(c=>({id:courseKey(c),title:c.name,context:c.courseName+' · '+(c.classNames.length>1?c.classNames.length+' 个班级共享':c.classNames[0]||'课程资料'),added:c.courseIds.some(id=>indexed.has(JSON.stringify([id,c.asset.id,c.name])))})):sources.filter(s=>s.sourceType===sourceType).map(s=>({id:s.sourceId,title:s.title,context:s.courseName||'个人资料',added:!!existing?.(s)}));
 },[base,adding,sourceType,choices,courseChoices]);
 const courseKeys=useMemo(()=>teacher&&sourceType==='课程资料'&&courseFilter?
  new Set(courseChoices.filter(c=>c.courseIds.includes(Number(courseFilter))).map(courseKey)):undefined,[teacher,sourceType,courseFilter,courseChoices]);
 const chosen=useMemo(()=>new Set(sourceIds),[sourceIds]);
 const sourceOptions=allSourceOptions.filter(s=>(!courseKeys||courseKeys.has(s.id))&&(s.title+' '+s.context).toLowerCase().includes(sourceQuery.trim().toLowerCase()));
 const sourcePages=Math.max(1,Math.ceil(sourceOptions.length/8)),sourceCurrent=Math.min(sourcePage,sourcePages),selectedSources=allSourceOptions.filter(s=>chosen.has(s.id)&&!s.added);
 const draftOriginal=bases.find(b=>b.id===draft?.id),draftUnchanged=!!draftOriginal&&draft?.name.trim()===draftOriginal.name&&draft?.intro.trim()===draftOriginal.intro;
 const draftNameIssue=draft?.name.trim()?knowledgeNameIssue(store,user,draft.name,draft.id):undefined;
 const eligible=base&&executed?base.entries.filter(e=>hits.get(e.id)===e.updatedAt&&enabled(e)):[],matches=store.school&&serverSearch?rankedLibraryEntries(eligible,serverSearch):eligible,resultPages=Math.max(1,Math.ceil(matches.length/10)),resultCurrent=Math.min(resultPage,resultPages);
 const hasFileProblem=files.some(f=>!!fileProblem(f));
 const removeSource=(id:string)=>{setSourceIds(old=>old.filter(x=>x!==id));setSourceErrors(old=>{const next={...old};delete next[id];return next})};
 const clearSourceSelection=()=>{setSourceIds([]);setSourceErrors({});setErrors([])};
 const appendFiles=async(incoming:File[])=>{
  if(submitting.current||!incoming.length)return;
  submitting.current=true;setBusy(true);
  try{const result=await mergeKnowledgeFiles(files,incoming,fileProblem);
   if(activeBase.current!==selected)return;setFiles(result.files);setErrors([]);
   if(result.duplicates)notify(formatMessage('knowledgeDuplicateFiles',{count:result.duplicates}));
  }finally{submitting.current=false;setBusy(false)}
 };
 const clearFilters=()=>{setQuery('');setType('全部');setStatus('全部状态');setSort('最新更新');setPage(1)};

 const reset=()=>{setQuery('');setSearch('');setExecuted('');setType('全部');setStatus('全部状态');setSort('最新更新');setPage(1);setDetail('');setTesting(false);setPreview(false);setEntryToRemove('');setFromSearch(false);setHitSegment(-1)};
 const addStart=()=>{setSourcePreview('');setCourseFilter('');setSourceType(teacher?'课程资料':'上传文件');setSourceIds([]);setSourceQuery('');setSourcePage(1);setTitle('');setContent('');setFiles([]);setErrors([]);setFileErrors({});setSourceErrors({});setProgress({done:0,total:0});setAdding(true)};
 const hasAddDraft=()=>!!(files.length||title.trim()||content.trim()||sourceIds.length);
 const closeAdding=()=>{if(!submitting.current&&(!hasAddDraft()||window.confirm('放弃尚未添加的资料？')))setAdding(false)};
 const changeSource=(next:KnowledgeSourceType)=>{if(next===sourceType||busy)return;if(hasAddDraft()&&!window.confirm('切换资料来源将清空当前未添加内容，是否继续？'))return;setSourceType(next);setSourcePreview('');setCourseFilter('');clearSourceSelection();setSourceQuery('');setSourcePage(1);setErrors([]);setFiles([]);setFileErrors({});setTitle('');setContent('')};
 const closeDraft=()=>{if(submitting.current)return;if(!draft||draftUnchanged||!draft.id&&!draft.name.trim()&&!draft.intro.trim()||window.confirm('放弃尚未保存的知识库信息？'))setDraft(null)};
 const closeTextEdit=()=>{const old=base?.entries.find(e=>e.id===textEdit?.id);if(!textEdit||old&&old.title===textEdit.title&&matchesEntryText(old,textEdit.content)||window.confirm('放弃尚未保存的资料修改？'))setTextEdit(null)};
 const hasPendingInput=busy||!!draft&&(draft.id?!draftUnchanged:!!(draft.name.trim()||draft.intro.trim()))||
  adding&&!!(files.length||title.trim()||content.trim()||sourceIds.length)||
  !!textEdit&&base?.entries.some(e=>e.id===textEdit.id&&(e.title!==textEdit.title||!matchesEntryText(e,textEdit.content)));
 useEffect(()=>{if(!hasPendingInput)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[hasPendingInput]);
 const submitAdd=async()=>{if(!base||submitting.current||busy||sourceType==='上传文件'&&(!files.length||hasFileProblem))return;submitting.current=true;const id=base.id;setBusy(true);setErrors([]);setFileErrors({});setSourceErrors({});setProgress({done:0,total:sourceType==='上传文件'?files.length:sourceType==='手工文本'?1:selectedSources.length});const failed:string[]=[];const failedFiles:File[]=[];const failedDetails:Record<string,string>={};const failedSourceIds:string[]=[];const failedSourceDetails:Record<string,string>={};let count=0;let next=latest.current;
 const persist=async(candidate:Store,original?:File)=>{next=await saveBodies(candidate,next,'资料已添加',original);count++};
 try{if(sourceType==='上传文件'){for(const file of files){let asset:Awaited<ReturnType<typeof prepareCourseFile>>|undefined;try{const originalSha256=await knowledgeFileHash(file);if(file.name.toLowerCase().endsWith('.txt')){if(!file.size||file.size>400000)throw Error('TXT 需为非空且不超过400KB');const text=await file.text();checkExtractedText([{text}]);next=latest.current;await persist(addKnowledgeDocument(next,user,id,{title:file.name,sections:[{label:'正文',text}],size:file.size,fileType:'TXT',originalSha256}),file)}else{asset=await prepareCourseFile(file);const parsed=await loadCourseFile(asset);
  const originalOnly=!!latest.current.school&&asset.kind==='pdf'&&!parsed.sections.some(section=>section.text.trim());
  if(!originalOnly)checkExtractedText(parsed.sections);next=latest.current;
  const candidate=addKnowledgeDocument(next,user,id,{title:file.name,sections:parsed.sections,asset,size:file.size,fileType:asset.kind,originalSha256,indexLimited:parsed.indexLimited});
  if(candidate===next)throw Error('资料重复、超出本地文本上限（10万字符）或授权已失效');
  const staged=asset;asset=undefined;
  try{await persist(candidate,file)}finally{if(store.school)await discardCourseFile(staged).catch(()=>{});else releaseCourseFile(staged)}}}catch(e){if(asset)await discardCourseFile(asset).catch(()=>{});failedFiles.push(file);const reason=e instanceof Error?e.message:'解析失败';failedDetails[fileKey(file)]=reason;failed.push(file.name+'：'+reason)}finally{setProgress(v=>({...v,done:v.done+1}))}}}else if(sourceType==='手工文本'){await persist(addKnowledgeEntry(next,user,id,{sourceType,title,content}))}else{for(const choice of selectedSources){try{if(sourceType==='课程资料'){const group=knowledgeCourseChoices(latest.current,user).find(c=>courseKey(c)===choice.id);const source=group&&(knowledgeCourseSources(latest.current,user).find(c=>c.courseId===Number(courseFilter)&&group.courseIds.includes(c.courseId)&&c.asset.id===group.asset.id&&c.name===group.name)||group);if(!source)throw Error('课程资料已失效');const parsed=await loadCourseFile(source.asset);checkExtractedText(parsed.sections);next=latest.current;await persist(addKnowledgeDocument(next,user,id,{title:source.name,sections:parsed.sections,asset:source.asset,size:parsed.blob.size,fileType:source.asset.kind,courseId:source.courseId,material:source.name,indexLimited:parsed.indexLimited}))}else{
  // Read one selected item at a time, including selections on previous pages.
  const body=sourceType==='学习产物'?await readSelectedArtifact(choice.id):undefined;
  const note=sourceType==='学习笔记'?await readSelectedNote(choice.id):undefined;
  next=latest.current;
  const add=(s:Store)=>addKnowledgeEntry(s,user,id,{sourceType,sourceId:choice.id});
  await persist(body?runWithArtifacts(next,user,[body],add):note?runWithNotes(next,user,[note],add):add(next));
 }}catch(e){if(activeBase.current!==selected)return;failedSourceIds.push(choice.id);const reason=e instanceof Error?e.message:'添加失败';failedSourceDetails[choice.id]=reason;failed.push(choice.title+'：'+reason)}finally{setProgress(v=>({...v,done:v.done+1}))}}}}catch(e){failed.push(e instanceof Error?e.message:'添加失败')}finally{submitting.current=false;setBusy(false);setErrors(sourceType==='手工文本'?failed:[]);setFileErrors(failedDetails);setSourceErrors(failedSourceDetails);if(count)clearFilters();if(sourceType==='上传文件')setFiles(failedFiles);else if(sourceType!=='手工文本')setSourceIds(failedSourceIds);if(count&&!failed.length)setAdding(false);if(failed.length)notify(count?'已添加 '+count+' 份，'+failed.length+' 份未添加，请检查失败原因':'资料未添加，请检查失败原因')}}
 const closeDetail=()=>{setDetail('');setPreview(false);setEntryToRemove('');setHitSegment(-1);if(fromSearch)setTesting(true);setFromSearch(false)};
 const openDetail=(e:KnowledgeEntry,from=false)=>{const hit=from?knowledgeSegments(e).findIndex(s=>s.text.toLowerCase().includes(executed.toLowerCase())):-1;setFromSearch(from);setHitSegment(hit);setDetail(e.id);setSegmentPage(hit<0?1:Math.floor(hit/10)+1);if(from)setTesting(false)};
 const deleteEntry=async(e:KnowledgeEntry)=>{
  if(base&&await commit(removeKnowledgeEntry(store,user,base.id,e.id),'资料已删除'))closeDetail();
 };
 const refreshSource=base&&entry?knowledgeRefreshSource(store,user,base.id,entry.id):undefined;
 const runRefresh=async()=>{
  if(!base||!entry||!refreshSource||refreshBusy)return;
  setRefreshBusy(true);setRefreshError('');const expected=entry.updatedAt;
  try{
   const parsed=refreshSource.kind==='course'?await loadCourseFile(refreshSource.source.asset):undefined;
   const body=refreshSource.kind==='personal'&&refreshSource.source.sourceType==='学习产物'
    ?await readSelectedArtifact(refreshSource.source.sourceId):undefined;
   const note=refreshSource.kind==='personal'&&refreshSource.source.sourceType==='学习笔记'
    ?await readSelectedNote(refreshSource.source.sourceId):undefined;
   const current=latest.current;
   const refresh=(s:Store)=>refreshKnowledgeEntry(s,user,base.id,entry.id,expected,parsed&&refreshSource.kind==='course'?{assetId:refreshSource.source.asset.id,sections:parsed.sections,size:parsed.blob.size,indexLimited:parsed.indexLimited}:undefined);
   const next=body?runWithArtifacts(current,user,[body],refresh):note?runWithNotes(current,user,[note],refresh):refresh(current);
   if(next===current)throw Error('来源或权限已变化、资料重复或超出文本上限，请关闭后重新核对。');
   await saveBodies(next,current,'来源快照已更新');
   setRefreshOpen(false);
  }catch(e){setRefreshError(e instanceof Error?e.message:'更新失败，请重试。')}finally{setRefreshBusy(false)}
 };
 const dialogLabel=refreshOpen?'更新来源快照':textEdit?'编辑手工文本':preview&&entry&&allowed?'课程资料预览':entryToRemove&&entry?'删除资料确认':remove&&base?'删除知识库确认':draft?'知识库配置':adding&&base?'添加资料':testing&&base?'检索测试':entry&&base?'资料详情':'';
 const closeActive=useRef<()=>void>(()=>{});closeActive.current=()=>{if(submitting.current)return;if(refreshOpen){if(!refreshBusy)setRefreshOpen(false);return}if(textEdit){closeTextEdit();return}if(preview){setPreview(false);return}if(entryToRemove){setEntryToRemove('');return}if(remove){setRemove(false);return}if(draft){closeDraft();return}if(adding){closeAdding();return}if(testing){setTesting(false);return}if(entry)closeDetail()};
 useEffect(()=>{if(!dialogLabel)return;const previous=document.activeElement as HTMLElement|null;const modal=Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).reverse().find(e=>e.getAttribute('aria-label')===dialogLabel);if(!modal)return;const focusables=()=>Array.from(modal.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]')).filter(e=>e.getClientRects().length>0);if(dialogLabel!=='课程资料预览')(modal.querySelector<HTMLElement>('input:not([disabled]):not([type="file"]):not([type="radio"])')||focusables()[0])?.focus();const key=(e:KeyboardEvent)=>{const target=e.target instanceof Element?e.target.closest('[role=dialog]'):null;if(target&&target!==modal)return;if(e.key==='Escape'&&dialogLabel!=='课程资料预览'){e.preventDefault();e.stopPropagation();closeActive.current();return}if(e.key==='Tab'){const items=focusables();if(!items.length){e.preventDefault();return}const first=items[0],last=items[items.length-1];if(!modal.contains(document.activeElement)||e.shiftKey&&document.activeElement===first||!e.shiftKey&&document.activeElement===last){e.preventDefault();(e.shiftKey?last:first).focus()}}};document.addEventListener('keydown',key,true);return()=>{document.removeEventListener('keydown',key,true);if(previous?.isConnected)previous.focus()}},[dialogLabel]);
 const previewCourse:Course|undefined=entry?.asset&&allowed?{id:entry.courseId||0,name:entry.courseName||base?.name||'个人知识库',classId:'',teacher:'',welcome:'',thinking:false,search:false,materials:[entry.title],materialAssets:{[entry.title]:entry.asset}}:undefined;
 return <div className="knowledge-workspace">{!base?<><section className="knowledge-hero"><div className="knowledge-hero-copy"><h1>知识库</h1><p>整理和管理资料，为分身提供可检索的知识来源。</p><button className="primary" onClick={()=>setDraft({name:'',intro:''})}>＋ 新建知识库</button></div><KnowledgeIllustration/></section>{nav}<div className="knowledge-list-heading"><h2>我的知识库 <span>{bases.length}</span></h2>{!!bases.length&&<input aria-label="搜索知识库" placeholder="搜索知识库" value={listQuery} onChange={e=>{setListQuery(e.target.value);setListPage(1)}}/>}</div><div className="knowledge-grid">{listed.slice((listCurrent-1)*12,listCurrent*12).map(b=><article className="knowledge-card" key={b.id}><div className="knowledge-card-head"><KnowledgeIcon/><div><h3>{b.name}</h3></div></div><p>{b.intro||'尚未填写简介'}</p><div className="knowledge-card-metrics"><div><small>资料数量</small><strong>{b.entries.length}</strong></div><div><small>启用资料</small><strong>{b.entries.filter(e=>e.enabled&&!knowledgeSourceIssue(store,user,e)).length}</strong></div></div><div className="actions"><button className="primary" onClick={()=>{setSelected(b.id);reset()}}>管理资料</button><button onClick={()=>setDraft({id:b.id,name:b.name,intro:b.intro})}>编辑信息</button></div></article>)}</div>{!listed.length&&<section className="knowledge-empty"><KnowledgeIcon large/><h3>{bases.length?'没有匹配结果':'还没有知识库'}</h3><p>{bases.length?'暂无匹配知识库。':'创建知识库后即可上传文件或导入已有资料。'}</p>{!!bases.length&&<button onClick={()=>{setListQuery('');setListPage(1)}}>清除搜索</button>}</section>}{listPages>1&&<div className="knowledge-pagination"><small>共 {listed.length} 个 · 第 {listCurrent}/{listPages} 页</small><div className="actions"><button disabled={listCurrent<=1} onClick={()=>setListPage(listCurrent-1)}>上一页</button><button disabled={listCurrent>=listPages} onClick={()=>setListPage(listCurrent+1)}>下一页</button></div></div>}</>:<><button className="back-link" onClick={()=>{setSelected('');reset()}}>← 返回知识库列表</button><div className="course-list-toolbar knowledge-detail-head"><div><h1>{base.name}</h1><p className="muted">{base.intro||'暂无简介'}</p></div><div className="actions"><KnowledgeGraphButton leaveGuard={leaveGuard} commitGraph={async next=>{
   if(store.school){
    const saved=await commitPrivate(store,next,'knowledge');
    latest.current=saved.next;setStore(saved.apply);
   }else{commitGraph(next);latest.current=next}
  }} scope="personal" store={store} user={user} baseId={base.id} onSource={id=>{const item=base.entries.find(e=>e.id===id);if(item&&enabled(item))openDetail(item)}}/><button onClick={()=>setDraft({id:base.id,name:base.name,intro:base.intro})}>编辑信息</button>{base.entries.some(e=>e.enabled&&!knowledgeSourceIssue(store,user,e))&&<button onClick={()=>{setExecuted('');setSearch('');setResultPage(1);setTesting(true)}}>检索测试</button>}<button className="knowledge-danger" onClick={()=>{setConfirmName('');setRemove(true)}}>删除知识库</button></div></div><div className="metrics knowledge-metrics">{[['全部资料',base.entries.length,'全部状态'],['已启用',base.entries.filter(enabled).length,'已启用'],['待处理资料',base.entries.filter(needsAttention).length,'待处理']].map(([label,value,filter])=><button type="button" className="metric knowledge-metric-filter" key={label} aria-pressed={status===filter} onClick={()=>{setStatus(String(filter));setType('全部');setQuery('');setPage(1)}}><span>{label}</span><strong>{value}</strong></button>)}</div><section className="table-wrap knowledge-table"><div className="course-list-toolbar"><h2>资料管理 <span>{visible.length}</span></h2><div className="course-filters"><select aria-label="资料类型" disabled={!base.entries.length} value={availableTypes.includes(type)?type:'全部'} onChange={e=>{setType(e.target.value);setPage(1)}}>{['全部',...availableTypes].map(t=><option key={t}>{t}</option>)}</select><select aria-label="资料状态" disabled={!base.entries.length} value={status} onChange={e=>{setStatus(e.target.value);setPage(1)}}>{['全部状态','已启用','已停用','待处理','文本可检索','部分文本','待 OCR','未索引','未能提取正文','来源已更新','授权失效','来源版本待核实'].map(t=><option key={t}>{t}</option>)}</select><input aria-label="搜索知识库资料" placeholder="搜索资料名称" disabled={!base.entries.length} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/><select aria-label="资料排序" disabled={base.entries.length<2} value={sort} onChange={e=>{setSort(e.target.value);setPage(1)}}>{['最新更新','资料名称','测试命中次数'].map(t=><option key={t}>{t}</option>)}</select><button className="primary" onClick={addStart}>＋ 添加资料</button></div></div><div className="knowledge-table-scroll"><table><thead><tr><th>资料名称</th><th>类型</th><th>资料来源</th><th>分段数</th><th>测试命中次数</th><th>处理状态</th><th>启用</th><th>更新时间</th><th>操作</th></tr></thead><tbody>{visible.slice((current-1)*10,current*10).map(e=>{const ok=!knowledgeSourceIssue(store,user,e);return <tr key={e.id}><td className="knowledge-title-cell">{e.title}</td><td>{kind(e)}</td><td>{e.sourceType}{e.targetAvatarId!==undefined&&<small className="muted knowledge-source">仅 {avatars.find(a=>a.id===e.targetAvatarId)?.name||'指定分身'} 可检索</small>}{e.courseName&&<small className="muted knowledge-source">{e.courseName}</small>}</td><td>{ok?segmentCount(e):'—'}</td><td>{e.hitCount||0}</td><td><span className={'status '+(entryStatus(e)==='文本可检索'?'green':'')}>{entryStatus(e)}</span></td><td><label className="source"><input aria-label={'启用 '+e.title} type="checkbox" checked={ok&&(pendingToggle?.base===base.id&&pendingToggle.entry===e.id?pendingToggle.enabled:e.enabled)} disabled={busy||!ok||!!store.school&&store.schoolAssets?.resources.some(r=>r.resourceId===e.id&&r.status!=='ready')} onChange={async x=>{const value=x.target.checked;if(!value&&dependentProducts(base.id,e.id)&&!window.confirm('停用后，关联服务将停止检索此资料，确定停用？'))return;setPendingToggle({base:base.id,entry:e.id,enabled:value});try{await commit(setKnowledgeEntryEnabled(store,user,base.id,e.id,value),value?'资料已启用':'资料已停用')}finally{setPendingToggle(undefined)}}}/>{!ok?'不可用':pendingToggle?.base===base.id&&pendingToggle.entry===e.id?'保存中…':e.enabled?'启用':'停用'}</label></td><td>{date(e.updatedAt)}</td><td><div className="actions"><button onClick={()=>openDetail(e)}>查看</button></div></td></tr>})}</tbody></table>{!visible.length&&<div className="knowledge-empty"><p>{base.entries.length?'暂无匹配资料。':'暂无资料，请通过上方添加资料开始建立知识库。'}</p>{!!base.entries.length&&<button onClick={()=>{clearFilters()}}>清除筛选</button>}</div>}</div><div className="knowledge-pagination"><small>共 {visible.length} 条 · 第 {current}/{pages} 页</small>{pages>1&&<div className="actions"><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div>}</div></section></>}
 {draft&&<div className="overlay"><div className="modal knowledge-create-modal" role="dialog" aria-modal="true" aria-label="知识库配置" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{draft.id?'编辑知识库':'新建知识库'}</h2><button aria-label="关闭知识库配置" onClick={closeDraft}>×</button></div><label className="field">知识库名称（必填）<input disabled={busy} aria-label="知识库名称" maxLength={80} placeholder="请输入知识库名称" value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>{draftNameIssue&&<p role="alert" className="knowledge-danger">{draftNameIssue}</p>}<label className="field">简介<textarea disabled={busy} maxLength={500} placeholder="请输入知识库的内容及用途" value={draft.intro} onChange={e=>setDraft({...draft,intro:e.target.value})}/></label><p className="muted">仅本人管理，创建后添加资料；在分身能力配置中选择使用。</p><div className="modal-actions"><button onClick={closeDraft}>取消</button><button className="primary" disabled={busy||!draft.name.trim()||!!draftNameIssue||draftUnchanged} onClick={async()=>{const next=saveKnowledge(store,user,draft);if(await commit(next)){if(!draft.id){setListQuery('');setListPage(1);setSelected(knowledgeFor(store.school?latest.current:next,user)[0].id);reset()}setDraft(null)}}}>{draft.id?'保存修改':'创建知识库'}</button></div></div></div>}
 {adding&&base&&<div className="overlay"><div className={'modal knowledge-wide-modal teacher-knowledge-modal'} role="dialog" aria-modal="true" aria-label={teacher?"添加教学资料":"添加资料"} onClick={e=>e.stopPropagation()}><div className="modal-head"><div><h2>{teacher?'添加教学资料':'添加资料'}</h2><p className="teacher-modal-subtitle">{teacher?'选择资料来源，整理到当前知识库。':'选择可用的学习资料，添加到当前知识库。'}</p></div><button aria-label="关闭添加资料" disabled={busy} onClick={closeAdding}>×</button></div><div className="teacher-source-layout"><TeacherKnowledgeSources value={sourceType} disabled={busy} audience={teacher?'teacher':'student'} onChange={changeSource}/><div className="teacher-source-content"><div className="teacher-source-heading"><TeacherSourceMark type={sourceType}/><div><h3>{teacherSourceTitle(sourceType,teacher?'teacher':'student')}</h3><p>{teacherSourceDescription(sourceType,teacher?'teacher':'student')}。添加后会保留来源记录。</p></div></div>{sourceType==='上传文件'?<><label className="knowledge-upload" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)appendFiles([...e.dataTransfer.files])}}><><span className="teacher-upload-icon" aria-hidden="true">↑</span><strong>选择文件或拖放到此处</strong><span className="teacher-upload-action">浏览本地文件</span></><input type="file" aria-label="上传知识库文件" multiple disabled={busy} accept=".pdf,.docx,.pptx,.xlsx,.txt" onChange={e=>{appendFiles(Array.from(e.target.files||[]));e.target.value=''}}/><small>PDF、DOCX、PPTX、XLSX（25MB内），TXT（400KB内）。单份本地文本不超过10万字符。</small></label>{files.some(file=>/\.pdf$/i.test(file.name))&&<section className="knowledge-ocr-panel" aria-label="扫描 PDF 识别"><h4>扫描 PDF 文字识别</h4><p role="status">{store.school?'学校服务端从原件提取文字，图中缺失的文字不补写；纯扫描件保留原件、标为待 OCR，不进入检索。':'可添加有文字层的 PDF。扫描件请在本机完成 OCR 后再上传。'} 当前未启用已授权、可核账的云端 OCR，不会发送页面图片或扣费。</p>{files.filter(file=>/\.pdf$/i.test(file.name)).map(file=><PdfTextLayerCheck key={fileKey(file)} file={file} disabled={busy||!!fileProblem(file)}/>)}</section>}{files.map((f,i)=><div className="knowledge-file-row" key={fileKey(f)}><span>{f.name} · {Math.ceil(f.size/1024)} KB{fileProblem(f)&&<small className="knowledge-danger knowledge-source">{fileProblem(f)}，请移除后继续</small>}{fileErrors[fileKey(f)]&&<small role="alert" className="knowledge-danger knowledge-source">{fileErrors[fileKey(f)]}</small>}</span><button disabled={busy} aria-label={'移除 '+f.name} onClick={()=>{setFiles(old=>old.filter((_,n)=>n!==i));setFileErrors(old=>{const next={...old};delete next[fileKey(f)];return next})}}>移除</button></div>)}</>:sourceType==='手工文本'?<><label className="field">标题<input disabled={busy} maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></label><label className="field">正文<textarea disabled={busy} className="note-edit-content" maxLength={100000} value={content} onChange={e=>setContent(e.target.value)}/></label></>:<><div className="teacher-source-fields">{teacher&&sourceType==='课程资料'&&<label className="field">筛选课程<select aria-label="筛选课程" value={courseFilter} disabled={busy} onChange={e=>{setCourseFilter(e.target.value);setSourcePage(1)}}><option value="">全部授权课程</option>{Array.from(new Map(courses.map(c=>[c.courseId,c.courseName+' · '+(store.classes.find(cls=>cls.id===store.courses.find(x=>x.id===c.courseId)?.classId)?.name||'班级')])).entries()).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}<label className="field">搜索可用资料<input aria-label="搜索可用资料" placeholder="搜索资料名称或课程" value={sourceQuery} disabled={busy} onChange={e=>{setSourceQuery(e.target.value);setSourcePage(1)}}/></label></div>{teacher&&<div className="teacher-results-heading"><h4>可选资料</h4><span>{sourceOptions.length} 项</span></div>}<div className="knowledge-source-picker" role="group" aria-label="选择资料">{sourceOptions.slice((sourceCurrent-1)*8,sourceCurrent*8).map(s=><div className="knowledge-source-item" key={s.id}><label className="knowledge-picker-row"><input type="checkbox" aria-label={s.title+' '+s.context} disabled={busy||s.added} checked={s.added||sourceIds.includes(s.id)} onChange={e=>{if(e.target.checked)setSourceIds(old=>old.includes(s.id)?old:[...old,s.id]);else removeSource(s.id)}}/>{teacher&&<TeacherSourceMark type={sourceType} fileName={s.title}/>}<span className="teacher-result-text"><b>{s.title}</b><small>{s.context}</small></span>{s.added&&<small>已添加</small>}</label>{teacher&&<button type="button" className="teacher-preview-button" disabled={busy} aria-label={(sourcePreview===s.id?'收起预览 ':'预览 ')+s.title+' '+s.context} aria-expanded={sourcePreview===s.id} onClick={()=>setSourcePreview(old=>old===s.id?'':s.id)}>{sourcePreview===s.id?'收起预览':'预览'}</button>}{teacher&&sourcePreview===s.id&&(sourceType==='学习产物'?<ArtifactPreview key={s.id} store={store} user={user} item={choices!.artifacts.get(s.id)!} onClose={()=>setSourcePreview('')}/>:sourceType==='学习笔记'?<NotePreview key={s.id} store={store} user={user} item={choices!.notes.get(s.id)!} onClose={()=>setSourcePreview('')}/>:<TeacherSourcePreview key={s.id} name={s.title} courseName={s.context} onClose={()=>setSourcePreview('')} asset={sourceType==='课程资料'?courseChoices.find(c=>courseKey(c)===s.id)?.asset:undefined} content={sourceType==='课程资料'?undefined:sources.find(x=>x.sourceType===sourceType&&x.sourceId===s.id)?.content}/>)}</div>)}{!sourceOptions.length&&<p className="knowledge-empty">暂无可用或匹配资料。课程来源须具备有效授权及可核实的版本。</p>}</div>{sourcePages>1&&<div className="knowledge-pagination"><small>共 {sourceOptions.length} 项 · 第 {sourceCurrent}/{sourcePages} 页</small><div className="actions"><button disabled={busy||sourceCurrent<=1} onClick={()=>setSourcePage(sourceCurrent-1)}>上一页</button><button disabled={busy||sourceCurrent>=sourcePages} onClick={()=>setSourcePage(sourceCurrent+1)}>下一页</button></div></div>}{(selectedSources.length>0||Object.keys(sourceErrors).length>0)&&<section className="knowledge-selected-sources" aria-label="已选资料"><div className="knowledge-pagination"><small>已选 {selectedSources.length} 项</small><button disabled={busy} onClick={clearSourceSelection}>清空选择</button></div><div className="knowledge-selected-list">{selectedSources.map(s=><div className="knowledge-file-row" key={s.id}><span>{s.title}<small className="knowledge-source muted">{s.context}</small>{sourceErrors[s.id]&&<small role="alert" className="knowledge-source knowledge-danger">{sourceErrors[s.id]}</small>}</span><button disabled={busy} aria-label={'移除 '+s.title+' '+s.context} onClick={()=>removeSource(s.id)}>移除</button></div>)}{Object.entries(sourceErrors).filter(([id])=>!selectedSources.some(s=>s.id===id)).map(([id,reason])=><div key={id} className="knowledge-file-row"><span role="alert" className="knowledge-danger">资料已不可选：{reason}</span><button disabled={busy} onClick={()=>removeSource(id)}>移除</button></div>)}</div></section>}</>}<p className={teacher?"teacher-source-note":"muted"}>{sourceType==='上传文件'||sourceType==='手工文本'?'添加后仅本人管理，可在分身能力配置中选择使用。':'添加所选资料的授权快照，不改变原资料，不自动公开。'}</p></div></div>{busy&&sourceType!=='手工文本'&&<p role="status" className="muted">正在处理：{progress.done}/{progress.total} 份</p>}{errors.map(e=><p role="alert" className="notice" key={e}>{e}</p>)}<div className="modal-actions">{teacher&&<span className="teacher-selection-count" role="status">{sourceType==='上传文件'?'已选 '+files.length+' 份文件':sourceType==='手工文本'?'手动录入':'已选 '+selectedSources.length+' 项资料'}</span>}<button disabled={busy} onClick={closeAdding}>取消</button><button className="primary" disabled={busy||(sourceType==='上传文件'?(!files.length||hasFileProblem):sourceType==='手工文本'?!title.trim()||!content.trim():!selectedSources.length)} onClick={()=>void submitAdd()}>{busy?'解析及保存中…':Object.keys(fileErrors).length&&sourceType==='上传文件'?'重试未添加文件':Object.keys(sourceErrors).length&&selectedSources.length?'重试未添加资料（'+selectedSources.length+'）':selectedSources.length>1?'确认添加（'+selectedSources.length+'）':'确认添加'}</button></div></div></div>}
 {testing&&base&&<div className="overlay" onClick={()=>setTesting(false)}><div className="modal knowledge-wide-modal" role="dialog" aria-modal="true" aria-label="检索测试" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>检索测试</h2><button aria-label="关闭检索测试" onClick={()=>setTesting(false)}>×</button></div><label className="field">检索关键词<input aria-label="知识库检索测试" value={search} disabled={searching} onChange={e=>{setSearch(e.target.value);setExecuted('');setResultPage(1)}}/></label><button className="primary" disabled={!search.trim()||searching} onClick={async()=>{
  setSearching(true);setResultPage(1);
  try{
   const authoritative=store.school?await searchSchoolLibrarySources(store,base.id,search):undefined;
   const ids=authoritative?new Set(authoritative.items.map(item=>item.resourceId)):await searchEntries(store,user,base.id,search);
   if(activeBase.current!==base.id||latest.current!==store)return;
   const next=store.school?store:recordKnowledgeIds(store,user,base.id,ids);
   if(next!==store&&!(await commit(next,'检索测试完成')))return;
   setServerSearch(authoritative);setExecuted(search.trim());setHits(new Map(base.entries.filter(e=>ids.has(e.id)).map(e=>[e.id,e.updatedAt])));
  }catch(e){notify(e instanceof Error?e.message:'存储失败，本次操作未保存')}finally{setSearching(false)}
 }}>开始检索</button>{store.school&&<p className="muted">按本知识库当前授权的原文检索。{executed&&serverSearch?.degraded.includes('vector')?'本次向量模型不可用，已降级检索。':''}</p>}{!store.school&&<p className="muted">当前使用本地已启用、授权有效的文本匹配；向量检索、RRF融合与正式索引服务尚未接入。</p>}{executed&&(matches.length?<><p className="muted">命中 {matches.length} 份资料</p>{matches.slice((resultCurrent-1)*10,resultCurrent*10).map(e=><div className="knowledge-result" key={e.id}><b>{e.title}</b>{store.school?(()=>{const resource=store.schoolAssets?.resources.find(r=>r.resourceId===e.id&&r.available&&r.indexed&&r.library?.libraryId===base.id),hit=resource&&serverSearch?.items.find(item=>item.resourceId===e.id&&item.revision===resource.revision);return hit?<p><small>{hit.location}</small> · {hit.text}</p>:null})():<HitPreview store={store} entry={e} query={executed}/>}<button onClick={()=>openDetail(e,true)}>查看来源</button></div>)}{resultPages>1&&<div className="knowledge-pagination"><small>第 {resultCurrent}/{resultPages} 页</small><div className="actions"><button disabled={resultCurrent<=1} onClick={()=>setResultPage(resultCurrent-1)}>上一页</button><button disabled={resultCurrent>=resultPages} onClick={()=>setResultPage(resultCurrent+1)}>下一页</button></div></div>}</>:<p className="knowledge-empty">未找到匹配资料</p>)}<div className="modal-actions"><button onClick={()=>setTesting(false)}>关闭</button></div></div></div>}
 {entry&&base&&<div className="overlay" onClick={closeDetail}><div className="modal knowledge-wide-modal" role="dialog" aria-modal="true" aria-label="资料详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{entry.title}</h2><button aria-label="关闭资料详情" onClick={closeDetail}>×</button></div><div className="knowledge-info">{[['来源',entry.sourceType],['使用范围',entry.targetAvatarId===undefined?'关联分身':avatars.find(a=>a.id===entry.targetAvatarId)?.name||'指定分身'],['格式',kind(entry)],['大小',entry.size?Math.ceil(entry.size/1024)+' KB':'—'],['创建人',store.users.find(u=>u.id===entry.createdBy)?.name||'—'],['创建时间',date(entry.createdAt)],['更新人',store.users.find(u=>u.id===entry.updatedBy)?.name||'—'],['更新时间',date(entry.updatedAt)],['来源版本',entry.sourceVersion||'—'],['测试命中次数',entry.hitCount||0],['处理状态',entryStatus(entry)],['启用状态',!allowed?'不可用':entry.enabled?'已启用':'已停用']].map(([k,v])=><div key={k}><small>{k}</small><span>{v}</span></div>)}</div>{!!dependentProducts(base.id,entry.id)&&<p className="notice">此资料已授权给 {dependentProducts(base.id,entry.id)} 个已发布或待审核服务。单条授权的版本变更后需重新确认，整库授权会自动同步有效资料。</p>}{body.error?<p role="alert">{body.error}<button onClick={body.retry}>重试</button></p>:body.loading?<p role="status">加载中…</p>:allowed?<>{entry.indexLimited&&<p className="notice">当前仅解析部分页面或行列，未解析内容不会参与检索。可拆分原文件后重新添加。</p>}{previewCourse&&<button onClick={()=>setPreview(true)}>查看原始文件</button>}{entry.sourceMaterials.length>0&&<p>原始来源：{entry.sourceMaterials.join('、')}</p>}{store.school?(entryResource?<SchoolLibraryFragments key={entryResource.resourceId+':'+entryResource.revision} me={store.school} resource={entryResource}/>:<p>当前资料不可用。</p>):<><h3>解析分段（{knowledgeSegments(entry).length}）</h3>{knowledgeSegments(entry).slice((segmentPage-1)*10,segmentPage*10).map((s,i)=><div className={'knowledge-result learning-document-content'+((segmentPage-1)*10+i===hitSegment?' knowledge-hit-segment':'')} key={i}><b>{s.label}{(segmentPage-1)*10+i===hitSegment?' · 命中分段':''}</b><ModelTestResponse text={s.text} organize studyHeadings/></div>)}{knowledgeSegments(entry).length>10&&<div className="knowledge-pagination"><small>第 {segmentPage}/{Math.ceil(knowledgeSegments(entry).length/10)} 页</small><button disabled={segmentPage<=1} onClick={()=>setSegmentPage(p=>p-1)}>上一页</button><button disabled={segmentPage*10>=knowledgeSegments(entry).length} onClick={()=>setSegmentPage(p=>p+1)}>下一页</button></div>}</>}</>:<p className="notice">{refreshSource?'来源已有新版本，更新快照后可继续检索。':entryStatus(entry)==='来源版本待核实'?'资料版本待核实，暂不展示或检索原文。请核对来源并更新快照。':'原资料授权已失效，不再展示或检索原文。'}</p>}<div className="modal-actions">{refreshSource&&<button onClick={()=>{setRefreshError('');setRefreshOpen(true)}}>更新来源快照</button>}{allowed&&body.data&&entry.sourceType==='手工文本'&&<button onClick={()=>{setTextEditError('');setTextEdit({id:entry.id,title:entry.title,content:entry.content,updatedAt:entry.updatedAt})}}>编辑文本</button>}<button className="knowledge-danger" onClick={()=>setEntryToRemove(entry.id)}>删除资料</button><button onClick={closeDetail}>{fromSearch?'返回检索结果':'关闭'}</button></div></div></div>}{preview&&previewCourse&&entry&&<CourseDocumentPreview course={previewCourse} name={entry.title} onClose={()=>setPreview(false)}/>}
 {refreshOpen&&base&&entry&&<div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-label="更新来源快照"><div className="modal-head"><h2>更新来源快照</h2><button aria-label="关闭更新确认" disabled={refreshBusy} onClick={()=>setRefreshOpen(false)}>×</button></div><p>将使用当前有权访问的最新来源替换「{entry.title}」的内容，并重新分段。原条目及分身关联保持不变。</p>{refreshError&&<p role="alert" className="knowledge-danger">{refreshError}</p>}<div className="modal-actions"><button disabled={refreshBusy} onClick={()=>setRefreshOpen(false)}>取消</button><button className="primary" disabled={refreshBusy} onClick={()=>void runRefresh()}>{refreshBusy?'更新中…':'确认更新'}</button></div></div></div>}
 {textEdit&&base&&<div className="overlay"><div className="modal knowledge-wide-modal" role="dialog" aria-modal="true" aria-label="编辑手工文本">
 <div className="modal-head"><h2>编辑手工文本</h2><button aria-label="关闭文本编辑" onClick={closeTextEdit}>×</button></div>
 <label className="field">标题<input maxLength={200} value={textEdit.title} onChange={e=>{setTextEdit({...textEdit,title:e.target.value});setTextEditError('')}}/></label>
 <label className="field">正文<textarea className="note-edit-content" maxLength={100000} value={textEdit.content} onChange={e=>{setTextEdit({...textEdit,content:e.target.value});setTextEditError('')}}/></label>
 <p className="muted">保存后重新分段，关联知识库的分身将使用更新后的文本。{base&&dependentProducts(base.id,textEdit.id)?' 单条授权需重新确认，整库授权自动同步。':''}</p>
 {textEditError&&<p role="alert" className="knowledge-danger">{textEditError}</p>}
 <div className="modal-actions"><button onClick={closeTextEdit}>取消</button><button className="primary" disabled={busy||!textEdit.title.trim()||!textEdit.content.trim()||base.entries.some(e=>e.id===textEdit.id&&e.title===textEdit.title.trim()&&matchesEntryText(e,textEdit.content.trim()))} onClick={async()=>{
  const next=updateKnowledgeText(store,user,base.id,textEdit.id,textEdit);
  if(next===store){setTextEditError('资料已变更、重复或无法编辑，请关闭后重新打开核对。');return}
  setBusy(true);
  try{await saveBodies(next,store,'文本已更新');setTextEdit(null);setTextEditError('')}
  catch(e){setTextEditError(e instanceof Error?e.message:'存储失败，本次操作未保存')}finally{setBusy(false)}
 }}>保存文本</button></div>
 </div></div>}
 {entryToRemove&&entry&&base&&entryToRemove===entry.id&&<div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-label="删除资料确认"><div className="modal-head"><h2>删除资料</h2><button aria-label="关闭删除确认" onClick={()=>setEntryToRemove('')}>×</button></div><p>删除「{entry.title}」及其本地分段后，所有关联分身将不再检索这份资料。不会删除原始课程资料、笔记或学习产物。{dependentProducts(base.id,entry.id)?' 关联服务将停止检索已删除的资料。':''}</p><div className="modal-actions"><button onClick={()=>setEntryToRemove('')}>取消</button><button className="knowledge-danger" disabled={busy} onClick={()=>deleteEntry(entry)}>确认删除</button></div></div></div>}
 {remove&&base&&<div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-label="删除知识库确认" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>删除知识库</h2><button aria-label="关闭删除知识库确认" onClick={()=>setRemove(false)}>×</button></div><p>将删除 {base.name} 的 {base.entries.length} 项资料、分段和 {attached(base.id).length} 个分身的关联关系，不删除原始课程资料、笔记、学习产物或分身。{dependentProducts(base.id)?' 关联服务将停止检索已删除的资料。':''}</p><label className="field">输入知识库名称确认<input value={confirmName} onChange={e=>setConfirmName(e.target.value)}/></label><div className="modal-actions"><button onClick={()=>setRemove(false)}>取消</button><button disabled={busy||confirmName!==base.name} onClick={async()=>{if(await commit(removeKnowledge(store,user,base.id),'知识库已删除')){setRemove(false);setSelected('');reset()}}}>确认删除</button></div></div></div>}
 </div>
}
