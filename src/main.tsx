import type {ClassStudyDays} from './class-study-analysis';
import {marketKeyForAgent} from './market-conversations';
import {guestPartial} from './visitor-store';
import {DirectoryManager} from './directory-manager';
import {DirectoryGate,pageDirectoryMode} from './directory-browser';
import {directoryState} from './directory-state';
import {KnowledgeGraphButton} from './knowledge-graph-button';
import {courseIds} from './identity';
import {CourseAvatarBadge} from './course-avatar-badge';
import {setCourseAvatarLinks,activeCourseAvatar} from './course-avatar-link';
import {StudentSourceList} from './student-source-list';
import {Bell,LogOut,Menu,X} from 'lucide-react';
import {ModelTestResponse} from './model-test-response';
import {editableHtmlToMarkdown} from './editable-markdown';
import {ProfilePhoto} from './profile-photo-field';
import {VoiceLibraryPanel} from './voice-library';
import {SettlementWorkbench} from './settlement-workbench';
import {hydrateSkillAssets} from './skill-asset-storage';
import {backupBlob,missingChatFiles,restoreBackupFile,recoverAbandonedImports} from './project-archive';
import {VoiceManagement} from './voice-management';
import {SandboxAdmin} from './sandbox-admin';
import {Operations} from './operations';
import {useBackupPlan} from './operations-tools';
import {Studio} from './Studio';
import {courseDisplayLabel} from './course-display';
import {clearProviderKeys} from './provider-catalog';
import {notificationVersions,notificationReadsFor,markNotificationRead,markNotificationsRead,unreadNotificationCount} from './notification-read';
import {withdrawNotice,noticeClassIds} from './identity';
import {CourseTestResetPanel} from './course-test-reset-panel';
import {ExternalPortal} from './open-platform-panel';
import {OpenConsole} from './open-console';
import {pages as openPages} from './open-sandbox';
import {currentAcademicYear} from './course-form-fields';
import {CourseEditorFields} from './course-editor-fields';
import {canManageAdminPage,canManageGroup,accountRoleEnabled} from './admin-roles';
import {platformAgentsFor} from './platform-agents';
import {AdminAccounts} from './admin-accounts-ui';
import {PlatformBrandPanel} from './platform-brand-panel';
import {RuntimeConfigPanel} from './runtime-config-panel';
import {applyRuntimeSettings} from './runtime-settings';
import {getPlatformBrand} from './platform-brand';
import {PlatformBrandMark,brandName} from './platform-brand-mark';
import './admin-accounts.css';
import {useSchoolAnnouncements} from './school-announcements';
import {SchoolLanguage} from './school-language';
import {LanguageSwitch} from './language-switch';
import {useLanguage,translate,applyDefaultLanguage} from './i18n';
import {PersonalSettings} from './personal-settings';
import {HomeIcon,HomePanelHeading,HomeWelcome} from './home-dashboard-ui';
import {StudentTaskPanel,StudentNoticePanel} from './student-dashboard-panels';
import {useProductPage} from './product-pages';
import {selectProductWindow} from './local-persistence';
import {MarketDirectory} from './market-directory';
import {recordMarketplaceEntry} from './product-attribution';
import {SharedServicePage} from './shared-service-page';
import {marketEntries,marketSessions} from './market-conversations';
import {ResourceProductManagement} from './resource-product-management';
import {OfficialKnowledgePanel} from './official-knowledge-panel';
import {courseServiceEntry} from './market-conversations';
import {updateCourseInformation,saveCourseTeachingPlans,unlinkCourseTeachingPlan,addCourseForClasses} from './identity';
import {coursePhase,validTeachingDates,submissionIssue,canPublishCourseWork,actionableWork,experimentSubmissionIssue} from './course-lifecycle';
import {setCourseTeachingStatus,snoozeCourseReminder,setCourseReminderMuted,cancelCoursePlan,restoreCoursePlan} from './identity';
import {TeacherCourseManagement} from './teacher-course-management';
import {deleteCourse} from './course-deletion';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {TeachingCockpit} from './teaching-cockpit';
import {ConversationHome} from './conversation-home';
import {clearConversationDrafts} from './conversation-drafts';
import {CreditWorkspace} from './credit-workspace';
import {CreditAccounts} from './credit-accounts';
import {PaymentAdmin} from './payment-ui';
import {shareAccess} from './personal-avatar';


import {loginProjection,openLocalProject,selectProjectAccount,saveProject,replacementBaseline,replaceProject,isCurrentStore,watchProject} from './local-persistence';
import {StoreConflict} from './learning-database';
import {portableProject} from './local-persistence';
import {useArtifactBody} from './artifact-reader';
import {ArtifactReadStatus} from './studio-run-history';
import {runScheduledAwards} from './points-scheduler';
import {useAccountBalance,reconcileAccountBalance,creditsChanged,remoteAccountCredits} from './account-credits-client';
import {ReconciliationPanel} from './credit-governance-panel';
import {SafetyPanel} from './safety-panel';
import {StudentAIControls,StudentAICitations,openStudentCitation} from './student-ai-ui';

import type {CourseAIConfig} from './course-ai-gateway';
import {ChatStreamPreview,useChatPreview} from './chat-stream-preview';
import {studentAICandidates,studentAIMessages,isStudentAnswerFollowUp,isStudentComprehensiveReview,isStudentTeacherQuizReview,courseAvatarSkillInstructions,commitStudentAIAnswer,commitCourseAvatarPreviewUsage} from './student-ai-qa';
import {homeworkQuestionContext} from './student-ai-qa';
import {requestStudentAI,studentModelReady,loadStudentAIConfig,selectedStudentModel} from './student-ai-client';
import {focusReviews} from './focus-review';
import type {FocusReview} from './focus-review';
import {FocusReviewPanel} from './focus-review-panel';
import {resolveModelRoute} from './model-routing';
import {teachingContext,teachingImageTopicMatches,teachingCoverageContext,teachingQuote,commitCourseImageTurn} from './teaching-intelligence';
import {modelPointRates} from './model-point-pricing';
import {contentBlocked} from './content-safety';
import {ModelRoutingPanel} from './model-routing-panel';
import {ModelManagement,GrsaiExportPanel} from './model-management';
import {ProviderConcurrencySettings} from './provider-concurrency-settings';


