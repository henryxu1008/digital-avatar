import {nextCourseId} from './directory-state.ts';
import {prependLedger,storedLedgerIndex,ledgerTotals} from './ledger-index.ts';
import {randomId} from './random-id.ts';
import {teachingQuestionTooLong} from '../shared/teaching-limits.mjs';
import {validAnnouncementMedia} from './announcement-media.ts';
import {coursePhase,courseReminder,localDay,canPublishCourseWork,submissionIssue,validTeachingDates} from './course-lifecycle.ts';
import {archiveUnassignedDemoCourse} from './course-ownership.ts';
import {administration} from './school-permissions.ts';
import {canManageAdminPage,canManageGroup,accountRoleEnabled,migrateAdminRolePages} from './admin-roles.ts';
import {pruneRetiredDemoAccounts} from './demo-account-cleanup.ts';
import {normalizeStudentNumber,studentNumberIssue,studentIdentifierIssue} from './student-number.ts';
import {normalizeEmployeeNumber,employeeNumberIssue} from './employee-number.ts';
import {contentBlocked} from './content-safety.ts';
import {validProfilePhoto} from './profile-photo.ts';
import {migrateDemoMemories} from './demo-memories.ts';
import {spendablePoints,debitParts} from './wallet-allocation.ts';
import {migrateDemoSkills} from './student-skills.ts';
import {migrateDemoArtifacts} from './demo-artifacts.ts';
import {canonicalNoteImport,migrateDemoLearningNotes} from './learning-notes.ts';
import {migrateDemoAssignments} from './demo-assignments.ts';
import {demoMaterialAssets,cleanMaterialAssets,fileKind} from './course-file-meta.ts';
import {materialReferenceCount,archiveReferencedMaterial} from './course-materials.ts';
import {classTeacherIds,classHasTeacher} from './class-teachers.ts';
import type {StudioTask} from './studio-tasks.ts';
import type {MaterialAsset,DocumentHit} from './course-file-meta.ts';
import type {SupportTicket,PlatformAnnouncement,ServiceInfo} from './service-linkage.ts';
import type {CategoryNode} from './agent-category-tree.ts';
import type {AgentGroup} from './agent-directory.ts';
import type {TrainingProduct,TrainingOrder} from './training-commerce.ts';
import type {StudentSkill} from './student-skills.ts';
import type {Role} from './navigation';
import type {AvatarMemory,MemorySettings} from './avatar-memory.ts';
import {recallCourseMemory,matchesMemoryText} from './avatar-memory.ts';
import type {PersonalKnowledge} from './personal-knowledge.ts';
import type {LearningArtifact} from './learning-artifacts.ts';
import type {LearningNote} from './learning-notes.ts';
import type {StudentGroup} from './class-groups.ts';
import type {QuizQuestion,QuizAttempt} from './course-quiz.ts';
import type {ExperimentTemplate,ExperimentAssignment,ExperimentRun} from './experiments.ts';
import {migrateDemoExperiments,clearLegacyOfficialExperiments} from './experiments.ts';
import type {MaterialOutline} from './course-materials.ts';
import {cleanMaterialOutline} from './course-materials.ts';
export type User={adminRoleId?:string;id:string;name:string;phone:string;role:Role;orgId:string;status:'启用'|'停用';access:'普通'|'完整管理'|'受限管理';admissionYear?:number;major?:string;studentNumber?:string;employeeNumber?:string;professionalTitle?:string;createdAt?:string;profilePhoto?:string};
export type Org={id:string;name:string;parentId?:string;status?:'启用'|'停用'};
export type Classroom={id:string;name:string;orgId:string;teacherId:string;teacherIds?:string[];studentIds:string[]};
export const learningModes=['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺'] as const;
export type LearningMode=typeof learningModes[number];
export const defaultSceneGuidance:Record<LearningMode,string>={'课前预习':'先看看这一章要学什么，记下陌生词和想问的问题。','课堂答疑':'把不懂的地方说出来，我们用清楚的解释和例子一起弄明白。','课后复习':'回想本次学到的内容，说出要点，再找找还有哪里没弄懂。','作业辅导':'先说说你卡在哪一步，我们一起理清解题思路。','考前冲刺':'整理重要知识和容易混淆的地方，再用练习检查掌握情况。'};
export type Course={studioReview?:import('./studio-knowledge-review.ts').StudioReview;knowledgeModel?:import('./knowledge-model.ts').KnowledgeModel;courseAvatar?:import('./course-avatar-link').CourseAvatarLink;id:number;courseGroupId?:string;name:string;classId:string;teacher:string;teacherIds?:string[];createdBy?:string;welcome:string;thinking:boolean;search:boolean;sceneGuidance?:Partial<Record<LearningMode,string>>;materials:string[];assistantName?:string;assistantIntro?:string;assistantTitle?:string;assistantImage?:string;academicYear?:string;semester?:string;courseIntro?:string;teachingStatus?:'未开始'|'进行中'|'已结束';teachingStartDate?:string;teachingEndDate?:string;teachingReminderSnoozed?:{kind:'开课'|'结课';date:string;until:string};teachingReminderMuted?:('开课'|'结课')[];teachingCancellation?:{time:string;actorId:string;reason:string};teachingHistory?:{from:'未开始'|'进行中'|'已结束';to:'未开始'|'进行中'|'已结束';actorId:string;time:string}[];materialOutline?:MaterialOutline;sharedMaterialNames?:string[];materialAssets?:Record<string,MaterialAsset>};
import {assignmentItems,assignmentSource,snapshotQuestions,studentWork} from './assignment-items.ts';
import type {AssignmentItem,AssignmentQuestionInput} from './assignment-items.ts';
export type Work={items?:AssignmentItem[];id:number;courseId:number;studentId:string;course:string;title:string;question:string;answer:string;status:'待提交'|'待批阅'|'待发布'|'已发布';score:number;comment:string;kind?:'作业'|'测验';publishedAt?:string;dueAt?:string;submittedAt?:string;gradedAt?:string;resultPublishedAt?:string;referenceAnswer?:string;sourceQuestion?:{id:string;version:number;material?:string};assignmentId?:string};
export type Avatar={school?:{avatarId:string;revision:number;mountRevision:number};knowledgeGraph?:import('./avatar-knowledge-graph.ts').AvatarKnowledgeGraph;mcpTools?:import('./platform-mcp.ts').McpRef[];id:number;name:string;intro:string;identity:string;style:string;visibility:string;consultation?:boolean;image?:string;values?:string;boundaries?:string;knowledgeIds?:string[];officialKnowledgeIds?:string[];childAgentIds?:number[];createdAt?:string};
export type Model={id:number;provider:string;name:string;enabled:boolean;connection?:import('./model-connection').ModelConnection;inputs?:import('./model-capabilities').ModelMedia[];outputs?:import('./model-capabilities').ModelMedia[];tasks?:import('./model-capabilities').ModelTask[];features?:import('./model-capabilities').ModelFeature[];contextWindow?:number;pricingMethod?:'auto'|'manual';pointRates?:import('./model-point-pricing').ModelPointRates;providerCosts?:import('./model-point-pricing').ProviderCosts;mediaBilling?:import('./media-billing').MediaBilling;pricingCalculator?:import('./pricing-calculator').PricingCalculator};
export type Ledger={grantTime?:string;grantCourseId?:number;walletParts?:Partial<Record<'赠送'|'订阅'|'充值'|'收益',number>>;id:number;amount:number;reason:string;ownerId?:string;classId?:string;courseId?:number;grantId?:string;allocationId?:string;voiceRequestId?:string;walletKind?:'赠送'|'订阅'|'充值'|'收益';redeemCode?:string};
export type StudyInsightKind='manual'|'summary';
export type CourseChat={courseId:number;schoolDiscussionId?:string;q:string;a:string;sources:string[];sourceVersions?:Record<string,string>;mode:string;time:number;homeworkWorkId?:number;homeworkItemId?:string;qaRequest?:{question:string;requestIds:string[]};qaRef?:{id:string;version:number;question:string};documentRef?:DocumentHit;aiSources?:import('./student-ai-qa.ts').StudentAISource[];aiCitationKeys?:string[];aiEvidence?:{source:string;quote:string}[];studyInsightTarget?:{type:'student';studentId:string;studentName:string;className:string;courseId:number}|{type:'class';classNames:string[];classIds?:string[]};teachingRequestId?:string;studyInsightKind?:StudyInsightKind;teachingResult?:import('./teaching-intelligence').TeachingResult;modelUsage?:{model:string;points:number;inputTokens:number;outputTokens:number}};
export type AgentChat={q:string;a:string;sessionId?:string;memoryEligible?:boolean;agentName?:string;courseId?:number;reusable?:boolean;qaRef?:CourseChat['qaRef']};
export type CourseSummaryTask={id:string;courseId:number;turnIds:number[];sources:string[];createdAt:string;content:string;status:'已完成';method:'本地原文摘录'};
export type Personal={experimentAdvice?:import("./experiment-review.ts").SavedExperimentAdvice[];courseTeachingPrompts?:Record<string,string[]>;skillCategories?:string[];defaultCourseAvatarId?:number;generalChats?:import("./general-conversation.ts").GeneralChat[];favoriteConversations?:string[];demoSkillFixturesV1?:boolean;demoKnowledgeV1?:true;demoMemoryFixturesV1?:boolean;demoLearningNotesSeeded?:boolean;demoArtifactsSeeded?:boolean;memoryDistillTasks?:import('./avatar-memory.ts').MemoryDistillTask[];courseSummaryTasks?:CourseSummaryTask[];disabledCourseSummaryIds?:number[];reviewRecords?:Record<string,import('./study-review.ts').ReviewRecord>;avatars:Avatar[];avatarShares?:import('./personal-avatar.ts').AvatarShare[];points:number;ledger:Ledger[];notes:string[];language:'zh'|'en';learningNotes?:LearningNote[];publishedStudentMaterials?:LearningNote[];learningArtifacts?:LearningArtifact[];studioTasks?:StudioTask[];knowledgeBases?:PersonalKnowledge[];memories?:AvatarMemory[];memorySettings?:MemorySettings;memorySessions?:Record<string,string|undefined>;memoryProcessedRefs?:string[];skills?:StudentSkill[];skillBindings?:Record<string,number[]>;trainingProducts?:TrainingProduct[];trainingOrders?:TrainingOrder[];agentGroups?:AgentGroup[];agentChats?:Record<string,AgentChat[]>;courseChats?:CourseChat[]};
export type State={courses:Course[];works:Work[];avatars:Avatar[];models:Model[];points:number;ledger:Ledger[];notes:string[];notices:string[]};
export type Notice={id:number;classId:string;classIds?:string[];authorId:string;title?:string;message:string;createdAt?:string;withdrawnAt?:string;media?:import('./announcement-media.ts').AnnouncementMedia[]};
export const noticeClassIds=(notice:Pick<Notice,'classId'|'classIds'>):string[]=>[...new Set(notice.classIds?.length?notice.classIds:[notice.classId])];
export type Audit={id:string;actorId:string;action:string;time:string};
export type LeadStatus='待跟进'|'跟进中'|'待成交'|'已成交'|'已完成'|'已关闭';
export type LeadFollowup={id:string;time:string;note:string;status:LeadStatus};
export type Lead={productName?:string;productVersion?:string;id:string;requestId:string;ownerId:string;avatarId:number;avatarName:string;productId?:string;name:string;contactType:'手机号'|'微信'|'电子邮箱';contact:string;need:string;source:'分身主页'|'对话引导'|'智能服务卡片'|'分享链接';createdAt:string;consentAt:string;status:LeadStatus;followups:LeadFollowup[];orderId?:string};
export type PageVisit={id:string;ownerId:string;avatarId:number;productId?:string;productName?:string;source?:'资源广场'|'分享链接';time:string};
export type CourseQARevision={version:number;question:string;answer:string;tags:string[];enabled:boolean;updatedAt:string;updatedBy:string};
export type CourseQA={id:string;courseId:number;scope?:'course'|'class';courseGroupId?:string;question:string;answer:string;tags:string[];enabled:boolean;updatedAt:string;updatedBy:string;version:number;history:CourseQARevision[]};
export type Store={schoolRewardBalance?:number;schoolStudy?:import('./school-study.ts').SchoolStudy;schoolAssets?:import('./school-private.ts').SchoolAssets;schoolTools?:import('../shared/school-tools.ts').ToolData;schoolToolSection?:'mcp'|'skill';workspaceRevision?:number;school?:import('../shared/teaching-api.ts').Me;schoolRooms?:import('../shared/conversation-api.ts').Room[];accountCredentials?:Record<string,import('./account-credentials.ts').AccountCredential>;skillCategories?:import('./skill-categories.ts').SkillCategory[];officialKnowledge?:import('./official-knowledge.ts').OfficialKnowledge[];courseQARequests?:import("./course-qa-requests.ts").CourseQARequest[];tokenUsage?:import('./token-accounting').TokenUsage[];creditAutomationActorId?:string;creditAutomationRemote?:{revision:string;enabled:boolean};creditAutomationRule?:import('./credit-automation-engine.ts').CreditAutomationRule;creditAutomationAwards?:import('./credit-automation-engine.ts').AutomationAward[];teachingUsage?:import('./teaching-intelligence').TeachingUsage[];skillStudio?:import('./skill-studio.ts').Entry[];creditDistributionJobs?:import('./credit-distribution-jobs.ts').DistributionJob[];creditAllocationBatches?:import('./credit-allocation.ts').AllocationBatch[];officialExperimentsCleared?:boolean;removedPlatformSkillIds?:string[];skillCreationPolicy?:import('./skill-creation-policy.ts').CreationPolicy;skillCreationUsage?:import('./skill-creation-billing.ts').SkillCreationUsage[];runtimeConfig?:import('./runtime-settings.ts').RuntimeConfig;runtimeConfigRecovery?:{time:string;actorId:string;config:unknown}[];mcpCallRecords?:import('./platform-mcp.ts').McpCallRecord[];platformSkills?:import('./platform-skills.ts').PlatformSkill[];mcpServices?:import('./platform-mcp.ts').McpService[];platformBrand?:import('./platform-brand.ts').PlatformBrand;mediaUsage?:import('./media-billing').MediaUsage[];personalityChanges?:import('./avatar-personality-sync.ts').PersonalityChange[];personalityReviews?:import('./avatar-personality-sync.ts').PersonalityReview[];nextModelId?:number;openPlatform?:import('./open-platform.ts').OpenPlatformState;retiredCourseIds?:number[];archivedCourses?:Course[];archivedDemoCourses?:Course[];adminRoles?:import('./admin-roles.ts').AdminRole[];productFeedback?:import('./product-feedback.ts').ProductFeedback[];platformAgents?:import('./platform-agents.ts').PlatformAgentConfig[];adminCredentials?:Record<string,import('./admin-accounts.ts').AdminCredential>;serviceCategoryRevision?:number;serviceCategorySettings?:import('./service-policy.ts').ServiceCategorySetting[];commissionPolicy?:import('./settlement-policy.ts').CommissionPolicy;serviceUsage?:import('./service-policy.ts').ServiceUsage[];platformServices?:import('./platform-services.ts').PlatformService[];courseMaterialArchive?:import('./course-materials.ts').ArchivedCourseMaterial[];courseGrantBudgets?:import('./course-grant-budget.ts').CourseGrantBudget[];visitorAccounts?:import("./market-conversations.ts").VisitorAccount[];marketConversations?:import("./market-conversations.ts").MarketConversation[];creditCodes?:import('./credit-governance.ts').CreditCode[];reconciliationReviews?:import('./credit-governance.ts').ReconciliationReview[];safetyRules?:import('./content-safety.ts').SafetyRule[];safetyPolicies?:import('./content-safety.ts').SafetyPolicies;safetyHistory?:import('./content-safety.ts').SafetySnapshot[];modelRouting?:import('./model-routing.ts').ModelRouting;avatarRestrictions?:import('./avatar-moderation.ts').AvatarRestriction[];classImports?:import('./class-import.ts').ClassImport[];agentFeedback?:import('./agent-feedback.ts').AgentFeedback[];feedbackCases?:import('./feedback-cases.ts').FeedbackCase[];communityWorks?:import("./community.ts").CommunityWork[];communityInteractions?:import("./community.ts").CommunityInteraction[];trainingTransactions?:import('./training-commerce.ts').TrainingOrder[];demoExperimentsSeeded?:boolean;memoryEnginePreference?:import('./avatar-memory.ts').MemoryEnginePreference;discussionRooms?:import('./discussion-rooms.ts').DiscussionRoom[];users:User[];orgs:Org[];classes:Classroom[];courses:Course[];works:Work[];models:Model[];personal:Record<string,Personal>;notices:Notice[];audits:Audit[];leads?:Lead[];pageVisits?:PageVisit[];courseQA?:CourseQA[];studyInterventions?:StudyIntervention[];quizQuestions?:QuizQuestion[];quizAttempts?:QuizAttempt[];experimentTemplates?:ExperimentTemplate[];selfExperimentRuns?:import('./self-experiments.ts').SelfExperimentRun[];experimentAssignments?:ExperimentAssignment[];experimentRuns?:ExperimentRun[];studentGroups?:StudentGroup[];agentCategories?:Record<string,string>;agentCategoryTree?:CategoryNode[];courseAssistantCategoryInitialized?:boolean;agentCategoryBindings?:Record<string,string>;supportTickets?:SupportTicket[];notificationReads?:Record<string,Record<string,string>>;platformAnnouncements?:PlatformAnnouncement[];serviceInfo?:ServiceInfo};
export const STORE_KEY='digital-avatar-demo-v2';
export const SESSION_KEY='digital-avatar-session-v2';
export const roundPoints=(n:number)=>Math.round(n*10000)/10000;
// Avoid passing a user's entire history as variadic arguments. Imported
// ledgers may be out of order, and chat turns share this timestamp space.
export function nextLedgerId(ledger:Ledger[],chats?:CourseChat[]){
 let id=Date.now();
 const index=storedLedgerIndex(ledger);
 if(index)id=Math.max(id,index.maxId+1);
 else for(const row of ledger)id=Math.max(id,row.id+1);
 if(chats)for(const chat of chats)id=Math.max(id,chat.time+1);
 return id;
}
export function emptyPersonal(points=0):Personal{return{avatars:[],points,ledger:points?[{id:1,amount:points,reason:'初始实验积分'}]:[],notes:[],language:'zh'}}
const u=(id:string,name:string,phone:string,role:Role,orgId:string,access:User['access']='普通'):User=>({id,name,phone,role,orgId,status:'启用',access});
export function studentGrade(u:User,academicStartYear=new Date().getFullYear()-(new Date().getMonth()<8?1:0)):string{
 const year=academicStartYear-(u.admissionYear||0)+1;
 return u.role!=='学生端'||!u.admissionYear||year<1?'未配置':(['大一','大二','大三','大四'][year-1]||'超出四年学制');
}
export function seedStore():Store{
 const users=[u('S001','学生甲','19900000001','学生端','O01'),u('T001','教师甲','19900000011','教师端','O01'),u('A001','授权管理员','19900000021','管理端','O00','完整管理')];
 for(const student of users.filter(x=>x.role==='学生端')){student.admissionYear=2024;student.major='人工智能方向（测试配置）'}
 const personal:Record<string,Personal>=Object.fromEntries(users.map(x=>[x.id,emptyPersonal(x.role==='学生端'?100:x.role==='教师端'?1000:0)]));
 for(const x of users.filter(x=>x.role==='教师端'))personal[x.id].ledger=personal[x.id].ledger.map(l=>({...l,reason:'管理端分配教师积分（演示）',walletKind:'赠送'}));
 personal.S001.avatars=[{id:101,name:'甲的学习伙伴',intro:'人工智能课程学习助手',identity:'学习伙伴',style:'循序渐进',visibility:'仅自己'}];personal.S001.notes=['人工智能导论学习笔记：理解模型应用场景。'];
 for(const [id,classId] of [['S001','C01']])personal[id].ledger=personal[id].ledger.map(l=>({...l,classId}));
 const courses:Course[]=[{academicYear:'2026–2027',semester:'第一学期',teachingStatus:'进行中',courseIntro:'认识人工智能基本概念与发展历程，学习机器学习、大语言模型和智能体的基础知识，结合案例与实训掌握AI应用方法。',id:1,name:'人工智能导论',classId:'C01',teacher:'教师甲',assistantName:'人工智能导论助教',assistantTitle:'授课教师',assistantIntro:'围绕本课程教材开展知识答疑、概念讲解、章节复习与学习辅导。',materialOutline:{'第一章 人工智能概述.pdf':{book:'人工智能导论',chapter:'第一章 人工智能概述'},'第二章 大语言模型.pptx':{book:'人工智能导论',chapter:'第二章 大语言模型'},'第三章 智能体基础.docx':{book:'人工智能导论',chapter:'第三章 智能体基础'}},welcome:'你好，我是人工智能导论助教。',thinking:true,search:false,materials:['第一章 人工智能概述.pdf','第二章 大语言模型.pptx','第三章 智能体基础.docx']},{academicYear:'2026–2027',semester:'第一学期',teachingStatus:'进行中',courseIntro:'学习智能体设计、任务编排和工程实践。',id:2,name:'智能体工程实践',classId:'C02',teacher:'未分配教师',welcome:'欢迎进入智能体工程实训。',thinking:true,search:false,materials:['实验指导书.pdf']},{id:3,name:'大模型应用开发',classId:'C01',teacher:'教师甲',academicYear:'2026–2027',semester:'第一学期',teachingStatus:'未开始',courseIntro:'围绕大模型调用、提示词设计及应用开发开展学习。',welcome:'欢迎学习大模型应用开发。',thinking:true,search:false,materials:['第一章 大模型应用概述.pdf','第二章 提示词工程.pptx','课程实践指导书.docx']},{id:4,name:'智能体工程实践',classId:'C01',teacher:'教师甲',academicYear:'2026–2027',semester:'第一学期',teachingStatus:'进行中',courseIntro:'学习智能体设计、知识库检索与工具调用。',welcome:'欢迎开展智能体工程实践。',thinking:true,search:false,materials:['智能体设计基础.pdf','知识库与检索实践.docx','技能与工具调用.pptx']}];
 for(const course of courses){course.courseGroupId='demo-course-'+course.id;course.teacherIds=users.filter(u=>u.role==='教师端'&&u.name===course.teacher).map(u=>u.id)}
 courses[0].materialAssets=demoMaterialAssets(courses[0].materials);
 for(const course of courses){course.materialOutline=Object.fromEntries(course.materials.map(name=>[name,{book:course.name,chapter:name.replace(/\.[^.]+$/,'')}]))}
 const work=(id:number,studentId:string,courseId:number,title:string,status:Work['status']='待提交',score=0):Work=>({id,studentId,courseId,course:courses.find(c=>c.id===courseId)!.name,title,question:'请结合课程资料说明一个人工智能应用场景。',answer:status==='待提交'?'':'使用课程知识完成分析。',status,score,comment:status==='已发布'?'请结合具体案例继续复习。':''});
 return pruneRetiredDemoAccounts({users,orgs:[{id:'O00',name:'湖北经济学院'},{id:'O01',name:'教学组织甲'},{id:'O02',name:'教学组织乙'}],classes:[{id:'C01',name:'人工智能实验班甲',orgId:'O01',teacherId:'T001',studentIds:['S001']},{id:'C02',name:'智能体实训班乙',orgId:'O02',teacherId:'',studentIds:[]}],courses,works:[work(1,'S001',1,'第一章课后作业'),work(4,'S001',1,'课程概念练习','已发布',55)],models:['DeepSeek','Qwen','GLM','OpenAI','Azure OpenAI','Anthropic'].map((provider,i)=>({id:i+1,provider,name:provider+' 待配置模型',enabled:i<2})),personal,notices:[],audits:[],quizQuestions:[{id:'seed-q1',courseId:1,point:'人工智能基本概念',material:'第一章 人工智能概述.pdf',question:'哪项属于人工智能的常见应用？',options:['图像识别','纯机械计时','手工装订','普通无计算功能的尺子'],correct:0,explanation:'图像识别通常使用机器学习模型处理和分类视觉信息。',enabled:true,version:1},{id:'seed-q2',courseId:1,point:'大语言模型',material:'第二章 大语言模型.pptx',question:'大语言模型的常见能力是什么？',options:['保证所有事实正确','理解与生成自然语言','无需数据训练','替代所有数据库'],correct:1,explanation:'语言模型能够处理和生成自然语言，但不能保证事实始终正确。',enabled:true,version:1},{id:'seed-q3',courseId:3,point:'提示词设计',material:'第二章 提示词工程.pptx',question:'设计任务提示词时，哪项做法更合理？',options:['只写一个模糊词语','隐去任务目标','明确目标、上下文和输出要求','要求模型猜测所有缺失信息'],correct:2,explanation:'明确目标、上下文和输出要求有助于降低歧义。',enabled:true,version:1},{id:'seed-q4',courseId:4,point:'工具调用',material:'技能与工具调用.pptx',question:'智能体调用外部工具时，应优先确认什么？',options:['工具图标颜色','工具参数、权限及返回结果','工具名称长度','工具作者头像'],correct:1,explanation:'工具调用需要符合参数约束、授权范围，并检查返回结果。',enabled:true,version:1}]});
}
// Backfill only recognizable built-in demonstration courses, without creating courses or changing authorization.
export function migrateDemoCourseMetadata(s:Store):Store{
 if(!Array.isArray(s.courses))return s;
 const defaults=seedStore().courses;let changed=false;
 const courses=s.courses.map(c=>{
  const base=defaults.find(d=>d.id===c.id&&d.name===c.name&&d.classId===c.classId&&d.teacher===c.teacher);if(!base)return c;
  const next={...c};for(const key of ['academicYear','semester','courseIntro','assistantName','assistantTitle','assistantIntro'] as const){if(c[key]===undefined&&base[key]!==undefined){next[key]=base[key];changed=true}}
  if(c.materialOutline===undefined&&base.materialOutline){next.materialOutline=cleanMaterialOutline(c.materials,base.materialOutline);changed=true}
  if(c.materialAssets===undefined&&base.materialAssets){next.materialAssets=cleanMaterialAssets(c.materials,base.materialAssets);changed=true}
  return next;
 });
 return changed?{...s,courses}:s;
}
function removeLegacyPeerReviews(s:Store):Store{
 const clean={...s,communityWorks:s.communityWorks?.map(work=>{const next={...work} as typeof work&{classShared?:boolean};delete next.classShared;return next})} as Store&{peerReviews?:unknown};
 delete clean.peerReviews;
 return clean;
}
// A stored record is loadable only when its migrations complete. Never turn
// an existing unreadable record into a successful first-run initialization.
export function decodeStoredData(raw:string,storage?:Pick<Storage,'getItem'>):Store{
 return migrateStoredData(JSON.parse(raw),storage);
}
// Partitioned records are hydrated before migrations, without a JSON round trip.
export function validateStore(data:Store){
 if(!data||![data.users,data.orgs,data.classes,data.courses,data.works,data.models,data.notices,data.audits].every(Array.isArray)
  ||!data.personal||typeof data.personal!=='object'||Array.isArray(data.personal)
  ||!data.users.every(u=>u&&typeof u.id==='string'&&typeof u.role==='string')
  ||!data.classes.every(c=>c&&Array.isArray(c.studentIds))
  ||!Object.values(data.personal).every(p=>p&&Number.isFinite(p.points)&&Array.isArray(p.ledger)&&Array.isArray(p.avatars))){
  throw Error('浏览器中的项目数据无法读取。');
 }
}
export function migrateStoredData(data:Store,storage?:Pick<Storage,'getItem'>):Store{
 validateStore(data);
 const accounts=migrateAdminRolePages(pruneRetiredDemoAccounts(removeLegacyPeerReviews(canonicalNoteImport(data))));
 const assignments=migrateDemoAssignments(migrateDemoCourseMetadata(accounts),storage);
 const learning=migrateDemoArtifacts(migrateDemoMemories(migrateDemoLearningNotes(assignments)));
 const migrated=migrateDemoExperiments(migrateDemoSkills(learning));
 return archiveUnassignedDemoCourse(clearLegacyOfficialExperiments(migrated),seedStore().courses.find(c=>c.id===2));
}
export function initialStore():Store{
 const fresh=migrateDemoExperiments(migrateDemoSkills(migrateDemoArtifacts(migrateDemoMemories(migrateDemoLearningNotes(migrateDemoAssignments({...seedStore(),models:[]}))))));return archiveUnassignedDemoCourse(clearLegacyOfficialExperiments(fresh),seedStore().courses.find(c=>c.id===2));
}
export function loadStore(storage:Pick<Storage,'getItem'>=localStorage):Store{
 const raw=storage.getItem(STORE_KEY);
 return raw===null?initialStore():decodeStoredData(raw,storage);
}
// Public fixture credentials for local interaction tests only. Never use as production authentication.
export function campusTestUser(s:Store,role:Role,account:string,password:string):User|undefined{
 const id=account.trim().toUpperCase();
 const fixturePasswords:Record<string,string>={S001:'Student@2026',T001:'Teacher@2026',A001:'Admin@2026'};
 if(s.school||s.adminCredentials?.[id]||s.accountCredentials?.[id]||!Object.hasOwn(fixturePasswords,id)||fixturePasswords[id]!==password)return undefined;
 const user=s.users.find(u=>u.id===id&&u.role===role&&u.status==='启用');
 return user&&accountRoleEnabled(s,user)?user:undefined;
}
export function activeUser(s:Store,id:string|null){return s.users.find(u=>u.id===id&&u.status==='启用')}
export function isFull(u:User){return u.status==='启用'&&u.role==='管理端'&&u.access==='完整管理'&&!u.adminRoleId}
// School directory access is read-only. Never delegate these pages to the
// local admin role or use a display permission to authorize mutations.
export function canReadSchoolDirectory(s:Store,u:User,page:string){
 const me=s.school;
 return !!(me&&me.role==='管理端'&&me.userId===u.id&&u.role===me.role&&u.status==='启用'&&
  accountRoleEnabled(s,u)&&me.permissions?.includes('directory:read')&&administration['directory:read'].includes(page));
}
export function canPage(u:User,role:Role,page:string,s?:Store){
 const actor=s?activeUser(s,u.id):u;
 if(!actor||actor.status!=='启用'||actor.role!==role||s&&!accountRoleEnabled(s,actor))return false;
 if(s?.school&&role==='管理端'&&page==='课程与班级')return s.school.userId===actor.id&&s.school.permissions?.includes('courses:read')===true;
 if(s?.school&&role==='管理端'&&administration['directory:read'].includes(page))return canReadSchoolDirectory(s,actor,page);
 if(role!=='管理端'||isFull(actor))return true;
 if(actor.adminRoleId)return !!s&&(page==='运营驾驶舱'||canManageAdminPage(s,actor,page)||page==='积分与账务'&&canManageAdminPage(s,actor,'对账管理'));
 return ['运营驾驶舱','用户管理','用户与权限'].includes(page);
}
export function classesFor(s:Store,u:User){if(u.status!=='启用')return[];return s.classes.filter(c=>canManageAdminPage(s,u,'课程与班级')||u.role==='教师端'&&classHasTeacher(c,u.id)||u.role==='学生端'&&c.studentIds.includes(u.id))}
export function courseTeacherIds(s:Store,c:Course){
 const cls=s.classes.find(b=>b.id===c.classId),eligible=cls?classTeacherIds(cls):[];
 const assigned=c.teacherIds??eligible;
 return [...new Set(assigned)].filter(id=>eligible.includes(id));
}
export function saveCourseTeachers(s:Store,u:User,courseId:number,ids:string[]):Store{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===courseId),cls=s.classes.find(c=>c.id===course?.classId);
 if(!actor||!course||!cls||!canManageAdminPage(s,actor,'课程与班级')||!ids.length||
  ids.some(id=>!classTeacherIds(cls).includes(id)||!s.users.some(x=>x.id===id&&x.role==='教师端'&&x.status==='启用')))return s;
 const teacherIds=[...new Set(ids)],teacher=teacherIds.map(id=>s.users.find(x=>x.id===id)!.name).join('、');
 return audit({...s,courses:s.courses.map(c=>c.id===courseId?{...c,teacherIds,teacher}:c)},actor,'更新课程授课教师 '+course.name);
}
// Teachers retain detached records for history and relinking. Students can
// receive learning tasks only while their class has a live course link.
export const isLinkedStudyCourse=(course:Course)=>!!course.courseGroupId&&!course.teachingCancellation;
export function courseIds(s:Store,u:User){
 const ids=new Set(classesFor(s,u).map(c=>c.id));
 return s.courses.filter(c=>ids.has(c.classId)&&(
  u.role==='教师端'?!c.teachingCancellation&&courseTeacherIds(s,c).includes(u.id):
  u.role==='管理端'?!!c.courseGroupId:isLinkedStudyCourse(c)
 )).map(c=>c.id);
}
export function cancelledCoursesFor(s:Store,u:User){
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端')return [];
 const classes=new Set(classesFor(s,actor).map(c=>c.id));
 return s.courses.filter(c=>!!c.teachingCancellation&&classes.has(c.classId)&&courseTeacherIds(s,c).includes(actor.id));
}
export function cancelCoursePlan(s:Store,u:User,id:number,reason:string):Store{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===id),note=reason.trim();
 if(actor?.role!=='教师端'||!course||coursePhase(course)!=='未开始'||!courseIds(s,actor).includes(id)||!note||note.length>200)return s;
 return audit({...s,courses:s.courses.map(c=>c.id===id?{...c,teachingCancellation:{time:new Date().toISOString(),actorId:actor.id,reason:note}}:c)},actor,'取消本班课程 '+course.name+' · '+course.classId);
}
export function restoreCoursePlan(s:Store,u:User,id:number):Store{
 const actor=activeUser(s,u.id),course=cancelledCoursesFor(s,u).find(c=>c.id===id);
 if(!actor||!course||coursePhase(course)!=='未开始')return s;
 const shared=course.courseGroupId?s.courses.find(c=>c.id!==id&&c.courseGroupId===course.courseGroupId&&!c.teachingCancellation):undefined;
 const name=shared?.name||course.name;
 if(s.courses.some(c=>c.id!==id&&c.classId===course.classId&&c.name===name))return s;
 const restored=course;
 return audit({...s,courses:s.courses.map(c=>c.id===id?{...restored,...(shared?{name:shared.name,courseIntro:shared.courseIntro}:{}),teachingCancellation:undefined,teachingReminderSnoozed:undefined}:c)},actor,'恢复本班课程 '+name+' · '+course.classId);
}
export function studentsFor(s:Store,u:User){const ids=new Set(classesFor(s,u).flatMap(c=>c.studentIds));return s.users.filter(x=>x.role==='学生端'&&x.status==='启用'&&ids.has(x.id))}
export function activeClassStudentIds(s:Store,classId:string){
 return [...new Set(s.classes.find(c=>c.id===classId)?.studentIds||[])].filter(id=>activeUser(s,id)?.role==='学生端');
}
function scopeAccounts(s:Store,u:User){
 if(u.role==='学生端')return [u.id];
 if(u.role==='教师端')return studentsFor(s,u).map(x=>x.id);
 return canManageAdminPage(s,u,'积分与账务')?s.users.filter(x=>x.role==='学生端'||x.role==='教师端').map(x=>x.id):[];
}
export function scopedLedgerTotals(s:Store,user:User){
 const actor=activeUser(s,user.id),rows={count:0,incomeUnits:0,expenseUnits:0},ids=new Set<number>();
 const classes=actor?.role==='教师端'?new Set(classesFor(s,actor).map(c=>c.id)):undefined;
 for(const owner of actor?scopeAccounts(s,actor):[]){
  const ledger=s.personal[owner]?.ledger;
  if(!ledger)continue;
  const totals=ledgerTotals(ledger,classes);
  rows.count+=totals.count;rows.incomeUnits+=totals.incomeUnits;rows.expenseUnits+=totals.expenseUnits;
  for(const id of totals.courseIds)ids.add(id);
 }
 return {...rows,courseIds:[...ids]};
}
export function scopedState(s:Store,u:User):State{
 const allowed=classesFor(s,u),classIds=new Set(allowed.map(c=>c.id)),visibleIds=new Set(courseIds(s,u)),courses=s.courses.filter(c=>visibleIds.has(c.id)).map(c=>({...c,teacher:courseTeacherIds(s,c).map(id=>s.users.find(x=>x.id===id)?.name||id).join('、')||'未分配教师'})),ids=new Set(courses.map(c=>c.id));
 const workAllowed=(w:Work)=>{const cls=allowed.find(c=>c.id===courses.find(x=>x.id===w.courseId)?.classId);return ids.has(w.courseId)&&!!cls?.studentIds.includes(w.studentId)&&(u.role!=='学生端'||w.studentId===u.id)};
 const own=s.personal[u.id]||emptyPersonal();
 // Course and assignment views do not need to clone every accessible ledger.
 // Cache only on this scoped view so permission or store changes take effect.
 let owners:string[]|undefined,ledger:Ledger[]|undefined,points:number|undefined;
 const accountIds=()=>owners??=scopeAccounts(s,u);
 function classBalance(){
  const {incomeUnits,expenseUnits}=scopedLedgerTotals(s,u);
  return (incomeUnits-expenseUnits)/10000;
 }
 function entries(){
  return ledger??=accountIds().flatMap(id=>(s.personal[id]?.ledger||[]).filter(l=>u.role!=='教师端'||!!l.classId&&classIds.has(l.classId)).map(x=>({...x,ownerId:id}))).sort((a,b)=>b.id-a.id);
 }
 return{courses,works:s.works.filter(workAllowed).map(w=>u.role==='学生端'?studentWork(w):w),avatars:u.role!=='管理端'?own.avatars:[],models:canManageAdminPage(s,u,'模型管理')?s.models:[],
  get points(){return points??=roundPoints(u.role==='教师端'?classBalance():accountIds().reduce((n,id)=>n+(s.personal[id]?.points||0),0))},
  get ledger(){return entries()},
  notes:u.role!=='管理端'?own.notes:[],notices:s.notices.filter(n=>!n.withdrawnAt&&noticeClassIds(n).some(id=>classIds.has(id))).map(n=>n.message)}
}
export function audit(s:Store,u:User,action:string):Store{return{...s,audits:[{id:randomId(),actorId:u.id,action,time:new Date().toISOString()},...s.audits]}}
export function updateScoped(s:Store,user:User,fn:(d:State)=>State):Store{
 const u=activeUser(s,user.id);if(!u)return s;
 const before=scopedState(s,u),after=fn(before),workMap=new Map(after.works.map(w=>[w.id,w]));
 let works=s.works.map(w=>{const old=before.works.find(x=>x.id===w.id),next=workMap.get(w.id);if(!old||!next)return w;
 if(!w.items?.length&&u.role==='学生端'&&old.status==='待提交'&&next.status==='待批阅'&&next.answer.trim()&&!submissionIssue(s.courses.find(c=>c.id===w.courseId),w.dueAt))return{...w,status:'待批阅' as const,answer:next.answer.trim(),submittedAt:new Date().toISOString()};
 if(!w.items?.length&&u.role==='教师端'&&old.status==='待批阅'&&next.status==='待发布'&&Number.isFinite(next.score)&&next.score>=0&&next.score<=100)return{...w,score:next.score,comment:next.comment,status:'待发布' as const,gradedAt:new Date().toISOString()};
 if(u.role==='教师端'&&old.status==='待发布'&&next.status==='已发布')return{...w,status:'已发布' as const,resultPublishedAt:new Date().toISOString()};return w});
 if(u.role==='学生端'){
 const personal=s.personal[u.id]||emptyPersonal(),p=roundPoints(after.points);if(!Number.isFinite(p)||p<0||p>personal.points)return s;
 let ledger=personal.ledger;
 if(after.ledger!==before.ledger){
  const added=after.ledger.length-before.ledger.length;
  if(storedLedgerIndex(personal.ledger)){
   // A compact view is not a replacement snapshot. Only accept a genuine
   // prepend against an intact tail; never erase receipts on a scoped edit.
   if(added<0||!before.ledger.every((row,i)=>after.ledger[added+i]===row))return s;
   ledger=prependLedger(personal.ledger,after.ledger.slice(0,added).map(({ownerId,...row})=>row));
  }else ledger=after.ledger.map(({ownerId,...row})=>row);
 }
 return{...s,works,personal:{...s.personal,[u.id]:{...personal,avatars:after.avatars,notes:after.notes,points:p,ledger}}}
 }
 if(u.role==='教师端'){
 const map=new Map(after.courses.map(c=>[c.id,c]));const courses=s.courses.map(c=>{const next=map.get(c.id);return before.courses.some(x=>x.id===c.id)&&next?{...c,welcome:next.welcome,thinking:next.thinking,search:next.search,sceneGuidance:Object.fromEntries(learningModes.flatMap(m=>typeof next.sceneGuidance?.[m]==='string'?[[m,next.sceneGuidance[m]!.slice(0,500)]]:[])),materials:next.materials,materialOutline:cleanMaterialOutline(next.materials,next.materialOutline),materialAssets:cleanMaterialAssets(next.materials,c.materialAssets),courseIntro:next.courseIntro?.slice(0,500),academicYear:next.academicYear,semester:next.semester,assistantName:next.assistantName?.trim().slice(0,60),assistantIntro:next.assistantIntro?.trim().slice(0,300),assistantTitle:next.assistantTitle?.trim().slice(0,80),assistantImage:next.assistantImage&&/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(next.assistantImage)&&next.assistantImage.length<=700000?next.assistantImage:undefined}:c});
 return{...s,courses,works};
 }
 if(canManageAdminPage(s,u,'模型管理'))return{...s,models:after.models};
 return s
}
export function addCourse(s:Store,u:User,classId:string,name:string,metadata?:{academicYear:string;semester:string;courseIntro:string}):Store{
 const actor=activeUser(s,u.id);
 if(actor?.role!=='教师端'||!classesFor(s,actor).some(c=>c.id===classId)||!name.trim()||name.trim().length>80)return s;
 const academicYear=metadata?.academicYear.trim().replace(/[-—]/g,'–'),semester=metadata?.semester;
 if(metadata&&(!academicYear||!/^\d{4}–\d{4}$/.test(academicYear)||Number(academicYear.slice(5))!==Number(academicYear.slice(0,4))+1||!['第一学期','第二学期'].includes(semester||'')))return s;
 if(s.courses.some(c=>c.classId===classId&&c.name===name.trim()))return s;
 const id=nextCourseId(s);
 return audit({...s,courses:[...s.courses,{id,courseGroupId:randomId(),classId,name:name.trim(),teacher:actor.name,teacherIds:[actor.id],createdBy:actor.id,welcome:'欢迎学习本课程。',thinking:true,search:false,materials:[],teachingStatus:'未开始',academicYear,semester,courseIntro:metadata?.courseIntro.trim().slice(0,500)}]},actor,'新增课程 '+name.trim())
}
/** Create a shared course with independent records for each authorized class. */
export function addCourseForClasses(s:Store,u:User,classIds:string[],name:string,metadata:{academicYear:string;semester:string;courseIntro:string}):Store{
 const ids=[...new Set(classIds)],allowed=new Set(classesFor(s,u).map(c=>c.id));
 if(!ids.length||ids.length!==classIds.length||ids.some(id=>!allowed.has(id)||s.courses.some(c=>c.classId===id&&c.name===name.trim())))return s;
 const first=addCourse(s,u,ids[0],name,metadata);if(first===s||ids.length===1)return first;
 const anchor=first.courses[first.courses.length-1];
 const grouped=saveCourseTeachingPlans(first,u,anchor.id,ids.slice(1).map(classId=>({classId,start:'',end:''})));
 return grouped===first?s:grouped;
}
export function updateCourseInformation(s:Store,u:User,id:number,input:{name:string;academicYear:string;semester:string;courseIntro:string;teachingStatus:NonNullable<Course['teachingStatus']>;teachingStartDate?:string;teachingEndDate?:string}):Store{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===id);
 if(actor?.role!=='教师端'||!course||!courseIds(s,actor).includes(id))return s;
 const name=input.name.trim(),year=input.academicYear.trim().replace(/[-—]/g,'–');
 if(!name||name.length>80||s.courses.some(c=>c.id!==id&&c.classId===course.classId&&c.name===name))return s;
 if(!/^\d{4}–\d{4}$/.test(year)||Number(year.slice(5))!==Number(year.slice(0,4))+1||!['第一学期','第二学期'].includes(input.semester)||input.teachingStatus!==coursePhase(course)||!validTeachingDates(input.teachingStartDate??course.teachingStartDate??'',input.teachingEndDate??course.teachingEndDate??''))return s;
 const group=course.courseGroupId?s.courses.filter(c=>c.courseGroupId===course.courseGroupId&&!c.teachingCancellation):[course];
 const sharedChanged=name!==course.name||input.courseIntro.trim().slice(0,500)!==(course.courseIntro||'');
 if(sharedChanged&&group.some(c=>!courseIds(s,actor).includes(c.id)||s.courses.some(other=>other.id!==c.id&&other.classId===c.classId&&other.name===name)))return s;
 return audit({...s,courses:s.courses.map(c=>c.id===id||sharedChanged&&group.some(g=>g.id===c.id)?{...c,name,courseIntro:input.courseIntro.trim().slice(0,500),...(c.id===id?{academicYear:year,semester:input.semester,teachingStartDate:input.teachingStartDate??c.teachingStartDate,teachingEndDate:input.teachingEndDate??c.teachingEndDate}:{})}:c)},actor,'更新课程信息 '+id);
}
export type CourseTeachingPlanInput={classId:string;start:string;end:string;startNow?:boolean;existingCourseId?:number;expected?:{groupId:string|null;courseId:number|null;start:string;end:string;revision?:number;linkedStart?:string;linkedEnd?:string}};
/** Explain the same restrictions used when linking an existing class course. */
export function courseTeachingLinkIssue(s:Store,u:User,anchor:Course,existing:Course):string{
 if(existing.teachingCancellation)return '该班课程已取消，请先由授课教师恢复课程。';
 const actor=activeUser(s,u.id),cls=s.classes.find(c=>c.id===existing.classId);
 if(actor?.role!=='教师端'||!cls||!classHasTeacher(cls,actor.id))return '当前账号未获该班授课授权，请联系管理员分配班级。';
 if(existing.courseGroupId&&existing.courseGroupId!==anchor.courseGroupId&&s.courses.some(c=>c.id!==existing.id&&c.courseGroupId===existing.courseGroupId))return '该课程已关联其他班级，请先在原课程的班级教学计划中解除关联。';
 return '';
}
/** Each class keeps its own course ID, lifecycle, assignments and budget. */
export function saveCourseTeachingPlans(s:Store,u:User,id:number,plans:CourseTeachingPlanInput[]):Store{
 const actor=activeUser(s,u.id),anchor=s.courses.find(c=>c.id===id);
 if(actor?.role!=='教师端'||!anchor||!courseIds(s,actor).includes(id)||!plans.length)return s;
 const allowed=new Set(classesFor(s,actor).map(c=>c.id)),seen=new Set<string>();
 const group=anchor.courseGroupId?s.courses.filter(c=>c.courseGroupId===anchor.courseGroupId&&!c.teachingCancellation):[anchor];
 const members=new Map(group.map(c=>[c.classId,c]));
 for(const p of plans){
  if(!allowed.has(p.classId)||seen.has(p.classId)||!validTeachingDates(p.start,p.end))return s;
  seen.add(p.classId);
  const current=members.get(p.classId);
  if(current&&!courseIds(s,actor).includes(current.id)&&p.existingCourseId!==current.id)return s;
  if(p.expected&&(p.expected.groupId!==(anchor.courseGroupId||null)||p.expected.courseId!==(current?.id??null)||p.expected.start!==(current?.teachingStartDate||'')||p.expected.end!==(current?.teachingEndDate||'')))return s;
  const conflict=current&&p.existingCourseId===current.id?current:s.courses.find(c=>c.classId===p.classId&&c.name===anchor.name&&!group.some(g=>g.id===c.id));
  if(p.expected&&p.existingCourseId!==undefined&&(!conflict||p.expected.linkedStart!==(conflict.teachingStartDate||'')||p.expected.linkedEnd!==(conflict.teachingEndDate||'')))return s;
  if(conflict&&(p.existingCourseId!==conflict.id||courseTeachingLinkIssue(s,actor,anchor,conflict)))return s;
  if(!conflict&&p.existingCourseId!==undefined)return s;
 }
 const groupId=anchor.courseGroupId||randomId();
 let nextId=nextCourseId(s);
 const byClass=new Map(plans.map(p=>[p.classId,p]));
 const courses=s.courses.map(c=>{const member=group.some(g=>g.id===c.id),p=byClass.get(c.classId),link=!!p&&p.existingCourseId===c.id;if(!member&&!link)return c;return {...c,courseGroupId:groupId,...(link?{name:anchor.name,courseIntro:anchor.courseIntro,teacherIds:[...new Set([...courseTeacherIds(s,c),actor.id])]}:{}),...(p?{teachingStartDate:p.start,teachingEndDate:p.end}:{})}});
 for(const p of plans){if(members.has(p.classId)||p.existingCourseId!==undefined)continue;
  const sharedNames:string[]=[];
  courses.push({...anchor,id:nextId++,courseGroupId:groupId,classId:p.classId,teacher:actor.name,teacherIds:[actor.id],createdBy:actor.id,
   knowledgeModel:undefined,studioReview:undefined,materials:sharedNames,sharedMaterialNames:sharedNames,materialOutline:cleanMaterialOutline(sharedNames,anchor.materialOutline),
   materialAssets:cleanMaterialAssets(sharedNames,anchor.materialAssets),teachingStatus:p.startNow?'进行中':'未开始',teachingStartDate:p.start,teachingEndDate:p.end,teachingReminderSnoozed:undefined,teachingReminderMuted:undefined,
   teachingHistory:p.startNow?[{from:'未开始',to:'进行中',actorId:actor.id,time:new Date().toISOString()}]:undefined});
 }
 return audit({...s,courses},actor,'更新课程班级教学计划 '+anchor.name);
}
/** Detach the grouping only. Course records and their references remain intact. */
export function unlinkCourseTeachingPlan(s:Store,u:User,id:number):Store{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===id);
 if(actor?.role!=='教师端'||!course?.courseGroupId||!courseIds(s,actor).includes(id))return s;
 return audit({...s,courses:s.courses.map(c=>c.id===id?{...c,courseGroupId:undefined,sharedMaterialNames:undefined}:c)},actor,'解除班级课程关联 '+course.name+' · '+course.classId);
}
export function setCourseTeachingStatus(s:Store,u:User,id:number,to:NonNullable<Course['teachingStatus']>):Store{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===id);
 if(actor?.role!=='教师端'||!course?.courseGroupId||!courseIds(s,actor).includes(id))return s;
 const from=coursePhase(course);if(!((from==='未开始'&&to==='进行中')||(from==='进行中'&&to==='已结束')||(from==='已结束'&&to==='进行中')))return s;
 const event={from,to,actorId:actor.id,time:new Date().toISOString()};
 return audit({...s,courses:s.courses.map(c=>c.id===id?{...c,teachingStatus:to,teachingReminderSnoozed:undefined,teachingReminderMuted:undefined,teachingHistory:[...(c.teachingHistory||[]),event]}:c)},actor,'调整课程教学状态 '+id+' '+from+' → '+to);
}
export function snoozeCourseReminder(s:Store,u:User,id:number):Store{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===id);
 if(actor?.role!=='教师端'||!course||!courseIds(s,actor).includes(id)||!courseReminder(course))return s;
 const kind=coursePhase(course)==='未开始'?'开课':'结课',date=kind==='开课'?course.teachingStartDate:course.teachingEndDate;
 if(!date)return s;
 const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
 return audit({...s,courses:s.courses.map(c=>c.id===id?{...c,teachingReminderSnoozed:{kind,date,until:localDay(tomorrow)}}:c)},actor,'延后课程提醒 '+id);
}
export function setCourseReminderMuted(s:Store,u:User,id:number,kind:'开课'|'结课',muted:boolean):Store{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===id);
 if(actor?.role!=='教师端'||!course||!courseIds(s,actor).includes(id)||!['开课','结课'].includes(kind))return s;
 const previous=course.teachingReminderMuted||[];
 if(previous.includes(kind)===muted)return s;
 if(muted&&((kind==='开课'&&coursePhase(course)!=='未开始')||(kind==='结课'&&coursePhase(course)!=='进行中')))return s;
 const next=muted?[...previous,kind]:previous.filter(k=>k!==kind);
 return audit({...s,courses:s.courses.map(c=>c.id===id?{...c,teachingReminderMuted:next,teachingReminderSnoozed:c.teachingReminderSnoozed?.kind===kind?undefined:c.teachingReminderSnoozed}:c)},actor,(muted?'关闭':'恢复')+'课程'+kind+'提醒 '+id);
}
export function publishAssignment(s:Store,u:User,courseId:number,title:string,question:string,meta?:{kind?:Work['kind'];dueAt?:string;referenceAnswer?:string;assignmentId?:string;sourceQuestion?:{id:string;version:number};questions?:AssignmentQuestionInput[]}):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端'||!courseIds(s,actor).includes(courseId)||!title.trim()||title.trim().length>120||(!meta?.questions&&!question.trim())||question.length>6000)return s;
 const course=s.courses.find(x=>x.id===courseId)!,cls=s.classes.find(x=>x.id===course.classId);if(!cls||!canPublishCourseWork(course))return s;
 const kind=meta?.kind||'作业',due=meta?.dueAt?.trim(),assignmentId=meta?.assignmentId||randomId();if(!['作业','测验'].includes(kind)||!assignmentId||assignmentId.length>100||s.works.some(w=>w.assignmentId===assignmentId)||due&&(!Number.isFinite(Date.parse(due))||Date.parse(due)<=Date.now())|| (meta?.referenceAnswer?.length||0)>6000)return s;
 const q=meta?.sourceQuestion?assignmentSource(s,course,meta.sourceQuestion.id,meta.sourceQuestion.version):undefined;
 if(meta?.sourceQuestion&&!q)return s;
 const inputs=meta?.questions??(q?.type?[{question:q.question,sourceQuestion:meta?.sourceQuestion,max:100}]:undefined);
 const items=inputs?snapshotQuestions(s,course,inputs):undefined;if(inputs&&!items)return s;
 const actualQuestion=q&&!items?[q.question,...q.options.map((o,i)=>String.fromCharCode(65+i)+'. '+o)].join('\n'):question.trim();
 const referenceAnswer=q&&!items?String.fromCharCode(65+q.correct)+'. '+q.options[q.correct]+'\n'+q.explanation:meta?.referenceAnswer?.trim();
 let id=Math.max(0,...s.works.map(w=>w.id))+1;const publishedAt=new Date().toISOString();
 const records:Work[]=[...new Set(cls.studentIds)].filter(sid=>s.users.some(x=>x.id===sid&&x.status==='启用'&&x.role==='学生端')).map(studentId=>({id:id++,assignmentId,studentId,courseId,course:course.name,title:title.trim(),question:items?items.map(q=>q.question).join('\n').slice(0,6000):actualQuestion,items,answer:'',status:'待提交',score:0,comment:'',kind,publishedAt,dueAt:due?new Date(due).toISOString():undefined,referenceAnswer,sourceQuestion:q?{id:q.id,version:q.version,material:q.material}:undefined}));
 if(!records.length)return s;return audit({...s,works:[...s.works,...records]},actor,'发布'+kind+' '+title.trim());
}
export function grantPoints(s:Store,u:User,classId:string,amount:number,courseId:number,grantId:string,recipientIds?:string[],reasons?:{incoming:string;outgoing:string}):Store{
 const actor=activeUser(s,u.id),n=roundPoints(amount);
 if(actor?.role!=='教师端'||!Number.isFinite(n)||n!==amount||n<=0||n>1000000)return s;
 const cls=classesFor(s,actor).find(c=>c.id===classId);
 const course=courseId===undefined?undefined:s.courses.find(c=>c.id===courseId&&c.classId===classId);
 if(!cls||!course||!courseIds(s,actor).includes(course.id)||typeof grantId!=='string'||!grantId.trim()||grantId!==grantId.trim()||grantId.length>100)return s;
 if(Object.values(s.personal).some(p=>p.ledger.some(l=>l.grantId===grantId||l.allocationId===grantId)))return s;
 const activeStudents=new Set(s.users.filter(x=>x.role==='学生端'&&x.status==='启用').map(x=>x.id));
 const eligible=[...new Set(cls.studentIds)].filter(id=>activeStudents.has(id)),eligibleSet=new Set(eligible);
 if(recipientIds&&recipientIds.some(id=>!eligibleSet.has(id)))return s;
 const recipients=recipientIds?[...new Set(recipientIds)]:eligible;
 const total=roundPoints(n*recipients.length),teacher=s.personal[actor.id];
 if(!recipients.length||!teacher||Math.min(teacher.points,spendablePoints(teacher.ledger))<total)return s;
 const parts=debitParts(teacher.ledger,total);if(!parts)return s;
 const batch=grantId,grantTime=new Date().toISOString(),teacherTime=nextLedgerId(teacher.ledger);
 const personal={...s.personal,[actor.id]:{...teacher,points:roundPoints(teacher.points-total),ledger:prependLedger(teacher.ledger,{id:teacherTime,amount:-total,reason:reasons?.outgoing??'教师分配学生积分 · '+(course?.name||cls.name),classId,grantTime,grantCourseId:course.id,courseId:undefined,grantId:undefined,allocationId:batch,walletParts:parts})}};let count=0;
 for(const id of recipients){
  const p=personal[id]||emptyPersonal(),next=roundPoints(p.points+n);
  if(!Number.isFinite(next)||next>Number.MAX_SAFE_INTEGER/10000)return s;
  const timestamp=nextLedgerId(p.ledger);
  personal[id]={...p,points:next,ledger:prependLedger(p.ledger,{id:timestamp,amount:n,reason:reasons?.incoming??'教师发放实验积分 · '+course.name,classId:cls.id,courseId:course.id,grantTime,grantId:batch})};count++;
 }
 return count?audit({...s,personal},actor,'发放实验积分 '+(course?.name||cls.name)+' / '+count+'人'):s
}
export function withdrawNotice(s:Store,u:User,id:number):Store{
 const actor=activeUser(s,u.id),notice=s.notices.find(n=>n.id===id);
 if(!actor||actor.role!=='教师端'||!notice||notice.withdrawnAt||notice.authorId!==actor.id||!classesFor(s,actor).some(c=>noticeClassIds(notice).includes(c.id)))return s;
 return audit({...s,notices:s.notices.map(n=>n.id===id?{...n,withdrawnAt:new Date().toISOString()}:n)},actor,'撤回班级通知');
}
export function publishNotice(s:Store,u:User,classIds:string[],title:string,message:string,media:import('./announcement-media.ts').AnnouncementMedia[]=[]):Store{
 const actor=activeUser(s,u.id),selected=[...new Set(classIds)],authorized=actor?classesFor(s,actor):[],targets=selected.map(id=>authorized.find(c=>c.id===id));
 if(!actor||actor.role!=='教师端'||!selected.length||targets.some(c=>!c)||!targets.some(c=>c&&s.users.some(x=>x.role==='学生端'&&x.status==='启用'&&c.studentIds.includes(x.id)))||!title.trim()||title.trim().length>80||!message.trim()||message.trim().length>1000||!validAnnouncementMedia(media))return s;
 const id=Math.max(Date.now(),...s.notices.map(n=>n.id+1));
 return audit({...s,notices:[{id,classId:selected[0],classIds:selected,authorId:u.id,title:title.trim(),message:message.trim(),createdAt:new Date().toISOString(),media},...s.notices]},u,'发布多班级通知');
} export function registerStudent(s:Store,phone:string):Store{if(s.school||!/^1[3-9]\d{9}$/.test(phone)||s.users.some(u=>u.phone===phone))return s;const id='S-'+randomId().slice(0,8);if(s.users.some(u=>u.id===id)||studentIdentifierIssue(s.users,id,phone))return s;return{...s,users:[...s.users,{...u(id,'新学生',phone,'学生端','O00'),createdAt:new Date().toISOString()}],personal:{...s.personal,[id]:emptyPersonal()}}}
export function saveUser(s:Store,actor:User,input:User):Store{
 if(s.school)return s;
 if(input.role==='教师端'&&employeeNumberIssue(s.users,input.id,input.employeeNumber))return s;
 if(input.role==='学生端'&&studentIdentifierIssue(s.users,input.id,input.phone))return s;
 if(input.role==='学生端'&&studentNumberIssue(s.users,input.id,input.studentNumber))return s;
 const validPhone=/^1[3-9]\d{9}$/.test(input.phone);
 if(!isFull(activeUser(s,actor.id)||{...actor,status:'停用'})||!input.name.trim()||!validProfilePhoto(input.profilePhoto)||!validPhone||!s.orgs.some(o=>o.id===input.orgId&&(organizationStatus(o)==='启用'||s.users.some(u=>u.id===input.id&&u.orgId===o.id)))||s.users.some(x=>x.phone===input.phone&&x.id!==input.id))return s;
 if(input.adminRoleId&&(input.role!=='管理端'||!s.adminRoles?.some(r=>r.id===input.adminRoleId&&(r.enabled||s.users.some(u=>u.id===input.id&&u.adminRoleId===r.id)))))return s;
 if(input.id===actor.id&&input.adminRoleId)return s;
 const old=s.users.find(x=>x.id===input.id);if(old&&old.role!==input.role)return s;if(input.id===actor.id&&(input.status!=='启用'||input.access!=='完整管理'))return s;
 const next={...input,profilePhoto:input.profilePhoto,employeeNumber:input.role==='教师端'?normalizeEmployeeNumber(input.employeeNumber)||undefined:undefined,professionalTitle:input.role==='教师端'?input.professionalTitle?.trim().slice(0,80)||undefined:undefined,studentNumber:input.role==='学生端'?normalizeStudentNumber(input.studentNumber)||undefined:undefined,adminRoleId:input.role==='管理端'?input.adminRoleId:undefined,createdAt:old?old.createdAt:new Date().toISOString(),name:input.name.trim(),access:input.role==='管理端'?(input.adminRoleId||input.access==='受限管理'?'受限管理':'完整管理'):'普通'} as User;
 return audit({...s,users:old?s.users.map(x=>x.id===next.id?next:x):[...s.users,next],personal:old?s.personal:{...s.personal,[next.id]:emptyPersonal()}},actor,(old?'修改':'新增')+'用户 '+next.id)
}
export function saveClass(s:Store,actor:User,next:Classroom):Store{
 const old=s.classes.find(c=>c.id===next.id);
 let teacherIds=classTeacherIds(next);
 // Older callers may update the single-teacher field on a previously saved class.
 if(old&&next.teacherIds!==undefined&&JSON.stringify(next.teacherIds)===JSON.stringify(old.teacherIds)&&next.teacherId!==old.teacherId&&classTeacherIds(old).length<=1)teacherIds=next.teacherId?[next.teacherId]:[];
 if(!canManageAdminPage(s,actor,'课程与班级')||!old&&!/^C-[A-Z0-9-]{8,40}$/.test(next.id)||!next.name.trim()||!s.orgs.some(o=>o.id===next.orgId&&(organizationStatus(o)==='启用'||old?.orgId===o.id))||s.classes.some(c=>c.id!==next.id&&c.orgId===next.orgId&&c.name.trim()===next.name.trim())||teacherIds.some(id=>!s.users.some(x=>x.id===id&&x.role==='教师端'&&(x.status==='启用'||!!old&&classHasTeacher(old,id))))||next.studentIds.some(id=>!s.users.some(x=>x.id===id&&x.role==='学生端'&&(x.status==='启用'||old?.studentIds.includes(id)))))return s;
 const value={...next,name:next.name.trim(),teacherIds,teacherId:teacherIds.length===1?teacherIds[0]:'',studentIds:[...new Set(next.studentIds)]};
 const previous=old?classTeacherIds(old):[];
 const courses=old&&previous.length===1&&teacherIds.length===1&&previous[0]!==teacherIds[0]
  ?s.courses.map(c=>c.classId===next.id&&courseTeacherIds(s,c).includes(previous[0])
   ?{...c,teacherIds:[teacherIds[0]],teacher:s.users.find(u=>u.id===teacherIds[0])!.name}:c):s.courses;
 return audit({...s,courses,classes:old?s.classes.map(c=>c.id===next.id?value:c):[...s.classes,value]},actor,(old?'调整班级授权 ':'新增班级 ')+next.id)
}

