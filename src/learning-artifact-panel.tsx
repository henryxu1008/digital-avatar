import {SchoolPersonalStudioHistory} from './school-personal-studio-history';
import {SchoolSharedFlashcards} from './school-flashcards';
import {SchoolTeacherStudioArtifacts} from './school-teacher-studio-output';
import {useMediaPage} from './commerce-list';
import {StudioLibrary} from './studio-library-panel';
import {StudioTaskDeleteButton} from './studio-task-delete';
import {ArtifactReadStatus,StudioRunHistory} from './studio-run-history';
import {useArtifactBody,useArtifactSearch,useTaskPage,runWithArtifacts,sameArtifactVersion} from './artifact-reader';
import {persistResourceEdit} from './local-persistence';
import {source as projectSource} from './account-records';
import {textId} from './learning-summary';
import type {StudioTask} from './studio-tasks';
import {schoolSandboxTransport} from './school-sandbox-transport.ts';
import {availableExecutionFiles,executionTransport} from './execution-service';
import {useEffect,useState,useMemo,useRef,useCallback} from 'react';
import {useExecutionService,ExecutionFileView,ExecutionReceiptView} from './execution-panel';
import {AttachmentView} from './chat-attachments';
import {mediaTaskLabels,mediaUnits} from './media-billing';
import type {Dispatch,SetStateAction} from 'react';
import {StudioArtifactView,ArtifactDownload} from './studio-workbench';
import {ArtifactContentView} from './artifact-content-view';
import {studioKinds,studioTasksFor,studioTaskChats,studioRetryAllowed,startStudioTask} from './studio-tasks';
import type {Store,User,Course} from './identity';
import {scopedState,visibleCourseSummaryTasks,visibleCourseChats} from './identity';
import {artifactsFor,syncMissingArtifactRecords,removeArtifact,updateTeachingArtifact,updateStudioArtifact,teachingArtifactSourceChanged} from './learning-artifacts';
import {activityPartial} from './activity-records';
import {experimentRunsFor} from './experiments';
import {notesFor,publishedMaterialsForTeacher,teacherStandaloneStudioSharesForStudent,removeLearningNote,saveLearningNote} from './learning-notes';
import {memoryDistillTasksFor,memoriesFor} from './avatar-memory';
import './learning-artifact.css';
import {ModelTestResponse} from './model-test-response';
import {markdownToEditableHtml,editableHtmlToMarkdown} from './editable-markdown';
import type {LearningArtifact} from './learning-artifacts';
import type {StudioOutput} from './studio-tasks';
type Props={onTeacherStudioSource?:(courseId:number,id:string)=>void;initialDetail?:string;store:Store;user:User;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;onReview:(c:Course,materials:string[],item:LearningArtifact)=>void;onExperiment:(courseId:number|undefined,runId:string)=>void;onNote:(noteId:string)=>void;onAdjustSource:(c:Course,materials:string[])=>void;onQuizReport:(courseId:number)=>void;onChat:(courseId:number,turnId:number)=>void;onNavigate:(page:string)=>void};
const pageSize=10;
import {isStudentStudioKind,displayArtifactKind,displayArtifactTitle,legacyStudioSourceTurn} from './artifact-list-scope';
const types=['沙盒文件','自测报告','学习笔记快照','实验成果','教案','课堂方案','学情分析报告','教学内容',...studioKinds.map(displayArtifactKind)];
const typeFor=(a:LearningArtifact)=>a.studio?displayArtifactKind(a.studio.kind):a.kind==='教学产物'?(a.artifactType||'教学内容'):displayArtifactKind(a.kind);
const actionFor=(a:LearningArtifact)=>a.kind==='自测题'?'开始练习':a.kind==='记忆闪卡'?'开始复习':a.kind==='思维导图'?'查看导图':a.kind==='课件PPT'?'查看课件':'查看';
const sourceFor=(a:LearningArtifact)=>a.kind==='教学产物'?'教学工作台':a.studio?'AI学习工作台':a.kind==='实验成果'?'实验实训':a.kind==='学习笔记快照'?'学习笔记':'课程自测';
const date=(v:string)=>new Date(v).toLocaleString('zh-CN');
export function LearningArtifactPanel({store,user,setStore,notify,onReview,onExperiment,onNote,onAdjustSource,onQuizReport,onChat,onNavigate,initialDetail,onTeacherStudioSource}:Props){
 const courses=useMemo(()=>scopedState(store,user).courses,[store,user]);
 const byCourse=useMemo(()=>new Map(courses.map(c=>[c.id,c])),[courses]);
 const items=useMemo(()=>artifactsFor(store,user),[store,user]);
 const student=user.role==='学生端';
 const me=store.school?.userId===user.id&&store.school.role===user.role?store.school:undefined;
 const [archive,setArchive]=useState(false);
 const archived=student&&archive;
 const [tab,setTab]=useState<'成果'|'个人成果'|'教师分享'|'任务'>('成果');
 const teacherLocal=!store.school&&user.role==='教师端',personalOnly=!!me&&tab==='个人成果',listTab=tab==='成果'||tab==='个人成果';
 const visibleItems=useMemo(()=>student?items.filter(a=>isStudentStudioKind(a.kind)!==archived):teacherLocal?items.filter(a=>(a.courseId===undefined)===(tab==='个人成果')):items,[items,student,archived,teacherLocal,tab]);
 const studentTypes=useMemo(()=>[...new Set(visibleItems.map(typeFor))],[visibleItems]);
 const byArtifact=useMemo(()=>new Map(items.map(a=>[a.id,a])),[items]);
 const tasks=useMemo(()=>studioTasksFor(store,user),[store,user]);
 const byBatch=useMemo(()=>{
  const groups=new Map<string,StudioTask[]>();
  for(const task of tasks){
   const rows=groups.get(task.batchId);
   if(rows)rows.push(task);else groups.set(task.batchId,[task]);
  }
  return groups;
 },[tasks]);
 useEffect(()=>{setStore(s=>syncMissingArtifactRecords(s,user))},[store,user.id,setStore]);
 const [query,setQuery]=useState(''),[kind,setKind]=useState(''),[source,setSource]=useState(''),[status,setStatus]=useState(''),[page,setPage]=useState(1),[detail,setDetail]=useState<string|null>(initialDetail||null),[taskDetail,setTaskDetail]=useState<string|null>(null),[summaryDetail,setSummaryDetail]=useState<string|null>(null),[memoryDetail,setMemoryDetail]=useState<string|null>(null),[editArtifact,setEditArtifact]=useState<{id:string;title:string;content:string}|null>(null),[artifactDirty,setArtifactDirty]=useState(false);
 const [shareDetail,setShareDetail]=useState<string|null>(null),[studioDraft,setStudioDraft]=useState<{id:string;output:StudioOutput;original:LearningArtifact}|null>(null),[publishOpen,setPublishOpen]=useState(false),[publishClassIds,setPublishClassIds]=useState<string[]>([]);
 const [executionDetail,setExecutionDetail]=useState<string|null>(null),[fileDetail,setFileDetail]=useState<string|null>(null);
 const [secret,setSecret]=useState(''),[session,connect]=useState({id:'',value:''});
 const transport=useMemo(()=>store.school?schoolSandboxTransport(store.school):session.id===user.id?executionTransport(session.value):fetch,[store.school,session,user.id]);
 const execution=useExecutionService(user.id,transport),receipts=execution.snapshot?.receipts||[],files=availableExecutionFiles(execution.snapshot),selectedExecution=receipts.find(t=>t.id===executionDetail),selectedFile=files.find(f=>f.id===fileDetail);
 const artifactEditorRef=useRef<HTMLDivElement>(null),liveDraft=useRef<string|undefined>(undefined);
 const mountArtifactEditor=useCallback((node:HTMLDivElement|null)=>{artifactEditorRef.current=node;if(node&&liveDraft.current!==undefined)node.innerHTML=markdownToEditableHtml(liveDraft.current)},[]);
 const memoryTasks=memoryDistillTasksFor(store,user),selectedMemory=memoryTasks.find(t=>t.id===memoryDetail);
 const summaries=visibleCourseSummaryTasks(store,user),selectedSummary=summaries.find(t=>t.id===summaryDetail);
 const selected=detail?byArtifact.get(detail):undefined,selectedTask=tasks.find(t=>t.id===taskDetail);
 const body=useArtifactBody(store,user,selected),loaded=body.item;
 const teacherFlashcard=teacherLocal&&loaded?.studio?.kind==='记忆闪卡';
 const selectedCourse=selected?.courseId?byCourse.get(selected.courseId):undefined;
 const publishableClassIds=!teacherFlashcard?[]:courses.filter(c=>selected?.courseId===undefined||!!selectedCourse&&(c.id===selectedCourse.id||!!selectedCourse.courseGroupId&&c.courseGroupId===selectedCourse.courseGroupId)).map(c=>c.classId);
 const publishableClasses=[...new Set(publishableClassIds)].flatMap(id=>{const room=store.classes.find(c=>c.id===id);return room?[room]:[]});
 const publishedFlashcard=teacherFlashcard?publishedMaterialsForTeacher(store,user).find(n=>n.sourceArtifactId===loaded?.id):undefined;
 const standaloneShares=useMemo(()=>!store.school&&student?teacherStandaloneStudioSharesForStudent(store,user):[],[store,user,student]);
 const selectedShare=tab==='教师分享'?standaloneShares.find(n=>n.id===shareDetail):undefined;
 useEffect(()=>{setStudioDraft(null);setPublishOpen(false);setPublishClassIds([])},[detail,store.school?.school,user.id,user.role]);
 const openFlashcardPublication=()=>{setPublishClassIds(publishedFlashcard?.classIds?.filter(id=>publishableClassIds.includes(id))??(selectedCourse?[selectedCourse.classId]:[]));setPublishOpen(true)};

 const [artifactSaving,setArtifactSaving]=useState(false),savingRef=useRef(false);
 const editVersion=useRef<LearningArtifact|undefined>(undefined),editScope=useRef('');
 const draftKey=detail&&projectSource(store)?.space?'teaching-artifact-draft:'+JSON.stringify([projectSource(store)!.space,user.id,detail]):'';
 const artifactVersion=(a:LearningArtifact)=>textId(JSON.stringify([a.id,a.title,a.createdAt,a.content]));
 const rememberDraft=(a:LearningArtifact,content:string)=>{
  if(!draftKey)return;
  try{sessionStorage.setItem(draftKey,JSON.stringify({version:artifactVersion(a),content}))}catch{/* in-memory editor still holds the draft */}
 };
 const forgetDraft=()=>{if(draftKey)try{sessionStorage.removeItem(draftKey)}catch{/* no persistent effect */}};
 useEffect(()=>{
  const scope=JSON.stringify([projectSource(store)?.space,user.id,detail]);
  if(editScope.current!==scope){editScope.current=scope;editVersion.current=undefined;liveDraft.current=undefined;setEditArtifact(null);setArtifactDirty(false)}
  if(!loaded||loaded.kind!=='教学产物'||loaded.studio||user.role!=='教师端'||savingRef.current)return;
  if(artifactDirty&&editVersion.current?.id===loaded.id)return;
  const same=editVersion.current&&sameArtifactVersion(editVersion.current,loaded);
  if(same)return;
  editVersion.current=loaded;
  let content=loaded.content;
  if(draftKey)try{
   const saved=JSON.parse(sessionStorage.getItem(draftKey)||'null');
   if(typeof saved?.content==='string'&&saved.content!==loaded.content&&
     (saved.version===artifactVersion(loaded)||window.confirm('原教案已更新，但本标签页仍有未保存草稿。是否恢复草稿并核对后再保存？')))content=saved.content;
   else if(saved?.content===loaded.content)forgetDraft();
  }catch{/* ignore unreadable recovery metadata */}
  liveDraft.current=content;setEditArtifact({id:loaded.id,title:loaded.title,content});setArtifactDirty(content!==loaded.content);
 },[detail,user.id,user.role,loaded,artifactDirty,artifactSaving]);
 const localSourceTurn=!store.school&&loaded?.kind==='教学产物'&&loaded.studio&&loaded.courseId&&byCourse.has(loaded.courseId)?legacyStudioSourceTurn(loaded.sourceId):undefined;
 const selectedBatch=useMemo(()=>selectedTask?byBatch.get(selectedTask.batchId)??[]:[],[byBatch,selectedTask]);
 const history=useTaskPage(store,user,selectedBatch);
 const chatContext=selectedTask?studioTaskChats(store,user,selectedTask.id):[];
 const experiment=selected?.kind==='实验成果'?(activityPartial(store,'experimentRuns')&&loaded?{id:selected.sourceId,courseId:selected.courseId}:experimentRunsFor(store,user).find(r=>r.id===selected.sourceId)):undefined;
 const linkedNote=selected?notesFor(store,user).find(n=>selected.kind==='学习笔记快照'?n.id===selected.sourceId:n.sourceArtifactId===selected.id):undefined;
 const clearFilters=()=>{setKind('');setSource('');setStatus('');setQuery('');setPage(1)};
 const term=query.trim().toLowerCase();
 const match=(...values:(string|undefined)[])=>!term||values.join(' ').toLowerCase().includes(term);
 // The visible list also includes sandbox files. Apply every filter before
 // sorting and slicing, and only search bodies that metadata did not match.
 const candidates=useMemo(()=>listTab&&!personalOnly?visibleItems.filter(a=>(!kind||typeFor(a)===kind)&&(!source||sourceFor(a)===source)):[],[listTab,personalOnly,visibleItems,kind,source]);
 const searchRows=useMemo(()=>term?candidates.filter(a=>!match(displayArtifactTitle(a.title),a.courseName,...a.materials)):[],[candidates,term]);
 const search=useArtifactSearch(store,user,searchRows,listTab?term:'');
 const visible=term?candidates.filter(a=>match(displayArtifactTitle(a.title),a.courseName,...a.materials)||search.matches.has(a.id)):candidates;
 const fileRows=tab==='成果'&&(!student||archived)?files.filter(f=>(!kind||kind==='沙盒文件')&&(!source||source==='沙盒工作区')&&match(f.name,f.mime)):[];
 const receiptDates=new Map(receipts.map(t=>[t.id,t.finishedAt||t.createdAt]));
 const artifactEntries=[...visible.map(a=>({id:a.id,kind:'local' as const,createdAt:a.createdAt,a})),
  ...fileRows.map(f=>({id:f.id,kind:'file' as const,createdAt:f.createdAt||receiptDates.get(f.taskId)||'',f}))]
  .sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 const batches=tab==='任务'&&!archived?Array.from(byBatch,([id,rows])=>{
  const done=rows.filter(t=>t.status==='已完成').length,failed=rows.filter(t=>t.status==='失败').length;
  const state=done===rows.length?'已完成':rows.some(t=>t.status==='生成中'||t.status==='待生成')?'进行中':failed===rows.length?'失败':'部分成功';
  return {id,rows,done,failed,state};
 }).filter(b=>(!status||b.state===status)&&b.rows.some(t=>match(t.kind,t.courseName,...t.materials,t.error))):[];
 const summaryRows=tab==='任务'&&(!student||archived)?summaries.filter(t=>(!status||status==='已完成')&&match('会话摘要',byCourse.get(t.courseId)?.name,...t.sources,t.content)):[];
 const taskEntries=tab==='任务'?[...batches.map(b=>({id:b.id,kind:'studio' as const,createdAt:b.rows[0].createdAt,b})),...summaryRows.map(t=>({id:t.id,kind:'summary' as const,createdAt:t.createdAt,t})),...memoryTasks.filter(t=>(!student||archived)&&(!status||status===t.status)&&match('记忆蒸馏',t.avatarName,t.reason)).map(t=>({id:t.id,kind:'memory' as const,createdAt:t.createdAt,t})),...receipts.filter(t=>(!student||archived)&&(!status||(status==='进行中'?['待执行','执行中'].includes(t.status):status===t.status))&&match('沙盒执行',t.backend,t.workspace,t.error,...t.files.map(f=>f.name))).map(t=>({id:t.id,kind:'execution' as const,createdAt:t.createdAt,t}))].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)):[];
 const sharedEntries=standaloneShares.filter(s=>match(s.title,s.teacherName,s.content));
 const total=listTab?artifactEntries.length:tab==='教师分享'?sharedEntries.length:taskEntries.length,pages=Math.max(1,Math.ceil(total/pageSize)),current=Math.min(page,pages);
 const changeTab=(v:typeof tab)=>{if(tab===v)return;setTab(v);setArchive(false);setShareDetail(null);clearFilters();setDetail(null);setTaskDetail(null);setSummaryDetail(null);setMemoryDetail(null);setFileDetail(null);setExecutionDetail(null)};
 const reviewSources=(a:LearningArtifact)=>{const c=courses.find(c=>c.id===a.courseId);return c?(a.materials.length?a.materials.filter(m=>c.materials.includes(m)):c.materials):[]};
 const review=(a:LearningArtifact)=>{const c=courses.find(c=>c.id===a.courseId);if(!c){notify('原课程当前不可访问');return}setDetail(null);setTaskDetail(null);onReview(c,reviewSources(a),a)};
 const currentArtifactContent=()=>artifactEditorRef.current?editableHtmlToMarkdown(artifactEditorRef.current):liveDraft.current??editArtifact?.content??'';
 const saveArtifactEdits=async()=>{
  const original=editVersion.current;
  if(!editArtifact||!loaded||loaded.kind!=='教学产物'||!original||savingRef.current)return;
  if(!sameArtifactVersion(original,loaded)){
   rememberDraft(original,currentArtifactContent());
   notify('原产物已变化，请保留当前草稿并重新核对后保存。');return;
  }
  const content=currentArtifactContent();
  if(content===original.content){forgetDraft();setArtifactDirty(false);return}
  rememberDraft(original,content);
  savingRef.current=true;setArtifactSaving(true);
  try{
   const next=runWithArtifacts(store,user,[original],s=>updateTeachingArtifact(s,user,original.id,{title:original.title,content}));
   if(next===store){notify('保存失败，请检查正文内容。');return}
   const saved=await persistResourceEdit(next,store);
   forgetDraft();liveDraft.current=content;setStore(saved);setEditArtifact({...editArtifact,content});setArtifactDirty(false);notify('教学产物已保存。');
  }catch(error){notify(error instanceof Error?error.message:'保存失败，正文草稿已保留。')}
  finally{savingRef.current=false;setArtifactSaving(false)}
 };
 // Local teacher publishing is not an authority for school mode: school records stay in the official archive.
 const changeFlashcard=async(operation:(input:Store,artifact:LearningArtifact)=>Store,success:()=>void)=>{
  if(!teacherFlashcard||!loaded||savingRef.current||store.school)return;
  savingRef.current=true;setArtifactSaving(true);
  try{const next=runWithArtifacts(store,user,[loaded],input=>operation(input,loaded));if(next===store){notify('未能保存，请确认班级授权、来源版本及正文后重试。');return}
   setStore(await persistResourceEdit(next,store));success();
  }catch(e){notify(e instanceof Error?e.message:'保存失败，当前草稿已保留。')}
  finally{savingRef.current=false;setArtifactSaving(false)}
 };
 const flashText=(output:StudioOutput)=>output.cards.map(c=>c.heading+'\n'+c.text+'\n来源：'+c.source+' · '+c.label).join('\n\n');
 const publishSnapshot=(s:Store,a:LearningArtifact,output:StudioOutput,classIds:string[],id?:string)=>saveLearningNote(s,user,{id,title:a.title,content:flashText(output).slice(0,20000),courseId:a.courseId,classIds,origin:'Studio',sourceArtifactId:a.id,sourceMaterials:a.materials,sourceVersions:a.sourceVersions,studioOutput:output,publishedForStudents:true});
 const saveStudioEdits=()=>{if(!studioDraft||!loaded||studioDraft.id!==loaded.id)return;if(!sameArtifactVersion(studioDraft.original,loaded)){notify('原闪卡已变化，请核对后再编辑。');return}
  void changeFlashcard((s,a)=>{const next=updateStudioArtifact(s,user,a.id,studioDraft.output,flashText(studioDraft.output));if(next===s||!publishedFlashcard)return next;
   const published=publishSnapshot(next,a,studioDraft.output,publishedFlashcard.classIds??[],publishedFlashcard.id);return published===next?s:published;
  },()=>{setStudioDraft(null);notify('闪卡已保存。')})};
 const publishFlashcards=()=>{const ids=publishClassIds.filter(id=>publishableClassIds.includes(id));if(!ids.length)return;
  void changeFlashcard((s,a)=>publishSnapshot(s,a,a.studio!,ids,publishedFlashcard?.id),()=>{setPublishOpen(false);notify('闪卡已发布给所选班级。')})};
 const unpublishFlashcards=()=>{if(!publishedFlashcard||!window.confirm('取消发布后，学生将无法继续查看这组闪卡。确定取消发布吗？'))return;void changeFlashcard(s=>removeLearningNote(s,user,publishedFlashcard.id),()=>{setPublishOpen(false);notify('已取消发布。')})};
 const removeLocalArtifact=(a:LearningArtifact)=>{if(store.school||savingRef.current||!window.confirm('确定删除“'+displayArtifactTitle(a.title)+'”？关联的本地生成记录及已发布内容会一并移除，且无法恢复。'))return;
  const note=user.role==='教师端'?publishedMaterialsForTeacher(store,user).find(n=>n.sourceArtifactId===a.id):undefined;
  const next=removeArtifact(store,user,a.id);if(next===store)return;
  const result=note?removeLearningNote(next,user,note.id):next;if(note&&result===next){notify('未删除：已发布版本无法安全撤回。');return}
  setStore(result);if(detail===a.id){setDetail(null);setEditArtifact(null);setStudioDraft(null)}notify('成果已删除。');
 };
 const deleteSelectedArtifact=()=>{if(!loaded)return;if(!store.school){removeLocalArtifact(loaded);return}if(savingRef.current||!loaded||loaded.kind!=='教学产物'||!window.confirm('删除这份教学产物？删除后无法恢复。'))return;setStore(s=>removeArtifact(s,user,loaded.id));setDetail(null);setEditArtifact(null);notify('教学产物已删除。')};
 const closeArtifactDetail=()=>{
  if(savingRef.current)return;
  // A peer refresh may hide the editor while loading its new body. Do
  // not interpret that disappearance as consent to throw away a draft.
  if(!loaded){setDetail(null);setEditArtifact(null);return}
  if(studioDraft?.id===loaded.id||artifactDirty||editArtifact&&editArtifact.id===loaded.id&&currentArtifactContent()!==loaded.content){
   if(!window.confirm('修改尚未保存，确定关闭并放弃修改吗？'))return;
   forgetDraft();
  }
  setDetail(null);setEditArtifact(null)
 };

 // Formal Studio archives are paged by the service. This legacy table counts only
 // account-catalog and sandbox records, never the server's separately loaded results.
 const hasOtherCatalog=student||!me||user.role==='教师端'||items.length+files.length+tasks.length+summaries.length+memoryTasks.length+receipts.length>0;
 return <div className="note-workspace artifact-workspace">
 {store.school?<p className="muted">{execution.error||"使用当前校园身份读取执行产物。"}</p>:<details><summary>沙盒执行服务连接</summary><label>本人执行服务令牌<input type="password" autoComplete="off" value={secret} onChange={e=>setSecret(e.target.value)}/></label><button disabled={!secret.trim()} onClick={()=>{connect({id:user.id,value:secret.trim()});setSecret('')}}>连接执行服务</button>{session.id===user.id&&<button onClick={()=>connect({id:'',value:''})}>断开连接</button>}<p>{execution.error|| (execution.snapshot?'已连接':'连接中…')}</p></details>}
 {me&&(student&&!archived&&tab==='成果'||user.role==='教师端'&&tab==='个人成果')&&<SchoolPersonalStudioHistory me={me} viewer={{store,user,setStore,notify}}/>}
 {!personalOnly&&user.role==='教师端'&&me&&onTeacherStudioSource&&<SchoolTeacherStudioArtifacts key={JSON.stringify([me.school,me.userId,me.role])} store={store} user={user} setStore={setStore} notify={notify} me={me} courses={courses} onSource={onTeacherStudioSource}/>}
 {!personalOnly&&user.role==='教师端'&&<TeachingMediaArtifacts store={store} user={user} courses={courses} onWorkspace={()=>onNavigate('AI学习工作台')}/>}
 {!personalOnly&&execution.snapshot?.nextFileCursor&&<button disabled={execution.loading} onClick={execution.moreFiles}>加载更早的沙盒文件</button>}
 {!personalOnly&&<StudioLibrary key={user.role+':'+user.id} store={store} user={user} setStore={setStore} notify={notify}/>}
 {hasOtherCatalog&&<><div className="artifact-tabs"  role="group" aria-label={user.role==='教师端'?'教学产物':'学习产物分类'}><button className={tab==='成果'?'primary':''} aria-pressed={tab==='成果'} onClick={()=>changeTab('成果')}>{me?'其他已保存成果':user.role==='教师端'?'课程教学产物':'我的成果'}{!me&&<> ({(teacherLocal?items.filter(a=>a.courseId!==undefined).length:visibleItems.length)+(!student||archived?files.length:0)})</>}</button>{user.role==='教师端'&&<button className={tab==='个人成果'?'primary':''} aria-pressed={tab==='个人成果'} onClick={()=>changeTab('个人成果')}>个人成果{!me&&<> ({items.filter(a=>a.courseId===undefined).length})</>}</button>}{student&&<button className={tab==='教师分享'?'primary':''} aria-pressed={tab==='教师分享'} onClick={()=>changeTab('教师分享')}>教师分享{!me&&<> ({standaloneShares.length})</>}</button>}<button className={tab==='任务'?'primary':''} aria-pressed={tab==='任务'} onClick={()=>changeTab('任务')}>{me?'其他生成任务':'生成任务'}{!me&&<> ({(archived?0:byBatch.size)+(!student||archived?summaries.length+memoryTasks.length+receipts.length:0)})</>}</button></div>
 {student&&((tab==='成果'&&(items.some(a=>!isStudentStudioKind(a.kind))||files.length>0))||(tab==='任务'&&(summaries.length+memoryTasks.length+receipts.length>0))||archived)&&<button type="button" className="artifact-history-link" aria-pressed={archived} onClick={()=>{setArchive(!archived);clearFilters()}}>{archived?'返回 Studio 成果':tab==='成果'?'查看历史笔记、报告及其他成果':'查看其他任务记录'}</button>}
 {!personalOnly&&<><div className="course-list-toolbar"><div className="course-filters">
 {listTab?<><select aria-label="成果类型" value={kind} onChange={e=>{setKind(e.target.value);setPage(1)}}><option value="">全部成果类型</option>{(student?[...studentTypes,...(archived&&files.length?['沙盒文件']:[])]:types).map(x=><option key={x}>{x}</option>)}</select>{(!student||archived)&&<select aria-label="成果来源" value={source} onChange={e=>{setSource(e.target.value);setPage(1)}}><option value="">全部来源</option>{['沙盒工作区','教学工作台','AI学习工作台','实验实训','学习笔记','课程自测'].map(x=><option key={x}>{x}</option>)}</select>}</>:tab==='教师分享'?null:<select aria-label="任务状态" value={status} onChange={e=>{setStatus(e.target.value);setPage(1)}}><option value="">全部状态</option>{['进行中','已完成','部分成功','失败','已跳过','已取消','已超时'].map(x=><option key={x}>{x}</option>)}</select>}
 <input aria-label={listTab?(me?'搜索其他已保存成果':'搜索学习产物'):tab==='教师分享'?'搜索教师分享':(me?'搜索其他生成任务':'搜索生成任务')} placeholder={tab==='教师分享'?'搜索闪卡名称或分享教师':me?(listTab?'仅搜索其他已保存成果':'仅搜索其他生成任务'):(listTab?'搜索名称、课程或内容':'搜索课程、任务类型或来源')} value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/>{(query||(listTab?(kind||source):status))&&<button onClick={clearFilters}>清除筛选</button>}</div></div>
 {listTab?<><ArtifactReadStatus {...search}/><section className="table-wrap artifact-table"><table><thead><tr><th>成果名称</th><th>类型</th><th>关联课程</th>{(!student||archived)&&<th>来源</th>}<th>生成时间</th><th>操作</th></tr></thead><tbody>{artifactEntries.slice((current-1)*pageSize,current*pageSize).map(entry=>entry.kind==='file'?<tr key={'file-'+entry.id}><td>{entry.f.name}</td><td>沙盒文件</td><td>—</td><td>沙盒工作区</td><td>{date(entry.createdAt)}</td><td><button onClick={()=>setFileDetail(entry.id)}>查看</button></td></tr>:(()=>{const a=entry.a;return <tr key={a.id}><td>{displayArtifactTitle(a.title)}</td><td>{typeFor(a)}</td><td>{a.courseName||'未关联课程'}</td>{(!student||archived)&&<td>{sourceFor(a)}</td>}<td>{date(a.createdAt)}</td><td><div className="artifact-row-actions"><button onClick={()=>setDetail(a.id)}>{actionFor(a)}</button>{!store.school&&<button className="artifact-delete-button" onClick={()=>removeLocalArtifact(a)}>删除</button>}</div></td></tr>})())}</tbody></table>{!search.loading&&!search.error&&!artifactEntries.length&&<div className="empty">{visibleItems.length||((!student||archived)&&files.length)?'暂无匹配成果，请调整筛选条件。':<>暂无学习成果。{courses.length>0&&<button onClick={()=>onNavigate('AI学习工作台')}>前往学习工作台</button>}</>}</div>}</section></>:tab==='教师分享'?me?<SchoolSharedFlashcards me={me} store={store} user={user} setStore={setStore} notify={notify} query={query}/>:<section className="table-wrap artifact-table"><table><thead><tr><th>分享内容</th><th>类型</th><th>分享教师</th><th>发布时间</th><th>操作</th></tr></thead><tbody>{sharedEntries.slice((current-1)*pageSize,current*pageSize).map(item=><tr key={item.id}><td>{item.title}</td><td>记忆闪卡</td><td>{item.teacherName}</td><td>{date(item.updatedAt)}</td><td><button className="primary" onClick={()=>setShareDetail(item.id)}>查看与复习</button></td></tr>)}</tbody></table>{!sharedEntries.length&&<div className="empty">{query?'没有匹配的教师分享。':'老师分享给你的独立学习内容会显示在这里。'}</div>}</section>:<section className="table-wrap artifact-table"><table><thead><tr><th>生成任务</th><th>关联课程</th><th>进度</th><th>状态</th><th>生成时间</th><th>操作</th></tr></thead><tbody>{taskEntries.slice((current-1)*pageSize,current*pageSize).map(entry=>entry.kind==='execution'?<tr key={'execution-'+entry.id}><td>沙盒执行 · {entry.t.backend}</td><td>—</td><td>{entry.t.files.length} 个产物</td><td>{entry.t.status}</td><td>{date(entry.t.createdAt)}</td><td><button onClick={()=>setExecutionDetail(entry.id)}>详情</button></td></tr>:entry.kind==='memory'?<tr key={entry.id}><td>记忆蒸馏</td><td>个人分身</td><td>{entry.t.end-entry.t.start} 条对话</td><td>{entry.t.status}</td><td>{date(entry.t.createdAt)}</td><td><button onClick={()=>setMemoryDetail(entry.id)}>详情</button></td></tr>:entry.kind==='summary'?<tr key={entry.id}><td>会话摘要</td><td>{byCourse.get(entry.t.courseId)?.name||'课程'}</td><td>{entry.t.turnIds.length} 条对话</td><td>{entry.t.status}</td><td>{date(entry.t.createdAt)}</td><td><button onClick={()=>setSummaryDetail(entry.id)}>详情</button></td></tr>:(()=>{const b=entry.b;return <tr key={b.id}><td>{b.id.startsWith('demo-artifact-v1-')?'【演示】':''}{b.rows.length===1?displayArtifactKind(b.rows[0].kind):'批量生成 '+b.rows.length+' 项'}</td><td>{b.rows[0].courseName}</td><td>{b.done}/{b.rows.length} 完成{b.failed>0?' · '+b.failed+' 失败':''}</td><td>{b.state}</td><td>{date(b.rows[0].createdAt)}</td><td><button onClick={()=>setTaskDetail(b.rows[0].id)}>详情</button></td></tr>})())}</tbody></table>{!taskEntries.length&&<div className="empty">{tasks.length||summaries.length||memoryTasks.length||receipts.length?'暂无匹配生成任务，请调整筛选条件。':<>暂无生成任务。{courses.length>0&&<button onClick={()=>onNavigate('AI学习工作台')}>前往学习工作台</button>}</>}</div>}</section>}
 {total>0&&<div className="actions artifact-pagination"><span className="muted">共 {total} 条{pages>1?' · '+current+'/'+pages+' 页':''}</span>{pages>1&&<><button disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></>}</div>}
 </>}
 </>}
 {selectedMemory&&<div className="overlay" onClick={()=>setMemoryDetail(null)}><div className="modal experiment-modal" role="dialog" aria-label="记忆蒸馏详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>记忆蒸馏</h2><button aria-label="关闭蒸馏详情" onClick={()=>setMemoryDetail(null)}>×</button></div><p className="muted">{selectedMemory.avatarName} · {date(selectedMemory.createdAt)} · {selectedMemory.status}</p><p>{selectedMemory.reason}</p><p>本次新增 {selectedMemory.memoryIds.length} 条记忆 · 当前保留 {memoriesFor(store,user).filter(m=>selectedMemory.memoryIds.includes(m.id)).length} 条</p><p className="muted">本地规则摘录，不是正式AI蒸馏；删除的记忆不会在任务中重新展示。</p>{selectedMemory.memoryIds.some(id=>memoriesFor(store,user).some(m=>m.id===id))&&<button onClick={()=>onNavigate('记忆管理')}>管理记忆</button>}</div></div>}
 {selectedSummary&&<div className="overlay" onClick={()=>setSummaryDetail(null)}><div className="modal experiment-modal" role="dialog" aria-label="会话摘要详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>会话摘要</h2><button aria-label="关闭摘要" onClick={()=>setSummaryDetail(null)}>×</button></div><p className="muted">{courses.find(c=>c.id===selectedSummary.courseId)?.name} · {date(selectedSummary.createdAt)} · 已完成</p><p className="muted">自动保存的最近最多五轮课程问答摘录，用于回顾；不是模型生成的概括。</p><div className="note-full-content">{selectedSummary.content}</div><details><summary>关联对话（{selectedSummary.turnIds.length} 条）</summary>{visibleCourseChats(store,user,selectedSummary.courseId).filter(m=>selectedSummary.turnIds.includes(m.time)).map(m=><div className="studio-task-row" key={m.time}><div><b>{m.q}</b></div><button onClick={()=>onChat(m.courseId,m.time)}>查看对话</button></div>)}</details></div></div>}
 {selectedTask&&!selected&&<div className="overlay" onClick={()=>setTaskDetail(null)}><div className="modal experiment-modal artifact-task-detail" role="dialog" aria-label="生成任务详情" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><div><span className="artifact-task-eyebrow">任务记录</span><h2>生成任务详情</h2></div><button aria-label="关闭任务详情" onClick={()=>setTaskDetail(null)}>×</button></div>
  <div className="artifact-task-course"><span>关联课程</span><b>{selectedTask.courseName}</b><i>·</i><time>{date(selectedTask.createdAt)}</time></div>
  <div className="artifact-task-context">
   <section><span>学习来源</span><p>{selectedTask.materials.length?selectedTask.materials.join('、'):'未指定学习资料'}</p></section>
   <section><span>生成设置</span><p>{selectedTask.mode} <i>·</i> {selectedTask.difficulty}{selectedTask.goal&&<> <i>·</i> 目标：{selectedTask.goal}</>}</p></section>
  </div>
  {chatContext.length>0&&<details className="artifact-task-chat"><summary><span>生成时的关联对话</span><small>{chatContext.length} 条</small></summary><p className="artifact-task-note">同课程、同学习来源的历史对话；本地模板仅依据教材生成。</p><div className="artifact-task-chat-list">{chatContext.map(m=><article className="artifact-task-chat-row" key={m.time}><div><b>{m.q}</b><small>{date(new Date(m.time).toISOString())}</small></div><button onClick={()=>onChat(m.courseId,m.time)}>查看对话</button></article>)}</div></details>}
  <section className="artifact-task-runs"><header><h3>执行记录</h3><span>{selectedBatch.length} 项</span></header><ArtifactReadStatus {...history}/><div className="artifact-task-run-list">{history.rows.map(t=><article className="artifact-task-run" key={t.id}><div className="artifact-task-run-copy"><div className="artifact-task-run-title"><b>{displayArtifactKind(t.kind)}</b><span className={'artifact-task-status '+(t.status==='已完成'?'is-done':t.status==='失败'?'is-failed':'')}>{t.status}</span></div><StudioRunHistory task={t} store={store} user={user} artifact={t.artifactId?byArtifact.get(t.artifactId):undefined}/>{t.error&&<p className="artifact-task-error">{t.error}</p>}{t.startedAt&&<small>开始 {date(t.startedAt)}{t.finishedAt?' · 结束 '+date(t.finishedAt):''} · 执行 {t.attempts} 次</small>}{t.status==='失败'&&!studioRetryAllowed(t)&&t.kind!=='音频播客'&&<small>请调整学习来源后重新生成。</small>}</div><div className="artifact-task-run-actions">{t.status==='已完成'&&t.artifactId&&byArtifact.has(t.artifactId)&&<button onClick={()=>setDetail(t.artifactId!)}>查看成果</button>}{studioRetryAllowed(t)&&<button className="primary" onClick={()=>setStore(s=>startStudioTask(s,user,t.id))}>重试</button>}<StudioTaskDeleteButton task={t} store={store} user={user} setStore={setStore} notify={notify} onDeleted={()=>{if(taskDetail===t.id)setTaskDetail(null);if(detail===t.artifactId)setDetail(null)}}/>{t.status==='失败'&&!studioRetryAllowed(t)&&t.kind!=='音频播客'&&byCourse.has(t.courseId)&&<button onClick={()=>{const c=byCourse.get(t.courseId);if(c)onAdjustSource(c,t.materials.filter(m=>c.materials.includes(m)))}}>调整来源</button>}</div></article>)}</div></section>
 </div></div>}
 {selectedShare&&<div className="overlay" onClick={()=>setShareDetail(null)}><div className="modal experiment-modal artifact-detail-modal studio-flashcard-detail artifact-shared-detail" role="dialog" aria-label="教师分享闪卡" onClick={e=>e.stopPropagation()}><div className="modal-head"><div className="artifact-detail-title"><span>教师分享 · 记忆闪卡</span><h2>{selectedShare.title}</h2></div><button aria-label="关闭教师分享" onClick={()=>setShareDetail(null)}>×</button></div><div className="artifact-detail-overview"><div className="artifact-detail-facts"><span>分享教师：{selectedShare.teacherName}</span><time>{date(selectedShare.updatedAt)}</time></div><p className="muted">这组闪卡由教师分享给你，可在这里翻看复习。</p></div><StudioArtifactView key={selectedShare.id} item={{id:'teacher-share-'+selectedShare.id,kind:'记忆闪卡',sourceId:'teacher-share:'+selectedShare.id,title:selectedShare.title,content:selectedShare.content,courseName:'教师分享',materials:[],createdAt:selectedShare.createdAt,studio:selectedShare.studioOutput}} store={store} user={user} setStore={setStore} notify={notify} preview/></div></div>}
 {selected&&<div className="overlay" onClick={closeArtifactDetail}><div className={'modal experiment-modal artifact-detail-modal'+(selected.kind==='教学产物'?' teaching-artifact-detail':'')+(teacherFlashcard?' studio-flashcard-detail':'')} role="dialog" aria-label="学习产物详情" onClick={e=>e.stopPropagation()}>
  <div className="modal-head"><div className="artifact-detail-title"><span>{typeFor(selected)}</span><h2>{displayArtifactTitle(selected.title)}</h2></div><button aria-label={selectedTask?"返回任务详情":"关闭产物"} onClick={closeArtifactDetail}>{selectedTask?"返回":"×"}</button></div>
  <div className="artifact-detail-overview"><div className="artifact-detail-facts"><span>{selected.courseName||'未关联课程'}</span><span>{sourceFor(selected)}</span><time>{date(selected.createdAt)}</time></div>{selected.materials.length>0&&<div className="artifact-detail-sources"><b>学习来源</b>{selected.materials.map(material=><span key={material}>{material}</span>)}</div>}</div>
  <ArtifactReadStatus {...body}/>
  {loaded&&<>
  {loaded.kind==='教学产物'&&teachingArtifactSourceChanged(store,loaded)&&<p className="artifact-source-stale">来源资料版本已更新或不可用；此处保留的是保存时的完整内容快照。</p>}
  {loaded.kind==='教学产物'&&!loaded.studio&&user.role==='教师端'&&editArtifact?.id===loaded.id?<div className="artifact-product-editor"><label id="teaching-artifact-content-label">正文 <small>点击内容即可直接编辑，格式会保留</small></label><div id="teaching-artifact-content" ref={mountArtifactEditor} className="artifact-product-editor-content" contentEditable={!artifactSaving} suppressContentEditableWarning role="textbox" aria-labelledby="teaching-artifact-content-label" aria-multiline="true" dangerouslySetInnerHTML={{__html:markdownToEditableHtml(editArtifact.content)}} onInput={e=>{const content=editableHtmlToMarkdown(e.currentTarget);liveDraft.current=content;if(editVersion.current)rememberDraft(editVersion.current,content);setArtifactDirty(content!==loaded.content)}} onBlur={e=>{const content=editableHtmlToMarkdown(e.currentTarget);liveDraft.current=content;if(content!==editArtifact.content)setEditArtifact({...editArtifact,content});setArtifactDirty(content!==loaded.content)}}/> </div>:loaded.studio?<StudioArtifactView key={loaded.id} item={studioDraft?.id===loaded.id?{...loaded,studio:studioDraft.output}:loaded} editable={teacherFlashcard&&studioDraft?.id===loaded.id} onOutputChange={output=>setStudioDraft(s=>s?.id===loaded.id?{...s,output}:s)} store={store} user={user} setStore={setStore} notify={notify}/>:loaded.kind==='教学产物'?<div className="artifact-product-content"><ModelTestResponse text={loaded.content} organize/></div>:loaded.kind==='自测报告'?<ArtifactContentView kind={loaded.kind} content={loaded.content}/>:<div className="note-full-content">{loaded.content}</div>}
  {teacherFlashcard&&publishOpen&&<section className="artifact-flash-publish" aria-label="发布闪卡给学生"><header className="artifact-flash-publish-heading"><div><b>发布到班级</b><span>{selectedCourse?`${selectedCourse.name} · 学生可在课程学习资料中查看`:'独立创作 · 学生将在「学习产物 → 教师分享」中查看'}</span></div><button type="button" aria-label="关闭发布设置" onClick={()=>setPublishOpen(false)}>×</button></header><div className="artifact-flash-publish-classes">{publishableClasses.map(classroom=>{const count=store.users.filter(student=>student.role==='学生端'&&student.status==='启用'&&classroom.studentIds.includes(student.id)).length;return <label key={classroom.id}><input type="checkbox" checked={publishClassIds.includes(classroom.id)} onChange={event=>setPublishClassIds(ids=>event.target.checked?[...new Set([...ids,classroom.id])]:ids.filter(id=>id!==classroom.id))}/><span><b>{classroom.name}</b><small>{count} 位启用学生</small></span></label>})}{!publishableClasses.length&&<p className="muted">当前教师账号没有可发布的授权班级。</p>}</div><div className="artifact-flash-publish-summary">已选 {publishClassIds.filter(id=>publishableClasses.some(classroom=>classroom.id===id)).length} 个班级 · {store.users.filter(student=>student.role==='学生端'&&student.status==='启用'&&publishableClasses.some(classroom=>publishClassIds.includes(classroom.id)&&classroom.studentIds.includes(student.id))).length} 位学生</div>{publishedFlashcard&&<button type="button" className="artifact-unpublish" onClick={unpublishFlashcards}>取消发布</button>}</section>}
  <div className="modal-actions">{teacherFlashcard?studioDraft?.id===selected.id?<><button onClick={()=>{setStudioDraft(null)}}>取消编辑</button><button className="primary" disabled={artifactSaving} onClick={saveStudioEdits}>保存闪卡</button></>:<><button onClick={()=>setStudioDraft({id:loaded.id,original:loaded,output:structuredClone(loaded.studio!)})}>编辑闪卡</button><details className="artifact-more-actions"><summary>更多操作</summary><button onClick={deleteSelectedArtifact}>删除闪卡</button></details><button className="primary" disabled={artifactSaving||publishOpen&&!publishClassIds.some(id=>publishableClasses.some(classroom=>classroom.id===id))} onClick={()=>publishOpen?publishFlashcards():openFlashcardPublication()}>{publishOpen?(publishedFlashcard?'更新发布':'发布给学生'):(publishedFlashcard?'管理发布':'发布给学生')}</button></>:loaded.kind==='教学产物'&&!loaded.studio?user.role==='教师端'&&editArtifact?.id===loaded.id?<><button className="primary" disabled={artifactSaving||!artifactDirty||!currentArtifactContent().trim()} onClick={saveArtifactEdits}>保存</button><button disabled={artifactSaving} onClick={deleteSelectedArtifact}>删除</button><ArtifactDownload item={loaded} store={store} user={user} notify={notify}/></>:null:<>{!selectedTask&&loaded.taskId&&tasks.some(t=>t.id===loaded.taskId)&&<button onClick={()=>{setTab('任务');clearFilters();setTaskDetail(loaded.taskId!);setDetail(null)}}>查看生成任务</button>}<ArtifactDownload key={loaded.id} item={loaded} store={store} user={user} notify={notify}/>{localSourceTurn!==undefined&&loaded.courseId&&<button type="button" onClick={()=>{setDetail(null);onChat(loaded.courseId!,localSourceTurn)}}>回到会话</button>}{linkedNote&&<button onClick={()=>onNote(linkedNote.id)}>查看已保存笔记</button>}{experiment&&<button onClick={()=>onExperiment(experiment.courseId,experiment.id)}>查看原实验</button>}{loaded.kind==='自测报告'&&loaded.courseId&&courses.some(c=>c.id===loaded.courseId)&&<button onClick={()=>onQuizReport(loaded.courseId!)}>查看课程学情</button>}{reviewSources(loaded).length>0&&<button onClick={()=>review(loaded)}>引用成果继续学习</button>}</>}</div>
  </>}
 </div></div>}
 {selectedFile&&<div className="overlay" onClick={()=>setFileDetail(null)}><div className="modal experiment-modal" role="dialog" aria-label="沙盒产物详情" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{selectedFile.name}</h2><button aria-label="关闭沙盒产物" onClick={()=>setFileDetail(null)}>×</button></div><ExecutionFileView key={user.id+':'+selectedFile.id+':'+selectedFile.sha256} file={selectedFile} transport={transport} principalId={user.id} notify={notify}/>{receipts.some(t=>t.id===selectedFile.taskId)&&<button onClick={()=>{setFileDetail(null);setTab('任务');clearFilters();setExecutionDetail(selectedFile.taskId)}}>查看执行回执</button>}</div></div>}
 {selectedExecution&&<div className="overlay" onClick={()=>setExecutionDetail(null)}><div className="modal experiment-modal" role="dialog" aria-label="执行回执" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>执行回执</h2><button aria-label="关闭回执" onClick={()=>setExecutionDetail(null)}>×</button></div><ExecutionReceiptView receipt={selectedExecution} transport={transport} principalId={user.id} notify={notify}/></div></div>}
 </div>
}

function TeachingMediaArtifacts({store,user,courses,onWorkspace}:{store:Store;user:User;courses:Course[];onWorkspace:()=>void}){
 const [page,setPage]=useState(1);
 const {rows,total,pages,current,status:mediaStatus}=useMediaPage(store,user.id,page,5,true,undefined,new Set(courses.map(c=>c.id)));
 return <section className="table-wrap" aria-label="教学媒体产物"><div className="artifact-tabs"><h2>教学媒体</h2><span className="muted">{total} 项</span></div>
  {mediaStatus??(rows.length?rows.map(u=><article className="training-table" key={u.id}><strong>{mediaTaskLabels[u.task]} · {u.modelName}</strong><p className="muted">{courses.find(c=>c.id===u.courseId)?.name||'个人生成'} · {u.units} {mediaUnits[u.task]} · {u.points.toFixed(4)} 积分 · {date(u.time)}</p><AttachmentView attachment={u.attachment} managePreview/></article>):<p className="muted">暂无教学媒体。可在教学工作台的教学工具中按需生成。 <button onClick={onWorkspace}>前往教学工作台</button></p>)}
  {pages>1&&<div className="points-pagination"><span>第 {current}/{pages} 页</span><button disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div>}
 </section>;
}
