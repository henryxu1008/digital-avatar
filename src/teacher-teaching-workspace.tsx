import {useEffect,useRef,useState} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Course,Store,User} from './identity';
import {recordCourseChat,resolvePublishedCourseQA,visibleCourseChats} from './identity';
import {loadCourseFile} from './course-files';
import {matchDocumentSections} from './course-file-meta';
import type {DocumentHit} from './course-file-meta';
import {materialSections} from './course-materials';
import {CourseDocumentPreview} from './course-document-ui';
import {notesFor,saveLearningNote} from './learning-notes';
import {useDialogKeyboard} from './use-dialog-keyboard';
import './teacher-teaching-workspace.css';

type Props={store:Store;user:User;course:Course;courses:Course[];onCourse:(id:number)=>void;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;onTool:(page:string,id:number)=>void;onNote:(id:string)=>void;onQA:(id:string,version:number)=>void;onCreateQA:(draft:{question:string;answer:string;source:string})=>void;onCreateQuiz:(draft:{question:string;material:string;explanation:string})=>void};
const modes=['备课','出题','答疑','批阅'] as const;
const prompts:Record<typeof modes[number],string>={备课:'请整理本次授课的教学重点',出题:'请提取适合出题的知识点',答疑:'请解释所选资料中的核心概念',批阅:'请整理本章节的评价要点'};
const scene:Record<typeof modes[number],string>={备课:'课前预习',出题:'考前冲刺',答疑:'课堂答疑',批阅:'作业辅导'};
const guidance:Record<typeof modes[number],string>={备课:'备课建议：先核对概念，再安排课堂活动与课后练习。',出题:'出题建议：围绕原文确定知识点，在测验配置中填写选项和解析。',答疑:'答疑建议：核对原文和课程问答后，再向学生解释。',批阅:'批阅建议：结合原文核对关键得分点，在作业页面复核并发布成绩。'};
function teachingAnswer(m:{mode:string;a:string;qaRef?:unknown;documentRef?:unknown}){
 const selected=modes.find(x=>scene[x]===m.mode)||'答疑';
 return m.qaRef||m.documentRef?m.a+'\n\n'+guidance[selected]:'未匹配到课程原文或已发布问答。请补充具体知识点，或检查所选资料。\n\n'+guidance[selected];
}