export const normalizeCourseQAQuestion=(q:string)=>q.trim().replace(/[？?。！!]+$/,'').replace(/\s+/g,'').toLowerCase();
function qaCourseGroup(s:Store,courseId:number){
 const course=s.courses.find(c=>c.id===courseId);
 return course?.courseGroupId?s.courses.filter(c=>c.courseGroupId===course.courseGroupId&&!c.teachingCancellation):course?[course]:[];
}
function qaApplies(s:Store,qa:CourseQA,courseId:number){
 if(qa.scope!=='course')return qa.courseId===courseId;
 const course=s.courses.find(c=>c.id===courseId);
 if(!course||course.teachingCancellation)return false;
 if(qa.courseGroupId)return course.courseGroupId===qa.courseGroupId;
 return qaCourseGroup(s,qa.courseId).some(c=>c.id===courseId);
}
export function courseQAForCourse(s:Store,courseId:number):CourseQA[]{
 return (s.courseQA||[]).filter(x=>qaApplies(s,x,courseId));
}
export function canManageSharedCourseQA(s:Store,u:User,courseId:number){
 const actor=activeUser(s,u.id),allowed=new Set(actor?courseIds(s,actor):[]);
 const group=qaCourseGroup(s,courseId);
 return actor?.role==='教师端'&&group.length>0&&group.every(c=>allowed.has(c.id));
}
export function teacherCourseQA(s:Store,u:User,courseId:number):CourseQA[]{
 const actor=activeUser(s,u.id);
 if(actor?.role!=='教师端'||!courseIds(s,actor).includes(courseId))return [];
 return (s.courseQA||[]).filter(x=>qaApplies(s,x,courseId));
}
export function saveCourseQA(s:Store,u:User,courseId:number,input:{id?:string;scope?:'course'|'class';question:string;answer:string;tags:string[];enabled:boolean}):Store{
 const actor=activeUser(s,u.id);
 if(actor?.role!=='教师端'||!courseIds(s,actor).includes(courseId))return s;
 const question=input.question.trim(),answer=input.answer.trim();
 const tags=[...new Set(input.tags.map(t=>t.trim()).filter(Boolean))].slice(0,10).map(t=>t.slice(0,30));
 if(!question||question.length>300||!answer||answer.length>5000)return s;
 const all=s.courseQA||[],previous=input.id?all.find(x=>x.id===input.id&&qaApplies(s,x,courseId)):undefined;
 const scope=previous?(previous.scope||'class'):(input.scope||'class');
 if(input.id&&!previous||scope==='course'&&!canManageSharedCourseQA(s,actor,courseId))return s;
 if(all.some(x=>x.id!==input.id&&(x.scope||'class')===scope&&qaApplies(s,x,courseId)&&normalizeCourseQAQuestion(x.question)===normalizeCourseQAQuestion(question)))return s;
 const history=previous?[{version:previous.version,question:previous.question,answer:previous.answer,tags:previous.tags,enabled:previous.enabled,updatedAt:previous.updatedAt,updatedBy:previous.updatedBy},...previous.history]:[];
 const record:CourseQA={id:previous?.id||randomId(),courseId:previous?.courseId??courseId,scope,courseGroupId:previous?previous.courseGroupId:scope==='course'?s.courses.find(c=>c.id===courseId)?.courseGroupId:undefined,question,answer,tags,enabled:input.enabled,updatedAt:new Date().toISOString(),updatedBy:actor.id,version:(previous?.version||0)+1,history};
 return audit({...s,courseQA:previous?all.map(x=>x.id===record.id?record:x):[record,...all]},actor,(previous?'更新':'新增')+'课程问答 '+courseId)
}
import {chatQAReferenced} from './chat-references.ts';
export function courseQAReferenced(s:Store,u:User,courseId:number,id:string):boolean{
 const actor=activeUser(s,u.id);
 if(actor?.role!=='教师端'||!courseIds(s,actor).includes(courseId))return false;
 if(!(s.courseQA||[]).some(x=>x.id===id&&qaApplies(s,x,courseId)))return false;
 return chatQAReferenced(s,id)||Object.values(s.personal).some(p=>(p.courseChats||[]).some(c=>c.qaRef?.id===id||c.aiSources?.some(r=>r.kind==='qa'&&r.id===id))||Object.values(p.agentChats||{}).flat().some(c=>c.qaRef?.id===id));
}
export function removeCourseQA(s:Store,u:User,courseId:number,id:string):Store{
 const actor=activeUser(s,u.id);
 if(actor?.role!=='教师端'||!courseIds(s,actor).includes(courseId))return s;
 const all=s.courseQA||[],record=all.find(x=>x.id===id&&qaApplies(s,x,courseId));
 if(!record||record.scope==='course'&&!canManageSharedCourseQA(s,actor,courseId)||courseQAReferenced(s,actor,courseId,id))return s;
 return audit({...s,courseQA:all.filter(x=>x.id!==id)},actor,'删除课程问答 '+courseId)
}

