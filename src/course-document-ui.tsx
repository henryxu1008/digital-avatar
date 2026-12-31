import {newEditionId,useSchoolEditions} from './school-editions';
import {uploadOriginal} from './school-assets';
import {parse} from './course-file-reader';
import {courseDisplayLabel} from './course-display';
import {persistResourceEdit} from './local-persistence';
import {useEffect,useMemo,useRef,useState} from 'react';
import type {Course,Store,User} from './identity';
import {saveCourseMaterialForClasses,removeCourseMaterialFromClasses,materialSharingClassIds,scopedState} from './identity';
import {listedMaterialLocation,materialLocation} from './course-materials';
import {fileKind} from './course-file-meta';
import type {MaterialAsset,DocumentSection} from './course-file-meta';
import {loadCourseFile,openPdf,prepareCourseFile,discardCourseFile,releaseCourseFile,checkCourseFiles,LOCAL_FILE_LIMIT} from './course-files';
import {locateStudioEvidence} from './studio-citation-location';
import {materialSections,materialReferenceCount} from './course-materials';
import './course-library.css';
import {useDialogKeyboard} from './use-dialog-keyboard';
type Loaded=Awaited<ReturnType<typeof loadCourseFile>>;
function PdfPage({doc,page,zoom,fitWidth,onError}:{doc:Loaded;page:number;zoom:number;fitWidth?:number;onError:(s:string)=>void}){
 const canvas=useRef<HTMLCanvasElement>(null);useEffect(()=>{let cancelled=false,pdf:Awaited<ReturnType<typeof openPdf>>|undefined,task:ReturnType<Awaited<ReturnType<Awaited<ReturnType<typeof openPdf>>['getPage']>>['render']>|undefined;
 (async()=>{pdf=await openPdf(doc.blob);if(cancelled){await pdf.destroy();return}const p=await pdf.getPage(page);if(cancelled||!canvas.current)return;const baseWidth=p.getViewport({scale:1}).width,fit=fitWidth?Math.min(1,fitWidth/baseWidth):1;const vp=p.getViewport({scale:Math.min(2.5,zoom*fit)}),el=canvas.current;el.width=Math.ceil(vp.width);el.height=Math.ceil(vp.height);const ctx=el.getContext('2d');if(!ctx)throw new Error('浏览器不支持画布预览');task=p.render({canvasContext:ctx,viewport:vp});await task.promise})().catch(e=>{if(!cancelled)onError(e instanceof Error?e.message:'PDF 渲染失败')});
 return()=>{cancelled=true;task?.cancel();if(pdf)void pdf.destroy().catch(()=>{})}
 },[doc,page,zoom,fitWidth]);return <canvas ref={canvas} className="document-pdf-page" aria-label={'PDF 第 '+page+' 页'}/>;
}
function SectionContent({section,zoom}:{section:DocumentSection;zoom:number}){return <div className="document-sheet" style={{fontSize:14*zoom}}>{section.rows?<div className="document-table-scroll"><table><tbody>{section.rows.map((row,i)=><tr key={i}><th>{i+1}</th>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>:section.text?<div className="document-extracted-text">{section.text}</div>:<p className="muted">此页未提取到文本；图像、图形和复杂排版需正式文档渲染服务。</p>}</div>}
function PageJump({page,total,onPage}:{page:number;total:number;onPage:(n:number)=>void}){
 const [value,setValue]=useState(String(page)),[invalid,setInvalid]=useState(false);
 useEffect(()=>{setValue(String(page));setInvalid(false)},[page]);
 const apply=()=>{const n=Number(value);if(Number.isInteger(n)&&n>=1&&n<=total){onPage(n);setValue(String(n));setInvalid(false)}else{setValue(String(page));setInvalid(true)}};
 return <span className="document-page-jump"><label>页码 <input aria-label="跳转页码" aria-invalid={invalid} type="number" min={1} max={total} value={value} onChange={e=>{setValue(e.target.value);setInvalid(false)}} onBlur={apply} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();apply()}}}/></label><span>/ {total}</span>{invalid&&<small role="status">请输入 1–{total} 之间的整数</small>}</span>;
}
type LocateChapter=(doc:Loaded,asset:MaterialAsset,label:string,signal:AbortSignal)=>Promise<{page:number;sections?:DocumentSection[]}|undefined>;
export function CourseDocumentPreview({course,name,onClose,onStudy,studyLabel,initialLabel,initialEvidence,locateChapter,archiveInfo,fitToWidth=false}:{course:Course;name:string;onClose:()=>void;onStudy?:(section?:{label:string;text:string})=>void;studyLabel?:string;initialLabel?:string;initialEvidence?:string;locateChapter?:LocateChapter;archiveInfo?:string;fitToWidth?:boolean}){
 const asset=course.materialAssets?.[name];const [loaded,setLoaded]=useState<Loaded|null>(null),[error,setError]=useState(''),[page,setPage]=useState(1),[zoom,setZoom]=useState(1),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0);
 const previewDialog=useDialogKeyboard(true,onClose);
 const [textView,setTextView]=useState(false);
 const [missingChapter,setMissingChapter]=useState(false);
 const body=useRef<HTMLDivElement>(null),[fitWidth,setFitWidth]=useState<number>();
 useEffect(()=>{
  if(!fitToWidth||!body.current)return;
  const el=body.current,measure=()=>{const style=getComputedStyle(el);setFitWidth(Math.max(1,Math.floor(el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight))))};
  measure();const observer=new ResizeObserver(measure);observer.observe(el);return()=>observer.disconnect();
 },[fitToWidth]);
 useEffect(()=>{
  const controller=new AbortController(),{signal}=controller;
  setLoaded(null);setError('');setPage(1);setZoom(1);setTextView(false);setMissingChapter(false);setLoading(true);
  if(!asset){setLoading(false);setError('该资料尚未上传原文，请联系教师补充。');return}
  loadCourseFile(asset).then(async doc=>{
   signal.throwIfAborted();
   const index=initialLabel?doc.sections.findIndex(s=>s.label===initialLabel):0;
   if(initialEvidence){
    const location=locateStudioEvidence(doc,initialEvidence);
    if(location)setPage(location.page);else setMissingChapter(true);
   }else if(index<0&&initialLabel&&locateChapter){
    const chapter=await locateChapter(doc,asset,initialLabel,signal);
    signal.throwIfAborted();
    if(chapter){
     if(chapter.sections)doc={...doc,sections:chapter.sections,pageCount:chapter.sections.length};
     setPage(chapter.page);
    }else setMissingChapter(true);
   }else if(index>=0)setPage(index+1);
   setLoaded(doc);
  }).catch(e=>{if(!signal.aborted)setError(e instanceof Error?e.message:'文件读取失败')})
   .finally(()=>{if(!signal.aborted)setLoading(false)});
  return ()=>controller.abort();
 },[asset?.id,name,initialLabel,initialEvidence,locateChapter,attempt]);
 const total=loaded?(loaded.pageCount||loaded.sections.length):0;const loc=materialLocation(course,name);const section=loaded?.sections[page-1];
 return <div className="overlay document-overlay" onClick={onClose}><div ref={previewDialog} className="modal document-modal" role="dialog" aria-modal="true" aria-label="课程资料预览" onClick={e=>e.stopPropagation()}><div className="modal-head"><div className="document-name"><h2>{name}</h2>{archiveInfo&&<p className="course-archive-badge">归档原文 · 只读 · {archiveInfo}</p>}<p className="muted">{course.name}{loc?' · '+loc.book+' / '+loc.chapter:''}{asset?.demo?' · 演示教材':''}</p></div><button aria-label="关闭预览" onClick={onClose}>×</button></div>
 {loaded&&<div className="document-toolbar">
 {total>1&&(asset?.kind==='xlsx'?<label>工作表 <select aria-label="选择工作表" value={page} onChange={e=>{setPage(Number(e.target.value));setError('')}}>{loaded.sections.map((s,i)=><option key={i} value={i+1}>{s.label}</option>)}</select></label>:<>
 <button aria-label={asset?.kind==='pptx'?'上一张':'上一页'} disabled={page<=1} onClick={()=>{setPage(p=>p-1);setError('')}}>‹</button>
 <PageJump page={page} total={total} onPage={n=>{setPage(n);setError('')}}/>
 <button aria-label={asset?.kind==='pptx'?'下一张':'下一页'} disabled={page>=total} onClick={()=>{setPage(p=>p+1);setError('')}}>›</button></>)}
 {fitToWidth&&asset?.kind==='pdf'&&<button type="button" aria-pressed={textView} onClick={()=>{setTextView(v=>!v);setError('')}}>{textView?'页面预览':'查看提取文本'}</button>}
 {total>1&&<span className="document-toolbar-divider"/>}<button aria-label="缩小" disabled={zoom<=.5} onClick={()=>setZoom(z=>Math.max(.5,z-.25))}>−</button><span>{Math.round(zoom*100)}%</span><button aria-label="放大" disabled={zoom>=2} onClick={()=>setZoom(z=>Math.min(2,z+.25))}>＋</button></div>}
 {loaded&&missingChapter&&<small role="status" className="document-preview-note">未能定位引用“{initialLabel}”，请在原文中核对。</small>}
 {loaded&&asset?.kind!=='pdf'&&<small className="document-preview-note">真实文件的正文 / 数据预览，不保证原始版式；表格最多显示每个工作表前 2000 行、100 列。</small>}
 {loaded&&asset?.kind==='xlsx'&&loaded.indexLimited&&<small className="document-preview-note" role="status">部分行或列超出解析范围，未纳入知识库检索。</small>}
 {loaded&&fitToWidth&&asset?.kind==='pdf'&&(textView||loaded.indexLimited)&&<small className="document-preview-note">{loaded.indexLimited?'文本索引仅覆盖前 200 页，完整原文仍可翻阅。':'知识库使用提取文本进行检索，扫描图片需先进行 OCR。'}</small>}
 <div ref={body} className="document-preview-body" aria-busy={loading}>{loading?<p className="muted">正在读取原文…</p>:error?<><p role="alert">{error}</p>{asset&&<button onClick={()=>setAttempt(n=>n+1)}>重新读取</button>}</>:loaded&&asset?.kind==='pdf'&&!textView?<PdfPage doc={loaded} page={page} zoom={zoom} fitWidth={fitWidth} onError={setError}/>:section?.text.trim()||section?.rows?<SectionContent section={section} zoom={zoom}/>:<p className="muted">{textView?'此页没有可检索文本，可能是扫描图片或超出索引范围。':'暂无可读取内容'}</p>}</div>
 {onStudy&&<div className="modal-actions"><button className="primary" disabled={!loaded||!!error||!!studyLabel&&!section?.text.trim()} onClick={()=>onStudy(section)}>{studyLabel||'AI学习'}</button></div>}</div></div>;
}
type Draft={original?:string;name:string;book:string;chapter:string;classIds:string[];file?:File;requiresFile?:boolean};
export function TeacherCourseFiles({store,user,courseId,onCourse,setStore,notify}:{store:Store;user:User;courseId:number;onCourse:(n:number)=>void;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const courses=scopedState(store,user).courses,course=courses.find(c=>c.id===courseId)||courses[0];
 const remote=useSchoolEditions(store.school,course?.id,'material',notify);
 const opened=useRef(store.school),item=useRef(''),currentUpload=useRef<AbortController|undefined>(undefined);
 useEffect(()=>()=>currentUpload.current?.abort(),[]);
 const classOptions=course?(course.courseGroupId?courses.filter(c=>c.courseGroupId===course.courseGroupId&&(!store.school||c.semester===course.semester)&&!c.teachingCancellation):[course]):[];
 const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const [draft,setDraft]=useState<Draft|null>(null),[preview,setPreview]=useState(''),[archivePreview,setArchivePreview]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');const latest=useRef({store,user,courseId:course?.id});latest.current={store,user,courseId:course?.id};
 const [book,setBook]=useState(''),[chapter,setChapter]=useState(''),[query,setQuery]=useState(''),[kind,setKind]=useState('全部'),[page,setPage]=useState(0);
 const [archiveQuery,setArchiveQuery]=useState(''),[archivePage,setArchivePage]=useState(0);
 const archive=(store.courseMaterialArchive||[]).filter(a=>a.courseId===course?.id),archived=archive.find(a=>a.asset.id===archivePreview);
 const matchingArchive=archive.filter(a=>[a.name,a.location?.book,a.location?.chapter].join(' ').toLowerCase().includes(archiveQuery.trim().toLowerCase()));
 const archiveLast=Math.max(0,Math.ceil(matchingArchive.length/8)-1),archiveCurrent=Math.min(archivePage,archiveLast);
 const [fileChecks,setFileChecks]=useState<Record<string,'ready'|'missing'|'error'>>({}),[checkVersion,setCheckVersion]=useState(0);
 const outline=useMemo(()=>course?materialSections(course):{books:[],unassigned:[]},[course?.materials,course?.materialOutline]);
 const selectedBook=outline.books.find(b=>b.book===book);
 const referenceCount=draft?.original&&course?materialReferenceCount(store,course.id,draft.original):0;
 const originalLocation=draft?.original&&course?materialLocation(course,draft.original):undefined;
 const unchanged=!!draft?.original&&!draft.file&&!draft.requiresFile&&draft.name===draft.original&&draft.book===(originalLocation?.book||'')&&draft.chapter===(originalLocation?.chapter||'')&&JSON.stringify([...draft.classIds].sort())===JSON.stringify(materialSharingClassIds(store,course!.id,draft.original).sort());
 const filtered=useMemo(()=>(course?.materials||[]).filter(m=>{
  const loc=course&&listedMaterialLocation(course,m),matchesBook=book==='__unassigned__'?!loc:!book||loc?.book===book;
  return matchesBook&&(!chapter||loc?.chapter===chapter)&&(kind==='全部'||fileKind(m)===kind)&&[m,loc?.book,loc?.chapter].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 }),[course?.materials,course?.materialOutline,book,chapter,kind,query]);
 const pageSize=10,lastPage=Math.max(0,Math.ceil(filtered.length/pageSize)-1),currentPage=Math.min(page,lastPage);
 const visibleFiles=filtered.slice(currentPage*pageSize,(currentPage+1)*pageSize);
 const visibleArchive=matchingArchive.slice(archiveCurrent*8,(archiveCurrent+1)*8);
 const assetSignature=JSON.stringify([...visibleFiles.flatMap(m=>course?.materialAssets?.[m]?[course.materialAssets[m]]:[]),...visibleArchive.map(a=>a.asset)]);
 useEffect(()=>{
  let active=true;setFileChecks({});
  void checkCourseFiles(JSON.parse(assetSignature)).then(checks=>{if(active)setFileChecks(checks)});
  return()=>{active=false};
 },[assetSignature,checkVersion]);
 const resetFilters=()=>{setBook('');setChapter('');setQuery('');setKind('全部');setPage(0)};
 const upload=()=>{opened.current=store.school;item.current=newEditionId();if(course)setDraft({name:'',book:selectedBook?.book||'',chapter:chapter||'',classIds:[course.classId]});setError('')};
 const closeDraft=()=>{if(busy)return;const original=draft?.original&&course?materialLocation(course,draft.original):undefined;
const changed=draft&&(JSON.stringify([...draft.classIds].sort())!==JSON.stringify((draft.original&&course?materialSharingClassIds(store,course.id,draft.original):[course?.classId]).sort())||draft.file||draft.name!==(draft.original||'')||draft.book!==(draft.original?original?.book||'':selectedBook?.book||'')||draft.chapter!==(draft.original?original?.chapter||'':chapter||''));
  if(changed&&!window.confirm('放弃当前资料配置？'))return;setDraft(null);setError('')};
 const draftDialog=useDialogKeyboard(!!draft,closeDraft);
 const edit=(name:string,requiresFile=false)=>{opened.current=store.school;item.current='';const loc=course&&materialLocation(course,name);if(course)setDraft({original:name,name,book:loc?.book||'',chapter:loc?.chapter||'',classIds:materialSharingClassIds(store,course.id,name),requiresFile});setError('')};
 const save=async()=>{if(!draft||!course||busy)return;if(!draft.classIds.length){setError('请至少选择一个关联班级。');return}if(draft.requiresFile&&!draft.file){setError('请重新选择文件以补充原文');return}const name=draft.name.trim();if(!name||!fileKind(name)||!!draft.book.trim()!==!!draft.chapter.trim()){setError('请填写带扩展名的有效文件名称，书籍与章节需同时填写或同时留空');return}if(course.materials.includes(name)&&name!==draft.original){setError('本课程已有同名资料，请更换名称或编辑现有资料');return}if(!draft.file&&(!draft.original||!course.materialAssets?.[draft.original])){setError('请选择真实文件');return}if(draft.file&&fileKind(draft.file.name)!==fileKind(name)){setError('文件类型与资料名称不一致');return}
  const old=draft.original?course.materialAssets?.[draft.original]:undefined;
  if(draft.file&&referenceCount>0&&!window.confirm('替换后新请求使用新原文，已关联的旧原文将归档。确认继续？'))return;
  setBusy(true);setError('');
  let asset:MaterialAsset|undefined;
  try{
   if(store.school){
    const selected=classOptions.filter(c=>draft.classIds.includes(c.classId)).map(c=>c.id);
    const prior=remote.rows.find(r=>r.content.kind==='material'&&r.content.name===draft.original);
    if(draft.original&&!prior)throw Error('校方导入资料由发布方维护。');
    const previous=prior?.content.kind==='material'?prior.content:undefined;
    let fileId=previous?.fileId,text=previous?.text;
    if(draft.file){
     if(!draft.file.size||draft.file.size>LOCAL_FILE_LIMIT)throw Error('本地预览版仅支持 25MB 以内的非空文件');
     const {signal}=currentUpload.current=new AbortController();
     const document=await parse(draft.file,fileKind(name)!);
     text=document.sections.map(s=>s.text).join('\n').trim();
     if(!text||text.length>100000)throw Error('课程正文须在 1 至 100000 字之间，请拆分或更换可提取正文的文件。');
     const upload=await uploadOriginal(store.school,draft.file,'knowledge',signal);
     fileId=upload.fileId;
    }
    if(!fileId||!text||!mounted.current)return;
    const content={kind:'material' as const,name,book:draft.book.trim(),chapter:draft.chapter.trim(),fileId,text};
    if(await remote.commit(opened.current,prior?.id??item.current,prior?.version??0,content,false,selected)){
     setDraft(null);notify('资料已发布');
    }
    return;
   }
   if(draft.file)asset=await prepareCourseFile(draft.file);
   if(!mounted.current)throw new Error("资料配置已关闭，未发布");
   const current=latest.current;
   if(current.courseId!==course.id||current.user.id!==user.id)throw new Error('课程已切换，请重新提交');
   const currentCourse=current.store.courses.find(c=>c.id===course.id);
   if(draft.original&&old?.id!==currentCourse?.materialAssets?.[draft.original]?.id)throw new Error('数据已在其他页面更新，请刷新后重新确认。');
   const next=saveCourseMaterialForClasses(current.store,current.user,{courseId:course.id,classIds:draft.classIds,original:draft.original,name,book:draft.book,chapter:draft.chapter,asset});
   if(next===current.store)throw new Error('未发布，请检查课程授权、重名与文件类型');
   // Once persistence starts, even an interrupted write may own the upload.
   // Release its lease and let the committed reference index decide cleanup.
   const staged=asset;asset=undefined;
   try{
    const compact=await persistResourceEdit(next,current.store);
    setStore(compact);
    if(mounted.current){setDraft(null);notify('资料已发布 · 原文已保存到此设备')}
   }finally{if(staged)releaseCourseFile(staged)}
  }catch(e){
   if(asset)await discardCourseFile(asset).catch(()=>{});
   if(mounted.current)setError(e instanceof Error?e.message:'文件保存失败');
  }finally{if(mounted.current)setBusy(false)}
 };
 const remove=async(name:string)=>{
  if(busy||!course||!window.confirm(`确认从 ${materialSharingClassIds(store,course.id,name).length} 个关联班级移除此资料？已有引用的原文将归档。`))return;
  if(store.school){
   const prior=remote.rows.find(r=>r.content.kind==='material'&&r.content.name===name);
   if(!prior||prior.content.kind!=='material')return notify('校方导入资料由发布方维护。');
   if(await remote.commit(store.school,prior.id,prior.version,prior.content,true,prior.targets))notify('资料已从当前课程移除');
   return;
  }
  const next=removeCourseMaterialFromClasses(store,user,course.id,name);
  if(next===store){notify('删除失败，请检查权限');return}
  setBusy(true);
  try{
   const compact=await persistResourceEdit(next,store);
   setStore(compact);
   if(mounted.current)notify('资料已从当前课程移除');
  }catch(e){if(mounted.current)notify(e instanceof Error?e.message:'删除失败，请检查权限')}
  finally{if(mounted.current)setBusy(false)}
 };
 const selectFile=(file?:File)=>{if(!draft||!file)return;
  if(!fileKind(file.name)||!file.size||file.size>LOCAL_FILE_LIMIT){setDraft({...draft,file:undefined});setError('请选择不超过 25MB 的非空 PDF、DOCX、PPTX 或 XLSX 文件');return}
  if(draft.original&&fileKind(file.name)!==fileKind(draft.name)){setDraft({...draft,file:undefined});setError('替换文件须与资料名称的格式一致');return}
  setDraft({...draft,file,name:draft.original?draft.name:file.name});setError('')
 };
 return <><div className="course-library"><div className="course-library-heading"><div><h1>教材与资料</h1><p>管理课程文件与章节，发布后供授权学生学习和课程服务引用。</p></div>{course&&<button className="primary" disabled={busy} onClick={upload}>＋ 上传资料</button>}</div>
 {!course?<section className="course-library-empty">暂无授权课程</section>:<>
 <div className="course-library-course"><label>当前课程 <select aria-label="教材所属课程" value={course.id} disabled={busy} onChange={e=>{setDraft(null);setPreview('');setArchivePreview('');setArchiveQuery('');setArchivePage(0);resetFilters();onCourse(Number(e.target.value))}}>{courses.map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select></label><span>资料按上传时选择的班级展示</span></div>
 <div className="course-library-layout"><nav className="course-library-outline" aria-label="书籍与章节"><h2>书籍与章节</h2><button className={!book?'active':''} aria-pressed={!book} onClick={()=>{setBook('');setChapter('');setPage(0)}}>全部资料 <small>{course.materials.length}</small></button>
 {outline.books.map(b=><div className="course-library-book" key={b.book}><button className={book===b.book&&!chapter?'active':''} aria-pressed={book===b.book&&!chapter} onClick={()=>{setBook(b.book);setChapter('');setPage(0)}}>{b.book}<small>{b.chapters.reduce((n,c)=>n+c.files.length,0)}</small></button>
 {book===b.book&&<div className="course-library-chapters">{b.chapters.map(c=><button key={c.chapter} className={chapter===c.chapter?'active':''} aria-pressed={chapter===c.chapter} onClick={()=>{setChapter(c.chapter);setPage(0)}}>{c.chapter}<small>{c.files.length}</small></button>)}</div>}</div>)}
 {!!outline.unassigned.length&&<button className={book==='__unassigned__'?'active':''} aria-pressed={book==='__unassigned__'} onClick={()=>{setBook('__unassigned__');setChapter('');setPage(0)}}>未归类 <small>{outline.unassigned.length}</small></button>}
 </nav><section className="course-library-list"><div className="course-library-list-heading"><div><h2>{chapter||selectedBook?.book||(book==='__unassigned__'?'未归类资料':'课程资料')}</h2><p>共 {filtered.length} 份资料</p></div></div>
 <div className="course-library-filters"><input aria-label="搜索课程资料" placeholder="搜索资料、书籍或章节" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/><select aria-label="文件类型" value={kind} onChange={e=>{setKind(e.target.value);setPage(0)}}>{['全部','pdf','docx','pptx','xlsx'].map(k=><option value={k} key={k}>{k==='全部'?'全部类型':k.toUpperCase()}</option>)}</select>{(book||query||kind!=='全部')&&<button onClick={resetFilters}>清除筛选</button>}</div>
 {!!filtered.length&&<div className="course-library-table"><table><thead><tr><th>资料名称</th><th>所属书籍 / 章节</th><th>状态</th><th>操作</th></tr></thead><tbody>{visibleFiles.map(m=>{
  const a=course.materialAssets?.[m],loc=listedMaterialLocation(course,m),state=a?fileChecks[a.id]:'missing';
  return <tr key={m}><td data-label="资料名称"><span className="course-file-type">{fileKind(m)?.toUpperCase()||'文件'}</span><b>{m}</b>{course.sharedMaterialNames?.includes(m)&&<small>关联 {materialSharingClassIds(store,course.id,m).length} 个班级</small>}<small>{a?.demo?'演示教材':a?Math.ceil(a.size/1024)+' KB':'缺少原文'}</small></td>
   <td data-label="所属书籍 / 章节">{loc?<><b>{loc.book}</b><small>{loc.chapter}</small></>:<small>未归类</small>}</td>
   <td data-label="状态"><span className={'course-file-status '+(!a?'pending':'')}>{state==='ready'?'已发布':state==='missing'?'待补充原文':state==='error'?'检查失败':'检查中'}</span><small>{state==='ready'?'本地原文':state==='missing'?'需重新上传':state==='error'?'浏览器存储不可用':'正在检查本地文件'}</small></td>
   <td data-label="操作"><div className="course-file-actions">{state==='ready'&&<button onClick={()=>setPreview(m)}>预览</button>}{state==='missing'?<button disabled={busy} onClick={()=>edit(m,true)}>补充原文</button>:<button onClick={()=>edit(m)} disabled={busy||!state||state==='error'}>编辑信息</button>}<button className="danger" disabled={busy} onClick={()=>void remove(m)}>删除</button></div></td></tr>
 })}</tbody></table></div>}
 {Object.values(fileChecks).includes('error')&&<p role="alert">无法检查浏览器文件。 <button onClick={()=>setCheckVersion(n=>n+1)}>重新检查</button></p>}
 {!filtered.length&&<div className="course-library-empty"><p>{course.materials.length?'暂无匹配资料':'本课程暂无资料'}</p><button type="button" onClick={course.materials.length?resetFilters:upload}>{course.materials.length?'清除筛选':'上传资料'}</button></div>}
 {lastPage>0&&<div className="course-library-pagination"><span>第 {currentPage+1} / {lastPage+1} 页</span><button disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>上一页</button><button disabled={currentPage===lastPage} onClick={()=>setPage(currentPage+1)}>下一页</button></div>}
 </section></div><p className="course-library-note">本地预览版：文件保存在当前浏览器，单文件最大 25MB。跨设备存储、500MB 上传及正式索引服务待接入。</p></>}</div>
{draft&&course&&<div className="overlay" onClick={closeDraft}><div ref={draftDialog} className="modal" role="dialog" aria-modal="true" aria-label="课程资料配置" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{draft.original?'编辑资料信息':'上传课程资料'}</h2><button aria-label="关闭资料配置" disabled={busy} onClick={closeDraft}>×</button></div><label className="field document-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy){if(e.dataTransfer.files.length!==1){setDraft({...draft,file:undefined});setError('请一次选择一个文件')}else selectFile(e.dataTransfer.files[0])}}}>{draft.requiresFile?'补充原文（必选）':draft.original?'替换文件（选填）':'选择文件或拖拽到此处'}<input aria-label="课程资料文件" type="file" accept=".pdf,.docx,.pptx,.xlsx" disabled={busy} onChange={e=>{selectFile(e.target.files?.[0]);e.target.value=''}}/><small>{draft.file?draft.file.name+' · '+Math.ceil(draft.file.size/1024)+' KB':'PDF、DOCX、PPTX、XLSX；本地最大25MB'}</small></label>{draft.file&&<button type="button" disabled={busy} onClick={()=>{setDraft({...draft,file:undefined});setError('')}}>取消选中文件</button>}<fieldset className="course-material-class-picker"><legend>关联班级 · 已选 {draft.classIds.length} 个</legend><p>选择可查看此资料的班级，可多选。</p><div className="course-material-class-options">{classOptions.map(c=>{const cls=store.classes.find(b=>b.id===c.classId);return <label key={c.id}><input type="checkbox" disabled={busy} checked={draft.classIds.includes(c.classId)} onChange={e=>setDraft({...draft,classIds:e.target.checked?[...draft.classIds,c.classId]:draft.classIds.filter(id=>id!==c.classId)})}/><span>{cls?.name||c.classId}<small>{c.classId}</small></span></label>})}</div></fieldset><label className="field">资料名称<input maxLength={180} readOnly={referenceCount>0} disabled={busy} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>{referenceCount>0&&<p className="course-library-note">此资料已有 {referenceCount} 条关联记录，文件名称保持不变。书籍和章节仍可调整。</p>}<label className="field">所属书籍<input list="course-library-books" maxLength={100} disabled={busy} value={draft.book} onChange={e=>setDraft({...draft,book:e.target.value})}/></label><label className="field">所属章节<input list="course-library-chapters" maxLength={100} disabled={busy} value={draft.chapter} onChange={e=>setDraft({...draft,chapter:e.target.value})}/></label><datalist id="course-library-books">{outline.books.map(b=><option key={b.book} value={b.book}/>)}</datalist><datalist id="course-library-chapters">{(outline.books.find(b=>b.book===draft.book)?.chapters||[]).map(c=><option key={c.chapter} value={c.chapter}/>)}</datalist>{error&&<p role="alert">{error}</p>}<div className="modal-actions"><button disabled={busy} onClick={closeDraft}>取消</button><button className="primary" disabled={busy||unchanged||!draft.classIds.length} onClick={save}>{busy?'正在解析并保存…':draft.original&&!draft.file&&!draft.requiresFile?'保存修改':'保存并发布'}</button></div></div></div>}
 {course&&archive.length>0&&<details className="course-library-archive"><summary>已归档原文 · {archive.length} 个版本</summary><p className="muted">仅授权教师可查看，归档版本不参与新答疑。</p>
 <label className="course-archive-search">搜索归档 <input value={archiveQuery} onChange={e=>{setArchiveQuery(e.target.value);setArchivePage(0)}} placeholder="搜索名称、书籍或章节"/></label>
 {visibleArchive.map(a=><div className="course-archive-row" key={a.asset.id}><div><b>{a.name}</b><small>{[a.location?.book,a.location?.chapter].filter(Boolean).join(' / ')||'未归类'} · {new Date(a.archivedAt).toLocaleString('zh-CN',{hour12:false})}</small></div>
 {fileChecks[a.asset.id]==='ready'?<button onClick={()=>setArchivePreview(a.asset.id)}>查看归档</button>:<small>{fileChecks[a.asset.id]==='missing'?'本机原文缺失':fileChecks[a.asset.id]==='error'?'检查失败':'检查中'}</small>}</div>)}
 {!matchingArchive.length&&<p className="muted">暂无匹配的归档。</p>}
 {archiveLast>0&&<div className="course-library-pagination"><span>第 {archiveCurrent+1} / {archiveLast+1} 页</span><button disabled={!archiveCurrent} onClick={()=>setArchivePage(archiveCurrent-1)}>上一页</button><button disabled={archiveCurrent===archiveLast} onClick={()=>setArchivePage(archiveCurrent+1)}>下一页</button></div>}</details>}
 {course&&archived&&<CourseDocumentPreview course={{...course,materials:[archived.name],materialAssets:{[archived.name]:archived.asset},materialOutline:archived.location?{[archived.name]:archived.location}:{}}} name={archived.name} archiveInfo={new Date(archived.archivedAt).toLocaleString('zh-CN',{hour12:false})} onClose={()=>setArchivePreview('')}/>}
 {course&&preview&&course.materials.includes(preview)&&<CourseDocumentPreview course={course} name={preview} onClose={()=>setPreview('')}/>}</>;
}
