import {useSchoolExperiments,commitExperiment} from './school-experiments';
import {experimentWorkspace,experimentRunOrder} from './experiment-workflow';
import {readExperimentDraft,writeExperimentDraft,removeExperimentDraft} from './experiment-drafts';
import {ExperimentPager,useExperimentPage,ExperimentReadStatus,useScheduleConflict} from './experiment-reader';
import {saveExperimentPage} from './experiment-page';
import {activityKey} from './activity-records';
import {ExperimentRunReading} from './experiment-run-reading';
import {PracticeStatistics} from './practice-statistics';
import {selfExperimentReviewQueue} from './self-experiments';
import {ExperimentTaskCard} from './experiment-task-card';
import {ExperimentDialogHeader} from './experiment-dialog-header';
import {ExperimentGuideHeading,ExperimentGuideContent} from './experiment-guide-dialog';
import {ExperimentAssignmentProgress} from './experiment-assignment-progress';
import {ExperimentAssignmentSummary} from './experiment-assignment-summary';
import {ExperimentArrangeDialog} from './experiment-arrange-dialog';
import {courseDisplayLabel} from './course-display';
import {ExperimentEditor} from './experiment-editor';
import {SelfExperimentPanel} from './self-experiment-panel';
import {openExperimentClaimInfo} from './self-experiments';
import {SelfExperimentReviewQueue} from './self-experiment-review-queue';
import './experiment-editor.css';
import {experimentEvidenceOptions,submitExperimentWithArtifacts} from './learning-artifacts';
import {loadArtifactBody,runWithArtifacts} from './artifact-reader';
import {canPublishCourseWork,experimentSubmissionIssue,localDay} from './course-lifecycle';
import {ExperimentTeacherReview} from './experiment-teacher-review';
import {experimentReviewRef,sameExperimentSubmission,type ExperimentReviewRef} from './experiment-review';
import {ExperimentFinalReviewDialog} from './experiment-final-review';
import {canFinalizeExperiment,openExperimentReward} from './experiments';
import {ExperimentProjectCard} from './experiment-project-card';
import {ExperimentProjectActivity} from './experiment-project-activity';
import {ExperimentRosterDialog} from './experiment-roster-dialog';
import {experimentRosterIssue,experimentClassOptions,experimentMultiScheduleIssue,assignMultiExperiment} from './experiments';
import {ExperimentDeadlineDialog} from './experiment-deadline-dialog';
import {ExperimentAttachmentList} from './experiment-attachment-controls';
import {ExperimentSubmissionFields} from './experiment-submission-fields';
import {experimentFileIssue,saveExperimentFiles} from './experiment-attachments';
import type {ExperimentAttachment} from './experiments';
import {lastStudentForTeacherReward,independentExperimentStudents,experimentClaimInfo,experimentEligibleStudents,pendingExperimentDeadline,experimentPublishRewardIssue,experimentRewardReceipt,experimentScheduleIssue,experimentReviewRewardIssue} from './experiments';