export type StudyIntervention={id:string;courseId:number;studentId:string;teacherId:string;kind:'复习资料'|'定向答疑';message:string;material?:string;parentId?:string;createdAt:string;completedAt?:string;feedback?:string};
export function studyInterventionsFor(s:Store,u:User):StudyIntervention[]{
 const actor=activeUser(s,u.id);if(!actor||!['学生端','教师端'].includes(actor.role))return [];
 const allowed=new Set(courseIds(s,actor));
 return (s.studyInterventions||[]).filter(x=>allowed.has(x.courseId)&&(actor.role==='学生端'?x.studentId===actor.id:s.classes.some(c=>c.id===s.courses.find(k=>k.id===x.courseId)?.classId&&c.studentIds.includes(x.studentId))));
}
export function studyInterventionStudentIds(s:Store,u:User,courseId:number){
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===courseId);
 if(actor?.role!=='教师端'||!course||!isLinkedStudyCourse(course)||!courseIds(s,actor).includes(courseId))return [];
 return activeClassStudentIds(s,course.classId);
}
export function sendStudyIntervention(s:Store,u:User,input:{courseId:number;studentId:string;kind:StudyIntervention['kind'];message:string;material?:string;parentId?:string}):Store{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===input.courseId);
 const message=input.message.trim();
 if(!actor||!course||!message||message.length>6000||!['复习资料','定向答疑'].includes(input.kind)||input.material&&!course.materials.includes(input.material))return s;
 const targets=studyInterventionStudentIds(s,actor,course.id).filter(id=>input.studentId==='全部'||id===input.studentId);
 if(!targets.length)return s;
 if(input.parentId&&!studyInterventionsFor(s,actor).some(t=>t.id===input.parentId&&t.courseId===course.id&&t.studentId===input.studentId&&!!t.completedAt))return s;
 if(input.parentId&&(s.studyInterventions||[]).some(t=>t.parentId===input.parentId))return s;
 const records:StudyIntervention[]=targets.map(studentId=>({id:randomId(),courseId:course.id,studentId,teacherId:actor.id,kind:input.kind,message,material:input.material||undefined,parentId:input.parentId,createdAt:new Date().toISOString()}));
 return audit({...s,studyInterventions:[...records,...(s.studyInterventions||[])]},actor,'发布教学干预 '+course.name+' / '+targets.length+'人')
}
export function completeStudyIntervention(s:Store,u:User,id:string,feedback:string):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='学生端')return s;
 const record=studyInterventionsFor(s,actor).find(x=>x.id===id&&!x.completedAt),content=feedback.trim();
 if(!record||!content||content.length>1000)return s;
 return {...s,studyInterventions:(s.studyInterventions||[]).map(x=>x.id===id?{...x,feedback:content,completedAt:new Date().toISOString()}:x)}
}

