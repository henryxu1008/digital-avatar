import {newEditionId,editionTargets,saveEdition} from './school-editions';
import {uploadOriginal} from './school-assets';
import {parse} from './course-file-reader';
import {scopedCourseGroup} from './course-display';
import {aggregateLibraryRows,libraryRows,libraryOutline,rowCourse,useLibraryCatalog,type LibraryRow} from './course-library-data';
import {actorKey} from './remote-teaching/client';
import type {Me} from '../shared/teaching-api';
import type {EditionContent} from '../shared/teaching-editions';
import {persistResourceEdit} from './local-persistence';
import {useEffect,useRef,useState} from 'react';
import type {Course,Store,User} from './identity';
import {saveCourseMaterialForClasses,removeCourseMaterialFromClasses,materialSharingClassIds,scopedState} from './identity';
import {materialLocation} from './course-materials';
import {fileKind} from './course-file-meta';
import type {MaterialAsset,DocumentSection} from './course-file-meta';
import {loadCourseFile,openPdf,prepareCourseFile,discardCourseFile,releaseCourseFile,checkCourseFiles,LOCAL_FILE_LIMIT} from './course-files';
import {locateStudioEvidence} from './studio-citation-location';
import {materialReferenceCount} from './course-materials';
import './course-library.css';
import {DownloadSchoolOriginal,originalKey} from './school-original-controls';
import {SchoolDocxLayout} from './school-docx-layout';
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
 const [textView,setTextView]=useState(false),[wordLayout,setWordLayout]=useState(false);
 const currentAsset=originalKey(asset);
 const [missingChapter,setMissingChapter]=useState(false);
 const body=useRef<HTMLDivElement>(null),[fitWidth,setFitWidth]=useState<number>();
 useEffect(()=>{
  if(!fitToWidth||!body.current)return;
  const el=body.current,measure=()=>{const style=getComputedStyle(el);setFitWidth(Math.max(1,Math.floor(el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight))))};
  measure();const observer=new ResizeObserver(measure);observer.observe(el);return()=>observer.disconnect();
 },[fitToWidth]);
 useEffect(()=>{
  const controller=new AbortController(),{signal}=controller;
  setLoaded(null);setError('');setPage(1);setZoom(1);setTextView(false);setWordLayout(false);setMissingChapter(false);setLoading(true);
  if(!asset){setLoading(false);setError('该资料尚未上传原文，请联系教师补充。');return}
  loadCourseFile(asset,signal).then(async doc=>{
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
 },[currentAsset,name,initialLabel,initialEvidence,locateChapter,attempt]);
 const total=loaded?(loaded.pageCount||loaded.sections.length):0;const loc=materialLocation(course,name);const section=loaded?.sections[page-1];
 return <div className="overlay document-overlay" onClick={onClose}><div ref={previewDialog} className="modal document-modal" role="dialog" aria-modal="true" aria-label="课程资料预览" onClick={e=>e.stopPropagation()}><div className="modal-head"><div className="document-name"><h2>{name}</h2>{archiveInfo&&<p className="course-archive-badge">归档原文 · 只读 · {archiveInfo}</p>}<p className="muted">{course.name}{loc?' · '+loc.book+' / '+loc.chapter:''}{asset?.demo?' · 预置资料':''}</p></div><button aria-label="关闭预览" onClick={onClose}>×</button></div>
 {asset?.school&&<div className="school-original-toolbar"><DownloadSchoolOriginal key={currentAsset} asset={asset} source={asset.school}/>
 {loaded&&asset.kind==='docx'&&<button type="button" aria-pressed={wordLayout} onClick={()=>setWordLayout(v=>!v)}>{wordLayout?'查看提取文本':'查看 Word 版式'}</button>}</div>}
 {loaded&&<div className="document-toolbar">
 {!wordLayout&&total>1&&(asset?.kind==='xlsx'?<label>工作表 <select aria-label="选择工作表" value={page} onChange={e=>{setPage(Number(e.target.value));setError('')}}>{loaded.sections.map((s,i)=><option key={i} value={i+1}>{s.label}</option>)}</select></label>:<>
 <button aria-label={asset?.kind==='pptx'?'上一张':'上一页'} disabled={page<=1} onClick={()=>{setPage(p=>p-1);setError('')}}>‹</button>
 <PageJump page={page} total={total} onPage={n=>{setPage(n);setError('')}}/>
 <button aria-label={asset?.kind==='pptx'?'下一张':'下一页'} disabled={page>=total} onClick={()=>{setPage(p=>p+1);setError('')}}>›</button></>)}
 {fitToWidth&&asset?.kind==='pdf'&&<button type="button" aria-pressed={textView} onClick={()=>{setTextView(v=>!v);setError('')}}>{textView?'页面预览':'查看提取文本'}</button>}
 {total>1&&<span className="document-toolbar-divider"/>}<button aria-label="缩小" disabled={zoom<=.5} onClick={()=>setZoom(z=>Math.max(.5,z-.25))}>−</button><span>{Math.round(zoom*100)}%</span><button aria-label="放大" disabled={zoom>=2} onClick={()=>setZoom(z=>Math.min(2,z+.25))}>＋</button></div>}
 {loaded&&missingChapter&&<small role="status" className="document-preview-note">未能定位引用“{initialLabel}”，请在原文中核对。</small>}
 {loaded&&!wordLayout&&asset?.kind!=='pdf'&&asset?.kind!=='pptx'&&<small className="document-preview-note">真实文件的正文 / 数据预览，不保证原始版式；表格最多显示每个工作表前 2000 行、100 列。</small>}
 {loaded&&asset?.kind==='xlsx'&&loaded.indexLimited&&<small className="document-preview-note" role="status">部分行或列超出解析范围，未纳入知识库检索。</small>}
 {loaded&&fitToWidth&&asset?.kind==='pdf'&&(textView||loaded.indexLimited)&&<small className="document-preview-note">{loaded.indexLimited?'文本索引仅覆盖前 200 页，完整原文仍可翻阅。':'知识库使用提取文本进行检索，扫描图片需先进行 OCR。'}</small>}
 <div ref={body} className="document-preview-body" aria-busy={loading}>{loading?<p className="muted">正在读取原文…</p>:error?<><p role="alert">{error}</p>{asset&&<button onClick={()=>setAttempt(n=>n+1)}>重新读取</button>}</>:loaded&&asset?.kind==='pdf'&&!textView?<PdfPage doc={loaded} page={page} zoom={zoom} fitWidth={fitWidth} onError={setError}/>:loaded&&wordLayout&&asset?.kind==='docx'&&asset.school?<SchoolDocxLayout key={currentAsset} asset={asset} source={asset.school} zoom={zoom} onClose={onClose}/>:loaded&&asset?.kind==='pptx'?<div className="document-pptx-fallback"><p className="document-preview-note" role="status">PowerPoint 原始版式预览不可用，当前显示真实文件提取文本。</p>{section?<SectionContent section={section} zoom={zoom}/>:<p className="muted">当前幻灯片暂无可读取文本。</p>}</div>:section?.text.trim()||section?.rows?<SectionContent section={section} zoom={zoom}/>:<p className="muted">{textView?'此页没有可检索文本，可能是扫描图片或超出索引范围。':'暂无可读取内容'}</p>}</div>
 {onStudy&&<div className="modal-actions"><button className="primary" disabled={!loaded||!!error||!!studyLabel&&!section?.text.trim()} onClick={()=>onStudy(section)}>{studyLabel||'AI学习'}</button></div>}</div></div>;
}
type Draft={courseId:number;rowKey?:string;original?:string;name:string;book:string;chapter:string;classIds:string[];file?:File;requiresFile?:boolean};
export function TeacherCourseFiles({store,user,courseId,onCourse,setStore,notify}:{store:Store;user:User;courseId:number;onCourse:(n:number)=>void;setStore:(s:Store)=>void;notify:(s:string)=>void}){
 const courses=scopedState(store,user).courses.filter(c=>!c.teachingCancellation&&(!store.school||store.school.role==='教师端'&&store.school.courses.some(s=>s.id===c.id))),course=courses.find(c=>c.id===courseId)||courses[0];
 const courseKey=(c:Course)=>scopedCourseGroup(c,!!store.school);
 const courseChoices=courses.filter((c,i)=>courses.findIndex(item=>courseKey(item)===courseKey(c))===i);
 const classOptions=course?courses.filter(c=>courseKey(c)===courseKey(course)):[];
 const [selection,setSelection]=useState<{group:string;ids:number[]}>(()=>({group:course?courseKey(course):'',ids:course?[course.id]:[]}));
 const selectedIds=course&&selection.group===courseKey(course)?classOptions.filter(c=>selection.ids.includes(c.id)).map(c=>c.id):course?[course.id]:[];
 const selectedClasses=classOptions.filter(c=>selectedIds.includes(c.id)).map(c=>c.classId);
 const allowedSignature=JSON.stringify(classOptions.map(c=>c.id));
 useEffect(()=>{if(!course)return;const group=courseKey(course);setSelection(previous=>{if(previous.group!==group)return {group,ids:[course.id]};const ids=previous.ids.filter(id=>classOptions.some(c=>c.id===id));return ids.length===previous.ids.length?previous:{group,ids}})},[allowedSignature,course?.id]);
 const remote=useLibraryCatalog(store.school,classOptions.map(c=>c.id),notify);
 const ready=!store.school||remote.ready;
 const allRows=libraryRows(store,classOptions,remote.rows),materialRows=aggregateLibraryRows(allRows.filter(r=>selectedIds.includes(r.course.id)));
 const opened=useRef<Me|undefined>(store.school),item=useRef(''),currentUpload=useRef<AbortController|undefined>(undefined);
 useEffect(()=>()=>currentUpload.current?.abort(),[]);
 const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const [draft,setDraft]=useState<Draft|null>(null),[preview,setPreview]=useState(''),[archivePreview,setArchivePreview]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const latest=useRef({store,user,courseId:course?.id,allRows,classOptions,ready});
 latest.current={store,user,courseId:course?.id,allRows,classOptions,ready};
 const draftCourse=draft&&classOptions.find(c=>c.id===draft.courseId),draftRow=draft?.rowKey?allRows.find(r=>r.key===draft.rowKey):undefined;
 const previewRow=materialRows.find(r=>r.key===preview);
 useEffect(()=>{if(preview&&!previewRow)setPreview('')},[preview,previewRow?.key]);
 useEffect(()=>{if(draft&&(!draftCourse||draft.rowKey&&!draftRow)){currentUpload.current?.abort();setDraft(null)}},[draft?.rowKey,draftCourse?.id,draftRow?.key]);
 const [book,setBook]=useState(''),[chapter,setChapter]=useState(''),[query,setQuery]=useState(''),[kind,setKind]=useState('全部'),[page,setPage]=useState(0);
 const [archiveQuery,setArchiveQuery]=useState(''),[archivePage,setArchivePage]=useState(0);
 const archiveKey=(a:NonNullable<Store['courseMaterialArchive']>[number])=>JSON.stringify([a.courseId,a.name,a.asset.id,a.archivedAt]);
 const archive=(store.school?[]:store.courseMaterialArchive||[]).filter(a=>selectedIds.includes(a.courseId)),archived=archive.find(a=>archiveKey(a)===archivePreview);
 const archivedCourse=archived&&classOptions.find(c=>c.id===archived.courseId);
 const matchingArchive=archive.filter(a=>[a.name,a.location?.book,a.location?.chapter].join(' ').toLowerCase().includes(archiveQuery.trim().toLowerCase()));
 const archiveLast=Math.max(0,Math.ceil(matchingArchive.length/8)-1),archiveCurrent=Math.min(archivePage,archiveLast);
 const [fileChecks,setFileChecks]=useState<Record<string,'ready'|'missing'|'error'>>({}),[checkVersion,setCheckVersion]=useState(0);
 const outline=libraryOutline(materialRows),selectedBook=outline.books.find(b=>b.book===book);
 const classLabel=(id:number)=>{const c=classOptions.find(c=>c.id===id);return c?(store.classes.find(b=>b.id===c.classId)?.name||c.classId)+'（'+c.classId+'）':''};
 const sharing=(row:LibraryRow)=>row.edition?classOptions.filter(c=>row.edition!.targets.includes(c.id)).map(c=>c.classId):materialSharingClassIds(store,row.course.id,row.name).filter(id=>classOptions.some(c=>c.classId===id));
 const referenceCount=draftRow?materialReferenceCount(store,draftRow.course.id,draftRow.name):0;
 const originalLocation=draftRow?.location;
 const unchanged=!!draft?.original&&!draft.file&&!draft.requiresFile&&draft.name===draft.original&&draft.book===(originalLocation?.book||'')&&draft.chapter===(originalLocation?.chapter||'')&&JSON.stringify([...draft.classIds].sort())===JSON.stringify((draftRow?sharing(draftRow):[]).sort());
 const filtered=materialRows.filter(row=>{
  const loc=row.location,matchesBook=book==='__unassigned__'?!loc:!book||loc?.book===book;
  return matchesBook&&(!chapter||loc?.chapter===chapter)&&(kind==='全部'||fileKind(row.name)===kind)&&[row.name,loc?.book,loc?.chapter].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 });
 const pageSize=10,lastPage=Math.max(0,Math.ceil(filtered.length/pageSize)-1),currentPage=Math.min(page,lastPage);
 const visibleFiles=filtered.slice(currentPage*pageSize,(currentPage+1)*pageSize);
 const visibleArchive=matchingArchive.slice(archiveCurrent*8,(archiveCurrent+1)*8);
 const assetSignature=JSON.stringify([...visibleFiles.flatMap(r=>r.asset?[r.asset]:[]),...visibleArchive.map(a=>a.asset)]);
 useEffect(()=>{
  let active=true;setFileChecks({});
  void checkCourseFiles(JSON.parse(assetSignature)).then(checks=>{if(active)setFileChecks(checks)});
  return()=>{active=false};
 },[assetSignature,checkVersion]);
 const resetFilters=()=>{setBook('');setChapter('');setQuery('');setKind('全部');setPage(0)};
 const upload=()=>{if(!ready||!selectedIds.length)return;opened.current=store.school;item.current=newEditionId();setDraft({courseId:selectedIds[0],name:'',book:selectedBook?.book||'',chapter:chapter||'',classIds:[...selectedClasses]});setError('')};
 const closeDraft=()=>{if(busy)return;
  const changed=draft&&(JSON.stringify([...draft.classIds].sort())!==JSON.stringify((draftRow?sharing(draftRow):selectedClasses).sort())||draft.file||draft.name!==(draft.original||'')||draft.book!==(draft.original?originalLocation?.book||'':selectedBook?.book||'')||draft.chapter!==(draft.original?originalLocation?.chapter||'':chapter||''));
  if(changed&&!window.confirm('放弃当前资料配置？'))return;setDraft(null);setError('')};
 const draftDialog=useDialogKeyboard(!!draft,closeDraft);
 const edit=(row:LibraryRow,requiresFile=false)=>{if(!row.writable)return;opened.current=store.school;item.current='';setDraft({courseId:row.course.id,rowKey:row.key,original:row.name,name:row.name,book:row.location?.book||'',chapter:row.location?.chapter||'',classIds:sharing(row),requiresFile});setError('')};
 // Reuse the formal edition CAS and existing idempotent recovery. Bind the
 // original row and selected cohort by exact IDs, not names or UI filters.
 const commit=async(initial:Me|undefined,source:number,row:LibraryRow|undefined,content:EditionContent,selected:number[],remove=false)=>{
  const current=latest.current,me=current.store.school,prior=row?.edition;
  if(!initial||!me||!mounted.current||!current.ready||actorKey(initial)!==actorKey(me)||!selected.length||
   (row&&!current.allRows.some(r=>r.key===row.key&&r.writable)))throw Error('课程或资料版本已更新，请重新核对。');
  const withdraw=prior&&!remove?prior.targets.filter(id=>!selected.includes(id)):[];
  const affected=[...new Set([...selected,...withdraw])];
  if(affected.some(id=>!current.classOptions.some(c=>c.id===id)))throw Error('班级授权已变化，请重新核对。');
  const targets=editionTargets(initial,source,content,affected);
  if(JSON.stringify(targets)!==JSON.stringify(editionTargets(me,source,content,affected)))throw Error('班级、题库或发布版本已更新，请重新核对。');
  await saveEdition(me,prior?source:targets[0].courseId,{id:prior?.id??item.current,expected:prior?.version??0,remove,targets,content,...(withdraw.length?{withdraw}:{})});
  remote.invalidate();
 };
 const save=async()=>{
  if(!draft||!draftCourse||busy)return;
  if(!draft.classIds.length){setError('请至少选择一个关联班级。');return}
  if(draft.original&&(!draftRow||!draftRow.writable)){setError('当前资料版本已变化，请关闭后重新编辑。');return}
  if(draft.requiresFile&&!draft.file){setError('请重新选择文件以补充原文');return}
  const name=draft.name.trim();
  if(!name||!fileKind(name)||!!draft.book.trim()!==!!draft.chapter.trim()){setError('请填写带扩展名的有效文件名称，书籍与章节需同时填写或同时留空');return}
  const selected=classOptions.filter(c=>draft.classIds.includes(c.classId)).map(c=>c.id);
  if(selected.length!==draft.classIds.length){setError('班级授权已变化，请重新选择。');return}
  const editing=draftRow?sharing(draftRow):[];
  if(allRows.some(r=>selected.includes(r.course.id)&&r.name===name&&!(draft.original===name&&editing.includes(r.course.classId)))){setError('所选班级已有同名资料，请更换名称或编辑现有资料');return}
  if(!draft.file&&!draftRow?.asset){setError('请选择真实文件');return}
  if(draft.file&&fileKind(draft.file.name)!==fileKind(name)){setError('文件类型与资料名称不一致');return}
  if(draft.file&&referenceCount>0&&!window.confirm('替换后新请求使用新原文，已关联的旧原文将归档。确认继续？'))return;
  setBusy(true);setError('');
  let asset:MaterialAsset|undefined;
  try{
   if(store.school){
    const prior=draftRow?.edition,previous=prior?.content.kind==='material'?prior.content:undefined;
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
    await commit(opened.current,draft.courseId,draftRow,{kind:'material',name,book:draft.book.trim(),chapter:draft.chapter.trim(),fileId,text},selected);
    setDraft(null);notify('资料已发布');return;
   }
   if(draft.file)asset=await prepareCourseFile(draft.file);
   if(!mounted.current)throw new Error('资料配置已关闭，未发布');
   const current=latest.current;
   if(current.courseId!==course?.id||current.user.id!==user.id)throw new Error('课程已切换，请重新提交');
   if(draftRow&&!current.allRows.some(r=>r.key===draftRow.key))throw new Error('数据已在其他页面更新，请刷新后重新确认。');
   const next=saveCourseMaterialForClasses(current.store,current.user,{courseId:draft.courseId,classIds:draft.classIds,original:draft.original,name,book:draft.book,chapter:draft.chapter,asset});
   if(next===current.store)throw new Error('未发布，请检查课程授权、重名与文件类型');
   const staged=asset;asset=undefined;
   try{const compact=await persistResourceEdit(next,current.store);setStore(compact);if(mounted.current){setDraft(null);notify('资料已发布 · 原文已保存到此设备')}}
   finally{if(staged)releaseCourseFile(staged)}
  }catch(e){if(asset)await discardCourseFile(asset).catch(()=>{});if(mounted.current)setError(e instanceof Error?e.message:'文件保存失败')}
  finally{if(mounted.current)setBusy(false)}
 };
 const remove=async(row:LibraryRow)=>{
  const targets=sharing(row),labels=classOptions.filter(c=>targets.includes(c.classId)).map(c=>classLabel(c.id));
  if(busy||!row.writable||!window.confirm('确认从 '+targets.length+' 个关联班级（'+labels.join('、')+'）移除此资料？已有引用的原文将归档。'))return;
  setBusy(true);
  try{
   if(store.school){
    const prior=row.edition;
    if(!prior||prior.content.kind!=='material')throw Error('校方导入资料由发布方维护。');
    await commit(store.school,row.course.id,row,prior.content,prior.targets,true);
   }else{
    const next=removeCourseMaterialFromClasses(store,user,row.course.id,row.name);
    if(next===store)throw Error('删除失败，请检查权限');
    setStore(await persistResourceEdit(next,store));
   }
   if(mounted.current)notify('资料已从当前课程移除');
  }catch(e){if(mounted.current)notify(e instanceof Error?e.message:'删除失败，请检查权限')}
  finally{if(mounted.current)setBusy(false)}
 };
 const selectFile=(file?:File)=>{if(!draft||!file)return;
  if(!fileKind(file.name)||!file.size||file.size>LOCAL_FILE_LIMIT){setDraft({...draft,file:undefined});setError('请选择不超过 25MB 的非空 PDF、DOCX、PPTX 或 XLSX 文件');return}
  if(draft.original&&fileKind(file.name)!==fileKind(draft.name)){setDraft({...draft,file:undefined});setError('替换文件须与资料名称的格式一致');return}
  setDraft({...draft,file,name:draft.original?draft.name:file.name});setError('')
 };
 return <><div className="course-library"><div className="course-library-heading"><div><h1>教材与资料</h1><p>管理课程文件与章节，发布后供授权学生学习和课程服务引用。</p></div>{course&&<button className="primary" disabled={busy||!ready||!selectedIds.length} onClick={upload}>＋ 上传资料</button>}</div>
 {!course?<section className="course-library-empty">暂无授权课程</section>:<>
 <div className="course-library-course"><label>课程 <select aria-label="选择课程" value={courseKey(course)} disabled={busy} onChange={e=>{const next=courseChoices.find(c=>courseKey(c)===e.target.value);if(!next)return;setSelection({group:courseKey(next),ids:[next.id]});setDraft(null);setPreview('');setArchivePreview('');setArchiveQuery('');setArchivePage(0);resetFilters();onCourse(next.id)}}>{courseChoices.map(c=><option key={courseKey(c)} value={courseKey(c)}>{c.name}{store.school&&c.semester?' · '+c.semester:''}</option>)}</select></label><fieldset className="course-library-class-scope"><legend>班级 <small>已选 {selectedIds.length} / {classOptions.length}</small></legend><div>{classOptions.map(c=><label key={c.id} className={selectedIds.includes(c.id)?'selected':''}><input type="checkbox" disabled={busy} checked={selectedIds.includes(c.id)} onChange={e=>{setSelection({group:courseKey(course),ids:e.target.checked?[...selectedIds,c.id]:selectedIds.filter(id=>id!==c.id)});setPreview('');setArchivePreview('');resetFilters();setArchivePage(0)}}/><span>{classLabel(c.id)}</span></label>)}</div></fieldset><span className="course-library-scope-note">资料列表按所选班级汇总；上传时可再次调整关联范围。</span></div>
 <div className="course-library-layout"><nav className="course-library-outline" aria-label="书籍与章节"><h2>书籍与章节</h2><button className={!book?'active':''} aria-pressed={!book} onClick={()=>{setBook('');setChapter('');setPage(0)}}>全部资料 <small>{materialRows.length}</small></button>
 {outline.books.map(b=><div className="course-library-book" key={b.book}><button className={book===b.book&&!chapter?'active':''} aria-pressed={book===b.book&&!chapter} onClick={()=>{setBook(b.book);setChapter('');setPage(0)}}>{b.book}<small>{b.chapters.reduce((n,c)=>n+c.files.length,0)}</small></button>
 {book===b.book&&<div className="course-library-chapters">{b.chapters.map(c=><button key={c.chapter} className={chapter===c.chapter?'active':''} aria-pressed={chapter===c.chapter} onClick={()=>{setChapter(c.chapter);setPage(0)}}>{c.chapter}<small>{c.files.length}</small></button>)}</div>}</div>)}
 {!!outline.unassigned.length&&<button className={book==='__unassigned__'?'active':''} aria-pressed={book==='__unassigned__'} onClick={()=>{setBook('__unassigned__');setChapter('');setPage(0)}}>未归类 <small>{outline.unassigned.length}</small></button>}
 </nav><section className="course-library-list"><div className="course-library-list-heading"><div><h2>{chapter||selectedBook?.book||(book==='__unassigned__'?'未归类资料':'课程资料')}</h2><p>共 {filtered.length} 份资料</p></div></div>
 <div className="course-library-filters"><input aria-label="搜索课程资料" placeholder="搜索资料、书籍或章节" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/><select aria-label="文件类型" value={kind} onChange={e=>{setKind(e.target.value);setPage(0)}}>{['全部','pdf','docx','pptx','xlsx'].map(k=><option value={k} key={k}>{k==='全部'?'全部类型':k.toUpperCase()}</option>)}</select>{(book||query||kind!=='全部')&&<button onClick={resetFilters}>清除筛选</button>}</div>
 {!ready&&<p role={remote.error?'alert':'status'}>{remote.error||'正在读取授权班级的资料…'}</p>}
 {!!filtered.length&&<div className="course-library-table"><table><thead><tr><th>资料名称</th><th>所属书籍 / 章节</th><th>状态</th><th>操作</th></tr></thead><tbody>{visibleFiles.map(row=>{
  const {name:m,asset:a,location:loc}=row,state=a?fileChecks[a.id]:'missing';
  return <tr key={row.key}><td data-label="资料名称"><span className="course-file-type">{fileKind(m)?.toUpperCase()||'文件'}</span><b>{m}</b><small>来源班级：{row.sourceIds.map(classLabel).filter(Boolean).join('、')}</small>{sharing(row).length>1&&<small>关联 {sharing(row).length} 个班级</small>}{row.edition&&<small>版本 {row.edition.version}</small>}<small>{a?.demo?'预置资料':a?Math.ceil(a.size/1024)+' KB':'缺少原文'}</small></td>
   <td data-label="所属书籍 / 章节">{loc?<><b>{loc.book}</b><small>{loc.chapter}</small></>:<small>未归类</small>}</td>
   <td data-label="状态"><span className={'course-file-status '+(!a?'pending':'')}>{state==='ready'?'已发布':state==='missing'?'待补充原文':state==='error'?'检查失败':'检查中'}</span><small>{state==='ready'?(a?.school?'服务器原文':'本地原文'):state==='missing'?'需重新上传':state==='error'?'浏览器存储不可用':'正在检查本地文件'}</small></td>
   <td data-label="操作"><div className="course-file-actions">{state==='ready'&&<button onClick={()=>setPreview(row.key)}>预览</button>}{row.writable?<>{state==='missing'?<button disabled={busy} onClick={()=>edit(row,true)}>补充原文</button>:<button onClick={()=>edit(row)} disabled={busy||!state||state==='error'}>编辑信息</button>}<button className="danger" disabled={busy} onClick={()=>void remove(row)}>删除</button></>:<small>只读资料</small>}</div></td></tr>
 })}</tbody></table></div>}
 {Object.values(fileChecks).includes('error')&&<p role="alert">无法检查浏览器文件。 <button onClick={()=>setCheckVersion(n=>n+1)}>重新检查</button></p>}
 {ready&&!filtered.length&&<div className="course-library-empty"><p>{!selectedIds.length?'请选择查看资料的班级':materialRows.length?'暂无匹配资料':'所选班级暂无资料'}</p>{!!selectedIds.length&&<button type="button" onClick={materialRows.length?resetFilters:upload}>{materialRows.length?'清除筛选':'上传资料'}</button>}</div>}
 {lastPage>0&&<div className="course-library-pagination"><span>第 {currentPage+1} / {lastPage+1} 页</span><button disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>上一页</button><button disabled={currentPage===lastPage} onClick={()=>setPage(currentPage+1)}>下一页</button></div>}
 </section></div><p className="course-library-note">{store.school?'资料由服务器存储并按班级授权访问；当前文件解析支持 25MB 以内的文件。':'本地预览版：文件保存在当前浏览器，单文件最大 25MB。'}</p></>}</div>
{draft&&draftCourse&&<div className="overlay" onClick={closeDraft}><div ref={draftDialog} className="modal" role="dialog" aria-modal="true" aria-label="课程资料配置" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{draft.original?'编辑资料信息':'上传课程资料'}</h2><button aria-label="关闭资料配置" disabled={busy} onClick={closeDraft}>×</button></div><label className="field document-drop" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy){if(e.dataTransfer.files.length!==1){setDraft({...draft,file:undefined});setError('请一次选择一个文件')}else selectFile(e.dataTransfer.files[0])}}}>{draft.requiresFile?'补充原文（必选）':draft.original?'替换文件（选填）':'选择文件或拖拽到此处'}<input aria-label="课程资料文件" type="file" accept=".pdf,.docx,.pptx,.xlsx" disabled={busy} onChange={e=>{selectFile(e.target.files?.[0]);e.target.value=''}}/><small>{draft.file?draft.file.name+' · '+Math.ceil(draft.file.size/1024)+' KB':'PDF、DOCX、PPTX、XLSX；本地最大25MB'}</small></label>{draft.file&&<button type="button" disabled={busy} onClick={()=>{setDraft({...draft,file:undefined});setError('')}}>取消选中文件</button>}<fieldset className="course-material-class-picker"><legend>关联班级 · 已选 {draft.classIds.length} 个</legend><p>选择可查看此资料的班级，可多选。</p><div className="course-material-class-options">{classOptions.map(c=>{const cls=store.classes.find(b=>b.id===c.classId);return <label key={c.id}><input type="checkbox" disabled={busy} checked={draft.classIds.includes(c.classId)} onChange={e=>setDraft({...draft,classIds:e.target.checked?[...draft.classIds,c.classId]:draft.classIds.filter(id=>id!==c.classId)})}/><span>{cls?.name||c.classId}<small>{c.classId}</small></span></label>})}</div></fieldset><label className="field">资料名称<input maxLength={180} readOnly={referenceCount>0} disabled={busy} value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></label>{referenceCount>0&&<p className="course-library-note">此资料已有 {referenceCount} 条关联记录，文件名称保持不变。书籍和章节仍可调整。</p>}<label className="field">所属书籍<input list="course-library-books" maxLength={100} disabled={busy} value={draft.book} onChange={e=>setDraft({...draft,book:e.target.value})}/></label><label className="field">所属章节<input list="course-library-chapters" maxLength={100} disabled={busy} value={draft.chapter} onChange={e=>setDraft({...draft,chapter:e.target.value})}/></label><datalist id="course-library-books">{outline.books.map(b=><option key={b.book} value={b.book}/>)}</datalist><datalist id="course-library-chapters">{(outline.books.find(b=>b.book===draft.book)?.chapters||[]).map(c=><option key={c.chapter} value={c.chapter}/>)}</datalist>{error&&<p role="alert">{error}</p>}<div className="modal-actions"><button disabled={busy} onClick={closeDraft}>取消</button><button className="primary" disabled={busy||!ready||unchanged||!draft.classIds.length||!!draft.original&&!draftRow?.writable} onClick={save}>{busy?'正在解析并保存…':draft.original&&!draft.file&&!draft.requiresFile?'保存修改':'保存并发布'}</button></div></div></div>}
 {archive.length>0&&<details className="course-library-archive"><summary>已归档原文 · {archive.length} 个版本</summary><p className="muted">仅授权教师可查看，归档版本不参与新答疑。</p>
 <label className="course-archive-search">搜索归档 <input value={archiveQuery} onChange={e=>{setArchiveQuery(e.target.value);setArchivePage(0)}} placeholder="搜索名称、书籍或章节"/></label>
 {visibleArchive.map(a=><div className="course-archive-row" key={archiveKey(a)}><div><b>{a.name}</b><small>{classLabel(a.courseId)} · {[a.location?.book,a.location?.chapter].filter(Boolean).join(' / ')||'未归类'} · {new Date(a.archivedAt).toLocaleString('zh-CN',{hour12:false})}</small></div>
 {fileChecks[a.asset.id]==='ready'?<button onClick={()=>setArchivePreview(archiveKey(a))}>查看归档</button>:<small>{fileChecks[a.asset.id]==='missing'?'本机原文缺失':fileChecks[a.asset.id]==='error'?'检查失败':'检查中'}</small>}</div>)}
 {!matchingArchive.length&&<p className="muted">暂无匹配的归档。</p>}
 {archiveLast>0&&<div className="course-library-pagination"><span>第 {archiveCurrent+1} / {archiveLast+1} 页</span><button disabled={!archiveCurrent} onClick={()=>setArchivePage(archiveCurrent-1)}>上一页</button><button disabled={archiveCurrent===archiveLast} onClick={()=>setArchivePage(archiveCurrent+1)}>下一页</button></div>}</details>}
 {archivedCourse&&archived&&<CourseDocumentPreview course={{...archivedCourse,name:archivedCourse.name+' · '+classLabel(archived.courseId),materials:[archived.name],materialAssets:{[archived.name]:archived.asset},materialOutline:archived.location?{[archived.name]:archived.location}:{}}} name={archived.name} archiveInfo={new Date(archived.archivedAt).toLocaleString('zh-CN',{hour12:false})} onClose={()=>setArchivePreview('')}/>}
 {previewRow&&<CourseDocumentPreview key={previewRow.key} course={{...rowCourse(previewRow),name:previewRow.course.name+' · '+classLabel(previewRow.course.id)}} name={previewRow.name} onClose={()=>setPreview('')}/>}</>;
}
