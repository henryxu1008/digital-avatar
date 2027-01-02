import {commitPrivate} from './school-private-save.ts';
import {persistResourceEdit} from './local-persistence';
import {useEffect,useRef,useState} from 'react';
import type {Store,User,Course} from './identity';
import {scopedState} from './identity';
import {notesFor,saveLearningNote,migrateLegacyNotes,removeLearningNote,noteSourceAllowed,noteAgentOriginalAllowed,noteSections} from './learning-notes';
import type {LearningNote} from './learning-notes';
import {knowledgeFor,knowledgeSources,knowledgeAvatarIds,addNoteToAvatarKnowledge,matchesEntryText} from './personal-knowledge';
import {artifactsFor} from './learning-artifacts';
import {reference} from './learning-summary';
import {runWithNotes,useNoteBody,useResourceSearch,sameNoteVersion} from './note-reader';
import {ArtifactReadStatus} from './studio-run-history';
import {loadStudioRecord,restoreStudioRecord} from './studio-library';
import {teacherStudioRead} from './school-teacher-studio';
import type {StudioRecord} from '../shared/studio-batch.mjs';
import {CourseDocumentPreview} from './course-document-ui';
import {ModelTestResponse} from './model-test-response';
import {AttachmentView,attachmentIssue,removeChatAttachment,storeChatAttachment} from './chat-attachments';
import type {ChatAttachment} from './chat-attachments';
import './learning-note-panel.css';
type Props={initialDetail?:string;initialCourseId?:number;store:Store;user:User;setStore:React.Dispatch<React.SetStateAction<Store>>;notify:(s:string)=>void;onReview:(c:Course,materials:string[])=>void;onAvatars:(id?:number)=>void;onArtifact:(id:string)=>void;onTeacherStudioSource?:(courseId:number,id:string)=>void;onWorkspaceBack?:()=>void};
type Draft={original?:LearningNote;id?:string;title:string;content:string;courseId?:number;material?:string;book?:string;chapter?:string;classIds?:string[];attachments?:ChatAttachment[]};
type Choice={value:string;label:string;group?:string};
const noteCourseKey=(course:Course)=>course.courseGroupId?'group:'+course.courseGroupId:'course:'+JSON.stringify([course.name,course.academicYear||'',course.semester||'']);
function noteCardTitle(note:LearningNote){
 const saved=note.title.trim();
 if(!/教学草稿|教案提纲/.test(saved))return saved;
 const heading=note.content.replace(/\r\n?/g,'\n').match(/^\s*#{1,3}\s+(.+?)\s*$/m)?.[1]?.replace(/\*\*(.*?)\*\*/g,'$1').replace(/__(.*?)__/g,'$1').replace(/`([^`]+)`/g,'$1').trim();
 return heading||saved;
}
function noteOriginLabel(note:LearningNote){
 if(note.origin==='Studio')return '学习产物';
 if(note.origin==='分身对话')return '分身对话';
 if(note.origin==='自由对话')return '自由对话';
 if(note.origin==='旧笔记')return '历史笔记';
 if(note.origin==='手工记录')return '手工记录';
 return '课程对话';
}
function AttachmentPreviewModal({files,index,title,onClose,onNavigate}:{files:ChatAttachment[];index:number;title:string;onClose:()=>void;onNavigate:(index:number)=>void}){
 const item=files[index];if(!item)return null;
 return <div className="overlay ln-attachment-overlay" onClick={onClose}><div className="modal experiment-modal ln-attachment-modal" role="dialog" aria-modal="true" aria-label="附件预览" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose()}}}><div className="modal-head"><div><span className="ln-attachment-eyebrow">附件预览</span><h2>{title}</h2><p className="muted">{item.name}</p></div><button type="button" aria-label="关闭附件预览" onClick={onClose}>×</button></div>{files.length>1&&<div className="ln-attachment-nav"><button type="button" disabled={index===0} onClick={()=>onNavigate(index-1)}>上一份</button><span>{index+1} / {files.length}</span><button type="button" disabled={index===files.length-1} onClick={()=>onNavigate(index+1)}>下一份</button></div>}<div className="ln-attachment-preview-body"><AttachmentView key={item.id} attachment={item} autoPreview standalonePreview/></div></div></div>
}
function Picker({label,value,options,onChange}:{label:string;value:string;options:Choice[];onChange:(v:string)=>void}){
 const [open,setOpen]=useState(false),[query,setQuery]=useState('');const trigger=useRef<HTMLButtonElement>(null);
 const close=()=>{setOpen(false);setQuery('')};
 const choose=(v:string)=>{onChange(v);close();trigger.current?.focus()};
 const visible=options.filter(o=>o.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
 const groups=[...new Set(visible.map(o=>o.group||''))];
 return <div className="ln-picker" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)){setOpen(false);setQuery('')}}} onKeyDown={e=>{if(e.key==='Escape'&&open){e.stopPropagation();close();trigger.current?.focus()}}}>
 <button ref={trigger} type="button" aria-label={label} aria-expanded={open} onClick={()=>{setOpen(!open);setQuery('')}}><span className="ln-picker-label">{options.find(o=>o.value===value)?.label||label}</span><span aria-hidden="true">⌄</span></button>
 {open&&<div className="ln-options"><input autoFocus aria-label={'搜索'+label} placeholder={'搜索'+label} value={query} onChange={e=>setQuery(e.target.value)}/><div className="ln-options-scroll">{groups.map(g=><div key={g}>{g&&<small>{g}</small>}{visible.filter(o=>(o.group||'')===g).map(o=><button type="button" key={o.value} aria-pressed={value===o.value} onClick={()=>choose(o.value)}>{o.label}</button>)}</div>)}{!visible.length&&<small>没有匹配结果</small>}</div></div>}
 </div>
}
export function LearningNotePanel({store,user,setStore,notify,onReview,onArtifact,onTeacherStudioSource,initialDetail,initialCourseId,onWorkspaceBack}:Props){
 const courses=scopedState(store,user).courses,notes=notesFor(store,user);
 const initialCourse=courses.find(c=>c.id===initialCourseId);
 const [adding,setAdding]=useState(false),[baseId,setBaseId]=useState('');
 const [query,setQuery]=useState(''),[filter,setFilter]=useState(()=>initialCourse?noteCourseKey(initialCourse):''),[classFilter,setClassFilter]=useState(''),[section,setSection]=useState(''),[page,setPage]=useState(1),[draft,setDraft]=useState<Draft|null>(null),[detail,setDetail]=useState<string|null>(initialDetail||null),[menu,setMenu]=useState<string|null>(null),[preview,setPreview]=useState<{name:string;label?:string;evidence?:string}|null>(null),[showOriginal,setShowOriginal]=useState(false),[returnToDetail,setReturnToDetail]=useState<string|null>(null),[attachmentBusy,setAttachmentBusy]=useState(false),[attachmentError,setAttachmentError]=useState(''),[attachmentPreview,setAttachmentPreview]=useState<{noteId:string;index:number}|null>(null);
 useEffect(()=>{const next=migrateLegacyNotes(store,user);if(next!==store)setStore(next)},[store,user,setStore]);
 const noteCourseIds=new Set(notes.flatMap(n=>n.courseId===undefined?[]:[n.courseId]));if(initialCourseId!==undefined)noteCourseIds.add(initialCourseId);
 const knownCourseKeys=new Set(courses.filter(c=>noteCourseIds.has(c.id)).map(noteCourseKey));
 const courseGroupRows=new Map<string,{label:string;courses:Course[];current:boolean}>();
 for(const course of courses.filter(c=>knownCourseKeys.has(noteCourseKey(c)))){const key=noteCourseKey(course),row=courseGroupRows.get(key)||{label:course.name,courses:[],current:false};row.courses.push(course);row.current=row.current||course.teachingStatus!=='已结束';courseGroupRows.set(key,row)}
 const noteCourseOptions=[...courseGroupRows.entries()].map(([value,row])=>({value,label:row.label,group:row.current?'当前课程':'历史课程'}));
 for(const note of notes)if(note.courseId!==undefined&&!courses.some(c=>c.id===note.courseId)){const key='course-id:'+note.courseId;if(!courseGroupRows.has(key))courseGroupRows.set(key,{label:note.courseName||'课程',courses:[],current:false});noteCourseOptions.push({value:key,label:note.courseName||'课程',group:'历史课程'})}
 const courseOptions:Choice[]=[{value:'',label:'全部课程'},...(notes.some(n=>n.courseId===undefined)?[{value:'unlinked',label:'未关联课程'}]:[]),...noteCourseOptions];
 const activeFilter=courseOptions.some(o=>o.value===filter)?filter:'';
 const selectedCourseGroup=courseGroupRows.get(activeFilter),selectedCourseGroupIds=new Set(selectedCourseGroup?.courses.map(c=>c.id)||[]);
 const selectedCourseNotes=notes.filter(n=>n.courseId!==undefined&&(selectedCourseGroupIds.has(n.courseId)||activeFilter==='course-id:'+n.courseId));
 const classIdsForCourse=[...new Set([...selectedCourseGroup?.courses.map(c=>c.classId)||[],...selectedCourseNotes.flatMap(n=>n.classIds||[])])];
 const classOptions:Choice[]=[{value:'',label:'全部班级'},...classIdsForCourse.map(id=>({value:id,label:store.classes.find(c=>c.id===id)?.name||id}))];
 const activeClassFilter=classOptions.some(o=>o.value===classFilter)?classFilter:'';
 const sectionsOf=(n:LearningNote)=>noteSections(n);
 const sectionKey=(s:{book:string;chapter:string})=>JSON.stringify([s.book,s.chapter]);
 const linkedClassNames=(n:LearningNote)=>{const ids=n.classIds!==undefined?n.classIds:n.courseId?[courses.find(c=>c.id===n.courseId)?.classId||'']:[];return [...new Set(ids)].map(id=>store.classes.find(c=>c.id===id)?.name).filter((name):name is string=>!!name)};
 const visibleAttachments=(n:LearningNote)=>{const sources=n.sourceMaterials||(n.material?[n.material]:[]),names=new Set(sources.map(name=>name.normalize('NFKC').trim().toLocaleLowerCase()));return (n.attachments||[]).filter(a=>!names.has(a.name.normalize('NFKC').trim().toLocaleLowerCase()))};
 const attachmentSummary=(n:LearningNote)=>{const files=visibleAttachments(n);return files.length>0?<button type="button" className="ln-card-attachments" title="直接预览附件" aria-label={'直接预览附件：'+files.map(f=>f.name).join('、')} onClick={()=>{setMenu(null);setAttachmentPreview({noteId:n.id,index:0})}}><span aria-hidden="true">附件</span><b>{files.length}</b><small title={files.map(f=>f.name).join('、')}>{files[0].name}{files.length>1?' 等 '+(files.length-1)+' 个':''}</small><span className="ln-attachment-open" aria-hidden="true">预览 →</span></button>:null};
 const selectedCourse=selectedCourseGroup?.courses[0];
 const sectionNotes=activeFilter&&activeFilter!=='unlinked'?selectedCourseNotes.filter(n=>!activeClassFilter||(n.classIds||[]).includes(activeClassFilter)||!!n.courseId&&courses.find(c=>c.id===n.courseId)?.classId===activeClassFilter):[];
 const sectionOptions:Choice[]=[{value:'',label:'全部章节'},...[...new Map(sectionNotes.flatMap(n=>sectionsOf(n).map(s=>[sectionKey(s),[s.book&&s.book!==selectedCourse?.name?s.book:'',s.chapter].filter(Boolean).join(' · ')||s.book] as const))).entries()].map(([value,label])=>({value,label}))];
 const activeSection=sectionOptions.some(o=>o.value===section)?section:'';
 const search=useResourceSearch(store,notes,query);
 const displayed=notes.filter(n=>(!activeFilter||(activeFilter==='unlinked'?!n.courseId:selectedCourseGroupIds.has(n.courseId||-1)||activeFilter==='course-id:'+n.courseId))&&(!activeClassFilter||(n.classIds||[]).includes(activeClassFilter)||!!n.courseId&&courses.find(c=>c.id===n.courseId)?.classId===activeClassFilter)&&(!activeSection||sectionsOf(n).some(s=>sectionKey(s)===activeSection))&&(!query.trim()||search.matches?.has(n.id)||[n.courseName,...sectionsOf(n).flatMap(s=>[s.book,s.chapter]),...linkedClassNames(n)].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
 const pages=Math.max(1,Math.ceil(displayed.length/10)),currentPage=Math.min(page,pages);
 useEffect(()=>{if(page!==currentPage)setPage(currentPage)},[page,currentPage]);
 useEffect(()=>{if(filter!==activeFilter){setFilter(activeFilter);setClassFilter('');setSection('')}else if(classFilter!==activeClassFilter){setClassFilter(activeClassFilter);setSection('')}else if(section!==activeSection)setSection(activeSection)},[filter,activeFilter,classFilter,activeClassFilter,section,activeSection]);
 const [pendingEdit,setPendingEdit]=useState<string>();
 const body=useNoteBody(store,user,notes.find(n=>n.id===(pendingEdit??detail)));
 const chosen=detail&&body.item?.id===detail?body.item:undefined,draftCourse=courses.find(c=>c.id===draft?.courseId),old=draft?.original;
 const current=old&&notes.find(n=>n.id===old.id),stale=!!old&&(!current||!sameNoteVersion(old,current));
 // A Studio note still contains protected source content. Unlike a
 // personal manual draft, it cannot remain displayed after source access
 // has been revoked. A concurrent edit of an accessible note is not this.
 const studioDraftUnavailable=!!store.school&&old?.origin==='Studio'&&
  (!current||current.origin!=='Studio'||current.sourceArtifactId!==old.sourceArtifactId);
 const attachmentPreviewNote=notes.find(n=>n.id===attachmentPreview?.noteId),attachmentPreviewFiles=attachmentPreviewNote?visibleAttachments(attachmentPreviewNote):[],attachmentPreviewItem=attachmentPreview&&attachmentPreviewFiles[attachmentPreview.index],isTeachingDraft=chosen?.origin==='课程对话'&&!!chosen.chatSnapshot?.teachingResult?.lesson;
 const chosenAttachments=chosen?visibleAttachments(chosen):[];
 const avatars=store.personal[user.id]?.avatars||[],bases=knowledgeFor(store,user);
 const targets=bases.flatMap(b=>{const ids=knowledgeAvatarIds(store,user,b.id);const a=ids.length===1?avatars.find(a=>a.id===ids[0]):undefined;return a?[{value:b.id,label:a.name+' · '+b.name,avatarId:a.id}]:[]});
 const matchingEntries=(t:typeof targets[number])=>chosen?(bases.find(b=>b.id===t.value)?.entries||[]).filter(e=>e.sourceType==='学习笔记'&&e.sourceId===chosen.id&&e.title===chosen.title&&matchesEntryText(e,chosen.content)&&(e.targetAvatarId===undefined||e.targetAvatarId===t.avatarId)):[];
 const alreadyAdded=targets.filter(t=>matchingEntries(t).length>0);
 const availableTargets=targets.filter(t=>!alreadyAdded.some(a=>a.value===t.value));
 const selectedTarget=availableTargets.find(t=>t.value===baseId);
 const singleTarget=availableTargets.length===1&&selectedTarget?.value===availableTargets[0].value;
 const sourceCourse=courses.find(c=>c.id===chosen?.courseId),sourceAllowed=!!chosen&&noteSourceAllowed(store,user,chosen);
 const studioSource=chosen&&store.schoolAssets?.resources.find(r=>r.resourceId===chosen.id)?.privateMeta;
 const studioDigest=studioSource?.kind==='note'?studioSource.studio?.digest:undefined,teacherCopy=studioSource?.kind==='note'&&!!studioSource.studio?.teacherDraftHash;
 const sourceArtifact=!teacherCopy&&chosen?.sourceArtifactId?artifactsFor(store,user).find(a=>a.id===chosen.sourceArtifactId):undefined;
 const me=store.school,artifactId=chosen?.sourceArtifactId,chosenId=chosen?.id,chosenCourse=chosen?.courseId;
 const [teacherOriginal,setTeacherOriginal]=useState<{me:NonNullable<Store['school']>;record:StudioRecord}>();
 const originalTeacher=teacherCopy&&sourceAllowed&&teacherOriginal&&teacherOriginal.me===me&&teacherOriginal.record.id===artifactId&&teacherOriginal.record.digest===studioDigest?teacherOriginal.record:undefined;
 useEffect(()=>{
  setTeacherOriginal(undefined);
  if(!teacherCopy||!me||me.role!=='教师端'||!chosenCourse||!artifactId||!studioDigest)return;
  const controller=new AbortController();
  void teacherStudioRead(me,chosenCourse,artifactId,controller.signal).then(record=>{if(!controller.signal.aborted&&record.digest===studioDigest&&record.artifact)setTeacherOriginal({me,record})}).catch(()=>{});
  return ()=>controller.abort();
 },[me,teacherCopy,chosenId,chosenCourse,artifactId,studioDigest]);
 // A freshly opened note on a second device restores its existing original
 // through Studio's read-only, authorized task route; no regeneration.
 useEffect(()=>{
  if(teacherCopy||!me||!artifactId||!chosenId||!chosenCourse||!studioDigest||sourceArtifact)return;
  const controller=new AbortController();
  void loadStudioRecord(user.id,chosenCourse,artifactId,controller.signal).then(record=>{
   if(controller.signal.aborted||record.id!==artifactId||record.digest!==studioDigest||!record.artifact)return;
   setStore(s=>s.school===me&&s.schoolAssets?.resources.some(r=>r.resourceId===chosenId&&r.privateMeta?.kind==='note'&&
    r.privateMeta.studio?.taskId===artifactId&&r.privateMeta.studio.digest===studioDigest)?
    restoreStudioRecord(s,user,record):s);
  }).catch(()=>{/* The existing unavailable-original state stays visible. */});
  return ()=>controller.abort();
 },[me,user.id,user.role,artifactId,chosenId,chosenCourse,studioDigest,!!sourceArtifact,teacherCopy]);
 const sourceRestricted=!!me&&!!studioDigest;
 const allowed=!!chosen&&!sourceRestricted&&knowledgeSources(store,user).some(s=>s.sourceType==='学习笔记'&&s.sourceId===chosen.id);
 const canAddToAvatar=allowed&&availableTargets.length>0&&!chosen?.chatSnapshot?.teachingResult;
 const [saving,setSaving]=useState(false),draftUploads=useRef(new Set<string>());
 useEffect(()=>{
  if(!studioDraftUnavailable)return;
  void Promise.all([...draftUploads.current].map(id=>removeChatAttachment(id).catch(()=>{})));
  draftUploads.current.clear();
  setDraft(null);setDetail(null);setPendingEdit(undefined);setReturnToDetail(null);
  setAdding(false);setBaseId('');setPreview(null);setShowOriginal(false);setAttachmentPreview(null);setAttachmentError('');
 },[studioDraftUnavailable]);
 const commit=async(next:Store,message='已保存')=>{
  if(saving)return false;
  if(next===store){notify('操作未保存，请检查内容、权限或重复记录');return false}
  setSaving(true);
  try{
   if(store.school){
    const result=await commitPrivate(store,next,'note');
    setStore(result.apply);
    await Promise.all([...draftUploads.current].map(id=>removeChatAttachment(id).catch(()=>{})));
    draftUploads.current.clear();
    notify(message);return true;
   }
   const compact=await persistResourceEdit(next,store);
   setStore(compact);notify(message);return true;
  }catch(e){notify(e instanceof Error?e.message:'存储失败，本次操作未保存');return false}
  finally{setSaving(false)}
 };
 const commitWithBody=(n:LearningNote,apply:(s:Store)=>Store,message?:string)=>{
  try{return commit(runWithNotes(store,user,[n],apply),message)}
  catch(e){notify(e instanceof Error?e.message:'操作未保存，请检查内容、权限或重复记录');return false}
 };
 const edit=(n:LearningNote)=>{setPendingEdit(undefined);setAdding(false);setBaseId('');setReturnToDetail(detail===n.id?n.id:null);setMenu(null);setDetail(null);setPreview(null);setShowOriginal(false);setAttachmentError('');setDraft({original:n,id:n.id,title:noteCardTitle(n),content:n.content,courseId:n.courseId,material:n.material,book:n.book,chapter:n.chapter,classIds:n.classIds??(n.chatSnapshot&&user.role==='教师端'?[]:n.courseId&&courses.find(c=>c.id===n.courseId)?[courses.find(c=>c.id===n.courseId)!.classId]:[]),attachments:n.attachments||[]})};
 useEffect(()=>{if(pendingEdit&&body.item?.id===pendingEdit)edit(body.item)},[pendingEdit,body.item]);
 const remove=async(n:LearningNote)=>{setMenu(null);const hasSnapshot=bases.some(b=>b.entries.some(e=>e.sourceType==='学习笔记'&&e.sourceId===n.id));if(window.confirm('确认删除这条个人笔记？'+(hasSnapshot?'已添加到资料库的独立快照不会同步删除。':''))&&await commit(removeLearningNote(store,user,n.id),'笔记已删除')){setDetail(null)}};
 const reviewMaterials=chosen&&sourceAllowed&&sourceCourse?(chosen.sourceMaterials||(chosen.material?[chosen.material]:[])).filter(m=>sourceCourse.materials.includes(m)):[];
 const review=()=>{if(sourceCourse&&reviewMaterials.length){closeDetail();onReview(sourceCourse,reviewMaterials)}};
 const openDetail=(id:string)=>{setPendingEdit(undefined);setMenu(null);setAdding(false);setBaseId('');setShowOriginal(false);setPreview(null);setDetail(id)};
 const closeDetail=()=>{if(saving)return;setDetail(null);setAdding(false);setBaseId('');setPreview(null);setShowOriginal(false)};
 const draftDirty=!!draft&&(draft.title!==(old?.title||'')||draft.content!==(old?.content||'')||draft.courseId!==old?.courseId||draft.material!==old?.material||draft.book!==old?.book||draft.chapter!==old?.chapter||JSON.stringify(draft.classIds||[])!==JSON.stringify(old?.classIds??(old?.chatSnapshot&&user.role==='教师端'?[]:old?.courseId&&courses.find(c=>c.id===old.courseId)?[courses.find(c=>c.id===old.courseId)!.classId]:[]))||JSON.stringify(draft.attachments||[])!==JSON.stringify(old?.attachments||[]));
 const finishDraft=()=>{setDraft(null);if(returnToDetail)setDetail(returnToDetail);setReturnToDetail(null)};
 const closeDraft=()=>{if(saving||attachmentBusy)return;if(!draftDirty||window.confirm('尚有未保存的修改，确认放弃？')){void Promise.all([...draftUploads.current].map(id=>removeChatAttachment(id)));draftUploads.current.clear();finishDraft()}};
 const addAttachments=async(files:FileList|null)=>{if(!draft||!files)return;setAttachmentError('');setAttachmentBusy(true);let count=draft.attachments?.length||0,total=(draft.attachments||[]).reduce((n,a)=>n+a.size,0);for(const file of Array.from(files)){if(count>=5){setAttachmentError('一条笔记最多上传 5 个附件。');break}const issue=attachmentIssue(file);if(issue){setAttachmentError(issue);continue}if(total+file.size>20*1024*1024){setAttachmentError('附件总大小不能超过 20 MB。');break}try{const attachment=await storeChatAttachment(file);draftUploads.current.add(attachment.id);setDraft(current=>current?{...current,attachments:[...(current.attachments||[]),attachment]}:current);count++;total+=file.size}catch(error){setAttachmentError(error instanceof Error?error.message:'附件保存失败，请重试。');break}}setAttachmentBusy(false)};
 const removeDraftAttachment=async(attachment:ChatAttachment)=>{const disposable=draftUploads.current.delete(attachment.id);setDraft(current=>current?{...current,attachments:(current.attachments||[]).filter(a=>a.id!==attachment.id)}:current);if(disposable)try{await removeChatAttachment(attachment.id)}catch{setAttachmentError('附件未能从本地存储中移除。')}};
 const saveDraft=async()=>{if(!draft||stale||saving||attachmentBusy)return;if(!store.school)draftUploads.current.clear();if(await (old?commitWithBody(old,s=>saveLearningNote(s,user,draft)):commit(saveLearningNote(store,user,draft)))){if(!draft.id){setPage(1);setQuery('');setFilter('');setClassFilter('');setSection('')}finishDraft()}};
  const draftOptions:Choice[]=[{value:'',label:'不关联课程'},...[...new Map(courses.map(c=>[c.courseGroupId||'course:'+c.id,c] as const)).values()].map(c=>({value:String(c.id),label:c.name,group:c.teachingStatus==='已结束'?'历史课程':'当前课程'})),...(old?.courseId&&!courses.some(c=>c.id===old.courseId)?[{value:String(old.courseId),label:old.courseName||'历史课程',group:'历史课程'}]:[])];
  const materialOptions:Choice[]=[{value:'',label:'不指定章节'},...(draftCourse?.materials||[]).map(m=>({value:m,label:draftCourse?.materialOutline?.[m]?.chapter||m,group:draftCourse?.materialOutline?.[m]?.book})),...(draft?.material&&!draftCourse?.materials.includes(draft.material)?[{value:draft.material,label:draft.material}]:[])];
  const linkedDraftClasses=[...new Map(courses.filter(c=>!draftCourse||(draftCourse.courseGroupId?c.courseGroupId===draftCourse.courseGroupId:c.id===draftCourse.id)).map(c=>[c.classId,store.classes.find(x=>x.id===c.classId)] as const)).values()].filter((c):c is NonNullable<typeof c>=>!!c);
 return <div className="note-workspace ln-workspace" aria-busy={saving} onClickCapture={e=>{if(saving){e.preventDefault();e.stopPropagation()}}} onKeyDownCapture={e=>{if(saving&&e.key==='Escape'){e.preventDefault();e.stopPropagation()}}}><AttachmentPreviewModal files={attachmentPreviewFiles} index={attachmentPreview?.index||0} title={attachmentPreviewNote?noteCardTitle(attachmentPreviewNote):"附件预览"} onClose={()=>setAttachmentPreview(null)} onNavigate={index=>setAttachmentPreview(v=>v?{...v,index}:v)}/><div className="course-list-toolbar"><h2>我的笔记 <span>{notes.length}</span></h2><div className="course-filters">{courseOptions.length>1&&<label className="ln-filter-field is-course"><span>课程</span><Picker label="选择课程" value={activeFilter} options={courseOptions} onChange={v=>{setFilter(v);setClassFilter('');setSection('');setPage(1)}}/></label>}{activeFilter&&activeFilter!=='unlinked'&&classOptions.length>1&&<label className="ln-filter-field is-class"><span>班级</span><Picker label="选择班级" value={activeClassFilter} options={classOptions} onChange={v=>{setClassFilter(v);setSection('');setPage(1)}}/></label>}{activeFilter&&activeFilter!=='unlinked'&&sectionOptions.length>1&&<label className="ln-filter-field is-section"><span>教材章节</span><Picker label="教材章节" value={activeSection} options={sectionOptions} onChange={v=>{setSection(v);setPage(1)}}/></label>}{notes.length>0&&<label className="ln-filter-search"><span>搜索笔记</span><input aria-label="搜索笔记" placeholder="标题、内容或章节" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></label>}<button className="primary" onClick={()=>{setReturnToDetail(null);setAttachmentError('');setDraft({title:'',content:'',attachments:[]})}}>＋ 新建笔记</button></div></div>
  <ArtifactReadStatus {...search}/><ArtifactReadStatus {...body}/> <div className="ln-list">{displayed.slice((currentPage-1)*10,currentPage*10).map(n=>(<article className="ln-note" key={n.id}><div className="ln-note-head"><button className="ln-note-title" onClick={()=>openDetail(n.id)}>{noteCardTitle(n)}</button><div className="ln-more" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setMenu(null)}} onKeyDown={e=>{if(e.key==='Escape'){setMenu(null);e.currentTarget.querySelector('button')?.focus()}}}><button aria-label={'更多操作 '+noteCardTitle(n)} aria-expanded={menu===n.id} onClick={()=>setMenu(menu===n.id?null:n.id)}>⋯</button>{menu===n.id&&<div className="ln-more-menu"><button onClick={()=>{setMenu(null);setPendingEdit(n.id)}}>编辑</button><button onClick={()=>remove(n)}>删除</button></div>}</div></div><small className="ln-note-meta">{[n.courseName,...sectionsOf(n).slice(0,1).flatMap(s=>[s.book,s.chapter]).filter((v,i,a)=>v&&a.indexOf(v)===i&&v!==n.courseName),linkedClassNames(n).length?'班级：'+linkedClassNames(n).join('、'):'' ].filter(Boolean).join(' · ')||'个人笔记'}{sectionsOf(n).length>1?' 等 '+sectionsOf(n).length+' 个章节':''}</small><small className="ln-note-context"><span>来源 · {n.chatSnapshot?.mode||noteOriginLabel(n)}</span><span>{n.chatSnapshot?.q||n.agentSnapshot?.q||n.sourceMaterials?.join('、')||'由教师整理的学习内容'}</span></small><div className="ln-note-preview"><ModelTestResponse text={reference(n)?.preview??n.content} organize/></div>{attachmentSummary(n)}<div className="ln-note-foot"><time>{new Date(n.updatedAt).toLocaleDateString('zh-CN')}</time><button className="ln-view" onClick={()=>openDetail(n.id)}>查看笔记 <span aria-hidden="true">→</span></button></div></article>))}</div>
 {!search.loading&&!search.error&&!displayed.length&&<section className="empty">{notes.length?'暂无符合条件的笔记':'暂无学习笔记'}{notes.length>0&&(query||activeFilter||activeClassFilter||activeSection)&&<button onClick={()=>{setQuery('');setFilter('');setClassFilter('');setSection('');setPage(1)}}>清除筛选</button>}</section>}
 {pages>1&&<div className="ln-pagination"><span>共 {displayed.length} 条</span><button disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>上一页</button><span>{currentPage} / {pages}</span><button disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>下一页</button></div>}
 {chosen&&<div className="overlay" onClick={closeDetail}><div className="modal experiment-modal" role="dialog" aria-modal="true" aria-label="笔记详情" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'&&!preview){e.stopPropagation();closeDetail()}}}><div className="modal-head"><h2>{isTeachingDraft?"课前预习指南":noteCardTitle(chosen)}</h2>{onWorkspaceBack&&<button type="button" className="ln-back-to-workspace" onClick={onWorkspaceBack}>返回教学工作台</button>}<button aria-label="关闭笔记详情" onClick={closeDetail}>×</button></div>{(chosen.courseName||sectionsOf(chosen).length>0)&&<p className="muted">{[chosen.courseName,...sectionsOf(chosen).map(s=>[s.book===chosen.courseName?'':s.book,s.chapter].filter(Boolean).join(' · '))].filter(Boolean).join(' / ')}</p>}{linkedClassNames(chosen).length>0&&<p className="muted">关联班级：{linkedClassNames(chosen).join('、')}</p>}{isTeachingDraft?<div className="note-full-content ln-teaching-draft-content"><ModelTestResponse text={chosen.content.replace(/\[(?:D|Q)\d{1,2}\]/g,"")} organize/></div>:<div className="note-full-content">{chosen.content}</div>}{chosenAttachments.length>0&&<section className="ln-note-attachments ln-saved-attachments"><h3>附件 <span>{chosenAttachments.length}</span></h3>{chosenAttachments.map(a=><AttachmentView key={a.id} attachment={a} managePreview/>)}</section>}{chosen.sourceArtifactId&&<div className="ln-source">{teacherCopy?<><span>{originalTeacher?'原始教师创作：'+originalTeacher.plan.kind:'尚未确认原始教师创作可访问'}</span>{originalTeacher&&onTeacherStudioSource&&<button onClick={()=>{closeDetail();onTeacherStudioSource(originalTeacher.plan.courseId,originalTeacher.id)}}>查看原始产物</button>}</>:<><span>{sourceArtifact?'原始学习产物：'+sourceArtifact.title:'原始学习产物已删除或不可访问'}</span>{sourceArtifact&&<button onClick={()=>{closeDetail();onArtifact(sourceArtifact.id)}}>查看原始产物</button>}</>}</div>}{chosen.agentSnapshot&&noteAgentOriginalAllowed(store,user,chosen)&&<div className="ln-original"><p className="muted">学习来源：{chosen.agentSnapshot.agentName||'历史分身对话'}</p><button onClick={()=>setShowOriginal(!showOriginal)}>{showOriginal?'收起原始回答':'查看原始回答'}</button>{showOriginal&&<><p>{chosen.agentSnapshot.q}</p><div className="note-full-content">{chosen.agentSnapshot.a}</div>{chosen.agentSnapshot.qaRef&&<p className="muted">课程问答库：{chosen.agentSnapshot.qaRef.question} · V{chosen.agentSnapshot.qaRef.version}</p>}</>}</div>}{chosen.chatSnapshot&&sourceAllowed&&<div className="ln-original"><button onClick={()=>setShowOriginal(!showOriginal)}>{showOriginal?'收起原始回答':'查看原始回答'}</button>{showOriginal&&<><p>{chosen.chatSnapshot.q}</p><div className="note-full-content">{chosen.chatSnapshot.a}</div>{chosen.chatSnapshot.qaRef&&<p className="muted">课程问答库：{chosen.chatSnapshot.qaRef.question} · V{chosen.chatSnapshot.qaRef.version}</p>}</>}</div>}{(chosen.sourceMaterials||(chosen.material?[chosen.material]:[])).map(m=>{const accessible=sourceAllowed&&!!sourceCourse?.materialAssets?.[m];const labels=chosen.citationLabels?.[m]||[],evidenceFor=(label:string)=>(originalTeacher?.artifact?.output.cards??sourceArtifact?.studio?.cards)?.find(c=>c.source===m&&c.label===label&&c.evidence)?.evidence;
 const verified=studioDigest?labels.filter(label=>!!evidenceFor(label)):labels;
 return <div key={m} className="ln-source"><span>{labels.length?'引用资料：':'学习来源：'}{m}{!sourceAllowed?'（当前不可访问）':''}</span>{accessible&&(verified.length?verified:[undefined]).map(label=><button key={label||m} onClick={()=>setPreview({name:m,label,evidence:studioDigest&&label?evidenceFor(label):undefined})}>{label?'查看原文 · '+label:'查看资料'}</button>)}</div>})}{preview&&sourceAllowed&&sourceCourse&&<CourseDocumentPreview course={sourceCourse} name={preview.name} initialLabel={preview.label} initialEvidence={preview.evidence} onClose={()=>setPreview(null)}/>}
{!allowed&&!chosen.chatSnapshot?.teachingResult&&(chosen.agentSnapshot||chosen.sourceArtifactId||chosen.courseId!==undefined)&&<p className="muted ln-permission">{sourceRestricted?'当前仅支持个人 Studio 笔记，暂不可另存为分身资料库快照。':'当前来源权限或版本不足，暂不可添加到分身资料库。'}</p>}{alreadyAdded.length>0&&<p className="ln-added">已添加至：{alreadyAdded.map(t=>t.label+(!allowed?'（来源已受限）':matchingEntries(t).some(e=>e.enabled)?'':'（已停用）')).join('、')}</p>}
 {adding&&canAddToAvatar?<section className="ln-authorize"><p>添加的是当前笔记的独立快照，后续编辑不会自动同步。</p>{singleTarget?<p className="ln-target"><b>{availableTargets[0].label}</b></p>:<Picker label="选择分身资料库" value={baseId} options={availableTargets} onChange={setBaseId}/>}<div className="modal-actions"><button onClick={()=>{setAdding(false);setBaseId('')}}>取消</button><button className="primary" disabled={saving||!selectedTarget||!allowed} onClick={async()=>{const target=selectedTarget;if(target&&await commitWithBody(chosen,s=>addNoteToAvatarKnowledge(s,user,target.value,chosen.id,target.avatarId),'已添加到分身资料库')){setAdding(false);setBaseId('')}}}>确认添加</button></div></section>:<><div className="modal-actions"><button onClick={()=>edit(chosen)}>编辑笔记</button>{reviewMaterials.length>0&&<button onClick={review}>复习相关资料</button>}{canAddToAvatar&&<button className="primary" onClick={()=>{setBaseId(availableTargets.length===1?availableTargets[0].value:'');setAdding(true)}}>添加到分身资料库</button>}</div></>}</div></div>}
 {draft&&!studioDraftUnavailable&&<div className="overlay" onClick={closeDraft}><div className="modal experiment-modal" role="dialog" aria-modal="true" aria-label="编辑学习笔记" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();closeDraft()}}}><div className="modal-head"><h2>{draft.id?'编辑笔记':'新建笔记'}</h2><button aria-label="关闭笔记编辑" disabled={attachmentBusy} onClick={closeDraft}>×</button></div><label className="field ln-draft-title">笔记标题<input maxLength={120} value={draft.title} placeholder="请输入笔记标题" autoFocus onChange={e=>setDraft({...draft,title:e.target.value})}/></label>{!old?.chatSnapshot&&!old?.agentSnapshot&&!old?.sourceArtifactId&&!old?.sourceMaterials?.length&&<><div className="field ln-draft-course">关联课程（可不选）<Picker label="选择课程" value={String(draft.courseId||'')} options={draftOptions} onChange={v=>{const id=v?Number(v):undefined;if(id!==draft.courseId){const eligible=new Set(courses.filter(c=>{const selected=id?courses.find(x=>x.id===id):undefined;return !!selected&&(selected.courseGroupId?c.courseGroupId===selected.courseGroupId:c.id===selected.id)}).map(c=>c.classId));setDraft({...draft,courseId:id,material:undefined,book:undefined,chapter:undefined,classIds:id?(draft.classIds||[]).filter(x=>eligible.has(x)):(draft.classIds||[])})}}}/></div>{draft.courseId&&materialOptions.length>1&&<div className="field ln-draft-material">教材章节（选填）<Picker label="选择教材章节" value={draft.material||''} options={materialOptions} onChange={v=>{const loc=v?draftCourse?.materialOutline?.[v]:undefined;setDraft({...draft,material:v||undefined,book:loc?.book||undefined,chapter:loc?.chapter||undefined})}}/></div>}<section className="field ln-draft-classes"><div className="ln-draft-class-heading"><span>关联班级（选填，可多选）</span><small>{draft.courseId&&(draft.classIds||[]).length?'保存后，所选班级的课前预习会参考笔记内容；笔记原文不会展示给学生。':'关联课程并选择班级后，课前预习才会参考这条笔记。'}</small></div>{linkedDraftClasses.length?<div className="ln-class-check-list">{linkedDraftClasses.map(c=><label key={c.id} className={(draft.classIds||[]).includes(c.id)?'is-selected':''}><input type="checkbox" aria-label={'关联班级 '+c.name} checked={(draft.classIds||[]).includes(c.id)} onChange={e=>setDraft({...draft,classIds:e.target.checked?[...new Set([...(draft.classIds||[]),c.id]) ]:(draft.classIds||[]).filter(id=>id!==c.id)})}/><span><b>{c.name}</b><small>{store.orgs.find(o=>o.id===c.orgId)?.name||''}</small></span></label>)}</div>:<p className="muted">当前账号暂无可关联班级。</p>}</section></>}{old?.chatSnapshot&&user.role==='教师端'&&draftCourse&&<section className="field ln-draft-classes"><div className="ln-draft-class-heading"><span>关联班级（可多选）</span><small>旧备课笔记默认仅自己可见。勾选并保存后，所选班级的课前预习会参考笔记内容；笔记原文不会展示。</small></div>{linkedDraftClasses.length?<div className="ln-class-check-list">{linkedDraftClasses.map(c=><label key={c.id} className={(draft.classIds||[]).includes(c.id)?'is-selected':''}><input type="checkbox" aria-label={'关联班级 '+c.name} checked={(draft.classIds||[]).includes(c.id)} onChange={e=>setDraft({...draft,classIds:e.target.checked?[...new Set([...(draft.classIds||[]),c.id]) ]:(draft.classIds||[]).filter(id=>id!==c.id)})}/><span><b>{c.name}</b><small>{store.orgs.find(o=>o.id===c.orgId)?.name||''}</small></span></label>)}</div>:<p className="muted">当前账号暂无可关联班级。</p>}</section>}<label className="field ln-draft-body">笔记内容<textarea className="note-edit-content" maxLength={20000} value={draft.content} placeholder="请输入笔记内容" onChange={e=>setDraft({...draft,content:e.target.value})}/></label><section className="ln-note-attachments ln-draft-attachments"><div className="ln-attachment-heading"><div><h3>附件 <span>{(draft.attachments||[]).length}/5</span></h3><small>支持常见文档、图片和音视频；单文件大小按系统限制，合计不超过 20 MB。</small></div><label className="ln-upload-button"><input type="file" multiple disabled={attachmentBusy||(draft.attachments||[]).length>=5} accept=".png,.jpg,.jpeg,.gif,.webp,.bmp,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.md,.zip,.rar,.7z,.mp3,.wav,.m4a,.mp4,.mov" onChange={e=>{void addAttachments(e.currentTarget.files);e.currentTarget.value=''}}/>＋ 添加附件</label></div>{(draft.attachments||[]).length>0&&<div className="ln-draft-attachment-list">{draft.attachments?.map(a=><div className="ln-draft-attachment" key={a.id}><span aria-hidden="true">▤</span><div><b>{a.name}</b><small>{a.size<1024*1024?(a.size/1024).toFixed(0)+' KB':(a.size/(1024*1024)).toFixed(1)+' MB'}</small></div><button type="button" disabled={attachmentBusy} aria-label={'移除附件 '+a.name} onClick={()=>void removeDraftAttachment(a)}>×</button></div>)}</div>}{attachmentBusy&&<small role="status">正在保存附件…</small>}{attachmentError&&<small className="ln-attachment-error" role="alert">{attachmentError}</small>}</section><div className="modal-actions"><button disabled={attachmentBusy} onClick={closeDraft}>取消</button>{stale&&<p role="alert">此记录已更新，请关闭后重新编辑，避免覆盖新内容。</p>}<button className="primary" disabled={saving||stale||attachmentBusy||!draftDirty||!draft.title.trim()||!draft.content.trim()} onClick={saveDraft}>保存笔记</button></div></div></div>}
 </div>
}