/** Local course demo: only current authorized sources and the student's own records. */
export const studyInsightPromptPrefix='请根据以下匿名汇总数据分析课程学情';
export const studyInsightPromptSeparator='\n\n匿名课程学情数据：';
export const isCurrentStudyInsightText=(text:string)=>typeof text==='string'&&text.startsWith(studyInsightPromptPrefix)&&text.includes(studyInsightPromptSeparator);
const legacyStudyInsightPrefix='请基于以下匿名汇总数据，分析本课程学情并给教师可执行的教学建议。';
export const isGeneratedStudyInsight=(text:string)=>isCurrentStudyInsightText(text.trimStart())||text.trimStart().startsWith(legacyStudyInsightPrefix)&&text.includes(studyInsightPromptSeparator);
export const studyReviewPrefix='请基于已选课程资料整理定向复习建议：';
export function isStudyReviewPlan(mode:string,question:string){
 return mode==='学情分析'&&typeof question==='string'&&question.startsWith(studyReviewPrefix);
}
export function studyInsightKindForQuestion(question:string):StudyInsightKind|undefined{
 if(typeof question!=='string'||!question.trim()||teachingQuestionTooLong('学情分析',question))return undefined;
 if(isStudyReviewPlan('学情分析',question))return undefined;
 if(isCurrentStudyInsightText(question))return 'summary';
 return isGeneratedStudyInsight(question)?undefined:'manual';
}
export function matchesTeachingUsage(m:CourseChat,t:import('./teaching-intelligence').TeachingUsage){
 const usage=m.modelUsage,time=new Date(m.time);
 return !!usage&&!!usage.model&&Number.isFinite(usage.points)&&usage.points>=0&&Number.isSafeInteger(usage.inputTokens)&&usage.inputTokens>=0&&
  Number.isSafeInteger(usage.outputTokens)&&usage.outputTokens>=0&&Number.isFinite(time.getTime())&&
  t.courseId===m.courseId&&t.time===time.toISOString()&&t.model===usage.model&&t.points===usage.points&&t.inputTokens===usage.inputTokens&&t.outputTokens===usage.outputTokens;
}
function verifiedStudyInsightReadback(s:Store,actor:User,courseId:number,m:CourseChat){
 const result=m.teachingResult,kind=studyInsightKindForQuestion(m.q);
 if(actor.role!=='教师端'||m.mode!=='学情分析'||!kind||!Array.isArray(m.sources)||m.sources.length||
  Object.keys(m.sourceVersions||{}).length||m.documentRef||m.qaRef||m.qaRequest||m.aiSources?.length||m.aiCitationKeys?.length||
  !result||typeof result.answer!=='string'||!result.answer.trim()||result.answer!==m.a||!Array.isArray(result.citations)||result.citations.length)return false;
 // Only the previously supported automatic summaries can use a pre-ID receipt.
 const legacy=m.teachingRequestId===undefined&&m.studyInsightKind===undefined&&kind==='summary';
 return (s.teachingUsage||[]).some(t=>!!t.id&&t.userId===actor.id&&t.courseId===courseId&&
  (legacy?t.mode===undefined&&t.studyInsightKind===undefined:
   t.id===m.teachingRequestId&&t.mode==='学情分析'&&t.studyInsightKind===kind&&m.studyInsightKind===kind)&&matchesTeachingUsage(m,t));
}
export function visibleCourseChats(s:Store,user:User,courseId:number,options?:{includeStudyInsight?:boolean}):CourseChat[]{
 const actor=activeUser(s,user.id);if(!actor||!['学生端','教师端'].includes(actor.role)||!courseIds(s,actor).includes(courseId))return [];
 const course=s.courses.find(c=>c.id===courseId);if(!course)return [];
 let courseWorks:Map<number,Work>|undefined;
 return (s.personal[actor.id]?.courseChats||[]).filter(m=>{
  if(m.courseId!==courseId)return false;
  if(!Array.isArray(m.sources))return false;
  if(s.school&&m.schoolDiscussionId&&m.mode!=='作业辅导')return true;
  const fromMaterials=m.sources.length>0&&m.sources.every(name=>course.materials.includes(name)&&(!m.sourceVersions?.[name]||course.materialAssets?.[name]?.id===m.sourceVersions[name]))&&(!m.documentRef||course.materialAssets?.[m.documentRef.material]?.id===m.documentRef.assetId);
  if(m.mode==='学情分析'||m.studyInsightKind!==undefined){
   if(!options?.includeStudyInsight||actor.role!=='教师端')return false;
   if(!isStudyReviewPlan(m.mode,m.q))return verifiedStudyInsightReadback(s,actor,courseId,m);
   return fromMaterials&&m.sources.every(name=>!!m.sourceVersions?.[name])&&!!m.teachingRequestId&&
    !m.studyInsightKind&&!m.studyInsightTarget&&!m.qaRequest&&!m.qaRef&&!!m.a&&m.teachingResult?.answer===m.a&&
    (s.teachingUsage||[]).some(t=>t.id===m.teachingRequestId&&t.userId===actor.id&&t.mode===m.mode&&t.studyInsightKind===undefined&&matchesTeachingUsage(m,t));
  }
  if(m.mode==='作业辅导'&&m.homeworkWorkId!==undefined){
   courseWorks??=new Map(scopedState(s,actor).works.filter(w=>w.courseId===courseId).map(w=>[w.id,w]));
   const work=courseWorks.get(m.homeworkWorkId);
   return !!work&&(fromMaterials||actor.role==='学生端'&&!m.sources.length)&&['待提交','待批阅','待发布','已发布'].includes(work.status)&&
    (m.homeworkItemId===undefined||assignmentItems(work).some(item=>item.id===m.homeworkItemId));
  }
  return fromMaterials;
 });
}
export function visibleCourseSummaryTasks(s:Store,user:User):CourseSummaryTask[]{const actor=activeUser(s,user.id);if(!actor||!['学生端','教师端'].includes(actor.role))return [];return (s.personal[actor.id]?.courseSummaryTasks||[]).filter(t=>{const turns=visibleCourseChats(s,actor,t.courseId);return t.turnIds.length>0&&t.turnIds.every(id=>turns.some(m=>m.time===id))})}
export function courseSummaryAutoSaveEnabled(s:Store,user:User,courseId:number){const actor=activeUser(s,user.id);return !!actor&&['学生端','教师端'].includes(actor.role)&&courseIds(s,actor).includes(courseId)&&!(s.personal[actor.id]?.disabledCourseSummaryIds||[]).includes(courseId)}
export function setCourseSummaryAutoSaveEnabled(s:Store,user:User,courseId:number,enabled:boolean):Store{const actor=activeUser(s,user.id);if(!actor||!['学生端','教师端'].includes(actor.role)||!courseIds(s,actor).includes(courseId))return s;const own=s.personal[actor.id]||emptyPersonal(),disabled=new Set(own.disabledCourseSummaryIds||[]);if(enabled)disabled.delete(courseId);else disabled.add(courseId);return {...s,personal:{...s.personal,[actor.id]:{...own,disabledCourseSummaryIds:[...disabled]}}}}
export function createCourseSummaryTask(courseId:number,turns:CourseChat[],time:number):CourseSummaryTask{const context=turns.slice(-5);return{id:'course-summary-'+time,courseId,turnIds:context.map(m=>m.time),sources:[...new Set(context.flatMap(m=>m.sources))],createdAt:new Date(time).toISOString(),status:'已完成',method:'本地原文摘录',content:context.map((m,i)=>(i+1)+'. '+m.q+'\n'+m.a.split('【本人课程学习记忆】')[0].slice(0,300)).join('\n\n')}}
/** Exact match to teacher-published QA. This is a local rules lookup, not a model or vector retrieval. */
export function resolvePublishedCourseQA(s:Store,user:User,courseId:number,question:string){
 const actor=activeUser(s,user.id);if(!actor||!['学生端','教师端'].includes(actor.role)||!courseIds(s,actor).includes(courseId))return undefined;
 const norm=normalizeCourseQAQuestion;
 const q=norm(question);if(!q)return undefined;
 const matches=(s.courseQA||[]).filter(row=>qaApplies(s,row,courseId)&&row.enabled&&norm(row.question)===q);
 const hit=matches.find(row=>row.scope!=='course')||matches.find(row=>row.scope==='course');
 return hit?{answer:hit.answer,qaRef:{id:hit.id,version:hit.version,question:hit.question}}:undefined;
}
export function recordCourseChat(s:Store,user:User,input:{courseId:number;q:string;mode:string;sources:string[];documentHit?:DocumentHit;preferDocument?:boolean},details:AvatarMemory[]=[]):Store{
 const actor=activeUser(s,user.id);if(!actor||!['学生端','教师端'].includes(actor.role))return s;
 const course=scopedState(s,actor).courses.find(c=>c.id===input.courseId),own=s.personal[actor.id]||emptyPersonal();
 const sources=[...new Set(input.sources)],q=input.q.trim();
 const review=actor.role==='教师端'&&input.mode==='作业辅导';
 if(contentBlocked(s,q,'对话输入')||!course||!q||teachingQuestionTooLong(review?'批阅':undefined,q)||!sources.length||sources.some(m=>!course.materials.includes(m))||!['课前预习','课堂答疑','课后复习','作业辅导','考前冲刺'].includes(input.mode))return s;
 const time=nextLedgerId(own.ledger,own.courseChats);
 const d=input.documentHit,doc=d&&sources.includes(d.material)&&course.materialAssets?.[d.material]?.id===d.assetId&&d.excerpt.trim()&&d.excerpt.length<=800?d:undefined,hit=input.preferDocument&&doc?undefined:resolvePublishedCourseQA(s,actor,course.id,q);const entry:CourseChat={courseId:course.id,q,mode:input.mode,sources,sourceVersions:Object.fromEntries(sources.flatMap(name=>course.materialAssets?.[name]?[[name,course.materialAssets[name].id]]:[])),time,qaRef:hit?.qaRef,documentRef:hit?undefined:doc,a:hit?'【课程问答库 · 教师发布】'+hit.answer:doc?'【课程资料原文 · 本地匹配】'+doc.excerpt:'【场景学习指引 · '+input.mode+'】'+(course.sceneGuidance?.[input.mode as LearningMode]?.trim()||defaultSceneGuidance[input.mode as LearningMode])+' 未找到直接相关的课程原文，请补充具体知识点。'};
 const learningMemory=recallCourseMemory(s,actor,course.id).map(m=>m.content||details.find(d=>d.id===m.id&&matchesMemoryText(m,d.content))?.content);
 if(learningMemory.some(text=>!text))return s;
 if(learningMemory.length)entry.a+='\n【本人课程学习记忆】'+learningMemory.join('；');
 if(contentBlocked(s,entry.a,'对话输出'))return s;
  const summary=courseSummaryAutoSaveEnabled(s,actor,course.id)?createCourseSummaryTask(course.id,[...visibleCourseChats(s,actor,course.id),entry],time):undefined;
  return {...s,personal:{...s.personal,[actor.id]:{...own,courseChats:[...(own.courseChats||[]),entry],...(summary?{courseSummaryTasks:[summary,...(own.courseSummaryTasks||[])]}:{})}}};
}

