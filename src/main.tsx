import {SettlementWorkbench} from './settlement-workbench';
import {hydrateSkillAssets,exportSkillAssetBackup,restoreSkillAssetBackup} from './skill-asset-storage';
import {SkillCreationSettings} from './skill-creation-settings';
import {SandboxAdmin} from './sandbox-admin';
import {Operations} from './operations';
import {useBackupPlan} from './operations-tools';
import {Studio} from './Studio';
import {courseDisplayLabel} from './course-display';
import {clearProviderKeys} from './provider-catalog';
import {notificationVersions,notificationReadsFor,markNotificationRead,markNotificationsRead,unreadNotificationCount} from './notification-read';
import {withdrawNotice} from './identity';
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
import {LanguageSwitch} from './language-switch';
import {useLanguage,translate,applyDefaultLanguage} from './i18n';
import {PersonalSettings} from './personal-settings';
import {HomeIcon,HomePanelHeading,HomeWelcome} from './home-dashboard-ui';
import {StudentTaskPanel,StudentNoticePanel} from './student-dashboard-panels';
import {MarketDirectory} from './market-directory';
import {recordMarketplaceEntry} from './product-attribution';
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
import {PaymentAdmin} from './payment-ui';
import {shareAccess} from './personal-avatar';


import {inspectLocalStorage,persistStore,validStoredData} from './local-persistence';
import {runLocalAutomation} from './credit-automation-store';
import {withCreditAutomationLock} from './credit-automation-lock';
import {ReconciliationPanel} from './credit-governance-panel';
import {SafetyPanel} from './safety-panel';
import {StudentAIControls,StudentAICitations,useStudentAIQuote} from './student-ai-ui';
import {CourseAIAdmin} from './course-ai-admin';
import {courseAIConfig} from './course-ai-gateway';
import type {CourseAIConfig} from './course-ai-gateway';
import {studentAICandidates,studentAIMessages,commitStudentAIAnswer} from './student-ai-qa';
import {requestStudentAI,studentModelReady} from './student-ai-client';
import {resolveModelRoute} from './model-routing';
import {teachingContext,teachingQuote} from './teaching-intelligence';
import {modelPointRates} from './model-point-pricing';
import {contentBlocked} from './content-safety';
import {ModelRoutingPanel} from './model-routing-panel';
import {ModelManagement,GrsaiExportPanel} from './model-management';
import {MediaStudio} from './media-studio';


