import {courseAssetInUse} from './course-materials';
import {useEffect,useRef,useState} from 'react';
import type {Course,Store,User} from './identity';
import {saveCourseMaterialForClasses,removeCourseMaterialFromClasses,materialSharingClassIds,scopedState} from './identity';
import {materialLocation} from './course-materials';
import {fileKind} from './course-file-meta';
import type {MaterialAsset,DocumentSection} from './course-file-meta';
import {loadCourseFile,openPdf,prepareCourseFile,discardCourseFile,checkCourseFiles,LOCAL_FILE_LIMIT} from './course-files';
import {materialReferenceCount} from './course-materials';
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
function PptxPage({doc,page,zoom,fitWidth,onError}:{doc:Loaded;page:number;zoom:number;fitWidth?:number;onError:(s:string)=>void}){
 const [nativeDoc,setNativeDoc]=useState<Loaded|null>(null);
 useEffect(()=>{let cancelled=false;setNativeDoc(null);
  (async()=>{const response=await fetch('/api/local-ppt-preview',{method:'POST',headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.presentationml.presentation'},body:doc.blob});if(!response.ok){const result=await response.json().catch(()=>null);throw new Error(result?.error||'本机 PowerPoint 无法生成预览')}const blob=await response.blob();const pdf=await openPdf(blob);const pageCount=pdf.numPages;await pdf.destroy();if(!pageCount)throw new Error('PowerPoint 未导出任何幻灯片');if(!cancelled)setNativeDoc({...doc,blob,pageCount})})().catch(error=>{if(!cancelled)onError(error instanceof Error?error.message:'PPT 原生渲染失败')});
  return()=>{cancelled=true}
 },[doc,onError]);
 if(!nativeDoc)return <p className="document-pptx-loading">正在调用本机 PowerPoint 渲染第 {page} 张幻灯片…</p>;
 return <PdfPage doc={nativeDoc} page={page} zoom={zoom} fitWidth={fitWidth} onError={onError}/>;
}
function PageJump({page,total,onPage}:{page:number;total:number;onPage:(n:number)=>void}){
 const [value,setValue]=useState(String(page)),[invalid,setInvalid]=useState(false);
 useEffect(()=>{setValue(String(page));setInvalid(false)},[page]);
 const apply=()=>{const n=Number(value);if(Number.isInteger(n)&&n>=1&&n<=total){onPage(n);setValue(String(n));setInvalid(false)}else{setValue(String(page));setInvalid(true)}};
 return <span className="document-page-jump"><label>页码 <input aria-label="跳转页码" aria-invalid={invalid} type="number" min={1} max={total} value={value} onChange={e=>{setValue(e.target.value);setInvalid(false)}} onBlur={apply} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();apply()}}}/></label><span>/ {total}</span>{invalid&&<small role="status">请输入 1–{total} 之间的整数</small>}</span>;
}
export function CourseDocumentPreview({course,name,onClose,onStudy,studyLabel,initialLabel,archiveInfo,fitToWidth=false}:{course:Course;name:string;onClose:()=>void;onStudy?:(section?:{label:string;text:string})=>void;studyLabel?:string;initialLabel?:string;archiveInfo?:string;fitToWidth?:boolean}){
 const asset=course.materialAssets?.[name];const [loaded,setLoaded]=useState<Loaded|null>(null),[error,setError]=useState(''),[page,setPage]=useState(1),[zoom,setZoom]=useState(1),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0);
 const previewDialog=useDialogKeyboard(true,onClose);
 const [textView,setTextView]=useState(false);
 const body=useRef<HTMLDivElement>(null),[fitWidth,setFitWidth]=useState<number>();
 useEffect(()=>{
  if(!fitToWidth||!body.current)return;
  const el=body.current,measure=()=>{const style=getComputedStyle(el);setFitWidth(Math.max(1,Math.floor(el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight))))};
  measure();const observer=new ResizeObserver(measure);observer.observe(el);return()=>observer.disconnect();
 },[fitToWidth]);
 useEffect(()=>{let active=true;setLoaded(null);setError('');setPage(1);setZoom(1);setTextView(false);setLoading(true);if(!asset){setLoading(false);setError('该资料尚未上传原文，请联系教师补充。');return}loadCourseFile(asset).then(d=>{if(active){setLoaded(d);if(initialLabel){const index=d.sections.findIndex(s=>s.label===initialLabel);if(index>=0)setPage(index+1)}}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'文件读取失败')}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[asset?.id,name,initialLabel,attempt]);
 const total=loaded?(loaded.pageCount||loaded.sections.length):0;const loc=materialLocation(course,name);const section=loaded?.sections[page-1];
 return <div className="overlay document-overlay" onClick={onClose}><div ref={previewDialog} className="modal document-modal" role="dialog" aria-modal="true" aria-label="课程资料预览" onClick={e=>e.stopPropagation()}><div className="modal-head"><div className="document-name"><h2>{name}</h2>{archiveInfo&&<p className="course-archive-badge">归档原文 · 只读 · {archiveInfo}</p>}<p className="muted">{course.name}{loc?' · '+loc.book+' / '+loc.chapter:''}{asset?.demo?' · 演示教材':''}</p></div><button aria-label="关闭预览" onClick={onClose}>×</button></div>
 {loaded&&<div className="document-toolbar">
 {total>1&&(asset?.kind==='xlsx'?<label>工作表 <select aria-label="选择工作表" value={page} onChange={e=>{setPage(Number(e.target.value));setError('')}}>{loaded.sections.map((s,i)=><option key={i} value={i+1}>{s.label}</option>)}</select></label>:<>
 <button aria-label={asset?.kind==='pptx'?'上一张':'上一页'} disabled={page<=1} onClick={()=>{setPage(p=>p-1);setError('')}}>‹</button>
 <PageJump page={page} total={total} onPage={n=>{setPage(n);setError('')}}/>
 <button aria-label={asset?.kind==='pptx'?'下一张':'下一页'} disabled={page>=total} onClick={()=>{setPage(p=>p+1);setError('')}}>›</button></>)}
 {fitToWidth&&asset?.kind==='pdf'&&<button type="button" aria-pressed={textView} onClick={()=>{setTextView(v=>!v);setError('')}}>{textView?'页面预览':'查看提取文本'}</button>}
 {total>1&&<span className="document-toolbar-divider"/>}<button aria-label="缩小" disabled={zoom<=.5} onClick={()=>setZoom(z=>Math.max(.5,z-.25))}>−</button><span>{Math.round(zoom*100)}%</span><button aria-label="放大" disabled={zoom>=2} onClick={()=>setZoom(z=>Math.min(2,z+.25))}>＋</button></div>}
 {loaded&&asset?.kind==='pptx'&&<small className="document-preview-note">由本机 Microsoft PowerPoint 原生导出后预览，保留原始幻灯片版式。</small>}
 {loaded&&asset?.kind!=='pdf'&&asset?.kind!=='pptx'&&<small className="document-preview-note">真实文件的正文 / 数据预览，不保证原始版式；表格最多显示每个工作表前 2000 行、100 列。</small>}
 {loaded&&asset?.kind==='xlsx'&&loaded.indexLimited&&<small className="document-preview-note" role="status">部分行或列超出解析范围，未纳入知识库检索。</small>}
 {loaded&&fitToWidth&&asset?.kind==='pdf'&&(textView||loaded.indexLimited)&&<small className="document-preview-note">{loaded.indexLimited?'文本索引仅覆盖前 200 页，完整原文仍可翻阅。':'知识库使用提取文本进行检索，扫描图片需先进行 OCR。'}</small>}
 <div ref={body} className="document-preview-body" aria-busy={loading}>{loading?<p className="muted">正在读取原文…</p>:error?<><p role="alert">{error}</p>{asset&&<button onClick={()=>setAttempt(n=>n+1)}>重新读取</button>}</>:loaded&&asset?.kind==='pdf'&&!textView?<PdfPage doc={loaded} page={page} zoom={zoom} fitWidth={fitWidth} onError={setError}/>:loaded&&asset?.kind==='pptx'?<PptxPage doc={loaded} page={page} zoom={zoom} fitWidth={fitWidth} onError={setError}/>:section?.text.trim()||section?.rows?<SectionContent section={section} zoom={zoom}/>:<p className="muted">{textView?'此页没有可检索文本，可能是扫描图片或超出索引范围。':'暂无可读取内容'}</p>}</div>
 {onStudy&&<div className="modal-actions"><button className="primary" disabled={!loaded||!!error||!!studyLabel&&!section?.text.trim()} onClick={()=>onStudy(section)}>{studyLabel||'AI学习'}</button></div>}</div></div>;
}
type Draft={courseId?:number;original?:string;name:string;book:string;chapter:string;classIds:string[];file?:File;requiresFile?:boolean};
export function TeacherCourseFiles({store,user,courseId,onCourse,setStore,notify}:{store:Store;user:User;courseId:number;onCourse:(n:number)=>void;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const courses=scopedState(store,user).courses,course=courses.find(c=>c.id===courseId)||courses[0];
 const classOptions=course?(course.courseGroupId?courses.filter(c=>c.courseGroupId===course.courseGroupId&&!c.teachingCancellation):[course]):[];
 const courseKey=(c:Course)=>c.courseGroupId||'course:'+c.id;
 const courseChoices=[...new Map(courses.map(c=>[courseKey(c),c])).values()];
 const [selectedClassIds,setSelectedClassIds]=useState<string[]>(()=>course?[course.classId]:[]);
 const groupSignature=classOptions.map(c=>c.classId).join('|');
 useEffect(()=>{setSelectedClassIds(current=>{const allowed=new Set(classOptions.map(c=>c.classId)),next=current.filter(id=>allowed.has(id));return next.length?next:course?[course.classId]:[]})},[course?.id,course?.courseGroupId,groupSignature]);
 const selectedCourses=classOptions.filter(c=>selectedClassIds.includes(c.classId));
 const materialRows=[...new Map(selectedCourses.flatMap(c=>c.materials.map(name=>{const asset=c.materialAssets?.[name];return [((asset?.id||'missing:'+c.id)+'::'+name),{course:c,name}] as const}))).values()];
 const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const [draft,setDraft]=useState<Draft|null>(null),[preview,setPreview]=useState<{courseId:number;name:string}|null>(null),[archivePreview,setArchivePreview]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');const latest=useRef({store,user,courseId:course?.id});latest.current={store,user,courseId:course?.id};
 const [book,setBook]=useState(''),[chapter,setChapter]=useState(''),[query,setQuery]=useState(''),[kind,setKind]=useState('全部'),[page,setPage]=useState(0);
 const [archiveQuery,setArchiveQuery]=useState(''),[archivePage,setArchivePage]=useState(0);
 const selectedCourseIds=new Set(selectedCourses.map(c=>c.id));
 const archive=(store.courseMaterialArchive||[]).filter(a=>selectedCourseIds.has(a.courseId)),archived=archive.find(a=>a.asset.id===archivePreview);
 const matchingArchive=archive.filter(a=>[a.name,a.location?.book,a.location?.chapter].join(' ').toLowerCase().includes(archiveQuery.trim().toLowerCase()));
 const archiveLast=Math.max(0,Math.ceil(matchingArchive.length/8)-1),archiveCurrent=Math.min(archivePage,archiveLast);
 const [fileChecks,setFileChecks]=useState<Record<string,'ready'|'missing'|'error'>>({}),[checkVersion,setCheckVersion]=useState(0);
 const assetSignature=JSON.stringify([materialRows.map(row=>[row.course.id,row.name,row.course.materialAssets?.[row.name]?.id]),archive.map(a=>a.asset.id)]);
 useEffect(()=>{
  let active=true;setFileChecks({});
  const assets=[...materialRows.flatMap(row=>row.course.materialAssets?.[row.name]?[row.course.materialAssets[row.name]]:[]),...archive.map(a=>a.asset)];
  void checkCourseFiles(assets).then(checks=>{if(active)setFileChecks(checks)});
  return()=>{active=false};
 },[assetSignature,checkVersion]);
 const outline=(()=>{const books=new Map<string,Map<string,Set<string>>>(),unassigned=new Set<string>();for(const row of materialRows){const loc=materialLocation(row.course,row.name);if(!loc){unassigned.add(row.name);continue}let chapters=books.get(loc.book);if(!chapters){chapters=new Map();books.set(loc.book,chapters)}const files=chapters.get(loc.chapter)||new Set<string>();files.add(row.name);chapters.set(loc.chapter,files)}return {books:[...books].map(([book,chapters])=>({book,chapters:[...chapters].map(([chapter,files])=>({chapter,files:[...files]}))})),unassigned:[...unassigned]}})();
 const selectedBook=outline.books.find(b=>b.book===book);
 const draftCourse=draft?.courseId===undefined?course:courses.find(c=>c.id===draft.courseId)||course;
 const referenceCount=draft?.original&&draftCourse?materialReferenceCount(store,draftCourse.id,draft.original):0;
 const originalLocation=draft?.original&&draftCourse?materialLocation(draftCourse,draft.original):undefined;
 const unchanged=!!draft?.original&&!draft.file&&!draft.requiresFile&&draft.name===draft.original&&draft.book===(originalLocation?.book||'')&&draft.chapter===(originalLocation?.chapter||'')&&JSON.stringify([...draft.classIds].sort())===JSON.stringify(materialSharingClassIds(store,draftCourse!.id,draft.original).sort());
 const filtered=materialRows.filter(row=>{
  const loc=materialLocation(row.course,row.name),matchesBook=book==='__unassigned__'?!loc:!book||loc?.book===book;
  return matchesBook&&(!chapter||loc?.chapter===chapter)&&(kind==='全部'||fileKind(row.name)===kind)&&[row.name,loc?.book,loc?.chapter].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 });
 const pageSize=10,lastPage=Math.max(0,Math.ceil(filtered.length/pageSize)-1),currentPage=Math.min(page,lastPage);
 const resetFilters=()=>{setBook('');setChapter('');setQuery('');setKind('全部');setPage(0)};
 const upload=()=>{if(course)setDraft({courseId:course.id,name:'',book:selectedBook?.book||'',chapter:chapter||'',classIds:[...selectedClassIds]});setError('')};
 const closeDraft=()=>{if(busy)return;const original=draft?.original&&draftCourse?materialLocation(draftCourse,draft.original):undefined;
const changed=draft&&(JSON.stringify([...draft.classIds].sort())!==JSON.stringify((draft.original&&draftCourse?materialSharingClassIds(store,draftCourse.id,draft.original):selectedClassIds).sort())||draft.file||draft.name!==(draft.original||'')||draft.book!==(draft.original?original?.book||'':selectedBook?.book||'')||draft.chapter!==(draft.original?original?.chapter||'':chapter||''));
  if(changed&&!window.confirm('放弃当前资料配置？'))return;setDraft(null);setError('')};
 const draftDialog=useDialogKeyboard(!!draft,closeDraft);
 const edit=(name:string,sourceCourse=course,requiresFile=false)=>{const loc=sourceCourse&&materialLocation(sourceCourse,name);if(sourceCourse)setDraft({courseId:sourceCourse.id,original:name,name,book:loc?.book||'',chapter:loc?.chapter||'',classIds:materialSharingClassIds(store,sourceCourse.id,name),requiresFile});setError('')};
 const save=async()=>{if(!draft||!course||!draftCourse||busy)return;if(!draft.classIds.length){setError('请至少选择一个关联班级。');return}if(draft.requiresFile&&!draft.file){setError('请重新选择文件以补充原文');return}const name=draft.name.trim();if(!name||!fileKind(name)||!!draft.book.trim()!==!!draft.chapter.trim()){setError('请填写带扩展名的有效文件名称，书籍与章节需同时填写或同时留空');return}const targets=classOptions.filter(c=>draft.classIds.includes(c.classId));if(targets.some(c=>c.materials.includes(name)&&!(draft.original===name&&materialSharingClassIds(store,draftCourse.id,draft.original).includes(c.classId)))){setError('所选班级已有同名资料，请更换名称或编辑现有资料');return}if(!draft.file&&(!draft.original||!draftCourse.materialAssets?.[draft.original])){setError('请选择真实文件');return}if(draft.file&&fileKind(draft.file.name)!==fileKind(name)){setError('文件类型与资料名称不一致');return}
const old=draft.original?draftCourse.materialAssets?.[draft.original]:undefined;if(draft.file&&referenceCount>0&&!window.confirm('替换后新请求使用新原文，已关联的旧原文将归档。确认继续？'))return;setBusy(true);setError('');let asset:MaterialAsset|undefined;try{if(draft.file)asset=await prepareCourseFile(draft.file);if(!mounted.current)throw new Error("资料配置已关闭，未发布");const current=latest.current;if(current.courseId!==course.id)throw new Error('课程已切换，请重新提交');const next=saveCourseMaterialForClasses(current.store,current.user,{courseId:draftCourse.id,classIds:draft.classIds,original:draft.original,name,book:draft.book,chapter:draft.chapter,asset});if(next===current.store)throw new Error('未发布，请检查课程授权、重名与文件类型');setStore(next);setDraft(null);notify('资料已发布 · 原文已保存到此设备');if(asset&&old&&old.id!==asset.id&&!courseAssetInUse(next,old.id))void discardCourseFile(old).catch(()=>{})}catch(e){if(asset)await discardCourseFile(asset).catch(()=>{});if(mounted.current)setError(e instanceof Error?e.message:'文件保存失败')}finally{if(mounted.current)setBusy(false)}};
const remove=(name:string,sourceCourse=course)=>{if(!sourceCourse||!window.confirm(`确认从 ${materialSharingClassIds(store,sourceCourse.id,name).length} 个关联班级移除此资料？已有引用的原文将归档。`))return;const next=removeCourseMaterialFromClasses(store,user,sourceCourse.id,name);if(next===store){notify('删除失败，请检查权限');return}setStore(next);const asset=sourceCourse.materialAssets?.[name];if(asset&&!courseAssetInUse(next,asset.id))void discardCourseFile(asset).catch(()=>{});notify('资料已从所选课程班级移除')};
 const selectFile=(file?:File)=>{if(!draft||!file)return;
  if(!fileKind(file.name)||!file.size||file.size>LOCAL_FILE_LIMIT){setDraft({...draft,file:undefined});setError('请选择不超过 25MB 的非空 PDF、DOCX、PPTX 或 XLSX 文件');return}
  if(draft.original&&fileKind(file.name)!==fileKind(draft.name)){setDraft({...draft,file:undefined});setError('替换文件须与资料名称的格式一致');return}
  setDraft({...draft,file,name:draft.original?draft.name:file.name});setError('')
 };
 return <><div className="course-library"><div className="course-library-heading"><div><h1>教材与资料</h1><p>管理课程文件与章节，发布后供授权学生学习和课程服务引用。</p></div>{course&&<button className="primary" disabled={busy||!selectedClassIds.length} onClick={upload}>＋ 上传资料</button>}</div>
 {!course?<section className="course-library-empty">暂无授权课程</section>:<>
 <div className="course-library-course"><label>课程 <select aria-label="选择课程" value={courseKey(course)} disabled={busy} onChange={e=>{const next=courseChoices.find(c=>courseKey(c)===e.target.value);if(!next)return;setSelectedClassIds([next.classId]);setDraft(null);setPreview(null);setArchivePreview('');setArchiveQuery('');setArchivePage(0);resetFilters();onCourse(next.id)}}>{courseChoices.map(c=><option key={courseKey(c)} value={courseKey(c)}>{c.name}</option>)}</select></label><fieldset className="course-library-class-scope"><legend>班级 <small>已选 {selectedClassIds.length} / {classOptions.length}</small></legend><div>{classOptions.map(c=>{const cls=store.classes.find(item=>item.id===c.classId);return <label key={c.id} className={selectedClassIds.includes(c.classId)?'selected':''}><input type="checkbox" disabled={busy} checked={selectedClassIds.includes(c.classId)} onChange={e=>{setSelectedClassIds(current=>e.target.checked?[...new Set([...current,c.classId])]:current.filter(id=>id!==c.classId));setPage(0)}}/><span>{cls?.name||c.classId}</span></label>})}</div></fieldset><span className="course-library-scope-note">资料列表按所选班级汇总；上传时可再次调整关联范围。</span></div>
 <div className="course-library-layout"><nav className="course-library-outline" aria-label="书籍与章节"><h2>书籍与章节</h2><button className={!book?'active':''} aria-pressed={!book} onClick={()=>{setBook('');setChapter('');setPage(0)}}>全部资料 <small>{filtered.length}</small></button>
 {outline.books.map(b=><div className="course-library-book" key={b.book}><button className={book===b.book&&!chapter?'active':''} aria-pressed={book===b.book&&!chapter} onClick={()=>{setBook(b.book);setChapter('');setPage(0)}}>{b.book}<small>{b.chapters.reduce((n,c)=>n+c.files.length,0)}</small></button>
 {book===b.book&&<div className="course-library-chapters">{b.chapters.map(c=><button key={c.chapter} className={chapter===c.chapter?'active':''} aria-pressed={chapter===c.chapter} onClick={()=>{setChapter(c.chapter);setPage(0)}}>{c.chapter}<small>{c.files.length}</small></button>)}</div>}</div>)}
 {!!outline.unassigned.length&&<button className={book==='__unassigned__'?'active':''} aria-pressed={book==='__unassigned__'} onClick={()=>{setBook('__unassigned__');setChapter('');setPage(0)}}>未归类 <small>{outline.unassigned.length}</small></button>}
 </nav><section className="course-library-list"><div className="course-library-list-heading"><div><h2>{chapter||selectedBook?.book||(book==='__unassigned__'?'未归类资料':'课程资料')}</h2><p>共 {filtered.length} 份资料</p></div></div>
 <div className="course-library-filters"><input aria-label="搜索课程资料" placeholder="搜索资料、书籍或章节" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/><select aria-label="文件类型" value={kind} onChange={e=>{setKind(e.target.value);setPage(0)}}>{['全部','pdf','docx','pptx','xlsx'].map(k=><option value={k} key={k}>{k==='全部'?'全部类型':k.toUpperCase()}</option>)}</select>{(book||query||kind!=='全部')&&<button onClick={resetFilters}>清除筛选</button>}</div>
  {!!filtered.length&&<div className="course-library-table"><table><thead><tr><th>资料名称</th><th>所属书籍 / 章节</th><th>状态</th><th>操作</th></tr></thead><tbody>{filtered.slice(currentPage*pageSize,(currentPage+1)*pageSize).map(row=>{
   const m=row.name,sourceCourse=row.course,a=sourceCourse.materialAssets?.[m],loc=materialLocation(sourceCourse,m),state=a?fileChecks[a.id]:'missing';
   return <tr key={sourceCourse.id+'-'+m}><td data-label="资料名称"><span className="course-file-type">{fileKind(m)?.toUpperCase()||'文件'}</span><b>{m}</b><small>{store.classes.find(cls=>cls.id===sourceCourse.classId)?.name||sourceCourse.classId}{sourceCourse.sharedMaterialNames?.includes(m)?' · 关联 '+materialSharingClassIds(store,sourceCourse.id,m).length+' 个班级':''}</small><small>{a?.demo?'演示教材':a?Math.ceil(a.size/1024)+' KB':'缺少原文'}</small></td>
   <td data-label="所属书籍 / 章节">{loc?<><b>{loc.book}</b><small>{loc.chapter}</small></>:<small>未归类</small>}</td>
   <td data-label="状态"><span className={'course-file-status '+(!a?'pending':'')}>{state==='ready'?'已发布':state==='missing'?'待补充原文':state==='error'?'检查失败':'检查中'}</span><small>{state==='ready'?'本地原文':state==='missing'?'需重新上传':state==='error'?'浏览器存储不可用':'正在检查本地文件'}</small></td>
   <td data-label="操作"><div className="course-file-actions">{state==='ready'&&<button onClick={()=>setPreview({courseId:sourceCourse.id,name:m})}>预览</button>}{state==='missing'?<button onClick={()=>edit(m,sourceCourse,true)}>补充原文</button>:<button onClick={()=>edit(m,sourceCourse)} disabled={!state||state==='error'}>编辑信息</button>}<button className="danger" onClick={()=>remove(m,sourceCourse)}>删除</button></div></td></tr>
 })}</tbody></table></div>}
 {Object.values(fileChecks).includes('error')&&<p role="alert">无法检查浏览器文件。 <button onClick={()=>setCheckVersion(n=>n+1)}>重新检查</button></p>}
  {!filtered.length&&<div className="course-library-empty"><p>{!selectedClassIds.length?'请先选择一个或多个班级':materialRows.length?'暂无匹配资料':'所选班级暂无资料'}</p><button type="button" disabled={!selectedClassIds.length} onClick={materialRows.length?resetFilters:upload}>{materialRows.length?'清除筛选':'上传资料'}</button></div>}
 {lastPage>0&&<div className="course-library-pagination"><span>第 {currentPage+1} / {lastPage+1} 页</span><button disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>上一页</button><button disabled={currentPage===lastPage} onClick={()=>setPage(currentPage+1)}>下一页</button></div>}
 </section></div><p className="course-library-note">本地预览版：文件保存在当前浏览器，单文件最大 25MB。跨设备存储、500MB 上传及正式索引服务待接入。</p></>}</div>
{draft&&course&&<div className="overlay" onClick={closeDraft}><div ref={draftDialog} className="modal" role="dialog" aria-modal="true" aria-label="课程资料配置" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{draft.original?'编辑资料信息':'上传课程资料'}</h2><button aria-label="关闭资料配置" disabled={busy} onClick={closeDraft}>×</button></div><label className="field document-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy){if(e.dataTransfer.files.length!==1){setDraft({...draft,file:undefined});setError('请一次选择一个文件')}else selectFile(e.dataTransfer.files[0])}}}>{draft.requiresFile?'补充原文（必选）':draft.original?'替换文件（选填）':'选择文件或拖拽到此处'}<input aria-label="课程资料文件" type="file" accept=".pdf,.docx,.pptx,.xlsx" disabled={busy} onChange={e=>{selectFile(e.target.files?.[0]);e.target.value=''}}/><small>{draft.file?draft.file.name+' · '+Math.ceil(draft.file.size/1024)+' KB':'PDF、DOCX、PPTX、XLSX；本地最大25MB'}</small></label>{draft.file&&<button type="button" disabled={busy} onClick={()=>{setDraft({...draft,file:undefined});setError('')}}>取消选中文件</button>}<fieldset className="course-material-class-picker"><legend>关联班级 · 已选 {draft.classIds.length} 个</legend><p>选择可查看此资料的班级，可多选。</p><div className="course-material-class-options">{classOptions.map(c=>{const cls=store.classes.find(b=>b.id===c.classId);return <label key={c.id}><input type="checkbox" disabled={busy} checked={draft.classIds.includes(c.classId)} onChange={e=>setDraft({...draft,classIds:e.target.checked?[...draft.classIds,c.classId]:draft.classIds.filter(id=>id!==c.classId)})}/><span>{cls?.name||c.classId}<small>{c.classId}</small></span></label>})}</div></fieldset><label className="field">资料名称<input maxLength={180} readOnly={referenceCount>0} disabled={busy} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>{referenceCount>0&&<p className="course-library-note">此资料已有 {referenceCount} 条关联记录，文件名称保持不变。书籍和章节仍可调整。</p>}<label className="field">所属书籍<input list="course-library-books" maxLength={100} disabled={busy} value={draft.book} onChange={e=>setDraft({...draft,book:e.target.value})}/></label><label className="field">所属章节<input list="course-library-chapters" maxLength={100} disabled={busy} value={draft.chapter} onChange={e=>setDraft({...draft,chapter:e.target.value})}/></label><datalist id="course-library-books">{outline.books.map(b=><option key={b.book} value={b.book}/>)}</datalist><datalist id="course-library-chapters">{(outline.books.find(b=>b.book===draft.book)?.chapters||[]).map(c=><option key={c.chapter} value={c.chapter}/>)}</datalist>{error&&<p role="alert">{error}</p>}<div className="modal-actions"><button disabled={busy} onClick={closeDraft}>取消</button><button className="primary" disabled={busy||unchanged||!draft.classIds.length} onClick={save}>{busy?'正在解析并保存…':draft.original&&!draft.file&&!draft.requiresFile?'保存修改':'保存并发布'}</button></div></div></div>}
 {course&&archive.length>0&&<details className="course-library-archive"><summary>已归档原文 · {archive.length} 个版本</summary><p className="muted">仅授权教师可查看，归档版本不参与新答疑。</p>
 <label className="course-archive-search">搜索归档 <input value={archiveQuery} onChange={e=>{setArchiveQuery(e.target.value);setArchivePage(0)}} placeholder="搜索名称、书籍或章节"/></label>
 {matchingArchive.slice(archiveCurrent*8,(archiveCurrent+1)*8).map(a=><div className="course-archive-row" key={a.asset.id}><div><b>{a.name}</b><small>{[a.location?.book,a.location?.chapter].filter(Boolean).join(' / ')||'未归类'} · {new Date(a.archivedAt).toLocaleString('zh-CN',{hour12:false})}</small></div>
 {fileChecks[a.asset.id]==='ready'?<button onClick={()=>setArchivePreview(a.asset.id)}>查看归档</button>:<small>{fileChecks[a.asset.id]==='missing'?'本机原文缺失':fileChecks[a.asset.id]==='error'?'检查失败':'检查中'}</small>}</div>)}
 {!matchingArchive.length&&<p className="muted">暂无匹配的归档。</p>}
 {archiveLast>0&&<div className="course-library-pagination"><span>第 {archiveCurrent+1} / {archiveLast+1} 页</span><button disabled={!archiveCurrent} onClick={()=>setArchivePage(archiveCurrent-1)}>上一页</button><button disabled={archiveCurrent===archiveLast} onClick={()=>setArchivePage(archiveCurrent+1)}>下一页</button></div>}</details>}
 {course&&archived&&(()=>{const archivedCourse=courses.find(c=>c.id===archived.courseId)||course;return <CourseDocumentPreview course={{...archivedCourse,materials:[archived.name],materialAssets:{[archived.name]:archived.asset},materialOutline:archived.location?{[archived.name]:archived.location}:{}}} name={archived.name} archiveInfo={new Date(archived.archivedAt).toLocaleString('zh-CN',{hour12:false})} onClose={()=>setArchivePreview('')}/>})()}
 {preview&&(()=>{const previewCourse=courses.find(c=>c.id===preview.courseId);return previewCourse&&previewCourse.materials.includes(preview.name)?<CourseDocumentPreview course={previewCourse} name={preview.name} onClose={()=>setPreview(null)}/>:null})()}</>;
}
