import {useEffect,useLayoutEffect,useRef,useState,type Dispatch,type SetStateAction} from 'react';
import equal from 'fast-deep-equal';
import {schoolSession} from './school-session';
import {downloadStudioFile,studioPresentationFile} from './studio-download';
import type {Me} from '../shared/teaching-api';
import type {StudioRecord,StudioSummary,TeacherStudioDraftFields} from '../shared/studio-batch.mjs';
import {teacherDraftFields,teacherDraftOutput,validTeacherDraft} from '../shared/teacher-studio.mjs';
import type {StudioOutput} from './studio-tasks';
import {StudioArtifactView} from './studio-workbench';
import {SchoolFlashcardEditor} from './school-flashcards';
import {SchoolFlashcardDownload} from './school-flashcard-download';
import type {LearningArtifact} from './learning-artifacts';
import type {Course,Store,User} from './identity';
import {saveTeacherStudioNote} from './teacher-studio-note';
import {saveTeacherStudioKnowledge} from './school-teacher-studio-knowledge';
import {knowledgeAvatarIds} from './personal-knowledge';
import {avatarBlocked} from './avatar-moderation';
import {teacherStudioRead,teacherStudioList,teacherStudioSave} from './school-teacher-studio';
const kindName=(s:string)=>s==='知识卡片与学习笔记'?'知识卡片':s;
const teacherDeckSource=(revision:number)=>'教师整理稿 · V'+revision+'；原生成出处：';
const message=(e:unknown)=>e instanceof Error?e.message:'未能核对原教师会话。';
type Viewer={store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void};
function RecordBody({r,draft,editable=false,onChange,savedVersion,...viewer}:Viewer&{r:StudioRecord;draft?:TeacherStudioDraftFields;editable?:boolean;savedVersion?:number;onChange?:(output:StudioOutput)=>void}){
 if(!r.artifact)return null;
 const name=viewer.store.courses.find(c=>c.id===r.plan.courseId)?.name||'课程',refs=r.plan.sourceRefs||[];
 const output=draft?teacherDraftOutput(draft,r.artifact.output):r.artifact.output;
 const item:LearningArtifact={id:'teacher-result:'+r.id,kind:'教学产物',artifactType:'教学内容',sourceId:'teacher-studio:'+r.id,
  title:draft?.title??(name+' · '+kindName(r.plan.kind)),courseName:name,courseId:r.plan.courseId,createdAt:r.artifact.createdAt,
  materials:refs.map(v=>v.material),sourceVersions:Object.fromEntries(refs.map(v=>[v.material,v.fileId])),
  content:output.cards.map(c=>c.heading+'：'+c.text).join('\n'),studio:output};
 return <StudioArtifactView {...viewer} item={item} preview editable={editable} onOutputChange={onChange} deckSourcePrefix={savedVersion!==undefined?teacherDeckSource(savedVersion):undefined}/>;
}
function TeacherStudioResult({r,me,onContinue,...viewer}:Viewer&{r:StudioRecord;me:Me;onContinue:(r:StudioRecord)=>void}){
 const [edit,setEdit]=useState<{draft:TeacherStudioDraftFields;revision:number}|null>(null),[saving,setSaving]=useState(false),[warning,setWarning]=useState('');
 const [chooseKnowledge,setChooseKnowledge]=useState(false),[avatarTarget,setAvatarTarget]=useState(''),[libraryTarget,setLibraryTarget]=useState('');
 const flight=useRef<AbortController|null>(null);
 useEffect(()=>()=>flight.current?.abort(),[me.school,me.userId,me.role,r.id]);
 const avatars=(viewer.store.personal[viewer.user.id]?.avatars||[]).filter(a=>a.school&&!avatarBlocked(viewer.store,viewer.user.id,a.id));
 const avatar=avatars.find(a=>a.school?.avatarId===avatarTarget);
 const libraries=(viewer.store.schoolAssets?.libraries||[]).filter(l=>l.scope==='personal'&&l.canEdit&&l.enabled&&!!avatar&&knowledgeAvatarIds(viewer.store,viewer.user,l.libraryId).includes(avatar.id));
 const library=libraries.find(l=>l.libraryId===libraryTarget);
 const original=r.artifact!.output,name=viewer.store.courses.find(c=>c.id===r.plan.courseId)?.name||'课程';
 const open=()=>{setWarning('');setChooseKnowledge(false);setEdit({draft:r.teacherDraft?teacherDraftFields(r.teacherDraft.title,teacherDraftOutput(r.teacherDraft,original)):teacherDraftFields(name+' · '+kindName(r.plan.kind),original),revision:r.teacherDraft?.revision??0})};
 async function save(destination:'product'|'note'|'knowledge'){
  if(!edit||flight.current)return;
  if(destination==='knowledge'&&(!avatar?.school||!library)){setChooseKnowledge(true);return}
  const ctl=flight.current=new AbortController(),signal=AbortSignal.any([ctl.signal,AbortSignal.timeout(40000)]);
  setSaving(true);setWarning('');
  let productSaved=false;
  try{
   if(destination==='note'){
    await saveTeacherStudioNote(me,r,edit.draft,signal);
    if(!ctl.signal.aborted){setEdit(null);viewer.notify('已另存为教师笔记。')}
    return;
   }
   const persisted=await teacherStudioSave(me,r,edit.draft,signal,edit.revision);
   productSaved=true;
   if(ctl.signal.aborted)return;
   if(destination==='knowledge'&&avatar?.school&&library){
    setEdit(current=>current&&({...current,revision:persisted.revision,draft:{title:persisted.title,cards:persisted.cards}}));
    await saveTeacherStudioKnowledge(me,r,persisted,{avatarId:avatar.school.avatarId,avatarRevision:avatar.school.revision,mountRevision:avatar.school.mountRevision},{libraryId:library.libraryId,revision:library.revision},signal);
    if(!ctl.signal.aborted){setEdit(null);setChooseKnowledge(false);viewer.notify('已保存为教学产物并纳入分身知识库。')}
   }else{setEdit(null);viewer.notify('教师整理稿已保存，原生成回执保持不变。')}
  }catch(e){if(!ctl.signal.aborted)setWarning(productSaved&&destination==='knowledge'?'教学产物已保存，但知识库未确认，请重试。'+message(e):message(e))}
  finally{if(flight.current===ctl)flight.current=null;if(!ctl.signal.aborted)setSaving(false)}
 }
 const inline=original.kind==='知识信息图'||original.kind==='知识卡片与学习笔记';
 const change=(draft:TeacherStudioDraftFields)=>setEdit(previous=>previous&&({...previous,draft}));
 return <><b>{kindName(r.plan.kind)} · {original.cards.length} 项</b>{!edit&&<RecordBody r={r} {...viewer}/>}
 <div className="teach-answer-actions"><button type="button" disabled={!!edit} onClick={open}>{edit?'正在整理成果':r.teacherSaved?'再次编辑已保存成果':'整理并保存成果'}</button>
 {!!r.teacherSaved&&<small role="status">已保存到成果</small>}
 <button type="button" disabled={saving||!!edit} onClick={()=>onContinue(r)}>继续处理</button>{!edit&&r.plan.kind==='记忆闪卡'&&<SchoolFlashcardEditor me={me} taskId={r.id} source={{kind:'course',courseId:r.plan.courseId,digest:r.digest}} notify={viewer.notify} onClosed={()=>window.dispatchEvent(new Event('school-teacher-studio-changed'))}/>}</div>
 {edit&&<section className="teach-draft-modal teach-draft-inline" aria-label="编辑教师Studio成果">
  <div className="teach-draft-head"><div><span>AI 教学辅助 · 教师审核</span><h2>编辑教学内容</h2><p>整理稿与原模型回复分别保存；原文出处和结构保持不变，修改内容由教师核对。</p></div></div>
  <label className="field teach-draft-title">标题<input aria-label="成果标题" maxLength={120} disabled={saving} value={edit.draft.title} onChange={e=>change({...edit.draft,title:e.target.value})}/></label>
  <fieldset disabled={saving} style={{border:0,padding:0,minWidth:0}}>
  {inline?<RecordBody r={r} draft={edit.draft} editable onChange={output=>change({...edit.draft,cards:output.cards.map(({heading,text})=>({heading,text}))})} {...viewer}/>:<>
  <div className="studio-card-stack">{edit.draft.cards.map((c,i)=><div className="notice" key={i}>
  <label>第 {i+1} 项标题<input className="studio-inline-heading-edit" aria-label={'编辑第 '+(i+1)+' 张标题'} maxLength={160} value={c.heading} onChange={e=>change({...edit.draft,cards:edit.draft.cards.map((r,j)=>i===j?{...r,heading:e.target.value}:r)})}/></label>
  <label>内容<textarea className="studio-inline-text-edit" aria-label={'编辑第 '+(i+1)+' 张内容'} maxLength={6000} value={c.text} onChange={e=>change({...edit.draft,cards:edit.draft.cards.map((r,j)=>i===j?{...r,text:e.target.value}:r)})}/></label></div>)}</div>
  <RecordBody r={r} draft={edit.draft} {...viewer}/></>}
  </fieldset>
  {warning&&<p role="alert">{warning}</p>}
  {chooseKnowledge&&<div className="teach-draft-publish-options" aria-label="选择分身知识库">
   <label className="field">目标分身<select aria-label="成果目标分身" disabled={saving} value={avatarTarget} onChange={e=>{setAvatarTarget(e.target.value);setLibraryTarget('')}}><option value="">选择目标分身</option>{avatars.map(a=><option key={a.id} value={a.school!.avatarId}>{a.name}</option>)}</select></label>
   <label className="field">保存到知识库<select aria-label="成果目标知识库" disabled={saving||!libraries.length} value={libraryTarget} onChange={e=>setLibraryTarget(e.target.value)}><option value="">{libraries.length?'选择知识库':'该分身暂无关联知识库'}</option>{libraries.map(l=><option key={l.libraryId} value={l.libraryId}>{l.name}</option>)}</select></label>
   <small>同步保存一份教学产物；仅可使用个人分身已关联且可写的知识库。</small>
  </div>}
  <div className="teach-draft-footer"><div className="teach-draft-footer-actions">
   <button type="button" disabled={saving} onClick={()=>{setEdit(null);window.dispatchEvent(new Event('school-teacher-studio-changed'))}}>取消</button>
   <button type="button" disabled={saving||!validTeacherDraft(edit.draft,original)} onClick={()=>void save('note')}>另存为教师笔记</button>
   <button type="button" className="primary" disabled={saving||!validTeacherDraft(edit.draft,original)} onClick={()=>void save('product')}>{saving?'正在保存整理稿…':'保存为教学产物'}</button>
   <button type="button" disabled={saving||!validTeacherDraft(edit.draft,original)||chooseKnowledge&&(!avatar||!library)} onClick={()=>void save('knowledge')}>保存为分身知识库</button>
  </div></div>
 </section>}</>;
}
export function SchoolTeacherStudioTurns({me,courseId,initialId,onContinue,...viewer}:Viewer&{me:Me;courseId:number;initialId?:string;onContinue:(r:StudioRecord)=>void}){
 const [rows,setRows]=useState<{r:StudioRecord;saved:boolean}[]>([]),[notice,setNotice]=useState(''),[limit,setLimit]=useState(20),[refresh,setRefresh]=useState(0),[more,setMore]=useState(false);
 useEffect(()=>{
  let ctl:AbortController|undefined,revision=0,timer:ReturnType<typeof setTimeout>|undefined,active=true,scrolled=false;
  async function load(){
   clearTimeout(timer);ctl?.abort();const controller=ctl=new AbortController(),seq=++revision;
   try{
    const page:StudioSummary[]=[];let cursor:string|undefined;
    do{const next=await teacherStudioList(me,courseId,false,controller.signal,cursor);page.push(...next.rows);cursor=next.next}while(cursor&&page.length<limit);
    const items=await Promise.all(page.map(async s=>({r:await teacherStudioRead(me,courseId,s.id,controller.signal),saved:!!s.teacherSaved})));
    if(initialId&&!page.some(s=>s.id===initialId)){const r=await teacherStudioRead(me,courseId,initialId,controller.signal);items.push({r,saved:!!r.teacherSaved})}
    if(!active||seq!==revision)return;
    setRows(items);setMore(!!cursor);setNotice('');
    if(initialId&&!scrolled){scrolled=true;requestAnimationFrame(()=>document.getElementById('teacher-studio:'+initialId)?.scrollIntoView({block:'center'}))}
    if(items.some(({r})=>r.state==='waiting'||r.state==='running'))timer=setTimeout(load,2000);
   }catch(e){if(active&&seq===revision&&!controller.signal.aborted){setRows([]);setNotice(message(e))}}
  }
  void load();const reload=()=>void load();window.addEventListener('school-teacher-studio-changed',reload);window.addEventListener('focus',reload);
  return()=>{active=false;clearTimeout(timer);ctl?.abort();window.removeEventListener('school-teacher-studio-changed',reload);window.removeEventListener('focus',reload)};
 },[me,courseId,initialId,limit,refresh]);
 return <>{more&&<button onClick={()=>setLimit(v=>v+20)}>查看更多 Studio 创作</button>}{[...rows].reverse().map(({r})=><article key={r.id} id={'teacher-studio:'+r.id} aria-label={kindName(r.plan.kind)+' · 教师会话'}>
 <small className="teach-message-meta">Studio 创作 · {new Date(r.createdAt).toLocaleString()}</small>
 <p className="teach-question">请根据当前选中的课程资料制作{kindName(r.plan.kind)}{r.plan.teacherConversation?.instructions?'。补充要求：'+r.plan.teacherConversation.instructions:''}</p>
 <div className="teach-answer" aria-live="polite">{r.artifact?<TeacherStudioResult r={r} me={me} onContinue={onContinue} {...viewer}/>:
 r.state==='failed'?<>{r.error||'生成未完成。'} 请核对原回执，不会重复调用模型。</>:'正在生成，离开后可在原会话核对。'}</div></article>)}
 {notice&&<p role="status">{notice} <button onClick={()=>setRefresh(n=>n+1)}>核对原任务</button></p>}</>;
}
function TeacherPptxDownload({r,me,courseName,notify}:Pick<Viewer,'notify'>&{r:StudioRecord;me:Me;courseName:string}){
 const [busy,setBusy]=useState(false),flight=useRef<AbortController|null>(null);
 // The exact saved detail owns the download. Closing/navigating/reloading
 // that detail must not let an old authorization response release a file.
 useLayoutEffect(()=>()=>flight.current?.abort(),[]);
 async function save(){
  if(flight.current)return;
  const ctl=flight.current=new AbortController(),session=schoolSession;
  setBusy(true);
  try{
   if(!session?.active)throw Error('成果已不可访问');
   const signal=session.guardRead(AbortSignal.any([ctl.signal,AbortSignal.timeout(40000)]));
   async function current(){
    signal.throwIfAborted();
    const live=await teacherStudioRead(me,r.plan.courseId,r.id,signal);
    signal.throwIfAborted();
    if(!session!.active||session!.expires<=Date.now()||!live.teacherSaved||live.state!=='completed'||
     live.plan.kind!=='课件PPT'||!live.artifact||live.digest!==r.digest||!equal(live.artifact,r.artifact)||
     !equal(live.steps,r.steps)||!equal(live.teacherDraft,r.teacherDraft))
     throw Error('整理稿可能已有更新，请核对最新版本。');
    return live;
   }
   const live=await current(),draft=live.teacherDraft,original=live.artifact!.output;
   const title=draft?.title??(courseName+' · 课件PPT');
   const output=draft?teacherDraftOutput(draft,original):original;
   const file=await studioPresentationFile(title,output,draft?{subject:'教师整理稿 · V'+draft.revision+'；原文出处保持不变，修改内容由教师核对。',sourcePrefix:teacherDeckSource(draft.revision)}:undefined);
   // The server revalidates original material versions, school access,
   // owner and the saved revision after the asynchronous package build.
   await current();
   signal.throwIfAborted();
   downloadStudioFile(file,(title.replace(/[\\/:*?"<>|]/g,'_').slice(0,90)||'学习产物')+'.pptx');
  }catch(e){if(!ctl.signal.aborted)notify(message(e))}
  finally{if(flight.current===ctl){flight.current=null;if(!ctl.signal.aborted)setBusy(false)}}
 }
 return <button type="button" disabled={busy} onClick={()=>void save()}>{busy?'正在导出…':'下载PPT'}</button>;
}
function TeacherFlashcardDownload({r,me,courseName,notify}:Pick<Viewer,'notify'>&{r:StudioRecord;me:Me;courseName:string}){
 return <SchoolFlashcardDownload scope={JSON.stringify([me.school,me.userId,me.role,r.id,r.digest,r.teacherDraft?.revision,r.teacherSaved])} notify={notify} read={async signal=>{
  const live=await teacherStudioRead(me,r.plan.courseId,r.id,signal);
  if(!live.teacherSaved||live.state!=='completed'||live.plan.kind!=='记忆闪卡'||!live.artifact||live.digest!==r.digest||
   !equal(live.artifact,r.artifact)||!equal(live.steps,r.steps)||!equal(live.teacherDraft,r.teacherDraft))
   throw Error('整理稿可能已有更新，请核对最新版本。');
  const draft=live.teacherDraft,original=live.artifact.output;
  const title=draft?.title??courseName+' · 记忆闪卡',studio=draft?teacherDraftOutput(draft,original):original;
  return {id:live.id,sourceId:'teacher-studio:'+live.id,kind:'记忆闪卡',title,courseName:draft?courseName+' · 教师整理稿 V'+draft.revision:courseName,
   courseId:live.plan.courseId,createdAt:live.artifact.createdAt,materials:live.plan.sourceRefs?.map(r=>r.material)??[],content:title,studio};
 }}/>;
}
export function SchoolTeacherStudioArtifacts({me,courses,onSource,...viewer}:Viewer&{me:Me;courses:Course[];onSource:(courseId:number,id:string)=>void}){
 const allowed=courses.filter(c=>me.courses.some(s=>s.id===c.id)),[choice,setChoice]=useState<number>(),courseId=allowed.find(c=>c.id===choice)?.id??allowed[0]?.id;
 const [page,setPage]=useState<StudioSummary[]>([]),[next,setNext]=useState<string>(),[cursor,setCursor]=useState<string>(),[notice,setNotice]=useState('');
 const [loading,setLoading]=useState(true),[view,setView]=useState<string>(),[detail,setDetail]=useState<StudioRecord>(),[revision,bump]=useState(0);
 useEffect(()=>{const reload=()=>bump(v=>v+1);window.addEventListener('focus',reload);window.addEventListener('school-teacher-studio-changed',reload);return()=>{window.removeEventListener('focus',reload);window.removeEventListener('school-teacher-studio-changed',reload)}},[]);
 useEffect(()=>{
  const c=new AbortController();setDetail(undefined);
  if(courseId&&view)void teacherStudioRead(me,courseId,view,c.signal).then(r=>{if(!c.signal.aborted&&r.teacherSaved&&r.artifact)setDetail(r)}).catch(e=>{if(!c.signal.aborted)setNotice(message(e))});
  return()=>c.abort();
 },[me,courseId,view,revision]);
 useEffect(()=>{
  const c=new AbortController();setPage([]);setNext(undefined);setNotice('');setLoading(true);
  if(courseId)void teacherStudioList(me,courseId,true,c.signal,cursor).then(r=>{if(!c.signal.aborted){setPage(r.rows);setNext(r.next);setLoading(false)}}).catch(e=>{if(!c.signal.aborted){setLoading(false);setNotice(message(e))}});
  return()=>c.abort();
 },[me,courseId,cursor,revision]);
 if(!courseId)return null;
 return <section aria-label="教师会话已保存成果"><h3>我的教学产物</h3><label>课程 <select value={courseId} onChange={e=>{setChoice(Number(e.target.value));setCursor(undefined);setView(undefined)}}>{allowed.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
 {page.map(r=><p key={r.id}><b>{r.teacherDraftTitle??(allowed.find(c=>c.id===r.courseId)?.name+' · '+kindName(r.kind))}</b> · {new Date(r.createdAt).toLocaleString()} <button onClick={()=>setView(r.id)}>查看</button> <button onClick={()=>onSource(r.courseId,r.id)}>回到来源会话</button></p>)}
 {detail&&detail.id===view&&detail.plan.courseId===courseId&&page.some(r=>r.id===detail.id)&&<div role="region" aria-label="教师 Studio 成果详情"><h4>{detail.teacherDraft?.title??kindName(detail.plan.kind)}</h4><p>资料来源：{detail.plan.sourceRefs?.map(r=>r.material).join('、')}</p>{detail.teacherDraft&&<small>教师整理稿 · V{detail.teacherDraft.revision}，原生成回执及出处未修改。</small>}<RecordBody r={detail} draft={detail.teacherDraft} savedVersion={detail.teacherDraft?.revision} {...viewer}/>{detail.plan.kind==='课件PPT'&&<TeacherPptxDownload key={JSON.stringify([me.school,me.role,me.userId,detail.id,detail.digest,detail.teacherDraft?.revision])} me={me} r={detail} courseName={allowed.find(c=>c.id===courseId)?.name||'课程'} notify={viewer.notify}/>}{detail.plan.kind==='记忆闪卡'&&<><TeacherFlashcardDownload me={me} r={detail} courseName={allowed.find(c=>c.id===courseId)?.name||'课程'} notify={viewer.notify}/><SchoolFlashcardEditor me={me} taskId={detail.id} source={{kind:'course',courseId:detail.plan.courseId,digest:detail.digest}} notify={viewer.notify} onClosed={()=>window.dispatchEvent(new Event('school-teacher-studio-changed'))}/></>}<button onClick={()=>setView(undefined)}>关闭详情</button></div>}
 {loading&&<p role="status">正在读取本课程成果…</p>}{!loading&&!page.length&&!notice&&<p>本课程暂无已保存成果</p>}{notice&&<p role="status">{notice}</p>}{cursor&&<button onClick={()=>setCursor(undefined)}>返回最新</button>}{next&&<button onClick={()=>setCursor(next)}>下一页</button>}</section>;
}