/** Publish only a prepared file in an authorized course, replacing metadata atomically. */
export function publishCourseMaterial(s:Store,u:User,input:{courseId:number;original?:string;name:string;book:string;chapter:string;asset?:MaterialAsset},sharedOperation=false):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端'||!courseIds(s,actor).includes(input.courseId))return s;
 const c=s.courses.find(x=>x.id===input.courseId);if(!c)return s;const name=input.name.trim(),book=input.book.trim().slice(0,100),chapter=input.chapter.trim().slice(0,100),original=input.original;
 if(!sharedOperation&&(c.sharedMaterialNames||[]).some(n=>n===original||n===name))return s;
 if(!name||name.length>180||!fileKind(name)||!!book!==!!chapter||original&&!c.materials.includes(original)||c.materials.includes(name)&&name!==original)return s;
 if(original&&name!==original&&materialReferenceCount(s,c.id,original)>0)return s;
 const previous=original?c.materialAssets?.[original]:undefined,asset=input.asset||previous;if(!asset||asset.kind!==fileKind(name)||input.asset?.demo&&!sharedOperation||input.asset&&(!input.asset.id||!input.asset.demo&&input.asset.size<=0||input.asset.size>25*1024*1024))return s;
 const materials=original?c.materials.map(n=>n===original?name:n):[...c.materials,name];
 const outline=cleanMaterialOutline(c.materials,c.materialOutline),assets=cleanMaterialAssets(c.materials,c.materialAssets);
 if(original){delete outline[original];delete assets[original]}if(book&&chapter)Object.defineProperty(outline,name,{value:{book,chapter},enumerable:true,configurable:true,writable:true});
 Object.defineProperty(assets,name,{value:asset,enumerable:true,configurable:true,writable:true});
 const archive=original&&previous&&previous.id!==asset.id?archiveReferencedMaterial(s,c,original):s.courseMaterialArchive;
 return audit({...s,courseMaterialArchive:archive,courses:s.courses.map(x=>x.id===c.id?{...x,materials,materialOutline:cleanMaterialOutline(materials,outline),materialAssets:cleanMaterialAssets(materials,assets)}:x)},actor,'发布课程资料 '+c.id+' / '+name);
}
export function removeCourseMaterial(s:Store,u:User,courseId:number,name:string,sharedOperation=false):Store{
 const actor=activeUser(s,u.id);if(actor?.role!=='教师端'||!courseIds(s,actor).includes(courseId))return s;const c=s.courses.find(x=>x.id===courseId);if(!c?.materials.includes(name)||!sharedOperation&&c.sharedMaterialNames?.includes(name))return s;const materials=c.materials.filter(m=>m!==name);
 return audit({...s,courseMaterialArchive:archiveReferencedMaterial(s,c,name),courses:s.courses.map(x=>x.id===courseId?{...x,materials,materialOutline:cleanMaterialOutline(materials,x.materialOutline),materialAssets:cleanMaterialAssets(materials,x.materialAssets)}:x)},actor,'删除课程资料 '+courseId+' / '+name);
}