import {FeedbackPanel} from './feedback-panel';
import {sidebarFor} from './navigation';
import {TeacherTeachingWorkspace} from './teacher-teaching-workspace';
import {AvatarProductPicker} from './avatar-product-picker';
import {useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import './student-home.css';
import './student-courses.css';
import {StudentCourses} from './student-courses';
import {TeacherCourseFiles,CourseDocumentPreview} from './course-document-ui';
import {loadCourseFile} from './course-files';
import {matchDocumentSections} from './course-file-meta';
import {resolvePublishedCourseQA,learningModes,defaultSceneGuidance} from './identity';

import {ServicePanel,AnnouncementsPanel} from './service-linkage-ui';
import {announcementsFor} from './service-linkage';
import {NotificationDialog} from './notification-dialog';
import {TeachingNoticeEditor} from './teaching-notice-editor';
import {persistEditorStore} from './local-persistence';
import './training-commerce.css';
import {navigation,roles,firstPage,getPage,getGroup,routeHash,parseRoute,canonicalPage,isLegacyLocalModelRoute} from './navigation';
import type {Role} from './navigation';
import {loadStore,STORE_KEY,SESSION_KEY,activeUser,canPage,isFull,classesFor,studentsFor,scopedState,updateScoped,addCourse,publishAssignment,grantPoints,publishNotice,registerStudent,emptyPersonal,studentGrade,studyInterventionsFor,visibleCourseChats,recordCourseChat} from './identity';
import type {Store,User,Course,Work,Avatar,State} from './identity';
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
import {teacherQuestions,studentQuestions} from './course-quiz';
import {AssignmentDeadlineDialog} from './assignment-deadline-dialog';
import {pendingAssignmentGroup} from './assignment-deadline';
import {AssignmentList} from './assignment-list';
import {AssignmentQuestions,AssignmentDetail} from './assignment-detail';
import {submitAssignmentItems,gradeAssignmentItems,validItemAnswer} from './assignment-items';
import {readAnswerDraft,writeAnswerDraft,removeAnswerDraft} from './assignment-drafts';
import type {AssignmentQuestionInput} from './assignment-items';
import './assignment-detail.css';
import {ExperimentPanel} from './experiment-panel';
import {ClassGroupPanel} from './class-group-panel';
import {LearningNotePanel} from './learning-note-panel';
import {LearningArtifactPanel} from './learning-artifact-panel';
import {StudioWorkbench,StudioTaskRunner,StudioArtifactView} from './studio-workbench';
import './workbench.css';
import {StudentWorkbenchHeading,StudentWorkbenchIcon} from './student-workbench-ui';
import {sceneFor} from './learning-scenes';
import type {SceneAction} from './learning-scenes';
import {KnowledgePanel} from './knowledge-panel';
import {RemoteMemory,MemoryChatEntry} from './remote-memory';
import {remoteMemory} from './memory-client';
import {MemoryPanel} from './memory-panel';
import {SandboxPanel} from './execution-panel';
import {MemoryGovernance} from './memory-governance';
import {avatarMemoryEnabled,courseMemoryEnabled,setCourseMemoryEnabled,syncCourseLearningMemories,ensureMemorySession,memorySession,finishMemorySession,recallCourseMemory,captureCurrentSessionMemory} from './avatar-memory';
import './memory-panel.css';
import {StudentSkillsPanel} from './student-skills-panel';
import {McpManagementPanel} from './platform-capabilities-panel';
import {TrainingCommerce} from './training-commerce-panel';
import {MarketConversation,VisitorWorkspace,MarketSessionList} from './market-workspace';
import {CourseServiceDialog} from './course-service-dialog';
import {marketKeyForAgent} from './market-conversations';
import {StudentWallet} from './student-wallet-panel';
import {TeacherCourseCreditPanel} from './teacher-course-credit-panel';
import {spendablePoints} from './wallet-allocation';
import {TrainingGovernance,TrainingStatistics} from './training-market';
import {saveArtifact,artifactsFor} from './learning-artifacts';
import {notesFor,saveCourseChatNote,saveAgentChatNote} from './learning-notes';
import {quizSummary,visibleQuizAttempts} from './course-quiz';
import {experimentRunsFor,experimentAssignmentsFor} from './experiments';
import {materialSections,materialLocation,relocateMaterial} from './course-materials';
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
import {PersonalityReviewQueue} from './personality-sync-ui';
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

const modes=learningModes;


const loginHash=(role:Role)=>'#/login/'+encodeURIComponent(role);
function loginRole():Role|null{try{const match=location.hash.match(/^#\/login\/(.+)$/);if(!match)return null;const r=decodeURIComponent(match[1]) as Role;return roles.includes(r)?r:null}catch{return null}}
function readSession(){try{return sessionStorage.getItem(SESSION_KEY)}catch{return null}}
const AVATAR_LOGIN_RETURN='avatar-login-return';
function PersistentApp(){
 const [initialIssue]=useState(()=>{try{return inspectLocalStorage(window.localStorage)}catch{return 'unavailable' as const}});
 const [initialRaw]=useState(()=>{try{return localStorage.getItem(STORE_KEY)}catch{return null}});
 const [store,setStore]=useState<Store>(()=>{const s=loadStore();applyRuntimeSettings(s.runtimeConfig);return s});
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
 useEffect(()=>{applyDefaultLanguage(getPlatformBrand(store).defaultLanguage)},[store.platformBrand?.defaultLanguage]);
 const lastStored=useRef(initialRaw);
 const blocked=useRef<'invalid'|'unavailable'|'write'|'conflict'|null>(initialIssue);
 const [issue,setIssue]=useState(blocked.current);
 const allowUnload=useRef(false),restoreInput=useRef<HTMLInputElement>(null);const [restoreError,setRestoreError]=useState('');
 const mark=(value:typeof blocked.current)=>{blocked.current=value;setIssue(value)};
 const automationStore=useRef(store);automationStore.current=store;
 useEffect(()=>{
  let stopped=false;
  async function check(){
   if(stopped)return;
   await withCreditAutomationLock(()=>{
    if(stopped||blocked.current)return;
    const current=automationStore.current;
    if(!current.creditAutomationRule?.enabled||current.creditAutomationRemote?.enabled||!current.creditAutomationActorId)return;
    const actor=current.users.find(u=>u.id===current.creditAutomationActorId);
    if(!actor||localStorage.getItem(STORE_KEY)!==JSON.stringify(current))return;
    try{const next=runLocalAutomation(current,actor);if(next===current)return;
     persistEditorStore(next,current);automationStore.current=next;setStore(next);
    }catch{/* Budget, permissions and storage failures leave wallets unchanged. */}
   });
  }
  const first=window.setTimeout(()=>void check().catch(()=>{}),1500);
  const timer=window.setInterval(()=>void check().catch(()=>{}),60000);
  return()=>{stopped=true;window.clearTimeout(first);window.clearInterval(timer)};
 },[]);
 useEffect(()=>{if(blocked.current)return;try{
  if(localStorage.getItem(STORE_KEY)!==lastStored.current){mark('conflict');return}
  if(persistStore(window.localStorage,store)){lastStored.current=JSON.stringify(store);return}
 }catch{}mark('write')},[store]);
 useEffect(()=>{
  async function changed(e:StorageEvent){if(e.key!==STORE_KEY&&e.key!==null)return;
   if(blocked.current||!e.newValue||!validStoredData(e.newValue)){mark('conflict');return}
   try{await hydrateSkillAssets(e.newValue)}catch{mark('conflict');return}
   if(localStorage.getItem(STORE_KEY)!==e.newValue)return;
   lastStored.current=e.newValue;setStore(loadStore());
  }
  window.addEventListener('storage',changed);return()=>window.removeEventListener('storage',changed);
 },[]);
 useEffect(()=>{
  const saved=(e:Event)=>{lastStored.current=(e as CustomEvent<string>).detail};
  window.addEventListener('digital-avatar-editor-saved',saved);
  return()=>window.removeEventListener('digital-avatar-editor-saved',saved);
 },[]);
 useEffect(()=>{if(!issue)return;const warn=(e:BeforeUnloadEvent)=>{if(allowUnload.current)return;e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[issue]);
 function retry(){
  if((blocked.current==='invalid'||blocked.current==='conflict')&&!window.confirm('继续将用当前页面数据覆盖浏览器中的数据。请先备份需要保留的内容。确定覆盖？'))return;
  try{if(persistStore(window.localStorage,store)){lastStored.current=JSON.stringify(store);mark(null);return}}catch{}mark('write');
 }
 async function downloadBackup(stored=false){
  let raw=JSON.stringify(store,null,2);
  if(stored){try{raw=localStorage.getItem(STORE_KEY)||raw}catch{}}
  try{raw=await exportSkillAssetBackup(raw)}catch(e){setRestoreError(e instanceof Error?e.message:'备份技能附件失败');return}
  const url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=stored?'digital-avatar-stored-backup.json':'digital-avatar-current-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 async function restoreBackup(file?:File){
  if(!file)return;setRestoreError('');
  try{
   if(file.size>512*1024*1024)throw Error('备份文件过大。');
   const backup=await file.text();if(!validStoredData(backup))throw Error('备份格式无效，未恢复。');
   if(!window.confirm('恢复将覆盖浏览器中的项目数据。请先备份当前内容。确定恢复？'))return;
   const raw=await restoreSkillAssetBackup(backup);
   localStorage.setItem(STORE_KEY,raw);allowUnload.current=true;location.reload();
  }catch(e){setRestoreError(e instanceof Error?e.message:'恢复失败，请检查浏览器存储空间。')}
  finally{if(restoreInput.current)restoreInput.current.value=''}
 }
 return <>{issue&&<aside role="alert" style={{position:'fixed',top:0,left:0,right:0,zIndex:100000,background:'#fff1c2',color:'#663900',padding:'12px 18px',boxShadow:'0 2px 8px #0003'}}>
 <strong>{issue==='invalid'?'浏览器中的项目数据无法读取。':issue==='conflict'?'其他标签页的数据发生变化，当前内容未保存。':'浏览器存储失败，当前修改尚未保存。'}</strong> 请先备份，避免关闭页面。备份含账号数据，请妥善保管。{' '}
 {(issue==='invalid'||issue==='conflict')&&<><button onClick={()=>downloadBackup(true)}>备份浏览器中的数据</button>{' '}</>}<button onClick={()=>downloadBackup()}>备份当前内容</button>{' '}<button onClick={retry}>{issue==='invalid'||issue==='conflict'?'确认后覆盖保存':'重试保存'}</button>{' '}
 <button onClick={()=>restoreInput.current?.click()}>从备份恢复</button><input ref={restoreInput} type="file" accept="application/json,.json" hidden onChange={e=>void restoreBackup(e.target.files?.[0])}/>{restoreError&&<p>{restoreError}</p>}
 </aside>}<App store={store} setStore={setStore}/></>;
}
function App({store,setStore}:{store:Store;setStore:React.Dispatch<React.SetStateAction<Store>>}){
 const featuredAgents=platformAgentsFor(store,presetPlatformAgents);
 const [session,setSession]=useState<string|null>(readSession);const [entry,setEntry]=useState<Role>(()=>loginRole()||parseRoute(location.hash)?.role||'学生端');const [error,setError]=useState('');
 const [publicRoute,setPublicRoute]=useState(()=>parsePublic(location.hash));
 const [ticketChat,setTicketChat]=useState(''),[ticketPicking,setTicketPicking]=useState(false);
 const [visitorRoute,setVisitorRoute]=useState(()=>location.hash==='#/visitor');
 useEffect(()=>{const sync=()=>{setPublicRoute(parsePublic(location.hash));setVisitorRoute(location.hash==='#/visitor')};window.addEventListener('hashchange',sync);window.addEventListener('popstate',sync);return()=>{window.removeEventListener('hashchange',sync);window.removeEventListener('popstate',sync)}},[]);
 const sessionUser=activeUser(store,session);
 const user=sessionUser&&accountRoleEnabled(store,sessionUser)?sessionUser:undefined;
 useBackupPlan(store,user);
 useEffect(()=>{if(session&&!user){sessionStorage.removeItem(SESSION_KEY);setSession(null);setError('账号已停用或失效，请重新登录');history.replaceState(null,'',loginHash(entry))}},[session,user,entry]);
 useEffect(()=>{function changed(){if(!session){const r=loginRole()||parseRoute(location.hash)?.role||'学生端';setEntry(r)}}window.addEventListener('hashchange',changed);window.addEventListener('popstate',changed);return()=>{window.removeEventListener('hashchange',changed);window.removeEventListener('popstate',changed)}},[session]);
 function resumeAvatarAfterLogin(){try{const hash=sessionStorage.getItem(AVATAR_LOGIN_RETURN);sessionStorage.removeItem(AVATAR_LOGIN_RETURN);const route=hash&&parsePublic(hash);if(route&&route.ticket){history.replaceState(null,'',hash);setPublicRoute(route);return true}}catch{}return false}
 function chooseEntry(r:Role){setEntry(r);setError('');history.replaceState(null,'',loginHash(r))}
 function signIn(id:string){const u=activeUser(store,id);if(!u||u.role!==entry||!accountRoleEnabled(store,u)){setError('账号或角色已停用，或不属于当前登录入口');return}sessionStorage.setItem(SESSION_KEY,u.id);setSession(u.id);setError('');if(resumeAvatarAfterLogin())return;const route=parseRoute(location.hash);if(!route||route.role!==u.role||!canPage(u,route.role,route.page,store))history.replaceState(null,'',routeHash(u.role,firstPage(u.role)))}
 function signUp(phone:string){const next=registerStudent(store,phone);const u=next.users.find(u=>u.phone===phone);if(next===store||!u){setError('号码无效或已存在');return}setStore(next);sessionStorage.setItem(SESSION_KEY,u.id);setSession(u.id);if(resumeAvatarAfterLogin())return;history.replaceState(null,'',routeHash('学生端',firstPage('学生端')))}
 function signOut(){const r=user?.role||entry;clearConversationDrafts();sessionStorage.removeItem(SESSION_KEY);sessionStorage.removeItem(AVATAR_LOGIN_RETURN);setSession(null);setEntry(r);setError('已退出登录');history.replaceState(null,'',loginHash(r))}
 if(visitorRoute)return <VisitorWorkspace store={store} setStore={setStore} platform={featuredAgents}/>;
 if(publicRoute){
  const route=publicRoute,authorized=!!user&&['学生端','教师端'].includes(user.role)&&(!route.ticket||!!shareAccess(store,route.ownerId,route.avatarId,route.ticket,user.id,'对话'));
  const entries=authorized?marketEntries(store,featuredAgents).filter(e=>e.ownerId===route.ownerId&&e.avatarId===route.avatarId):[];
  const selected=entries.find(e=>e.key===ticketChat);
  const openProduct=()=>{if(entries.length===1){setTicketChat(entries[0].key);setTicketPicking(false)}else if(entries.length>1)setTicketPicking(true)};
  return <><LanguageSwitch/><PublicAvatarPage key={route.ownerId+'-'+route.avatarId+'-'+(route.ticket||'')} store={store} route={route} setStore={setStore} visitorId={user?.id}
   onPlatform={!user&&route.ticket?()=>{try{sessionStorage.setItem(AVATAR_LOGIN_RETURN,location.hash)}catch{}}:undefined}
   platformHref={user?routeHash(user.role,user.id===route.ownerId&&canPage(user,user.role,'我的分身',store)?'我的分身':firstPage(user.role)):loginHash(entry)}
   platformLabel={user&&user.id===route.ownerId&&canPage(user,user.role,'我的分身',store)?'返回我的分身':user?'返回工作空间':'进入平台'} onChat={entries.length?openProduct:undefined}/>
   {authorized&&!entries.length&&<section className="ticket-market-chat"><p>该分身暂无公开发布的服务，暂时无法开始计费会话。</p></section>}
   {ticketPicking&&entries.length>1&&<AvatarProductPicker entries={entries} onClose={()=>setTicketPicking(false)} onPick={key=>{setTicketChat(key);setTicketPicking(false)}}/>}
   {user&&selected&&<section className="ticket-market-chat"><button onClick={()=>setTicketChat('')}>关闭会话</button><MarketConversation key={selected.key} store={store} setStore={setStore} platform={featuredAgents} principal={{userId:user.id}} entryKey={selected.key}/></section>}</>;
 }
 if(!user)return <><LanguageSwitch/><Login key={entry} store={store} role={entry} onRole={chooseEntry} onLogin={signIn} onRegister={signUp} error={error}/><a className="visitor-login-link" href="#/visitor">访客登录</a></>;
 return <Workspace key={user.id} store={store} user={user} setStore={setStore} onLogout={signOut}/>;
}
function Workspace({store,user,setStore,onLogout}:{store:Store;user:User;setStore:React.Dispatch<React.SetStateAction<Store>>;onLogout:()=>void}){
 useEffect(()=>()=>clearProviderKeys(),[]);
 const brandLeaveGuard=useRef<(()=>boolean)|null>(null);
 const featuredAgents=platformAgentsFor(store,presetPlatformAgents);
 const role=user.role;const avatarLeaveGuard=useRef<(()=>boolean)|null>(null);const experimentLeaveGuard=useRef<(()=>boolean)|null>(null);const courseNavigationGuard=useRef<()=>boolean>(()=>true);const lastRouteHash=useRef(location.hash);const data=scopedState(store,user);const platformNotices=announcementsFor(store,user).filter(a=>a.status==='已发布');const noticeReads=notificationReadsFor(store,user.id);const unreadNotices=unreadNotificationCount(notificationVersions(store,user),noticeReads);
 const setData=(fn:(d:State)=>State)=>setStore(s=>updateScoped(s,user,fn));
 const initial=parseRoute(location.hash);
 const [page,setPage]=useState(()=>initial&&canPage(user,initial.role,initial.page,store)?initial.page:firstPage(role));
 const [denied,setDenied]=useState(()=>!!initial&&!canPage(user,initial.role,initial.page,store));
 const [openGroup,setOpenGroup]=useState(()=>getGroup(role,initial?.page||firstPage(role))?.title||'');
 const [savedCourseContext]=useState(()=>{try{const saved=JSON.parse(sessionStorage.getItem('course-workbench:'+user.id)||'null');const current=data.courses.find(c=>c.id===saved?.courseId);if(current)return {courseId:current.id,mode:['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺'].includes(saved.mode)?saved.mode:'课堂答疑',sources:Array.isArray(saved.sources)?current.materials.filter(m=>saved.sources.includes(m)):current.materials}}catch{}return {courseId:data.courses[0]?.id||0,mode:'课堂答疑',sources:data.courses[0]?.materials||[]}});const [courseId,setCourseId]=useState<number>(savedCourseContext.courseId);const [mode,setMode]=useState<string>(savedCourseContext.mode);const [sources,setSources]=useState<string[]>(savedCourseContext.sources);const [question,setQuestion]=useState('');const [studySending,setStudySending]=useState(false);const studySendingRef=useRef(false);
 const [studyAIMode,setStudyAIMode]=useState<'auto'|'local'>('auto');
 const {request:requestStudyQuote,quoteDialog:studyQuoteDialog}=useStudentAIQuote();
 useEffect(()=>{if(page!=='AI学习工作台')studyAIAbort.current?.abort()},[page]);
 const studyAIAbort=useRef<AbortController|null>(null),studyLatest=useRef(store);studyLatest.current=store;
 const studyAIRequest=useRef<{signature:string;id:string}|null>(null);
 const [sharedAI,setSharedAI]=useState<CourseAIConfig|null>(null);
 const [studyAIChecking,setStudyAIChecking]=useState(false),[studyAIRefresh,setStudyAIRefresh]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();setSharedAI(null);setStudyAIChecking(false);
  if(user.role!=='学生端')return()=>controller.abort();
  const route=resolveModelRoute(store,user,mode as '课堂答疑',courseId,true),model=store.models.find(m=>m.id===route.modelId);
  if(model){
   setStudyAIChecking(true);
   courseAIConfig(model.id,controller.signal).then(c=>{if(!controller.signal.aborted)setSharedAI(c)})
    .catch(()=>{}).finally(()=>{if(!controller.signal.aborted)setStudyAIChecking(false)});
  }
  return()=>controller.abort();
 },[user.id,user.role,courseId,mode,store.models,store.modelRouting,studyAIRefresh]);
 useEffect(()=>()=>studyAIAbort.current?.abort(),[courseId]);const [noteDetailTarget,setNoteDetailTarget]=useState<string|undefined>();const [artifactDetailTarget,setArtifactDetailTarget]=useState<string|undefined>();const [workbenchPreview,setWorkbenchPreview]=useState<string|null>(null);const [previewLabel,setPreviewLabel]=useState<string|undefined>();const [workbenchPane,setWorkbenchPane]=useState<'source'|'chat'|'studio'>('chat');const [toast,setToast]=useState('');const [modal,setModal]=useState<{type:string;id?:number;title:string}|null>(null);const [draft,setDraft]=useState<Record<string,string>>({});const [assignmentQuestions,setAssignmentQuestions]=useState<AssignmentQuestionInput[]|null>(null);const [answerSaveStatus,setAnswerSaveStatus]=useState('草稿尚未保存');const [submitConfirmation,setSubmitConfirmation]=useState<{id:number;total:number;marked:number}|null>(null);const [quiz,setQuiz]=useState('');const [flash,setFlash]=useState(false);const [expanded,setExpanded]=useState(false);const [category,setCategory]=useState('全部');const [agentQuery,setAgentQuery]=useState('');const [activeAgent,setActiveAgent]=useState<DiscoverAgent|null>(null);const [marketListOpen,setMarketListOpen]=useState(false);const [avatarConfigId,setAvatarConfigId]=useState<number|null>(null);const [avatarInitialTab,setAvatarInitialTab]=useState<'基本信息'|'人格'|'能力配置'>('基本信息');const [agentQuestion,setAgentQuestion]=useState('');const [homeQuestion,setHomeQuestion]=useState('');const [homeAgentIds,setHomeAgentIds]=useState<string[]>(()=>{try{const saved=JSON.parse(sessionStorage.getItem('home-agent-selection:'+user.id)||'null');if(Array.isArray(saved)&&saved.every(x=>typeof x==='string'))return saved}catch{}return data.avatars[0]?['personal-'+data.avatars[0].id]:[]});const [pickerOpen,setPickerOpen]=useState(false);const [categoryPath,setCategoryPath]=useState<string[]>([]);const [activeGroupId,setActiveGroupId]=useState('');const [homeRoomId,setHomeRoomId]=useState(()=>{try{return sessionStorage.getItem('home-room-selection:'+user.id)||''}catch{return ''}});const [groupQuestion,setGroupQuestion]=useState('');const agentChats=store.personal[user.id]?.agentChats||{};const homeHistoryRef=useRef<HTMLDivElement>(null);
 const [businessTarget,setBusinessTarget]=useState<BusinessTarget|undefined>();
 const [organizationTarget,setOrganizationTarget]=useState<{page:string;id:string}|undefined>();
 const organizationView=useRef<OrganizationView|undefined>(undefined);
 const [catalogSession,setCatalogSession]=useState(''),[courseSession,setCourseSession]=useState('');const [catalogKey,setCatalogKey]=useState(''),[catalogKind,setCatalogKind]=useState('全部'),[catalogQuery,setCatalogQuery]=useState('');const [courseServiceKey,setCourseServiceKey]=useState(''),[courseServiceText,setCourseServiceText]=useState('');const [courseProductTarget,setCourseProductTarget]=useState<number|undefined>();const [cockpitReturn,setCockpitReturn]=useState(false);const [profileOpen,setProfileOpen]=useState(false);const [courseDetailId,setCourseDetailId]=useState<number|null>(null);const [teacherCourseFocus,setTeacherCourseFocus]=useState<number|null>(null);const [teacherCourseReturn,setTeacherCourseReturn]=useState<{id:number;page:string}|null>(null);const [experimentTarget,setExperimentTarget]=useState<{courseId?:number;templateId?:string;runId?:string;status?:string}|null>(null);const [experimentReturn,setExperimentReturn]=useState<{courseId:number;runId:string;page:string;title:string}|null>(null);const [interventionTarget,setInterventionTarget]=useState<{courseId:number;studentId:string;followUp?:boolean;context?:{material?:string;point:string}}|null>(null);const [courseQuery,setCourseQuery]=useState('');const [pointCourse,setPointCourse]=useState('全部');const [pointDirection,setPointDirection]=useState('全部');const [pointQuery,setPointQuery]=useState('');const [pointPage,setPointPage]=useState(1);const [termFilter,setTermFilter]=useState('全部');const [workCourseFilter,setWorkCourseFilter]=useState('全部');const [workStatusFilter,setWorkStatusFilter]=useState('全部');const [assignmentListVersion,setAssignmentListVersion]=useState(0);const [studyCourseTarget,setStudyCourseTarget]=useState<number|undefined>();const [studyWrongTarget,setStudyWrongTarget]=useState(false);const [reviewTarget,setReviewTarget]=useState<string|null>(null);const [studyQuizTarget,setStudyQuizTarget]=useState<{material?:string;point?:string;materials?:string[];questionIds?:string[]}|undefined>();const [studyStudioLaunch,setStudyStudioLaunch]=useState('');const [studyInterventionTarget,setStudyInterventionTarget]=useState<string|undefined>();const [noticeOpen,setNoticeOpen]=useState(false);const [noticeTarget,setNoticeTarget]=useState<number|undefined>();
 useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(''),2500);return()=>clearTimeout(t)},[toast]);
 const hasCourse=data.courses.length>0;
 const course:Course=data.courses.find(c=>c.id===courseId)||data.courses[0]||{id:0,name:'暂无授权课程',classId:'',teacher:'',welcome:'暂无可学习课程，请联系教师分配班级。',thinking:false,search:false,materials:[]};
 useEffect(()=>{if(course.id!==courseId){setCourseId(course.id);setSources(course.materials);setQuestion('')}},[course.id,courseId]);
 const courseMessages=visibleCourseChats(store,user,course.id);
 useEffect(()=>{if(user.role!=='学生端')return;setStore(current=>{let next=current;for(const c of data.courses){if(!courseMemoryEnabled(next,user,c.id))continue;const rows=reviewRows(next,user,user.id,[c.id]).filter(r=>r.point&&r.status!=='已通过自测').map(r=>({point:r.point!,ref:r.id}));next=syncCourseLearningMemories(next,user,c.id,rows)}return next})},[store,user.id]);
 const [chatTurnTarget,setChatTurnTarget]=useState<number|undefined>();
 const studyMessagesRef=useRef<HTMLDivElement>(null);useEffect(()=>{if(page==='AI学习工作台'&&chatTurnTarget===undefined){const el=studyMessagesRef.current;if(el)el.scrollTop=el.scrollHeight}},[page,course.id,courseMessages.length,chatTurnTarget]);
 const [teacherWorkspaceReturn,setTeacherWorkspaceReturn]=useState<{page:string;courseId:number}|null>(null);
 const [teacherQAReference,setTeacherQAReference]=useState<{id:string;version:number}|undefined>();
 const [teacherQADraft,setTeacherQADraft]=useState<{question:string;answer:string;source:string;requestIds?:string[];courseId?:number}|undefined>();
 const [teacherQuizDraft,setTeacherQuizDraft]=useState<{question:string;material:string;explanation:string;point?:string;options?:string[];correct?:number}|undefined>();
 useEffect(()=>{if(page!=='AI学习工作台'||chatTurnTarget===undefined)return;const el=document.getElementById('course-turn-'+chatTurnTarget);if(el){el.scrollIntoView({block:'center'});el.focus({preventScroll:true})}},[page,course.id,chatTurnTarget]);
 const scene=sceneFor(course,mode),sceneInputRef=useRef<HTMLTextAreaElement>(null);
 function useSceneAction(action:SceneAction){if(!hasCourse)return;if(role==='教师端'&&action.kind==='wrong'){go('学情分析');return}if(role==='教师端'&&action.kind==='quiz'){go('AI出题');return}if(action.kind==='wrong'){if(go('我的学情')){setStudyCourseTarget(course.id);setStudyWrongTarget(true)}return}if(action.kind==='assignment'){if(go('作业与测验'))setWorkCourseFilter(String(course.id));return}if(action.kind==='quiz'){const selected=sources.filter(m=>course.materials.includes(m));if(!selected.length){setToast('请先选择学习来源');setWorkbenchPane('source');return}const available=studentQuestions(store,user,course.id).filter(q=>!!q.material&&selected.includes(q.material));if(available.length){setStudyQuizTarget({material:selected.length===1?selected[0]:undefined,materials:selected});open('courseQuiz','课程知识点自测');return}const ready=selected.filter(m=>!!course.materialAssets?.[m]);if(ready.length===selected.length){setWorkbenchPane('studio');setStudyStudioLaunch(crypto.randomUUID());return}setToast('所选资料暂无可用自测题，请选择已发布原文的资料或联系教师。');setWorkbenchPane('source');return}if(action.prompt){if(question.trim()&&question!==action.prompt&&!window.confirm('替换当前尚未发送的问题？'))return;setQuestion(action.prompt);setWorkbenchPane('chat');requestAnimationFrame(()=>sceneInputRef.current?.focus())}}
 useEffect(()=>{if(role==='学生端'&&hasCourse&&course.id===courseId){try{sessionStorage.setItem('course-workbench:'+user.id,JSON.stringify({courseId,mode,sources:sources.filter(m=>course.materials.includes(m))}))}catch{}}},[role,user.id,courseId,mode,JSON.stringify(sources),JSON.stringify(course.materials),hasCourse]);
 useEffect(()=>{setSources(prev=>prev.filter(s=>course.materials.includes(s)))},[course.id,JSON.stringify(course.materials)]);
 useEffect(()=>{if(activeAgent?.courseId!==undefined&&!data.courses.some(c=>c.id===activeAgent.courseId)){setActiveAgent(null);setAgentQuestion('')}},[data.courses.map(c=>c.id).join(','),activeAgent?.id]);
 function applyRoute(p:string){setTeacherWorkspaceReturn(null);setTeacherQAReference(undefined);setTeacherQADraft(undefined);setTeacherQuizDraft(undefined);setOrganizationTarget(undefined);setCatalogKey('');setCatalogSession('');setCourseProductTarget(undefined);setCockpitReturn(false);setTeacherCourseFocus(null);setTeacherCourseReturn(null);setStudyCourseTarget(undefined);setMarketListOpen(false);setBusinessTarget(undefined);setExperimentReturn(null);setChatTurnTarget(undefined);setNoteDetailTarget(undefined);setArtifactDetailTarget(undefined);setSubmitConfirmation(null);setCategoryPath([]);setAgentQuery('');setStudyQuizTarget(undefined);setStudyStudioLaunch('');setStudyWrongTarget(false);setReviewTarget(null);setAvatarConfigId(null);setWorkbenchPreview(null);setWorkbenchPane('chat');setPointCourse('全部');setPointDirection('全部');setPointQuery('');setPointPage(1);setExperimentTarget(null);setInterventionTarget(null);setCourseDetailId(null);setStudyCourseTarget(undefined);setStudyInterventionTarget(undefined);setWorkCourseFilter('全部');setWorkStatusFilter('全部');setDenied(false);setPage(p);setPickerOpen(false);setOpenGroup(getGroup(role,p)?.title||'');setModal(null);setActiveAgent(null);setProfileOpen(false);setNoticeOpen(false);setNoticeTarget(undefined)}
 useEffect(()=>{function sync(){if(lastRouteHash.current!==location.hash&&avatarLeaveGuard.current&&!avatarLeaveGuard.current()){history.pushState(null,'',lastRouteHash.current);return}const route=parseRoute(location.hash);if(route&&canPage(user,route.role,route.page,store)){if(lastRouteHash.current===location.hash&&avatarLeaveGuard.current)return;if(lastRouteHash.current!==location.hash&&!courseNavigationGuard.current()){history.pushState(null,'',lastRouteHash.current);return}if(isLegacyLocalModelRoute(location.hash))history.replaceState(history.state,'',routeHash(route.role,route.page));lastRouteHash.current=location.hash;applyRoute(route.page)}else{setDenied(true);setModal(null);setActiveAgent(null)}}window.addEventListener('hashchange',sync);window.addEventListener('popstate',sync);sync();return()=>{window.removeEventListener('hashchange',sync);window.removeEventListener('popstate',sync)}},[user.id,user.access,user.status]);
 useEffect(()=>{
  const key=sessionStorage.getItem('market-return:'+user.id);if(!key)return;
  sessionStorage.removeItem('market-return:'+user.id);
  const target=directoryFor(store,user,featuredAgents).find(a=>marketKeyForAgent(a)===key);
  if(target){setPage(target.kind==='教师分身'?'教师分身':'学生分身');setOpenGroup('资源广场');setActiveAgent(target)}
 },[user.id]);
 function go(p:string){if(!courseNavigationGuard.current())return false;if(avatarLeaveGuard.current&&!avatarLeaveGuard.current())return false;p=canonicalPage(role,p);if(!getPage(role,p)||!canPage(user,role,p,store)){setDenied(true);return false}const hash=routeHash(role,p);if(location.hash!==hash)history.pushState(null,'',hash);lastRouteHash.current=hash;applyRoute(p);return true}
 function navigate(p:string){setCatalogSession('');setCourseProductTarget(undefined);setCatalogKey('');setCatalogKind('全部');setCatalogQuery('');go(p)}
 function openMarketSession(sessionId:string){
  const session=marketSessions(store,{userId:user.id}).find(c=>c.id===sessionId);
  if(!session){setToast('会话不存在或无权访问');return}
  openMarketKey(session.agentKey,session.id);
 }
 function openMarketKey(key:string,sessionId=''){
  if(key.startsWith('course-service:')){setCourseServiceText('');setCourseSession(sessionId);setCourseServiceKey(key);return}
  if(key.startsWith('ticket:')){const [,owner,id,ticket]=key.split(':');location.hash=publicHash(owner,Number(id))+'/'+ticket;return}
  if(page!=='资源广场')navigate('资源广场');setMarketListOpen(false);setCatalogSession(sessionId);setCatalogKey(key);
 }
 function selectTeacherCourse(id:number){
  if(!data.courses.some(c=>c.id===id))return;
  setCourseId(id);setTeacherCourseReturn(r=>r&&r.page===page?{...r,id}:r);setTeacherWorkspaceReturn(r=>r&&r.page===page?{...r,courseId:id}:r);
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
 const identityPages=['用户管理','组织管理','用户与权限','课程与班级','班级与学生'];
 const saveStore=(next:Store)=>{if(next===store){setToast('操作未保存：请检查授权、班级成员或输入内容');return false}setStore(next);return true};
 const pageSpec=getPage(role,page);const pageGroup=getGroup(role,page);
 const childLabels:Record<string,string>={'我的课程':'课程列表','我的分身':'分身列表','课程管理':'课程列表','作业与测验':'作业管理','用户与权限':'角色与权限','模型管理':'模型目录','积分与账务':'钱包与流水'};
 const teacherLabels:Record<string,string>={'AI学习工作台':'教学工作台','学习笔记':'备课笔记','学习产物':'教学产物','实验积分':'教学积分'};
 const displayLabel=(title:string)=>translate(role==='管理端'?({'人工受理台':'工单中心','场景路由':'模型分配','商品管理':'资源广场管理','知识库治理':'知识库管理'} as Record<string,string>)[title]||title:role==='教师端'?teacherLabels[title]||title:title);
 const childLabel=(title:string,group:string)=>displayLabel(title==='场景路由'?'模型分配':title!==group?title:childLabels[title]||title);
 const courseDraftStart=useRef('');
 const [courseFormError,setCourseFormError]=useState('');
 const courseDialogRef=useDialogKeyboard(modal?.type==='course'||modal?.type==='courseInfo'?modal.type:false,()=>closeModal());
 const courseDirty=(modal?.type==='course'||modal?.type==='courseInfo')&&JSON.stringify(draft)!==courseDraftStart.current;
 courseNavigationGuard.current=()=>(!courseDirty||window.confirm('课程修改尚未保存，确认离开？'))&&(!brandLeaveGuard.current||brandLeaveGuard.current())&&(!experimentLeaveGuard.current||experimentLeaveGuard.current());
 useEffect(()=>{if(!courseDirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[courseDirty]);

 function switchAssignmentMode(){
  if(!assignmentQuestions){
   const q=teacherQuestions(store,user,Number(draft.courseId||course.id)).find(q=>q.id===draft.questionId&&q.enabled);
   setAssignmentQuestions([{question:q?.question||draft.question||'',max:100,referenceAnswer:draft.referenceAnswer,material:q?.material||draft.material||undefined,sourceQuestion:q?{id:q.id,version:q.version}:undefined}]);return
  }
  const first=assignmentQuestions[0];
  if((assignmentQuestions.length>1||first&&((first.type&&first.type!=='简答题')||first.explanation||first.options?.length))&&!window.confirm('返回单题设置将仅保留第一题的题干和参考答案，确定继续？'))return;
  setDraft(d=>({...d,question:first?.question||'',referenceAnswer:first?.referenceAnswer||'',material:first?.material||'',questionId:first?.sourceQuestion?.id||'',questionVersion:first?.sourceQuestion?String(first.sourceQuestion.version):''}));
  setAssignmentQuestions(null)
 }
 function changeAssignmentCourse(value:string){
  if(assignmentQuestions&& !window.confirm('切换课程会清空多题设置，确定继续？'))return;
  setAssignmentQuestions(null);setDraft(d=>({...d,courseId:value,questionId:'',questionVersion:'',material:''}))
 }
 function open(type:string,title:string,initial:Record<string,string>={},id?:number){setSubmitConfirmation(null);setAssignmentQuestions(null);const w=type==='submit'?data.works.find(w=>w.id===id&&w.status==='待提交'):undefined;const restored=w?readAnswerDraft(localStorage,user.id,w):{};courseDraftStart.current=JSON.stringify({...initial,...restored});setCourseFormError('');setDraft({...initial,...restored});setAnswerSaveStatus(Object.keys(restored).length?'已恢复本地草稿':'草稿尚未保存');setModal({type,title,id});setQuiz('');setFlash(false);setExpanded(false)}
 function change(k:string,v:string){setCourseFormError('');const next={...draft,[k]:v};setDraft(next);if(modal?.type==='submit'){const w=data.works.find(w=>w.id===modal.id);if(w)setAnswerSaveStatus(writeAnswerDraft(localStorage,user.id,w,next)?'草稿已自动保存':'草稿保存失败')}}
 function saveAnswerDraft(){const w=modal?.type==='submit'?data.works.find(w=>w.id===modal.id):undefined;if(!w)return false;const ok=writeAnswerDraft(localStorage,user.id,w,draft);setAnswerSaveStatus(ok?'草稿已保存':'草稿保存失败');return ok}
 function closeModal(){if((modal?.type==='course'||modal?.type==='courseInfo')&&JSON.stringify(draft)!==courseDraftStart.current&&!window.confirm('课程修改尚未保存，确认放弃？'))return;if(submitConfirmation){setSubmitConfirmation(null);return}if(modal?.type==='submit'&&Object.keys(draft).length&&!saveAnswerDraft()&&!window.confirm('草稿未能保存，关闭后可能丢失作答。确认离开？'))return;setModal(null)}
 function chooseCourse(c:Course){if(c.id!==course.id&&question.trim()&&!window.confirm('切换课程会清除当前未发送的问题，是否继续？'))return;if(!data.courses.some(x=>x.id===c.id)){setToast('没有此课程的访问权限');return}setCourseId(c.id);setSources(c.materials);if(c.id!==course.id)setQuestion('');setMode('课堂答疑');navigate('AI学习工作台')}
 async function send(){
  if(studySendingRef.current)return;
  const q=question.trim();
  const route=resolveModelRoute(store,user,mode as '课堂答疑',course.id,true);
  const model=store.models.find(m=>m.id===route.modelId);
  if(studyAIMode==='local'||!model||!studentModelReady(model,sharedAI)||resolvePublishedCourseQA(store,user,course.id,q)){await sendLocal();return}
  if(!q||q.length>2000||!hasCourse||!sources.length||sources.some(m=>!course.materials.includes(m))){setToast('请填写问题并选择有效课程资料');return}
  if(contentBlocked(store,q,'对话输入')){setToast('内容未通过当前安全规则，请调整后重试');return}
  const rates=modelPointRates(store,model.id);
  if(!rates){setToast('模型积分费率尚未配置');return}
  const controller=new AbortController();studyAIAbort.current=controller;
  studySendingRef.current=true;setStudySending(true);
  const selected=[...sources],targetId=course.id,sceneMode=mode;
  try{
   const loaded=await Promise.all(selected.map(async material=>{
    const asset=course.materialAssets?.[material];if(!asset)return undefined;
    const doc=await loadCourseFile(asset);return {material,assetId:asset.id,sections:doc.sections};
   }));
   if(controller.signal.aborted)return;
   const hits=teachingContext(loaded.filter((x):x is NonNullable<typeof x>=>!!x),q);
   const candidates=studentAICandidates(store,user,targetId,q,hits);
   if(!candidates.length){setToast('暂无可用的授权资料或课程问答');return}
   const messages=studentAIMessages(q,sceneMode,candidates),estimate=teachingQuote(messages,rates);
   if(Math.min(store.personal[user.id]?.points||0,spendablePoints(store.personal[user.id]?.ledger||[],targetId))<estimate){setToast('积分不足以覆盖本次预估费用，请联系教师或选择本地查阅');return}
   if(!await requestStudyQuote({model:model.name,estimate,...rates,materials:selected.length},controller.signal))return;
   const signature=JSON.stringify([targetId,q,selected,model.id,sharedAI?.revision,sceneMode]);
   if(studyAIRequest.current?.signature!==signature)studyAIRequest.current={signature,id:crypto.randomUUID()};
   const requestId=studyAIRequest.current.id;
   const result=await requestStudentAI(model,messages,controller.signal,{courseId:targetId,id:requestId,shared:sharedAI});
   if(controller.signal.aborted)return;
   const current=studyLatest.current;
   const next=commitStudentAIAnswer(current,user,{id:requestId,courseId:targetId,question:q,mode:sceneMode,sources:selected,candidates,modelId:model.id,modelFingerprint:JSON.stringify(model),result});
   if(next===current){setToast('答疑未保存，资料权限或余额可能已变更。请核对积分用量后重试。');return}
   studyAIRequest.current=null;persistEditorStore(next,current);studyLatest.current=next;setStore(next);setQuestion(old=>old.trim()===q?'':old);
  }catch(e){if(!controller.signal.aborted)setToast(e instanceof Error?e.message:'AI 答疑失败，问题已保留')}
  finally{if(studyAIAbort.current===controller)studyAIAbort.current=null;studySendingRef.current=false;setStudySending(false)}
 }
 async function sendLocal(){if(studySendingRef.current)return;if(contentBlocked(store,question,'对话输入')){setToast('内容未通过当前安全规则，请调整后重试');return}if(!hasCourse){setToast('暂无授权课程');return}if(!question.trim())return;if(!sources.length||sources.some(s=>!course.materials.includes(s))){setToast('请至少选择一项有效学习来源');return}const input={courseId:course.id,q:question,mode,sources:[...sources]};if(input.q.trim().length>2000){setToast('问题不能超过2000字');return}studySendingRef.current=true;setStudySending(true);try{const qa=resolvePublishedCourseQA(store,user,course.id,question);const results=qa?[]:await Promise.all(sources.flatMap(material=>{const asset=course.materialAssets?.[material];return asset?[loadCourseFile(asset).then(doc=>({material,assetId:asset.id,sections:doc.sections})).catch(()=>null)]:[]}));if(!qa&&results.some(r=>r===null)){setToast('部分资料读取失败，请取消选择无法读取的资料后重试。');return}const documentHit=matchDocumentSections(results.filter((x):x is NonNullable<typeof x>=>x!==null),question);const payload={...input,documentHit};if(recordCourseChat(store,user,payload)===store){setToast('无法发送，请检查课程权限、资料或输入内容');return}setStore(s=>{if(recordCourseChat(s,user,payload)===s)return s;let next=s;if(courseMemoryEnabled(s,user,course.id))next=syncCourseLearningMemories(s,user,course.id,reviewRows(s,user,user.id,[course.id]).filter(r=>r.point&&r.status!=='已通过自测').map(r=>({point:r.point!,ref:r.id})));return recordCourseChat(next,user,payload)});setQuestion(q=>q===input.q?'':q)}catch{setToast('资料读取或发送失败，请重试。问题已保留。')}finally{studySendingRef.current=false;setStudySending(false)}}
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
 else if(m.type==='assign'){if(!required('title')||!assignmentQuestions&&!required('question')&&!draft.questionId)return setToast('请填写标题与题目');const selected=teacherQuestions(store,user,Number(draft.courseId||course.id)).find(q=>q.id===draft.questionId&&q.enabled);if(!assignmentQuestions&&draft.questionId&&!selected)return setToast('题目已失效，请重新选择');const questions=assignmentQuestions||[{question:draft.question||selected?.question||'',max:100,referenceAnswer:draft.referenceAnswer,material:draft.material||undefined,sourceQuestion:selected?{id:selected.id,version:Number(draft.questionVersion)}:undefined}];if(!saveStore(publishAssignment(store,user,Number(draft.courseId||course.id),draft.title,'',{kind:draft.kind==='测验'?'测验':'作业',dueAt:draft.dueAt,assignmentId:draft.assignmentId,questions})))return;setWorkCourseFilter('全部');setWorkStatusFilter('全部');setAssignmentListVersion(v=>v+1)}
 else if(m.type==='submit'){const w=data.works.find(x=>x.id===m.id&&x.status==='待提交');if(!w)return setToast('任务已提交或不可访问');const issue=submissionIssue(data.courses.find(c=>c.id===w.courseId),w.dueAt);if(issue)return setToast(issue);const total=w.items?.length||1,answered=w.items?.length?w.items.filter(q=>validItemAnswer(q,draft['answer:'+q.id])).length:Number(!!draft.answer?.trim());if(answered<total)return setToast('还有 '+(total-answered)+' 道题未作答，请检查后提交');const marked=Object.keys(draft).filter(k=>k.startsWith('mark:')&&draft[k]==='true').length;if(!confirmed){setSubmitConfirmation({id:w.id,total,marked});return}if(submitConfirmation?.id!==w.id)return;if(w?.items?.length){const answers=Object.fromEntries(w.items.map(q=>[q.id,draft['answer:'+q.id]||'']));if(!saveStore(submitAssignmentItems(store,user,w.id,answers)))return}else{if(!required('answer'))return setToast('请填写作答内容');setData(d=>({...d,works:d.works.map(w=>w.id===m.id?{...w,answer:draft.answer,status:'待批阅'}:w)}))}removeAnswerDraft(localStorage,user.id,w);setSubmitConfirmation(null)}
 else if(m.type==='review'){const w=data.works.find(x=>x.id===m.id);if(w?.items?.length){if(w.items.some(q=>!draft['grade:'+q.id]?.trim()))return setToast('请填写每题得分');const grades=Object.fromEntries(w.items.map(q=>[q.id,{awarded:Number(draft['grade:'+q.id]),comment:draft['comment:'+q.id]||'',releaseAnswer:draft['release:'+q.id]==='true'}]));if(!saveStore(gradeAssignmentItems(store,user,w.id,grades,draft.comment||'')))return}else{const score=Number(draft.score);if(!draft.score?.trim()||!Number.isFinite(score)||score<0||score>100)return setToast('分数须为0至100');setData(d=>({...d,works:d.works.map(w=>w.id===m.id?{...w,score,comment:draft.comment||'',status:'待发布'}:w)}))}}
 else if(m.type==='points'){const n=Number(draft.amount);if(!/^\d+(?:\.\d{1,4})?$/.test(draft.amount?.trim()||'')||!Number.isFinite(n)||n<=0||n>1000000)return setToast('请输入大于0且不超过1000000的积分，最多四位小数');if(!draft.courseId)return setToast('请选择发放课程');if(!saveStore(grantPoints(store,user,draft.classId||'',n,Number(draft.courseId),draft.grantId,draft.recipientIds===undefined?undefined:draft.recipientIds.split(',').filter(Boolean))))return}
 else if(m.type==='deleteAvatar'){setData(d=>({...d,avatars:d.avatars.filter(a=>a.id!==m.id)}))}

 setModal(null);setToast('操作成功 · 数据已保存')
 }
 const field=(label:string,key:string,area=false)=> <label className="field">{label}{area?<textarea aria-label={label} value={draft[key]||''} onChange={e=>change(key,e.target.value)}/>:<input aria-label={label} value={draft[key]||''} onChange={e=>change(key,e.target.value)}/>}</label>;
 const metric=(label:string,value:string|number,sub:string)=><div className="metric"><span>{label}</span><strong>{value}</strong><small>{sub}</small></div>;
 const header=(title:string,desc:string,action?:React.ReactNode)=><div className="heading"><div><h1>{displayLabel(title)}</h1><p>{translate(desc)}</p></div>{action}</div>;
 const status=(s:string)=><span className={'status '+(s==='已发布'?'green':'')}>{s}</span>;
 const categoryNodes=categoryTree(store,featuredAgents);const agents=directoryFor(store,user,featuredAgents);useEffect(()=>{if(!activeAgent)return;const current=agents.find(a=>a.id===activeAgent.id);if(!current){setActiveAgent(null);setAgentQuestion('')}else if(JSON.stringify(current)!==JSON.stringify(activeAgent))setActiveAgent(current)},[activeAgent?.id,JSON.stringify(agents)]);const plazaKind=page==='资源广场'?'全部':resourceKindByPage[page];const filteredAgents=filterTreeDirectory(agents,plazaKind||category,selectedTrail(categoryNodes,plazaKind||category,categoryPath),agentQuery);
 const rooms=roomsFor(store,user,featuredAgents);

 function recordAgentMessage(_agent:DiscoverAgent,_q:string){setToast('请选择已发布服务后对话。');return false}
 function sendAgent(){if(!activeAgent||!agentQuestion.trim())return;if(!agents.some(a=>a.id===activeAgent.id)){setActiveAgent(null);setToast('分身不存在或访问权限已失效');return;}if(recordAgentMessage(activeAgent,agentQuestion))setAgentQuestion('')}

 const home=page.endsWith('驾驶舱');const myExperimentAssignments=experimentAssignmentsFor(store,user);const myExperimentRuns=experimentRunsFor(store,user);const pendingExperimentRuns=myExperimentRuns.filter(r=>['待开始','进行中','需补充'].includes(r.status)&&!experimentSubmissionIssue(data.courses.find(c=>c.id===r.courseId),myExperimentAssignments.find(a=>a.id===r.assignmentId)?.dueDate));
 const homeQuiz=role==='学生端'?studentLearningSummary(store,user,data.courses.map(c=>c.id)).quiz:quizSummary([]);
 const homeInterventions=role==='学生端'?studyInterventionsFor(store,user).filter(x=>!x.completedAt):[];
 const pendingWorks=data.works.filter(w=>actionableWork(w,data.courses.find(c=>c.id===w.courseId)));
 const publishedWorks=data.works.filter(w=>w.status==='已发布');
 const allHomeReviews=role==='学生端'?reviewRows(store,user,user.id,data.courses.map(c=>c.id)):[];const homeReviews=allHomeReviews.filter(r=>r.status==='待复习'||r.status==='复习中');const homeVerification=allHomeReviews.filter(r=>r.status==='已复习'&&(r.testIds.length||r.studioArtifactId));const reviewWorks=publishedWorks.filter(w=>w.score<60&&!allHomeReviews.some(r=>r.workId===w.id));
 const activeReview=role==='学生端'&&reviewTarget?reviewRows(store,user,user.id,[course.id]).find(r=>r.id===reviewTarget):undefined;
 function openTargetReview(c:Course,m?:string,row?:ReviewRow){chooseCourse(c);setMode('课后复习');if(m&&c.materials.includes(m))setSources([m]);if(row){setReviewTarget(row.id);setQuestion(('请结合课程资料引导我复习这道题，解释相关知识点，不改变正式成绩。题目：'+row.title+'；我的作答：'+row.answer).slice(0,2000))}}
 function openStudioReview(row:ReviewRow){const c=data.courses.find(c=>c.id===row.courseId),item=artifactsFor(store,user).find(a=>a.id===row.studioArtifactId&&a.courseId===row.courseId&&a.studio?.kind==='自测题');if(!c||!item){setToast('原自测产物已失效');return}openTargetReview(c,row.material,row);open('studioReview','原题复测',{artifactId:item.id})}
 function openTargetQuiz(c:Course,m?:string,p?:string,ids?:string[]){const material=m&&c.materials.includes(m)?m:undefined;chooseCourse(c);setMode('课后复习');if(material)setSources([material]);const available=studentQuestions(store,user,c.id).filter(q=>ids?ids.includes(q.id):p?q.point===p&&(!material||q.material===material):material?q.material===material:true);if(available.length){setStudyQuizTarget({material,point:p,questionIds:ids?available.map(q=>q.id):undefined,materials:material&&!ids?[material]:undefined});open('courseQuiz','课程知识点自测');return}if(ids){setToast('关联自测题已失效，请联系教师重新配置。');return}const ready=(material?[material]:c.materials).filter(x=>!!c.materialAssets?.[x]);if(ready.length){setSources(ready);setWorkbenchPane('studio');setStudyStudioLaunch(crypto.randomUUID());return}setToast('当前章节暂无可生成自测的原文，请先学习课程资料或联系教师发布题目。');setWorkbenchPane('source')}
 const avgScore=publishedWorks.length?publishedWorks.reduce((sum,w)=>sum+w.score,0)/publishedWorks.length:null;
 const [avatarProductId,setAvatarProductId]=useState<number|null>(null);
 const personalAgents=agents.filter(a=>a.ownerId===user.id&&a.id.startsWith('personal-'));


 function ownAvatarProducts(id:number){
  const published=marketEntries(store,featuredAgents).filter(e=>e.ownerId===user.id&&e.avatarId===id);
  const courses=data.courses.flatMap(c=>{const e=courseServiceEntry(store,user,c.id);return e&&e.ownerId===user.id&&e.avatarId===id?[e]:[]});
  return [...published,...courses];
 }
 function enterPersonalAgent(a:DiscoverAgent){
  if(a.ownerId!==user.id||a.avatarId===undefined){setToast('分身不存在或权限已失效');return}
  const products=ownAvatarProducts(a.avatarId);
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
 return <div className="layout"><aside><div className="brand"><PlatformBrandMark brand={getPlatformBrand(store)} className="mark"/><div><b>{brandName(getPlatformBrand(store))}</b><small>{translate("AI 教学实训")}</small></div></div><div className="nav-label">{translate(role)} / {translate('工作空间')}</div><nav className="menu-scroll" aria-label={translate(role+'导航')}>{sidebarFor(role).map(g=>({...g,pages:g.pages.filter(p=>p.title!=='测试数据重置'&&canPage(user,role,p.title,store))})).filter(g=>g.pages.length>0).map(group=>{const isSingle=group.pages.length===1;const active=group.pages.some(p=>p.title===page);const expanded=openGroup===group.title;return <div className="menu-group" key={group.title}><button className={'nav '+(active?(isSingle?'active':'group-active'):'')} aria-current={isSingle&&active?'page':undefined} aria-expanded={isSingle?undefined:expanded} onClick={()=>isSingle?navigate(group.pages[0].title):setOpenGroup(expanded?'':group.title)}><span className="nav-icon" aria-hidden="true">{group.icon}</span><span className="nav-title">{displayLabel(group.title)}</span>{!isSingle&&<span className="nav-chevron" aria-hidden="true">{expanded?'⌄':'›'}</span>}</button>{!isSingle&&expanded&&<div className="nav-children">{group.pages.map(p=><button key={p.title} className={'subnav '+(p.title===page?'active':'')} aria-current={p.title===page?'page':undefined} onClick={()=>navigate(p.title)}><span className="sub-dot"/>{childLabel(p.title,group.title)}</button>)}</div>}</div>})}</nav>{role!=='管理端'&&<div className="student-nav-footer"><button className={'nav '+(page==='服务支持'?'active':'')} aria-current={page==='服务支持'?'page':undefined} onClick={()=>navigate('服务支持')}><span className="nav-icon" aria-hidden="true">☏</span><span className="nav-title">服务支持</span></button></div>}</aside><main><header><div className="crumb">{translate(role)} / {pageGroup&&pageGroup.title!==page?displayLabel(pageGroup.title)+' / ':''}{displayLabel(page)}</div><div className="top-right">{role!=='管理端'&&<button className="notice-trigger" aria-label="消息通知" onClick={()=>setNoticeOpen(true)}>♧ 消息{unreadNotices>0&&<span>{unreadNotices}</span>}</button>}<button className="identity-chip" onClick={()=>setProfileOpen(true)}><span className="user-icon">{user.name.slice(0,1)}</span><span>{user.name}<small>{translate(role)} · {user.id}</small></span></button><button className="logout-btn" onClick={()=>{if((!avatarLeaveGuard.current||avatarLeaveGuard.current())&&courseNavigationGuard.current())onLogout()}}>退出登录</button><LanguageSwitch/></div></header><div className={"content"+(page==="AI学习工作台"?" wb-content":"")}>{teacherCourseUnavailable?<section className="empty" role="alert"><h2>该班课程已失去授权或已删除</h2><p>当前操作已暂停，请返回课程管理重新选择授权班级。</p><button onClick={()=>go(teacherWorkspaceReturn?.page===page?'AI学习工作台':'课程管理')}>{teacherWorkspaceReturn?.page===page?'返回教学工作台':'返回课程管理'}</button></section>:<>{avatarProductId!==null&&<AvatarProductPicker entries={ownAvatarProducts(avatarProductId)} onClose={()=>setAvatarProductId(null)} onPick={key=>{setAvatarProductId(null);setCourseServiceText('');setCourseServiceKey(key)}}/>} <StudioTaskRunner key={user.id} store={store} user={user} setStore={setStore} notify={setToast}/>{role==='学生端'&&page!=='沙盒工作区'&&experimentReturn?.page===page&&myExperimentRuns.some(r=>r.id===experimentReturn.runId)&&<div className="course-list-toolbar" style={{marginBottom:12}}><span className="muted">当前实验：{experimentReturn.title} · 操作完成后返回提交成果</span><button onClick={()=>{const target=experimentReturn;if(go('实验项目'))setExperimentTarget({courseId:target.courseId,runId:target.runId})}}>返回实验详情</button></div>}
 {role==='学生端'&&page==='学习驾驶仓'&&<div className="student-home student-home-v2 student-home-v3 student-home-premium student-home-chat">
 <HomeWelcome user={user} points={data.points} pointsLabel="实验积分总余额" onPoints={()=>navigate('实验积分')}/>
 <div className="home-chat-layout"><ConversationHome leaveGuard={avatarLeaveGuard} onBrowse={()=>navigate('资源广场')} store={store} user={user} setStore={setStore} platform={featuredAgents} initialRoomId={homeRoomId}/><div className="home-balanced home-quick-sidebar"><div className="home-column"><StudentTaskPanel onAssignments={()=>navigate('作业与测验')} onExperiments={()=>navigate('实验项目')} tasks={[
 ...pendingWorks.map(w=>({key:'work-'+w.id,title:w.title,description:w.course+' · 待提交作业',action:'去作答',run:()=>{navigate('作业与测验');open('submit',w.title,{},w.id)}})),
 ...pendingExperimentRuns.map(r=>({key:'exp-'+r.id,title:myExperimentAssignments.find(a=>a.id===r.assignmentId)?.title||'课程实验',description:(data.courses.find(c=>c.id===r.courseId)?.name||'课程')+' · '+r.status,action:'去实验',run:()=>{navigate('我的实验');setExperimentTarget({courseId:r.courseId,runId:r.id})}})),
 ...homeInterventions.map(t=>({key:'intervention-'+t.id,title:t.kind,description:(data.courses.find(c=>c.id===t.courseId)?.name||'课程')+' · 待反馈',action:'去处理',run:()=>{navigate('我的学情');setStudyCourseTarget(t.courseId);setStudyInterventionTarget(t.id)}}))
 ]}/><section className="home-panel home-priority-courses"><HomePanelHeading title="我的课程" icon={<HomeIcon kind="book"/>} count={data.courses.length} action={<button className="text-link" onClick={()=>navigate('我的课程')}>全部课程 →</button>}/>{data.courses.length?<div className="course-home-list">{data.courses.slice(0,3).map(c=><div className="course-home-row" key={c.id}><div className="course-symbol"><HomeIcon kind="book"/></div><div className="course-home-copy"><b>{c.name}</b><small>{c.teacher} · {c.materials.length} 项资料</small></div><button onClick={()=>{setQuestion('');chooseCourse(c)}}>进入学习</button></div>)}</div>:<div className="home-empty">暂无授权课程，请联系教师分配班级。</div>}</section></div><div className="home-column"><StudentNoticePanel store={store} notices={store.notices.filter(n=>!n.withdrawnAt&&allowedClasses.some(c=>c.id===n.classId)).sort((a,b)=>b.id-a.id)} onOpen={id=>{setNoticeTarget(id);setNoticeOpen(true)}}/><section className="home-panel home-priority-advice"><HomePanelHeading title="学习建议" icon={<HomeIcon kind="advice"/>} action={<button className="text-link" onClick={()=>navigate('我的学情')}>我的学情 →</button>}/><div className="study-advice"><span>知识点自测</span><b>{homeQuiz.answered?'最近自测正确率 '+Math.round(homeQuiz.correct/homeQuiz.answered*100)+'%':'暂无自测评估数据'}</b></div><p className="home-hint">{homeQuiz.answered?'按各题最近一次作答统计，不代表全部知识点掌握率。':'完成自测后生成复习建议。'}</p>{homeReviews.slice(0,1).map(r=><div className="home-task-row" key={r.id}><span className="task-dot review"/><div><b>{r.title}</b><small>{data.courses.find(c=>c.id===r.courseId)?.name} · {r.status}</small></div><button onClick={()=>{const c=data.courses.find(c=>c.id===r.courseId);if(c){const next=saveReviewProgress(store,user,r.id,'start');if(next!==store)setStore(next);openTargetReview(c,r.material,r)}}}>去复习</button></div>)}{!homeReviews.length&&homeVerification.slice(0,1).map(r=><div className="home-task-row" key={r.id}><span className="task-dot review"/><div><b>{r.title}</b><small>已复习 · 待自测验证</small></div><button onClick={()=>{const c=data.courses.find(c=>c.id===r.courseId);if(c){if(r.studioArtifactId)openStudioReview(r);else openTargetQuiz(c,r.material,r.point,r.testIds)}}}>去自测</button></div>)}{!homeReviews.length&&!homeVerification.length&&reviewWorks.slice(0,1).map(w=><div className="home-task-row" key={w.id}><span className="task-dot review"/><div><b>{w.title}</b><small>{w.course} · {w.score} 分</small></div><button onClick={()=>{setQuestion('');startReview(w)}}>去复习</button></div>)}{!homeReviews.length&&!homeVerification.length&&!reviewWorks.length&&<div className="home-empty">{studySuggestion}</div>}</section></div></div></div></div>}
 {role==='学生端'&&page==='我的学情'&&<><StudyFeedback key={(studyCourseTarget||'all')+':'+studyWrongTarget} initialCourse={studyCourseTarget} initialIntervention={studyInterventionTarget} initialWrong={studyWrongTarget} onQuiz={openTargetQuiz} onStudioQuiz={openStudioReview} store={store} user={user} setStore={setStore} notify={setToast} onReview={openTargetReview} onGrades={filter=>{if(go('作业与测验')){setWorkCourseFilter(filter);setWorkStatusFilter('已出成绩')}}} onWork={(id,itemId)=>{const w=data.works.find(w=>w.id===id&&w.status==='已发布');if(w&&go('作业与测验')){setWorkCourseFilter(String(w.courseId));setWorkStatusFilter('已出成绩');const index=w.items?.findIndex(q=>q.id===itemId)??-1;open('detail',w.title,index>=0?{__current:String(index),__reviewItem:itemId!}:{},w.id)}}}/></>}
 {role==='教师端'&&page==='AI出题'&&<>{header(page,'维护授权课程的自测题目及知识点。',hasCourse?<select aria-label="出题所属课程" value={course.id} onChange={e=>selectTeacherCourse(Number(e.target.value))}>{data.courses.map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select>:null)}<TeacherQuiz key={course.id} seedDraft={teacherQuizDraft} store={store} user={user} courseId={course.id} setStore={setStore} notify={setToast}/></>}
 {role==='教师端'&&page==='学情分析'&&<>{header(page,'按授权课程及学生查看学习记录，发起定向教学干预。')}<TeacherStudyAnalysis key={studyCourseTarget??'all'} store={store} user={user} initialCourse={studyCourseTarget} onIntervention={(courseId,studentId,context)=>{navigate('教学干预');setInterventionTarget({courseId,studentId,context})}}/></>}
 {role==='教师端'&&page==='教学干预'&&<>{header(page,'向指定学生或全班推送复习资料和定向答疑建议，跟踪学生反馈。')}<div className="actions"><button onClick={()=>{const id=interventionTarget?.courseId??studyCourseTarget;navigate('学情分析');setStudyCourseTarget(id)}}>← 返回学情分析</button></div><StudyFeedback key={interventionTarget?interventionTarget.courseId+'-'+interventionTarget.studentId:'interventions'} store={store} user={user} setStore={setStore} notify={setToast} teacherMode="intervention" initialCourse={interventionTarget?.courseId??studyCourseTarget} initialStudent={interventionTarget?.studentId} initialContext={interventionTarget?.context} initialKind={interventionTarget?.followUp?'定向答疑':undefined} onReview={()=>{}}/></>}

 {cockpitReturn&&page!=='教学驾驶舱'&&<button className="back-link" onClick={()=>go('教学驾驶舱')}>← 返回教学驾驶舱</button>}
 {role==='教师端'&&page==='会话工作区'&&<div className="teacher-conversation-page"><button className="back-link" onClick={()=>go('教学驾驶舱')}>← 返回教学驾驶舱</button><ConversationHome leaveGuard={avatarLeaveGuard} standalone store={store} user={user} setStore={setStore} platform={featuredAgents} onBrowse={()=>navigate('资源广场')} onManageGroups={()=>navigate('分组管理')}/></div>}
 {role==='教师端'&&page==='教学驾驶舱'&&<TeachingCockpit leaveGuard={avatarLeaveGuard} store={store} user={user} initialRoomId={homeRoomId} setStore={setStore} platform={featuredAgents} onNotice={classId=>open('notice','发布学习通知',classId?{classId}:{})} onWithdraw={id=>{const next=withdrawNotice(store,user,id);if(next===store){setToast('无法撤回，请检查通知权限');return}persistEditorStore(next,store);setStore(next);setToast('教学通知已撤回')}} onPage={(p,id,runId,status)=>{if(!go(p))return;setCockpitReturn(true);if(id!==undefined)setCourseId(id);if(p==='实验成果')setExperimentTarget({courseId:id,runId,status:status||'待验收'});if(p==='学情分析'||p==='教学干预')setStudyCourseTarget(id);if(p==='课程管理')setTeacherCourseFocus(id??null);if(p==='作业与测验'){setWorkCourseFilter(id===undefined?'全部':String(id));setWorkStatusFilter(status||(id===undefined?'全部':'待批阅'))}}} onWork={w=>{if(go('作业与测验')){setCockpitReturn(true);setWorkCourseFilter(String(w.courseId));setWorkStatusFilter('待批阅');open('review','教师批阅',{score:'',comment:''},w.id)}}} onFollowUp={(courseId,studentId)=>{if(go('教学干预')){setCockpitReturn(true);setInterventionTarget({courseId,studentId,followUp:true})}}}/> }
 {role==='管理端'&&page==='运营驾驶舱'&&(canManageAdminPage(store,user,'服务结算')?<TrainingStatistics store={store} user={user} navigate={navigate}/>:<section className="table-wrap"><h1>运营驾驶舱</h1><p className="muted">以下为当前账号可访问的菜单。</p><div className="actions">{sidebarFor('管理端').filter(g=>g.title!=='运营驾驶舱'&&g.pages.some(p=>p.title!=='测试数据重置'&&canPage(user,role,p.title,store))).map(g=><button key={g.title} onClick={()=>navigate(g.pages.find(p=>p.title!=='测试数据重置'&&canPage(user,role,p.title,store))!.title)}>{g.title}</button>)}</div></section>)}
 {home&&role==='学生端'&&<>{header(page,role==='学生端'?'欢迎回来，开始今天的学习与实训。':'查看教学与平台业务概况。',null)}<div className="hero"><div><span>AI TEACHING & LEARNING</span><h2>{role==='学生端'?'课程学习，分身陪伴':'统一管理 AI 教学资源'}</h2><p>课程学习、智能体实训与教学反馈</p>{role==='学生端'&&<button className="hero-link" onClick={()=>navigate('资源广场')}>探索资源 <span>→</span></button>}</div><div className="orb">✦</div></div><div className="metrics">{metric('课程数量',data.courses.length,'当前课程')}{metric('待批阅作业',data.works.filter(w=>w.status==='待批阅').length,'实时业务状态')}{metric('授权班级',allowedClasses.length,'当前数据范围')}{metric('学生钱包总余额',data.points.toFixed(4),'授权范围内积分余额')}</div><section><h2>课程与待办</h2><div className="cards">{data.courses.map(c=><article key={c.id}><div className="tile-icon">▤</div><h3>{c.name}</h3><p>{c.teacher} · {c.materials.length} 项学习资料</p><button onClick={()=>role==='学生端'?chooseCourse(c):navigate('课程与班级')}>{role==='学生端'?'进入学习':'进入管理'}</button></article>)}</div></section><section><h2>学习通知</h2>{data.notices.length?data.notices.map((n,i)=><p key={i} className="notice">{n}</p>):<p className="muted">暂无新通知</p>}</section></>}
 {role!=='管理端'&&<CourseServiceDialog key={user.id} store={store} setStore={setStore} platform={featuredAgents} user={user} entryKey={courseServiceKey} sessionId={courseSession||undefined} initialText={courseServiceText} onClose={()=>{setCourseServiceKey('');setCourseSession('');setCourseServiceText('')}}/>}
 {role==='学生端'&&page==='我的课程'&&<StudentCourses serviceFor={id=>courseServiceEntry(store,user,id)} courses={data.courses} classNameFor={id=>allowedClasses.find(b=>b.id===id)?.name||'授权课程'} pendingFor={id=>pendingWorks.filter(w=>w.courseId===id).length} experimentsFor={id=>pendingExperimentRuns.filter(r=>r.courseId===id).length} onStudy={(c,materials)=>{chooseCourse(c);if(materials)setSources(materials.filter(m=>c.materials.includes(m)))}} onChat={c=>{const entry=courseServiceEntry(store,user,c.id);if(entry)setCourseServiceKey(entry.key);else setToast('本课程尚未发布课程专属服务，请联系授课教师')}} onWork={c=>{navigate('作业与测验');setWorkCourseFilter(String(c.id))}} onFeedback={c=>{navigate('我的学情');setStudyCourseTarget(c.id)}} onExperiment={c=>{navigate('我的实验');setExperimentTarget({courseId:c.id})}} detailId={courseDetailId} onDetail={setCourseDetailId} term={termFilter} onTerm={setTermFilter} query={courseQuery} onQuery={setCourseQuery}/>}
 {role==='教师端'&&teacherWorkspaceReturn?.page===page&&data.courses.some(c=>c.id===teacherWorkspaceReturn.courseId)&&<button className="back-link" onClick={returnToTeacherWorkspace}>← 返回教学工作台</button>}
 {role==='教师端'&&teacherCourseReturn?.page===page&&data.courses.some(c=>c.id===teacherCourseReturn.id)&&<button className="back-link" title={data.courses.find(c=>c.id===teacherCourseReturn.id)?.name} onClick={()=>{const id=teacherCourseReturn.id;if(go('课程管理'))setTeacherCourseFocus(id)}}>← 返回课程详情</button>}
 {page==='课程管理'&&role==='教师端'&&<TeacherCourseManagement store={store} user={user} initialCourseId={teacherCourseFocus}
 onCreate={()=>open('course','新增课程',{academicYear:currentAcademicYear(),semester:'第一学期',classIds:JSON.stringify(allowedClasses.length ? [allowedClasses.find(c=>c.id===course.classId)?.id||allowedClasses[0].id] : [])})}
 onEdit={c=>open('courseInfo','编辑课程信息',{name:c.name,academicYear:c.academicYear||'',semester:c.semester||'',intro:c.courseIntro||'',teachingStatus:coursePhase(c),teachingStartDate:c.teachingStartDate||'',teachingEndDate:c.teachingEndDate||''},c.id)}
 onPlans={(id,plans)=>{const next=saveCourseTeachingPlans(store,user,id,plans);if(next===store){setToast('教学计划未保存，请检查班级授权、日期或同名课程');return false}setStore(next);setToast('班级教学计划已保存');return true}}
 onUnlink={id=>{const next=unlinkCourseTeachingPlan(store,user,id);if(next===store){setToast('解除失败，请检查课程授权');return false}setStore(next);setToast('已解除关联，班级课程记录已保留');return true}}
 onTransition={(id,to)=>{const next=setCourseTeachingStatus(store,user,id,to);if(next===store){setToast('状态未更新，请检查课程授权');return false}setStore(next);setToast(to==='已结束'?'课程已结课':'课程已开课');return true}}
 onSnooze={id=>{const next=snoozeCourseReminder(store,user,id);if(next!==store){setStore(next);setToast('已延后至明天提醒')}else setToast('提醒未延后，课程状态或授权可能已变更')}}
 onReminder={(id,kind,muted)=>{const next=setCourseReminderMuted(store,user,id,kind,muted);if(next!==store){setStore(next);setToast(muted?'已关闭本班'+kind+'提醒，可在课程详情恢复':'已恢复本班'+kind+'提醒')}else setToast('提醒设置未更新，请检查课程权限')}}
 onCancelCourse={(id,reason)=>{const next=cancelCoursePlan(store,user,id,reason);if(next===store)return false;setStore(next);setToast('已取消本班安排，历史记录已保留');return true}}
 onRestoreCourse={id=>{const next=restoreCoursePlan(store,user,id);if(next===store)return false;setStore(next);setToast('本班课程已恢复');return true}}
 onDelete={id=>{const next=deleteCourse(store,user,id);if(next===store){setToast('课程无法删除，请检查关联记录和权限');return false}setStore(next);setToast('课程已删除，审计快照已保留');return true}}
 onNavigate={(p,id)=>{if(p==='技能商品'){if(!go(p))return;setCourseProductTarget(id);setTeacherCourseReturn({id,page:p});return}if(!go(p))return;setTeacherCourseReturn({id,page:p});setCourseId(id);if(p==='作业与测验'){setWorkCourseFilter(String(id));setWorkStatusFilter('全部')}if(p==='实验安排'||p==='实验成果')setExperimentTarget({courseId:id});if(p==='学情分析')setStudyCourseTarget(id)}}/>}
 {page==='教材与资料'&&role==='教师端'&&<TeacherCourseFiles key={course.id} store={store} user={user} courseId={course.id} onCourse={selectTeacherCourse} setStore={setStore} notify={setToast}/>}
 {page==='问答库'&&role==='教师端'&&<CourseQAPanel seedDraft={teacherQADraft} reference={teacherQAReference} store={store} user={user} courseId={course.id} onCourse={selectTeacherCourse} setStore={setStore} notify={setToast}/>}
 {role==='教师端'&&page==='AI学习工作台'&&<>
  {hasCourse?<TeacherTeachingWorkspace key={course.id} store={store} user={user} course={course} courses={data.courses} onCourse={selectTeacherCourse} setStore={setStore} notify={setToast} onCreateQuiz={draft=>{if(go('AI出题')){setCourseId(course.id);setTeacherQuizDraft(draft);setTeacherWorkspaceReturn({page:'AI出题',courseId:course.id})}}} onCreateQA={draft=>{if(go('问答库')){setCourseId(draft.courseId||course.id);setTeacherQADraft(draft);setTeacherWorkspaceReturn({page:'问答库',courseId:course.id})}}} onQA={(id,version)=>{if(go('问答库')){setCourseId(course.id);setTeacherQAReference({id,version});setTeacherWorkspaceReturn({page:'问答库',courseId:course.id})}}} onNote={id=>{if(notesFor(store,user).some(n=>n.id===id)&&go('学习笔记')){setNoteDetailTarget(id);setTeacherWorkspaceReturn({page:'学习笔记',courseId:course.id})}}} onTool={(p,id)=>{if(go(p)){setCourseId(id);setTeacherWorkspaceReturn({page:p,courseId:id});if(p==='作业与测验'){setWorkCourseFilter(String(id));setWorkStatusFilter(data.works.some(w=>w.courseId===id&&w.status==='待批阅')?'待批阅':'全部')}if(p==='学情分析')setStudyCourseTarget(id);if(p==='教学干预'){setStudyCourseTarget(id);setInterventionTarget({courseId:id,studentId:'全部'})}}}}/>:<section className="empty"><h1>教学工作台</h1><p>暂无授权课程，请联系管理员分配授课班级。</p></section>}
 </>}
 {role==='学生端'&&page==='AI学习工作台'&&!hasCourse&&<>{header(page,'暂无授权课程')}<section className="empty">请联系教师或管理人员分配课程班级。</section></>}
 {role==='学生端'&&page==='AI学习工作台'&&hasCourse&&<div className="workbench-page student-workbench">{studyQuoteDialog}{role==='学生端'&&<button className="back-link" onClick={()=>{navigate('我的课程');setCourseDetailId(course.id)}}>← 返回课程详情</button>}<StudentWorkbenchHeading store={store} course={course} courses={data.courses} onCourse={chooseCourse}/><StudentAIControls checking={studyAIChecking} onRefresh={()=>setStudyAIRefresh(n=>n+1)} shared={sharedAI} store={store} user={user} courseId={course.id} scene={mode} preference={studyAIMode} onPreference={setStudyAIMode} sending={!!studyAIAbort.current&&studySending} onStop={()=>studyAIAbort.current?.abort()}/><div className="study-scene-bar"><span>学习场景</span><div className="tabs wb-learning-scenes" aria-label="学习场景">{modes.map(m=><button key={m} aria-pressed={mode===m} className={mode===m?'selected':''} onClick={()=>setMode(m)}>{m}</button>)}</div></div><div className="wb-mobile-tabs" aria-label="工作台分栏">{([{key:"source",name:"学习来源"},{key:"chat",name:"AI对话"},{key:"studio",name:"Studio创作"}] as const).map(p=><button key={p.key} aria-pressed={workbenchPane===p.key} className={workbenchPane===p.key?"selected":""} onClick={()=>setWorkbenchPane(p.key)}>{p.name}</button>)}</div><div className={"workbench wb-pane-"+workbenchPane}><section className="wb-sources"><div className="wb-panel-heading"><span className="study-panel-icon"><StudentWorkbenchIcon name="source"/></span><h2>学习来源</h2><span className="study-source-count">已选 {sources.filter(m=>course.materials.includes(m)).length}/{course.materials.length}</span></div>{course.materials.length>1&&<div className="study-source-actions"><button type="button" disabled={sources.length===course.materials.length} onClick={()=>setSources([...course.materials])}>全选</button><button type="button" disabled={!sources.length} onClick={()=>setSources([])}>清空选择</button></div>}<div className="wb-source-scroll">{!course.materials.length&&<p className="muted">暂无课程资料，请联系教师发布资料。</p>}{(()=>{const {books,unassigned}=materialSections(course);const row=(m:string,chapter?:string)=><div className="document-source-row" key={m}><label className="source"><input type="checkbox" checked={sources.includes(m)} onChange={e=>setSources(s=>e.target.checked?[...s.filter(x=>x!==m),m]:s.filter(x=>x!==m))}/><span className="wb-source-name">{chapter?<><b>{chapter}</b><small>{m}</small></>:m}</span></label><button onClick={()=>{setPreviewLabel(undefined);setWorkbenchPreview(m)}} aria-label={'预览 '+m}>预览</button></div>;return <>{books.map(b=><div className="source-book" key={b.book}><h4>{b.book}</h4>{b.chapters.map(ch=><div className="source-chapter" key={ch.chapter}>{ch.files.length>1?<><label className="source chapter-toggle"><input type="checkbox" checked={ch.files.every(m=>sources.includes(m))} onChange={e=>setSources(prev=>e.target.checked?[...new Set([...prev,...ch.files])]:prev.filter(m=>!ch.files.includes(m)))}/><b>{ch.chapter}</b></label>{ch.files.map(m=>row(m))}</>:row(ch.files[0],ch.chapter)}</div>)}</div>)}{unassigned.length>0&&<div className="source-book"><h4>其他资料</h4>{unassigned.map(m=>row(m))}</div>}</>})()}</div></section><section className="chat wb-chat"><div className="wb-assistant-heading"><span className="study-chat-icon"><StudentWorkbenchIcon name="chat"/></span><div><h2>{course.name+'学习工作台'}</h2><p className="muted">{mode} · 已选 {sources.length} 份资料</p></div>{remoteMemory?<MemoryChatEntry key={user.id+course.id} store={store} user={user} courseId={course.id}/>:<label className="course-memory-switch" title="开启后使用本课程的待巩固知识点；关闭后保留记录，不再召回。"><input type="checkbox" role="switch" aria-label="课程学习记忆" aria-describedby="study-memory-help" checked={courseMemoryEnabled(store,user,course.id)} onChange={e=>{const enabled=e.target.checked;setStore(s=>setCourseMemoryEnabled(s,user,course.id,enabled));setToast('课程学习记忆设置已保存')}}/>记忆</label>}</div><span id="study-memory-help" className="study-sr-only">开启后可使用本课程待巩固知识点，关闭后保留记录并停止召回。</span><div className="wb-scene-guide" role="region" aria-label="当前学习场景" aria-live="polite"><div className="study-guide-title">场景建议</div><p>{scene.guidance}</p>{activeReview&&<div className="wb-review-context"><b>正在复习：{activeReview.title}</b><small>{activeReview.status}</small><div className="actions"><button onClick={()=>{const next=saveReviewProgress(store,user,activeReview.id,'finish');if(next!==store){setStore(next);setToast('已记录完成复习，仍可继续自测')}}} disabled={activeReview.status!=='复习中'}>完成复习</button>{(activeReview.testIds.length>0||activeReview.studioArtifactId)&&<button onClick={()=>{if(activeReview.studioArtifactId)openStudioReview(activeReview);else{setStudyQuizTarget({questionIds:activeReview.testIds});open('courseQuiz','课程知识点自测')}}}>针对性自测</button>}<button onClick={()=>{if(go('我的学情')){setStudyCourseTarget(course.id);setStudyWrongTarget(true)}}}>返回学情</button></div></div>}<div className="wb-scene-actions" aria-label="推荐学习指令">{scene.actions.map(action=><button key={action.label} type="button" onClick={()=>useSceneAction(action)} disabled={studySending}><span>{action.label}</span><span aria-hidden="true">{action.kind?'›':'↗'}</span></button>)}</div></div><div className="messages" ref={studyMessagesRef} role="log" aria-label="学习对话">{!courseMessages.length?<div className="study-chat-empty"><span><StudentWorkbenchIcon name="chat"/></span><strong>{mode}助手</strong><p>{course.welcome}<br/>选择资料后输入问题，或使用上方快捷提问。</p></div>:<div className="answer">{course.welcome}</div>}{courseMessages.map(m=><div key={m.time} id={'course-turn-'+m.time} tabIndex={-1} className={chatTurnTarget===m.time?'wb-target-turn':undefined}><div className="question">{m.q}</div><div className="answer">{m.a}<StudentAICitations chat={m} store={store} user={user} onDocument={(material,label)=>{setPreviewLabel(label);setWorkbenchPreview(material)}}/><small>选定资料：{m.sources.join('、')}</small>{m.qaRef&&<small>课程问答库：{m.qaRef.question} · V{m.qaRef.version}</small>}{m.documentRef&&<small><button className="wb-citation" type="button" onClick={()=>{setPreviewLabel(m.documentRef!.label);setWorkbenchPreview(m.documentRef!.material)}}>原文出处：{m.documentRef.material} · {m.documentRef.label}</button></small>}<CourseQARequestButton store={store} user={user} courseId={course.id} turnTime={m.time} question={m.q} setStore={setStore} notify={setToast}/><button onClick={()=>{const saved=notesFor(store,user).find(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time);if(saved){openSavedNote(saved.id);return}const next=saveCourseChatNote(store,user,course.id,m.time);if(next===store){setToast('保存失败，请检查课程授权');return}setStore(next);setToast('已保存至学习笔记')}}>{notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)?'查看笔记':'保存笔记'}</button></div></div>)}</div><form className="wb-composer" onSubmit={e=>{e.preventDefault();send()}}><textarea ref={sceneInputRef} aria-label="学习问题" maxLength={2000} placeholder={scene.placeholder} value={question} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/><div className="wb-composer-toolbar"><small className="study-compose-hint" role="status">{!sources.length?"请先选择学习来源":studySending?"正在读取资料，请稍候":"基于所选课程资料 · Enter 发送，Shift + Enter 换行"}</small><button className="primary" disabled={studySending||!question.trim()||!sources.length}>{studySending?'读取资料…':'发送'}</button></div></form></section><section className="wb-studio"><StudioWorkbench onNote={openSavedNote} key={course.id+':'+studyStudioLaunch} initialQuiz={!!studyStudioLaunch} store={store} user={user} setStore={setStore} notify={setToast} course={course} sources={sources} mode={mode} onCourseQuiz={()=>{setStudyQuizTarget(undefined);open('courseQuiz','课程知识点自测')}}/></section></div>{workbenchPreview&&course.materials.includes(workbenchPreview)&&<CourseDocumentPreview course={course} name={workbenchPreview} initialLabel={previewLabel} onClose={()=>setWorkbenchPreview(null)}/>}</div>}
 {!!plazaKind&&<div className="visitor-market internal-service-catalog">{catalogKey?<><button className="back-link" onClick={()=>setCatalogKey('')}>← 返回资源广场</button><MarketConversation key={catalogSession||catalogKey} sessionId={catalogSession||undefined} store={store} setStore={setStore} platform={featuredAgents} principal={{userId:user.id}} entryKey={catalogKey}/></>:<>
 <MarketDirectory setStore={setStore} actorId={user.id} workspace={role==='学生端'||role==='教师端'} store={store} entries={marketEntries(store,featuredAgents)} kind={catalogKind} query={catalogQuery} setKind={setCatalogKind} setQuery={setCatalogQuery} onOpen={e=>{setStore(s=>recordMarketplaceEntry(s,e,user.id));setMarketListOpen(false);setCatalogSession('');setCatalogKey(e.key)}} sessionOpen={marketListOpen} onToggleSessions={role!=='管理端'?()=>setMarketListOpen(v=>!v):undefined} sessionPanel={role!=='管理端'?<MarketSessionList store={store} setStore={setStore} platform={featuredAgents} principal={{userId:user.id}} onOpen={openMarketKey}/>:undefined} onManage={canPage(user,role,role==='管理端'?'商品管理':'技能商品',store)?()=>navigate(role==='管理端'?'商品管理':'技能商品'):undefined} onManageLabel={role==='管理端'?'前往服务管理':role==='学生端'||role==='教师端'?'管理我的服务':'前往智能服务'}/>{role!=='管理端'&&<ExternalPortal store={store} user={user}/>}</>}</div>}



 {role!=='管理端'&&page==='媒体生成'&&<><div className="heading"><div><h1>媒体生成</h1><p>生成媒体并查看个人积分使用记录。</p></div></div><MediaStudio store={store} user={user} setStore={setStore}/></>}
 {role!=='管理端'&&page==='群聊'&&<DiscussionRooms store={store} user={user} setStore={setStore} notify={setToast} agents={agents} platform={featuredAgents} nodes={categoryNodes} activeId={activeGroupId||homeRoomId} onActive={setActiveGroupId} onHome={id=>{navigate(role==='教师端'?'教学驾驶舱':'学习驾驶仓');chooseHomeRoom(id)}}/>}
 {page==='我的分身'&&<>{avatarConfigId!==null&&data.avatars.some(a=>a.id===avatarConfigId)?<PersonalAvatarConfig key={avatarConfigId} initialTab={avatarInitialTab} onLeads={()=>navigate('线索管理')} store={store} user={user} setStore={setStore} notify={setToast} avatar={data.avatars.find(a=>a.id===avatarConfigId)!} leaveGuard={avatarLeaveGuard} onBack={()=>setAvatarConfigId(null)} onChat={()=>{const target=personalAgents.find(x=>x.id==='personal-'+avatarConfigId);if(target)enterPersonalAgent(target)}} onKnowledge={()=>navigate('知识库')} onSkills={()=>navigate('技能库')} onMemory={()=>navigate('记忆管理')}/>:<PersonalAvatarList leaveGuard={avatarLeaveGuard} store={store} user={user} setStore={setStore} notify={setToast} onChat={id=>{const target=personalAgents.find(x=>x.id==='personal-'+id);if(target)enterPersonalAgent(target)}} onConfig={(id,created)=>{setAvatarInitialTab(created?'能力配置':'基本信息');setAvatarConfigId(id)}}/>}</>}
 {(role==='学生端'||role==='教师端')&&['线索管理','经营看板','经营周报'].includes(page)&&<LeadWorkspace key={page} store={store} user={user} page={page} setStore={setStore} navigate={navigate} navigateBusiness={navigateBusiness} initialDetail={businessTarget?.page===page?businessTarget.id:undefined} initialStatus={businessTarget?.page===page?businessTarget.status:undefined}/>}
 {page==='作业与测验'&&<>{header(page,'查看教师发布的作业、测验、提交进度及成绩。',role==='教师端'?<button className="primary" disabled={!data.courses.some(canPublishCourseWork)} onClick={()=>open('assign','发布作业与测验',{courseId:workCourseFilter!=='全部'&&data.courses.some(c=>String(c.id)===workCourseFilter&&canPublishCourseWork(c))?workCourseFilter:String((canPublishCourseWork(course)?course:data.courses.find(canPublishCourseWork))?.id||''),kind:'作业',assignmentId:crypto.randomUUID()})}>＋ 发布作业与测验</button>:null)}<AssignmentList key={assignmentListVersion} store={store} user={user} courses={data.courses} works={data.works} courseFilter={workCourseFilter} onCourse={selectAssignmentCourse} statusFilter={workStatusFilter} onStatus={setWorkStatusFilter} onSubmit={w=>open('submit',w.title,{},w.id)} onReview={w=>open('review','教师批阅',{score:'',comment:''},w.id)} onPublish={w=>{if(window.confirm('确认发布该学生的最终成绩和评语？')){setData(d=>({...d,works:d.works.map(x=>x.id===w.id?{...x,status:'已发布'}:x)}));setToast('成绩已发布')}}} onDetail={w=>open('detail',w.title,{},w.id)}/></>}


 {role==='管理端'&&page==='商品管理'&&<ResourceProductManagement leaveGuard={avatarLeaveGuard} store={store} user={user} agents={featuredAgents} setStore={setStore} notify={setToast}/>}
 {role==='管理端'&&page==='知识库治理'&&canManageAdminPage(store,user,page)&&<OfficialKnowledgePanel leaveGuard={avatarLeaveGuard} store={store} user={user} setStore={setStore} notify={setToast}/>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='服务结算'&&<SettlementWorkbench store={store} userId={user.id} admin/>}


 {(role==='学生端'||role==='教师端')&&page==='服务结算'&&<SettlementWorkbench store={store} userId={user.id} onSession={openMarketSession}/>}
 {(role==='学生端'||role==='教师端')&&page==='技能商品'&&<TrainingCommerce key={page+String(courseProductTarget)} initialCourseId={courseProductTarget} store={store} user={user} page={page} setStore={setStore} notify={setToast} navigate={navigate} initialDetail={businessTarget?.page===page?businessTarget.id:undefined} initialStatus={businessTarget?.page===page?businessTarget.status:undefined}/>}
 {role!=='管理端'&&page==='技能库'&&<><StudentSkillsPanel store={store} user={user} setStore={setStore} notify={setToast} onAvatars={openSkillAvatar} onNavigate={navigate} leaveGuard={avatarLeaveGuard}/></>}
 {role!=='管理端'&&page==='记忆管理'&&(remoteMemory?<RemoteMemory key={user.id} user={user} store={store}/>:<>{header(page,'查看和管理分身对本人的记忆内容。')}<MemoryPanel store={store} user={user} setStore={setStore} notify={setToast}/></>)}
 {role!=='管理端'&&page==='知识库'&&<KnowledgePanel store={store} user={user} setStore={setStore} notify={setToast} onAvatars={()=>navigate('我的分身')}/>}
 {role!=='管理端'&&page==='学习产物'&&<>{header(page,'查看和再次使用学习过程中生成的成果。')}<LearningArtifactPanel key={artifactDetailTarget||'artifact-list'} initialDetail={artifactDetailTarget} store={store} user={user} setStore={setStore} notify={setToast} onNavigate={navigate} onChat={(courseId,turnId)=>{const c=data.courses.find(c=>c.id===courseId),m=visibleCourseChats(store,user,courseId).find(m=>m.time===turnId);if(c&&m){chooseCourse(c);setMode(m.mode);setSources(m.sources);setChatTurnTarget(turnId)}else setToast('原对话已不可访问')}} onAdjustSource={(c,materials)=>{chooseCourse(c);setSources(materials);setWorkbenchPane('source')}} onQuizReport={courseId=>{if(role==='学生端'&&go('我的学情'))setStudyCourseTarget(courseId);else if(role==='教师端')setToast('教学端请在学情分析查看学生结果')}} onNote={openSavedNote} onExperiment={(courseId,runId)=>{if(go('我的实验'))setExperimentTarget({courseId,runId})}} onReview={(c,materials,item)=>{chooseCourse(c);setMode('课后复习');setSources(materials);setQuestion(('请基于以下学习成果继续讲解：'+item.title+'\n'+item.content).slice(0,2000))}}/></>}
 {role!=='管理端'&&page==='学习笔记'&&<>{header(page,'记录学习内容，整理个人知识。')}<LearningNotePanel initialCourseId={teacherWorkspaceReturn?.page===page?teacherWorkspaceReturn.courseId:undefined} onWorkspaceBack={teacherWorkspaceReturn?.page===page?returnToTeacherWorkspace:undefined} key={noteDetailTarget||'note-list'} initialDetail={noteDetailTarget} onArtifact={id=>{if(artifactsFor(store,user).some(a=>a.id===id)&&go('学习产物'))setArtifactDetailTarget(id)}} store={store} user={user} setStore={setStore} notify={setToast} onAvatars={id=>{if(go('我的分身')&&id!==undefined){setAvatarInitialTab('能力配置');setAvatarConfigId(id)}}} onReview={(c,materials)=>{setQuestion('');chooseCourse(c);setMode('课后复习');setSources(materials)}}/></>}
 {role==='教师端'&&page==='课程积分发放'&&<TeacherCourseCreditPanel store={store} user={user} setStore={setStore} notify={setToast}/>}
 {(role==='学生端'&&page==='实验积分'||role==='教师端'&&page==='个人积分')&&<StudentWallet store={store} user={user} setStore={setStore} notify={setToast}/>}
 {role!=='学生端'&&['实验积分','积分与账务'].includes(page)&&(()=>{const all=data.ledger,filtered=all.filter(l=>(pointCourse==='全部'||(pointCourse==='未关联'?!(l.courseId??l.grantCourseId):String(l.courseId??l.grantCourseId)===pointCourse))&&(pointDirection==='全部'||(pointDirection==='收入'?l.amount>0:l.amount<0))&&[l.reason,store.users.find(u=>u.id===l.ownerId)?.name,l.ownerId].join(' ').includes(pointQuery.trim()));const totalPages=Math.max(1,Math.ceil(filtered.length/15)),current=Math.min(pointPage,totalPages),courses=[...new Set(all.flatMap(l=>l.courseId??l.grantCourseId?[(l.courseId??l.grantCourseId)!]:[]))];const sum=(rows:typeof all)=>Math.round(rows.reduce((n,l)=>n+l.amount,0)*10000)/10000;return <>{header(page,role==='教师端'?'按授权课程发放教学积分，查看发放及使用流水。':'查看实验积分余额及学习使用明细。',role==='教师端'?<button className="primary" disabled={!data.courses.length} onClick={()=>open('points','发放实验积分',{amount:'',classId:data.courses[0]?.classId||'',courseId:String(data.courses[0]?.id||''),grantId:crypto.randomUUID()})}>发放积分</button>:null)}<div className="metrics">{metric(role==='教师端'?'授权班级净积分变化':role==='管理端'?'师生积分总余额':'可用积分',data.points.toFixed(4),role==='教师端'?'按授权班级统计发放及使用':'教学实验积分')}{metric('累计收入',sum(all.filter(l=>l.amount>0)).toFixed(4),'当前授权流水')}{metric('累计使用',(-sum(all.filter(l=>l.amount<0))).toFixed(4),'当前授权流水')}{metric('流水记录',all.length,'当前授权范围')}</div><section className="table-wrap"><div className="course-list-toolbar"><h2>积分明细 <span>{filtered.length}</span></h2><div className="course-filters"><select aria-label="积分所属课程" value={pointCourse} onChange={e=>{setPointCourse(e.target.value);setPointPage(1)}}><option>全部</option><option>未关联</option>{courses.map(id=><option key={id} value={id}>{store.courses.find(c=>c.id===id)?.name||'课程 '+id}</option>)}</select><select aria-label="积分收支" value={pointDirection} onChange={e=>{setPointDirection(e.target.value);setPointPage(1)}}>{['全部','收入','支出'].map(d=><option key={d}>{d}</option>)}</select><input aria-label="搜索积分流水" placeholder="搜索业务或学生" value={pointQuery} onChange={e=>{setPointQuery(e.target.value);setPointPage(1)}}/></div></div><table><thead><tr><th>{role==='管理端'?'账户':'学生'}</th><th>业务说明</th><th>关联课程</th><th>积分变化</th><th>记录时间</th></tr></thead><tbody>{filtered.slice((current-1)*15,current*15).map(l=><tr key={(l.ownerId||user.id)+'-'+l.id}><td>{store.users.find(u=>u.id===l.ownerId)?.name||l.ownerId}</td><td>{l.reason}</td><td>{(l.courseId??l.grantCourseId)?store.courses.find(c=>c.id===(l.courseId??l.grantCourseId))?.name||'历史课程':'—'}</td><td>{l.amount>0?'+':''}{l.amount.toFixed(4)}</td><td>{l.id>1000000000000?new Date(l.id).toLocaleString('zh-CN'):'—'}</td></tr>)}</tbody></table>{!filtered.length&&<p className="empty">暂无匹配流水</p>}<div className="points-pagination"><span>共 {filtered.length} 条 · 第 {current}/{totalPages} 页</span><button disabled={current<=1} onClick={()=>setPointPage(current-1)}>上一页</button><button disabled={current>=totalPages} onClick={()=>setPointPage(current+1)}>下一页</button></div></section><p className="muted">当前课程发放记录关联课程及班级，积分计入学生课程专用余额；课程专用积分优先用于对应课程，商品会话按 Token 计费。</p></>})()}
 {role==='管理端'&&page==='记忆治理'&&canManageAdminPage(store,user,page)&&(remoteMemory?<RemoteMemory key={user.id} user={user} store={store}/>:<>{header(page,'管理记忆引擎配置及授权范围内的记忆记录。')}<MemoryGovernance store={store} user={user} setStore={setStore} notify={setToast}/></>)}
 {role==='管理端'&&page==='技能管理'&&canManageAdminPage(store,user,page)&&<Studio openModels={()=>go('模型管理')} key={user.id} store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={avatarLeaveGuard}/>}
 {role==='管理端'&&page==='MCP工具管理'&&canManageAdminPage(store,user,page)&&<>{header(page,'管理外部 MCP 服务与工具授权。')}<McpManagementPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}
 {role==='管理端'&&page==='模型管理'&&canManageAdminPage(store,user,page)&&<>{header(page,'管理模型及其云端或本地接入配置。')}<ModelManagement store={store} user={user} setStore={setStore} notify={setToast}/><CourseAIAdmin store={store} notify={setToast}/><GrsaiExportPanel store={store} user={user} setStore={setStore} notify={setToast}/>{canManageAdminPage(store,user,'技能管理')&&<details className="skill-service-settings"><summary>技能生成服务</summary><SkillCreationSettings store={store} user={user} setStore={setStore} notify={setToast}/></details>}</>}
 {role==='管理端'&&page==='品牌与语言'&&<PlatformBrandPanel store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={brandLeaveGuard}/>}
 {role==='管理端'&&page==='全局配置'&&<RuntimeConfigPanel store={store} user={user} setStore={setStore} notify={setToast} navigate={navigate} leaveGuard={brandLeaveGuard}/>}
 {role==='管理端'&&page==='管理员账号'&&<AdminAccounts store={store} user={user} setStore={setStore} notify={setToast}/>}
 {identityPages.includes(page)&&<IdentityPanel key={page+(organizationTarget?.page===page?organizationTarget.id:'')} organizationTarget={organizationTarget} organizationView={organizationTarget?.page==='组织管理'?organizationView.current:undefined} onOrganizationRecords={(target,id,view)=>{if(go(target)){organizationView.current=view;setOrganizationTarget({page:target,id})}}} onOrganizationBack={()=>{if(go('组织管理'))setOrganizationTarget({page:'组织管理',id:''})}} store={store} user={user} page={page} setStore={setStore} notify={setToast} onAdmin={()=>navigate('管理员账号')} initialClassId={teacherCourseReturn?.page==='班级与学生'?data.courses.find(c=>c.id===teacherCourseReturn.id)?.classId:undefined}/>}
 {role!=='管理端'&&page==='个人设置'&&<PersonalSettings store={store} user={user} setStore={setStore}/> }

 {role!=='管理端'&&page==='我的反馈与申诉'&&<>{header(page,'提交反馈或申诉，查看处理结果。')}<FeedbackPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}
 {role!=='管理端'&&page==='服务支持'&&<>{header(page,'提交咨询、报修，查看处理记录。')}<ServicePanel store={store} user={user} setStore={setStore} notify={setToast}/><button onClick={()=>navigate('我的反馈与申诉')}>我的反馈与申诉</button></>}
 {role==='管理端'&&page==='支付与充值'&&canManageAdminPage(store,user,page)&&<PaymentAdmin store={store} user={user}/>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='额度与兑换码'&&<CreditWorkspace store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={avatarLeaveGuard}/>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='对账管理'&&<>{header(page,'核查余额与流水差异。')}<ReconciliationPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='敏感词与策略'&&<>{header(page,'配置与测试本地内容安全规则。')}<SafetyPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}

 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='场景路由'&&<>{header(page,'配置模型分配、备用切换与调用限制。')}<ModelRoutingPanel key={page} store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={avatarLeaveGuard} onModels={()=>{if(canManageAdminPage(store,user,'模型管理'))navigate('模型管理');else setToast('无模型管理权限。')}}/></>}

 {import.meta.env.DEV&&role==='管理端'&&canManageAdminPage(store,user,page)&&page==='测试数据重置'&&<>{header(page,'清理当前浏览器的课程测试数据。')}<CourseTestResetPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&openPages.includes(page)&&<OpenConsole key={user.id} page={page} go={go} store={store} user={user} setStore={setStore}/>}
 {role==='管理端'&&pageGroup?.title==='系统运维'&&page!=='测试数据重置'&&canManageAdminPage(store,user,page)&&<Operations key={user.id+page} store={store} user={user} page={page} setStore={setStore} go={go} notify={setToast}/>}
 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='申诉管理'&&<>{header(page,'处理师生反馈与申诉。')}<FeedbackPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}

 {role==='管理端'&&canManageAdminPage(store,user,page)&&page==='版本公告'&&<>{header(page,'按角色配置、发布或停用公告。')}<AnnouncementsPanel store={store} user={user} setStore={setStore} notify={setToast} leaveGuard={brandLeaveGuard}/></>}
 {((role==='学生端'&&['实验项目','我的实验'].includes(page))||(role==='教师端'&&['实验项目库','实验安排','实验成果'].includes(page))||(role==='管理端'&&['官方实验项目','实训统计'].includes(page)))&&<>{header(page,role==='学生端'?'查看教师安排的实验，完成实验任务并提交成果。':role==='教师端'?'维护项目、安排课程实验与验收学生成果。':'维护官方实验项目并查看实训业务记录。')}<ExperimentPanel leaveGuardRef={experimentLeaveGuard} initialStatus={experimentTarget?.status} key={page+'-'+(experimentTarget?.courseId||'')+'-'+(experimentTarget?.templateId||'')+'-'+(experimentTarget?.runId||'')} store={store} user={user} page={page} initialCourse={experimentTarget?.courseId} initialTemplate={experimentTarget?.templateId} initialRun={experimentTarget?.runId} setStore={setStore} notify={setToast} onOperate={(assignment,runId)=>{const c=data.courses.find(c=>c.id===assignment.courseId);if(!c||!myExperimentRuns.some(r=>r.id===runId&&r.assignmentId===assignment.id)){setToast('实验或课程授权已失效');return}const target=({'E01':'AI学习工作台','E05':'AI学习工作台','E03':'知识库','E12':'我的分身','E17':'沙盒工作区'} as Record<string,string>)[assignment.templateId];if(!target||!go(target))return;if(target==='AI学习工作台'){setCourseId(c.id);setSources(c.materials);setQuestion('');setMode('课堂答疑');if(assignment.templateId==='E05')setWorkbenchPane('source')}setExperimentReturn({courseId:c.id,runId,page:target,title:assignment.title})}} onArrange={(templateId,courseId)=>{navigate('实验安排');setExperimentTarget({templateId,courseId})}} onWallet={()=>navigate('实验积分')} onMine={courseId=>{navigate('我的实验');setExperimentTarget({courseId})}}/></>}
 {role==='教师端'&&page==='分组管理'&&<>{header(page,'维护授权班级的学生分组及成员。')}<ClassGroupPanel store={store} user={user} setStore={setStore} notify={setToast}/></>}
 {role==='管理端'&&page==='沙盒与产物'&&canManageAdminPage(store,user,page)&&<SandboxAdmin key={user.id} userId={user.id} notify={setToast}/>}
 {role!=='管理端'&&page==='沙盒工作区'&&(()=>{const run=experimentReturn?.page==='沙盒工作区'&&myExperimentRuns.find(r=>r.id===experimentReturn.runId&&r.courseId===experimentReturn.courseId&&['进行中','需补充'].includes(r.status));const assignment=run&&experimentAssignmentsFor(store,user).find(a=>a.id===run.assignmentId&&a.templateId==='E17');return <>{header(page,'编写和运行脚本，查看任务回执及产物。')}<SandboxPanel principalId={user.id} notify={setToast} experiment={run&&assignment?{runId:run.id,title:assignment.title,onBack:()=>{if(go('实验项目'))setExperimentTarget({runId:run.id,courseId:run.courseId})}}:undefined}/></>})()}
 {role==='管理端'&&page==='内容审核'&&<PersonalityReviewQueue store={store} user={user} setStore={setStore} notify={setToast}/>}
 {((role==='学生端'&&['社区动态','我的作品'].includes(page))||(role==='教师端'&&page==='作品互评')||(role==='管理端'&&page==='内容审核'))&&<CommunityPanel key={role+page} store={store} user={user} setStore={setStore} notify={setToast} page={page} navigate={navigate}/>}
 {pageSpec&&!pageSpec.ready&&!(role==='教师端'&&['服务支持','教材与资料','问答库','学情分析','教学干预','AI出题','实验项目库','实验安排','实验成果','分组管理'].includes(page))&&!identityPages.includes(page)&&!(role==='学生端'&&['我的学情','个人设置','服务支持','实验项目','我的实验','学习产物','沙盒工作区','知识库','记忆管理','技能库','技能商品','服务结算','群聊'].includes(page))&&!(role==='管理端'&&['官方实验项目','实训统计','门户与分类','记忆治理','技能商品与订单','经营实训统计','申诉管理','评价与反馈','日志与审计','分身管理','场景路由','敏感词与策略','额度与兑换码','对账管理'].includes(page))&&<>{header(page,role+' · '+(pageGroup?.title||page))}<section className="planned-page"><span className="planned-status">待开放</span><h2>{page}</h2><p>{pageSpec.scope}</p><div className="planned-meta"><div><small>所属模块</small><strong>{pageGroup?.title}</strong></div><div><small>对应需求</small><strong>{pageSpec.clause}</strong></div></div><p className="muted">此功能暂未开放。</p></section>{pageGroup&&pageGroup.pages.length>1&&<section><h2>同模块页面</h2><div className="module-links">{pageGroup.pages.filter(p=>p.title!==page).map(p=><button key={p.title} onClick={()=>navigate(p.title)}>{childLabel(p.title,pageGroup.title)}<span>→</span></button>)}</div></section>}</>}
 </>}</div></main>{noticeOpen&&role!=='管理端'&&<NotificationDialog teachingTarget={noticeTarget} teaching={data.notices} teachingNotices={store.notices.filter(n=>!n.withdrawnAt&&allowedClasses.some(c=>c.id===n.classId)).map(n=>({...n,className:allowedClasses.find(c=>c.id===n.classId)?.name||n.classId,authorName:store.users.find(u=>u.id===n.authorId)?.name||n.authorId}))} reads={noticeReads} onRead={item=>setStore(s=>markNotificationRead(s,user.id,item))} onReadAll={items=>setStore(s=>markNotificationsRead(s,user.id,items))} announcements={platformNotices} onClose={()=>{setNoticeOpen(false);setNoticeTarget(undefined)}}/> }{profileOpen&&<div className="overlay" onClick={()=>setProfileOpen(false)}><div className="modal" role="dialog" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>个人账户</h2><button onClick={()=>setProfileOpen(false)}>×</button></div><p>{user.name} · {user.id}</p><p>{translate(role)} · {translate(user.access)}</p>{role==='学生端'&&<><p>入学年份及年级：{user.admissionYear?user.admissionYear+'级 · '+studentGrade(user):'未配置'}</p><p>专业方向：{user.major||'未配置'}</p></>}<p>所属组织：{store.orgs.find(o=>o.id===user.orgId)?.name}</p><p>授权班级：{allowedClasses.map(c=>c.name).join('、')||'无'}</p><div className="modal-actions"><button onClick={()=>setProfileOpen(false)}>关闭</button><button onClick={onLogout}>退出登录</button></div></div></div>}{toast&&<div role="status" className="toast">{toast}</div>}
 {modal?.type==='notice'&&<TeachingNoticeEditor leaveGuard={brandLeaveGuard} store={store} classes={allowedClasses} initialClassId={draft.classId} onClose={()=>setModal(null)} onPublish={(classId,title,message,media)=>{
  const next=publishNotice(store,user,classId,title,message,media);if(next===store)return false;
  persistEditorStore(next,store);setStore(next);setModal(null);setToast('教学通知已发布');return true;
 }}/>}
 {modal?.type==='deadline'&&modal.id!==undefined&&<AssignmentDeadlineDialog key={modal.id} store={store} user={user} id={modal.id} onClose={()=>setModal({type:'detail',id:modal.id,title:modal.title})} onSave={next=>{setStore(next);setToast('截止时间已更新');setModal({type:'detail',id:modal.id,title:modal.title})}}/>}
 {modal&&modal.type!=='notice'&&modal.type!=='deadline'&&<div className="overlay" onClick={closeModal}><div ref={modal.type==='course'||modal.type==='courseInfo'?courseDialogRef:undefined} role="dialog" aria-modal="true" aria-label={modal.type==='submit'?'作答：'+modal.title:modal.type==='detail'?'详情：'+modal.title:modal.title} className={"modal"+(["course","courseInfo"].includes(modal.type)?" course-editor-modal":"")+(["assign","submit","review","detail"].includes(modal.type)?" assessment-modal assessment-"+modal.type+"-modal":"")} onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{modal.title}</h2><button aria-label="关闭对话框" onClick={closeModal}>×</button></div>
 {modal.type==='avatar'&&<>{field('分身名称','name')}{field('简介','intro',true)}{field('身份','identity')}{field('沟通风格','style')}<label className="field">可见性<select value={draft.visibility||'仅自己'} onChange={e=>change('visibility',e.target.value)}>{['仅自己','授权访问','公开'].map(v=><option key={v}>{v}</option>)}</select></label>{draft.visibility==='公开'&&<label className="source"><input type="checkbox" checked={draft.consultation==='true'} onChange={e=>change('consultation',String(e.target.checked))}/>开放服务咨询</label>}<p className="muted">仅公开名称与简介；私有资料不会出现在主页。当前公开访问和咨询记录限本地浏览器，跨设备访问服务待接入。</p></>}
 {modal.type==='course'&&<CourseEditorFields mode="create" store={store} classes={allowedClasses} draft={draft} change={change}/>} {modal.type==='courseInfo'&&(()=>{const target=store.courses.find(c=>c.id===modal.id),group=target?.courseGroupId;return <CourseEditorFields mode="edit" store={store} classes={allowedClasses} draft={draft} change={change} className={store.classes.find(c=>c.id===target?.classId)?.name} shared={!!group} sharedLocked={!!group&&store.courses.some(c=>c.courseGroupId===group&&!data.courses.some(x=>x.id===c.id))}/>})()}
 {modal.type==='studioReview'&&(()=>{const item=artifactsFor(store,user).find(a=>a.id===draft.artifactId&&a.courseId===course.id&&a.studio?.kind==='自测题');return item?<StudioArtifactView key={item.id} item={item} store={store} user={user} setStore={setStore} notify={setToast}/>:<p>原自测产物已失效或无权访问。</p>})()}
 {modal.type==='courseQuiz'&&<StudentQuiz key={course.id} initialMaterial={studyQuizTarget?.material} initialPoint={studyQuizTarget?.point} materials={studyQuizTarget?.materials} questionIds={studyQuizTarget?.questionIds} store={store} user={user} courseId={course.id} setStore={setStore} notify={setToast}/>}
 {modal.type==='assign'&&<><label className="field">课程<select aria-label="发布任务所属课程" value={draft.courseId||String(course.id)} onChange={e=>changeAssignmentCourse(e.target.value)}>{data.courses.filter(canPublishCourseWork).map(c=><option key={c.id} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select></label><label className="field">任务类型<select aria-label="任务类型" value={draft.kind||'作业'} onChange={e=>change('kind',e.target.value)}><option>作业</option><option>测验</option></select></label>{field(draft.kind==='测验'?'测验标题':'作业标题','title')}<div className="actions"><button type="button" onClick={switchAssignmentMode}>{assignmentQuestions?'返回单题设置':'设置多道题目'}</button></div>{assignmentQuestions?<AssignmentQuestions items={assignmentQuestions} onChange={setAssignmentQuestions} course={data.courses.find(c=>c.id===Number(draft.courseId||course.id))} bank={teacherQuestions(store,user,Number(draft.courseId||course.id))}/>:<><label className="field">引用已确认题目（可选）<select value={draft.questionId||''} onChange={e=>{const q=teacherQuestions(store,user,Number(draft.courseId||course.id)).find(q=>q.id===e.target.value);setDraft(d=>({...d,questionId:q?.id||'',questionVersion:q?String(q.version):''}))}}><option value="">手工填写题目</option>{teacherQuestions(store,user,Number(draft.courseId||course.id)).filter(q=>q.enabled).map(q=><option key={q.id} value={q.id}>{q.question} · V{q.version}</option>)}</select></label>{draft.questionId?<div className="notice">{teacherQuestions(store,user,Number(draft.courseId||course.id)).find(q=>q.id===draft.questionId)?.question}</div>:<>{field('题目','question',true)}{field('参考答案（仅教师可见）','referenceAnswer',true)}<label className="field">关联教材<select value={draft.material||''} onChange={e=>change('material',e.target.value)}><option value="">不指定</option>{data.courses.find(c=>c.id===Number(draft.courseId||course.id))?.materials.map(m=><option key={m}>{m}</option>)}</select></label></>}</>}<label className="field">截止时间（可选）<input type="datetime-local" value={draft.dueAt||''} onChange={e=>change('dueAt',e.target.value)}/></label><p className="muted">截止后学生无法提交。教师可在任务详情中调整未提交记录的截止时间。发布对象为选定课程的授权班级。</p></>}
 {['submit','review','detail'].includes(modal.type)&&(()=>{const w=data.works.find(x=>x.id===modal.id);if(!w)return <p>任务不存在或已失去访问授权。</p>;return <AssignmentDetail key={w.id+':'+modal.type} work={w} teacher={role==='教师端'} mode={modal.type} draft={draft} change={change} onReview={(material,itemId)=>{const c=data.courses.find(c=>c.id===w.courseId);if(!c)return;const rows=reviewRows(store,user,user.id,[c.id]).filter(r=>r.workId===w.id);const row=itemId?rows.find(r=>r.id==='work:'+w.id+':'+itemId):rows.find(r=>r.status==='待复习'||r.status==='复习中')||rows[0];if(row){const next=saveReviewProgress(store,user,row.id,'start');if(next!==store)setStore(next)}setModal(null);openTargetReview(c,row?.material||material,row)}}/>})()}
 {modal.type==='points'&&(()=>{
 const cls=allowedClasses.find(c=>c.id===draft.classId),students=store.users.filter(u=>cls?.studentIds.includes(u.id)&&u.role==='学生端'&&u.status==='启用');
 const selected=draft.recipientIds===undefined?students.map(u=>u.id):draft.recipientIds.split(',').filter(Boolean),n=Number(draft.amount);
 const valid=/^\d+(?:\.\d{1,4})?$/.test(draft.amount?.trim()||'')&&Number.isFinite(n)&&n>0&&n<=1000000;
 const available=spendablePoints(store.personal[user.id]?.ledger||[]);
 return <><label className="field">授权班级<select aria-label="授权班级" value={draft.classId||''} onChange={e=>setDraft(d=>({...d,classId:e.target.value,courseId:'',recipientIds:store.users.filter(u=>store.classes.find(c=>c.id===e.target.value)?.studentIds.includes(u.id)&&u.role==='学生端'&&u.status==='启用').map(u=>u.id).join(',')}))}><option value="">请选择班级</option>{allowedClasses.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
 <label className="field">关联课程<select aria-label="关联课程" value={draft.courseId||''} onChange={e=>change('courseId',e.target.value)}><option value="">请选择课程</option>{data.courses.filter(c=>c.classId===draft.classId).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <fieldset><legend>接收学生</legend><button type="button" onClick={()=>change('recipientIds',selected.length===students.length?'':students.map(u=>u.id).join(','))}>{selected.length===students.length?'取消全选':'全选'}</button>{students.map(u=><label className="source" key={u.id}><input type="checkbox" checked={selected.includes(u.id)} onChange={e=>change('recipientIds',(e.target.checked?[...selected,u.id]:selected.filter(id=>id!==u.id)).join(','))}/>{u.name}</label>)}</fieldset>
 {field('每名学生发放积分','amount')}<div className="notice">发放人数：{selected.length} 人<br/>本次发放总额：{valid?(n*selected.length).toFixed(4):'—'} 积分<br/>教师共享可用：{available.toFixed(4)} 积分</div>
 {valid&&n*selected.length>available&&<p role="alert">教师积分不足，请减少发放金额或人数。</p>}<p className="muted">从教师个人共享积分扣除后发给所选学生。</p></>
 })()}{modal.type==='deleteAvatar'&&<p>确定删除此分身？</p>} {(modal.type==='course'||modal.type==='courseInfo')&&courseFormError&&<p role="alert">{courseFormError}</p>}<div className="modal-actions">{modal.type==='submit'&&<small className="answer-save-status" role="status">{answerSaveStatus} · 当前浏览器</small>}<button onClick={closeModal}>{['assign','submit','review','course','courseInfo'].includes(modal.type)?'取消':'关闭'}</button>{modal.type==='submit'&&<button onClick={saveAnswerDraft}>保存草稿</button>}{modal.type==='detail'&&role==='教师端'&&modal.id!==undefined&&pendingAssignmentGroup(store,user,modal.id).length>0&&<button onClick={()=>setModal({type:'deadline',id:modal.id,title:modal.title})}>调整截止时间</button>}{modal.type==='detail'&&role==='学生端'&&data.works.some(w=>w.id===modal.id&&w.status==='已发布')&&<button className="primary" onClick={()=>{const w=data.works.find(w=>w.id===modal.id),c=data.courses.find(c=>c.id===w?.courseId);if(c&&w){const rows=reviewRows(store,user,user.id,[c.id]).filter(r=>r.workId===w.id);const row=rows.find(r=>r.status==='待复习'||r.status==='复习中')||rows[0];if(row){const next=saveReviewProgress(store,user,row.id,'start');if(next!==store)setStore(next)}setModal(null);openTargetReview(c,row?.material||w.sourceQuestion?.material,row)}}}>进入复习</button>}{!['detail','studio','courseQuiz','studioReview'].includes(modal.type)&&<button className="primary" disabled={(modal.type==='notice'&&(!draft.message?.trim()||!allowedClasses.length))} onClick={()=>save()}>{modal.type==='notice'?'发布通知':modal.type==='submit'?'提交作答':modal.type==='review'?'保存批阅':modal.type==='course'?'创建课程':modal.type==='courseInfo'?'保存课程信息':modal.type==='assign'?'发布任务':'确认'}</button>}</div></div></div>}
 {submitConfirmation&&modal?.type==='submit'&&<div className="overlay assessment-confirm-overlay" onClick={()=>setSubmitConfirmation(null)}><div role="dialog" aria-modal="true" aria-label="确认提交作业" className="modal assessment-confirm-modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>确认提交作业？</h2><button onClick={()=>setSubmitConfirmation(null)}>×</button></div><div className="assessment-confirm-stats"><div><span>题目总数</span><b>{submitConfirmation.total}题</b></div><div><span>已作答</span><b>{submitConfirmation.total}题</b></div><div><span>未作答</span><b>0题</b></div>{submitConfirmation.marked>0&&<div><span>标记复查</span><b>{submitConfirmation.marked}题</b></div>}</div><p className="muted">提交后答卷将锁定并进入教师批阅流程。{submitConfirmation.marked>0?'仍有标记复查的题目，可返回继续检查。':''}</p><div className="modal-actions"><button onClick={()=>setSubmitConfirmation(null)}>继续检查</button><button className="primary" onClick={()=>save(true)}>确认提交</button></div></div></div>}
 </div>
}
function LocalizedRoot(){const language=useLanguage();useEffect(()=>{document.documentElement.lang=language==='zh'?'zh-CN':'en'},[language]);return <PersistentApp/>}
const root=createRoot(document.getElementById('root')!);
async function startApp(){
 try{
  let raw:string|null=null;try{raw=localStorage.getItem(STORE_KEY)}catch{/* Existing storage diagnostics handle this. */}
  await hydrateSkillAssets(raw);root.render(<LocalizedRoot/>);
 }catch(e){
  root.render(<main role="alert" style={{padding:24}}><h2>技能附件读取失败</h2><p>{e instanceof Error?e.message:'请检查浏览器存储权限。'}</p><p>原有数据尚未覆盖，请恢复浏览器存储或重新加载。</p><button onClick={()=>location.reload()}>重新加载</button></main>);
 }
}
void startApp();