export function TeacherTeachingWorkspace({store,user,course,courses,onCourse,setStore,notify,onTool,onNote,onQA,onCreateQA,onCreateQuiz}:Props){
 const storageKey='teacher-workspace:'+user.id+':'+course.id;
 const [initial]=useState(()=>{
  try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved)return {
   sources:Array.isArray(saved.sources)?course.materials.filter(m=>saved.sources.includes(m)):course.materials,
   mode:modes.find(m=>m===saved.mode)||'备课' as const,
   question:typeof saved.question==='string'?saved.question.slice(0,2000):'',
   citation:saved.citation&&course.materialAssets?.[saved.citation.material]?.id===saved.citation.assetId&&typeof saved.citation.label==='string'&&typeof saved.citation.excerpt==='string'&&saved.citation.excerpt.length<=800?saved.citation as DocumentHit:undefined
  }}catch{}
  return {sources:course.materials,mode:'备课' as const,question:'',citation:undefined};
 });
 const [sources,setSources]=useState(initial.sources),[mode,setMode]=useState<typeof modes[number]>(initial.mode);
 const [sourceQuery,setSourceQuery]=useState('');
 const [historyQuery,setHistoryQuery]=useState(''),[historyMode,setHistoryMode]=useState('全部'),[historyLimit,setHistoryLimit]=useState(20);
 const [question,setQuestion]=useState(initial.question),[busy,setBusy]=useState(false),[preview,setPreview]=useState<{name:string;label?:string}|null>(null);
 const [citation,setCitation]=useState<DocumentHit|undefined>(initial.citation);const questionRef=useRef<HTMLTextAreaElement>(null);
 const [progress,setProgress]=useState<{done:number;total:number}|null>(null);
 const operation=useRef(0),fileCache=useRef(new Map<string,Promise<Awaited<ReturnType<typeof loadCourseFile>>['sections']>>());
 useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify({sources:sources.filter(m=>course.materials.includes(m)),mode,question,citation}))}catch{}},[storageKey,sources,mode,question,citation,course.materials]);
 useEffect(()=>{if(citation&&(!sources.includes(citation.material)||course.materialAssets?.[citation.material]?.id!==citation.assetId))setCitation(undefined)},[citation,sources,course.materialAssets]);
 useEffect(()=>{setSources(old=>old.every(m=>course.materials.includes(m))?old:old.filter(m=>course.materials.includes(m)))},[course.materials]);
 const draftKey=storageKey+':outline';
 const [savedDraft,setSavedDraft]=useState<{title:string;content:string;sources:string[];versions:Record<string,string>}|null>(()=>{try{const d=JSON.parse(sessionStorage.getItem(draftKey)||'null');return d&&typeof d.title==='string'&&typeof d.content==='string'&&Array.isArray(d.sources)&&d.sources.every((m:string)=>course.materials.includes(m)&&(!d.versions?.[m]||course.materialAssets?.[m]?.id===d.versions[m]))?d:null}catch{return null}});
 const [draft,setDraft]=useState<{title:string;content:string}|null>(null),[draftSources,setDraftSources]=useState<string[]>([]);
 useEffect(()=>{try{if(savedDraft)sessionStorage.setItem(draftKey,JSON.stringify(savedDraft));else sessionStorage.removeItem(draftKey)}catch{}},[draftKey,savedDraft]);
 const messagesRef=useRef<HTMLDivElement>(null);
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 const messages=visibleCourseChats(store,user,course.id),notes=notesFor(store,user).filter(n=>n.courseId===course.id).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,5);
 const matchingMessages=messages.filter(m=>(historyMode==='全部'||m.mode===scene[historyMode as typeof modes[number]])&&[m.q,m.a,...m.sources].join(' ').toLocaleLowerCase().includes(historyQuery.trim().toLocaleLowerCase()));
 const shownMessages=matchingMessages.slice(-historyLimit);
 useEffect(()=>{const el=messagesRef.current;if(el)el.scrollTop=el.scrollHeight},[messages.length]);
 const cls=store.classes.find(c=>c.id===course.classId);
 const {books,unassigned}=materialSections(course);
 const toggle=(name:string)=>setSources(old=>old.includes(name)?old.filter(x=>x!==name):[...old,name]);
 const matchesSource=(name:string)=>!sourceQuery.trim()||[name,course.materialOutline?.[name]?.book,course.materialOutline?.[name]?.chapter].some(v=>v?.toLowerCase().includes(sourceQuery.trim().toLowerCase()));
 const filteredBooks=books.map(b=>({...b,chapters:b.chapters.map(ch=>({...ch,files:ch.files.filter(matchesSource)})).filter(ch=>ch.files.length)})).filter(b=>b.chapters.length);
 const filteredOther=unassigned.filter(matchesSource);
 function changeDraft(next:{title:string;content:string}){setDraft(next);setSavedDraft(old=>old?{...old,...next}:old)}
 async function loadSelected(token:number){
  const files:({material:string;assetId:string;sections:Awaited<ReturnType<typeof loadCourseFile>>['sections']}|null)[]=Array(sources.length).fill(null);
  let cursor=0,done=0;setProgress({done:0,total:sources.length});
  async function worker(){while(cursor<sources.length&&operation.current===token&&mounted.current){const i=cursor++,material=sources[i],asset=course.materialAssets?.[material];
   if(asset)try{let pending=fileCache.current.get(asset.id);if(!pending){pending=loadCourseFile(asset).then(d=>d.sections).catch(e=>{fileCache.current.delete(asset.id);throw e});if(fileCache.current.size>=40){const oldest=fileCache.current.keys().next().value;if(oldest)fileCache.current.delete(oldest)}fileCache.current.set(asset.id,pending)}files[i]={material,assetId:asset.id,sections:await pending}}catch{}
   done++;if(operation.current===token&&mounted.current)setProgress({done,total:sources.length});
  }}
  await Promise.all(Array.from({length:Math.min(4,sources.length)},()=>worker()));
  return {files:files.filter((f):f is NonNullable<typeof f>=>!!f),unavailable:sources.filter(m=>!files.some(f=>f?.material===m))};
 }
 function cancelReading(){operation.current++;setBusy(false);setProgress(null);notify('已取消读取，输入内容已保留。')}
 function citeSection(name:string,section?:{label:string;text:string}){
  const asset=course.materialAssets?.[name];if(!asset||!section?.text.trim())return;
  setCitation({material:name,assetId:asset.id,label:section.label,excerpt:section.text.trim().slice(0,800)});
  setSources(old=>old.includes(name)?old:[...old,name]);setQuestion((old:string)=>old.trim()?old:'请解释所引用原文的核心概念');setPreview(null);
  requestAnimationFrame(()=>questionRef.current?.focus());
 }
 async function send(){
  const q=question.trim();if(busy||!q||!sources.length)return;
  const token=++operation.current;setBusy(true);
  try{
   const direct=citation&&sources.includes(citation.material)&&course.materialAssets?.[citation.material]?.id===citation.assetId?citation:undefined;
   const qa=direct?undefined:resolvePublishedCourseQA(store,user,course.id,q),loaded=qa||direct?{files:[],unavailable:[]}:await loadSelected(token),files=loaded.files;
   if(!mounted.current||operation.current!==token)return;
   if(!qa&&!direct&&!files.length){notify('所选资料原文无法读取，请预览检查或重新上传。问题已保留。');return}
   const hit=direct||matchDocumentSections(files,q),input={courseId:course.id,q,mode:scene[mode],sources:qa?sources:direct?[direct.material]:files.map(f=>f.material),documentHit:hit,preferDocument:!!direct};
   const next=recordCourseChat(store,user,input);if(next===store){notify('未发送，请检查课程授权和所选资料。');return}
   setStore(s=>recordCourseChat(s,user,input));setQuestion('');setCitation(undefined);setHistoryQuery('');setHistoryMode('全部');setHistoryLimit(20);
   if(loaded.unavailable.length)notify('部分资料无法读取，已使用其余资料。');else if(!qa&&!hit)notify('未匹配到资料原文，请调整问题或补充资料。');
  }catch{if(mounted.current&&operation.current===token)notify('发送失败，请检查资料后重试。问题已保留。')}finally{if(mounted.current&&operation.current===token){setBusy(false);setProgress(null)}}
 }
 async function outline(){
  if(busy)return;if(savedDraft){setDraft({title:savedDraft.title,content:savedDraft.content});setDraftSources(savedDraft.sources);return}if(!sources.length)return;const token=++operation.current;setBusy(true);
  try{
   const {files,unavailable}=await loadSelected(token);if(!mounted.current||operation.current!==token)return;
   const excerpts=files.flatMap(f=>f.sections.filter(s=>s.text.trim()).slice(0,2).map(s=>({source:f.material+' · '+s.label,text:s.text.trim().slice(0,400)})));
   if(!excerpts.length){notify('所选资料没有可读取的原文，请上传或恢复课程资料。');return}
   let remaining=17500;const included=excerpts.filter(x=>{const size=x.source.length+x.text.length+12;if(size>remaining)return false;remaining-=size;return true});
   setDraftSources(files.map(f=>f.material));
   const next={title:(course.name+' · 教学提纲').slice(0,120),content:'一、教学目标\n请结合课程要求填写教学目标。\n\n二、核心内容（原文摘录）\n'+included.map(x=>'• '+x.text+'\n  来源：'+x.source).join('\n\n')+'\n\n三、课堂活动\n请补充活动安排与时间。\n\n四、课后练习\n请补充练习与评价标准。'};
   setSavedDraft({...next,sources:files.map(f=>f.material),versions:Object.fromEntries(files.map(f=>[f.material,f.assetId]))});setDraft(next);
   if(included.length<excerpts.length)notify('资料较多，提纲仅摘录部分原文，可继续补充。');else if(unavailable.length)notify('部分资料无法读取，提纲仅使用可读取资料。');
  }catch{if(mounted.current&&operation.current===token)notify('提纲生成失败，请检查资料后重试。')}finally{if(mounted.current&&operation.current===token){setBusy(false);setProgress(null)}}
 }
 function saveDraft(){
  if(!draft)return;
  const next=saveLearningNote(store,user,{...draft,courseId:course.id,sourceMaterials:draftSources,sourceVersions:savedDraft?.versions});
  if(next===store){notify('保存失败，请检查内容与课程资料授权。');return}
  setStore(next);setDraft(null);setSavedDraft(null);notify('已保存至备课笔记，仅本人可见。');
 }
 const sourceRow=(name:string)=><div className="teach-source-row" key={name}><label><input type="checkbox" checked={sources.includes(name)} disabled={busy} onChange={()=>toggle(name)}/><span>{name}</span></label><button type="button" onClick={()=>setPreview({name})}>预览</button></div>;
 function toggleGroup(names:string[]){setSources(old=>names.every(n=>old.includes(n))?old.filter(n=>!names.includes(n)):[...new Set([...old,...names])])}
 return <div className="teach-workspace">
  <div className="teach-heading"><div><h1>教学工作台</h1><p>围绕授权课程备课、整理问答与开展教学辅助。</p></div>
   <label>授课课程 <select aria-label="教学工作台课程" value={course.id} onChange={e=>onCourse(Number(e.target.value))}>{courses.map(c=><option key={c.id} value={c.id}>{c.name} · {store.classes.find(k=>k.id===c.classId)?.name||'未分班'}</option>)}</select></label>
   <span className="teach-class">授课班级 · {cls?.name||'未分配'}</span></div>
  <div className="teach-grid">
   <section className="teach-panel teach-sources"><h2>课程与资料</h2><p className="teach-hint">勾选本次使用的资料 · {sources.length}/{course.materials.length}</p>
    {!!course.materials.length&&<><input className="teach-source-search" aria-label="搜索课程资料" placeholder="搜索资料、书名或章节" value={sourceQuery} onChange={e=>setSourceQuery(e.target.value)}/><div className="teach-source-actions"><button disabled={busy||sources.length===course.materials.length} onClick={()=>setSources(course.materials)}>全选</button><button disabled={busy||!sources.length} onClick={()=>setSources([])}>清空选择</button></div></>}
    {filteredBooks.map(b=><div className="teach-book" key={b.book}><h3>{b.book}</h3>{b.chapters.map(ch=><div key={ch.chapter}><div className="teach-chapter-head"><h4>{ch.chapter}</h4>{ch.files.length>1&&<button disabled={busy} onClick={()=>toggleGroup(ch.files)}>{ch.files.every(n=>sources.includes(n))?'取消本章':'选择本章'}</button>}</div>{ch.files.map(sourceRow)}</div>)}</div>)}
    {!!filteredOther.length&&<div className="teach-book"><h3>其他资料</h3>{filteredOther.map(sourceRow)}</div>}
    {!!course.materials.length&&!filteredBooks.length&&!filteredOther.length&&<p className="teach-hint">没有匹配的资料，请调整搜索词。</p>}
    {!course.materials.length&&<p className="teach-hint">暂无课程资料。</p>}
    <button type="button" onClick={()=>onTool('教材与资料',course.id)}>管理教材与资料 →</button>
   </section>
   <section className="teach-panel teach-chat"><h2>AI教学助手</h2>
    <div className="teach-tabs" aria-label="教学场景">{modes.map(m=><button key={m} aria-pressed={mode===m} onClick={()=>setMode(m)}>{m}</button>)}</div>
    {!!messages.length&&<div className="teach-history-filter"><input aria-label="搜索教学对话" placeholder="搜索本课程对话" value={historyQuery} onChange={e=>{setHistoryQuery(e.target.value);setHistoryLimit(20)}}/><select aria-label="筛选对话场景" value={historyMode} onChange={e=>{setHistoryMode(e.target.value);setHistoryLimit(20)}}><option>全部</option>{modes.map(m=><option key={m}>{m}</option>)}</select></div>}
    <div className="teach-messages" ref={messagesRef} role="log" aria-label="教学对话">{!messages.length&&<p className="teach-hint">选择资料后输入教学问题，或使用下方快捷提问。</p>}
     {!!messages.length&&!matchingMessages.length&&<p className="teach-hint">没有匹配的对话，请调整搜索或场景。</p>}
     {matchingMessages.length>historyLimit&&<button onClick={()=>setHistoryLimit(n=>n+20)}>查看更多历史对话</button>}
     {shownMessages.map(m=><article key={m.time}><small className="teach-message-meta">{modes.find(x=>scene[x]===m.mode)||m.mode} · {new Date(m.time).toLocaleString('zh-CN')}</small><p className="teach-question">{m.q}</p><div className="teach-answer">{teachingAnswer(m)}{m.documentRef&&<button onClick={()=>setPreview({name:m.documentRef!.material,label:m.documentRef!.label})}>查看来源 · {m.documentRef.label}</button>}{m.qaRef&&<button onClick={()=>onQA(m.qaRef!.id,m.qaRef!.version)}>查看课程问答 · V{m.qaRef.version}</button>}{m.documentRef&&<button onClick={()=>onCreateQuiz({question:m.q.slice(0,500),material:m.documentRef!.material,explanation:m.documentRef!.excerpt.slice(0,1000)})}>整理为自测题</button>}{m.documentRef&&<button onClick={()=>onCreateQA({question:m.q.slice(0,300),answer:m.documentRef!.excerpt,source:m.documentRef!.material+' · '+m.documentRef!.label})}>整理为课程问答</button>}
      <button disabled={notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)} onClick={()=>{const next=saveLearningNote(store,user,{title:(course.name+' · 备课记录').slice(0,120),content:m.q+'\n\n'+teachingAnswer(m),courseId:course.id,chatSnapshot:m,origin:'课程对话',sourceMaterials:m.sources,sourceVersions:m.sourceVersions});if(next===store){notify('保存失败，请检查资料授权。');return}setStore(next);notify('已保存至备课笔记')}}>{notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)?'已保存备课笔记':'保存备课笔记'}</button></div></article>)}
    </div>
    <div className="teach-shortcuts"><button onClick={()=>setQuestion((old:string)=>old.trim()?old.trimEnd()+'\n'+prompts[mode]:prompts[mode])} disabled={busy||question.length+prompts[mode].length+1>2000}>填入{mode}提问</button></div>
    {citation&&<div className="teach-citation-context"><span>引用原文 · {citation.material} / {citation.label}</span><button disabled={busy} onClick={()=>setCitation(undefined)}>移除引用</button></div>}
    {busy&&progress&&<div className="teach-read-progress" role="status"><span>读取资料 {progress.done}/{progress.total}</span><progress value={progress.done} max={progress.total}/><button onClick={cancelReading}>取消读取</button></div>}
    <form onSubmit={e=>{e.preventDefault();void send()}}><textarea ref={questionRef} aria-label="教学问题" placeholder="输入教学问题或备课要求" maxLength={2000} disabled={busy} value={question} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
     <div className="teach-compose-actions"><small>{sources.length?'本地原文与已发布问答匹配 · Ctrl/⌘ + Enter 发送':'请先勾选课程资料'}</small><button className="primary" disabled={busy||!question.trim()||!sources.length}>{busy?'读取中…':'发送'}</button></div></form>
   </section>
   <section className="teach-panel teach-tools"><h2>教学工具</h2>
    <button className="teach-tool" disabled={busy||(!sources.length&&!savedDraft)} onClick={()=>void outline()}><b>{savedDraft?'继续编辑教案提纲':'生成教案提纲'}</b><small>{savedDraft?'恢复本次浏览器会话中未保存的提纲':'根据选中资料整理可编辑提纲'}</small></button>
    {[['配置测验','AI出题','维护并发布课程自测题'],['整理课程问答','问答库','维护学生可用的标准答案'],['批阅作业','作业与测验','查看本课程待批阅的提交'],['查看课程学情','学情分析','查看知识点掌握情况'],['定向复习资料','教学干预','向学生或班级发送复习内容']].map(([label,page,desc])=><button className="teach-tool" key={page} onClick={()=>onTool(page,course.id)}><b>{label} →</b><small>{desc}</small></button>)}
    <h2 className="teach-recent-title">最近备课笔记</h2>
    {notes.length?notes.map(n=><button key={n.id} className="teach-note" onClick={()=>onNote(n.id)}>{n.title}</button>):<p className="teach-hint">暂无本课程备课笔记。</p>}
    <button onClick={()=>onTool('学习笔记',course.id)}>查看备课笔记 →</button>
   </section>
  </div>
  {preview&&<CourseDocumentPreview course={course} name={preview.name} initialLabel={preview.label} onClose={()=>setPreview(null)} studyLabel="引用本页提问" onStudy={section=>citeSection(preview.name,section)}/>}
  {draft&&<TeachingDraftDialog draft={draft} onChange={changeDraft} onClose={()=>setDraft(null)} onDiscard={()=>{setDraft(null);setSavedDraft(null)}} onSave={saveDraft}/>}
 </div>;
}