import {FeedbackPanel} from './feedback-panel';
import {sidebarFor} from './navigation';
import {TeacherTeachingWorkspace} from './teacher-teaching-workspace';
import {AvatarProductPicker} from './avatar-product-picker';
import {Component,useState,useEffect,useLayoutEffect,useRef} from 'react';
import {marketEnabled,marketRoute} from './service-market-route';
import {marketWorkspace} from './market-workspace-data';
import {avatarKey as publicationAvatarKey} from './upstream-publication';
import {useMarketCatalog} from './market-catalog';
import {mode as workspaceMode} from './teaching-mode';
import {schoolSession,schoolLoginNotice} from './school-session';
import {useSchoolQARequests} from './school-qa-requests';
import {useSchoolStudy} from './school-study';
import {saveSchoolPlans,saveSchoolReminder} from './school-editions';
import {useSchoolMaterials,refreshEditions} from './school-materials';
import {loadWorkspace,schoolProjection,watchWorkspace} from './school-workspace';
import type {ErrorInfo,ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import './style.css';
import './design-system.css';
import './student-home.css';
import './student-courses.css';
import {StudentCourses} from './student-courses';
import {TeacherCourseFiles,CourseDocumentPreview} from './course-document-ui';
import {searchCourseFiles} from './course-assistant-retrieval';
import {loadCourseFile} from './course-files';
import {matchDocumentSections} from './course-file-meta';
import {ChatImageGeneration} from './chat-image-generation';
import {AttachmentView,removeChatAttachment} from './chat-attachments';
import {marketMediaIntent,marketMediaInput} from './market-media';
import {resolvePublishedCourseQA,learningModes,defaultSceneGuidance} from './identity';

import {ServicePanel,AnnouncementsPanel} from './service-linkage-ui';
import {announcementsFor} from './service-linkage';
import {NotificationDialog} from './notification-dialog';
import {TeachingNoticeEditor} from './teaching-notice-editor';
import {persistEditorStore,persistResourceEdit} from './local-persistence';
import {hasActiveModelOperations,takeInterruptedModelOperations} from './model-operation-journal';
import {recordLocalVoiceCharge} from './local-voice-credit';
import './training-commerce.css';
import {loginHref,workspaceHref,avatarHref,visitorHref,type AppRoute} from './app-routes';
import {useAppRoute,currentRoute,currentNavigationState,navigateTo,onTraversal} from './browser-navigation';
import {navigation,roles,firstPage,getPage,getGroup,canonicalPage} from './navigation';
import type {Role} from './navigation';
import {STORE_KEY,SESSION_KEY,activeUser,canPage,isFull,classesFor,studentsFor,scopedState,updateScoped,addCourse,publishAssignment,grantPoints,publishNotice,registerStudent,emptyPersonal,studentGrade,studyInterventionsFor,visibleCourseChats,recordCourseChat} from './identity';
import type {Store,User,Course,Work,Avatar,State,LearningMode} from './identity';
import {Login,IdentityPanel} from './identity-ui';
import type {OrganizationView} from './organization-manager';
import {CourseQAPanel} from './course-qa';
import {CourseQARequestButton} from './course-qa-request-ui';
import {StudyFeedback} from './study-feedback';
import {TeacherStudyAnalysis} from './teacher-study-analysis';
import {reviewRows,saveReviewProgress} from './study-review';
import type {ReviewRow} from './study-review';
import {studentLearningSummary} from './study-evidence';
import {TeacherQuiz,StudentQuiz} from './quiz-panel';
import {useSchoolAssets,applyCourseDiscussionNote} from './school-private';
import {actorKey as studyActorKey} from './remote-teaching/client';
import {stopCourseObservation} from './school-course-pending';
import {publishedAnswer,schoolStudyTurn,useSchoolAnswers} from './school-course-chat';
import {readCourseDiscussionNote,saveCourseDiscussionNote,type CourseDiscussionNoteView} from './school-course-note';
import {checkExamSelection,examKey,useSchoolPractice} from './school-practice';
import {quizType,teacherQuestions,studentQuestions,quizAssignmentEnabled} from './course-quiz';
import {AssignmentDeadlineDialog} from './assignment-deadline-dialog';
import {pendingAssignmentGroup} from './assignment-deadline';
import {AssignmentList} from './assignment-list';
import {AssignmentQuestions,AssignmentDetail} from './assignment-detail';
import {assignmentItems,submitAssignmentItems,gradeAssignmentItems,validItemAnswer,assignmentCourseKey,assignmentReferenceIssue} from './assignment-items';
import {assignmentAction,assignmentBatch,commitSchoolAssignment,readSchoolWork,refreshedWorks,schoolAssignmentBank} from './school-assignments';
import {TeachingError,errorMessage} from './remote-teaching/client';
import {readAnswerDraft,writeAnswerDraft,removeAnswerDraft} from './assignment-drafts';
import type {AssignmentQuestionInput} from './assignment-items';
import './assignment-detail.css';
import {useExperimentPage} from './experiment-reader';
import {ExperimentPanel} from './experiment-panel';
import {useSchoolRooms} from './school-conversations';
import {ClassGroupPanel} from './class-group-panel';
import {LearningNotePanel} from './learning-note-panel';
import {LearningArtifactPanel} from './learning-artifact-panel';
import {studioReviewText} from './studio-outline';
import {StudioWorkbench,StudioTaskRunner,StudioArtifactView} from './studio-workbench';
import './workbench.css';
import {StudentWorkbenchHeading,StudentWorkbenchIcon} from './student-workbench-ui';
import {StudentFreeConversation} from './student-free-conversation';
import {sceneFor} from './learning-scenes';
import type {SceneAction} from './learning-scenes';
import {KnowledgePanel} from './knowledge-panel';
import {RemoteMemory} from './remote-memory';
import {remoteMemory} from './memory-client';
import {MemoryPanel} from './memory-panel';
import {InteractionMemoryPanel} from './interaction-memory-panel';
import {SandboxPanel} from './execution-panel';
import {MemoryGovernance} from './memory-governance';
import {readCourseKnowledge,finishCourseKnowledge} from './course-knowledge-reader';
import {requireCurrentResourceRead} from './resource-reader';
import {avatarMemoryEnabled,ensureMemorySession,memorySession,finishMemorySession,captureCurrentSessionMemory} from './avatar-memory';
import {recallInteractionMemory} from './interaction-memory';
import './memory-panel.css';
import {StudentSkillsPanel} from './student-skills-panel';
import {McpManagementPanel} from './platform-capabilities-panel';
import {TrainingCommerce} from './training-commerce-panel';
import {MarketConversation,VisitorWorkspace} from './market-workspace';
import {StaffMarketWorkspace} from './staff-market-workspace';
import {CourseServiceDialog} from './course-service-dialog';
import {StudentWallet} from './student-wallet-panel';
import {ScopedLedgerPage} from './history-list';
import {TeacherCourseCreditPanel} from './teacher-course-credit-panel';
import {spendablePoints} from './wallet-allocation';
import {TrainingGovernance,TrainingStatistics} from './training-market';
import {saveArtifact,artifactsFor} from './learning-artifacts';
import {notesFor,saveCourseChatNote,saveAgentChatNote,teacherPublishedNotesForStudent,learningNoteScene} from './learning-notes';
import {quizSummary,visibleQuizAttempts,quizAttemptAnswer,quizAttemptExpectedAnswer} from './course-quiz';
import {experimentRunsFor,experimentAssignmentsFor,experimentWorkspace} from './experiments';
import {listedMaterials,materialSections,materialLocation,relocateMaterial} from './course-materials';
import {parsePublic,publicHash,publicProfile} from './consultation';
import {PublicAvatarPage,LeadWorkspace} from './consultation-ui';
import type {BusinessTarget} from './business-overview-panel';
import {PersonalAvatarList,PersonalAvatarConfig} from './personal-avatar-ui';
import {testAvatar,recordAvatarKnowledgeHits,canUsePrivateAvatarContext} from './personal-avatar';
import type {DiscoverAgent,AgentGroup} from './agent-directory';
import {directoryFor,filterTreeDirectory,createAgentGroup,courseAgentId,resourceKindByPage} from './agent-directory';
import {categoryTree,selectedTrail} from './agent-category-tree';
import {AgentPicker,DirectoryFilters,AgentAvatar} from './agent-directory-ui';
import {DiscussionRooms} from './discussion-room-ui';
import {CommunityPanel} from './community-panel';

import {roomsFor,createRoom,sendRoomMessage,homeRoomFor} from './discussion-rooms';
import './agent-directory.css';
import './workspace-layout.css';
import './page-intro.css';
import './visitor-finance.css';
const presetPlatformAgents:DiscoverAgent[]=[
{id:'finance',name:'金融知识研习助手',category:'专业学习',intro:'辅助理解金融学基础概念，梳理课程重点及案例。',tags:['金融','案例分析'],glyph:'金',tone:'teal'},
{id:'prompt',name:'提示词工程导师',category:'工程实训',intro:'帮助设计、测试及优化提示词，学习结构化输出方法。',tags:['提示词','智能体'],glyph:'研',tone:'violet'},
{id:'code',name:'Python 实训伙伴',category:'工程实训',intro:'围绕编程练习进行代码讲解、思路分析与调试建议。',tags:['Python','编程'],glyph:'码',tone:'orange'},
{id:'study',name:'学习规划助手',category:'学习工具',intro:'整理学习目标、复习计划和知识点清单。',tags:['学习计划','知识整理'],glyph:'习',tone:'blue'},
{id:'writing',name:'学术写作伙伴',category:'学习工具',intro:'辅助梳理论文结构和写作思路，强调自主核验及学术规范。',tags:['写作','研究'],glyph:'文',tone:'teal'}];

const formal=workspaceMode!=='demo';
let schoolError='';
const modes=learningModes;

function readSession(){if(formal)return null;try{return sessionStorage.getItem(SESSION_KEY)}catch{return null}}
const AVATAR_LOGIN_RETURN='avatar-login-return';
let boot:Awaited<ReturnType<typeof openLocalProject>>|undefined;
function IndexedReview(props:Parameters<typeof StudioArtifactView>[0]){
 const body=useArtifactBody(props.store,props.user,props.item);
 return body.item?<StudioArtifactView {...props} item={body.item}/>:<ArtifactReadStatus {...body}/>;
}
function PersistentApp(){
 const blocked=useRef<'invalid'|'unavailable'|'write'|'conflict'|null>(boot?.issue??null);
 const [store,setStore]=useState<Store>(()=>boot!.store);
 const [generation,reset]=useState(0);
 useLayoutEffect(()=>{
  if(!formal)return;
  if(!store.school){
   if(!schoolError)return;
   // A dropped initial read has no watcher yet. Retry only this document's
   // school session, never a local account or an explicitly signed-out tab.
   let pending:AbortController|undefined;
   const retry=async()=>{
    pending?.abort();
    const controller=pending=new AbortController();
    try{
     const next=await loadWorkspace(controller.signal);
     if(controller.signal.aborted)return;
     schoolError='';
     setStore(next);reset(n=>n+1);
    }catch{/* keep the original failure and allow another online event */}
   };
   window.addEventListener('online',retry);
   return ()=>{pending?.abort();window.removeEventListener('online',retry)};
  }
  return watchWorkspace(store.school,(next,changed)=>{
   if(changed){
    clearConversationDrafts();clearProviderKeys();setStore(next);reset(n=>n+1);
   }else setStore(previous=>{
    if(!previous.school)return previous;
    const settings=next.workspaceRevision!==undefined&&next.workspaceRevision>(previous.workspaceRevision??-1)?
      {models:next.models,modelRouting:next.modelRouting,runtimeConfig:next.runtimeConfig,workspaceRevision:next.workspaceRevision}:{};
    return {...refreshEditions(previous,next),...settings,works:refreshedWorks(previous.works,next.works)};
   });
  });
 },[generation,!!store.school]);
 const [preview,setPreview]=useState(()=>boot?.loginOnly?boot:undefined);
 const activated=useRef(false);
 useLayoutEffect(()=>{boot=undefined},[]);
 useEffect(()=>{
  if(!import.meta.env.DEV)return;
  const charge=(event:Event)=>{
   const d=(event as CustomEvent<{accountId:string;requestId:string;points:number}>).detail;
   if(!d||readSession()!==d.accountId)return;
   setStore(current=>recordLocalVoiceCharge(current,d.accountId,d.requestId,d.points));
  };
  window.addEventListener('local-demo-voice-charge',charge);return()=>window.removeEventListener('local-demo-voice-charge',charge);
 },[]);
 useEffect(()=>{applyRuntimeSettings(store.runtimeConfig)},[store.runtimeConfig]);
 const uiLanguage=useLanguage();
 useEffect(()=>{
  const brand=getPlatformBrand(store);
  document.title=(uiLanguage==='en'?brand.nameEn:brand.nameZh)+(uiLanguage==='en'?' · AI Teaching & Practice':' · AI 教学实训平台');
  const icon=document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if(icon){
   if(!icon.dataset.defaultHref)icon.dataset.defaultHref=icon.href;
   icon.href=brand.logo||icon.dataset.defaultHref;
   icon.type=brand.logo?(brand.logo.match(/^data:([^;]+)/)?.[1]||'image/png'):'image/svg+xml';
  }
 },[store.platformBrand,uiLanguage]);
 useEffect(()=>{if(!store.school)applyDefaultLanguage(getPlatformBrand(store).defaultLanguage)},[!!store.school,store.platformBrand?.defaultLanguage]);
 const [issue,setIssue]=useState(blocked.current);
 const [recovery,setRecovery]=useState(0);
 const allowUnload=useRef(false),restoreInput=useRef<HTMLInputElement>(null);const [restoreError,setRestoreError]=useState('');
 const mark=(value:typeof blocked.current)=>{blocked.current=value;setIssue(value)};
 const automationStore=useRef(store);automationStore.current=store;
 useEffect(()=>{
  if(formal||remoteAccountCredits)return;
  let stopped=false;
  async function check(){
   if(stopped)return;
   const current=automationStore.current,actorId=current.creditAutomationActorId;
   if(!actorId||!current.creditAutomationRule?.enabled||current.creditAutomationRemote?.enabled||blocked.current)return;
   await runScheduledAwards(current,next=>{automationStore.current=next;setStore(next)},()=>stopped||!!blocked.current);
  }
  const first=window.setTimeout(()=>void check().catch(()=>{}),1500);
  const timer=window.setInterval(()=>void check().catch(()=>{}),60000);
  return()=>{stopped=true;window.clearTimeout(first);window.clearInterval(timer)};
 },[]);
 // Publish committed state and enqueue durable deltas together. Studio awaits
 // their transaction before dispatch. Unrelated renders never serialize it.
 async function activate(id?:string){
  if(!preview)return store;
  // A stale async credential check can finish after a storage event has
  // mounted a newer project. Each preview may activate exactly once.
  if(activated.current)return;
  activated.current=true;
  let snapshot:Awaited<ReturnType<typeof openLocalProject>>;
  try{snapshot=await openWithAssets(id)}catch(e){showAssetFailure(e);return}
  // A login decision made against an older roster must be reconfirmed.
  setPreview(undefined);setStore(snapshot.store);mark(snapshot.issue);
  if(snapshot.issue||snapshot.raw!==preview.raw||!isCurrentStore(snapshot.store))return;
  return snapshot.store;
 }
 useLayoutEffect(()=>{
  if(formal)return;
  if(!preview)return watchProject(next=>{if(!blocked.current)flushSync(()=>setStore(next))},mark,hydrateSkillAssets);
  const changed=()=>{
   if(localStorage.getItem(STORE_KEY)!==preview.raw)void activate();
  };
  window.addEventListener('storage',changed);
  window.addEventListener('focus',changed);
  changed();
  return ()=>{window.removeEventListener('storage',changed);window.removeEventListener('focus',changed)};
 },[preview]);
 useLayoutEffect(()=>{
  if(formal||blocked.current||preview)return;
  try{saveProject(store,'screen')}catch(error){mark(error instanceof StoreConflict?'conflict':'write')}
 },[store,preview]);
 useEffect(()=>{if(!issue)return;const warn=(e:BeforeUnloadEvent)=>{if(allowUnload.current)return;e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[issue]);
 async function retry(){
  try{
   if(blocked.current==='unavailable'){location.reload();return}
   const before=await replacementBaseline();
   if((blocked.current==='invalid'||blocked.current==='conflict')&&!window.confirm('继续将用当前页面数据覆盖浏览器中的数据。请先备份需要保留的内容。确定覆盖？'))return;
   const restored=await replaceProject(before,await portableProject(store),blocked.current==='write');
   setStore(restored);
   // Restart only the runner. An unsent assignment or other open editor
   // must keep its draft when the storage warning clears.
   setRecovery(value=>value+1);mark(null);setRestoreError('');return;
  }catch(error){if(error instanceof StoreConflict){mark('conflict');return}}
  setRestoreError('保存失败，请检查浏览器存储空间。');
 }
 function commitStore(next:Store){
  if(formal)throw Error('此操作尚未接入学校服务，未保存。');
  if(blocked.current)throw Error('请先处理页面顶部的存储提示，再重试。');
  if(!isCurrentStore(store)){
   mark('conflict');throw Error('数据已在其他页面更新，请刷新后重新确认。');
  }
  persistEditorStore(next,store);
  setStore(next);
 }
 async function downloadBackup(stored=false){
  let file:Blob;
  try{file=await backupBlob(store,stored,n=>setRestoreError(missingChatFiles(n)))}
  catch(e){setRestoreError(e instanceof Error?e.message:'备份技能附件失败');return}
  const url=URL.createObjectURL(file);const a=document.createElement('a');a.href=url;a.download=stored?'digital-avatar-stored-backup.json':'digital-avatar-current-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 async function restoreBackup(file?:File){
  if(!file)return;setRestoreError('');
  try{
   if(!await restoreBackupFile(file,n=>window.confirm(missingChatFiles(n)+translate('恢复将覆盖浏览器中的项目数据。请先备份当前内容。确定恢复？'))))return;
   allowUnload.current=true;location.reload();
  }catch(e){setRestoreError(e instanceof Error?e.message:'恢复失败，请检查浏览器存储空间。')}
  finally{if(restoreInput.current)restoreInput.current.value=''}
 }
 // A signed-in learner can retry a failed save without exporting or
 // importing every account. Keep the signed-out disaster recovery path.
 const recoveryActor=readSession();
 const fullRecovery=!recoveryActor||store.users.some(u=>u.id===recoveryActor&&isFull(u));
 return <>{issue&&<aside role="alert" style={{position:'fixed',top:0,left:0,right:0,zIndex:100000,background:'#fff1c2',color:'#663900',padding:'12px 18px',boxShadow:'0 2px 8px #0003'}}>
 <strong>{issue==='invalid'?'浏览器中的项目数据无法读取。':issue==='conflict'?'其他标签页的数据发生变化，当前内容未保存。':'浏览器存储失败，当前修改尚未保存。'}</strong>{fullRecovery&&<> 请先备份，避免关闭页面。备份含账号数据，请妥善保管。{' '}
 {(issue==='invalid'||issue==='conflict')&&<><button onClick={()=>downloadBackup(true)}>备份浏览器中的数据</button>{' '}</>}<button onClick={()=>downloadBackup()}>备份当前内容</button>{' '}</>}<button onClick={retry}>{issue==='invalid'||issue==='conflict'?'确认后覆盖保存':'重试保存'}</button>{' '}
 {fullRecovery&&<><button onClick={()=>restoreInput.current?.click()}>从备份恢复</button><input ref={restoreInput} type="file" accept="application/json,.json" hidden onChange={e=>void restoreBackup(e.target.files?.[0])}/></>}{restoreError&&<p>{restoreError}</p>}
 </aside>}<App key={generation} activate={preview?activate:undefined} store={store} setStore={setStore} commitStore={commitStore} recovery={recovery}/></>;
}
type AppStoreProps={recovery:number;store:Store;setStore:React.Dispatch<React.SetStateAction<Store>>;commitStore:(next:Store)=>void};
function App({store,setStore,commitStore,recovery,activate}:AppStoreProps&{activate?:(id?:string)=>Promise<Store|undefined>}){
 const featuredAgents=platformAgentsFor(store,presetPlatformAgents);
 const [session,setSession]=useState<string|null>(()=>formal?store.school?.userId??null:readSession());
 const address=useAppRoute();
 const entry=address.login||address.workspace?.role||'学生端';
 const [error,setError]=useState(formal?schoolError||schoolLoginNotice(location.search):'');
 const market=marketRoute(location);
 const publicRoute=address.avatar;
 const expired=!!(market.expired||market.share&&!marketEnabled);
 const sharedService=expired?'':market.share?'unified:'+market.share.id+':'+market.share.version:address.service;
 const visitorRoute=address.visitor||market.enabled&&!market.share&&!market.expired;
 const [ticketPage,setTicketPage]=useState(1);
 useEffect(()=>setTicketPage(1),[publicRoute?.ownerId,publicRoute?.avatarId]);
 const ticketProducts=useProductPage(store,publicRoute?{kind:'public-avatar',owner:publicRoute.ownerId,avatarId:publicRoute.avatarId,page:ticketPage}:
  sharedService?{kind:'service',keys:[sharedService]}:undefined);
 const [ticketChat,setTicketChat]=useState(''),[ticketPicking,setTicketPicking]=useState(false);
 const sessionUser=activeUser(store,session);
 const user=sessionUser&&accountRoleEnabled(store,sessionUser)?sessionUser:undefined;
 const account=useAccountBalance(user&&['教师端','学生端'].includes(user.role)?user.id:'');
 useEffect(()=>{
  if(account?.balance===undefined||account.pending)return;
  const {id,balance}=account;
  // A nonzero legacy balance must not be silently erased when the server
  // has not yet been initialized. Keep it available for administrator review.
  setStore(current=>balance===0&&(current.personal[id]?.points||0)>0?current:reconcileAccountBalance(current,id,balance));
 },[account,setStore]);
 useBackupPlan(store,formal?undefined:user);
 useEffect(()=>{if(session&&!user){if(!formal)sessionStorage.removeItem(SESSION_KEY);setSession(null);setError('账号已停用或失效，请重新登录');navigateTo(loginHref(entry),true)}},[session,user,entry]);

 function resumeAvatarAfterLogin(){
  try{
   const hash=sessionStorage.getItem(AVATAR_LOGIN_RETURN);
   sessionStorage.removeItem(AVATAR_LOGIN_RETURN);
   const route=hash&&parsePublic(hash);
   if(route&&route.ticket){navigateTo(avatarHref(route.ownerId,route.avatarId,route.ticket),true);return true}
  }catch{}
  return false;
 }
 function chooseEntry(r:Role){setError('');if(entry!==r)navigateTo(loginHref(r),true)}
 const publicView=!!(visitorRoute||publicRoute||sharedService);
 useEffect(()=>{if(activate&&publicView)void activate()},[activate,publicView]);
 if(activate&&publicView)return null;
 async function signIn(id:string){
  if(formal)return;
  let project:Store|undefined;
  try{project=activate?await activate(id):await selectProjectAccount(id)}
  catch{setError('数据已在其他页面更新，请刷新后重新确认。');return}
  if(!project){setError('数据已在其他页面更新，请刷新后重新确认。');return}
  const u=activeUser(project,id);if(!u||u.role!==entry||!accountRoleEnabled(project,u)){setError('账号或角色已停用，或不属于当前登录入口');return}sessionStorage.setItem(SESSION_KEY,u.id);setSession(u.id);setError('');if(resumeAvatarAfterLogin())return;
  if(currentRoute().workspace?.role!==u.role)navigateTo(workspaceHref(u.role),true);
 }
 async function signUp(phone:string){
  if(formal)return;
  const project=activate?await activate():store;
  if(!project)return;
  const next=registerStudent(project,phone);const u=next.users.find(u=>u.phone===phone);if(next===project||!u){setError('号码无效或已存在');return}flushSync(()=>setStore(next));
  try{await selectProjectAccount(u.id)}catch{setError('数据已在其他页面更新，请刷新后重新确认。');return}
  sessionStorage.setItem(SESSION_KEY,u.id);setSession(u.id);if(resumeAvatarAfterLogin())return;
  if(currentRoute().workspace?.role!==u.role)navigateTo(workspaceHref(u.role),true);
 }
 async function signOut(){
  const r=user?.role||entry;
  if(formal){
   clearConversationDrafts();clearProviderKeys();setSession(null);
   setStore(schoolProjection());
   try{await schoolSession?.logout(false);setError('已退出登录')}
   catch{setError('退出请求未确认，请检查连接后重新登录。')}
   navigateTo(loginHref(r),true);return;
  }
  // A reload while a settlement or a migration lock is pending must not
  // restore the previous identity. Only storage cleanup waits for the lock.
  clearConversationDrafts();sessionStorage.removeItem(SESSION_KEY);sessionStorage.removeItem(AVATAR_LOGIN_RETURN);
  setSession(null);setError('已退出登录');navigateTo(loginHref(r),true);
  try{await selectProjectAccount(null)}catch{/* A failed save remains frozen for recovery. */}
 }
 if(expired||sharedService)return <SharedServicePage expired={expired} key={sharedService} store={store} setStore={setStore} platform={featuredAgents} serviceKey={sharedService??''} user={user}/>;
 if(visitorRoute)return <VisitorRouteBoundary><VisitorWorkspace store={store} setStore={setStore} platform={featuredAgents}/></VisitorRouteBoundary>;
 if(publicRoute){
  const route=publicRoute,visitorId=sessionStorage.getItem('digital-avatar-visitor')||'',visitor=store.visitorAccounts?.find(v=>v.id===visitorId&&v.status!=='停用');
  const staff=!!user&&['学生端','教师端'].includes(user.role)&&(!route.ticket||!!shareAccess(store,route.ownerId,route.avatarId,route.ticket,user.id,'对话'));
  const authorized=staff||!!visitor&&!route.ticket;
  const entries=authorized?marketEntries(store,featuredAgents).filter(e=>e.ownerId===route.ownerId&&e.avatarId===route.avatarId):[];
  const selected=entries.find(e=>e.key===ticketChat);
  const openProduct=()=>{if(!authorized&&!route.ticket){sessionStorage.setItem('visitor-avatar-return',publicHash(route.ownerId,route.avatarId));navigateTo(visitorHref());return}if(entries.length===1&&(ticketProducts.page?.total??1)===1){setTicketChat(entries[0].key);setTicketPicking(false)}else if(entries.length)setTicketPicking(true)};
  return <><LanguageSwitch/><PublicAvatarPage key={route.ownerId+'-'+route.avatarId+'-'+(route.ticket||'')} store={store} route={route} setStore={setStore} visitorId={user?.id}
   onPlatform={!user&&route.ticket?()=>{try{sessionStorage.setItem(AVATAR_LOGIN_RETURN,publicHash(route.ownerId,route.avatarId)+'/'+route.ticket)}catch{}}:undefined}
   platformHref={user?workspaceHref(user.role,user.id===route.ownerId&&canPage(user,user.role,'我的分身',store)?'我的分身':firstPage(user.role)):loginHref(entry)}
   platformLabel={user&&user.id===route.ownerId&&canPage(user,user.role,'我的分身',store)?'返回我的分身':user?'返回工作空间':'进入平台'} onChat={entries.length||!authorized&&!route.ticket?openProduct:undefined}/>
   {authorized&&!entries.length&&<section className="ticket-market-chat"><p>该分身暂无公开发布的服务，暂时无法开始计费会话。</p></section>}
   {ticketPicking&&<AvatarProductPicker page={ticketPage} total={ticketProducts.page?.total} onPage={setTicketPage} entries={entries} onClose={()=>setTicketPicking(false)} onPick={key=>{setTicketChat(key);setTicketPicking(false)}}/>}
   {(staff||visitor)&&selected&&<section className="ticket-market-chat"><button onClick={()=>setTicketChat('')}>关闭会话</button><MarketConversation key={selected.key} store={store} setStore={setStore} platform={featuredAgents} principal={staff&&user?{userId:user.id}:{visitorId:visitor!.id}} entryKey={selected.key}/></section>}</>;
 }
 if(!user)return <><LanguageSwitch/><Login key={entry} store={store} role={entry} onRole={chooseEntry} onLogin={signIn} onRegister={signUp} error={error}/><a className="visitor-login-link" href={visitorHref()}>访客登录</a></>;
 const workspace=<Workspace key={user.id} store={store} user={user} setStore={setStore} commitStore={commitStore} recovery={recovery} onLogout={signOut}/>;
 return store.school?<SchoolLanguage key={JSON.stringify([store.school.school,user.id,user.role])} me={store.school}>{workspace}</SchoolLanguage>:workspace;
}
function Workspace({store:inputStore,user,setStore,commitStore,recovery,onLogout}:AppStoreProps&{user:User;onLogout:()=>void}){
 const store=useMarketCatalog(inputStore,user.id,setStore);
 // Only merge the management slice the request started from. A delayed
 // response cannot restore a signed-out account or overwrite a newer read.
 const setResourceAdmin=(next:Store)=>{
  if(!store.school){setStore(next);return}
  setStore(previous=>{
   if(previous.school!==store.school||next.school!==store.school)return previous;
   if(next.officialKnowledge!==store.officialKnowledge)
    return previous.officialKnowledge===store.officialKnowledge?{...previous,officialKnowledge:next.officialKnowledge}:previous;
   if(previous.schoolTools!==store.schoolTools)return previous;
   return {...previous,schoolTools:next.schoolTools,schoolToolSection:next.schoolToolSection,skillStudio:next.skillStudio,
    platformSkills:next.platformSkills,skillCategories:next.skillCategories,mcpServices:next.mcpServices,mcpCallRecords:next.mcpCallRecords};
  });
 };
 useEffect(()=>()=>clearProviderKeys(),[]);
 const brandLeaveGuard=useRef<(()=>boolean)|null>(null);
 const featuredAgents=platformAgentsFor(store,presetPlatformAgents);
 const role=user.role;const [studentWorkspaceMode,setStudentWorkspaceMode]=useState<'课程学习'|'自由对话'>('课程学习');const avatarLeaveGuard=useRef<(()=>boolean)|null>(null);const experimentLeaveGuard=useRef<(()=>boolean)|null>(null);const courseNavigationGuard=useRef<()=>boolean>(()=>true);const data=scopedState(store,user);const board=useSchoolAnnouncements(role!=='管理端'?store.school:undefined);
 const platformNotices=store.school?board.rows:announcementsFor(store,user).filter(a=>a.status==='已发布');
 const noticeReads={...notificationReadsFor(store,user.id),...board.reads},noticeVersions=notificationVersions(store,user);
 const unreadNotices=store.school?board.unread+unreadNotificationCount(noticeVersions.filter(x=>x.key.startsWith('teaching:')),noticeReads):unreadNotificationCount(noticeVersions,noticeReads);
 const setData=(fn:(d:State)=>State)=>setStore(s=>updateScoped(s,user,fn));
 const initial=currentRoute().workspace;
 const [page,setPage]=useState(()=>initial&&canPage(user,initial.role,initial.page,store)?initial.page:firstPage(role));
 const selectedMemoryService=()=>{const v=(currentNavigationState() as {officialMemoryServiceId?:unknown}|null)?.officialMemoryServiceId;return typeof v==='string'&&v?v:undefined};
 const [memoryGovernanceServiceId,setMemoryGovernanceServiceId]=useState<string|undefined>(()=>initial?.page==='记忆治理'?selectedMemoryService():undefined);
 const [denied,setDenied]=useState(()=>!!initial&&!canPage(user,initial.role,initial.page,store));
 const [mobileAccountOpen,setMobileAccountOpen]=useState(false);
 const mobileAccountRef=useRef<HTMLDivElement>(null),mobileAccountToggle=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  if(!mobileAccountOpen)return;
  const outside=(e:PointerEvent)=>{if(e.target instanceof Node&&!mobileAccountRef.current?.contains(e.target))setMobileAccountOpen(false)};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();setMobileAccountOpen(false);mobileAccountToggle.current?.focus()}};
  const media=window.matchMedia('(max-width: 720px)'),resize=()=>{if(!media.matches)setMobileAccountOpen(false)};
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key);media.addEventListener('change',resize);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);media.removeEventListener('change',resize)};
 },[mobileAccountOpen]);
 const [mobileNavOpen,setMobileNavOpen]=useState(false);
 const mobileNavRef=useRef<HTMLElement>(null),mobileToggleRef=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  const media=window.matchMedia('(max-width: 720px)');
  const resize=()=>{if(!media.matches)setMobileNavOpen(false)};
  media.addEventListener('change',resize);return()=>media.removeEventListener('change',resize);
 },[]);
 useEffect(()=>{
  if(!mobileNavOpen)return;
  const root=mobileNavRef.current;if(!root)return;
  const previous=document.body.style.overflow;document.body.style.overflow='hidden';
  const controls=()=>Array.from(root.querySelectorAll<HTMLElement>('button:not(:disabled),a[href]')).filter(el=>el.getClientRects().length>0);
  controls()[0]?.focus();
  const key=(e:KeyboardEvent)=>{
   if(e.key==='Escape'){e.preventDefault();setMobileNavOpen(false);return}
   if(e.key!=='Tab')return;
   const list=controls(),first=list[0],last=list[list.length-1];
   if(e.shiftKey&&(document.activeElement===first||!root.contains(document.activeElement))){e.preventDefault();last?.focus()}
   else if(!e.shiftKey&&(document.activeElement===last||!root.contains(document.activeElement))){e.preventDefault();first?.focus()}
  };
  document.addEventListener('keydown',key);return()=>{document.removeEventListener('keydown',key);document.body.style.overflow=previous;mobileToggleRef.current?.focus()};
 },[mobileNavOpen]);
 const [openGroup,setOpenGroup]=useState(()=>getGroup(role,initial?.page||firstPage(role))?.title||'');
 const [savedCourseContext]=useState(()=>{try{const saved=JSON.parse(sessionStorage.getItem((role==='教师端'?'teacher-workbench-course:':'course-workbench:')+user.id)||'null');const current=data.courses.find(c=>c.id===saved?.courseId);if(current)return {courseId:current.id,mode:['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺'].includes(saved.mode)?saved.mode:'课堂答疑',sources:Array.isArray(saved.sources)?listedMaterials(current.materials,saved.sources):current.materials}}catch{}return {courseId:data.courses[0]?.id||0,mode:'课堂答疑',sources:data.courses[0]?.materials||[]}});const [courseId,setCourseId]=useState<number>(savedCourseContext.courseId);const [mode,setMode]=useState<string>(savedCourseContext.mode);const [sources,setSources]=useState<string[]>(savedCourseContext.sources);const [question,setQuestion]=useState('');const [homeworkTutor,setHomeworkTutor]=useState<{workId:number;itemId?:string;studentAnswer?:string}>();const [studySending,setStudySending]=useState(false);const studySendingRef=useRef(false);
 const [courseNoteDraft,setCourseNoteDraft]=useState<{time:number;courseId:number;content:string;school?:CourseDiscussionNoteView}|null>(null);const courseNoteEditorRef=useRef<HTMLDivElement|null>(null);const [courseNoteBusy,setCourseNoteBusy]=useState(false),courseNoteWriting=useRef(false);
 const [courseImageRequest,setCourseImageRequest]=useState<{id:string;courseId:number;question:string;prompt:string;billingPrompt:string;hits:import('./course-file-meta').DocumentHit[];mode:string}|null>(null);
 const studyAIAbort=useRef<AbortController|null>(null),studyLatest=useRef(store);studyLatest.current=store;
 const [pendingStudy,setPendingStudy]=useState<{courseId:number;q:string}|null>(null);
 const [studyFocus,setStudyFocus]=useState(false);
 const [studyStudioOpen,setStudyStudioOpen]=useState(false);
 const studyCourseRef=useRef(courseId);studyCourseRef.current=courseId;
 const studyPreview=useChatPreview();
 function beginStudy(courseId:number,q:string){
  const controller=new AbortController();studyAIAbort.current=controller;
  studySendingRef.current=true;setStudySending(true);
  setPendingStudy({courseId,q});setQuestion('');
  return controller;
 }
 function finishStudy(courseId:number,q:string,ok:boolean){
  studyPreview.clear();studyAIAbort.current=null;
  studySendingRef.current=false;setStudySending(false);setPendingStudy(null);
  if(!ok&&studyCourseRef.current===courseId)setQuestion(old=>old&&old.trim()!==q.trim()?q+'\n'+old:old||q);
 }
 const [sharedAI,setSharedAI]=useState<CourseAIConfig|null>(null);
 const [studyAIChecking,setStudyAIChecking]=useState(false),[studyAIRefresh,setStudyAIRefresh]=useState(0);
 const [studyAIError,setStudyAIError]=useState<string>();
 useEffect(()=>{
  const controller=new AbortController();setSharedAI(null);setStudyAIChecking(false);setStudyAIError(undefined);
  if(user.role!=='学生端')return()=>controller.abort();
  const route=resolveModelRoute(store,user,mode as '课堂答疑',courseId,true);
  if(route.error)setStudyAIError(route.error);
  if(route.modelId!==undefined){
   setStudyAIChecking(true);
   loadStudentAIConfig(store,user,mode as '课堂答疑',courseId,controller.signal).then(c=>{if(!controller.signal.aborted)setSharedAI(c)})
    .catch(e=>{if(!controller.signal.aborted)setStudyAIError(e instanceof Error?e.message:"无法检查 AI 服务，请稍后重试。")}).finally(()=>{if(!controller.signal.aborted)setStudyAIChecking(false)});
  }
  return()=>controller.abort();
 },[user.id,user.role,courseId,mode,store.models,store.modelRouting,studyAIRefresh]);
 useEffect(()=>()=>studyAIAbort.current?.abort(),[courseId,user.id]);const [noteDetailTarget,setNoteDetailTarget]=useState<string|undefined>();const [artifactDetailTarget,setArtifactDetailTarget]=useState<string|undefined>();const [workbenchPreview,setWorkbenchPreview]=useState<string|null>(null);const [previewLabel,setPreviewLabel]=useState<string|undefined>();const [workbenchPane,setWorkbenchPane]=useState<'source'|'chat'|'studio'>('chat');const [toast,setToast]=useState('');const [modal,setModal]=useState<{type:string;id?:number;title:string}|null>(null);const [draft,setDraft]=useState<Record<string,string>>({});const [assignmentQuestions,setAssignmentQuestions]=useState<AssignmentQuestionInput[]|null>(null);const [assignmentClassIds,setAssignmentClassIds]=useState<string[]>([]);const [answerSaveStatus,setAnswerSaveStatus]=useState('草稿尚未保存');const [submitConfirmation,setSubmitConfirmation]=useState<{id:number;total:number;marked:number}|null>(null);const [quiz,setQuiz]=useState('');const [flash,setFlash]=useState(false);const [expanded,setExpanded]=useState(false);const [category,setCategory]=useState('全部');const [agentQuery,setAgentQuery]=useState('');const [activeAgent,setActiveAgent]=useState<DiscoverAgent|null>(null);const [avatarConfigId,setAvatarConfigId]=useState<number|null>(null);const [avatarInitialTab,setAvatarInitialTab]=useState<'基本信息'|'人格'|'能力配置'|'知识图谱'|'声音设置'|'主页'>('基本信息');const [agentQuestion,setAgentQuestion]=useState('');const [homeQuestion,setHomeQuestion]=useState('');const [homeAgentIds,setHomeAgentIds]=useState<string[]>(()=>{try{const saved=JSON.parse(sessionStorage.getItem('home-agent-selection:'+user.id)||'null');if(Array.isArray(saved)&&saved.every(x=>typeof x==='string'))return saved}catch{}return data.avatars[0]?['personal-'+data.avatars[0].id]:[]});const [pickerOpen,setPickerOpen]=useState(false);const [categoryPath,setCategoryPath]=useState<string[]>([]);const [activeGroupId,setActiveGroupId]=useState('');const [homeRoomId,setHomeRoomId]=useState(()=>{try{return sessionStorage.getItem('home-room-selection:'+user.id)||''}catch{return ''}});const [groupQuestion,setGroupQuestion]=useState('');const agentChats=store.personal[user.id]?.agentChats||{};const homeHistoryRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const interrupted=takeInterruptedModelOperations();
  if(interrupted.length)setToast(`上次离开页面时有 ${interrupted.length} 个模型请求仍在处理中。服务商可能已完成调用，请先查看对应会话或生成记录及积分用量，再决定是否重试。`);
  const beforeUnload=(event:BeforeUnloadEvent)=>{if(!hasActiveModelOperations())return;event.preventDefault();event.returnValue=''};
  window.addEventListener('beforeunload',beforeUnload);
  return()=>window.removeEventListener('beforeunload',beforeUnload);
 },[user.id]);
 const [businessTarget,setBusinessTarget]=useState<BusinessTarget|undefined>();
 const [organizationTarget,setOrganizationTarget]=useState<{page:string;id:string}|undefined>();
 const organizationView=useRef<OrganizationView|undefined>(undefined);
 const [catalogSession,setCatalogSession]=useState(''),[courseSession,setCourseSession]=useState('');const [catalogKey,setCatalogKey]=useState(''),[catalogKind,setCatalogKind]=useState('全部'),[catalogQuery,setCatalogQuery]=useState('');const [courseServiceKey,setCourseServiceKey]=useState(''),[courseServiceText,setCourseServiceText]=useState('');const [courseProductTarget,setCourseProductTarget]=useState<number|undefined>();
 const [avatarProductTarget,setAvatarProductTarget]=useState<{avatarKey:string;productId?:string}>();const [cockpitReturn,setCockpitReturn]=useState(false);const [profileOpen,setProfileOpen]=useState(false);const [courseDetailId,setCourseDetailId]=useState<number|null>(null);const [teacherCourseFocus,setTeacherCourseFocus]=useState<number|null>(null);const [teacherCourseReturn,setTeacherCourseReturn]=useState<{id:number;page:string}|null>(null);const [experimentTarget,setExperimentTarget]=useState<{courseId?:number;templateId?:string;runId?:string;status?:string}|null>(null);const [experimentReturn,setExperimentReturn]=useState<{courseId?:number;runId:string;page:string;title:string}|null>(null);const [interventionTarget,setInterventionTarget]=useState<{courseId:number;studentId:string;followUp?:boolean;context?:{material?:string;point:string;message?:string}}|null>(null);const [courseQuery,setCourseQuery]=useState('');const [pointCourse,setPointCourse]=useState('全部');const [pointDirection,setPointDirection]=useState('全部');const [pointQuery,setPointQuery]=useState('');const [pointPage,setPointPage]=useState(1);const [termFilter,setTermFilter]=useState('全部');const [workCourseFilter,setWorkCourseFilter]=useState('全部');const [workStatusFilter,setWorkStatusFilter]=useState('全部');const [assignmentListVersion,setAssignmentListVersion]=useState(0);const [studyCourseTarget,setStudyCourseTarget]=useState<number|undefined>();const [studyViewTarget,setStudyViewTarget]=useState<'class'|'student'>('student');const [studyInsightTarget,setStudyInsightTarget]=useState<{courseId:number;days:ClassStudyDays}|undefined>();const [studyWrongTarget,setStudyWrongTarget]=useState(false);const [reviewTarget,setReviewTarget]=useState<string|null>(null);const [studyQuizTarget,setStudyQuizTarget]=useState<{material?:string;point?:string;materials?:string[];questionIds?:string[]}|undefined>();const [inlineStudyQuiz,setInlineStudyQuiz]=useState(false),[inlineStudioQuiz,setInlineStudioQuiz]=useState<{artifactId:string;index:number}|null>(null);const [studyStudioLaunch,setStudyStudioLaunch]=useState('');const [focusReviewOpen,setFocusReviewOpen]=useState(false),[studioFocus,setStudioFocus]=useState<FocusReview|null>(null);const [studyInterventionTarget,setStudyInterventionTarget]=useState<string|undefined>();const [noticeOpen,setNoticeOpen]=useState(false);const [noticeTarget,setNoticeTarget]=useState<number|undefined>();
  const [examQuestionPicker,setExamQuestionPicker]=useState<{kind:'bank'|'wrong'|'quiz';selectedIds:string[]}|null>(null);
 useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(''),2500);return()=>clearTimeout(t)},[toast]);
 const hasCourse=data.courses.length>0;
 const course:Course=data.courses.find(c=>c.id===courseId)||data.courses[0]||{id:0,name:'暂无授权课程',classId:'',teacher:'',welcome:'暂无可学习课程，请联系教师分配班级。',thinking:false,search:false,materials:[]};
 useEffect(()=>{if(course.id!==courseId){setCourseId(course.id);setSources(course.materials);setQuestion('')}},[course.id,courseId]);
 const courseMessages=visibleCourseChats(store,user,course.id);const activeReview=role==='学生端'&&reviewTarget?reviewRows(store,user,user.id,[course.id]).find(r=>r.id===reviewTarget):undefined;
 const [chatTurnTarget,setChatTurnTarget]=useState<number|undefined>();
 const studyMessagesRef=useRef<HTMLDivElement>(null);useEffect(()=>{if(page==='AI学习工作台'&&chatTurnTarget===undefined){const el=studyMessagesRef.current;if(el){const turns=el.querySelectorAll<HTMLElement>("[data-study-turn]");const last=turns[turns.length-1];if(last)el.scrollTop+=last.getBoundingClientRect().top-el.getBoundingClientRect().top;else el.scrollTop=0}}},[page,course.id,courseMessages.length,chatTurnTarget,pendingStudy,activeReview?.id,activeReview?.status,focusReviewOpen,inlineStudyQuiz,studyQuizTarget,inlineStudioQuiz]);
 const [teacherStudioSource,setTeacherStudioSource]=useState<{owner:string;courseId:number;id:string}>();
 useEffect(()=>{if(page!=='AI学习工作台'||role!=='教师端'||teacherStudioSource?.owner!==user.id||teacherStudioSource.courseId!==courseId)setTeacherStudioSource(undefined)},[page,role,user.id,courseId,teacherStudioSource]);
 const [teacherWorkspaceReturn,setTeacherWorkspaceReturn]=useState<{page:string;courseId:number}|null>(null);const [teacherFreeAvatarId,setTeacherFreeAvatarId]=useState<number|undefined>();const [teacherFreeConversationKey,setTeacherFreeConversationKey]=useState(0);const [memoryAvatarLaunch,setMemoryAvatarLaunch]=useState<number>();
 const [teacherQAReference,setTeacherQAReference]=useState<{id:string;version:number}|undefined>();
 const [teacherQADraft,setTeacherQADraft]=useState<import('./course-qa').TeachingQASeed|undefined>();
 const [teacherQuizDraft,setTeacherQuizDraft]=useState<{question:string;material:string;explanation:string;point?:string;options?:string[];correct?:number}|undefined>();
 useEffect(()=>{if(page!=='AI学习工作台'||chatTurnTarget===undefined)return;const el=document.getElementById('course-turn-'+chatTurnTarget);if(el){el.scrollIntoView({block:'center'});el.focus({preventScroll:true})}},[page,course.id,chatTurnTarget]);
  useSchoolAssets(store.school,page,setStore,setToast);
  useSchoolMaterials(store.school,page,course.id,setStore,setToast);
  useSchoolRooms(['分组管理','会话关联'].includes(page)?store.school:undefined,'',setStore);
  useSchoolStudy(store.school,page,setStore,setToast,store.works);
  useSchoolAnswers(store.school,course.id,page==='AI学习工作台',setStore);
  useSchoolQARequests(store.school,course.id,page==='AI学习工作台'||page==='问答库',setStore);
  const refreshPractice=useSchoolPractice(store.school,course.id,page==='AI学习工作台'||modal?.type==='courseQuiz',setStore);
   const prepNotes=teacherPublishedNotesForStudent(store,user,course.id,sources),baseScene=sceneFor(course,mode,prepNotes.filter(note=>learningNoteScene(note)===mode).map(n=>({title:n.title,chapter:n.chapter,content:n.content,studentPrompts:n.studentPrompts}))),openSelfTestQuestions=studentQuestions(store,user,course.id),latestQuizSummary=quizSummary(visibleQuizAttempts(store,user,course.id)),sceneInputRef=useRef<HTMLTextAreaElement>(null);
  const homeworkWork=mode==='作业辅导'&&homeworkTutor?data.works.find(w=>w.id===homeworkTutor.workId&&w.studentId===user.id&&w.courseId===course.id&&['待提交','待批阅','待发布','已发布'].includes(w.status)):undefined;
  const studentTutorWorks=role==='学生端'?data.works.filter(w=>w.studentId===user.id&&['待提交','待批阅','待发布','已发布'].includes(w.status)).sort((a,b)=>b.id-a.id):[];
  const homeworkItems=homeworkWork?assignmentItems(homeworkWork):[];
  const homeworkItemIndex=homeworkTutor?.itemId?homeworkItems.findIndex(item=>item.id===homeworkTutor.itemId):-1;
  const homeworkItem=homeworkItemIndex>=0?homeworkItems[homeworkItemIndex]:undefined;
  const homeworkDraftAnswer=homeworkItem?(homeworkTutor?.itemId===homeworkItem.id&&homeworkTutor.studentAnswer!==undefined?homeworkTutor.studentAnswer:homeworkWork?.status!=='待提交'?homeworkItem.answer:undefined):undefined;
   const homeworkContext=homeworkWork?homeworkQuestionContext(homeworkWork,homeworkItemIndex,homeworkDraftAnswer):undefined;
  const scene=mode==='考前冲刺'?{...baseScene,guidance:openSelfTestQuestions.length?`本课程有 ${openSelfTestQuestions.length} 道教师开放自测题。${latestQuizSummary.wrong.length?`你有 ${latestQuizSummary.wrong.length} 道错题，可选择题目生成复习提问。`:'完成自测后会记录作答结果和错题，可继续针对性复习。'}`:`教师尚未开放本课程自测题；你仍可根据已选课程资料复习重点。${latestQuizSummary.wrong.length?`已有 ${latestQuizSummary.wrong.length} 道历史错题可供选择复习；已撤下题目不能重练。`:''}`} :mode==='作业辅导'?{...baseScene,guidance:homeworkWork?(homeworkItem?`正在辅导「${homeworkWork.title}」第 ${homeworkItemIndex+1}/${homeworkItems.length} 题 · ${homeworkItem.type||'简答题'}。选择一个问题开始，AI 会围绕这一题一步步引导。`:`已选择「${homeworkWork.title}」，请先选一道题再开始辅导。`):'先从下方选择一份作业；进入后可以选题，AI 会按题型一步步辅导。',actions:homeworkContext?[
   {label:'帮我读懂题目',prompt:'请用简单的话说明这道题要我做什么，找出题目给出的条件，并告诉我第一步可以怎么想。先不要给最终答案。'},
   {label:'一步步提示我',prompt:'请只给我当前题目的下一步提示，等我回答后再继续，不要一次给出完整答案。'},
   {label:'检查我的作答',prompt:'请按当前题目的要求检查我的解题思路或答案，指出做对的地方和需要修改的地方，并解释原因。'}
  ]:[]}:baseScene;
  function startHomeworkTutor(work:Work,itemId?:string,studentAnswer?:string){if(role!=='学生端'||work.studentId!==user.id||!['待提交','待批阅','待发布','已发布'].includes(work.status)){setToast('这份作业当前不可辅导，请从你的作业列表重新进入。');return}const target=data.courses.find(c=>c.id===work.courseId);if(!target){setToast('作业所属课程不可访问');return}const items=assignmentItems(work);const selectedItemId=itemId||(items.length===1?items[0].id:undefined);setHomeworkTutor({workId:work.id,itemId:selectedItemId,...(studentAnswer!==undefined?{studentAnswer}:{})});setCourseId(target.id);setSources(target.materials);setQuestion('');setFocusReviewOpen(false);setStudioFocus(null);setStudyStudioLaunch('');setMode('作业辅导');setWorkbenchPane('chat');if(page!=='AI学习工作台')navigate('AI学习工作台');requestAnimationFrame(()=>sceneInputRef.current?.focus())}
  function openHomeworkAssignment(){if(!homeworkWork)return;const index=Math.max(0,homeworkItemIndex),currentItem=homeworkItems[index],available=submissionIssue(data.courses.find(c=>c.id===homeworkWork.courseId),homeworkWork.dueAt),canAnswer=homeworkWork.status==='待提交'&&!available;open(canAnswer?'submit':'detail',homeworkWork.title,{__current:String(index),...(currentItem?{__reviewItem:currentItem.id}:{})},homeworkWork.id)}
  function sceneActionLabel(action:SceneAction){if(mode!=='考前冲刺')return action.label;if(action.kind==='quiz')return openSelfTestQuestions.length?`开始教师开放自测（${openSelfTestQuestions.length}题）`:'教师暂未开放自测';if(action.kind==='wrong'||action.kind==='retryWrong'){const count=latestQuizSummary.wrong.length,scope=Math.min(5,count);return action.kind==='wrong'?count?`选择错题复习（${count}道）`:'按我的错题复习':count>5?`重练最近 ${scope} 道错题（共 ${count} 道）`:count?`重练我的 ${count} 道错题`:'重练错题'}if(action.label==='梳理课程重点')return openSelfTestQuestions.length?`选择题目梳理重点（${openSelfTestQuestions.length}题）`:'按课程资料梳理重点';return action.label}
  function openExamQuestionPicker(kind:'bank'|'wrong'|'quiz'){const available=kind==='wrong'?latestQuizSummary.wrong:openSelfTestQuestions;if(!available.length){setToast(kind==='bank'?'本课程暂无教师开放的自测题，可直接按课程资料梳理重点。':'目前没有已完成自测中的错题。先完成教师开放的自测，再来选择错题复习。');if(kind==='bank'){const prompt='请只根据当前选中的课程资料，整理考前复习顺序、易混淆概念和每个知识点的资料依据；资料未覆盖的地方请明确说明，不要猜测。';setQuestion(prompt);setWorkbenchPane('chat');requestAnimationFrame(()=>sceneInputRef.current?.focus())}return}setExamQuestionPicker({kind,selectedIds:kind==='quiz'?openSelfTestQuestions.map(examKey):[]})}
  useEffect(()=>setExamQuestionPicker(null),[course.id,mode,page]);
  const activeExamPicker=useRef(examQuestionPicker);
  activeExamPicker.current=examQuestionPicker;
  // Rendering uses only current keys. Keep the raw selection until the user
  // changes it explicitly; the commit path must still reject stale identities.
  const availableExamIds=examQuestionPicker?.kind==='wrong'?latestQuizSummary.wrong.map(item=>item.id):openSelfTestQuestions.map(examKey);
  const visibleExamIds=examQuestionPicker?.selectedIds.filter(id=>availableExamIds.includes(id))??[];
  const allExamSelected=availableExamIds.length>0&&visibleExamIds.length===availableExamIds.length;
  async function confirmExamQuestionSelection(){
   if(!examQuestionPicker)return;
   if(store.school){
    try{
     const current=await refreshPractice();
     if(!current||activeExamPicker.current!==examQuestionPicker)return;
     checkExamSelection(current,examQuestionPicker.kind,examQuestionPicker.selectedIds);
    }catch(error){setExamQuestionPicker(null);setToast(errorMessage(error));return}
   }
   if(examQuestionPicker.kind==='quiz'){
    const selected=openSelfTestQuestions.filter(item=>examQuestionPicker.selectedIds.includes(examKey(item)));
    if(!selected.length||selected.length!==examQuestionPicker.selectedIds.length){setToast('请至少选择一道有效自测题。');return}
    setExamQuestionPicker(null);setQuestion('');setFocusReviewOpen(false);setStudioFocus(null);
    beginInlineCourseQuiz({questionIds:selected.map(item=>item.id)});return;
   }
   const reference=(id:string,version:number)=>store.school?'题号 '+id+'（第 '+version+' 版）\n':'';
   let prompt='';if(examQuestionPicker.kind==='bank'){const selected=openSelfTestQuestions.filter(item=>examQuestionPicker.selectedIds.includes(examKey(item)));if(!selected.length){setToast('请先选择至少一道题。');return}const records=selected.map((item,index)=>`${index+1}. ${reference(item.id,item.version)}知识点：${item.point.slice(0,80)}\n题目：${item.question.slice(0,260)}`);prompt=`我选择了教师开放自测中的 ${selected.length} 道题，请按这些题目覆盖的知识点安排考前复习：\n\n${records.join('\n\n')}\n\n请结合当前选中的课程资料解释知识点、说明易混淆处并给出复习顺序；题目只用于确定重点，结论需有资料依据，资料未覆盖之处请说明，不要猜测。`}else{const selected=latestQuizSummary.wrong.filter(item=>examQuestionPicker.selectedIds.includes(item.id));if(!selected.length){setToast('请先选择至少一道题。');return}const records=selected.map((item,index)=>`${index+1}. ${reference(item.questionId,item.version)}知识点：${item.point.slice(0,50)}\n题目：${item.question.slice(0,90)}\n我的作答：${(quizAttemptAnswer(item)||'未记录').slice(0,35)}\n正确答案：${(quizAttemptExpectedAnswer(item)||'见解析').slice(0,35)}\n解析：${item.explanation.slice(0,60)}`);prompt=`我选择了 ${selected.length} 道本人自测错题，请按优先级逐题讲解错误原因并安排复习：\n\n${records.join('\n\n')}\n\n请结合当前选中的课程资料说明依据；资料未覆盖的地方请明确说明，不要补充猜测。`}if(prompt.length>2000){setToast('所选题目内容较多，请减少勾选数量后再确认。');return}setQuestion(prompt);setExamQuestionPicker(null);setWorkbenchPane('chat');requestAnimationFrame(()=>sceneInputRef.current?.focus())}
  function useSceneAction(action:SceneAction){if(!hasCourse)return;if(mode==='考前冲刺'&&action.label==='梳理课程重点'){openExamQuestionPicker('bank');return}if(mode==='考前冲刺'&&action.kind==='wrong'){openExamQuestionPicker('wrong');return}if(action.kind==='quiz'){if(!openSelfTestQuestions.length){setToast('本课程暂未开放可参加的自测题，请联系教师在课程题库中开放自测。');return}if(mode==='考前冲刺'){openExamQuestionPicker('quiz');return}setQuestion('');setMode('课后复习');setFocusReviewOpen(false);setStudioFocus(null);beginInlineCourseQuiz({});return}if(mode==='考前冲刺'&&(action.kind==='wrong'||action.kind==='retryWrong')){const wrong=latestQuizSummary.wrong.slice(0,5);if(!wrong.length){setToast('目前没有已完成自测中的错题。先完成教师开放的自测，再来复习错题。');return}if(action.kind==='retryWrong'){const availableIds=new Set(openSelfTestQuestions.map(question=>question.id)),questionIds=[...new Set(wrong.map(attempt=>attempt.questionId).filter(id=>availableIds.has(id)))];if(!questionIds.length){setToast('这些错题已不在教师开放的自测题中，请先查看当前开放题目。');return}setQuestion('');beginInlineCourseQuiz({questionIds});return}const records=wrong.map((attempt,index)=>[`${index+1}. 知识点：${attempt.point.slice(0,36)}`,`题目：${attempt.question.slice(0,60)}`,`我的作答：${(quizAttemptAnswer(attempt)||'未记录').slice(0,24)}`,`正确答案：${(quizAttemptExpectedAnswer(attempt)||'见题目解析').slice(0,24)}`,`解析：${attempt.explanation.slice(0,50)}`].join('\n')),prefix=`以下为最近 ${wrong.length} 道错题摘要（全部历史错题共 ${latestQuizSummary.wrong.length} 道）。`;let selectedRecords:string[]=[];for(const record of records){if((prefix+'\n\n'+[...selectedRecords,record].join('\n\n')).length>1450)break;selectedRecords.push(record)}const prompt=prefix+'\n\n本次纳入 '+selectedRecords.length+' 道错题摘要；请结合当前选中的课程资料逐题讲解错误原因，指出对应知识点和资料依据，并按优先级给出复习顺序。不要补充资料没有支持的结论。\n\n'+selectedRecords.join('\n\n');setQuestion(prompt.slice(0,2000));setWorkbenchPane('chat');requestAnimationFrame(()=>sceneInputRef.current?.focus());return}if(mode==='考前冲刺'&&action.label==='梳理课程重点'){const counts=new Map<string,number>();for(const question of openSelfTestQuestions){const point=question.point.trim();if(point)counts.set(point,(counts.get(point)||0)+1)}const bankPoints=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,12).map(([point,count])=>`${point}（${count}题）`);const prompt=openSelfTestQuestions.length?`请根据教师在本课程题库中已开放的 ${openSelfTestQuestions.length} 道自测题，优先梳理这些题目覆盖的知识点：${bankPoints.join('；')}。结合当前选中的课程资料，整理考前复习顺序、易混淆概念和每个知识点的资料依据。题库知识点用于确定复习优先级；解释和结论必须有课程资料依据，资料未覆盖的地方请明确说明，不要猜测。${counts.size>12?'（按题目数量排序展示前 12 个知识点。）':''}`:'请只根据当前选中的课程资料，整理考前复习顺序、易混淆概念和每个知识点的资料依据；资料未覆盖的地方请明确说明，不要猜测。';setQuestion(prompt.slice(0,2000));setWorkbenchPane('chat');requestAnimationFrame(()=>sceneInputRef.current?.focus());return}if(mode==='作业辅导'&&!homeworkContext){setToast(homeworkWork?'请先选择一道作业题。':'请先选择一份作业，再开始辅导。');return}const prompt=action.prompt||(action.kind==='wrong'?'请结合本课程待巩固知识点和已选资料，分析我需要重点复习的内容，并给出具体复习建议。':'');if(!prompt)return;setQuestion(prompt);setWorkbenchPane('chat');requestAnimationFrame(()=>sceneInputRef.current?.focus())}
 useEffect(()=>{if(role==='学生端'&&hasCourse&&course.id===courseId){try{sessionStorage.setItem('course-workbench:'+user.id,JSON.stringify({courseId,mode,sources:listedMaterials(sources,course.materials)}))}catch{}}},[role,user.id,courseId,mode,JSON.stringify(sources),JSON.stringify(course.materials),hasCourse]);
 useEffect(()=>{setSources(prev=>listedMaterials(prev,course.materials))},[course.id,JSON.stringify(course.materials)]);
 useEffect(()=>{if(activeAgent?.courseId!==undefined&&!data.courses.some(c=>c.id===activeAgent.courseId)){setActiveAgent(null);setAgentQuestion('')}},[data.courses.map(c=>c.id).join(','),activeAgent?.id]);
 function applyRoute(p:string,officialServiceId?:string){setMemoryGovernanceServiceId(p==='记忆治理'?officialServiceId:undefined);setCourseNoteDraft(null);courseNoteEditorRef.current=null;setStudyViewTarget('student');setStudyInsightTarget(undefined);setTeacherWorkspaceReturn(null);setTeacherQAReference(undefined);setTeacherQADraft(undefined);setTeacherQuizDraft(undefined);setOrganizationTarget(undefined);setCatalogKey('');setCatalogSession('');setCourseProductTarget(undefined);setAvatarProductTarget(undefined);setCockpitReturn(false);setTeacherCourseFocus(null);setTeacherCourseReturn(null);setStudyCourseTarget(undefined);setBusinessTarget(undefined);setExperimentReturn(null);setChatTurnTarget(undefined);setNoteDetailTarget(undefined);setArtifactDetailTarget(undefined);setSubmitConfirmation(null);setCategoryPath([]);setAgentQuery('');setStudyQuizTarget(undefined);setInlineStudyQuiz(false);setInlineStudioQuiz(null);setStudyStudioLaunch('');setStudioFocus(null);setFocusReviewOpen(false);setStudyWrongTarget(false);setReviewTarget(null);setAvatarConfigId(null);setWorkbenchPreview(null);setWorkbenchPane('chat');setPointCourse('全部');setPointDirection('全部');setPointQuery('');setPointPage(1);setExperimentTarget(null);setInterventionTarget(null);setCourseDetailId(null);setStudyCourseTarget(undefined);setStudyInterventionTarget(undefined);setWorkCourseFilter('全部');setWorkStatusFilter('全部');setDenied(false);setPage(p);setPickerOpen(false);setOpenGroup(getGroup(role,p)?.title||'');setModal(null);setActiveAgent(null);setProfileOpen(false);setNoticeOpen(false);setNoticeTarget(undefined)}
 useEffect(()=>{
  function sync(address:AppRoute){
   if(address.home||address.login){
    navigateTo(workspaceHref(role)+location.search,true);
    address=currentRoute();
   }
   const route=address.workspace;
   if(route&&canPage(user,route.role,route.page,store))applyRoute(route.page,route.page==='记忆治理'?selectedMemoryService():undefined);
   else if(!address.avatar&&!address.visitor&&!address.service){setDenied(true);setModal(null);setActiveAgent(null)}
  }
  sync(currentRoute());
  return onTraversal(()=>courseNavigationGuard.current()&&(!avatarLeaveGuard.current||avatarLeaveGuard.current()),sync);
 },[user.id,user.access,user.status]);
 useEffect(()=>{
  const key=sessionStorage.getItem('market-return:'+user.id);if(!key)return;
  sessionStorage.removeItem('market-return:'+user.id);
  const target=directoryFor(store,user,featuredAgents).find(a=>marketKeyForAgent(a)===key);
  if(target){navigateTo(workspaceHref(role,'资源广场'),true);setPage('资源广场');setOpenGroup('资源广场');setActiveAgent(target)}
 },[user.id]);
 function go(p:string,officialServiceId?:string){if(!courseNavigationGuard.current())return false;if(avatarLeaveGuard.current&&!avatarLeaveGuard.current())return false;p=canonicalPage(role,p);if(!getPage(role,p)||!canPage(user,role,p,store)){setDenied(true);return false}const selectedService=p==='记忆治理'?officialServiceId:undefined;const replace=p===page&&p==='记忆治理'&&!!memoryGovernanceServiceId;
  navigateTo(workspaceHref(role,p),replace,selectedService?{officialMemoryServiceId:selectedService}:replace?null:undefined);applyRoute(p,selectedService);setMobileNavOpen(false);return true}
 function navigate(p:string){setCatalogSession('');setCourseProductTarget(undefined);setCatalogKey('');setCatalogKind('全部');setCatalogQuery('');go(p)}
 function openMarketSession(sessionId:string){
  const session=marketSessions(store,{userId:user.id}).find(c=>c.id===sessionId);
  if(!session){setToast('会话不存在或无权访问');return}
  openMarketKey(session.agentKey,session.id);
 }
 function openMarketKey(key:string,sessionId=''){
  if(key.startsWith('course-service:')){setCourseServiceText('');setCourseSession(sessionId);setCourseServiceKey(key);return}
  if(key.startsWith('ticket:')){const [,owner,id,ticket]=key.split(':');navigateTo(avatarHref(owner,Number(id),ticket));return}
  if(page!=='资源广场')navigate('资源广场');setCatalogSession(sessionId);setCatalogKey(key);
 }
 function selectTeacherCourse(id:number){
  if(!data.courses.some(c=>c.id===id))return;
  setCourseId(id);setTeacherCourseReturn(r=>r&&r.page===page?{...r,id}:r);setTeacherWorkspaceReturn(r=>r&&r.page===page?{...r,courseId:id}:r);
 }
 function addTeachingAnswerToQA(draft:import('./course-qa').TeachingQASeed){
  const targetCourseId=draft.courseId||course.id;
  if(!data.courses.some(item=>item.id===targetCourseId)){setToast('当前课程不可用，问答未添加。');return}
  // Preserve the evidence and let the teacher choose the audience before enabling the answer.
  if(go('问答库')){
   setCourseId(targetCourseId);
   setTeacherQADraft(draft);
   setTeacherWorkspaceReturn({page:'问答库',courseId:targetCourseId});
  }
 }
 function selectAssignmentCourse(value:string){
  setWorkCourseFilter(value);if(value!=='全部')selectTeacherCourse(Number(value));
 }
 function navigateBusiness(p:string,target?:BusinessTarget){if(go(p))setBusinessTarget(target)}
 function openSkillAvatar(avatarId?: number) {
   if (!go('我的分身')) return;
   if (avatarId !== undefined && data.avatars.some(avatar => avatar.id === avatarId)) {
     setAvatarInitialTab('能力配置');
     setAvatarConfigId(avatarId);
   }
 }
 function openSavedNote(id:string){if(notesFor(store,user).some(n=>n.id===id)&&go('学习笔记'))setNoteDetailTarget(id)}
 function returnToTeacherWorkspace(){
  const id=teacherWorkspaceReturn?.courseId;
  if(id===undefined||!data.courses.some(c=>c.id===id))return;
  if(go('AI学习工作台'))setCourseId(id);
 }
 const allowedClasses=classesFor(store,user);
 const directory=directoryState(store),directoryMode=pageDirectoryMode(role,page);
 const managingDirectory=!store.school&&(directory?.partial||page==='用户管理'&&guestPartial(store))&&role==='管理端'&&['管理员账号','用户管理','课程与班级','组织管理'].includes(page);
 const changingDirectory=!store.school&&directory&&(directory.partial||directory.mode)&&directory.mode!==directoryMode;
 const identityPages=['用户管理','组织管理','用户与权限','课程与班级','班级与学生'];
 function saveStore(next:Store){
  if(next===store){setToast('操作未保存：请检查授权、班级成员或输入内容');return false}
  try{commitStore(next);return true}
  catch(e){
   setToast(e instanceof Error&&!(e instanceof DOMException)?e.message:'保存失败，请检查浏览器存储空间。');
   return false;
  }
 }
 const pageSpec=getPage(role,page);const pageGroup=getGroup(role,page);
 const childLabels:Record<string,string>={'内容审核':'作品公开审核','我的课程':'课程列表','我的分身':'分身列表','课程管理':'课程列表','作业与测验':'作业管理','用户与权限':'角色与权限','模型管理':'模型目录','积分与账务':'积分账户'};
 const teacherLabels:Record<string,string>={'AI学习工作台':'教学工作台','AI出题':'题库管理','学习笔记':'备课笔记','学习产物':'教学产物','实验积分':'教学积分'};
 const displayLabel=(title:string)=>translate(role==='管理端'?({'内容审核':'作品公开审核','人工受理台':'工单中心','场景路由':'模型分配','商品管理':'资源广场管理','知识库治理':'知识库管理','额度与兑换码':'积分发放'} as Record<string,string>)[title]||title:role==='教师端'?teacherLabels[title]||title:title);
 const childLabel=(title:string,group:string)=>displayLabel(title==='场景路由'?'模型分配':title==='内容审核'?'作品公开审核':title==='AI出题'?'题库管理':title!==group?title:childLabels[title]||title);
 const teachingCourseKey=(c:Course)=>store.school?JSON.stringify([assignmentCourseKey(c),c.semester]):assignmentCourseKey(c);
 const questionCourseOptions=[...new Map(data.courses.map(c=>[teachingCourseKey(c),c] as const)).values()];
 const questionCourse=questionCourseOptions.find(c=>teachingCourseKey(c)===teachingCourseKey(course))||questionCourseOptions[0];
 const courseDraftStart=useRef('');
 const [courseFormError,setCourseFormError]=useState('');
 const courseDialogRef=useDialogKeyboard(modal?.type==='course'||modal?.type==='courseInfo'?modal.type:false,()=>closeModal());
 const courseDirty=(modal?.type==='course'||modal?.type==='courseInfo')&&JSON.stringify(draft)!==courseDraftStart.current;
 courseNavigationGuard.current=()=>!courseNoteWriting.current&&(!courseNoteDraft||window.confirm('放弃尚未保存的笔记编辑？'))&&(!courseDirty||window.confirm('课程修改尚未保存，确认离开？'))&&(!brandLeaveGuard.current||brandLeaveGuard.current())&&(!experimentLeaveGuard.current||experimentLeaveGuard.current());

 const readingPaper=useRef<AbortController|null>(null),writingPaper=useRef(false);
 useEffect(()=>()=>readingPaper.current?.abort(),[store.school]);
 function assignmentBank(id:number){
  return store.school?schoolAssignmentBank(store.school,id):teacherQuestions(store,user,id);
 }
 function assignmentProblem(error:unknown){
  setToast(errorMessage(error));
  if(error instanceof TeachingError&&[401,403,404,409].includes(error.status))
   window.dispatchEvent(new Event('school-refresh'));
 }
 async function withPaper(summary:Work,show:(paper:Work)=>void){
  const me=store.school;
  if(!me){show(summary);return}
  readingPaper.current?.abort();
  const controller=readingPaper.current=new AbortController();
  try{
   const paper=await readSchoolWork(me,summary,controller.signal);
   if(controller.signal.aborted)return;
   setStore(old=>old.school===me?{...old,works:refreshedWorks([paper],old.works)}:old);
   show(paper);
  }catch(error){if(!controller.signal.aborted)assignmentProblem(error)}
 }
 async function submitSchoolPaper(build:()=>Parameters<typeof commitSchoolAssignment>[1],work?:Work,batchId?:string){
  const me=store.school;
  if(!me||writingPaper.current)return;
  writingPaper.current=true;
  try{
   const command=build();
   const context=command.kind==='batch'?{courseId:command.body.targets[0].courseId}:
    {courseId:work!.courseId,workId:work!.id,assignmentId:work!.assignmentId};
   await commitSchoolAssignment(me,command,context,batchId);
   if(command.kind==='submit')removeAnswerDraft(localStorage,user.id,work!);
   if(command.kind==='batch'){
    setWorkCourseFilter('全部');setWorkStatusFilter('全部');setAssignmentListVersion(v=>v+1);
   }
   if(command.kind!=='publish')setModal(null);
   setToast(command.kind==='publish'?'成绩已发布':'操作成功 · 数据已保存');
   window.dispatchEvent(new Event('school-refresh'));
  }catch(error){assignmentProblem(error)}
  finally{writingPaper.current=false}
 }
 function assignmentCourseOptions(){return [...new Map(data.courses.filter(canPublishCourseWork).map(c=>[teachingCourseKey(c),c] as const)).values()]}
 function assignmentCoursesFor(courseId:number){const selected=data.courses.find(c=>c.id===courseId&&canPublishCourseWork(c));if(!selected)return [];const key=teachingCourseKey(selected);return data.courses.filter(c=>canPublishCourseWork(c)&&teachingCourseKey(c)===key)}
 function changeAssignmentCourse(value:string){
  if(assignmentQuestions?.length&&!window.confirm('切换课程会清空已选题目，确定继续？'))return;
  setAssignmentQuestions([]);const selected=data.courses.find(c=>c.id===Number(value)&&canPublishCourseWork(c));setAssignmentClassIds(selected?[selected.classId]:[]);setDraft(d=>({...d,courseId:value,questionId:'',questionVersion:'',material:''}))
 }
 function open(type:string,title:string,initial:Record<string,string>={},id?:number,paper?:Work){
  if(writingPaper.current)return;
  if(!paper)readingPaper.current?.abort();
  if(store.school&&!paper&&['submit','review','detail'].includes(type)){
   const summary=data.works.find(w=>w.id===id);
   if(!summary){setToast('任务不存在或已失去访问授权。');return}
   void withPaper(summary,result=>open(type,title,initial,id,result));return;
  }
  setSubmitConfirmation(null);const picked=type==='assign'&&initial.questionId?assignmentBank(Number(initial.courseId||course.id)).find(q=>q.id===initial.questionId&&q.version===Number(initial.questionVersion)&&quizAssignmentEnabled(q)):undefined;setAssignmentQuestions(type==='assign'?(picked?[{question:picked.question,type:quizType(picked),sourceQuestion:{id:picked.id,version:picked.version},max:100}]:[]):null);const w=type==='submit'?(paper??data.works.find(w=>w.id===id&&w.status==='待提交')):undefined;const restored=w?readAnswerDraft(localStorage,user.id,w):{};const values={...restored,...initial};courseDraftStart.current=JSON.stringify(values);setCourseFormError('');setDraft(values);if(type==='assign'){const initialCourse=data.courses.find(c=>c.id===Number(initial.courseId||course.id)&&canPublishCourseWork(c));setAssignmentClassIds(initialCourse?[initialCourse.classId]:[])}setAnswerSaveStatus(Object.keys(restored).length?'已恢复本地草稿':'草稿尚未保存');setModal({type,title,id});setQuiz('');setFlash(false);setExpanded(false)}
 function change(k:string,v:string){setCourseFormError('');const next={...draft,[k]:v};setDraft(next);if(modal?.type==='submit'){const w=data.works.find(w=>w.id===modal.id);if(w)setAnswerSaveStatus(writeAnswerDraft(localStorage,user.id,w,next)?'草稿已自动保存':'草稿保存失败')}}
 function saveAnswerDraft(){const w=modal?.type==='submit'?data.works.find(w=>w.id===modal.id):undefined;if(!w)return false;const ok=writeAnswerDraft(localStorage,user.id,w,draft);setAnswerSaveStatus(ok?'草稿已保存':'草稿保存失败');return ok}
 function closeModal(){if(writingPaper.current)return;if((modal?.type==='course'||modal?.type==='courseInfo')&&JSON.stringify(draft)!==courseDraftStart.current&&!window.confirm('课程修改尚未保存，确认放弃？'))return;if(submitConfirmation){setSubmitConfirmation(null);return}if(modal?.type==='submit'&&Object.keys(draft).length&&!saveAnswerDraft()&&!window.confirm('草稿未能保存，关闭后可能丢失作答。确认离开？'))return;setModal(null)}
 function chooseCourse(c:Course){if(courseImageRequest||courseNoteBusy){setToast('请先完成当前操作。');return}if(c.id!==course.id&&question.trim()&&!window.confirm('切换课程会清除当前未发送的问题，是否继续？'))return;if(!data.courses.some(x=>x.id===c.id)){setToast('没有此课程的访问权限');return}if(!go('AI学习工作台'))return;setCatalogSession('');setCourseProductTarget(undefined);setCatalogKind('全部');setCatalogQuery('');if(c.id!==course.id){setCourseNoteDraft(null);courseNoteEditorRef.current=null;setInlineStudyQuiz(false);setInlineStudioQuiz(null);setStudyQuizTarget(undefined)}setFocusReviewOpen(false);setStudioFocus(null);setStudyStudioLaunch('');setCourseId(c.id);setSources(c.materials);if(c.id!==course.id)setQuestion('');setMode('课堂答疑')}
 async function openCourseNote(m:import('./identity').CourseChat){
  if(courseNoteWriting.current||!m.a||m.imageAttachment)return;
  const current=studyLatest.current,me=current.school;
  if(courseNoteDraft?.time===m.time&&courseNoteDraft.courseId===m.courseId)return;
  if(courseNoteDraft&&!window.confirm('放弃尚未保存的笔记编辑？'))return;
  if(me){
   if(!m.schoolDiscussionId){setToast('原课程答疑尚未确认，请重新打开后核对。');return}
   courseNoteWriting.current=true;setCourseNoteBusy(true);
   try{
    const view=await readCourseDiscussionNote(me,m.courseId,m.schoolDiscussionId);
    if(studyLatest.current.school!==me||studyCourseRef.current!==m.courseId)return;
    courseNoteEditorRef.current=null;
    setCourseNoteDraft({time:m.time,courseId:m.courseId,content:view.note&&!view.note.archived?view.note.text:view.answer,school:view});
   }catch(error){setToast(error instanceof Error?error.message:'无法读取原课程答疑。')}
   finally{courseNoteWriting.current=false;setCourseNoteBusy(false)}
  }else{
   const old=notesFor(current,user).find(n=>n.courseId===m.courseId&&n.chatSnapshot?.time===m.time);
   courseNoteEditorRef.current=null;setCourseNoteDraft({time:m.time,courseId:m.courseId,content:old?.content??m.a});
  }
 }
 async function saveCourseNoteDraft(){
  const draft=courseNoteDraft,current=studyLatest.current,me=current.school;
  if(!draft||courseNoteWriting.current||draft.courseId!==studyCourseRef.current)return;
  const content=(courseNoteEditorRef.current?editableHtmlToMarkdown(courseNoteEditorRef.current):draft.content).trim();
  if(!content||content.length>20000){setToast('笔记内容不能为空或超过 20000 字。');return}
  courseNoteWriting.current=true;setCourseNoteBusy(true);
  try{
   if(me){
    if(!draft.school){setToast('原课程答疑尚未确认，请重新打开后核对。');return}
    const note=await saveCourseDiscussionNote(me,draft.school,content);
    if(studyLatest.current.school!==me||studyCourseRef.current!==draft.courseId)return;
    setStore(s=>applyCourseDiscussionNote(s,note,me));
    window.dispatchEvent(new Event('school-assets-refresh'));
   }else{
    if(draft.school)return;
    const next=saveCourseChatNote(current,user,draft.courseId,draft.time,content);
    if(next===current&&!notesFor(current,user).some(n=>n.courseId===draft.courseId&&n.chatSnapshot?.time===draft.time&&n.content===content)){
     setToast('当前无法保存学习笔记，请重新打开原答疑。');return;
    }
    if(next!==current){persistEditorStore(next,current);studyLatest.current=next;setStore(next)}
   }
   courseNoteEditorRef.current=null;setCourseNoteDraft(null);setToast('已保存学习笔记。');
  }catch(error){setToast(error instanceof Error?error.message:'学习笔记保存失败，请重试。')}
  finally{courseNoteWriting.current=false;setCourseNoteBusy(false)}
 }
 async function send(override?:string,sourceOverride?:string[],forceImage=false){
  if(studySendingRef.current||courseImageRequest)return;
  const rawQ=(override??question).trim(),q=forceImage&&marketMediaIntent(rawQ)!=='image-generation'?'帮我生成一张'+rawQ+'的学习图片':rawQ;
  if(forceImage||marketMediaIntent(q)==='image-generation'){
   if(store.school){setToast('校园课程图片生成尚未开放。');return}
   const selected=listedMaterials(sourceOverride||sources,course.materials);
   if(!q||q.length>2000||!hasCourse||!selected.length||selected.length!==(sourceOverride||sources).length){setToast('课程模式生成图片需要选择有效的课程资料，并填写图片要求。');return}
   if(contentBlocked(store,q,'对话输入')){setToast('图片要求未通过当前安全规则，请调整后重试。');return}
   const targetId=course.id,sceneMode=mode,controller=beginStudy(targetId,q);let opened=false;
   try{
    const unavailable:string[]=[],loaded=await Promise.all(selected.map(async material=>{const asset=course.materialAssets?.[material];if(!asset)return undefined;try{const doc=await loadCourseFile(asset);return {material,assetId:asset.id,sections:doc.sections}}catch{unavailable.push(material);return undefined}}));
    if(controller.signal.aborted)return;
    if(unavailable.length){setToast('所选课程资料无法完整读取：'+unavailable.join('、')+'。请重新选择资料后再试。');return}
    const files=loaded.filter((item):item is NonNullable<typeof item>=>!!item),hits=teachingContext(files,q,{maxChars:6500,maxHits:8,excerptChars:700,maxPerSection:3});
    if(!hits.length||!teachingImageTopicMatches(q,hits)){setToast('课程模式只允许生成与当前课程资料相关的图片。所选资料没有找到这项图片内容的依据；请改成课程内主题，或切换到“自由对话”生成其他主题。');return}
    const evidence=hits.map(hit=>`【${hit.material} · ${hit.label}】${hit.excerpt}`).join('\n').slice(0,Math.max(0,1960-q.length)),billingPrompt=`用户要求：${marketMediaInput(q)||q}\n课程资料依据：\n${evidence}`;
    setCourseImageRequest({id:crypto.randomUUID(),courseId:targetId,question:q,prompt:marketMediaInput(q)||q,billingPrompt,hits,mode:sceneMode});opened=true;setToast('课程资料已匹配，正在生成图片…');
   }catch(error){if(!controller.signal.aborted)setToast(error instanceof Error?error.message:'读取课程资料失败，请重试。')}
   finally{finishStudy(targetId,q,opened)}
   return;
  }
  if(mode==='作业辅导'&&!homeworkContext){setToast(homeworkWork?'请先选择一道作业题再发送。':'请先选择一份作业再发送。');return}
  if(scene.actions.some(a=>a.prompt?.endsWith('：')&&a.prompt===q)){setToast('请在快捷提问后补充具体知识点或问题。');sceneInputRef.current?.focus();return}
  if(store.school){
   const me=store.school,target=course.id;
   if(!hasCourse||!q||q.length>2000||contentBlocked(store,q,'对话输入')){setToast('请填写有效的课程问题。');return}
   const controller=beginStudy(target,q),{signal}=controller;
   let success=false;
   try{
    if(mode!=='作业辅导'&&await publishedAnswer(me,target,q)){success=true;return}
    signal.throwIfAborted();
    if(mode!=='作业辅导'&&!(sourceOverride??sources).length)throw Error('请先选择学习来源');
    const model=sharedAI&&selectedStudentModel(store,user,mode as '课堂答疑',target,sharedAI);
    if(!model||!sharedAI)throw Error('暂无可用的平台模型，请联系管理员检查模型目录');
    let input:string;
    if(mode==='作业辅导'){
     if(!homeworkItem||!homeworkWork||!('revision' in homeworkWork)||typeof homeworkWork.revision!=='number'||homeworkWork.kind==='测验')
      throw Error('请先选择一道作业题再发送。');
     input=JSON.stringify({mode,question:q,sources:[],tutoring:{actor:studyActorKey(me),workId:homeworkWork.id,
      itemId:homeworkItem.id,revision:homeworkWork.revision,...(homeworkDraftAnswer?{answer:homeworkDraftAnswer}:{})}});
    }else{
     const selected=listedMaterials(sourceOverride??sources,course.materials);
     if(selected.length!==(sourceOverride??sources).length)throw Error('课程资料已更新，请重新选择。');
     const {hits,unavailable}=await searchCourseFiles(store,user,target,selected,q,{check:()=>signal.throwIfAborted()});
     if(unavailable.length)throw Error('课程资料已更新，请重新选择。');
     const candidates=studentAICandidates(store,user,target,q,hits);
     const messages=studentAIMessages(q,mode,candidates,undefined,course.name);
     input=messages.find(m=>m.role==='user')!.content;
    }
    await schoolStudyTurn(me,{courseId:target,modelId:model.id,revision:sharedAI.revision,input},signal,studyPreview.onDelta);
    success=true;
   }catch(e){if(!signal.aborted)setToast(e instanceof Error?e.message:'请从课程答疑核对回复。')}
   finally{finishStudy(target,q,success);window.dispatchEvent(new Event('school-turn'));creditsChanged()}
   return;
  }
  const courseAvatar=activeCourseAvatar(store,course.id);
  const model=selectedStudentModel(store,user,mode as '课堂答疑',course.id,sharedAI);
  if(!model||!studentModelReady(model,sharedAI)){
   if(mode==='作业辅导'&&homeworkContext){setToast('当前 AI 服务不可用，作业题不会发送到本地检索。请重新检查 AI 服务后再辅导。');return}
   if(courseAvatar){setToast('本课程已关联 '+courseAvatar.name+'，但当前 AI 模型不可用，暂时无法由课程分身回答。请检查模型连接或联系教师。');return}
   await sendLocal(q,sourceOverride);return
  }
  if(mode!=='作业辅导'&&!courseAvatar&&resolvePublishedCourseQA(store,user,course.id,q)){await sendLocal(q,sourceOverride);return}
  const selected=listedMaterials(sourceOverride||sources,course.materials);
  const homeworkOnly=mode==='作业辅导'&&!!homeworkContext;
  if(!q||q.length>2000||!hasCourse||!selected.length&&!homeworkOnly||selected.length!==(sourceOverride||sources).length){setToast(homeworkOnly?'请填写辅导问题并选择有效课程资料（作业题本身也会作为辅导依据）。':'请填写问题并选择有效课程资料');return}
  const sourceAssetVersions=Object.fromEntries(selected.map(material=>[material,course.materialAssets?.[material]?.id||'']));
  if(contentBlocked(store,q,'对话输入')){setToast('内容未通过当前安全规则，请调整后重试');return}
  const rates=modelPointRates(store,model.id);
  if(!rates){setToast('模型积分费率尚未配置');return}
  const courseAvatarVersion=courseAvatar?[courseAvatar.ownerId,courseAvatar.avatarId,courseAvatar.name,courseAvatar.personality.version].join(':'):'';
  const targetId=course.id,sceneMode=mode;
  const controller=beginStudy(targetId,q);let completed=false;
  try{
   if(controller.signal.aborted)return;
   const recentHistory=visibleCourseChats(store,user,targetId).filter(turn=>sceneMode==='作业辅导'
    ?turn.homeworkWorkId===homeworkWork?.id&&turn.homeworkItemId===homeworkItem?.id
    :turn.homeworkWorkId===undefined).slice(-3).map(turn=>({q:turn.q,a:turn.a,mode:turn.mode})),previousTurn=recentHistory.at(-1);
   const retrievalBase=isStudentAnswerFollowUp(q,sceneMode,previousTurn)?q+'\n'+previousTurn!.a.slice(0,2000):q;
    const retrievalQuestion=(retrievalBase+(sceneMode==='作业辅导'&&homeworkContext?'\n当前作业题：'+homeworkContext.question:'' )).slice(0,5000);
    const reviewRequest=isStudentComprehensiveReview(q,sceneMode)||isStudentTeacherQuizReview(q,sceneMode);
   const {hits,unavailable:failedMaterials,coverageScope}=await searchCourseFiles(store,user,targetId,selected,retrievalQuestion,{
    context:reviewRequest?{maxChars:12000,maxHits:24,excerptChars:800}:{},coverage:reviewRequest,check:()=>controller.signal.throwIfAborted()
   });
   if(courseAvatar&&failedMaterials.length){setToast('课程分身无法读取所选资料：'+failedMaterials.join('、')+'。请重新选择资料后再试。');return}
    const knowledgeRead=await readCourseKnowledge(store,user,targetId,retrievalQuestion,controller.signal);
    const candidates=studentAICandidates(knowledgeRead,user,targetId,retrievalQuestion,hits,courseAvatar,{comprehensiveReview:reviewRequest});
    const reviewScope=coverageScope?{...coverageScope,sentChunks:candidates.filter(candidate=>candidate.source.kind==='document').length,exhaustive:coverageScope.exhaustive&&candidates.filter(candidate=>candidate.source.kind==='document').length===coverageScope.sentChunks}:undefined;
    const memories=!store.school&&courseAvatar?recallInteractionMemory(store,courseAvatar.ownerId,courseAvatar.avatarId,{participantId:user.id,courseId:targetId}).map(memory=>memory.content):[];
     const prepNotes=teacherPublishedNotesForStudent(studyLatest.current,user,targetId,selected);
    const skillInstructions=courseAvatarSkillInstructions(knowledgeRead,targetId,courseAvatar,q);
     const teacherPlanNotes=prepNotes.filter(n=>learningNoteScene(n)===sceneMode);
     const messages=studentAIMessages(q,sceneMode,candidates,courseAvatar?.personality,course.name,memories,teacherPlanNotes.map(n=>[n.title,n.book,n.chapter,n.content].filter(Boolean).join('\n')),courseAvatar?.name,skillInstructions,recentHistory,reviewScope,sceneMode==='作业辅导'?homeworkContext:undefined),estimate=teachingQuote(messages,rates);
   if(!remoteAccountCredits&&Math.min(store.personal[user.id]?.points||0,spendablePoints(store.personal[user.id]?.ledger||[],targetId))<estimate){setToast('积分不足以覆盖本次预估费用，请联系教师');return}
   if(controller.signal.aborted||studyLatest.current!==store){setToast('课程数据已变化，请重新发送。');return}
   const {result,id:requestId,complete}=await requestStudentAI(model,messages,controller.signal,{courseId:targetId,authorizedCourseIds:courseIds(store,user),userId:user.id,shared:sharedAI,beforeDispatch:()=>requireCurrentResourceRead(store,user)},studyPreview.onDelta);
   if(controller.signal.aborted)return;
   const current=studyLatest.current;
   const latestCourse=current.courses.find(item=>item.id===targetId);
   if(!latestCourse||selected.some(material=>(latestCourse.materialAssets?.[material]?.id||'')!==sourceAssetVersions[material])){setToast('生成期间课程资料版本已更新，本次旧版本回答未保存，请重新发送问题。');return}
   const latestAvatar=activeCourseAvatar(current,targetId),latestAvatarVersion=latestAvatar?[latestAvatar.ownerId,latestAvatar.avatarId,latestAvatar.name,latestAvatar.personality.version].join(':'):'';
   const latestRead=await readCourseKnowledge(current,user,targetId,retrievalQuestion,controller.signal);
   if(controller.signal.aborted||studyLatest.current!==current)return;
   const latestSkillInstructions=courseAvatarSkillInstructions(latestRead,targetId,latestAvatar,q),latestKnowledge=studentAICandidates(latestRead,user,targetId,retrievalQuestion,hits,latestAvatar,{comprehensiveReview:reviewRequest}).filter(c=>c.source.kind==='avatarKnowledge');
   if(latestAvatarVersion!==courseAvatarVersion||JSON.stringify(latestSkillInstructions)!==JSON.stringify(skillInstructions)||JSON.stringify(latestKnowledge)!==JSON.stringify(candidates.filter(c=>c.source.kind==='avatarKnowledge'))){setToast('课程分身或挂载能力在生成期间发生变化，本次回答未保存，请重新发送问题。');return}
   let next=finishCourseKnowledge(current,latestRead,commitStudentAIAnswer(latestRead,user,{id:requestId,courseId:targetId,question:q,mode:sceneMode,sources:selected,sourceAssetVersions,candidates,modelId:model.id,modelFingerprint:JSON.stringify(model),result,homeworkWorkId:homeworkWork?.id,homeworkItemId:homeworkItem?.id},{remoteAccountCredits}));
   if(next===current){setToast('答疑未保存，资料权限或余额可能已变更。请核对积分用量后重试。');return}
   persistEditorStore(next,current);complete();studyLatest.current=next;setStore(next);completed=true;
  }catch(e){if(!controller.signal.aborted)setToast(courseAvatar?courseAvatar.name+' 暂时无法回复，未切换到原课程助手。请重试或联系教师。':e instanceof Error?e.message:'AI 答疑失败，问题已保留')}
  finally{finishStudy(targetId,q,completed);creditsChanged()}
 }
 async function sendLocal(q=question,sourceOverride?:string[]){const selected=listedMaterials(sourceOverride||sources,course.materials);if(studySendingRef.current)return;if(contentBlocked(store,q,'对话输入')){setToast('内容未通过当前安全规则，请调整后重试');return}if(!hasCourse){setToast('暂无授权课程');return}if(!q.trim())return;if(!selected.length||selected.length!==(sourceOverride||sources).length){setToast('请至少选择一项有效学习来源');return}const input={courseId:course.id,q,mode,sources:[...selected]};if(input.q.trim().length>2000){setToast('问题不能超过2000字');return}const controller=beginStudy(input.courseId,input.q);let completed=false;try{const qa=resolvePublishedCourseQA(store,user,course.id,q);const results=qa?undefined:await searchCourseFiles(store,user,input.courseId,selected,input.q,{check:()=>controller.signal.throwIfAborted()});if(controller.signal.aborted)return;if(results?.unavailable.length){setToast('部分资料读取失败，请取消选择无法读取的资料后重试。');return}const documentHit=results?.hit;if(!qa&&!documentHit){setToast('未找到直接相关原文，且 AI 服务当前不可用。请检查模型配置或稍后重试。');return}const payload={...input,documentHit};
 const next=recordCourseChat(store,user,payload);
 if(next===store){setToast('无法发送，请检查课程权限、资料或输入内容');return}
 setStore(s=>s===store?next:recordCourseChat(s,user,payload));
 completed=true}catch{setToast('资料读取或发送失败，请重试。问题已保留。')}finally{finishStudy(input.courseId,input.q,completed)}}
 function save(confirmed=false){if(!modal)return;const m=modal;const required=(k:string)=>!!draft[k]?.trim();if(m.type==='avatar'){if(!required('name'))return setToast('请输入分身名称');const a:Avatar={id:m.id||Date.now(),name:draft.name,intro:draft.intro||'',identity:draft.identity||'',style:draft.style||'',visibility:draft.visibility||'仅自己',consultation:draft.visibility==='公开'&&draft.consultation==='true'};setData(d=>({...d,avatars:m.id?d.avatars.map(x=>x.id===m.id?a:x):[...d.avatars,a]}))}
 else if(m.type==='course'){
  const name=draft.name?.trim()||'',classIds:string[]=JSON.parse(draft.classIds||'[]'),year=(draft.academicYear||'').trim().replace(/[-—]/g,'–');
  if(!name||name.length>80)return setCourseFormError('请输入不超过80字的课程名称。');
  if(!classIds.length||classIds.some(id=>!allowedClasses.some(c=>c.id===id)))return setCourseFormError('请选择至少一个有授权的班级。');
  if(!/^\d{4}–\d{4}$/.test(year)||Number(year.slice(5))!==Number(year.slice(0,4))+1||!['第一学期','第二学期'].includes(draft.semester))return setCourseFormError('请填写连续学年并选择学期。');
  const conflicts=classIds.filter(id=>store.courses.some(c=>c.classId===id&&c.name===name));
  if(conflicts.length)return setCourseFormError('以下班级已存在同名课程：'+conflicts.map(id=>allowedClasses.find(c=>c.id===id)?.name||id).join('、')+'。可在已有课程的班级教学计划中关联。');
  let next=addCourseForClasses(store,user,classIds,name,{academicYear:year,semester:draft.semester,courseIntro:draft.intro||''});
  if(next===store)return setCourseFormError('创建失败，请检查班级授权和课程信息。');
  if(draft.startNow==='true'){
   const created=next.courses.filter(c=>!store.courses.some(old=>old.id===c.id));
   for(const c of created){const started=setCourseTeachingStatus(next,user,c.id,'进行中');if(started===next)return setCourseFormError('开课失败，请检查班级授权。');next=started}
  }
  if(!saveStore(next))return
 }
 else if(m.type==='courseInfo'){
  const target=data.courses.find(c=>c.id===m.id);if(role!=='教师端'||!target)return setCourseFormError('课程不存在或已失去授权。');

  const name=draft.name?.trim()||'',year=draft.academicYear?.trim().replace(/[-—]/g,'–')||'';
  if(!name||name.length>80)return setCourseFormError('请输入不超过80字的课程名称。');
  if(store.courses.some(c=>c.id!==target.id&&c.classId===target.classId&&c.name===name))return setCourseFormError('该班级已存在同名课程，请修改名称。');
  if(!validTeachingDates(draft.teachingStartDate||'',draft.teachingEndDate||''))return setCourseFormError('请填写有效日期，计划结课日期不能早于开课日期。');
  if(!/^\d{4}–\d{4}$/.test(year)||Number(year.slice(5))!==Number(year.slice(0,4))+1||!['第一学期','第二学期'].includes(draft.semester))return setCourseFormError('请选择有效的学年与学期。');
  const next=updateCourseInformation(store,user,target.id,{name,academicYear:year,semester:draft.semester,courseIntro:draft.intro||'',teachingStatus:coursePhase(target),teachingStartDate:draft.teachingStartDate||'',teachingEndDate:draft.teachingEndDate||''});
  if(next===store)return setCourseFormError('保存失败，请检查课程授权、同名课程及关联班级权限。');setStore(next)
 }
 else if(m.type==='assign'){
  if(!required('title'))return setToast('请填写作业标题');
  if(!assignmentQuestions?.length)return setToast('请从课程题库至少选择一道题目');
  if(assignmentQuestions.reduce((sum,item)=>sum+Math.round(item.max*100),0)!==10000)return setToast('已选题目的分值合计须为 100 分');
  const baseCourse=data.courses.find(c=>c.id===Number(draft.courseId||course.id)&&canPublishCourseWork(c));
  if(!baseCourse)return setToast('课程已失效或无发布权限，请重新选择');
  const targets=assignmentCoursesFor(baseCourse.id).filter(c=>assignmentClassIds.includes(c.classId));
  if(!targets.length)return setToast('请至少选择一个授权班级');
  const allowed=new Map(assignmentBank(baseCourse.id).filter(quizAssignmentEnabled).map(q=>[q.id,q]));
  if(assignmentQuestions.some(item=>!item.sourceQuestion||allowed.get(item.sourceQuestion.id)?.version!==item.sourceQuestion.version))return setToast('有题目已失效或不允许用于作业，请移除后重新选择');
  const questions:AssignmentQuestionInput[]=assignmentQuestions;
  if(draft.dueAt&&(!Number.isFinite(Date.parse(draft.dueAt))||Date.parse(draft.dueAt)<=Date.now()))return setToast('截止时间已过或无效，请调整后再发布');
  if(targets.length!==assignmentClassIds.length)return setToast('课程分组或班级已变化，请重新选择。');
  const me=store.school;
  if(me)return void submitSchoolPaper(()=>({kind:'batch',body:assignmentBatch(me,baseCourse.id,targets.map(c=>c.id),draft,questions)}),undefined,draft.assignmentId);
  let next=store;const batchId=draft.assignmentId||crypto.randomUUID();
  for(const target of targets){
   const cls=store.classes.find(c=>c.id===target.classId),students=cls?.studentIds.filter(id=>store.users.some(x=>x.id===id&&x.role==='学生端'&&x.status==='启用'))||[];
   if(!students.length)return setToast((cls?.name||target.classId)+'没有启用学生，无法发布');
   const problem=assignmentReferenceIssue(next,target,questions);
   if(problem)return setToast((cls?.name||target.classId)+'发布失败：'+problem);
   const candidate=publishAssignment(next,user,target.id,draft.title,'',{kind:draft.kind==='测验'?'测验':'作业',dueAt:draft.dueAt,assignmentId:batchId+':'+target.id,questions});
   if(candidate===next)return setToast((cls?.name||target.classId)+'发布失败，请检查课程状态、题目或截止时间');
   next=candidate;
  }
  if(!saveStore(next))return;setToast('已向 '+targets.length+' 个班级发布'+(draft.kind==='测验'?'测验':'作业'));setWorkCourseFilter('全部');setWorkStatusFilter('全部');setAssignmentListVersion(v=>v+1)
 }
 else if(m.type==='submit'){
  const w=data.works.find(x=>x.id===m.id&&x.status==='待提交');
  if(!w||store.school&&!w.items?.length)return setToast('任务已提交或不可访问');
  const issue=submissionIssue(data.courses.find(c=>c.id===w.courseId),w.dueAt);
  if(issue)return setToast(issue);
  const total=w.items?.length||1,answered=w.items?.length?w.items.filter(q=>validItemAnswer(q,draft['answer:'+q.id])).length:Number(!!draft.answer?.trim());
  if(answered<total)return setToast('还有 '+(total-answered)+' 道题未作答，请检查后提交');
  const marked=Object.keys(draft).filter(k=>k.startsWith('mark:')&&draft[k]==='true').length;
  if(!confirmed){setSubmitConfirmation({id:w.id,total,marked});return}
  if(submitConfirmation?.id!==w.id)return;
  setSubmitConfirmation(null);
  if(store.school)return void submitSchoolPaper(()=>assignmentAction(w,'submit',draft),w);
  const next=w.items?.length
   ?submitAssignmentItems(store,user,w.id,Object.fromEntries(w.items.map(q=>[q.id,draft['answer:'+q.id]||''])))
   :updateScoped(store,user,d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,answer:draft.answer,status:'待批阅'}:x)}));
  if(!next.works.some(x=>x.id===w.id&&x.studentId===user.id&&x.status==='待批阅'))return setToast('任务已提交或不可访问');
  if(!saveStore(next)){
   setAnswerSaveStatus('提交失败，请重试');
   return;
  }
  removeAnswerDraft(localStorage,user.id,w);
 }
 else if(m.type==='review'){const w=data.works.find(x=>x.id===m.id);if(store.school&&!w?.items?.length)return setToast('请重新打开作业核对题目。');if(w?.items?.length){if(w.items.some(q=>!draft['grade:'+q.id]?.trim()))return setToast('请填写每题得分');if(store.school)return void submitSchoolPaper(()=>assignmentAction(w,'grade',draft),w);const grades=Object.fromEntries(w.items.map(q=>[q.id,{awarded:Number(draft['grade:'+q.id]),comment:draft['comment:'+q.id]||'',releaseAnswer:draft['release:'+q.id]==='true'}]));if(!saveStore(gradeAssignmentItems(store,user,w.id,grades,draft.comment||'')))return}else{const score=Number(draft.score);if(!draft.score?.trim()||!Number.isFinite(score)||score<0||score>100)return setToast('分数须为0至100');setData(d=>({...d,works:d.works.map(w=>w.id===m.id?{...w,score,comment:draft.comment||'',status:'待发布'}:w)}))}}
 else if(m.type==='points'){const n=Number(draft.amount);if(!/^\d+(?:\.\d{1,4})?$/.test(draft.amount?.trim()||'')||!Number.isFinite(n)||n<=0||n>1000000)return setToast('请输入大于0且不超过1000000的积分，最多四位小数');if(!draft.courseId)return setToast('请选择发放课程');if(!saveStore(grantPoints(store,user,draft.classId||'',n,Number(draft.courseId),draft.grantId,draft.recipientIds===undefined?undefined:draft.recipientIds.split(',').filter(Boolean))))return}
 else if(m.type==='deleteAvatar'){setData(d=>({...d,avatars:d.avatars.filter(a=>a.id!==m.id)}))}

 setModal(null);setToast('操作成功 · 数据已保存')
 }
 const field=(label:string,key:string,area=false)=> <label className="field">{label}{area?<textarea aria-label={label} value={draft[key]||''} onChange={e=>change(key,e.target.value)}/>:<input aria-label={label} value={draft[key]||''} onChange={e=>change(key,e.target.value)}/>}</label>;
 const metric=(label:string,value:string|number,sub:string)=><div className="metric"><span>{label}</span><strong>{value}</strong><small>{sub}</small></div>;
 const header=(title:string,desc:string,action?:React.ReactNode)=><div className="heading"><div><h1>{displayLabel(title)}</h1><p>{translate(desc)}</p></div>{action}</div>;
 const status=(s:string)=><span className={'status '+(s==='已发布'?'green':'')}>{s}</span>;
 const categoryNodes=categoryTree(store,featuredAgents);const agents=directoryFor(store,user,featuredAgents);useEffect(()=>{if(!activeAgent)return;const current=agents.find(a=>a.id===activeAgent.id);if(!current){setActiveAgent(null);setAgentQuestion('')}else if(JSON.stringify(current)!==JSON.stringify(activeAgent))setActiveAgent(current)},[activeAgent?.id,JSON.stringify(agents)]);const plazaKind=page==='资源广场'?'全部':resourceKindByPage[page];
 const filteredAgents=filterTreeDirectory(agents,plazaKind||category,selectedTrail(categoryNodes,plazaKind||category,categoryPath),agentQuery);
 const rooms=roomsFor(store,user,featuredAgents);

 function recordAgentMessage(_agent:DiscoverAgent,_q:string){setToast('请选择已发布服务后对话。');return false}
 function sendAgent(){if(!activeAgent||!agentQuestion.trim())return;if(!agents.some(a=>a.id===activeAgent.id)){setActiveAgent(null);setToast('分身不存在或访问权限已失效');return;}if(recordAgentMessage(activeAgent,agentQuestion))setAgentQuestion('')}

 const home=page.endsWith('驾驶舱');
 const [experimentOffset,setExperimentOffset]=useState(0);
 const pendingExperiments=useExperimentPage(store,user,{view:'pending',offset:experimentOffset,size:5},
  role==='学生端'&&(home||page==='我的课程'));
 const linkedExperiment=useExperimentPage(store,user,{view:'detail',runId:experimentReturn?.runId},role==='学生端'&&!!experimentReturn);
 const taskSource=pendingExperiments.data?.store??store,linkedSource=linkedExperiment.data?.store??store;
 const myExperimentAssignments=experimentAssignmentsFor(taskSource,user);
 const myExperimentRuns=experimentRunsFor(linkedSource,user);
 const pendingExperimentRuns=experimentRunsFor(taskSource,user).filter(r=>['待开始','进行中','需补充'].includes(r.status)&&!experimentSubmissionIssue(data.courses.find(c=>c.id===r.courseId),myExperimentAssignments.find(a=>a.id===r.assignmentId)?.dueDate));
 const homeQuiz=role==='学生端'?studentLearningSummary(store,user,data.courses.map(c=>c.id)).quiz:quizSummary([]);
 const homeInterventions=role==='学生端'?studyInterventionsFor(store,user).filter(x=>!x.completedAt):[];
 const pendingWorks=data.works.filter(w=>actionableWork(w,data.courses.find(c=>c.id===w.courseId)));
 const publishedWorks=data.works.filter(w=>w.status==='已发布');
 const allHomeReviews=role==='学生端'?reviewRows(store,user,user.id,data.courses.map(c=>c.id)):[];const homeReviews=allHomeReviews.filter(r=>r.status==='待复习'||r.status==='复习中');const homeVerification=allHomeReviews.filter(r=>r.status==='待自测验证');const reviewWorks=publishedWorks.filter(w=>w.score<60&&!allHomeReviews.some(r=>r.workId===w.id));

 function openTargetReview(c:Course,m?:string,row?:ReviewRow){chooseCourse(c);setMode('课后复习');if(m&&c.materials.includes(m))setSources([m]);if(row){setReviewTarget(row.id);setQuestion(('请带我复习这道题，并结合课程资料解释相关知识点。\n题目：'+row.title+'\n我的作答：'+row.answer).slice(0,2000))}}
 function openStudioReview(row:ReviewRow){const c=data.courses.find(c=>c.id===row.courseId),item=artifactsFor(store,user).find(a=>a.id===row.studioArtifactId&&a.courseId===row.courseId&&a.studio?.kind==='自测题');if(!c||!item){setToast('原自测产物已失效');return}chooseCourse(c);setMode('课后复习');if(row.material&&c.materials.includes(row.material))setSources([row.material]);beginInlineStudioQuiz(item.id,Math.max(0,Number(row.quizId?.split(':').pop())||0))}
 function beginInlineCourseQuiz(target:{material?:string;point?:string;materials?:string[];questionIds?:string[]}){setStudyQuizTarget(target);setInlineStudyQuiz(true);setInlineStudioQuiz(null);setStudyStudioOpen(false);setWorkbenchPane('chat')}
 function beginInlineStudioQuiz(artifactId:string,index:number){setInlineStudyQuiz(false);setInlineStudioQuiz({artifactId,index});setStudyStudioOpen(false);setWorkbenchPane('chat')}
 function openTargetQuiz(c:Course,m?:string,p?:string,ids?:string[]){const material=m&&c.materials.includes(m)?m:undefined;chooseCourse(c);setMode('课后复习');if(material)setSources([material]);const available=studentQuestions(store,user,c.id).filter(q=>ids?ids.includes(q.id):p?q.point===p&&(!material||q.material===material):material?q.material===material:true);if(available.length){beginInlineCourseQuiz({material,point:p,questionIds:ids?available.map(q=>q.id):undefined,materials:material&&!ids?[material]:undefined});return}if(ids){setToast('关联自测题已失效，请联系教师重新配置。');return}const ready=(material?[material]:c.materials).filter(x=>!!c.materialAssets?.[x]);if(ready.length){setSources(ready);setStudioFocus(p?{id:'target:'+p,point:p,material,question:p,testIds:[],status:'待复习'}:null);setStudyStudioOpen(true);setWorkbenchPane('studio');setStudyStudioLaunch(crypto.randomUUID());return}setToast('当前章节暂无可生成自测的原文，请先学习课程资料或联系教师发布题目。');setWorkbenchPane('source')}
 const avgScore=publishedWorks.length?publishedWorks.reduce((sum,w)=>sum+w.score,0)/publishedWorks.length:null;
 const [avatarProductId,setAvatarProductId]=useState<number|null>(null);
 const [ownPage,setOwnPage]=useState(1);
 const ownProducts=useProductPage(store,avatarProductId!==null?{kind:'public-avatar',owner:user.id,avatarId:avatarProductId,page:ownPage}:undefined);
 const personalAgents=agents.filter(a=>a.ownerId===user.id&&a.id.startsWith('personal-'));


 function ownAvatarProducts(id:number,source=store){
  const published=marketEntries(source,featuredAgents).filter(e=>e.ownerId===user.id&&e.avatarId===id);
  const courses=data.courses.flatMap(c=>{const e=courseServiceEntry(source,user,c.id);return e&&e.ownerId===user.id&&e.avatarId===id?[e]:[]});
  return [...published,...courses];
 }
 async function enterPersonalAgent(a:DiscoverAgent){
  if(a.ownerId!==user.id||a.avatarId===undefined){setToast('分身不存在或权限已失效');return}
  let source=store;
  if(ownProducts.paged)try{
   setOwnPage(1);
   source=await selectProductWindow({kind:'public-avatar',owner:user.id,avatarId:a.avatarId,page:1});
  }catch{setToast('目录读取失败，请重试。');return}
  const products=ownAvatarProducts(a.avatarId,source);
  if(!products.length){setToast('请先在智能服务中配置并发布该分身的服务。');navigate('技能商品');return}
  if(products.length===1){setCourseServiceText('');setCourseServiceKey(products[0].key);return}
  setAvatarProductId(a.avatarId);
 }
 function openHomeAgent(id:string,q=''){if(role!=='学生端'||!canPage(user,role,'学习驾驶仓',store)||!agents.some(a=>a.id===id)){setToast('会话对象不存在或权限已失效');return}const agent=agents.find(a=>a.id===id);if(agent?.courseId!==undefined){const entry=courseServiceEntry(store,user,agent.courseId);if(entry){setCourseServiceText(q);setCourseServiceKey(entry.key);return}setToast('本课程尚未发布课程专属服务');return}if(agent&&agent.ownerId!==user.id){const matches=marketEntries(store,featuredAgents).filter(e=>agent.ownerId?e.ownerId===agent.ownerId&&e.avatarId===agent.avatarId:e.products[0]?.skillId===agent.id);if(matches.length===1){setCourseServiceText(q);setCourseServiceKey(matches[0].key);return}setToast(matches.length?'请在资源广场选择具体服务':'该对象尚无已发布服务');return}if(!go('学习驾驶仓'))return;setHomeRoomId('');setHomeAgentIds([id]);setHomeQuestion(q)}
 useEffect(()=>{if(homeAgentIds.some(id=>!agents.some(a=>a.id===id))){setHomeAgentIds([]);setHomeQuestion('');return}try{sessionStorage.setItem('home-agent-selection:'+user.id,JSON.stringify(homeAgentIds))}catch{}},[user.id,homeAgentIds.join('|'),agents.map(a=>a.id).join('|')]);
 const chosenHomeAgents=agents.filter(a=>homeAgentIds.includes(a.id));
 const homeMemberKey=[...chosenHomeAgents.map(a=>a.id)].sort().join('|');
 const selectedRoom=rooms.find(r=>r.id===homeRoomId&&r.valid);const homeGroup=homeRoomId?selectedRoom:chosenHomeAgents.length>1?homeRoomFor(rooms,user,chosenHomeAgents.map(a=>a.id)):undefined;
 useEffect(()=>{if(homeRoomId&&!selectedRoom){setHomeRoomId('');setHomeAgentIds([]);setHomeQuestion('');return}try{sessionStorage.setItem('home-room-selection:'+user.id,homeRoomId)}catch{}},[user.id,homeRoomId,!!selectedRoom]);
 function chooseHomeRoom(id:string){const target=rooms.find(r=>r.id===id&&r.valid);if(!target)return;setHomeRoomId(id);setHomeAgentIds([]);setHomeQuestion('');setActiveGroupId(id)}
 const homeSingle=!homeRoomId&&chosenHomeAgents.length===1?chosenHomeAgents[0]:undefined;
 const homeSession=homeSingle?.avatarId!==undefined&&homeSingle.ownerId===user.id?memorySession(store,user,homeSingle.avatarId):undefined;const homeMessages=homeSingle?(agentChats[homeSingle.id]||[]):[];const homeGroupMessages=homeGroup?.valid?homeGroup.messages:[];
 useEffect(()=>{const el=homeHistoryRef.current;if(el)el.scrollTop=el.scrollHeight},[homeRoomId,homeMemberKey,homeMessages.length,homeGroupMessages.length,page]);
 function enterHomeConversation(){const q=homeQuestion.trim();if(!q||q.length>2000)return;if(homeSingle?.courseId!==undefined){const entry=courseServiceEntry(store,user,homeSingle.courseId);if(!entry){setToast('本课程尚未发布课程专属服务');return}setCourseServiceText(q);setCourseServiceKey(entry.key);setHomeQuestion('');return}if(homeSingle&&homeSingle.ownerId!==user.id){openHomeAgent(homeSingle.id,q);return}if(homeRoomId&&!selectedRoom)return;if(homeGroup){const id=homeGroup.id;if(sendRoomMessage(store,user,featuredAgents,id,q)===store){setToast('群聊授权已失效');return}setStore(s=>sendRoomMessage(s,user,featuredAgents,id,q));setActiveGroupId(id);setHomeRoomId(id);setHomeAgentIds([]);setHomeQuestion('');return}if(chosenHomeAgents.length>1){const id=crypto.randomUUID();const input={id,name:'',studentIds:[],agentIds:chosenHomeAgents.map(a=>a.id)};const created=createRoom(store,user,featuredAgents,input);if(!created.id){setToast('群聊创建失败，请检查授权');return}setStore(s=>{const next=createRoom(s,user,featuredAgents,input);return next.id?sendRoomMessage(next.store,user,featuredAgents,next.id,q):s});setActiveGroupId(id);setHomeRoomId(id);setHomeAgentIds([]);setHomeQuestion('');return}if(!chosenHomeAgents.length){setPickerOpen(true);return}if(homeSingle&&recordAgentMessage(homeSingle,q))setHomeQuestion('')}



 const studySuggestion=homeReviews.length?'优先处理待复习题目。':homeVerification.length?'完成关联题目复测，验证复习效果。':reviewWorks.length?'优先复习低分作业所属课程，再使用课程专属服务提问。':pendingWorks.length?'先完成待提交的作业，再根据结果复习。':publishedWorks.length?'查看已发布的成绩与评语，安排下一次复习。':'开始课程学习，完成首次作业或测验后查看学习反馈。';
 const startReview=(w:Work)=>{const target=data.courses.find(x=>x.id===w.courseId);if(target){chooseCourse(target);setMode('课后复习')}else{navigate('我的课程')}};
 const requestedTeacherCourse=role==='教师端'?(teacherCourseReturn?.page===page?teacherCourseReturn.id:teacherWorkspaceReturn?.page===page?teacherWorkspaceReturn.courseId:undefined):undefined; const teacherCourseUnavailable=requestedTeacherCourse!==undefined&&!data.courses.some(c=>c.id===requestedTeacherCourse); if(denied||!canPage(user,role,page,store))return <div className="denied-screen"><div className="auth-box"><h1>无权访问此页面</h1><p>当前身份：{user.name} · {role}。请返回授权工作空间，或退出后使用正确的角色登录。</p><div className="actions"><button className="primary" onClick={()=>go(firstPage(role))}>返回首页</button><button onClick={onLogout}>退出登录</button></div></div></div>;
 return <div className="layout">
  <div className="mobile-workspace-bar">
   <button ref={mobileToggleRef} className="mobile-nav-toggle" type="button" aria-label="打开导航菜单" aria-expanded={mobileNavOpen} aria-controls="workspace-sidebar" onClick={()=>{setMobileAccountOpen(false);setMobileNavOpen(true)}}><Menu size={21}/></button>
   <PlatformBrandMark brand={getPlatformBrand(store)} className="mark"/><div className="mobile-brand-copy"><b>{brandName(getPlatformBrand(store))}</b></div>
   <div className="mobile-header-tools">
    {role!=='管理端'&&<button className="mobile-notice-button" type="button" aria-label="消息通知" onClick={()=>{setMobileAccountOpen(false);board.open();setNoticeOpen(true)}}><Bell size={19}/>{store.school&&!board.ready?<span aria-label="公告未读数尚未确认">…</span>:unreadNotices>0&&<span>{unreadNotices}</span>}</button>}
    <div className="mobile-account" ref={mobileAccountRef}>
     <button ref={mobileAccountToggle} className="mobile-account-toggle" type="button" aria-label="账户菜单" aria-expanded={mobileAccountOpen} aria-controls="mobile-account-menu" onClick={()=>setMobileAccountOpen(!mobileAccountOpen)}><ProfilePhoto className="user-icon" photo={user.profilePhoto} name={user.name}/></button>
     {mobileAccountOpen&&<div className="mobile-account-menu" id="mobile-account-menu" aria-label="账户菜单">
      <div className="mobile-account-summary"><ProfilePhoto className="user-icon" photo={user.profilePhoto} name={user.name}/><span><b>{user.name}</b><small>{translate(role)} · {user.id}</small></span></div>
      <button type="button" onClick={()=>{setMobileAccountOpen(false);setProfileOpen(true)}}>查看个人账户</button>
      <div className="mobile-account-language"><span>界面语言</span><LanguageSwitch/></div>
      <button type="button" onClick={()=>{setMobileAccountOpen(false);if((!avatarLeaveGuard.current||avatarLeaveGuard.current())&&courseNavigationGuard.current())onLogout()}}><LogOut size={16}/>退出登录</button>
     </div>}
    </div>
   </div>
  </div>
  {mobileNavOpen&&<button className="mobile-nav-backdrop" type="button" aria-label="关闭导航菜单" onClick={()=>setMobileNavOpen(false)}/>}
  <aside id="workspace-sidebar" ref={mobileNavRef} className={mobileNavOpen?'mobile-nav-open':''} role={mobileNavOpen?'dialog':undefined} aria-modal={mobileNavOpen?true:undefined} aria-label={mobileNavOpen?'工作空间导航':undefined}>
   <button className="mobile-nav-close" type="button" aria-label="关闭导航菜单" onClick={()=>setMobileNavOpen(false)}><X size={20}/></button><div className="brand"><PlatformBrandMark brand={getPlatformBrand(store)} className="mark"/><div><b>{brandName(getPlatformBrand(store))}</b><small>{translate("AI 教学实训")}</small></div></div><div className="nav-label">{translate(role)} / {translate('工作空间')}</div><nav className="menu-scroll" aria-label={translate(role+'导航')}>{sidebarFor(role).map(g=>({...g,pages:g.pages.filter(p=>p.title!=='测试数据重置'&&canPage(user,role,p.title,store))})).filter(g=>g.pages.length>0).map(group=>{const isSingle=group.pages.length===1;const active=group.pages.some(p=>p.title===page);const expanded=openGroup===group.title;return <div className="menu-group" key={group.title}><button className={'nav '+(active?(isSingle?'active':'group-active'):'')} aria-current={isSingle&&active?'page':undefined} aria-expanded={isSingle?undefined:expanded} onClick={()=>isSingle?navigate(group.pages[0].title):setOpenGroup(expanded?'':group.title)}><span className="nav-icon" aria-hidden="true">{group.icon}</span><span className="nav-title">{displayLabel(group.title)}</span>{!isSingle&&<span className="nav-chevron" aria-hidden="true">{expanded?'⌄':'›'}</span>}</button>{!isSingle&&expanded&&<div className="nav-children">{group.pages.map(p=><button key={p.title} className={'subnav '+(p.title===page?'active':'')} aria-current={p.title===page?'page':undefined} onClick={()=>navigate(p.title)}><span className="sub-dot"/>{childLabel(p.title,group.title)}</button>)}</div>}</div>})}</nav>{role!=='管理端'&&<div className="student-nav-footer"><button className={'nav '+(page==='服务支持'?'active':'')} aria-current={page==='服务支持'?'page':undefined} onClick={()=>navigate('服务支持')}><span className="nav-icon" aria-hidden="true">☏</span><span className="nav-title">服务支持</span></button></div>}</aside><main><header><div className="crumb">{translate(role)} / {pageGroup&&pageGroup.title!==page?displayLabel(pageGroup.title)+' / ':''}{page==='积分与账务'?'积分账户':displayLabel(page)}</div><div className="top-right workspace-header-tools"><LanguageSwitch/><span className="header-tool-divider" aria-hidden="true"/>{role!=='管理端'&&<button className="notice-trigger" aria-label="消息通知" onClick={()=>{board.open();setNoticeOpen(true)}}><Bell size={17} aria-hidden="true"/><span className="notice-label">消息</span>{store.school&&!board.ready?<span className="notice-count" aria-label="公告未读数尚未确认">…</span>:unreadNotices>0&&<span className="notice-count">{unreadNotices}</span>}</button>}<div className="header-account-group"><button className="identity-chip" aria-label="查看个人账户" onClick={()=>setProfileOpen(true)}><ProfilePhoto className="user-icon" photo={user.profilePhoto} name={user.name}/><span>{user.name}<small>{translate(role)} · {user.id}</small></span></button><button className="logout-btn" aria-label="退出登录" title="退出登录" onClick={()=>{if((!avatarLeaveGuard.current||avatarLeaveGuard.current())&&courseNavigationGuard.current())onLogout()}}><LogOut size={16} aria-hidden="true"/><span>退出登录</span></button></div></div></header><div className={"content"+(page==="AI学习工作台"?" wb-content":"")}>{changingDirectory?<DirectoryGate key={page} user={user} mode={directoryMode}/>:teacherCourseUnavailable?<section className="empty" role="alert"><h2>该班课程已失去授权或已删除</h2><p>当前操作已暂停，请返回课程管理重新选择授权班级。</p><button onClick={()=>go(teacherWorkspaceReturn?.page===page?'AI学习工作台':'课程管理')}>{teacherWorkspaceReturn?.page===page?'返回教学工作台':'返回课程管理'}</button></section>:<>{avatarProductId!==null&&<AvatarProductPicker page={ownPage} total={ownProducts.page?.total} onPage={setOwnPage} entries={ownAvatarProducts(avatarProductId)} onClose={()=>setAvatarProductId(null)} onPick={key=>{setAvatarProductId(null);setCourseServiceText('');setCourseServiceKey(key)}}/>} <StudioTaskRunner key={'studio-tasks:'+user.id+':'+recovery} store={store} user={user} setStore={setStore} notify={setToast}/>{role==='学生端'&&page!=='沙盒工作区'&&experimentReturn?.page===page&&myExperimentRuns.some(r=>r.id===experimentReturn.runId)&&<div className="course-list-toolbar" style={{marginBottom:12}}><span className="muted">当前实验：{experimentReturn.title} · 操作完成后返回提交成果</span><button onClick={()=>{const target=experimentReturn;if(go('实验项目'))setExperimentTarget({courseId:target.courseId,runId:target.runId})}}>返回实验详情</button></div>}
 {role==='学生端'&&page==='学习驾驶仓'&&<div className="student-home student-home-v2 student-home-v3 student-home-premium student-home-chat">
 <HomeWelcome user={user} points={data.points} pointsLabel="实验积分总余额" onPoints={()=>navigate('实验积分')}/>
 <div className="home-chat-layout"><ConversationHome leaveGuard={avatarLeaveGuard} initialAvatarId={memoryAvatarLaunch} onInitialAvatarHandled={()=>setMemoryAvatarLaunch(undefined)} onBrowse={()=>navigate('资源广场')} store={store} user={user} setStore={setStore} platform={featuredAgents} initialRoomId={homeRoomId}/><div className="home-balanced home-quick-sidebar"><div className="home-column"><StudentTaskPanel experiments={pendingExperiments.partial?{count:pendingExperiments.data?.count??0,shown:pendingExperimentRuns.length,workCount:pendingWorks.length,offset:experimentOffset,change:setExperimentOffset}:undefined} onAssignments={()=>navigate('作业与测验')} onExperiments={()=>navigate('实验项目')} tasks={[
 ...pendingWorks.map(w=>({key:'work-'+w.id,title:w.title,description:w.course+' · 待提交作业',action:'去作答',run:()=>{navigate('作业与测验');open('submit',w.title,{},w.id)}})),
 ...pendingExperimentRuns.map(r=>({key:'exp-'+r.id,title:myExperimentAssignments.find(a=>a.id===r.assignmentId)?.title||'课程实验',description:(data.courses.find(c=>c.id===r.courseId)?.name||'课程')+' · '+r.status,action:'去实验',run:()=>{navigate('我的实验');setExperimentTarget({courseId:r.courseId,runId:r.id})}})),
 ...homeInterventions.map(t=>({key:'intervention-'+t.id,title:t.kind,description:(data.courses.find(c=>c.id===t.courseId)?.name||'课程')+' · 待反馈',action:'去处理',run:()=>{navigate('我的学情');setStudyCourseTarget(t.courseId);setStudyInterventionTarget(t.id)}}))
 ]}/><section className="home-panel home-priority-courses"><HomePanelHeading title="我的课程" icon={<HomeIcon kind="book"/>} count={data.courses.length} action={<button className="text-link" onClick={()=>navigate('我的课程')}>全部课程 →</button>}/>{data.courses.length?<div className="course-home-list">{data.courses.slice(0,3).map(c=><div className="course-home-row" key={c.id}><div className="course-symbol"><HomeIcon kind="book"/></div><div className="course-home-copy"><b>{c.name}</b><small className="home-course-teacher">{store.users.find(u=>u.id===c.teacherIds?.[0])&&<ProfilePhoto className="home-course-teacher-avatar" photo={store.users.find(u=>u.id===c.teacherIds?.[0])?.profilePhoto} name={store.users.find(u=>u.id===c.teacherIds?.[0])?.name||c.teacher}/>}{c.teacher} · {c.materials.length} 项资料</small></div><button onClick={()=>{setQuestion('');chooseCourse(c)}}>进入学习</button></div>)}</div>:<div className="home-empty">暂无授权课程，请联系教师分配班级。</div>}</section></div><div className="home-column"><StudentNoticePanel store={store} notices={store.notices.filter(n=>!n.withdrawnAt&&noticeClassIds(n).some(id=>allowedClasses.some(c=>c.id===id))).sort((a,b)=>b.id-a.id)} onOpen={id=>{setNoticeTarget(id);board.open();setNoticeOpen(true)}}/><section className="home-panel home-priority-advice"><HomePanelHeading title="学习建议" icon={<HomeIcon kind="advice"/>} action={<button className="text-link" onClick={()=>navigate('我的学情')}>我的学情 →</button>}/><div className="study-advice"><span>知识点自测</span><b>{homeQuiz.answered?'最近自测正确率 '+Math.round(homeQuiz.correct/homeQuiz.answered*100)+'%':'暂无自测评估数据'}</b></div><p className="home-hint">{homeQuiz.answered?'按各题最近一次作答统计，不代表全部知识点掌握率。':'完成自测后生成复习建议。'}</p>{homeReviews.slice(0,1).map(r=><div className="home-task-row" key={r.id}><span className="task-dot review"/><div><b>{r.title}</b><small>{data.courses.find(c=>c.id===r.courseId)?.name} · {r.status}</small></div><button onClick={()=>{const c=data.courses.find(c=>c.id===r.courseId);if(c){const next=saveReviewProgress(store,user,r.id,'start');if(next!==store)setStore(next);openTargetReview(c,r.material,r)}}}>去复习</button></div>)}{!homeReviews.length&&homeVerification.slice(0,1).map(r=><div className="home-task-row" key={r.id}><span className="task-dot review"/><div><b>{r.title}</b><small>已确认复习 · 待自测验证</small></div><button onClick={()=>{const c=data.courses.find(c=>c.id===r.courseId);if(c){if(r.studioArtifactId)openStudioReview(r);else openTargetQuiz(c,r.material,r.point,r.testIds)}}}>去自测</button></div>)}{!homeReviews.length&&!homeVerification.length&&reviewWorks.slice(0,1).map(w=><div className="home-task-row" key={w.id}><span className="task-dot review"/><div><b>{w.title}</b><small>{w.course} · {w.score} 分</small></div><button onClick={()=>{setQuestion('');startReview(w)}}>去复习</button></div>)}{!homeReviews.length&&!homeVerification.length&&!reviewWorks.length&&<div className="home-empty">{studySuggestion}</div>}</section></div></div></div></div>}
 {role==='学生端'&&page==='我的学情'&&<><StudyFeedback key={(studyCourseTarget||'all')+':'+studyWrongTarget} initialCourse={studyCourseTarget} initialIntervention={studyInterventionTarget} initialWrong={studyWrongTarget} onQuiz={openTargetQuiz} onStudioQuiz={openStudioReview} store={store} user={user} saveStore={saveStore} notify={setToast} onReview={openTargetReview} onGrades={filter=>{if(go('作业与测验')){setWorkCourseFilter(filter);setWorkStatusFilter('已出成绩')}}} onWork={(id,itemId)=>{const w=data.works.find(w=>w.id===id&&w.status==='已发布');if(w&&go('作业与测验')){setWorkCourseFilter(String(w.courseId));setWorkStatusFilter('已出成绩');const index=w.items?.findIndex(q=>q.id===itemId)??-1;open('detail',w.title,index>=0?{__current:String(index),__reviewItem:itemId!}:{},w.id)}}}/></>}
 {role==='教师端'&&page==='AI出题'&&<>{header(page,'按课程统一维护题库，同一门课程下的授权班级共用题目。',questionCourse?<select aria-label="题库所属课程" value={questionCourse.id} onChange={e=>selectTeacherCourse(Number(e.target.value))}>{questionCourseOptions.map(c=><option key={c.id} value={c.id}>{c.name}{c.academicYear?' · '+c.academicYear:''}{c.semester?' · '+c.semester:''}</option>)}</select>:null)}<TeacherQuiz key={questionCourse?.id||course.id} seedDraft={teacherQuizDraft} store={store} user={user} courseId={questionCourse?.id||course.id} setStore={setStore} notify={setToast} onAssignQuestion={q=>open('assign','布置课程作业',{courseId:String(questionCourse?.id||course.id),kind:'作业',title:q.point+'练习',questionId:q.id,questionVersion:String(q.version)})} onPublishQuizQuestion={q=>open('assign','发布课程测验',{courseId:String(questionCourse?.id||course.id),kind:'测验',title:(q.point||'课程')+'测验',questionId:q.id,questionVersion:String(q.version),assignmentId:crypto.randomUUID()})}/></>}
 {role==='教师端'&&page==='学情分析'&&<>{header(page,'按授权班级、课程及学生查看学习记录，发起教学干预。')}<TeacherStudyAnalysis key={studyCourseTarget??'all'} store={store} user={user} initialCourse={studyCourseTarget} initialView={studyViewTarget} onIntervention={(courseId,studentId,context)=>{if(go('教学干预'))setInterventionTarget({courseId,studentId,context})}} onAIInsight={(id,days)=>{if(data.courses.some(c=>c.id===id)&&go('AI学习工作台')){setCourseId(id);setStudyInsightTarget({courseId:id,days})}}}/></>}
 {role==='教师端'&&page==='教学干预'&&<>{header(page,'向指定学生或全班推送复习资料和定向答疑建议，跟踪学生反馈。')}<div className="actions study-intervention-back-actions"><button className="study-intervention-back" onClick={()=>{const id=interventionTarget?.courseId??studyCourseTarget,view=interventionTarget?.studentId&&interventionTarget.studentId!=='全部'?'student':'class';if(go('学情分析')){setStudyCourseTarget(id);setStudyViewTarget(view)}}}>← 返回学情分析</button></div><StudyFeedback key={interventionTarget?interventionTarget.courseId+'-'+interventionTarget.studentId:'interventions'} store={store} user={user} saveStore={saveStore} notify={setToast} teacherMode="intervention" initialCourse={interventionTarget?.courseId??studyCourseTarget} initialStudent={interventionTarget?.studentId} initialContext={interventionTarget?.context} initialKind={interventionTarget?.followUp?'定向答疑':undefined} onReview={()=>{}}/></>}

 {cockpitReturn&&page!=='教学驾驶舱'&&<button className="back-link" onClick={()=>go('教学驾驶舱')}>← 返回教学驾驶舱</button>}
 {role==='教师端'&&page==='会话工作区'&&<div className="teacher-conversation-page"><button className="back-link" onClick={()=>go('教学驾驶舱')}>← 返回教学驾驶舱</button><ConversationHome leaveGuard={avatarLeaveGuard} standalone initialAvatarId={memoryAvatarLaunch} onInitialAvatarHandled={()=>setMemoryAvatarLaunch(undefined)} initialRoomId={homeRoomId} store={store} user={user} setStore={setStore} platform={featuredAgents} onBrowse={()=>navigate('资源广场')} onManageGroups={()=>navigate('分组管理')}/></div>}
 {role==='教师端'&&page==='教学驾驶舱'&&<TeachingCockpit leaveGuard={avatarLeaveGuard} store={store} user={user} initialRoomId={homeRoomId} setStore={setStore} platform={featuredAgents} onNotice={classId=>open('notice','发布学习通知',classId?{classId}:{})} onWithdraw={id=>{const next=withdrawNotice(store,user,id);if(next===store){setToast('无法撤回，请检查通知权限');return}persistEditorStore(next,store);setStore(next);setToast('教学通知已撤回')}} onPage={(p,id,runId,status)=>{if(!go(p))return;setCockpitReturn(true);if(id!==undefined)setCourseId(id);if(p==='实验成果')setExperimentTarget({courseId:id,runId,status:status||'待验收'});if(p==='学情分析'||p==='教学干预')setStudyCourseTarget(id);if(p==='课程管理')setTeacherCourseFocus(id??null);if(p==='作业与测验'){setWorkCourseFilter(id===undefined?'全部':String(id));setWorkStatusFilter(status||(id===undefined?'全部':'待批阅'))}}} onWork={w=>{if(go('作业与测验')){setCockpitReturn(true);setWorkCourseFilter(String(w.courseId));setWorkStatusFilter('待批阅');open('review','教师批阅',{score:'',comment:''},w.id)}}} onFollowUp={(courseId,studentId)=>{if(go('教学干预')){setCockpitReturn(true);setInterventionTarget({courseId,studentId,followUp:true})}}}/> }
 {role==='管理端'&&page==='运营驾驶舱'&&(canManageAdminPage(store,user,'服务结算')?<TrainingStatistics store={store} user={user} navigate={navigate}/>:<section className="table-wrap"><h1>运营驾驶舱</h1><p className="muted">以下为当前账号可访问的菜单。</p><div className="actions">{sidebarFor('管理端').filter(g=>g.title!=='运营驾驶舱'&&g.pages.some(p=>p.title!=='测试数据重置'&&canPage(user,role,p.title,store))).map(g=><button key={g.title} onClick={()=>navigate(g.pages.find(p=>p.title!=='测试数据重置'&&canPage(user,role,p.title,store))!.title)}>{g.title}</button>)}</div></section>)}
 {home&&role==='学生端'&&<>{header(page,role==='学生端'?'欢迎回来，开始今天的学习与实训。':'查看教学与平台业务概况。',null)}<div className="hero"><div><span>AI TEACHING & LEARNING</span><h2>{role==='学生端'?'课程学习，分身陪伴':'统一管理 AI 教学资源'}</h2><p>课程学习、智能体实训与教学反馈</p>{role==='学生端'&&<button className="hero-link" onClick={()=>navigate('资源广场')}>探索资源 <span>→</span></button>}</div><div className="orb">✦</div></div><div className="metrics">{metric('课程数量',data.courses.length,'当前课程')}{metric('待批阅作业',data.works.filter(w=>w.status==='待批阅').length,'实时业务状态')}{metric('授权班级',allowedClasses.length,'当前数据范围')}{metric('学生钱包总余额',data.points.toFixed(4),'授权范围内积分余额')}</div><section><h2>课程与待办</h2><div className="cards">{data.courses.map(c=><article key={c.id}><div className="tile-icon">▤</div><h3>{c.name}</h3><p>{c.teacher} · {c.materials.length} 项学习资料</p><button onClick={()=>role==='学生端'?chooseCourse(c):navigate('课程与班级')}>{role==='学生端'?'进入学习':'进入管理'}</button></article>)}</div></section><section><h2>学习通知</h2>{data.notices.length?data.notices.map((n,i)=><p key={i} className="notice">{n}</p>):<p className="muted">暂无新通知</p>}</section></>}
 {role!=='管理端'&&<CourseServiceDialog key={'course-service:'+user.id} store={store} setStore={setStore} platform={featuredAgents} user={user} entryKey={courseServiceKey} sessionId={courseSession||undefined} initialText={courseServiceText} onClose={()=>{setCourseServiceKey('');setCourseSession('');setCourseServiceText('')}}/>}
 {role==='学生端'&&page==='我的课程'&&<StudentCourses teacherPhotoFor={c=>c.teacherIds?.map(id=>store.users.find(u=>u.id===id)?.profilePhoto).find(Boolean)} serviceFor={id=>courseServiceEntry(store,user,id)} courses={data.courses} classNameFor={id=>allowedClasses.find(b=>b.id===id)?.name||'授权课程'} pendingFor={id=>pendingWorks.filter(w=>w.courseId===id).length} experimentsFor={id=>pendingExperiments.data?.pendingByCourse.get(id)??pendingExperimentRuns.filter(r=>r.courseId===id).length} onStudy={(c,materials)=>{chooseCourse(c);if(materials)setSources(listedMaterials(materials,c.materials))}} onChat={c=>{const entry=courseServiceEntry(store,user,c.id);if(entry)setCourseServiceKey(entry.key);else setToast('本课程尚未发布课程专属服务，请联系授课教师')}} onWork={c=>{navigate('作业与测验');setWorkCourseFilter(String(c.id))}} onFeedback={c=>{navigate('我的学情');setStudyCourseTarget(c.id)}} onExperiment={c=>{navigate('我的实验');setExperimentTarget({courseId:c.id})}} detailId={courseDetailId} onDetail={setCourseDetailId} term={termFilter} onTerm={setTermFilter} query={courseQuery} onQuery={setCourseQuery}/>}
 {role==='教师端'&&teacherWorkspaceReturn?.page===page&&data.courses.some(c=>c.id===teacherWorkspaceReturn.courseId)&&<button className="back-link" onClick={returnToTeacherWorkspace}>← 返回教学工作台</button>}
 {role==='教师端'&&teacherCourseReturn?.page===page&&data.courses.some(c=>c.id===teacherCourseReturn.id)&&<button className="back-link" title={data.courses.find(c=>c.id===teacherCourseReturn.id)?.name} onClick={()=>{const id=teacherCourseReturn.id;if(go('课程管理'))setTeacherCourseFocus(id)}}>← 返回课程详情</button>}
 {page==='课程管理'&&role==='教师端'&&<TeacherCourseManagement onLinkAvatar={(ids,avatarId)=>{const next=setCourseAvatarLinks(store,user,ids,avatarId);if(next===store){setToast('关联未更新，请检查课程权限或分身状态');return false}if(!saveStore(next))return false;setToast(avatarId===null?'已解除分身关联':'课程分身已关联');return true}} store={store} user={user} initialCourseId={teacherCourseFocus}
 onCreate={()=>open('course','新增课程',{academicYear:currentAcademicYear(),semester:'第一学期',classIds:'[]'})}
 onEdit={c=>open('courseInfo','编辑课程信息',{name:c.name,academicYear:c.academicYear||'',semester:c.semester||'',intro:c.courseIntro||'',teachingStatus:coursePhase(c),teachingStartDate:c.teachingStartDate||'',teachingEndDate:c.teachingEndDate||''},c.id)}
 onPlans={async(id,plans)=>{if(store.school){setStore(await saveSchoolPlans(store.school,plans));setToast('班级教学计划已保存');return true}const next=saveCourseTeachingPlans(store,user,id,plans);if(next===store){setToast('教学计划未保存，请检查班级授权、日期或同名课程');return false}setStore(await persistResourceEdit(next,store));setToast('班级教学计划已保存');return true}}
 onUnlink={async id=>{const next=unlinkCourseTeachingPlan(store,user,id);if(next===store){setToast('解除失败，请检查课程授权');return false}setStore(await persistResourceEdit(next,store));setToast('已解除班级关联，历史记录已保留');return true}}
 onTransition={(id,to)=>{const next=setCourseTeachingStatus(store,user,id,to);if(next===store){setToast('状态未更新，请检查课程授权');return false}setStore(next);setToast(to==='已结束'?'课程已结课':'课程已开课');return true}}
 onSnooze={id=>{const next=snoozeCourseReminder(store,user,id);if(next!==store){if(store.school){void saveSchoolReminder(store.school,next.courses.find(c=>c.id===id)!).then(apply=>{setStore(apply);setToast('已延后至明天提醒')},e=>setToast(errorMessage(e)));return}setStore(next);setToast('已延后至明天提醒')}else setToast('提醒未延后，课程状态或授权可能已变更')}}
 onReminder={(id,kind,muted)=>{const next=setCourseReminderMuted(store,user,id,kind,muted);if(next!==store){if(store.school){void saveSchoolReminder(store.school,next.courses.find(c=>c.id===id)!).then(apply=>{setStore(apply);setToast(muted?'已关闭本班'+kind+'提醒':'已恢复本班'+kind+'提醒')},e=>setToast(errorMessage(e)));return}setStore(next);setToast(muted?'已关闭本班'+kind+'提醒，可在课程详情恢复':'已恢复本班'+kind+'提醒')}else setToast('提醒设置未更新，请检查课程权限')}}
 onCancelCourse={(id,reason)=>{const next=cancelCoursePlan(store,user,id,reason);if(next===store)return false;setStore(next);setToast('已取消本班安排，历史记录已保留');return true}}
 onRestoreCourse={id=>{const next=restoreCoursePlan(store,user,id);if(next===store)return false;setStore(next);setToast('本班课程已恢复');return true}}
 onDelete={id=>{const next=deleteCourse(store,user,id);if(next===store){setToast('课程无法删除，请检查关联记录和权限');return false}setStore(next);setToast('课程已删除，审计快照已保留');return true}}
 onNavigate={(p,id)=>{if(p==='技能商品'){if(!go(p))return;setCourseProductTarget(id);setTeacherCourseReturn({id,page:p});return}if(!go(p))return;setTeacherCourseReturn({id,page:p});setCourseId(id);if(p==='作业与测验'){setWorkCourseFilter(String(id));setWorkStatusFilter('全部')}if(p==='实验安排'||p==='实验成果')setExperimentTarget({courseId:id});if(p==='学情分析')setStudyCourseTarget(id)}}/>}
 {page==='教材与资料'&&role==='教师端'&&<TeacherCourseFiles key={course.id} store={store} user={user} courseId={course.id} onCourse={selectTeacherCourse} setStore={setStore} notify={setToast}/>}
 {page==='问答库'&&role==='教师端'&&<CourseQAPanel seedDraft={teacherQADraft} reference={teacherQAReference} store={store} user={user} courseId={course.id} onCourse={selectTeacherCourse} setStore={setStore} notify={setToast}/>}
 {role==='教师端'&&page==='AI学习工作台'&&<>
  {hasCourse?<TeacherTeachingWorkspace key={course.id} commitGraph={commitStore} leaveGuard={avatarLeaveGuard} initialStudyInsightDays={studyInsightTarget?.courseId===course.id?studyInsightTarget.days:undefined} saveStore={saveStore} store={store} user={user} course={course} courses={data.courses} onCourse={selectTeacherCourse} setStore={setStore} notify={setToast} initialTeacherStudioId={teacherStudioSource?.owner===user.id&&teacherStudioSource.courseId===course.id?teacherStudioSource.id:undefined} initialFreeAvatarId={teacherFreeAvatarId} initialFreeConversationKey={teacherFreeConversationKey} onCreateQuiz={draft=>{if(go('AI出题')){setCourseId(course.id);setTeacherQuizDraft(draft);setTeacherWorkspaceReturn({page:'AI出题',courseId:course.id})}}} onCreateQA={addTeachingAnswerToQA} onQA={(id,version)=>{if(go('问答库')){setCourseId(course.id);setTeacherQAReference({id,version});setTeacherWorkspaceReturn({page:'问答库',courseId:course.id})}}} onNote={id=>{if(notesFor(store,user).some(n=>n.id===id)&&go('学习笔记')){setNoteDetailTarget(id);setTeacherWorkspaceReturn({page:'学习笔记',courseId:course.id})}}} onTool={(p,id)=>{if(go(p)){setCourseId(id);setTeacherWorkspaceReturn({page:p,courseId:id});if(p==='作业与测验'){setWorkCourseFilter(String(id));setWorkStatusFilter(data.works.some(w=>w.courseId===id&&w.status==='待批阅')?'待批阅':'全部')}if(p==='学情分析')setStudyCourseTarget(id);if(p==='教学干预'){setStudyCourseTarget(id);setInterventionTarget({courseId:id,studentId:'全部'})}}}}/>:<section className="empty"><h1>教学工作台</h1><p>暂无授权课程，请联系管理员分配授课班级。</p></section>}
 </>}
 {role==='学生端'&&page==='AI学习工作台'&&!hasCourse&&<>{header(page,'暂无授权课程')}<section className="empty">请联系教师或管理人员分配课程班级。</section></>}
 {role==='学生端'&&page==='AI学习工作台'&&hasCourse&&<div className={"workbench-page student-workbench"+(studentWorkspaceMode==="自由对话"?" is-free-mode":"")}>{role==='学生端'&&<button className="back-link" onClick={()=>{navigate('我的课程');setCourseDetailId(course.id)}}>← 返回课程详情</button>}<StudentWorkbenchHeading store={store} course={course} courses={data.courses} onCourse={chooseCourse} mode={studentWorkspaceMode} onMode={next=>{setStudentWorkspaceMode(next);if(next==="自由对话"){setStudyStudioOpen(false);setStudyFocus(false);setInlineStudyQuiz(false);setInlineStudioQuiz(null);setFocusReviewOpen(false);setExamQuestionPicker(null);setStudioFocus(null);setStudyStudioLaunch("");setWorkbenchPreview(null)}}}/><StudentFreeConversation store={store} user={user} setStore={setStore} notify={setToast} active={studentWorkspaceMode==="自由对话"} initialAvatarId={memoryAvatarLaunch} onInitialAvatarHandled={()=>setMemoryAvatarLaunch(undefined)}/><div className="study-scene-bar"><span>学习场景</span><div className="tabs wb-learning-scenes" aria-label="学习场景">{modes.map(m=><button key={m} aria-pressed={mode===m} className={mode===m?'selected':''} onClick={()=>{setExamQuestionPicker(null);setFocusReviewOpen(false);setStudioFocus(null);setStudyStudioLaunch('');if(m!=='作业辅导')setHomeworkTutor(undefined);setMode(m)}}>{m}</button>)}</div><div className="study-scene-suggestions" aria-label="当前场景建议"><span className="study-suggestion-label">场景建议</span><p>{scene.guidance}</p></div></div><div className="wb-mobile-tabs" aria-label="工作台分栏">{([{key:"source",name:"学习来源"},{key:"chat",name:"AI对话"},{key:"studio",name:"Studio创作"}] as const).map(p=><button key={p.key} aria-pressed={workbenchPane===p.key} className={workbenchPane===p.key?"selected":""} onClick={()=>setWorkbenchPane(p.key)}>{p.name}</button>)}</div><div className={"workbench wb-pane-"+workbenchPane+(studyFocus?" wb-focus":"")+(studyStudioOpen?" wb-studio-open":"")}><section className="wb-sources"><div className="wb-panel-heading"><span className="study-panel-icon"><StudentWorkbenchIcon name="source"/></span><h2>学习来源</h2><span className="study-source-count">已选 {listedMaterials(sources,course.materials).length}/{course.materials.length}</span></div><KnowledgeGraphButton scope="course" store={store} user={user} courseId={course.id} onSource={name=>{setPreviewLabel(undefined);setWorkbenchPreview(name)}} onQuiz={questionIds=>beginInlineCourseQuiz({questionIds})}/>{course.materials.length>1&&<div className="study-source-actions"><button type="button" disabled={sources.length===course.materials.length} onClick={()=>setSources([...course.materials])}>全选</button><button type="button" disabled={!sources.length} onClick={()=>setSources([])}>清空选择</button></div>}<div className="wb-source-scroll"><StudentSourceList store={store} user={user} setStore={setStore} notify={setToast} course={course} selected={sources} onChange={setSources} onPreview={m=>{setPreviewLabel(undefined);setWorkbenchPreview(m)}} teacherNotes={prepNotes}/></div></section><section className="chat wb-chat"><div className="wb-assistant-heading"><span className="study-chat-icon"><StudentWorkbenchIcon name="chat"/></span><div><h2>{course.name+'学习工作台'}</h2><p className="muted">{mode} · 已选 {sources.length} 份资料</p><CourseAvatarBadge store={store} courseId={course.id}/></div><button type="button" className="wb-studio-toggle" aria-pressed={studyStudioOpen&&!studyFocus} onClick={()=>{setStudyFocus(false);setStudyStudioOpen(v=>studyFocus?true:!v)}}>{studyStudioOpen&&!studyFocus?"收起创作":"Studio 创作"}</button><button type="button" className="wb-focus-toggle" aria-pressed={studyFocus} onClick={()=>setStudyFocus(v=>!v)}>{studyFocus?"退出专注":"专注对话"}</button></div><div className="messages" ref={studyMessagesRef} role="log" aria-label="学习对话">{!courseMessages.length&&pendingStudy?.courseId!==course.id?<div className="study-chat-empty"><span><StudentWorkbenchIcon name="chat"/></span><strong>{mode}助手</strong><p>{course.welcome}<br/>选择资料后输入问题，或使用上方快捷提问。</p></div>:courseMessages.length?<div className="wb-welcome-line">{course.welcome}</div>:null}{courseMessages.map(m=><div data-study-turn key={m.time} id={'course-turn-'+m.time} tabIndex={-1} className={chatTurnTarget===m.time?'wb-target-turn':undefined}><div className="question">{m.q}</div><div className="answer study-answer-card"><div className="wb-answer-label"><StudentWorkbenchIcon name="chat"/><span>课程助手</span></div>{courseNoteDraft?.time===m.time&&courseNoteDraft.courseId===course.id?<div className="wb-note-editor"><ModelTestResponse text={courseNoteDraft.content} study citationKeys={m.aiCitationKeys} onCitation={key=>openStudentCitation(m,key)} editable className="wb-note-editor-content" editorElement={element=>{courseNoteEditorRef.current=element}} onEdit={element=>setCourseNoteDraft(current=>current?.time===m.time?{...current,content:editableHtmlToMarkdown(element)}:current)}/><div className="wb-note-editor-actions"><button type="button" disabled={courseNoteBusy} onClick={()=>{courseNoteEditorRef.current=null;setCourseNoteDraft(null)}}>取消</button><button type="button" className="primary" disabled={courseNoteBusy||!courseNoteDraft.content.trim()} onClick={()=>void saveCourseNoteDraft()}>保存学习笔记</button></div></div>:<ModelTestResponse text={m.a} study citationKeys={m.aiCitationKeys} onCitation={key=>openStudentCitation(m,key)}/>}{m.imageAttachment&&<AttachmentView attachment={m.imageAttachment}/>}{!store.school&&marketMediaIntent(m.q)==='image-generation'&&!m.imageAttachment&&<button type="button" className="wb-retry-image" disabled={studySending||!!courseImageRequest} onClick={()=>void send(m.q)}>重新尝试生成图片</button>}<StudentAICitations chat={m} store={store} user={user} onDocument={(material,label)=>{setPreviewLabel(label);setWorkbenchPreview(material)}}/><details className="study-selected-sources"><summary>本次选定资料 · {m.sources.length} 份</summary><p>{m.sources.join('、')}</p></details>{m.qaRef&&<small>课程问答库：{m.qaRef.question} · V{m.qaRef.version}</small>}{m.documentRef&&<small><button className="wb-citation" type="button" onClick={()=>{setPreviewLabel(m.documentRef!.label);setWorkbenchPreview(m.documentRef!.material)}}>原文出处：{m.documentRef.material} · {m.documentRef.label}</button></small>}<div className="study-answer-actions"><CourseQARequestButton turnId={m.schoolDiscussionId} store={store} user={user} courseId={course.id} turnTime={m.time} question={m.q} setStore={setStore} notify={setToast}/>{!courseNoteDraft&&<button type="button" disabled={courseNoteBusy||!!m.imageAttachment} onClick={()=>void openCourseNote(m)}>编辑学习笔记</button>}</div></div></div>)}{activeReview&&<div data-study-turn className="wb-review-context"><b>复习任务：{activeReview.title}</b><small>{activeReview.status}</small><small className="wb-review-disclaimer">{activeReview.status==='复习中'?(activeReview.testIds.length||activeReview.studioArtifactId?'完成复习只记录自我确认，仍需通过关联自测验证。':'完成复习只记录自我确认；暂无关联自测题，无法验证掌握。'):activeReview.status==='待自测验证'?'学生已确认完成复习，等待关联自测验证。':activeReview.status==='已完成复习'?'学生已确认完成复习；暂无关联自测题，无法验证掌握。':activeReview.status==='已通过自测'?'关联自测已通过，仅表示这道题答对。':''}</small><div className="actions">{activeReview.status==='复习中'&&<button onClick={()=>{const next=saveReviewProgress(store,user,activeReview.id,'finish');if(next!==store){setStore(next);setToast(activeReview.testIds.length||activeReview.studioArtifactId?'已记录你确认完成复习；请继续用关联自测验证。':'已记录你确认完成复习；暂无关联自测题，无法判断是否掌握。')}}}>确认完成复习</button>}{(activeReview.testIds.length>0||activeReview.studioArtifactId)&&activeReview.status!=='已通过自测'&&<button onClick={()=>{if(activeReview.studioArtifactId)openStudioReview(activeReview);else beginInlineCourseQuiz({questionIds:activeReview.testIds})}}>{activeReview.status==='待自测验证'?'开始验证':'针对性自测'}</button>}<button onClick={()=>{if(go('我的学情')){setStudyCourseTarget(course.id);setStudyWrongTarget(true)}}}>返回学情</button></div></div>}{focusReviewOpen&&<div data-study-turn className="wb-inline-focus-review"><FocusReviewPanel rows={focusReviews(store,user,course.id,sources)} hasSources={!!sources.length} busy={studySending} onClose={()=>setFocusReviewOpen(false)} onExplain={r=>{const m=selectedStudentModel(store,user,mode as '课堂答疑',course.id,sharedAI);if(!m||!studentModelReady(m,sharedAI)){setToast('AI 服务暂不可用，请先重新检查模型服务');return}if(question.trim()&&!window.confirm('替换当前未发送的问题并生成讲解？'))return;const prompt='请结合所选课程资料讲解我需要复习的知识点“'+r.point+'”。结合这道题说明易错原因，给出分步骤解释和一个例子：'+r.question+(r.answer?'；我的作答：'+r.answer:'');setFocusReviewOpen(false);void send(prompt,r.material&&course.materials.includes(r.material)?[r.material]:undefined)}} onMaterial={r=>{if(r.material&&course.materials.includes(r.material)){setPreviewLabel(undefined);setWorkbenchPreview(r.material)}}}/></div>}{inlineStudyQuiz&&studyQuizTarget&&<div data-study-turn className="wb-inline-quiz-turn"><div className="answer study-answer-card"><div className="wb-answer-label"><StudentWorkbenchIcon name="chat"/><span>针对性自测</span></div><StudentQuiz refreshPractice={refreshPractice} key={course.id+JSON.stringify(studyQuizTarget)} initialMaterial={studyQuizTarget.material} initialPoint={studyQuizTarget.point} materials={studyQuizTarget.materials} questionIds={studyQuizTarget.questionIds} store={store} user={user} courseId={course.id} setStore={setStore} notify={setToast}/><button type="button" onClick={()=>{setInlineStudyQuiz(false);setStudyQuizTarget(undefined)}}>结束自测</button></div></div>}{inlineStudioQuiz&&(()=>{const item=artifactsFor(store,user).find(a=>a.id===inlineStudioQuiz.artifactId&&a.courseId===course.id&&a.studio?.kind==='自测题');return item?<div data-study-turn className="wb-inline-quiz-turn"><div className="answer study-answer-card"><div className="wb-answer-label"><StudentWorkbenchIcon name="chat"/><span>原题复测</span></div><IndexedReview key={item.id+':'+inlineStudioQuiz.index} item={item} store={store} user={user} setStore={setStore} notify={setToast} initialQuizIndex={inlineStudioQuiz.index} retryQuiz onExit={()=>setInlineStudioQuiz(null)}/></div></div>:null})()}{pendingStudy?.courseId===course.id&&<div data-study-turn><div className="question">{pendingStudy.q}</div><ChatStreamPreview className="answer" stream={studyPreview} store={store}><div className="answer" role="status">正在准备回复…</div></ChatStreamPreview></div>}</div>{!store.school&&courseImageRequest?.courseId===course.id&&<ChatImageGeneration key={courseImageRequest.id} store={store} user={user} setStore={setStore} courseId={course.id} prompt={courseImageRequest.prompt} billingPrompt={courseImageRequest.billingPrompt} onCancel={()=>setCourseImageRequest(null)} onGenerated={(attachment,settledStore)=>{const next=commitCourseImageTurn(settledStore,user,{courseId:course.id,mode:courseImageRequest.mode,question:courseImageRequest.question,hits:courseImageRequest.hits,attachment});if(next===settledStore){void removeChatAttachment(attachment.id);setToast("图片已生成并结算，但课程资料版本或会话授权已变化，图片没有加入课程会话。");return}persistEditorStore(next,store);setStore(next);setToast("图片已加入会话");}}/>}<form className="wb-composer" onSubmit={e=>{e.preventDefault();send()}}>{mode==='作业辅导'&&<div className="wb-homework-context" aria-label="当前作业辅导"><div className="wb-homework-context-head"><div><small>当前辅导</small><b>{homeworkWork?homeworkWork.title:'选择一份作业'}</b></div>{homeworkWork&&<div className="wb-homework-context-actions"><button type="button" className="primary" onClick={openHomeworkAssignment}>{homeworkWork.status==='待提交'&&!submissionIssue(data.courses.find(c=>c.id===homeworkWork.courseId),homeworkWork.dueAt)?'去作答':homeworkWork.status==='已发布'?'查看成绩':'查看作答'}</button><button type="button" onClick={()=>{setHomeworkTutor(undefined);setQuestion('')}}>退出辅导</button></div>}</div>{homeworkWork?<>{homeworkItems.length>1?<label>选择题目<select aria-label="选择要辅导的作业题目" value={homeworkItem?.id||''} onChange={e=>setHomeworkTutor({workId:homeworkWork.id,itemId:e.target.value||undefined})}><option value="">请选择一道题</option>{homeworkItems.map((item,index)=><option key={item.id} value={item.id}>第 {index+1} 题 · {item.type||'简答题'} · {item.question.slice(0,56)}{item.question.length>56?'…':''}</option>)}</select></label>:<p>第 1 题 · {homeworkItems[0]?.type||'简答题'} · 满分 {homeworkItems[0]?.max??100} 分</p>}{homeworkItems.length>1&&!homeworkItem&&<small>选中一道题后，会显示针对这道题的辅导指令。</small>}</>:<label>选择作业<select aria-label="选择要辅导的作业" value="" onChange={e=>{const work=studentTutorWorks.find(item=>String(item.id)===e.target.value);if(work)startHomeworkTutor(work)}}><option value="">选择一份作业…</option>{studentTutorWorks.map(work=><option key={work.id} value={String(work.id)}>{work.course} · {work.title} · {work.items?.length||1} 题</option>)}</select>{!studentTutorWorks.length&&<small>目前没有可辅导的作业。可以先到「作业与测验」查看老师布置的任务。</small>}</label>}</div>}
{scene.actions.length>0&&<div className="wb-composer-prompts" aria-label={mode+"指令参考"}><span>试试这样问</span><div>{scene.actions.map(action=><button key={action.label} type="button" onClick={()=>useSceneAction(action)} disabled={studySending||mode==='考前冲刺'&&action.kind==='quiz'&&!openSelfTestQuestions.length}>{sceneActionLabel(action)}</button>)}</div></div>}{examQuestionPicker&&mode==='考前冲刺'&&<section className="wb-exam-question-picker" aria-label={examQuestionPicker.kind==='quiz'?'选择自测题目':'选择复习题目'}><header><div><b>{examQuestionPicker.kind==='quiz'?'选择自测题目':examQuestionPicker.kind==='bank'?'选择要梳理的题目':'选择要复习的错题'}</b><small>{examQuestionPicker.kind==='quiz'?'已默认选中本课程全部开放题目，可取消不想作答的题目后开始。':'勾选后确认，复习指令会填入下方输入框，不会自动发送。'}</small></div><button type="button" aria-label="关闭题目选择" onClick={()=>setExamQuestionPicker(null)}>×</button></header><div className="wb-exam-question-picker-list">{examQuestionPicker.kind!=='wrong'?openSelfTestQuestions.map(item=><label className="wb-exam-question-option" key={examKey(item)}><input type="checkbox" checked={visibleExamIds.includes(examKey(item))} onChange={event=>setExamQuestionPicker(current=>current?{...current,selectedIds:event.target.checked?[...current.selectedIds,examKey(item)]:current.selectedIds.filter(id=>id!==examKey(item))}:current)}/><span><b>{item.point}</b><small>{item.question}</small></span></label>):latestQuizSummary.wrong.map(item=><label className="wb-exam-question-option" key={item.id}><input type="checkbox" checked={visibleExamIds.includes(item.id)} onChange={event=>setExamQuestionPicker(current=>current?{...current,selectedIds:event.target.checked?[...current.selectedIds,item.id]:current.selectedIds.filter(id=>id!==item.id)}:current)}/><span><b>{item.point} · 错题</b><small>{item.question}</small></span></label>)}{!availableExamIds.length&&<p className="muted">题目已更新或不再开放，请关闭后重新进入。</p>}</div><footer><small>已选 {visibleExamIds.length} / {availableExamIds.length} 题</small><div><button type="button" disabled={!availableExamIds.length} onClick={()=>setExamQuestionPicker(current=>current?{...current,selectedIds:allExamSelected?[]:availableExamIds}:current)}>{allExamSelected?'清空选择':'全选'}</button><button type="button" onClick={()=>setExamQuestionPicker(null)}>取消</button><button type="button" className="primary" disabled={!visibleExamIds.length} onClick={confirmExamQuestionSelection}>{examQuestionPicker.kind==='quiz'?`开始自测（${visibleExamIds.length}题）`:'确认并填入指令'}</button></div></footer></section>}<textarea ref={sceneInputRef} aria-label="学习问题" maxLength={2000} placeholder={scene.placeholder} value={question} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/><div className="wb-composer-toolbar"><small className="study-compose-hint" role="status">{!store.school&&!sources.length&&!homeworkContext?"请先选择学习来源":studySending?"正在生成回复…":"Enter 发送 · Shift + Enter 换行"}</small><div className="wb-composer-actions"><button type="button" className="wb-image-generation-button" disabled={studySending||!question.trim()||!!courseImageRequest||!!store.school} title={store.school?"校园课程图片生成尚未开放。":"生成图片"} onClick={()=>void send(question,undefined,true)}>生成图片</button>{studySending?<button type="button" className="primary" title="服务端可能已完成调用并结算，请在积分用量中核对。" onClick={e=>{e.preventDefault();stopCourseObservation(store.school,course.id,studyAIAbort.current?.signal);studyAIAbort.current?.abort()}}>停止等待</button>:<button className="primary" disabled={!question.trim()||!!courseImageRequest||!store.school&&!sources.length&&!homeworkContext}>发送</button>}</div></div></form></section><section className="wb-studio"><button type="button" className="wb-studio-close" onClick={()=>setStudyStudioOpen(false)} aria-label="收起 Studio 创作">×</button><StudioWorkbench onNote={openSavedNote} key={course.id+':'+studyStudioLaunch} initialQuiz={!!studyStudioLaunch} store={store} user={user} setStore={setStore} notify={setToast} course={course} sources={studioFocus?.material?[studioFocus.material]:sources} focusGoal={studioFocus?.point} focusQuestion={studioFocus?.question} onFocusDone={()=>{setStudioFocus(null);setStudyStudioLaunch('')}} mode={mode} onCourseQuiz={()=>beginInlineCourseQuiz({})}/></section></div>{workbenchPreview&&course.materials.includes(workbenchPreview)&&<CourseDocumentPreview course={course} name={workbenchPreview} initialLabel={previewLabel} onClose={()=>setWorkbenchPreview(null)}/>}</div>}
 {!!plazaKind&&<div className="visitor-market internal-service-catalog">{catalogKey?<><button className="back-link" onClick={()=>setCatalogKey('')}>← 返回资源广场</button>{role==='学生端'||role==='教师端'?<StaffMarketWorkspace store={store} setStore={setStore} platform={featuredAgents} userId={user.id} entryKey={catalogKey} sessionId={catalogSession} onOpen={openMarketKey} onBrowse={()=>setCatalogKey('')}/>:<MarketConversation key={catalogSession||catalogKey} sessionId={catalogSession||undefined} store={store} setStore={setStore} platform={featuredAgents} principal={{userId:user.id}} entryKey={catalogKey}/>}</>:<>
 <MarketDirectory setStore={setStore} actorId={user.id} workspace={role==='学生端'||role==='教师端'} store={store} entries={marketEntries(store,featuredAgents)} kind={catalogKind} query={catalogQuery} setKind={setCatalogKind} setQuery={setCatalogQuery} onOpen={e=>{setStore(s=>recordMarketplaceEntry(s,e,user.id));setCatalogSession('');setCatalogKey(e.key)}} onManage={canPage(user,role,role==='管理端'?'商品管理':'技能商品',store)?()=>navigate(role==='管理端'?'商品管理':'技能商品'):undefined} onManageLabel={role==='管理端'?'前往服务管理':role==='学生端'||role==='教师端'?'管理我的服务':'前往智能服务'}/>{role!=='管理端'&&<ExternalPortal store={store} user={user}/>}</>}</div>}



 {role!=='管理端'&&page==='群聊'&&<DiscussionRooms store={store} user={user} setStore={setStore} notify={setToast} agents={agents} platform={featuredAgents} nodes={categoryNodes} activeId={activeGroupId||homeRoomId} onActive={setActiveGroupId} onHome={id=>{navigate(role==='教师端'?'教学驾驶舱':'学习驾驶仓');chooseHomeRoom(id)}}/>}
 {page==='我的分身'&&<>{avatarConfigId!==null&&data.avatars.some(a=>a.id===avatarConfigId)?<PersonalAvatarConfig key={avatarConfigId} initialTab={avatarInitialTab} onLeads={()=>navigate('线索管理')} store={store} user={user} setStore={setStore} notify={setToast} avatar={data.avatars.find(a=>a.id===avatarConfigId)!} leaveGuard={avatarLeaveGuard} onBack={()=>setAvatarConfigId(null)} onChat={()=>{const target=personalAgents.find(x=>x.id==='personal-'+avatarConfigId);if(target)enterPersonalAgent(target)}} onKnowledge={()=>navigate('知识库')} onSkills={()=>navigate('技能库')} onMemory={()=>navigate('记忆管理')} onVoices={()=>navigate('我的声音库')}/>:<PersonalAvatarList leaveGuard={avatarLeaveGuard} onSubmit={marketEnabled?(a,productId)=>{
   const target=marketWorkspace(store)?.state.avatars?.find(item=>item.avatarId===a.school?.avatarId&&
    item.avatarRevision===a.school.revision&&item.mountRevision===a.school.mountRevision);
   if(!target){setToast('分身或挂载已变更，请刷新后核对。');return}
   if(go('技能商品'))setAvatarProductTarget({avatarKey:publicationAvatarKey(target),productId});
  }:undefined} store={store} user={user} setStore={setStore} notify={setToast} onChat={id=>{const target=personalAgents.find(x=>x.id==='personal-'+id);if(target)enterPersonalAgent(target)}} onConfig={(id,_created,voiceSetup,initialTab)=>{setAvatarInitialTab(voiceSetup?'声音设置':initialTab||'基本信息');setAvatarConfigId(id)}}/>}</>}
 {(role==='学生端'||role==='教师端')&&['线索管理','经营看板','经营周报'].includes(page)&&<LeadWorkspace key={page} store={store} user={user} page={page} setStore={setStore} navigate={navigate} navigateBusiness={navigateBusiness} initialDetail={businessTarget?.page===page?businessTarget.id:undefined} initialStatus={businessTarget?.page===page?businessTarget.status:undefined}/>}
 {page==='作业与测验'&&<>{header(page,'查看教师发布的作业、测验、提交进度及成绩。',role==='教师端'?<button className="primary" disabled={!data.courses.some(canPublishCourseWork)} onClick={()=>open('assign','发布作业与测验',{courseId:workCourseFilter!=='全部'&&data.courses.some(c=>String(c.id)===workCourseFilter&&canPublishCourseWork(c))?workCourseFilter:String((canPublishCourseWork(course)?course:data.courses.find(canPublishCourseWork))?.id||''),kind:'作业',assignmentId:crypto.randomUUID()})}>＋ 发布作业与测验</button>:null)}<AssignmentList key={assignmentListVersion} store={store} user={user} courses={data.courses} works={data.works} courseFilter={workCourseFilter} onCourse={selectAssignmentCourse} statusFilter={workStatusFilter} onStatus={setWorkStatusFilter} onSubmit={w=>open('submit',w.title,{},w.id)} onReview={w=>open('review','教师批阅',{score:'',comment:''},w.id)} onPublish={w=>{if(window.confirm('确认发布该学生的最终成绩和评语？')){if(store.school)return void submitSchoolPaper(()=>assignmentAction(w,'publish'),w);setData(d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,status:'已发布'}:x)}));setToast('成绩已发布')}}} onTutor={w=>void withPaper(w,paper=>startHomeworkTutor(paper))} onDetail={w=>open('detail',w.title,{},w.id)}/></>}


 {role==='管理端'&&page==='商品管理'&&<ResourceProductManagement leaveGuard={avatarLeaveGuard} onManageMemory={id=>{go('记忆治理',id)}} store={store} user={user} agents={featuredAgents} setStore={setStore} notify={setToast}/>}
 {role==='管理端'&&page==='知识库治理'&&canManageAdminPage(store,user,page)&&<OfficialKnowledgePanel commitGraph={commitStore} leaveGuard={avatarLeaveGuard} store={store} user={user} setStore={setResourceAdmin} notify={setToast}/>}
 {role==='管理端'&&page==='声音库管理'&&canManageAdminPage(store,user,page)&&<VoiceManagement leaveGuard={avatarLeaveGuard} models={store.models} owner={user.id}/>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='服务结算'&&<SettlementWorkbench store={store} userId={user.id} admin setStore={setStore} notify={setToast} leaveGuard={avatarLeaveGuard}/>}


 {(role==='学生端'||role==='教师端')&&page==='服务结算'&&<SettlementWorkbench store={store} userId={user.id} onSession={openMarketSession}/>}
 {(role==='学生端'||role==='教师端')&&page==='技能商品'&&<TrainingCommerce key={page+String(courseProductTarget)+JSON.stringify(avatarProductTarget)} initialAvatarKey={avatarProductTarget?.avatarKey} initialEditId={avatarProductTarget?.productId} initialCourseId={courseProductTarget} store={store} user={user} page={page} setStore={setStore} notify={setToast} navigate={navigate} initialDetail={businessTarget?.page===page?businessTarget.id:undefined} initialStatus={businessTarget?.page===page?businessTarget.status:undefined}/>}
 {role!=='管理端'&&page==='技能库'&&<><StudentSkillsPanel store={store} user={user} setStore={setStore} notify={setToast} onAvatars={openSkillAvatar} onNavigate={navigate} leaveGuard={avatarLeaveGuard}/></>}
 {role!=='管理端'&&page==='记忆管理'&&(remoteMemory?<RemoteMemory key={user.id} user={user} store={store}/>:<>{header(page,'查看自动整理的分身互动记忆，按互动对象和会话类型筛选。')}<MemoryPanel store={store} user={user} setStore={setStore} notify={setToast} interactionContent={<InteractionMemoryPanel store={store} user={user} setStore={setStore} notify={setToast}/>} /></>)}
 {role!=='管理端'&&page==='我的声音库'&&<VoiceLibraryPanel leaveGuard={avatarLeaveGuard}/>}
 {role!=='管理端'&&page==='知识库'&&<KnowledgePanel commitGraph={commitStore} leaveGuard={avatarLeaveGuard} store={store} user={user} setStore={setStore} notify={setToast} onAvatars={()=>navigate('我的分身')}/>}
 {role!=='管理端'&&page==='学习产物'&&<>{header(page,'查看和再次使用学习过程中生成的成果。')}<LearningArtifactPanel key={artifactDetailTarget||'artifact-list'} initialDetail={artifactDetailTarget} store={store} user={user} setStore={setStore} notify={setToast} onNavigate={navigate} onTeacherStudioSource={(courseId,id)=>{if(role!=='教师端'||!data.courses.some(c=>c.id===courseId)||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)){setToast('原对话已不可访问');return}if(go('AI学习工作台')){selectTeacherCourse(courseId);setTeacherStudioSource({owner:user.id,courseId,id})}}} onChat={(courseId,turnId)=>{const c=data.courses.find(c=>c.id===courseId),m=visibleCourseChats(store,user,courseId).find(m=>m.time===turnId);if(c&&m){chooseCourse(c);setMode(m.mode);setSources(m.sources);setChatTurnTarget(turnId)}else setToast('原对话已不可访问')}} onAdjustSource={(c,materials)=>{chooseCourse(c);setSources(materials);setWorkbenchPane('source')}} onQuizReport={courseId=>{if(role==='学生端'&&go('我的学情'))setStudyCourseTarget(courseId);else if(role==='教师端')setToast('教学端请在学情分析查看学生结果')}} onNote={openSavedNote} onExperiment={(courseId,runId)=>{if(go('我的实验'))setExperimentTarget({courseId,runId})}} onReview={(c,materials,item)=>{chooseCourse(c);setMode('课后复习');setSources(materials);setQuestion(('请基于以下学习成果继续讲解：'+item.title+'\n'+studioReviewText(item)).slice(0,2000))}}/></>}
 {role!=='管理端'&&page==='学习笔记'&&<>{header(page,'记录学习内容，整理个人知识。')}<LearningNotePanel initialCourseId={teacherWorkspaceReturn?.page===page?teacherWorkspaceReturn.courseId:undefined} onWorkspaceBack={teacherWorkspaceReturn?.page===page?returnToTeacherWorkspace:undefined} key={user.id+':'+(noteDetailTarget||'note-list')} initialDetail={noteDetailTarget} onTeacherStudioSource={(courseId,id)=>{if(role!=='教师端'||!data.courses.some(c=>c.id===courseId)||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)){setToast('原对话已不可访问');return}if(go('AI学习工作台')){selectTeacherCourse(courseId);setTeacherStudioSource({owner:user.id,courseId,id})}}} onArtifact={id=>{if(artifactsFor(store,user).some(a=>a.id===id)&&go('学习产物'))setArtifactDetailTarget(id)}} store={store} user={user} setStore={setStore} notify={setToast} onAvatars={id=>{if(go('我的分身')&&id!==undefined){setAvatarInitialTab('能力配置');setAvatarConfigId(id)}}} onReview={(c,materials)=>{setQuestion('');chooseCourse(c);setMode('课后复习');setSources(materials)}}/></>}
 {role==='教师端'&&page==='课程积分发放'&&<TeacherCourseCreditPanel store={store} user={user} setStore={setStore} notify={setToast}/>}
 {(role==='学生端'&&page==='实验积分'||role==='教师端'&&page==='个人积分')&&<StudentWallet store={store} user={user} setStore={setStore} notify={setToast}/>}
 {role!=='学生端'&&['实验积分'].includes(page)&&<ScopedLedgerPage store={store} user={user} page={pointPage} course={pointCourse} direction={pointDirection} query={pointQuery}>
  {({current,pages:totalPages,rows:filtered,total},totals,status)=><>{header(page,role==='教师端'?'按授权课程发放教学积分，查看发放及使用流水。':'查看实验积分余额及学习使用明细。',role==='教师端'?<button className="primary" disabled={!data.courses.length} onClick={()=>open('points','发放实验积分',{amount:'',classId:data.courses[0]?.classId||'',courseId:String(data.courses[0]?.id||''),grantId:crypto.randomUUID()})}>发放积分</button>:null)}<div className="metrics">{metric(role==='教师端'?'授权班级净积分变化':role==='管理端'?'师生积分总余额':'可用积分',data.points.toFixed(4),role==='教师端'?'按授权班级统计发放及使用':'教学实验积分')}{metric('累计收入',(totals.incomeUnits/10000).toFixed(4),'当前授权流水')}{metric('累计使用',(totals.expenseUnits/10000).toFixed(4),'当前授权流水')}{metric('流水记录',totals.count,'当前授权范围')}</div><section className="table-wrap"><div className="course-list-toolbar"><h2>积分明细 <span>{total}</span></h2><div className="course-filters"><select aria-label="积分所属课程" value={pointCourse} onChange={e=>{setPointCourse(e.target.value);setPointPage(1)}}><option>全部</option><option>未关联</option>{totals.courseIds.map(id=><option key={id} value={id}>{store.courses.find(c=>c.id===id)?.name||'课程 '+id}</option>)}</select><select aria-label="积分收支" value={pointDirection} onChange={e=>{setPointDirection(e.target.value);setPointPage(1)}}>{['全部','收入','支出'].map(d=><option key={d}>{d}</option>)}</select><input aria-label="搜索积分流水" placeholder="搜索业务或学生" value={pointQuery} onChange={e=>{setPointQuery(e.target.value);setPointPage(1)}}/></div></div>{status}<table><thead><tr><th>{role==='管理端'?'账户':'学生'}</th><th>业务说明</th><th>关联课程</th><th>积分变化</th><th>记录时间</th></tr></thead><tbody>{filtered.map((l,i)=><tr key={(l.ownerId||user.id)+'-'+l.id+'-'+i}><td>{store.users.find(u=>u.id===l.ownerId)?.name||l.ownerId}</td><td>{l.reason}</td><td>{(l.courseId??l.grantCourseId)?store.courses.find(c=>c.id===(l.courseId??l.grantCourseId))?.name||'历史课程':'—'}</td><td>{l.amount>0?'+':''}{l.amount.toFixed(4)}</td><td>{l.id>1000000000000?new Date(l.id).toLocaleString('zh-CN'):'—'}</td></tr>)}</tbody></table>{!status&&!total&&<p className="empty">暂无匹配流水</p>}<div className="points-pagination"><span>共 {total} 条 · 第 {current}/{totalPages} 页</span><button disabled={current<=1} onClick={()=>setPointPage(current-1)}>上一页</button><button disabled={current>=totalPages} onClick={()=>setPointPage(current+1)}>下一页</button></div></section><p className="muted">当前课程发放记录关联课程及班级，积分计入学生可用余额，课程名称保留在流水中；商品会话按 Token 计费。</p></>}
 </ScopedLedgerPage>}
 {role==='管理端'&&page==='记忆治理'&&canManageAdminPage(store,user,page)&&(memoryGovernanceServiceId?<>{header(page,'当前选中的官方分身。')}<section className="profile-panel" aria-label="官方分身记忆"><h2>官方分身记忆</h2><p className="muted">此官方分身的正式访客互动记忆尚未开放，不展示全校或其他分身的记忆数据。</p><button onClick={()=>go('商品管理')}>返回商品管理</button></section></>:remoteMemory?<RemoteMemory key={user.id} user={user} store={store}/>:<>{header(page,'管理记忆引擎配置及授权范围内的记忆记录。')}<MemoryGovernance key={memoryGovernanceServiceId||user.id} initialOfficialServiceId={memoryGovernanceServiceId} store={store} user={user} setStore={setStore} notify={setToast}/></>)}
 {role==='管理端'&&page==='技能管理'&&canManageAdminPage(store,user,page)&&<Studio openModels={()=>go('模型管理')} key={user.id} store={store} user={user} setStore={setResourceAdmin} notify={setToast} leaveGuard={avatarLeaveGuard}/>}
 {role==='管理端'&&page==='MCP工具管理'&&canManageAdminPage(store,user,page)&&<>{header(page,'管理外部 MCP 服务与工具授权。')}<McpManagementPanel store={store} user={user} setStore={setResourceAdmin} notify={setToast}/></>}
 {role==='管理端'&&page==='模型管理'&&canManageAdminPage(store,user,page)&&<>{header(page,'管理模型接入、服务配置与模型目录。')}<ModelManagement store={store} user={user} setStore={setStore} notify={setToast}/><GrsaiExportPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}
 {role==='管理端'&&page==='品牌与语言'&&<PlatformBrandPanel store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={brandLeaveGuard}/>}
 {role==='管理端'&&page==='全局配置'&&<RuntimeConfigPanel store={store} user={user} setStore={setStore} notify={setToast} navigate={navigate} leaveGuard={brandLeaveGuard}/>}
 {managingDirectory&&<DirectoryManager key={user.id+':'+page} store={store} user={user} page={page} setStore={setStore}/>}
 {!managingDirectory&&role==='管理端'&&page==='管理员账号'&&<AdminAccounts store={store} user={user} setStore={setStore} notify={setToast}/>}
 {!managingDirectory&&identityPages.includes(page)&&<IdentityPanel key={page+(organizationTarget?.page===page?organizationTarget.id:'')} organizationTarget={organizationTarget} organizationView={organizationTarget?.page==='组织管理'?organizationView.current:undefined} onOrganizationRecords={(target,id,view)=>{if(go(target)){organizationView.current=view;setOrganizationTarget({page:target,id})}}} onOrganizationBack={()=>{if(go('组织管理'))setOrganizationTarget({page:'组织管理',id:''})}} store={store} user={user} page={page} setStore={setStore} notify={setToast} onAdmin={()=>navigate('管理员账号')} initialClassId={teacherCourseReturn?.page==='班级与学生'?data.courses.find(c=>c.id===teacherCourseReturn.id)?.classId:undefined}/>}
 {role!=='管理端'&&page==='个人设置'&&<PersonalSettings store={store} user={user} setStore={setStore}/> }

 {role!=='管理端'&&page==='我的反馈与申诉'&&<>{header(page,'提交反馈或申诉，查看处理结果。')}<FeedbackPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}
 {role!=='管理端'&&page==='服务支持'&&<>{header(page,'提交咨询、报修，查看处理记录。')}<ServicePanel store={store} user={user} setStore={setStore} notify={setToast}/><button onClick={()=>navigate('我的反馈与申诉')}>我的反馈与申诉</button></>}
 {role==='管理端'&&page==='支付与充值'&&canManageAdminPage(store,user,page)&&<PaymentAdmin store={store} user={user}/>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='额度与兑换码'&&<CreditWorkspace store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={avatarLeaveGuard}/>}
 {role==='管理端'&&page==='积分与账务'&&canPage(user,role,page,store)&&<CreditAccounts store={store} user={user} setStore={setStore} notify={setToast}/>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='对账管理'&&<CreditAccounts store={store} user={user} setStore={setStore} notify={setToast} initialReconcile/>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='敏感词与策略'&&<SafetyPanel store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={avatarLeaveGuard}/>}

 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='场景路由'&&<>{header(page,'配置模型分配、备用切换、调用限制与服务并发。')}<ProviderConcurrencySettings/><ModelRoutingPanel key={page} store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={avatarLeaveGuard} onModels={()=>{if(canManageAdminPage(store,user,'模型管理'))navigate('模型管理');else setToast('无模型管理权限。')}}/></>}

 {import.meta.env.DEV&&role==='管理端'&&canManageAdminPage(store,user,page)&&page==='测试数据重置'&&<>{header(page,'清理当前浏览器的课程测试数据。')}<CourseTestResetPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&openPages.includes(page)&&<OpenConsole key={user.id} page={page} go={go} store={store} user={user} setStore={setStore}/>}
 {role==='管理端'&&pageGroup?.title==='系统运维'&&page!=='测试数据重置'&&canManageAdminPage(store,user,page)&&<Operations key={user.id+page} store={store} user={user} page={page} setStore={setStore} go={go} notify={setToast}/>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='申诉管理'&&<>{header(page,'处理师生反馈与申诉。')}<FeedbackPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}

 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='版本公告'&&<>{header(page,'按角色配置、发布或停用公告。')}<AnnouncementsPanel store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={brandLeaveGuard}/></>}
 {((role==='学生端'&&['实验项目','我的实验'].includes(page))||(role==='教师端'&&['实验项目库','实验安排','实验成果'].includes(page))||(role==='管理端'&&['官方实验项目','实训统计'].includes(page)))&&<>{header(page,role==='学生端'?'查看教师安排的实验，完成实验任务并提交成果。':role==='教师端'?'维护项目、安排课程实验与验收学生成果。':'维护官方实验项目并查看实训业务记录。')}<ExperimentPanel leaveGuardRef={experimentLeaveGuard} initialStatus={experimentTarget?.status} key={page+'-'+(experimentTarget?.courseId||'')+'-'+(experimentTarget?.templateId||'')+'-'+(experimentTarget?.runId||'')} store={store} user={user} page={page} initialCourse={experimentTarget?.courseId} initialTemplate={experimentTarget?.templateId} initialRun={experimentTarget?.runId} setStore={setStore} notify={setToast} onOperate={(assignment,runId,selected)=>{const run=experimentRunsFor(selected,user).find(r=>r.id===runId&&r.assignmentId===assignment.id),c=data.courses.find(c=>c.id===run?.courseId);if(!run||run.courseId!==undefined&&!c){setToast('实验或课程授权已失效');return}const target=experimentWorkspace(assignment.templateId);if(!target||!go(target))return;if(target==='AI学习工作台'&&c){setCourseId(c.id);setSources(c.materials);setQuestion('');setMode('课堂答疑');if(assignment.templateId==='E05')setWorkbenchPane('source')}setExperimentReturn({courseId:c?.id,runId,page:target,title:assignment.title})}} onArrange={(templateId,courseId)=>{navigate('实验安排');setExperimentTarget({templateId,courseId})}} onWallet={()=>navigate('实验积分')} onMine={courseId=>{navigate('我的实验');setExperimentTarget({courseId})}}/></>}
 {role==='教师端'&&['会话关联','分组管理'].includes(page)&&<>{header('分组管理','在会话工作区创建的讨论，会自动成为一个分组。')}<ClassGroupPanel store={store} user={user} setStore={setStore} notify={setToast} onOpenDiscussion={id=>{chooseHomeRoom(id);navigate(store.school?'会话工作区':'教学驾驶舱')}}/></>}
 {role==='管理端'&&page==='沙盒与产物'&&canManageAdminPage(store,user,page)&&<SandboxAdmin school={store.school} key={JSON.stringify([store.school?.school,user.id])} userId={user.id} notify={setToast}/>}
 {role!=='管理端'&&page==='沙盒工作区'&&(()=>{const run=experimentReturn?.page==='沙盒工作区'&&myExperimentRuns.find(r=>r.id===experimentReturn.runId&&r.courseId===experimentReturn.courseId&&['进行中','需补充'].includes(r.status));const assignment=run&&experimentAssignmentsFor(linkedSource,user).find(a=>a.id===run.assignmentId&&a.templateId==='E17');return <>{header(page,'编写和运行脚本，查看任务回执及产物。')}<SandboxPanel school={store.school} principalId={user.id} notify={setToast} experiment={run&&assignment?{runId:run.id,title:assignment.title,onBack:()=>{if(go('实验项目'))setExperimentTarget({runId:run.id,courseId:run.courseId})}}:undefined}/></>})()}

 {((['学生端','教师端'].includes(role)&&['社区动态','我的作品'].includes(page))||(role==='管理端'&&page==='内容审核'))&&<CommunityPanel key={user.id+':'+role+page} store={store} user={user} setStore={setStore} notify={setToast} page={page} navigate={navigate}/>}
 {pageSpec&&!pageSpec.ready&&!(role==='教师端'&&['服务支持','教材与资料','问答库','学情分析','教学干预','AI出题','实验项目库','实验安排','实验成果','会话关联','分组管理'].includes(page))&&!identityPages.includes(page)&&!(role==='学生端'&&['我的学情','个人设置','服务支持','实验项目','我的实验','学习产物','沙盒工作区','知识库','记忆管理','技能库','技能商品','服务结算','群聊'].includes(page))&&!(role==='管理端'&&['官方实验项目','实训统计','门户与分类','记忆治理','技能商品与订单','经营实训统计','申诉管理','评价与反馈','日志与审计','分身管理','场景路由','敏感词与策略','额度与兑换码','对账管理'].includes(page))&&<>{header(page,role+' · '+(pageGroup?.title||page))}<section className="planned-page"><span className="planned-status">待开放</span><h2>{page}</h2><p>{pageSpec.scope}</p><div className="planned-meta"><div><small>所属模块</small><strong>{pageGroup?.title}</strong></div><div><small>对应需求</small><strong>{pageSpec.clause}</strong></div></div><p className="muted">此功能暂未开放。</p></section>{pageGroup&&pageGroup.pages.length>1&&<section><h2>同模块页面</h2><div className="module-links">{pageGroup.pages.filter(p=>p.title!==page).map(p=><button key={p.title} onClick={()=>navigate(p.title)}>{childLabel(p.title,pageGroup.title)}<span>→</span></button>)}</div></section>}</>}
 </>}</div></main>{noticeOpen&&role!=='管理端'&&<NotificationDialog schoolUnavailable={!!store.school&&!board.enabled} schoolBoard={board.enabled?board:undefined} teachingTarget={noticeTarget} teaching={data.notices} teachingNotices={store.notices.filter(n=>!n.withdrawnAt&&noticeClassIds(n).some(id=>allowedClasses.some(c=>c.id===id))).map(n=>({...n,className:noticeClassIds(n).map(id=>allowedClasses.find(c=>c.id===id)?.name||id).join('、'),authorName:store.users.find(u=>u.id===n.authorId)?.name||n.authorId}))} reads={noticeReads} onRead={item=>{if(store.school&&item.key.startsWith('platform:'))void board.mark([item]).catch(()=>setToast('已读回执未确认，请刷新'));else setStore(s=>markNotificationRead(s,user.id,item))}} onReadAll={async items=>{if(store.school&&items.some(x=>x.key.startsWith('platform:')))await board.mark(items);else setStore(s=>markNotificationsRead(s,user.id,items))}} announcements={platformNotices} onClose={()=>{setNoticeOpen(false);setNoticeTarget(undefined)}}/> }{profileOpen&&<div className="overlay" onClick={()=>setProfileOpen(false)}><div className="modal" role="dialog" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>个人账户</h2><button onClick={()=>setProfileOpen(false)}>×</button></div><p>{user.name} · {user.id}</p><p>{translate(role)} · {translate(user.access)}</p>{role==='学生端'&&<><p>入学年份及年级：{user.admissionYear?user.admissionYear+'级 · '+studentGrade(user):'未配置'}</p><p>专业方向：{user.major||'未配置'}</p></>}<p>所属组织：{store.orgs.find(o=>o.id===user.orgId)?.name}</p><p>授权班级：{allowedClasses.map(c=>c.name).join('、')||'无'}</p><div className="modal-actions"><button onClick={()=>setProfileOpen(false)}>关闭</button><button onClick={onLogout}>退出登录</button></div></div></div>}{toast&&<div role="status" className="toast">{toast}</div>}
 {modal?.type==='notice'&&<TeachingNoticeEditor leaveGuard={brandLeaveGuard} store={store} classes={allowedClasses} initialClassId={draft.classId} onClose={()=>setModal(null)} onPublish={(classIds,title,message,media)=>{
  const next=publishNotice(store,user,classIds,title,message,media);if(next===store)return false;
  persistEditorStore(next,store);setStore(next);setModal(null);setToast('教学通知已发布');return true;
 }}/>}
 {modal?.type==='deadline'&&modal.id!==undefined&&<AssignmentDeadlineDialog key={modal.id} store={store} user={user} id={modal.id} onClose={()=>setModal({type:'detail',id:modal.id,title:modal.title})} onSave={next=>{setStore(next);setToast('截止时间已更新');setModal({type:'detail',id:modal.id,title:modal.title})}}/>}
 {modal&&modal.type!=='notice'&&modal.type!=='deadline'&&<div className="overlay" onClick={closeModal}><div ref={modal.type==='course'||modal.type==='courseInfo'?courseDialogRef:undefined} role="dialog" aria-modal="true" aria-label={modal.type==='submit'?'作答：'+modal.title:modal.type==='detail'?'详情：'+modal.title:modal.title} className={"modal"+(["course","courseInfo"].includes(modal.type)?" course-editor-modal":"")+(["assign","submit","review","detail"].includes(modal.type)?" assessment-modal assessment-"+modal.type+"-modal":"")} onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{modal.title}</h2><button aria-label="关闭对话框" onClick={closeModal}>×</button></div>
 {modal.type==='avatar'&&<>{field('分身名称','name')}{field('简介','intro',true)}{field('身份','identity')}{field('沟通风格','style')}<label className="field">可见性<select value={draft.visibility||'仅自己'} onChange={e=>change('visibility',e.target.value)}>{['仅自己','授权访问','公开'].map(v=><option key={v}>{v}</option>)}</select></label>{draft.visibility==='公开'&&<label className="source"><input type="checkbox" checked={draft.consultation==='true'} onChange={e=>change('consultation',String(e.target.checked))}/>开放服务咨询</label>}<p className="muted">仅公开名称与简介；私有资料不会出现在主页。当前公开访问和咨询记录限本地浏览器，跨设备访问服务待接入。</p></>}
 {modal.type==='course'&&<CourseEditorFields mode="create" store={store} classes={allowedClasses} draft={draft} change={change}/>} {modal.type==='courseInfo'&&(()=>{const target=store.courses.find(c=>c.id===modal.id),group=target?.courseGroupId;return <CourseEditorFields mode="edit" store={store} classes={allowedClasses} draft={draft} change={change} className={store.classes.find(c=>c.id===target?.classId)?.name} shared={!!group} sharedLocked={!!group&&store.courses.some(c=>c.courseGroupId===group&&!data.courses.some(x=>x.id===c.id))}/>})()}
 {modal.type==='studioReview'&&(()=>{const item=artifactsFor(store,user).find(a=>a.id===draft.artifactId&&a.courseId===course.id&&a.studio?.kind==='自测题');return item?<IndexedReview key={item.id} item={item} store={store} user={user} setStore={setStore} notify={setToast} initialQuizIndex={draft.quizIndex!==undefined?Number(draft.quizIndex):undefined} retryQuiz={draft.retry==='true'}/>:<p>原自测产物已失效或无权访问。</p>})()}
 {modal.type==='courseQuiz'&&<StudentQuiz refreshPractice={refreshPractice} key={course.id} initialMaterial={studyQuizTarget?.material} initialPoint={studyQuizTarget?.point} materials={studyQuizTarget?.materials} questionIds={studyQuizTarget?.questionIds} store={store} user={user} courseId={course.id} setStore={setStore} notify={setToast}/>}
 {modal.type==='assign'&&(()=>{const selectedCourse=data.courses.find(c=>c.id===Number(draft.courseId||course.id)&&canPublishCourseWork(c));const candidates=selectedCourse?assignmentCoursesFor(selectedCourse.id):[];const courseOptions=assignmentCourseOptions(),selectedOption=selectedCourse?courseOptions.find(c=>teachingCourseKey(c)===teachingCourseKey(selectedCourse)):undefined;const selectedIds=assignmentClassIds.filter(id=>candidates.some(c=>c.classId===id));const selectedCourses=candidates.filter(c=>selectedIds.includes(c.classId));const studentTotal=new Set(selectedCourses.flatMap(c=>store.classes.find(cls=>cls.id===c.classId)?.studentIds.filter(id=>store.users.some(x=>x.id===id&&x.role==='学生端'&&x.status==='启用'))||[])).size;const allSelected=candidates.length>0&&candidates.every(c=>selectedIds.includes(c.classId));return <div className="assessment-assign-form">
  <div className="assignment-course-grid"><label className="field">课程<select aria-label="选择课程内容" value={selectedOption?.id||selectedCourse?.id||''} onChange={e=>changeAssignmentCourse(e.target.value)}>{courseOptions.map(c=><option key={c.id} value={c.id}>{c.name}{c.academicYear?' · '+c.academicYear:''}{c.semester?' · '+c.semester:''} · {assignmentCoursesFor(c.id).length} 个班级</option>)}</select></label><div className="assignment-class-picker"><div className="assignment-class-heading"><div><strong>发布班级</strong><small>选择接收这门课程任务的班级</small></div><button type="button" disabled={!candidates.length} onClick={()=>setAssignmentClassIds(allSelected?[]:candidates.map(c=>c.classId))}>{allSelected?'清空选择':'全选班级'}</button></div><div className="assignment-class-options" role="group" aria-label="多选发布班级">{candidates.map(c=>{const cls=store.classes.find(x=>x.id===c.classId),checked=selectedIds.includes(c.classId),count=cls?.studentIds.filter(id=>store.users.some(x=>x.id===id&&x.role==='学生端'&&x.status==='启用')).length||0;return <label className={'assignment-class-option'+(checked?' selected':'')} key={c.id}><input type="checkbox" checked={checked} onChange={()=>setAssignmentClassIds(ids=>checked?ids.filter(id=>id!==c.classId):[...ids,c.classId])}/><span><b>{cls?.name||c.classId}</b><small>{cls?.id||c.classId} · {count} 位启用学生</small></span><i>{checked?'已选':'选择'}</i></label>})}{!candidates.length&&<p className="assignment-class-empty">没有可发布的授权班级。</p>}</div><div className="assignment-recipient-summary"><span>覆盖 <b>{studentTotal}</b> 位学生</span><span>已选 <b>{selectedIds.length}</b> / {candidates.length} 个班级</span></div></div></div>
  <div className="assignment-task-grid"><label className="field">任务类型<select aria-label="任务类型" value={draft.kind||'作业'} onChange={e=>change('kind',e.target.value)}><option>作业</option><option>测验</option></select></label>{field(draft.kind==='测验'?'测验标题':'作业标题','title')}</div>
  <AssignmentQuestions key={draft.courseId||course.id} items={assignmentQuestions||[]} onChange={setAssignmentQuestions} bank={assignmentBank(Number(draft.courseId||course.id))}/>
  <div className="assignment-deadline-row"><label className="field">截止时间 <span>可选</span><input type="datetime-local" value={draft.dueAt||''} onChange={e=>change('dueAt',e.target.value)}/></label><p>截止后学生无法提交；发布时间和截止时间按所选班级统一设置。</p></div>
 </div>})()}
 {['submit','review','detail'].includes(modal.type)&&(()=>{const w=data.works.find(x=>x.id===modal.id);if(!w||store.school&&!w.items?.length)return <p>任务不存在或已失去访问授权。</p>;return <AssignmentDetail key={w.id+':'+modal.type} work={w} teacher={role==='教师端'} mode={modal.type} draft={draft} change={change} onReview={(material,itemId)=>{const c=data.courses.find(c=>c.id===w.courseId);if(!c)return;const rows=reviewRows(store,user,user.id,[c.id]).filter(r=>r.workId===w.id);const row=itemId?rows.find(r=>r.id==='work:'+w.id+':'+itemId):rows.find(r=>r.status==='待复习'||r.status==='复习中')||rows[0];if(row){const next=saveReviewProgress(store,user,row.id,'start');if(next!==store)setStore(next)}setModal(null);openTargetReview(c,row?.material||material,row)}} onTutor={(itemId,studentAnswer)=>{if(modal.type==='submit'&&!saveAnswerDraft())return;setModal(null);startHomeworkTutor(w,itemId,studentAnswer)}}/>})()}
 {modal.type==='points'&&(()=>{
 const cls=allowedClasses.find(c=>c.id===draft.classId),students=store.users.filter(u=>cls?.studentIds.includes(u.id)&&u.role==='学生端'&&u.status==='启用');
 const selected=draft.recipientIds===undefined?students.map(u=>u.id):draft.recipientIds.split(',').filter(Boolean),n=Number(draft.amount);
 const valid=/^\d+(?:\.\d{1,4})?$/.test(draft.amount?.trim()||'')&&Number.isFinite(n)&&n>0&&n<=1000000;
 const available=spendablePoints(store.personal[user.id]?.ledger||[]);
 return <><label className="field">授权班级<select aria-label="授权班级" value={draft.classId||''} onChange={e=>setDraft(d=>({...d,classId:e.target.value,courseId:'',recipientIds:store.users.filter(u=>store.classes.find(c=>c.id===e.target.value)?.studentIds.includes(u.id)&&u.role==='学生端'&&u.status==='启用').map(u=>u.id).join(',')}))}><option value="">请选择班级</option>{allowedClasses.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
 <label className="field">关联课程<select aria-label="关联课程" value={draft.courseId||''} onChange={e=>change('courseId',e.target.value)}><option value="">请选择课程</option>{data.courses.filter(c=>c.classId===draft.classId).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <fieldset><legend>接收学生</legend><button type="button" onClick={()=>change('recipientIds',selected.length===students.length?'':students.map(u=>u.id).join(','))}>{selected.length===students.length?'取消全选':'全选'}</button>{students.map(u=><label className="source" key={u.id}><input type="checkbox" checked={selected.includes(u.id)} onChange={e=>change('recipientIds',(e.target.checked?[...selected,u.id]:selected.filter(id=>id!==u.id)).join(','))}/>{u.name}</label>)}</fieldset>
 {field('每名学生发放积分','amount')}<div className="notice">发放人数：{selected.length} 人<br/>本次发放总额：{valid?(n*selected.length).toFixed(4):'—'} 积分<br/>教师共享可用：{available.toFixed(4)} 积分</div>
 {valid&&n*selected.length>available&&<p role="alert">教师积分不足，请减少发放金额或人数。</p>}<p className="muted">从教师个人可用积分扣除后发给所选学生。</p></>
 })()}{modal.type==='deleteAvatar'&&<p>确定删除此分身？</p>} {(modal.type==='course'||modal.type==='courseInfo')&&courseFormError&&<p role="alert">{courseFormError}</p>}<div className="modal-actions">{modal.type==='submit'&&<small className="answer-save-status" role="status">{answerSaveStatus} · 当前浏览器</small>}<button onClick={closeModal}>{['assign','submit','review','course','courseInfo'].includes(modal.type)?'取消':'关闭'}</button>{modal.type==='submit'&&<button onClick={saveAnswerDraft}>保存草稿</button>}{modal.type==='detail'&&role==='教师端'&&modal.id!==undefined&&pendingAssignmentGroup(store,user,modal.id).length>0&&<button onClick={()=>setModal({type:'deadline',id:modal.id,title:modal.title})}>调整截止时间</button>}{modal.type==='detail'&&role==='学生端'&&data.works.some(w=>w.id===modal.id&&w.status==='已发布')&&<button className="primary" onClick={()=>{const w=data.works.find(w=>w.id===modal.id),c=data.courses.find(c=>c.id===w?.courseId);if(c&&w){const rows=reviewRows(store,user,user.id,[c.id]).filter(r=>r.workId===w.id);const row=rows.find(r=>r.status==='待复习'||r.status==='复习中')||rows[0];if(row){const next=saveReviewProgress(store,user,row.id,'start');if(next!==store)setStore(next)}setModal(null);openTargetReview(c,row?.material||w.sourceQuestion?.material,row)}}}>进入复习</button>}{!['detail','studio','courseQuiz','studioReview'].includes(modal.type)&&<button className="primary" disabled={(modal.type==='notice'&&(!draft.message?.trim()||!allowedClasses.length))||(modal.type==='assign'&&assignmentClassIds.length===0)} onClick={()=>save()}>{modal.type==='notice'?'发布通知':modal.type==='submit'?'提交作答':modal.type==='review'?'保存批阅':modal.type==='course'?'创建课程':modal.type==='courseInfo'?'保存课程信息':modal.type==='assign'?(draft.kind==='测验'?'发布测验 · ':'发布作业 · ')+assignmentClassIds.length+' 个班级':'确认'}</button>}</div></div></div>}
 {submitConfirmation&&modal?.type==='submit'&&<div className="overlay assessment-confirm-overlay" onClick={()=>setSubmitConfirmation(null)}><div role="dialog" aria-modal="true" aria-label="确认提交作业" className="modal assessment-confirm-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>确认提交作业？</h2><button onClick={()=>setSubmitConfirmation(null)}>×</button></div><div className="assessment-confirm-stats"><div><span>题目总数</span><b>{submitConfirmation.total}题</b></div><div><span>已作答</span><b>{submitConfirmation.total}题</b></div><div><span>未作答</span><b>0题</b></div>{submitConfirmation.marked>0&&<div><span>标记复查</span><b>{submitConfirmation.marked}题</b></div>}</div><p className="muted">提交后答卷将锁定并进入教师批阅流程。{submitConfirmation.marked>0?'仍有标记复查的题目，可返回继续检查。':''}</p><div className="modal-actions"><button onClick={()=>setSubmitConfirmation(null)}>继续检查</button><button className="primary" onClick={()=>save(true)}>确认提交</button></div></div></div>}
 </div>
}
class VisitorRouteBoundary extends Component<{children:ReactNode},{error?:Error}>{
 state:{error?:Error}={};
 static getDerivedStateFromError(error:Error){return {error}}
 componentDidCatch(error:Error,info:ErrorInfo){console.error('访客端页面渲染失败',error,info.componentStack)}
 render(){return this.state.error?<main role="alert" style={{maxWidth:720,margin:'12vh auto',padding:28,border:'1px solid #e2e3ed',borderRadius:16,background:'#fff',color:'#252941'}}><h2 style={{marginTop:0}}>访客页面暂时无法显示</h2><p>页面运行时发生异常，刷新后仍出现时请记录下方信息。</p><details><summary>错误信息</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{this.state.error.message}</pre></details><button type="button" onClick={()=>location.reload()} style={{marginTop:18,padding:'9px 14px'}}>重新加载访客页面</button></main>:this.props.children}
}
function LocalizedRoot(){const language=useLanguage();useEffect(()=>{document.documentElement.lang=language==='zh'?'zh-CN':'en'},[language]);return <PersistentApp/>}
const root=createRoot(document.getElementById('root')!);
function currentRoot(){
 try{return localStorage.getItem(STORE_KEY)}catch{return null}
}
async function openWithAssets(id?:string){
 const raw=currentRoot();
 await hydrateSkillAssets(raw);
 const snapshot=await openLocalProject(id);
 if(!snapshot.issue)void recoverAbandonedImports().catch(()=>{ /* retried at next restore */ });
 if(snapshot.raw!==raw)await hydrateSkillAssets(snapshot.raw);
 return snapshot;
}
async function startApp(){
 if(formal){
  try{boot={raw:null,issue:null,store:await loadWorkspace(new AbortController().signal)}}
  catch(e){
   schoolError=e instanceof Error?e.message:'学校服务暂不可用，请重新加载。';
   boot={raw:null,issue:null,store:schoolProjection()};
  }
  root.render(<LocalizedRoot/>);return;
 }
 try{
  const raw=currentRoot();
  const route=currentRoute();
  const login=!readSession()&&!route.avatar&&!route.service&&!route.visitor;
  boot=(login?loginProjection(raw):undefined)??await openWithAssets();
  applyRuntimeSettings(boot.store.runtimeConfig);root.render(<LocalizedRoot/>);
 }catch(e){showAssetFailure(e)}
}
function showAssetFailure(e:unknown){
  root.render(<main role="alert" style={{padding:24}}><h2>技能附件读取失败</h2><p>{e instanceof Error?e.message:'请检查浏览器存储权限。'}</p><p>原有数据尚未覆盖，请恢复浏览器存储或重新加载。</p><button onClick={()=>location.reload()}>重新加载</button></main>);
}
void startApp();