import {useDialogKeyboard} from './use-dialog-keyboard';
import {spendablePoints} from './wallet-allocation';
import {useState,useRef,useMemo,useEffect,useLayoutEffect} from 'react';
import {directoryState} from './directory-state';
import {useRead} from './artifact-reader';
import {experimentSelection} from './experiment-candidates';
import './experiment-workspace.css';
import {MemoryExperiment} from './memory-experiment';
import {CommerceExperiment} from './commerce-experiment';
import type {Store,User} from './identity';
import {scopedState} from './identity';
import {deleteOfficialExperimentDraft,officialExperimentStatus,officialCatalogForManagement,restoreOfficialExperiment,templatesFor,saveExperimentTemplate,experimentAssignmentsFor,experimentRunsFor,assignExperiment,studentExperimentAction,answerExperimentQuestion,archiveExperimentTemplate} from './experiments';
import type {OfficialExperimentStatus,ExperimentTemplate,ExperimentAssignment,ExperimentRun} from './experiments';
type Props={leaveGuardRef?:React.RefObject<(()=>boolean)|null>;store:Store;user:User;setStore:(s:Store)=>void;notify:(s:string)=>void;page:string;initialCourse?:number;onArrange?:(templateId:string,courseId?:number)=>void;initialTemplate?:string;initialRun?:string;initialStatus?:string;onOperate?:(assignment:ExperimentAssignment,runId:string,selected:Store)=>void;onMine?:(courseId?:number)=>void;onWallet?:()=>void};
type TemplateDraft={openRevision?:number;lifecycle?:OfficialExperimentStatus;id?:string;courseId?:number;title:string;references:string;guide:string;acceptance:string;enabled:boolean;teacherOnly?:boolean;rewardPoints?:number;teacherRewardPoints?:number;selfStudentRewardPoints?:number;selfTeacherRewardPoints?:number;openRewardPoints?:number;openClaimLimit?:number;claimLimit?:number;studentsPerTeacher?:number};
const emptyDraft=(courseId?:number):TemplateDraft=>({courseId,title:'',references:'',guide:'',acceptance:'',enabled:true});
const states=['待开始','进行中','待验收','待平台终验','需补充','已验收'];
function ExperimentIcon({kind='book'}:{kind?:'book'|'calendar'|'check'|'search'|'file'}){
 const paths={book:<><path d="M4 5.5c3-1 5.5-.6 8 1.2 2.5-1.8 5-2.2 8-1.2v13c-3-1-5.5-.6-8 1.2-2.5-1.8-5-2.2-8-1.2z"/><path d="M12 7v12"/></>,calendar:<><rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 3v5m8-5v5M4 11h16"/></>,check:<><rect x="5" y="4" width="14" height="16" rx="2"/><path d="m8 12 3 3 5-6"/></>,search:<><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></>,file:<><path d="M6 3h8l5 5v13H6z"/><path d="M14 3v6h5M9 13h7m-7 4h5"/></>};
 return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{paths[kind]}</svg>
}
function ExperimentEmpty({title,description,action}:{title:string;description:string;action?:{label:string;onClick:()=>void}}){
 return <section className="experiment-empty"><span className="experiment-empty-icon"><ExperimentIcon kind="file"/></span><h3>{title}</h3><p>{description}</p>{action&&<button className="primary" onClick={action.onClick}>{action.label}</button>}</section>
}
function statusClass(status:string){return status==='已验收'?'complete':status==='需补充'?'attention':['待验收','待平台终验'].includes(status)?'pending':status==='进行中'?'active':'neutral'}

export function ExperimentPanel({store:base,user,setStore,notify,page,initialCourse,onArrange,initialTemplate,initialRun,initialStatus,onOperate,onMine,onWallet,leaveGuardRef}:Props){
 const scoped=scopedState(base,user),teacher=user.role==='教师端',student=user.role==='学生端',admin=user.role==='管理端',library=!student&&['实验项目','实验项目库','官方实验项目'].includes(page);
 const data=admin&&page==='实训统计'?{...scoped,courses:base.courses}:scoped;
 const [courseFilter,setCourseFilter]=useState(initialCourse?String(initialCourse):'全部'),[query,setQuery]=useState(''),[stateFilter,setStateFilter]=useState(initialStatus||'全部');
 const groupKey=(course:typeof data.courses[number])=>JSON.stringify([course.courseGroupId?'group:'+course.courseGroupId:'course:'+course.id,course.academicYear??'',course.semester??'']);
 const initialLibraryCourse=data.courses.find(c=>c.id===initialCourse);
 const [libraryCourseKey,setLibraryCourseKey]=useState(initialLibraryCourse?groupKey(initialLibraryCourse):'全部'),[libraryClassIds,setLibraryClassIds]=useState<string[]>(initialLibraryCourse?[initialLibraryCourse.classId]:[]),[libraryClassTouched,setLibraryClassTouched]=useState(!!initialLibraryCourse);
 const [selfDirty,setSelfDirty]=useState(false),[deadlineDirty,setDeadlineDirty]=useState(false);
 const [catalogStatus,setCatalogStatus]=useState<'全部'|OfficialExperimentStatus>('全部');
 const [teacherSelf,setTeacherSelf]=useState(false);
 const [studentView,setStudentView]=useState<'课程任务'|'自主练习'>('课程任务');
 const [detail,setDetail]=useState<ExperimentTemplate|ExperimentAssignment|null>(null),[deadlineId,setDeadlineId]=useState<string|null>(null),[rosterId,setRosterId]=useState<string|null>(null);
 const [templateDraft,setTemplateDraft]=useState<TemplateDraft|null>(null),[templateBaseline,setTemplateBaseline]=useState<TemplateDraft|null>(null);
 const [arrange,setArrange]=useState<{courseId:string;templateId:string;dueDate:string;classIds:string[];studentIds:string[]}|null>(teacher&&initialTemplate?{courseId:initialCourse?String(initialCourse):'',templateId:initialTemplate,dueDate:'',classIds:[],studentIds:[]}:null);
 const [activityProject,setActivityProject]=useState<ExperimentTemplate|null>(null),[finalRunId,setFinalRunId]=useState<string|null>(null);
 const [participantQuery,setParticipantQuery]=useState(''),[selectedParticipantsOnly,setSelectedParticipantsOnly]=useState(false);
 const arrangeBaseline=useRef(arrange);
 const [runDetail,setRunDetail]=useState<string|null>(initialRun||null),[submission,setSubmission]=useState<{id:string;reference:ExperimentReviewRef;result:string;artifactIds:string[];initialResult:string;initialIds:string[];files:File[];retained:ExperimentAttachment[];initialAttachmentIds:string[]}|null>(null),[review,setReview]=useState<{experiment:ExperimentReviewRef;passed:boolean;feedback:string}|null>(null);
 const [reply,setReply]=useState<{id:string;answer:string}|null>(null),[pageIndex,setPageIndex]=useState(0);
 const [projectPage,setProjectPage]=useState(0);
 const [pending,setPending]=useState<{id:string;action:'review'|'submit'|'start'}>();
 const saving=useRef(false);
 const jobId=rosterId??deadlineId??(detail&&'dueDate' in detail?detail.id:undefined);
 const selectedRun=pending?.id??runDetail??submission?.id??review?.experiment.runId??finalRunId??undefined;
 const campus=useSchoolExperiments(base,selectedRun);
 const schoolCourseIds=base.school?new Set(base.school.courses.map(course=>course.id)):null;
 const filteredCourses=data.courses.filter(course=>!schoolCourseIds||schoolCourseIds.has(course.id));
 const libraryCourseGroupKey=groupKey;
 const libraryCourseChoices=[...new Map(filteredCourses.filter(course=>!course.teachingCancellation).map(course=>[libraryCourseGroupKey(course),course])).values()];
 const selectedLibraryCourse=libraryCourseChoices.find(course=>libraryCourseGroupKey(course)===libraryCourseKey);
 const libraryGroupCourses=selectedLibraryCourse?filteredCourses.filter(course=>!course.teachingCancellation&&libraryCourseGroupKey(course)===libraryCourseKey):[];
 const libraryClassOptions=[...new Map(libraryGroupCourses.map(course=>[course.classId,{id:course.classId,name:base.classes.find(cls=>cls.id===course.classId)?.name||course.classId,course}])).values()];
 const selectedLibraryClassIds=libraryClassTouched?libraryClassIds:libraryClassOptions.map(option=>option.id);
 const libraryCourseIds=new Set(libraryGroupCourses.filter(course=>selectedLibraryClassIds.includes(course.classId)).map(course=>course.id));
 useEffect(()=>{const allowed=new Set(libraryClassOptions.map(option=>option.id));setLibraryClassIds(current=>current.filter(id=>allowed.has(id)))},[libraryCourseKey,libraryClassOptions.map(option=>option.id).join('|')]);
 const filteredTeacherList=!arrange&&teacher&&(library||page==='实验安排'||page==='实验成果');
 const selectedCourseIds=filteredTeacherList&&libraryCourseKey!=='全部'?[...libraryCourseIds]:undefined;
 const localRead=useExperimentPage(base,user,{
  view:library||arrange?'templates':admin?'detail':page==='实验安排'?'jobs':'runs',
  page:arrange?projectPage:pageIndex,size:student?10:20,
  status:library?catalogStatus:stateFilter,query:arrange?'':query,
  course:arrange?(arrange.courseId?Number(arrange.courseId):'-'):filteredTeacherList||courseFilter==='全部'?undefined:courseFilter==='独立'?'-':Number(courseFilter),courseIds:selectedCourseIds,
  runId:pending?.id??runDetail??submission?.id??review?.experiment.runId??finalRunId??undefined,
  jobId,roster:!!rosterId,templateId:arrange?.templateId||templateDraft?.id
 },!base.school&&!teacherSelf&&studentView==='课程任务');
 const read=base.school?{...localRead,data:undefined,partial:false,loading:campus.loading,error:campus.error,retry:campus.retry}:localRead;
 const result=read.data,store=result?.store??campus.store;
 const full=(id:string)=>base.school?campus.full(id):!read.partial||result?.state.full.has(activityKey('experimentRuns',id));
 const visible=(id:string)=>!read.partial||result?.state.visible.has(id);
 const loaded=base.school?campus.loaded&&!campus.loading:!read.partial||!!result;
 const [uploading,setUploading]=useState(false),uploadLock=useRef(false);
 const activeUpload=useRef<{store:Store;user:User;submission:typeof submission}|null>(null);
 useLayoutEffect(()=>{
  activeUpload.current={store,user,submission};
  return()=>{activeUpload.current=null};
 },[store,user,submission]);
 const selectedCourse=data.courses.find(c=>String(c.id)===courseFilter);
 const courseName=(id:number|undefined)=>id===undefined?'未关联课程':data.courses.find(c=>c.id===id)?.name||'课程';
 const userName=(id:string)=>store.users.find(u=>u.id===id)?.name||id;
 // Scoped school template rows carry their originating GET course, not a writable
 // courseId. Catalog seeds are returned by every GET and have no owner/source binding.
 const templateCourse=(t:ExperimentTemplate)=>{
  if(!base.school)return t.courseId;
  const row=t as ExperimentTemplate&{remote?:{id:string;ownerId?:string};source?:number};
  return row.remote?.id===t.id&&row.remote.ownerId&&row.source!==undefined&&schoolCourseIds?.has(row.source)?row.source:undefined;
 };
 const allTemplates=templatesFor(store,user,library?undefined:selectedCourse?.id);
 const templates=allTemplates.filter(t=>(!student||t.enabled)&&(!(teacher&&library)||!!t.ownerId||t.courseId!==undefined||!!t.teacherOnly)&&(!(teacher&&library&&libraryCourseKey!=='全部')||libraryCourseIds.has(templateCourse(t)??NaN))&&[t.id,t.title,t.references].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const managedCatalog=admin?officialCatalogForManagement(store,user).filter(t=>[t.id,t.title,t.references].join(' ').toLowerCase().includes(query.trim().toLowerCase())):templates;
 const catalogItems=managedCatalog.filter(t=>catalogStatus==='全部'||officialExperimentStatus(t)===catalogStatus);
 const authorizedAssignments=experimentAssignmentsFor(store,user);
 const authorizedRuns=experimentRunsFor(store,user);
 const scheduleClassScope=teacher&&['实验安排','实验成果'].includes(page)&&libraryCourseKey!=='全部';
 const assignments=authorizedAssignments.filter(a=>scheduleClassScope?(a.courseIds?.length?a.courseIds:a.courseId===undefined?[]:[a.courseId]).some(id=>libraryCourseIds.has(id)):(filteredTeacherList||courseFilter==='全部'||(courseFilter==='独立'?a.courseId===undefined:a.courseIds?.includes(Number(courseFilter))||String(a.courseId)===courseFilter)));
 const allRuns=authorizedRuns.filter(r=>assignments.some(a=>a.id===r.assignmentId)&&(scheduleClassScope?r.courseId!==undefined&&libraryCourseIds.has(r.courseId):(filteredTeacherList||['全部','独立'].includes(courseFilter)||String(r.courseId)===courseFilter)));
 const matches=(a:ExperimentAssignment,r?:ExperimentRun)=>[a.templateId,a.title,courseName(r?.courseId??a.courseId),!student&&r?userName(r.studentId):''].join(' ').toLowerCase().includes(query.trim().toLowerCase());
 const isOverdue=(r:ExperimentRun)=>{const a=assignments.find(a=>a.id===r.assignmentId);return !!a&&a.dueDate<localDay()&&['待开始','进行中','需补充'].includes(r.status)};
 const deadlines=new Map(assignments.map(a=>[a.id,a.dueDate]));
 const runs=allRuns.filter(r=>{if(read.partial)return visible(r.id);const a=assignments.find(a=>a.id===r.assignmentId);return !!a&&matches(a,r)&&(stateFilter==='全部'||(stateFilter==='已逾期'?isOverdue(r):r.status===stateFilter))});
 if(student&&!read.partial)runs.sort((a,b)=>experimentRunOrder(a,b,r=>deadlines.get(r.assignmentId)));
 const assignmentOf=(r:ExperimentRun)=>assignments.find(a=>a.id===r.assignmentId);
 const currentRun=allRuns.find(r=>r.id===runDetail),currentAssignment=currentRun&&assignmentOf(currentRun);
 const reviewRun=review&&allRuns.find(r=>r.id===review.experiment.runId&&r.status==='待验收'&&sameExperimentSubmission(review.experiment,experimentReviewRef(r)));
 const reviewAssignment=reviewRun&&assignmentOf(reviewRun);
 useEffect(()=>{
  if(review&&!reviewRun&&!read.loading){setReview(null);notify('实验提交或课程权限已变化，请重新核对。')}
 },[review,reviewRun,notify,read.loading]);
 function openReview(id:string){
  if(!full(id)){setPending({id,action:'review'});return}
  const run=allRuns.find(r=>r.id===id&&r.status==='待验收');
  if(!run||reply?.answer.trim()&&!window.confirm('尚有未发送的答复，确定进入教师初验？'))return;
  setReply(null);setRunDetail(null);setDetail(null);
  setReview({experiment:experimentReviewRef(run),passed:true,feedback:''});
 }
 const guideRun=detail&&'dueDate' in detail&&student?authorizedRuns.find(r=>r.assignmentId===detail.id):undefined;
 const visibleDetail=detail&&('dueDate' in detail?authorizedAssignments.some(a=>a.id===detail.id):(admin?officialCatalogForManagement(store,user):allTemplates).some(t=>t.id===detail.id));
 const draftCourse=data.courses.find(c=>String(c.id)===arrange?.courseId);
 const eligibleTemplates=templatesFor(store,user,draftCourse?.id).filter(t=>t.enabled&&(!!t.ownerId||t.courseId!==undefined||t.teacherOnly)&&(draftCourse?true:t.courseId===undefined));
 const chosenTemplate=eligibleTemplates.find(t=>t.id===arrange?.templateId);
 const publishRewardIssue=chosenTemplate&&(chosenTemplate.ownerId||chosenTemplate.courseId!==undefined)?experimentPublishRewardIssue(store,user,draftCourse?.id,chosenTemplate,arrange?.studentIds.length||0):undefined;
 const pagedCandidates=!!arrange&&!!directoryState(base)?.partial;
 const selection=useRead(useMemo(()=>pagedCandidates&&result&&arrange?.studentIds.length?
  (signal:AbortSignal)=>experimentSelection(store,user,arrange.studentIds,signal):undefined,
  [pagedCandidates,result,arrange?.studentIds,store,user.id]));
 const selectedStore=selection.data??store;
 const classOptions=useMemo(()=>arrange&&(!pagedCandidates||selection.data)?experimentClassOptions(selectedStore,user,draftCourse?.id):[],
  [!!arrange,pagedCandidates,selection.data,selectedStore,user.id,draftCourse?.id]);
 const enrollment=useMemo(()=>{
  const result=new Map<string,number|undefined>();
  for(const g of classOptions)if(arrange?.classIds.includes(g.id))for(const row of g.students){
   if(!result.has(row.id))result.set(row.id,g.courseId);
  }
  return result;
 },[classOptions,arrange?.classIds]);
 const courseOptions=data.courses.filter(canPublishCourseWork).filter((c,i,all)=>!c.courseGroupId||
  (all.find(x=>x.id===draftCourse?.id&&x.courseGroupId===c.courseGroupId)||all.find(x=>x.courseGroupId===c.courseGroupId))?.id===c.id);
 const arrangeCourseLabel=(c:typeof courseOptions[number])=>{
  const sameName=courseOptions.filter(x=>x.name===c.name).length>1;
  return [c.name,c.academicYear,c.semester,sameName?store.classes.find(cls=>cls.id===c.classId)?.name:undefined].filter(Boolean).join(' · ');
 };
 const rewardStudents=arrange?.studentIds.length||0;
 const rewardWallet=store.personal[user.id],rewardAvailable=rewardWallet?Math.min(rewardWallet.points,spendablePoints(rewardWallet.ledger)):0;

 const duplicate=useScheduleConflict(store,user,result&&!selection.loading&&arrange?.templateId&&arrange.dueDate?{
  templateId:arrange.templateId,date:arrange.dueDate,
  members:arrange.studentIds.map(id=>({id,courseId:enrollment.get(id)}))
 }:undefined);
 const scheduleIssue=selection.loading?undefined:selection.error||
  (!draftCourse&&arrange?.courseId?'课程未开放安排实验或授权已失效。':
   duplicate?'该课程已安排相同项目和截止日期，所选学生已有安排，请先查看已有安排。':
   arrange?.templateId&&arrange.dueDate&&arrange.classIds.length&&arrange.studentIds.length?
    experimentMultiScheduleIssue(selectedStore,user,draftCourse?.id,arrange.templateId,arrange.dueDate,arrange.classIds,arrange.studentIds):undefined);
 const commit=async(next:Store,msg='已保存',original=store,targetCourse?:number)=>{
  if(saving.current)return false;
  if(original.school&&templateBaseline?.openRevision&&
    original.experimentTemplates?.find(t=>t.id===templateBaseline.id)?.schoolOpen?.revision!==templateBaseline.openRevision){
   notify('项目已更新，请重新打开后核对。');return false;
  }
  if(next===original||!loaded){notify('操作未保存，请检查课程权限、状态及填写内容');return false}
  saving.current=true;
  try{
   if(original.school)await commitExperiment(original,next,targetCourse??selectedCourse?.id??initialCourse);
   else if(read.partial)await saveExperimentPage(original,next);
   else setStore(next);
   notify(msg);
   return true;
  }catch(e){notify(e instanceof Error?e.message:'保存失败，请检查浏览器存储空间。');return false}
  finally{saving.current=false}
 };
 const templateTarget=useRef<number|undefined>(undefined);
 const openTemplate=(t:ExperimentTemplate)=>{templateTarget.current=templateCourse(t);const next={id:t.id,openRevision:t.schoolOpen?.revision,courseId:t.courseId,title:t.title,references:t.references,guide:t.guide,acceptance:t.acceptance,enabled:t.enabled,...(admin?{lifecycle:officialExperimentStatus(t)}:{}),teacherOnly:t.teacherOnly,rewardPoints:t.rewardPoints||0,teacherRewardPoints:t.teacherRewardPoints||0,selfStudentRewardPoints:t.selfStudentRewardPoints||0,selfTeacherRewardPoints:t.selfTeacherRewardPoints||0,openRewardPoints:openExperimentReward(t),openClaimLimit:t.openClaimLimit||0,claimLimit:t.claimLimit||0,studentsPerTeacher:t.studentsPerTeacher||0};setTemplateDraft(next);setTemplateBaseline(next)};
 const newTemplate=(courseId?:number)=>{
  templateTarget.current=undefined;
  if(teacher&&base.school){
   const candidates=libraryCourseKey==='全部'?filteredCourses.filter(c=>!c.teachingCancellation).map(c=>c.id):[...libraryCourseIds];
   if(candidates.length!==1){notify('请先选择一门课程及一个教学班，再新增实验项目。');return}
   templateTarget.current=candidates[0];
  }
  const next={...emptyDraft(courseId),...(admin?{lifecycle:'草稿' as const,openRewardPoints:0,openClaimLimit:0}:{})};setTemplateDraft(next);setTemplateBaseline(next)};
 const closeTemplate=()=>{if(templateDraft&&JSON.stringify(templateDraft)!==JSON.stringify(templateBaseline)&&!window.confirm('实验项目存在未保存的修改，确定关闭？'))return;setTemplateDraft(null);setTemplateBaseline(null)};
 const templateDialogRef=useDialogKeyboard(!!templateDraft,closeTemplate);
 const draftReward=templateDraft?.rewardPoints??0;
 const rewardValid=Number.isFinite(draftReward)&&draftReward>=0&&draftReward<=1000000&&Math.round(draftReward*10000)/10000===draftReward;
 const canArrangeTemplate=(t:ExperimentTemplate)=>{if(!t.ownerId&&t.courseId===undefined&&!t.teacherOnly)return false;const claim=experimentClaimInfo(store,t,user.id);return !(claim.official&&(claim.claimed||claim.full))&&(t.courseId===undefined||data.courses.some(c=>canPublishCourseWork(c)&&t.courseId===c.id))};
 const openArrange=(t?:ExperimentTemplate)=>{const eligible=data.courses.filter(canPublishCourseWork);const id=[t?templateCourse(t):undefined,selectedCourse?.id].find(id=>eligible.some(c=>c.id===id));const next={courseId:String(id||''),templateId:t?.courseId&&t.courseId!==id?'':t?.id||'',dueDate:'',classIds:[],studentIds:[]};setParticipantQuery('');setSelectedParticipantsOnly(false);arrangeBaseline.current=next;setArrange(next)};
 const openRun=(id:string)=>{setReply(null);setRunDetail(id)};
 const openSubmission=(r:ExperimentRun,append?:string)=>{
  if(!full(r.id)){setPending({id:r.id,action:'submit'});return}
  if(reply?.answer.trim()&&!window.confirm('尚有未发送的答复，确定进入成果提交？'))return;
  const draft=readExperimentDraft(localStorage,user.id,r);
  const available=new Set(experimentEvidenceOptions(store,user,r.id).map(a=>a.id));
  const previousIds=draft?.artifactIds??(r.evidence??[]).map(e=>e.id??(e as typeof e&{artifactId?:string}).artifactId);
  const ids=previousIds.filter((id):id is string=>typeof id==='string'&&available.has(id));
  const retained=(r.attachments??[]).filter(a=>!draft||draft.retainedIds.includes(a.id));
  const initialResult=draft?.result??r.draftResult??r.result??'';
  const result=append?[initialResult,append].filter(Boolean).join('\n\n'):initialResult;
  if(ids.length!==previousIds.length)notify('部分关联产物已不可用，请重新核对后提交。');
  setReply(null);setRunDetail(null);
  setSubmission({id:r.id,reference:experimentReviewRef(r),result,artifactIds:ids,initialResult,
   initialIds:ids,files:[],retained,initialAttachmentIds:retained.map(a=>a.id)});
 };
 const closeReview=()=>{if(review&&(!review.passed||review.feedback.trim())&&!window.confirm('验收意见尚未保存，确定关闭？'))return;setReview(null)};
 const leaveRunForOperation=(a:ExperimentAssignment,r:ExperimentRun)=>{if(reply?.answer.trim()&&!window.confirm('尚有未发送的答复，确定离开？'))return;setReply(null);onOperate?.(a,r.id,store)};
 const cancelReply=()=>{if(reply?.answer.trim()&&!window.confirm('答复尚未发送，确定放弃？'))return;setReply(null)};
 const beginReply=(id:string)=>{if(reply?.id===id)return;if(reply?.answer.trim()&&!window.confirm('切换问题会放弃当前未发送的答复，确定切换？'))return;setReply({id,answer:''})};
 const closeRun=()=>{if(reply?.answer.trim()&&!window.confirm('尚有未发送的答复，确定关闭？'))return;setReply(null);setRunDetail(null)};
 const submissionChanged=!!submission&&(submission.result!==submission.initialResult||JSON.stringify(submission.artifactIds)!==JSON.stringify(submission.initialIds)||!!submission.files.length||JSON.stringify(submission.retained.map(a=>a.id))!==JSON.stringify(submission.initialAttachmentIds));
 const closeSubmission=()=>{if(!submission||uploadLock.current)return;if(submissionChanged&&!window.confirm('尚有未提交的修改，确定返回实验详情？'))return;const id=submission.id;setSubmission(null);openRun(id)};
 const saveDraft=()=>{
  if(!submission||uploadLock.current)return;
  const r=experimentRunsFor(store,user).find(r=>r.id===submission.id);
  const {result,artifactIds,retained}=submission,retainedIds=retained.map(a=>a.id);
  if(!r||!full(r.id)||!sameExperimentSubmission(submission.reference,experimentReviewRef(r))||
    !writeExperimentDraft(localStorage,user.id,r,{result,artifactIds,retainedIds})){
   notify('草稿保存失败，请检查实验状态和本机存储空间。');
   return;
  }
  setSubmission({...submission,initialResult:result,initialIds:artifactIds,initialAttachmentIds:retainedIds});
  notify(submission.files.length?'文字和关联产物已保存到本机，新增附件仅在本次编辑中保留。':'实验草稿已保存到本机，仅本人可见。');
 };
 const submitResults=async()=>{
  if(!submission||!activeSubmission||uploadLock.current||(!submission.result.trim()&&!submission.files.length&&!submission.retained.length))return;
  const issue=experimentFileIssue(submission.files,submission.retained);if(issue){notify(issue);return}
  uploadLock.current=true;setUploading(true);
  try{
   const invalid='提交未保存，请检查实验状态、成果或产物授权';
   const currentStore=()=>{
    const active=activeUpload.current;
    if(!active||active.user.id!==user.id||active.submission!==submission)throw Error(invalid);
    const run=experimentRunsFor(active.store,user).find(r=>r.id===submission.id);
    if(!run||run.status!==activeSubmission.status||!sameExperimentSubmission(experimentReviewRef(run),submission.reference))throw Error(invalid);
    return active.store;
   };
   const ids=[...new Set(submission.artifactIds)];
   if(ids.length>5)throw Error(invalid);
   const details=await Promise.all(ids.map(async id=>{
    const summary=evidenceOptions.find(a=>a.id===id);
    if(!summary)throw Error(invalid);
    return loadArtifactBody(store,user,summary);
   }));
   const added=await saveExperimentFiles(currentStore(),user,submission.id,submission.files);
   const current=currentStore();
   const submit=(s:Store)=>submitExperimentWithArtifacts(s,user,submission.id,submission.result,ids,[...submission.retained,...added]);
   const next=details.length?runWithArtifacts(current,user,details,submit):submit(current);
   if(next===current){notify(invalid);return}
   if(await commit(next,'成果已提交')){removeExperimentDraft(localStorage,user.id,activeSubmission);const id=submission.id;setSubmission(null);openRun(id)}
  }catch(e){notify(e instanceof Error?e.message:'附件保存失败，请重试')}
  finally{uploadLock.current=false;setUploading(false)}
 };
 const closeArrange=()=>{if(arrange&&JSON.stringify(arrange)!==JSON.stringify(arrangeBaseline.current)&&!window.confirm('实验安排尚未发布，确定放弃修改？'))return;setArrange(null)};
 const arrangeRef=useDialogKeyboard(!!arrange&&loaded,closeArrange),detailRef=useDialogKeyboard(!!detail&&!!visibleDetail&&!deadlineId&&!rosterId,()=>setDetail(null)),runRef=useDialogKeyboard(!!currentRun&&!!currentAssignment&&!submission&&!review,closeRun),submissionRef=useDialogKeyboard(!!submission&&loaded,closeSubmission);
 const dirty=!!(selfDirty||deadlineDirty||templateDraft&&JSON.stringify(templateDraft)!==JSON.stringify(templateBaseline)||arrange&&JSON.stringify(arrange)!==JSON.stringify(arrangeBaseline.current)||submissionChanged||review&&(!review.passed||review.feedback.trim())||reply?.answer.trim());
 useEffect(()=>{if(!leaveGuardRef)return;const guard=()=>!dirty||window.confirm('实验修改尚未保存，确定离开？');leaveGuardRef.current=guard;return()=>{if(leaveGuardRef.current===guard)leaveGuardRef.current=null}},[dirty,leaveGuardRef]);
 useEffect(()=>{if(!dirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[dirty]);
 const btns=(r:ExperimentRun)=><div className="actions experiment-actions"><button onClick={()=>openRun(r.id)}>{teacher&&r.questions?.some(q=>!q.answer)?'详情及历史答疑':'详情'}</button>{teacher&&r.status==='待验收'&&(!assignmentOf(r)?.platformRewards||assignmentOf(r)?.teacherId===user.id)&&<button className="primary" onClick={()=>openReview(r.id)} >教师初验</button>}{admin&&r.status==='待平台终验'&&canFinalizeExperiment(store,user)&&<button className="primary" onClick={()=>setFinalRunId(r.id)}>平台终验</button>}</div>;
let courseSelect=<select aria-label="实验所属课程" value={courseFilter} onChange={e=>{setCourseFilter(e.target.value);setPageIndex(0)}}><option value="全部">全部课程</option>{!library&&<option value="独立">未关联课程</option>}{data.courses.map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select>;
 const libraryCourseSelect=<>
  <label className="experiment-filter-field"><span>课程</span><select aria-label="选择课程" value={libraryCourseKey} onChange={event=>{setLibraryCourseKey(event.target.value);setLibraryClassIds([]);setLibraryClassTouched(false);setPageIndex(0)}}>
   <option value="全部">全部课程</option>{libraryCourseChoices.map(course=><option key={libraryCourseGroupKey(course)} value={libraryCourseGroupKey(course)}>{[course.name,course.academicYear,course.semester].filter(Boolean).join(' · ')}</option>)}
  </select></label>
  <div className="experiment-filter-field"><span>班级</span><details className="experiment-class-filter">
   <summary aria-label="按班级筛选" aria-disabled={!selectedLibraryCourse} onClick={event=>{if(!selectedLibraryCourse)event.preventDefault()}}>{!selectedLibraryCourse?'先选择课程':selectedLibraryClassIds.length===libraryClassOptions.length?`全部班级 · ${libraryClassOptions.length}`:`已选 ${selectedLibraryClassIds.length} / ${libraryClassOptions.length} 个班级`}</summary>
   {selectedLibraryCourse&&<div className="experiment-class-options"><header><b>选择班级</b><button type="button" onClick={()=>{setLibraryClassTouched(true);setLibraryClassIds(libraryClassOptions.map(option=>option.id))}}>全选</button><button type="button" onClick={()=>{setLibraryClassTouched(true);setLibraryClassIds([])}}>清空</button></header>
    {libraryClassOptions.map(option=><label key={option.id}><input type="checkbox" checked={selectedLibraryClassIds.includes(option.id)} onChange={event=>{setLibraryClassTouched(true);setLibraryClassIds(event.currentTarget.checked?[...new Set([...selectedLibraryClassIds,option.id])]:selectedLibraryClassIds.filter(id=>id!==option.id))}}/><span>{option.name}</span></label>)}
   </div>}
  </details></div>
 </>;
 if(teacher&&(library||['实验安排','实验成果'].includes(page)))courseSelect=libraryCourseSelect;
 const search=<input aria-label="搜索实验" placeholder={library||student?'搜索项目名称或资料':'搜索实验、课程或学生'} value={query} onChange={e=>{setQuery(e.target.value);setPageIndex(0)}}/>;
 const runIssue=(r:ExperimentRun)=>r.courseId===undefined?(assignmentOf(r)?.dueDate&&localDay()>assignmentOf(r)!.dueDate?'已超过提交截止时间':''):experimentSubmissionIssue(data.courses.find(c=>c.id===r.courseId),assignmentOf(r)?.dueDate);
 const startExperiment=async(r:ExperimentRun)=>{if(!full(r.id)){setPending({id:r.id,action:'start'});return false}if(r.status!=='待开始')return false;const issue=runIssue(r);if(issue){notify(issue);return false}return commit(studentExperimentAction(store,user,r.id,'start'),'已开始实验')};
 useEffect(()=>{
  if(!pending||read.loading)return;
  setPending(undefined);
  const row=authorizedRuns.find(r=>r.id===pending.id);
  if(!row||!full(row.id))return;
  if(pending.action==='review')openReview(row.id);
  else if(pending.action==='submit')openSubmission(row);
  else void startExperiment(row);
 },[pending,read.loading,result]);
 const advanceStatus=(status:string)=>{setPageIndex(0);setStateFilter(status)};
 const studentState=(r:ExperimentRun)=>r.status==='已验收'?'已通过':r.status==='需补充'?'待修改':r.status==='待验收'?'待教师初验':r.status;
 const stats=(items:ExperimentRun[])=>states.map(status=>({status,count:result?(result.totals.states[status as ExperimentRun['status']]??0):items.filter(r=>r.status===status).length}));
 const studentPageSize=10,studentPage=Math.min(pageIndex,Math.max(0,Math.ceil(runs.length/studentPageSize)-1));
 const activeSubmission=submission&&allRuns.find(r=>r.id===submission.id),submissionAssignment=activeSubmission&&assignmentOf(activeSubmission);
 const evidenceOptions=submission?experimentEvidenceOptions(store,user,submission.id):[];
 const workspace=currentAssignment&&experimentWorkspace(currentAssignment.templateId);
 const workspaceLabel=currentAssignment?.templateId==='E01'?'进入课程学习':currentAssignment?.templateId==='E05'?'阅读课程资料':'进入'+workspace;
 const displayDate=(v?:string)=>v?new Date(v).toLocaleString('zh-CN'):'—';
 return <div className={'experiment-workspace'+(student?' student-experiment-workspace':'')} data-view={student?'student':library?'library':page==='实验安排'?'arrangements':page==='实验成果'?'results':'statistics'}>
 <ExperimentReadStatus read={read}/>
 {teacher&&library&&<div className="self-experiment-tabs"><button className={!teacherSelf?'primary':''} onClick={()=>setTeacherSelf(false)}>教学实验项目</button><button className={teacherSelf?'primary':''} onClick={()=>setTeacherSelf(true)}>自主实验</button></div>}
 {teacher&&library&&teacherSelf?<SelfExperimentPanel store={base.school?store:base} user={user} setStore={setStore} notify={notify} onDirtyChange={setSelfDirty}/>:null}
 {student&&<div className="self-experiment-tabs" aria-label="实验使用方式">{(['课程任务','自主练习'] as const).map(v=><button key={v} className={studentView===v?'primary':''} aria-pressed={studentView===v} onClick={()=>setStudentView(v)}>{v==='课程任务'?'实验任务':v}</button>)}</div>}
 {student&&studentView==='自主练习'?<SelfExperimentPanel store={base.school?store:base} user={user} setStore={setStore} notify={notify} onDirtyChange={setSelfDirty}/>:student?<><div className="course-list-toolbar"><div className="experiment-toolbar-title"><h2>实验任务 <span>{result?.count??runs.length}{!result&&runs.length!==authorizedRuns.length?'/'+authorizedRuns.length:''}</span></h2><p>查看实验要求、提交成果并跟进验收反馈。</p></div><div className="course-filters">{courseSelect}<select aria-label="实验状态" value={stateFilter} onChange={e=>{setStateFilter(e.target.value);setPageIndex(0)}}><option value="全部">全部状态</option>{states.map(status=><option key={status} value={status}>{status==='已验收'?'已完成':status==='需补充'?'待修改':status}</option>)}<option value="已逾期">已逾期</option></select>{search}</div></div>{allRuns.some(r=>assignmentOf(r)?.demo)&&<p className="muted">含教学演示记录，仅用于流程展示，不作为真实实训验收依据。</p>}<div className="experiment-library-grid">{(result?runs:runs.slice(studentPage*studentPageSize,(studentPage+1)*studentPageSize)).map(r=>{const a=assignmentOf(r)!;return <ExperimentTaskCard key={r.id} kind={/^E\d{2}$/.test(a.templateId)?a.templateId:"课程实验"} status={studentState(r)+(isOverdue(r)?" · 已逾期":"")} title={a.title} summary={a.acceptance} meta={courseName(r.courseId??a.courseId)+" · 截止 "+a.dueDate+(a.demo?" · 演示":"")} notice={['待开始','进行中','需补充'].includes(r.status)?runIssue(r).replace('开课后可提交','开课后可开始实验'):undefined} reward={a.rewardPoints?((experimentRewardReceipt(store,r)?"已到账":r.status==="已验收"?"奖励待核对":"通过奖励")+" "+(experimentRewardReceipt(store,r)?.amount??a.rewardPoints)+" 积分"):undefined}><button onClick={()=>openRun(r.id)}>查看实验</button>
{r.status==='待开始'&&<button className="primary" disabled={!!runIssue(r)} title={runIssue(r)||undefined} onClick={()=>startExperiment(r)}>开始实验</button>}
{['进行中','需补充'].includes(r.status)&&!runIssue(r)&&<button className="primary" onClick={()=>openSubmission(r)}>提交审核</button>}</ExperimentTaskCard>})}</div>{!runs.length&&<ExperimentEmpty title={authorizedRuns.length?'没有匹配的实验':'暂无实验任务'} description={authorizedRuns.length?'调整课程、状态或搜索条件后再试。':'教师发布实验后，任务会显示在这里。'} action={query||stateFilter!=='全部'||courseFilter!=='全部'?{label:'清除筛选',onClick:()=>{setQuery('');setStateFilter('全部');setCourseFilter('全部');setPageIndex(0)}}:undefined}/>}{runs.length>studentPageSize&&<div className="actions"><span className="muted">共 {runs.length} 项 · 第 {studentPage+1}/{Math.ceil(runs.length/studentPageSize)} 页</span><button disabled={!studentPage} onClick={()=>setPageIndex(studentPage-1)}>上一页</button><button disabled={(studentPage+1)*studentPageSize>=runs.length} onClick={()=>setPageIndex(studentPage+1)}>下一页</button></div>}</>:teacher&&library&&teacherSelf?null:library?<><div className="course-list-toolbar"><div className="experiment-toolbar-title"><h2>{teacher?'教学实验项目':'项目目录'} <span>{result?.count??(admin?catalogItems.length:templates.length)}</span></h2><p>{teacher?'管理个人实验项目，查看官方教学项目并安排课程实验。':'维护平台官方实验模板。'}</p></div>{teacher?<div className="experiment-library-filters">{courseSelect}{search}<button className="primary" onClick={()=>newTemplate()}>＋ 新增项目</button></div>:<div className="course-filters">{search}{admin&&<button className="primary" onClick={()=>newTemplate()}>＋ 新增项目</button>}</div>}</div>{admin&&<div className="experiment-catalog-status"><div className="experiment-status-filters" aria-label="项目状态">{(['全部','草稿','已发布','已下架','已归档'] as const).map(status=><button key={status} className={catalogStatus===status?'selected':''} aria-pressed={catalogStatus===status} onClick={()=>{setPageIndex(0);setCatalogStatus(status)}}>{status} <strong>{result?(status==='全部'?Object.values(result.labels).reduce((a,b)=>a+b,0):result.labels[status]??0):managedCatalog.filter(t=>status==='全部'||officialExperimentStatus(t)===status).length}</strong></button>)}</div><p>发布后教师可按名额领取。下架和归档保留已有安排。</p></div>}

 <div className="experiment-library-grid">{(admin?catalogItems:templates).map(t=><ExperimentProjectCard key={t.id} project={t} used={experimentClaimInfo(store,t,user.id).used} openUsed={openExperimentClaimInfo(store,t,user.id).used} status={admin?officialExperimentStatus(t):t.enabled?"启用中":"已停用"} courseLabel={templateCourse(t)!==undefined?courseName(templateCourse(t)):undefined}><button onClick={()=>setDetail(t)}>查看指导</button>{teacher&&(!!t.courseId||t.ownerId===user.id)&&<button onClick={()=>openTemplate(t)}>编辑项目</button>}{teacher&&experimentClaimInfo(store,t,user.id).claimed&&<button className="primary experiment-card-primary" onClick={()=>{const a=authorizedAssignments.find(a=>a.templateId===t.id&&a.teacherId===user.id&&!a.demo);if(a)setDetail(a);else notify('未找到可访问的领取记录')}}>查看安排</button>}{teacher&&t.enabled&&(!!t.ownerId||t.courseId!==undefined||t.teacherOnly)&&!experimentClaimInfo(store,t,user.id).claimed&&<button className="primary experiment-card-primary" disabled={!canArrangeTemplate(t)} title={!canArrangeTemplate(t)?'已领取、名额已满或暂无授权课程':undefined} onClick={()=>onArrange?onArrange(t.id,templateCourse(t)):openArrange(t)}>{t.ownerId||t.courseId!==undefined?'安排实验':experimentClaimInfo(store,t,user.id).claimed?'已领取':experimentClaimInfo(store,t,user.id).full?'已领完':'领取并安排'}</button>}{admin&&<button onClick={()=>setActivityProject(t)}>进度与奖励</button>}{admin&&(t.archived?<button className="primary experiment-card-primary" onClick={()=>{if(window.confirm('恢复后项目将保持已下架，确定恢复？'))commit(restoreOfficialExperiment(store,user,t.id),'项目已恢复为已下架')}}>恢复项目</button>:<><button className="primary experiment-card-primary" onClick={()=>openTemplate(t)}>编辑项目</button>
 {['已发布','已下架'].includes(officialExperimentStatus(t))&&<details className="experiment-more"><summary>发布管理</summary><div onClick={e=>e.currentTarget.closest("details")?.removeAttribute("open")}>{/* lifecycle actions */}{officialExperimentStatus(t)==='已发布'&&<button onClick={()=>{if(window.confirm('下架后不再接受新领取和自主练习，已有记录保留。确定下架？'))commit(saveExperimentTemplate(store,user,{...t,enabled:false,lifecycle:'已下架'}),'项目已下架')}}>下架</button>}
 {officialExperimentStatus(t)==='已下架'&&<button onClick={()=>{if(!t.references.trim()||!t.guide.trim()||!t.acceptance.trim()){openTemplate(t);return}if(window.confirm('确定重新发布项目？'))commit(saveExperimentTemplate(store,user,{...t,enabled:true,lifecycle:'已发布'}),'项目已重新发布')}}>重新发布</button>}</div></details>}</>)}</ExperimentProjectCard>)}</div>{!(admin?catalogItems:templates).length&&<ExperimentEmpty title={query.trim()||admin&&catalogStatus!=='全部'?'没有匹配的项目':teacher&&libraryCourseKey!=='全部'?'所选班级暂无关联项目':'暂无实验项目'} description={query.trim()||admin&&catalogStatus!=='全部'?'试试其他关键词或切换项目状态。':teacher&&libraryCourseKey!=='全部'?'未关联课程的通用项目请切换到“全部课程”查看。':teacher?'创建实验项目后，可关联课程或直接选择学生。':'新增官方模板后，教师可选择安排。'} action={query||admin&&catalogStatus!=='全部'?{label:'清除筛选',onClick:()=>{setQuery('');setCatalogStatus('全部')}}:teacher&&libraryCourseKey!=='全部'?{label:'查看全部课程',onClick:()=>{setLibraryCourseKey('全部');setLibraryClassIds([]);setLibraryClassTouched(false);setPageIndex(0)}}:admin||teacher?{label:'新增项目',onClick:()=>newTemplate()}:undefined}/>}</>:<>

 {admin&&page==='实训统计'?<PracticeStatistics store={base.school?store:base} user={user} courses={store.courses} classes={store.classes} assignments={authorizedAssignments} runs={authorizedRuns} canReview={canFinalizeExperiment(store,user)} selfReviewCount={result?.selfReviewCount??(canFinalizeExperiment(store,user)?selfExperimentReviewQueue(store,user).length:0)} onOpenRun={openRun} onFinalize={setFinalRunId} reviewQueue={canFinalizeExperiment(store,user)?<SelfExperimentReviewQueue store={base.school?store:base} user={user} notify={notify} onSave={setStore}/>:null}/>:<> <div className="course-list-toolbar"><div className="experiment-toolbar-title"><h2>{page==='实验安排'?'已发布安排':page==='实验成果'?'成果记录':page==='实训统计'?'实训记录':'实验任务'}</h2><p>{page==='实验安排'?'管理课程实验的发布与完成进度。':page==='实验成果'?'查看学生提交，处理待验收成果。':'查看课程实验开展情况。'}</p></div>{teacher&&['实验安排','实验成果'].includes(page)?<div className={'experiment-library-filters'+(page==='实验成果'?' experiment-result-filters':'')}>{courseSelect}{search}{page==='实验安排'&&<button className="primary" onClick={()=>openArrange()}>＋ 安排实验</button>}</div>:<div className="course-filters">{(!initialCourse||student)&&courseSelect}{search}</div>}</div>
 <div className="experiment-status-filters" aria-label="按学生任务状态筛选"><small className="muted">{scheduleClassScope?'当前课程与班级范围':'当前课程范围'} · 学生任务人次</small><button className={stateFilter==='全部'?'selected':''} aria-pressed={stateFilter==='全部'} onClick={()=>advanceStatus('全部')}>全部 <strong>{result?.totals.total??allRuns.length}</strong></button>{stats(allRuns).map(x=><button className={stateFilter===x.status?'selected':''} aria-pressed={stateFilter===x.status} key={x.status} onClick={()=>advanceStatus(x.status)}>{x.status} <strong>{x.count}</strong></button>)}<button className={stateFilter==='已逾期'?'selected':''} aria-pressed={stateFilter==='已逾期'} onClick={()=>advanceStatus('已逾期')}>已逾期 <strong>{result?.late??allRuns.filter(isOverdue).length}</strong></button></div>
 {page==='实验安排'?<section className="table-wrap"><table><thead><tr><th>实验项目</th><th>课程</th><th>截止日期</th><th>参与学生</th><th>已验收</th><th>操作</th></tr></thead><tbody>{assignments.filter(a=>read.partial?visible(a.id):matches(a)&& (stateFilter==='全部'||allRuns.some(r=>r.assignmentId===a.id&&(stateFilter==='已逾期'?isOverdue(r):r.status===stateFilter)))).map(a=><tr key={a.id}><td><b>{a.title}</b>{a.demo&&<small className="muted">（演示）</small>}</td><td>{courseName(a.courseId)}</td><td>{a.dueDate}</td><td>{result?.classJobCounts.get(a.id)?.total??result?.state.totals.get(a.id)?.total??allRuns.filter(r=>r.assignmentId===a.id).length}</td><td>{result?.classJobCounts.get(a.id)?.accepted??result?.state.totals.get(a.id)?.accepted??allRuns.filter(r=>r.assignmentId===a.id&&r.status==='已验收').length}</td><td><button onClick={()=>setDetail(a)}>查看安排</button></td></tr>)}</tbody></table>{!assignments.some(a=>read.partial?visible(a.id):matches(a)&&(stateFilter==='全部'||allRuns.some(r=>r.assignmentId===a.id&&(stateFilter==='已逾期'?isOverdue(r):r.status===stateFilter))))&&<div className="empty">{assignments.length?'没有匹配的实验安排':scheduleClassScope?'所选班级暂无实验安排':'尚未安排实验'}{(query||stateFilter!=='全部'||courseFilter!=='全部'||scheduleClassScope)&&<button onClick={()=>{setQuery('');setStateFilter('全部');setCourseFilter('全部');setLibraryCourseKey('全部');setLibraryClassIds([]);setLibraryClassTouched(false)}}>清除筛选</button>}</div>}</section>:<section className="table-wrap"><table><thead><tr><th>实验项目</th>{(!initialCourse||student)&&<th>课程</th>}{!student&&<th>学生</th>}<th>截止日期</th><th>状态</th><th>操作</th></tr></thead><tbody>{runs.map(r=>{const a=assignmentOf(r)!;return <tr key={r.id}><td><b>{a.title}</b>{a.demo&&<small className="muted">（演示）</small>}</td>{(!initialCourse||student)&&<td>{courseName(r.courseId)}</td>}{!student&&<td>{userName(r.studentId)}</td>}<td>{a.dueDate}</td><td><span className={'status '+(r.status==='已验收'?'green':'')}>{r.status}</span>{isOverdue(r)&&<span className="status experiment-status attention">已逾期</span>}</td><td>{btns(r)}</td></tr>})}</tbody></table>{!runs.length&&<div className="empty">{scheduleClassScope?'所选班级暂无实验成果':query||stateFilter!=='全部'?'没有匹配的成果记录':'暂无实验记录'}{(scheduleClassScope||query||stateFilter!=='全部'||courseFilter!=='全部')&&<button onClick={()=>{setQuery('');setStateFilter('全部');setCourseFilter('全部');setLibraryCourseKey('全部');setLibraryClassIds([]);setLibraryClassTouched(false)}}>清除筛选</button>}</div>}</section>}
 </>}</>}
 {!arrange&&<ExperimentPager page={result} change={setPageIndex}/>}
 {teacher&&page==='实验成果'&&allRuns.some(r=>assignmentOf(r)?.demo)&&<p className="muted">列表含教学演示记录（已单独标识），用于查看师生交互，不代表真实验收通过。</p>}
 {detail&&visibleDetail&&<div className="overlay" onClick={()=>setDetail(null)}>
 <div ref={detailRef} className={'modal experiment-modal experiment-guide-dialog'+(teacher&&'dueDate' in detail?' experiment-assignment-dialog':' experiment-reading-dialog')} role="dialog" aria-modal="true" aria-label={'dueDate' in detail?'实验安排详情':'实验指导'} onClick={e=>e.stopPropagation()}>
  <ExperimentGuideHeading title={detail.title} eyebrow={teacher&&'dueDate' in detail?'实验安排 · 查看安排':undefined} closeLabel="关闭" context={'dueDate' in detail?courseName(detail.courseId)+" · 截止 "+detail.dueDate:undefined} onClose={()=>setDetail(null)}/>
  <div className="experiment-guide-scroll">
   <ExperimentGuideContent detail={detail} assignment={teacher&&'dueDate' in detail} summary={teacher&&'dueDate' in detail?<ExperimentAssignmentSummary assignment={detail} course={courseName(detail.courseId)}/>:undefined}
    progress={teacher&&'dueDate' in detail?<ExperimentAssignmentProgress store={store} user={user} assignmentId={detail.id}
     participants={allRuns.filter(r=>r.assignmentId===detail.id).map(r=>({id:r.id,name:userName(r.studentId),photo:store.users.find(u=>u.id===r.studentId)?.profilePhoto,status:r.status,canReview:r.status==='待验收'&&detail.teacherId===user.id}))}
     teacherReward={detail.teacherRewardPoints?{points:detail.teacherRewardPoints,paid:!!store.personal[detail.teacherId]?.ledger.some(l=>l.grantId==='exp-teacher-reward:'+detail.id)}:undefined}
     onOpen={id=>{setDetail(null);openRun(id)}}
     onReview={openReview}/>:undefined}
    history={'dueDate' in detail&&!!detail.deadlineHistory?.length?<details className="experiment-assignment-history"><summary>截止日期调整记录</summary>{detail.deadlineHistory.map((h,i)=><p key={i}>{h.from} → {h.to} · {userName(h.actorId)} · {displayDate(h.time)}</p>)}</details>:undefined}/>
  </div>
  <div className="modal-actions experiment-guide-actions">
      {teacher&&'dueDate' in detail&&detail.teacherId===user.id&&!experimentRosterIssue(store,user,detail.id)&&<button type="button" onClick={()=>setRosterId(detail.id)}>调整参与名单</button>}
   {teacher&&'dueDate' in detail&&pendingExperimentDeadline(store,user,detail.id)>0&&<button type="button" onClick={()=>setDeadlineId(detail.id)}>调整截止日期</button>}
   {guideRun?.status==='待开始'&&!runIssue(guideRun)&&<button type="button" className="primary" onClick={async()=>{if(await startExperiment(guideRun))setDetail(null)}}>开始实验</button>}
  </div>
 </div>
</div>}{activityProject&&<ExperimentProjectActivity store={base.school?store:base} user={user} project={activityProject} onClose={()=>setActivityProject(null)} onReview={id=>{setActivityProject(null);setFinalRunId(id)}}/>}{finalRunId&&loaded&&<ExperimentFinalReviewDialog key={finalRunId} store={store} user={user} id={finalRunId} onClose={()=>setFinalRunId(null)} onSave={async next=>{if(await commit(next,store.school?'平台终验已保存，奖励以积分流水为准。':'平台终验已保存，符合条件的奖励已结算'))setFinalRunId(null)}}/>}{rosterId&&loaded&&<ExperimentRosterDialog key={rosterId} store={store} user={user} id={rosterId} onClose={()=>setRosterId(null)} onSave={async (next,original)=>{if(await commit(next,'参与名单已更新',original)){setDetail(next.experimentAssignments?.find(a=>a.id===rosterId)||null);setRosterId(null)}}}/>}{deadlineId&&loaded&&<ExperimentDeadlineDialog key={deadlineId} store={store} user={user} id={deadlineId} onDirtyChange={setDeadlineDirty} onClose={()=>setDeadlineId(null)} onSave={async next=>{if(await commit(next,'实验截止日期已更新')){setDetail(next.experimentAssignments?.find(a=>a.id===deadlineId)||null);setDeadlineId(null)}}}/>}
 {templateDraft&&<ExperimentEditor draft={templateDraft} onChange={setTemplateDraft} teacher={teacher}
 courses={data.courses.map(c=>({id:c.id,label:courseDisplayLabel(store,c)}))} rewardValid={rewardValid} official={admin} versions={admin?managedCatalog.find(t=>t.id===templateDraft.id)?.versions:undefined} claimUsed={templateDraft.id?experimentClaimInfo(store,{...templateDraft,id:templateDraft.id},user.id).used:0} openClaimUsed={templateDraft.id?openExperimentClaimInfo(store,{...templateDraft,id:templateDraft.id},user.id).used:0}
 dialogRef={templateDialogRef} onClose={closeTemplate}
 onSave={async status=>{const input=status?{...templateDraft,lifecycle:status,enabled:status==='已发布'}:templateDraft;if(await commit(saveExperimentTemplate(store,user,input),status==='已发布'?'项目已发布':status==='草稿'?'草稿已保存':'项目已保存',store,templateTarget.current))setTemplateDraft(null)}}
 onDelete={admin&&templateDraft.id&&templateDraft.lifecycle==='草稿'?async()=>{if(window.confirm('确定删除这份未发布草稿？删除后无法恢复。')&&await commit(deleteOfficialExperimentDraft(store,user,templateDraft.id!),'草稿已删除'))setTemplateDraft(null)}:undefined}
 onArchive={(teacher||admin)&&templateDraft.id&&(!admin||templateDraft.lifecycle==='已下架')?async()=>{
  if(!window.confirm('归档后，该项目不再出现在可安排项目中；已经分配的学生实验及历史成果保持不变。确定归档？'))return;
  if(await commit(archiveExperimentTemplate(store,user,templateDraft.id!), '实验项目已归档，历史安排不受影响'))setTemplateDraft(null);
 }:undefined}/>}{arrange&&teacher&&(!read.partial||result)&&<ExperimentArrangeDialog pager={<ExperimentPager page={result} change={setProjectPage}/>} dialogRef={arrangeRef} value={arrange} minDate={localDay()}
 courses={courseOptions.map(c=>({id:String(c.id),label:arrangeCourseLabel(c)}))}
 projects={eligibleTemplates.map(t=>{const claim=experimentClaimInfo(store,t,user.id);return {id:t.id,label:t.title+(claim.claimed?' · 已领取':claim.full?' · 名额已满':''),disabled:claim.official&&(claim.claimed||claim.full)}})}
 groups={classOptions} source={pagedCandidates?{store,user}:undefined} selecting={selection.loading} studentLimit={chosenTemplate?.studentsPerTeacher}
 onCourse={courseId=>{if(arrange.studentIds.length&&!window.confirm('切换课程会清空已选学生，确定切换？'))return;const keep=templatesFor(store,user,courseId?Number(courseId):undefined).some(t=>t.id===arrange.templateId&&t.enabled&&(!!t.ownerId||t.courseId!==undefined||t.teacherOnly)&&(!!courseId||t.courseId===undefined));setArrange({...arrange,courseId,templateId:keep?arrange.templateId:'',classIds:[],studentIds:[]})}}
 onProject={templateId=>{if(arrange.studentIds.length&&!window.confirm('切换项目会清空已选学生，确定切换？'))return;setArrange({...arrange,templateId,studentIds:[]})}}
 onDate={dueDate=>setArrange({...arrange,dueDate})} onStudents={studentIds=>setArrange({...arrange,studentIds})}
 onClasses={classIds=>{
  if(classIds.length>arrange.classIds.length){setArrange({...arrange,classIds});return}
  const kept=new Set(classOptions.filter(g=>classIds.includes(g.id)).flatMap(g=>g.students.map(u=>u.id)));
  setArrange({...arrange,classIds,studentIds:arrange.studentIds.filter(id=>kept.has(id))});
 }}
 reward={chosenTemplate&&(chosenTemplate.rewardPoints||chosenTemplate.teacherRewardPoints)?{student:chosenTemplate.rewardPoints||0,teacher:chosenTemplate.teacherRewardPoints||0,platform:!chosenTemplate.ownerId&&chosenTemplate.courseId===undefined,available:rewardAvailable}:undefined}
 issue={publishRewardIssue||scheduleIssue} canPublish={loaded&&!selection.loading&&!!chosenTemplate&&!!arrange.templateId&&!!arrange.studentIds.length&&!!arrange.dueDate&&arrange.dueDate>=localDay()&&!publishRewardIssue&&!scheduleIssue}
 onClose={closeArrange} onPublish={async()=>{if(await commit(assignMultiExperiment(selectedStore,user,arrange.courseId?Number(arrange.courseId):undefined,arrange.templateId,arrange.dueDate,arrange.classIds,arrange.studentIds),'实验已安排',selectedStore))setArrange(null)}}/>}
 {currentRun&&currentAssignment&&<div className="overlay" onClick={closeRun}><div ref={runRef} className="modal experiment-modal experiment-dialog experiment-reading-dialog experiment-run-dialog" role="dialog" aria-modal="true" aria-label="实验详情" onClick={e=>e.stopPropagation()}><ExperimentDialogHeader closeLabel="关闭实验详情" title={currentAssignment.title} subtitle={courseName(currentRun.courseId)+" · "+(student?studentState(currentRun):currentRun.status)} onClose={closeRun}/><ExperimentRunReading detail={currentAssignment} dueDate={currentAssignment.dueDate} demo={currentAssignment.demo} issue={student&&['待开始','进行中','需补充'].includes(currentRun.status)?runIssue(currentRun).replace('开课后可提交','开课后可开始实验'):undefined} records={<section className="experiment-run-records">{!!currentAssignment.rewardPoints&&<><h3>完成奖励</h3>{student&&experimentRewardReceipt(store,currentRun)?<><p>已到账 {experimentRewardReceipt(store,currentRun)!.amount} 积分 · {displayDate(new Date(experimentRewardReceipt(store,currentRun)!.time).toISOString())}</p>{onWallet&&<button onClick={()=>{setRunDetail(null);onWallet()}}>查看积分流水</button>}</>:<p>{currentAssignment.rewardPoints} 积分 · {currentRun.status==='已验收'?'暂无到账记录，请联系授课教师核对':'平台终验通过后发放一次'}</p>}</>}<h3>成果记录</h3>{student&&(readExperimentDraft(localStorage,user.id,currentRun)||currentRun.draftResult!==undefined)&&<p className="muted">有未提交的实验草稿，仅本人可见。</p>}<p>{currentRun.result||(currentRun.attachments?.length?'已提交附件':'尚未提交')}</p><ExperimentAttachmentList store={store} user={user} runId={currentRun.id} attachments={currentRun.attachments}/>{currentRun.evidence?.map(e=><details key={e.id}><summary>{e.title} · {e.kind}</summary><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{e.content}</p></details>)}<h3>{currentRun.reviews?.at(-1)?.stage==='platform'?'平台终验意见':currentRun.status==='待验收'&&currentRun.feedback?'上次验收意见':'教师初验意见'}</h3><p>{currentRun.feedback||'尚未验收'}</p>{((currentRun.submissions?.length||0)>1||(currentRun.reviews?.length||0)>1)&&<details><summary>历史提交与验收记录</summary>{currentRun.submissions?.map((sub,i)=><div key={i}><h4>第 {i+1} 次提交 · {displayDate(sub.submittedAt)}</h4><p style={{whiteSpace:'pre-wrap'}}>{sub.result}</p><ExperimentAttachmentList store={store} user={user} runId={currentRun.id} attachments={sub.attachments}/>{sub.evidence?.map(e=><details key={e.id}><summary>{e.title}</summary><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{e.content}</p></details>)}{currentRun.reviews?.filter(v=>v.submissionAt===sub.submittedAt).map(v=><p key={v.reviewedAt}>{v.stage==='platform'?'平台终验':v.stage==='teacher'?'教师初验':'历史验收'}{v.passed?'通过':'要求修改'}：{v.feedback}</p>)}</div>)}</details>}<p className="muted">开始：{displayDate(currentRun.startedAt)} · 提交：{displayDate(currentRun.submittedAt)} · 验收：{displayDate(currentRun.reviewedAt)}</p></section>} practice={student&&['E15','E20'].includes(currentAssignment.templateId)&&['进行中','需补充'].includes(currentRun.status)?<>{student&&currentAssignment.templateId==='E15'&&['进行中','需补充'].includes(currentRun.status)&&<MemoryExperiment store={store} user={user} onEvidence={result=>{openSubmission(currentRun,result)}}/>}{student&&currentAssignment.templateId==='E20'&&['进行中','需补充'].includes(currentRun.status)&&<CommerceExperiment onEvidence={result=>openSubmission(currentRun,result)}/>}</>:undefined} questions={currentRun.questions?.length?<div className="experiment-detail-block"><h3>历史答疑</h3>{currentRun.questions.map(q=><div key={q.id} className="field"><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{q.question}</p><small className="muted">{displayDate(q.askedAt)} · {q.answer?'已回复':'待回复'}</small>{q.answer?<p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>教师回复：{q.answer}</p>:teacher&&(reply?.id===q.id?<><textarea aria-label="教师答复" maxLength={2000} value={reply.answer} onChange={e=>setReply({...reply,answer:e.target.value})}/><div className="actions"><button onClick={cancelReply}>取消</button><button className="primary" disabled={!reply.answer.trim()} onClick={async()=>{if(await commit(answerExperimentQuestion(store,user,currentRun.id,q.id,reply.answer),'答复已发送'))setReply(null)}}>发送答复</button></div></>:<button onClick={()=>beginReply(q.id)}>回复问题</button>)}</div>)}</div>:undefined}/><div className="modal-actions experiment-dialog-actions"><button onClick={closeRun}>关闭</button>{teacher&&currentRun.status==='待验收'&&<button className="primary" onClick={()=>openReview(currentRun.id)}>教师初验</button>}{student&&currentRun.status==='待开始'&&<button className="primary" disabled={!!runIssue(currentRun)} onClick={async()=>{if(await startExperiment(currentRun))setRunDetail(null)}}>开始实验</button>}{student&&['进行中','需补充'].includes(currentRun.status)&&!runIssue(currentRun)&&<>{onOperate&&workspace&&(workspace!=='AI学习工作台'||currentRun.courseId!==undefined)&&<button onClick={()=>leaveRunForOperation(currentAssignment,currentRun)}>{workspaceLabel}</button>}<button className="primary" onClick={()=>openSubmission(currentRun)}>{currentRun.status==='需补充'?'修改并提交':'提交审核'}</button></>}</div></div></div>}
 {submission&&student&&activeSubmission&&submissionAssignment&&<div className="overlay" onClick={closeSubmission}>
  <div ref={submissionRef} className="modal experiment-modal experiment-dialog" role="dialog" aria-modal="true" aria-label="提交实验成果" onClick={e=>e.stopPropagation()}>
   <ExperimentDialogHeader title="提交实验成果" subtitle={submissionAssignment.title+" · "+courseName(submissionAssignment.courseId)} onClose={closeSubmission}/>
   <ExperimentSubmissionFields value={submission} acceptance={submissionAssignment.acceptance} feedback={activeSubmission.feedback} options={evidenceOptions} onChange={patch=>setSubmission({...submission,...patch})}/>
   <div className="modal-actions experiment-dialog-actions"><button onClick={closeSubmission}>返回详情</button><button disabled={uploading||!submissionChanged} title="在本机保存文字和关联产物，新增附件不会写入草稿" onClick={saveDraft}>保存草稿</button><button className="primary" disabled={uploading||(!submission.result.trim()&&!submission.files.length&&!submission.retained.length)} onClick={()=>void submitResults()}>{uploading?'正在保存…':'提交审核'}</button></div>
  </div>
 </div>}
 {review&&teacher&&reviewRun&&reviewAssignment&&<ExperimentTeacherReview key={reviewRun.id} store={store} user={user} setStore={setStore}
  run={reviewRun} assignment={reviewAssignment} passed={review.passed} feedback={review.feedback}
  onChange={patch=>setReview({...review,...patch})} onClose={closeReview}
  onSaved={()=>{notify(review.passed?'初验通过，已提交平台终验':'初验意见已退回学生');setReview(null)}}/>}

 </div>
}