/** Resolve the class copies of a file by its stored asset, within its course group. */
export function materialSharingClassIds(s:Store,courseId:number,name:string):string[]{
 const course=s.courses.find(c=>c.id===courseId);if(!course?.materials.includes(name))return [];
 const asset=course.materialAssets?.[name];
 if(!course.courseGroupId||!course.sharedMaterialNames?.includes(name)||!asset)return [course.classId];
 return s.courses.filter(c=>c.courseGroupId===course.courseGroupId&&!c.teachingCancellation&&c.sharedMaterialNames?.includes(name)&&c.materialAssets?.[name]?.id===asset.id).map(c=>c.classId);
}
export function saveCourseMaterialForClasses(s:Store,u:User,input:{courseId:number;classIds:string[];original?:string;name:string;book:string;chapter:string;asset?:MaterialAsset}):Store{
 const actor=activeUser(s,u.id),source=s.courses.find(c=>c.id===input.courseId),ids=[...new Set(input.classIds)];
 if(actor?.role!=='教师端'||!source||!ids.length||ids.length!==input.classIds.length||!courseIds(s,actor).includes(source.id))return s;
 const candidates=source.courseGroupId?s.courses.filter(c=>c.courseGroupId===source.courseGroupId&&!c.teachingCancellation):[source];
 const targets=ids.map(id=>candidates.find(c=>c.classId===id));
 const oldIds=input.original?materialSharingClassIds(s,source.id,input.original):[];
 const previous=candidates.filter(c=>oldIds.includes(c.classId));
 if(targets.some(c=>!c||!courseIds(s,actor).includes(c.id))||previous.some(c=>!courseIds(s,actor).includes(c.id))||input.original&&!oldIds.length)return s;
 const asset=input.asset||(input.original?source.materialAssets?.[input.original]:undefined);if(!asset)return s;
 const name=input.name.trim();
 if(targets.some(c=>c!.materials.includes(name)&&!(input.original===name&&oldIds.includes(c!.classId))))return s;
 let next=s;
 for(const c of previous.filter(c=>!ids.includes(c.classId))){const updated=removeCourseMaterial(next,actor,c.id,input.original!,true);if(updated===next)return s;next=updated}
 for(const c of targets as Course[]){const exists=!!input.original&&oldIds.includes(c.classId);const updated=publishCourseMaterial(next,actor,{courseId:c.id,original:exists?input.original:undefined,name,book:input.book,chapter:input.chapter,asset:input.asset||(!exists?asset:undefined)},true);if(updated===next)return s;next=updated}
 const affected=new Set([...previous.map(c=>c.id),...(targets as Course[]).map(c=>c.id)]);
 return {...next,courses:next.courses.map(c=>affected.has(c.id)?{...c,sharedMaterialNames:[...(c.sharedMaterialNames||[]).filter(n=>n!==input.original&&n!==name),...(ids.includes(c.classId)&&ids.length>1?[name]:[])]}:c)};
}
export function removeCourseMaterialFromClasses(s:Store,u:User,courseId:number,name:string):Store{
 const actor=activeUser(s,u.id),source=s.courses.find(c=>c.id===courseId),ids=materialSharingClassIds(s,courseId,name);
 if(actor?.role!=='教师端'||!source||!ids.length)return s;
 const courses=s.courses.filter(c=>ids.includes(c.classId)&&(source.courseGroupId?c.courseGroupId===source.courseGroupId:c.id===source.id)&&c.materials.includes(name));
 if(courses.some(c=>!courseIds(s,actor).includes(c.id)))return s;
 let next=s;for(const c of courses){const updated=removeCourseMaterial(next,actor,c.id,name,true);if(updated===next)return s;next=updated}
 const affected=new Set(courses.map(c=>c.id));return {...next,courses:next.courses.map(c=>affected.has(c.id)?{...c,sharedMaterialNames:(c.sharedMaterialNames||[]).filter(n=>n!==name)}:c)};
}
export const organizationStatus=(o:Org)=>o.status||'启用';
export function organizationParent(s:Store,o:Org){return o.id==='O00'?undefined:o.parentId|| (s.orgs.some(x=>x.id==='O00')?'O00':undefined)}
export function organizationDescendants(s:Store,id:string):Set<string>{
 const seen=new Set<string>([id]),queue=[id],children=new Map<string, string[]>();
 const hasRoot=s.orgs.some(o=>o.id==='O00');
 for(const o of s.orgs){const parent=o.id==='O00'?undefined:o.parentId||(hasRoot?'O00':undefined);if(parent){const list=children.get(parent)||[];list.push(o.id);children.set(parent,list)}}
 for(let i=0;i<queue.length;i++)for(const child of children.get(queue[i])||[])if(!seen.has(child)){seen.add(child);queue.push(child)}
 seen.delete(id);return seen;
}
export function organizationReferenceIssue(s:Store,id:string,disable=false):string|undefined{
 const o=s.orgs.find(x=>x.id===id);if(!o)return '组织不存在。';
 if(id==='O00')return '学校根组织不可停用或删除。';
 if(s.users.some(u=>u.orgId===id))return '组织仍关联用户，请先调整用户所属组织。';
 if(s.classes.some(c=>c.orgId===id))return '组织仍关联班级，请先调整班级所属组织。';
 if(s.orgs.some(x=>organizationParent(s,x)===id&&(!disable||organizationStatus(x)==='启用')))return disable?'仍有启用的下级组织，请先处理下级组织。':'仍有下级组织，请先迁移或删除下级组织。';
}
export function saveOrganization(s:Store,actor:User,input:Org):Store{
 const current=activeUser(s,actor.id),old=s.orgs.find(o=>o.id===input.id),name=input.name.trim();
 const parent=input.id==='O00'?undefined:input.parentId|| (old?organizationParent(s,old):'O00');
 if(!current||!isFull(current)||!name||name.length>80||!old&&!/^O-[A-Z0-9-]{8,40}$/.test(input.id))return s;
 if(input.id!=='O00'&&(!parent||parent===input.id||organizationDescendants(s,input.id).has(parent)||!s.orgs.some(o=>o.id===parent&&(organizationStatus(o)==='启用'||old&&organizationStatus(old)==='停用'&&organizationParent(s,old)===parent))))return s;
 if(s.orgs.some(o=>o.id!==input.id&&o.name.trim()===name))return s;
 const item:Org={id:input.id,name,...(parent?{parentId:parent}:{}),status:old?organizationStatus(old):'启用'};
 if(old&&old.name===name&&organizationParent(s,old)===parent)return s;
 return audit({...s,orgs:old?s.orgs.map(o=>o.id===input.id?item:o):[...s.orgs,item]},current,(old?'修改':'新增')+'组织 '+name);
}
export function setOrganizationStatus(s:Store,actor:User,id:string,status:'启用'|'停用'):Store{
 const current=activeUser(s,actor.id),o=s.orgs.find(x=>x.id===id);
 if(!current||!isFull(current)||!o||id==='O00'||organizationStatus(o)===status||status==='停用'&&organizationReferenceIssue(s,id,true))return s;
 const parent=organizationParent(s,o);if(status==='启用'&&parent&&!s.orgs.some(x=>x.id===parent&&organizationStatus(x)==='启用'))return s;
 return audit({...s,orgs:s.orgs.map(x=>x.id===id?{...x,status}:x)},current,status+'组织 '+o.name);
}
export function removeOrganization(s:Store,actor:User,id:string):Store{
 const current=activeUser(s,actor.id),o=s.orgs.find(x=>x.id===id);
 if(!current||!isFull(current)||!o||organizationReferenceIssue(s,id))return s;
 return audit({...s,orgs:s.orgs.filter(x=>x.id!==id)},current,'删除组织 '+o.name+' · '+id);
}