function TeachingDraftDialog({draft,onChange,onClose,onDiscard,onSave}:{draft:{title:string;content:string};onChange:(d:{title:string;content:string})=>void;onClose:()=>void;onDiscard:()=>void;onSave:()=>void}){
 const close=()=>onClose();
 const ref=useDialogKeyboard(true,close);
 return <div className="overlay"><div className="modal teach-draft-modal" ref={ref} role="dialog" aria-modal="true" aria-label="编辑教案提纲"><div className="modal-head"><h2>编辑教案提纲</h2><button onClick={close} aria-label="关闭">×</button></div>
  <label className="field">标题<input maxLength={120} value={draft.title} onChange={e=>onChange({...draft,title:e.target.value})}/></label>
  <label className="field">提纲内容<textarea maxLength={20000} rows={14} value={draft.content} onChange={e=>onChange({...draft,content:e.target.value})}/></label>
  <p className="teach-hint">关闭后可在本次浏览器会话中继续编辑。</p>
  <div className="modal-actions"><button onClick={()=>{if(window.confirm('确定丢弃这份未保存的提纲？'))onDiscard()}}>丢弃草稿</button><button onClick={close}>稍后编辑</button><button className="primary" disabled={!draft.title.trim()||!draft.content.trim()} onClick={onSave}>保存至备课笔记</button></div>
 </div></div>;
}
