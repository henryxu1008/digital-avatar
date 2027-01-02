import {classroomPromptPrefix as classroomPromptGenerationPrefix} from '../shared/teaching-format.mjs';
import type {TeachingQASeed} from './course-qa';
import {loadNoteBody,useNoteBody} from './note-reader';
import {ArtifactReadStatus} from './studio-run-history';
import {useSchoolRooms} from './school-conversations';
import {exactReply,saveFreeMemory,saveFreeKnowledge} from './student-free-conversation-school';
import {KnowledgeGraphButton} from './knowledge-graph-button';
import {ModelTestResponse} from './model-test-response';
import {teachingQuestionLimit,teachingQuestionTooLong} from '../shared/teaching-limits.mjs';
import {courseDisplayLabel} from './course-display';
import {commitTeachingTurn,isTeachingTurnCommitted} from './teaching-intelligence';
import {saveSchoolQuizDrafts} from './school-teacher-quiz-drafts';
import {forgetCourseTurn,stopCourseObservation} from './school-course-pending';
import {SchoolTeacherReceipts} from './school-teacher-receipts';
import {readTeacherReceipt,readTeacherTasks} from './school-teacher-tasks';
import {courseAIConfig} from './course-ai-gateway';
import type {TeacherTask} from '../shared/teacher-tasks';
import {teacherQAPrompt} from '../shared/teacher-qa-draft.ts';
import {creditsChanged} from './account-credits-client';
import {publishReviewedQA,saveSchoolQARequest,qaDraftId,verifyQAQueue} from './school-qa-requests';
import {errorMessage as qaErrorMessage} from './remote-teaching/client';
import {CourseQARequestPanel} from './course-qa-request-ui';
import {teacherCourseQARequests} from './course-qa-requests';
import {handleCourseQARequests} from './course-qa-requests';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent,type TextareaHTMLAttributes} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Course,CourseChat,Store,User,Work} from './identity';
import {studyReviewPrefix,isStudyReviewPlan,studyInterventionStudentIds,recordCourseChat,resolvePublishedCourseQA,visibleCourseChats,scopedState,courseIds,sendStudyIntervention,canManageSharedCourseQA,normalizeCourseQAQuestion,saveCourseQA,teacherCourseQA} from './identity';
import {useStudyDay} from './use-study-day';
import {searchCourseFiles} from './course-assistant-retrieval';
import type {DocumentHit} from './course-file-meta';
import {materialSections} from './course-materials';
import {CourseDocumentPreview} from './course-document-ui';
import {notesFor,noteSourceAllowed,saveLearningNote,removeLearningNote,learningNoteScene,isClassroomPromptShortcut} from './learning-notes';
import {avatarMemoryEnabled,setAvatarMemoryEnabled,saveMemory,sensitiveMemory} from './avatar-memory';
import type {StudentPrepPrompt} from './learning-notes';
import {artifactsFor,saveTeachingArtifact} from './learning-artifacts';
import {knowledgeFor,knowledgeAvatarIds,addKnowledgeEntry,knowledgeRefreshSource,refreshKnowledgeEntry} from './personal-knowledge';
import {avatarBlocked} from './avatar-moderation';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {commitCourseImageTurn,teachingImageTopicMatches,teachingScenes,type ContextLimits,isTeachingCoverageQuestion,teachingMessages,teachingQuote} from './teaching-intelligence';
import {useTeachingRecovery} from './use-teaching-recovery';
import type {TeachingRequest,PendingTeachingRequest} from './teaching-turn-recovery';
import {sanitizeCoverageReview,isStudentPromptRequest,teachingIntent} from '../shared/teaching-format.mjs';
import type {TeachingPrompt,PrepDraftContext,TeachingContinuationContext,TeachingCoverageScope,TeachingQuiz,TeachingResult} from './teaching-intelligence';
import {isCalculationAnswer} from '../shared/question-types';
import {teacherQuestions,saveQuestion,sharedQuizMaterials} from './course-quiz';
import {assignmentReviewItems,assignmentReviewSystem,localAssignmentReviewSelection,parseLocalAssignmentAdvice} from '../shared/assignment-review.mjs';
import {maskTeachingText,redaction} from '../shared/review-input';
import {gradeAssignmentItems,type ItemGrade} from './assignment-items';
import {quizTypes,quizType} from './course-quiz';
import type {QuizInput,QuizType} from './course-quiz';
import {resolveModelRoute} from './model-routing';
import {modelConnection} from './model-connection';
import {modelPointRates} from './model-point-pricing';
import {GeneralConversationPane} from './general-conversation-pane';
import {generalChats} from './general-conversation';
import {useChatWindow,checkChatRevision} from './chat-history';
import {useReplyReadAloud} from './reply-read-aloud';
import {submitTeacherStudio,type TeacherStudioKind} from './school-teacher-studio';
import type {StudioRecord} from '../shared/studio-batch.mjs';
import {SchoolTeacherStudioTurns} from './school-teacher-studio-output';

import {StudioArtifactView,StudioWorkbench,studioIconGlyph} from './studio-workbench';
import {PublishedLearningNoteView} from './published-learning-note-view';
import {saveSchoolConversationNote} from './school-conversation-note';
import type {StudioKind,StudioOutput} from './studio-tasks';

import {spendablePoints} from './wallet-allocation';
import {persistEditorStore,persistResourceEdit,flushLearningWrites,currentProject} from './local-persistence';
import {source as projectSource} from './account-records';
import {contentBlocked} from './content-safety';
import {copyChatAttachment,removeChatAttachment} from './chat-attachments';
import {AttachmentView} from './chat-attachments';
import type {ChatAttachment} from './chat-attachments';
import {ChatImageGeneration} from './chat-image-generation';
import {marketMediaIntent,marketMediaInput} from './market-media';
import {requestTeachingAI} from './teaching-ai-client';
import {isGeneratedStudyInsight,StudyInsightDraftStaleError,studyInsightDraftCurrent,teacherAIStudyInsightPrompt,validStudyInsightDraft} from './teacher-ai-study-insight';
import type {StudyInsightDraft} from './teacher-ai-study-insight';
import {translate} from './i18n';
import type {ClassStudyDays} from './class-study-analysis';
import {teacherAIStudyInsightMultiScopePrompt} from './teacher-ai-study-insight';
import {markdownToEditableHtml,editableHtmlToMarkdown} from './editable-markdown';
import {Eye,FileText} from 'lucide-react';
import './teacher-teaching-workspace.css';
import './studio-dialog.css';

type Props={initialFreeAvatarId?:number;initialFreeConversationKey?:number;initialTeacherStudioId?:string;commitGraph:(next:Store)=>void;leaveGuard?:import('./use-management-leave-guard').ManagementLeaveGuard;store:Store;user:User;course:Course;initialStudyInsightDays?:ClassStudyDays;courses:Course[];onCourse:(id:number)=>void;saveStore:(next:Store)=>boolean;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;onTool:(page:string,id:number)=>void;onNote:(id:string)=>void;onQA:(id:string,version:number)=>void;onCreateQA:(draft:TeachingQASeed)=>void;onCreateQuiz:(draft:{question:string;material:string;explanation:string;point?:string;options?:string[];correct?:number})=>void};
const modes=['备课','出题','答疑','批阅','学情分析'] as const;
const isStudentLearningGuide=(value:string)=>/生成学生学习资料|生成学生自学讲解/.test(value);
const isCoverageReviewOnly=(value:string)=>isTeachingCoverageQuestion(value)&&!isStudentLearningGuide(value);
const scene:Record<typeof modes[number],string>={备课:'课前预习',出题:'考前冲刺',答疑:'课堂答疑',批阅:'作业辅导',学情分析:'学情分析'};
const guidance:Record<typeof modes[number],string>={备课:'先检查已选资料覆盖了什么、还缺什么；可补充通用教学建议，并单独标出待教师核实内容。',出题:'出题建议：围绕原文确定知识点，在测验配置中填写选项和解析。',答疑:'答疑建议：核对原文和课程问答后，再向学生解释。',批阅:'批阅建议：结合原文核对关键得分点，在作业页面复核并发布成绩。',学情分析:'学情分析依据匿名汇总数据生成，请结合教学实际复核。'};
const modeGuides:Record<typeof modes[number],{title:string;prompts:string[]}>={
 备课:{title:'备课指令',prompts:['检查已选资料对教学目标、重点难点、案例、练习和预习任务的覆盖情况，指出已覆盖与待补充内容；只做核查，不自动补齐。','根据上一条核查报告，补齐缺失的案例、练习和预习任务；课程事实以已选资料为准，资料未支持的内容标明“AI拓展”或“待核实”，并返回完善后的完整资料正文。','生成学生自学讲解：根据上一条已完善的资料，整理成一份可直接引导学生自主预习的文档，包含学习目标、核心概念讲解、案例、易错点、预习任务和自测题；课程事实以资料为准，不确定内容标明“待核实”。']},
 出题:{title:'出题指令',prompts:['先围绕已选资料的核心知识点出题并附答案、解析和出处；资料没讲清但与核心内容直接相关时，可用可靠知识补充出题，并标明“AI补充（资料未覆盖）”。说明资料缺口，题目供教师审核，不自动发布。','围绕资料生成简答、论述、案例分析或材料分析题，材料分析题包含材料和多个小问，并附参考答案与分项评分要点。优先考查资料内容；确需补充的知识要标明“AI补充（资料未覆盖）”，不要扩展到无关内容。','按基础、进阶、挑战三个层次设计混合题型题目，附答案、解析和资料依据。资料不足时可围绕核心知识用可靠知识补充，并标明“AI补充（资料未覆盖）”，供教师重点审核。']},
 答疑:{title:'AI教学指令',prompts:['设计学生课堂答疑问题：根据本轮课程资料生成 3 条学生能看懂的问题，分别检查概念理解、难点辨析和实际应用。','设计学生课堂答疑问题：围绕本章最容易混淆的知识点，生成 3 条由浅入深、适合全班讨论的问题。','设计学生课堂答疑问题：结合本轮课程资料生成 3 条案例讨论问题，引导学生解释原因并联系现实；没有资料案例时标明“假设情境”。']},
 批阅:{title:'批阅指令',prompts:['按评分标准分析匿名作答，列出得分依据、遗漏点和分项改进建议。评分标准：【粘贴】作答：【粘贴匿名答案】。','检查匿名作答是否覆盖课程关键概念，逐条说明依据并给出修改方向。作答：【粘贴匿名答案】。','对照评分要求写一段可执行的学习反馈，先不生成最终成绩。评分要求：【粘贴】作答：【粘贴匿名答案】。']},
 学情分析:{title:'学情分析',prompts:[]}
};
const classroomPromptGenerationInstruction=classroomPromptGenerationPrefix+'结合已选课程资料，生成三条学生能看懂的课堂答疑问题：了解本章、攻克难点、检查掌握。每条附一句教师参考答案。';
const prepContextLimits={maxChars:7500,maxHits:12,excerptChars:800,maxPerSection:4};
type PrepStage='review'|'supplement'|'guide';
type PrepReference={id:string;modelId:number;revision:number;digest:string;phase:'review'|'lesson'};
type SchoolPrepSelection={prepStage:PrepStage;prepRef?:PrepReference;scope:string};
type PrepTaskRow=TeacherTask&{prepStage?:PrepStage};
const teacherStudioKinds=['记忆闪卡','思维导图','课件PPT','知识信息图'] as const satisfies readonly StudioKind[];
const teacherStudioDescriptions:Record<(typeof teacherStudioKinds)[number],string>={'记忆闪卡':'重点概念与问答卡片','思维导图':'梳理知识层级与关联','课件PPT':'生成课堂讲授幻灯片','知识信息图':'用图文结构呈现知识'};
const studioOutputText=(output:StudioOutput)=>output.cards.map((card,index)=>`${index+1}. ${card.heading}\n${card.text}\n来源：${card.source} · ${card.label}`).join('\n\n');
type QuizGenerationScope='教材重点'|'教材与实际应用'|'综合拓展';
type QuizGenerationDifficulty='基础'|'进阶'|'挑战';
type QuizBatchConfig={batchId:string;count:number;difficulty:QuizGenerationDifficulty;scope:QuizGenerationScope;extra:string;optionCount:number;subQuestionCount:number;calculationSteps:boolean};
type QuizBatchProgress={total:number;done:number;activeType?:QuizType;running:boolean;failedTypes:QuizType[];returnedByType:Partial<Record<QuizType,number>>;config:QuizBatchConfig;scope:string;attemptByType:Partial<Record<QuizType,number>>};
function isNaturalQuizRequest(value:string){
 const text=value.trim();
 if(!text)return false;
 const hasQuizTarget=/(?:出题|题目|题型|小题|习题|练习|测验|小测|随堂测|讨论题|试卷|考试|考题|考查|测试|自测|题库|单选|多选|判断|填空|简答|论述|案例分析|材料分析|排序|连线|计算题|(?:[一二三四五六七八九十几\d]+\s*道|\d+\s*题))/.test(text);
 const hasGenerationIntent=/(?:请|帮我|给我|生成|设计|编写|写|做|出|来一份|准备|安排|增加|添加|改成|修改|调整|考一下|测一下|检验|评估|看看.*(?:会不会|是否|能否)|我想要|我需要|希望|能不能|可以|能否)/.test(text);
 return hasQuizTarget&&hasGenerationIntent;
}
const quizTypeRequirements:Record<QuizType,string>={
  '单选题':'只有 1 个正确答案。解析必须逐项说明所有选项：按“A项：……；B项：……；C项：……；D项：……”逐项解释为什么正确或错误，不能只解释正确答案、不能漏项。',
  '多选题':'至少 2 个正确答案，并明确标出所有正确项。解析必须逐项说明所有选项：按“A项：……；B项：……；C项：……；D项：……”逐项解释为什么正确或错误，不能只解释正确答案、不能漏项。',
 '判断题':'陈述清楚且只有一个判断，给出正确判断和简短理由。',
  '填空题':'题干用“______”明确标出每个空；标准答案必须逐空给出。answer 可用换行按空逐项列出，或 blankAnswers 用二维数组列出每空可接受答案；不得留空、不得只给整段答案。',
 '简答题':'给出简洁、可核对的参考答案和关键得分点。',
 '论述题':'给出结构完整、可供教师参考的示范答案，并列出作答要点和分项评分标准；允许学生合理表达差异。示范答案与评分标准分别放入 answer 和 explanation。',
  '案例分析题':'给出贴近实际的完整情境和编号小问。answer 必须按“第1问：……；第2问：……”逐问作答，explanation 按小问列出对应评分点，不得只给整体总结。',
 '排序题':'给出 4 至 6 个可排序项目；options 必须按唯一正确顺序排列。若提供 correctAnswers，必须是完整的 0 起始索引序列，不要使用 1 起始编号或答案文本代替索引。',
 '连线题':'给出至少 3 组左右匹配项。matchingLeft 与 matchingRight 分别列出左右项目，correctAnswers 按左侧项目顺序给出每项对应的右侧索引（从 0 开始），数量必须与左侧项目一致且每个右侧项目只匹配一次。',
 '计算题':'给出必要数据、计算目标、公式或步骤及数值答案；检查单位和结果。',
 '材料分析题':'提供自足的短材料，并将小问明确编号为“第1问、第2问……”；answer 必须逐问作答并使用相同编号，explanation 必须逐问列出对应评分标准，不得只给整体总结或遗漏任何小问。'
};
function composeQuizGenerationPrompt(types:QuizType[],config:QuizBatchConfig){
 const scopeText:Record<QuizGenerationScope,string>={
  '教材重点':'优先考查已选教材中的核心概念、重点和易错点。',
  '教材与实际应用':'以教材知识为基础，结合真实工作、组织或生活情境；教材未直接覆盖的内容，在解析开头标注“AI补充（资料未覆盖）”并简要说明参考依据，不要伪称来自教材。',
  '综合拓展':'在保证课程相关的前提下，可结合可靠的教材外知识、案例和综合应用；教材未覆盖的内容，在解析开头标注“AI补充（资料未覆盖）”并简要说明参考依据。'
 };
 const selected:QuizType[]=types.length?types:['单选题'],specific=[...(['单选题','多选题'].some(type=>selected.includes(type as QuizType))?[`单选/多选题各提供 ${config.optionCount} 个选项。`]:[]),...(['案例分析题','材料分析题'].some(type=>selected.includes(type as QuizType))?[`案例分析/材料分析题各设置 ${config.subQuestionCount} 个小问。`]:[]),...(selected.includes('计算题')?[config.calculationSteps?'计算题必须给出计算步骤、单位和数值结果。':'计算题给出数值结果和简短依据。']:[])].join(' ');
   return `请为当前课程生成题目。每种已选题型各出 ${config.count} 道，共 ${selected.length*config.count} 道。\n题型及要求：\n${selected.map(type=>`- ${type}：${type==='单选题'||type==='多选题'?`设置 ${config.optionCount} 个选项；`:''}${type==='案例分析题'||type==='材料分析题'?`设置 ${config.subQuestionCount} 个小问；`:''}${quizTypeRequirements[type]}`).join('\n')}\n难度：${config.difficulty}。\n出题范围：${scopeText[config.scope]}\n${specific}\n所有题目都要有明确考查点、完整题干、标准答案和简洁解析；主观题另附评分要点。单选题和多选题解析必须逐项解释 A、B、C… 的全部选项，明确说明正确选项为何成立、错误选项错在哪里；不得只分析 A 项或只解释正确答案。优先使用实际检索到的课程资料作为依据；使用教材外知识时如实标注“AI补充（资料未覆盖）”并说明参考依据，不编造教材出处。案例应具体可信，计算应可复核。题目供教师审核，不自动发布。${config.extra.trim()?`\n教师补充要求：${config.extra.trim()}`:''}`;
}
const defaultClassroomPrompts:StudentPrepPrompt[]=[
 {label:'了解本章',prompt:'本章核心是公共部门与资源配置，你能概括公共经济学主要研究什么问题吗？'},
 {label:'弄懂难点',prompt:'公共物品的“非竞争性”和“非排他性”分别指什么？能否结合生活实例说明？'},
 {label:'检查掌握',prompt:'市场何时难以有效配置资源？外部性如何导致社会成本与私人成本不同？'}
];
function classroomPromptParts(value:string,index:number):StudentPrepPrompt{
 const separator=value.indexOf('|||');
 if(separator>=0)return {label:value.slice(0,separator).trim(),prompt:value.slice(separator+3).trim()};
 const legacy=value.match(/^(.{2,20}?)\s+(.+)$/);
 if(legacy)return {label:legacy[1].trim(),prompt:legacy[2].trim()};
 return {label:defaultClassroomPrompts[index]?.label||`问题${index+1}`,prompt:value.trim()};
}
function parseGeneratedClassroomPrompts(value:string):StudentPrepPrompt[]{
 return value.split(/\r?\n/).map(line=>line.trim().replace(/^[-*+\d.、)）\s]+/,'' )).filter(Boolean).map(line=>{
  const delimiter=line.indexOf('|||');
  if(delimiter>=0)return {label:line.slice(0,delimiter).replace(/^\*\*|\*\*$/g,'').trim(),prompt:line.slice(delimiter+3).trim()};
  const legacy=line.match(/^(.{2,20}?)[：:]\s*(.+)$/);
  return legacy?{label:legacy[1].replace(/^\*\*|\*\*$/g,'').trim(),prompt:legacy[2].trim()}:{label:'',prompt:''};
 }).filter(item=>!!item.label&&!!item.prompt).slice(0,3);
}
function splitClassroomPromptAnswer(prompt:string,answer=''):{prompt:string;answer:string}{
 const enclosed=prompt.match(/\s*[（(【]\s*(?:教师)?参考答案\s*[:：]?\s*([\s\S]*?)\s*[）)】]\s*$/);
 if(enclosed)return {prompt:prompt.slice(0,enclosed.index).trim(),answer:answer.trim()||enclosed[1].trim()};
 const trailing=prompt.match(/\s*(?:教师)?参考答案\s*[:：]\s*([\s\S]+)$/);
 if(trailing)return {prompt:prompt.slice(0,trailing.index).trim(),answer:answer.trim()||trailing[1].trim()};
 return {prompt:prompt.trim(),answer:answer.trim()};
}
type ClassroomPromptDetails=StudentPrepPrompt&{answer?:string};
function classroomPromptsForReply(result:TeachingResult|undefined,rawAnswer:string):ClassroomPromptDetails[]{
 const structured=result?.studentPrompts?.filter(item=>item&&typeof item.label==='string'&&typeof item.prompt==='string'&&item.label.trim()&&item.prompt.trim()).slice(0,3);
 if(structured?.length===3)return structured.map(item=>({label:item.label.trim(),...splitClassroomPromptAnswer(item.prompt,item.answer)}));
 const parsed=parseGeneratedClassroomPrompts(rawAnswer);
 return (parsed.length===3?parsed:parseGeneratedClassroomPrompts(result?.answer||'')).map(item=>({label:item.label,...splitClassroomPromptAnswer(item.prompt)}));
}
function classroomPromptDetailsForReply(result:TeachingResult|undefined,rawAnswer:string){
 const structured=result?.studentPrompts?.filter(item=>item&&typeof item.label==='string'&&typeof item.prompt==='string'&&item.label.trim()&&item.prompt.trim()).slice(0,3);
 if(structured?.length===3)return structured.map(item=>({label:item.label.trim(),...splitClassroomPromptAnswer(item.prompt,typeof item.answer==='string'?item.answer:'')}));
 return classroomPromptsForReply(result,rawAnswer).map(item=>({...item,answer:item.answer||''}));
}
type QuizReviewDraft={key:string;materialText?:string;type:QuizType;point:string;question:string;options:string[];matchingLeft:string[];matchingRight:string[];blankAnswers:string[][];tolerance:number;correct:number;correctAnswers:number[];answer:string;explanation:string;material:string;selected:boolean;alreadySaved:boolean};
function normalizedQuizQuestion(value:string){return value.toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'')}
function quizQuestionSimilarity(left:string,right:string){const a=[...normalizedQuizQuestion(left)],b=[...normalizedQuizQuestion(right)];if(a.length<14||b.length<14)return 0;const pairs=(chars:string[])=>new Set(chars.slice(0,-1).map((char,index)=>char+chars[index+1])),pa=pairs(a),pb=pairs(b);let shared=0;for(const pair of pa)if(pb.has(pair))shared++;return pa.size+pb.size?2*shared/(pa.size+pb.size):0}
function quizReviewIssue(row:QuizReviewDraft,courseMaterials:string[]){
 if(row.type==='材料分析题'&&row.material&&!row.materialText?.trim())return '请核对并补充材料原文。';
 if(!row.point.trim())return '请补充考查知识点。';if(!row.question.trim())return '请补充题干。';if(!row.explanation.trim())return '请补充答案解析或评分要点。';if(row.material&&!courseMaterials.includes(row.material))return '关联资料已不可用，请重新选择。';
 if(['单选题','多选题','排序题'].includes(row.type)){const max=row.type==='排序题'?10:6;if(row.options.length<2)return '至少需要 2 个选项。';if(row.options.length>max)return `${row.type}最多 ${max} 个选项，请移除多余选项。`;if(row.options.some(option=>!option.trim()))return '请补全所有选项，或移除空选项。';if(new Set(row.options.map(option=>option.trim())).size!==row.options.length)return '选项内容重复，请修改后再保存。'}
 if(['单选题','判断题'].includes(row.type)&&(!Number.isInteger(row.correct)||row.correct<0||row.correct>=(row.type==='判断题'?2:row.options.length)))return '请核对并选择一个有效的正确答案。';
 if(row.type==='多选题'&&(!row.correctAnswers.length||row.correctAnswers.some(index=>index<0||index>=row.options.length)))return '请选择至少一个有效的正确答案。';
 if(row.type==='排序题'&&(row.correctAnswers.length!==row.options.length||new Set(row.correctAnswers).size!==row.options.length||row.correctAnswers.some(index=>index<0||index>=row.options.length)))return '请设置完整且不重复的正确顺序。';
 if(row.type==='连线题'&&(row.matchingLeft.length<2||row.matchingLeft.length!==row.matchingRight.length||row.correctAnswers.length!==row.matchingLeft.length||row.correctAnswers.some(index=>index<0||index>=row.matchingRight.length)))return '请补全左右项目，并为每项设置有效对应答案。';
 if(row.type==='填空题'&&!row.blankAnswers.length&&!row.answer.trim())return '请填写标准答案。';if(row.type==='计算题'&&!isCalculationAnswer(row.answer))return '计算题参考答案请单独填写数值，将评分要点写入解析。';if(['简答题','论述题','案例分析题','材料分析题'].includes(row.type)&&!row.answer.trim())return '请填写参考答案。';return '';
}
const iconPaths:Record<string,string>={
 book:'M4 5.5c3-1 5.5-.5 8 1.5 2.5-2 5-2.5 8-1.5v13c-3-1-5.5-.5-8 1.5-2.5-2-5-2.5-8-1.5z M12 7v13',
 chat:'M5 5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M8 11h8 M8 14h5',
 outline:'M7 3h8l4 4v14H5V3z M14 3v5h5 M8 12h8 M8 16h6',
 quiz:'M6 3h12v18H6z M9 8l1.5 1.5L14 6 M9 14h6',
 qa:'M4 5h13v10H9l-4 3v-3H4z M18 9h2v10h-4l-2 2v-3',
 check:'M5 4h14v17H5z M8 12l3 3 5-6',
 chart:'M4 20h16 M7 16v-5 M12 16V6 M17 16V9',
 target:'M12 3a9 9 0 1 0 9 9 M12 7a5 5 0 1 0 5 5 M12 12l8-8 M16 4h4v4',
};
function TeachIcon({name}:{name:keyof typeof iconPaths}){return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name]}/></svg>}
const studyInsightOnly=(m:{mode:string;sources:string[]})=>m.mode==='学情分析'&&m.sources.length===0;
function teachingAnswer(m:{mode:string;a:string;qaRef?:unknown;documentRef?:unknown;teachingResult?:unknown}){
 if(m.teachingResult)return m.a;
 const selected=modes.find(x=>scene[x]===m.mode)||'答疑';
 return m.qaRef||m.documentRef?m.a+'\n\n'+guidance[selected]:'未匹配到课程原文或已发布问答。请补充具体知识点，或检查所选资料。\n\n'+guidance[selected];
}
function coverageReviewSummary(answer:string,complete?:boolean){
 const firstLine=String(answer||'').replace(/```[\s\S]*?```/g,' ').replace(/[#*_`]/g,'').split(/\r?\n/).map(line=>line.trim()).find(line=>line&&!/^\d+[.、]/.test(line)&&!/^[-*•]/.test(line))||'';
 const firstSentence=firstLine.split(/(?<=[。！？])\s*/u)[0]?.trim()||'';
 if(firstSentence.length>=12&&firstSentence.length<=150&&!/(?:核查如下|以下缺口|覆盖情况如下)/.test(firstSentence))return firstSentence;
 return complete===false?'已完成本轮资料覆盖核查，发现待完善项。展开详情查看逐项依据和建议。':'已完成本轮资料覆盖核查，展开详情查看逐项结论和资料依据。';
}
function studyInsightNextSteps(answer:string){
 const heading=/(?:^|\n)\s*(?:#{1,6}\s*)?(?:(?:[一二三四五六七八九十]+[、.．]\s*)|(?:\d+[、.．]\s*))?(?:\*\*)?(?:你可以先做什么|接下来可以做什么|给学生的学习建议)(?:\*\*)?\s*\n?/m.exec(answer);
 if(!heading)return '我们可以一起回顾本课程的重点内容。完成复习后，把仍不理解的地方告诉老师。';
 const start=heading.index+heading[0].length,tail=answer.slice(start),next=/(?:^|\n)\s*(?:#{1,6}\s*)?(?:(?:[一二三四五六七八九十]+[、.．]\s*)|(?:\d+[、.．]\s*))?(?:\*\*)?(?:给教师的支持建议|教师支持建议|给教师的建议|教师端建议|教师可采取的措施)(?:\*\*)?\s*(?:\n|$)/m.exec(tail),body=(next?tail.slice(0,next.index):tail).trim();
 const useful=body.replace(/\*\*/g,'').split(/\r?\n/).map(line=>line.replace(/^\s*(?:[-*]|\d+[.、)])\s*/,'').trim()).filter(Boolean).map(line=>/^(?:查看待批阅内容|查看待批阅任务)\s*[:：]/.test(line)?'查看已提交作业的教师反馈；收到反馈后，根据批阅意见复习相关知识点。':line).filter(line=>!/(?:给教师|教师支持建议|教师端建议)/.test(line));
 return useful.map((line,index)=>`${index+1}. ${line}`).join('\n').slice(0,3000)||'请回顾本课程重点内容，再完成相关练习；仍有疑问时告诉老师。';
}
function studyInsightInterventionTarget(chat:CourseChat,store:Store,relatedCourses:Course[]){
 if(chat.studyInsightTarget?.type==='student')return {studentId:chat.studyInsightTarget.studentId,courseId:chat.studyInsightTarget.courseId};
 if(chat.studyInsightTarget?.type==='class')return undefined;
 const firstLine=chat.a.trim().split(/\r?\n/,1)[0].replace(/^\s*(?:#{1,6}\s*)?(?:\*\*)?/,'');
 const candidates=relatedCourses.flatMap(item=>{const classroom=store.classes.find(row=>row.id===item.classId);return (classroom?.studentIds||[]).flatMap(studentId=>{const name=store.users.find(row=>row.id===studentId&&row.role==='学生端')?.name;return name&&[name+'，',name+',',name+'：',name+':'].some(prefix=>firstLine.startsWith(prefix))?[{studentId,courseId:item.id}]:[]})});
 const unique=[...new Map(candidates.map(item=>[item.studentId,item])).values()];return unique.length===1?unique[0]:undefined;
}
export function TeacherTeachingWorkspace({initialFreeAvatarId,initialFreeConversationKey,initialTeacherStudioId,commitGraph,leaveGuard,store,user,course,initialStudyInsightDays,courses,onCourse,setStore,saveStore,notify,onTool,onNote,onQA,onCreateQA,onCreateQuiz}:Props){
 const storageKey=store.school?'teacher-workspace/campus:'+JSON.stringify([store.school.school,user.role,user.id,course.id]):'teacher-workspace:'+user.id+':'+course.id;
 const [initial]=useState(()=>{
  try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved){
   const raw=typeof saved.question==='string'?saved.question:'';
   const studyInsightDraft=validStudyInsightDraft(saved.studyInsightDraft)&&saved.studyInsightDraft.courseId===course.id&&saved.studyInsightDraft.classId===course.classId?saved.studyInsightDraft:undefined;
   // Prior versions stored automatic study summaries without provenance and
   // could include private topic labels. Do not restore those as sendable text.
   const legacyInsight=!studyInsightDraft&&isGeneratedStudyInsight(raw);
   const savedNames=Array.isArray(saved.sources)?new Set(saved.sources):undefined;
   return {
   sources:course.materials.filter(m=>!!course.materialAssets?.[m]&&(!savedNames||savedNames.has(m))),
   mode:legacyInsight?'学情分析' as const:modes.find(m=>m===saved.mode)||'备课' as const,
   question:legacyInsight?'':raw,studyInsightDraft,studyInsightRefreshNeeded:legacyInsight||saved.studyInsightRefreshNeeded===true,
   aiReviewMode:typeof saved.aiReviewModeV2==='boolean'?saved.aiReviewModeV2:undefined,
   citation:saved.citation&&course.materialAssets?.[saved.citation.material]?.id===saved.citation.assetId&&typeof saved.citation.label==='string'&&typeof saved.citation.excerpt==='string'&&saved.citation.excerpt.length<=800?saved.citation as DocumentHit:undefined
  }}}catch{}
  return {sources:course.materials.filter(m=>!!course.materialAssets?.[m]),mode:'备课' as const,question:'',citation:undefined,studyInsightDraft:undefined,aiReviewMode:undefined,studyInsightRefreshNeeded:false};
 });
 const materialNames=useMemo(()=>new Set(course.materials),[course.materials]);
 const [sources,setSources]=useState(initial.sources),[mode,setMode]=useState<typeof modes[number]>(initial.mode),[showAllModeHistory,setShowAllModeHistory]=useState(false);
 const [workspaceMode,setWorkspaceMode]=useState<'教学模式'|'自由模式'>(()=>{try{return sessionStorage.getItem('teacher-workspace-mode:'+user.id)==='自由模式'?'自由模式':'教学模式'}catch{return '教学模式'}});
 const clearedPageKey=storageKey+':cleared-pages';
 const [clearedPageAt,setClearedPageAt]=useState<Record<string,number>>(()=>{try{const value=JSON.parse(sessionStorage.getItem(clearedPageKey)||'{}');return value&&typeof value==='object'?value:{}}catch{return {}}});
 const freeConversationKey=store.school?'teacher-free-conversation/campus:'+JSON.stringify([store.school.school,user.id,user.role]):'teacher-free-conversation:'+user.id;
 const [freeConversationId,setFreeConversationId]=useState<string|undefined>(()=>{try{return sessionStorage.getItem(freeConversationKey)||undefined}catch{return undefined}});
 const [freeDraft,setFreeDraft]=useState(''),[freeFile,setFreeFile]=useState<File|null>(null),[freeListening,setFreeListening]=useState(false),[freeBusy,setFreeBusy]=useState(false);
 const [sourceQuery,setSourceQuery]=useState('');
 const [selectedClassIds,setSelectedClassIds]=useState<string[]>([course.classId]);
 const [classPickerOpen,setClassPickerOpen]=useState(false);
 const classPickerRef=useRef<HTMLDivElement>(null);
 const [feedback,setFeedback]=useState('');
 const [courseImageRequest,setCourseImageRequest]=useState<{id:string;question:string;prompt:string;billingPrompt:string;hits:DocumentHit[];mode:string}|null>(null);
 const [reviewWorkId,setReviewWorkId]=useState<number|undefined>(),[reviewContextQuestion,setReviewContextQuestion]=useState<string|undefined>(),[reviewQueueOpen,setReviewQueueOpen]=useState(false);
 const [aiReviewDraft,setAIReviewDraft]=useState<{workId:number;sourceTime:number;input:string;grades:Record<string,{score:string;comment:string}>;overallComment:string}|null>(null);
 const [reviewBatch,setReviewBatch]=useState<{status:'idle'|'running'|'paused'|'done';total:number;completed:number;currentWorkId?:number}>({status:'idle',total:0,completed:0});
 const [interventionDraft,setInterventionDraft]=useState<{courseId:number;studentId:string;kind:'复习资料'|'定向答疑';material:string;message:string;point:string}|null>(null);
 const reviewBatchStopRef=useRef(false);
 const [toolsOpen,setToolsOpen]=useState(false),[focusTeaching,setFocusTeaching]=useState(false);
 const [studioPickerOpen,setStudioPickerOpen]=useState(false),[studioKind,setStudioKind]=useState<StudioKind>('记忆闪卡'),[studioInstructions,setStudioInstructions]=useState(''),[studioBackground,setStudioBackground]=useState<{kind:StudioKind;mode:typeof modes[number];status:'running'|'complete'|'failed';message:string;receipt?:string}|null>(null);
 const [studioContinuation,setStudioContinuation]=useState<StudioRecord>();
 useEffect(()=>setStudioContinuation(undefined),[course.id,user.id,store.school?.school,store.school?.role]);
 const [studioCardCount,setStudioCardCount]=useState(6);
 useEffect(()=>{setCourseImageRequest(null);setStudioBackground(null)},[course.id,user.id,store.school?.school]);
 const [freeStudioOpen,setFreeStudioOpen]=useState(false);
 const [avatarKnowledgeOpen,setAvatarKnowledgeOpen]=useState(false),[avatarKnowledgeTargetId,setAvatarKnowledgeTargetId]=useState(''),[avatarKnowledgeBaseId,setAvatarKnowledgeBaseId]=useState('');
 const [qaReviewLaunch,setQaReviewLaunch]=useState(0);
 const [qaReviewAnswers,setQaReviewAnswers]=useState<Record<number,string>>({});
 const [quizReviewSourceTime,setQuizReviewSourceTime]=useState<number|undefined>(),[quizReviewRows,setQuizReviewRows]=useState<QuizReviewDraft[]>([]),[quizReviewError,setQuizReviewError]=useState('');
 const [questionPromptPickerOpen,setQuestionPromptPickerOpen]=useState(false),[quizSelectedTypes,setQuizSelectedTypes]=useState<QuizType[]>(['单选题']),[quizCountPerType,setQuizCountPerType]=useState(1),[quizDifficulty,setQuizDifficulty]=useState<QuizGenerationDifficulty>('进阶'),[quizGenerationScope,setQuizGenerationScope]=useState<QuizGenerationScope>('教材与实际应用'),[quizOptionCount,setQuizOptionCount]=useState(4),[quizSubQuestionCount,setQuizSubQuestionCount]=useState(2),[quizCalculationSteps,setQuizCalculationSteps]=useState(true),[quizBatchProgress,setQuizBatchProgress]=useState<QuizBatchProgress|null>(null);
 const quizPerTypeLimit=Math.max(1,Math.floor(20/Math.max(quizSelectedTypes.length,1)));
 const [prepPromptPickerOpen,setPrepPromptPickerOpen]=useState(false);
 const [aiTeachingCommandsOpen,setAITeachingCommandsOpen]=useState(false);
 const [aiReviewMode,setAIReviewMode]=useState(()=>initial.aiReviewMode??(()=>{const latestStudyChat=[...(store.personal[user.id]?.courseChats||[])].filter(item=>item.courseId===course.id&&item.mode===scene['学情分析']).sort((a,b)=>b.time-a.time)[0];return !!latestStudyChat?.q.startsWith(studyReviewPrefix)})());
  const [studyInsightOpen,setStudyInsightOpen]=useState(false),[studyInsightTarget,setStudyInsightTarget]=useState<'class'|'student'>('class'),[studyInsightStudentId,setStudyInsightStudentId]=useState('');
 const promptDraftKey=projectSource(store)?.space?'teacher-prompt-draft:'+JSON.stringify([projectSource(store)!.space,user.id,course.id]):'';
 const [promptRecovery]=useState(()=>{try{
  const saved=promptDraftKey&&JSON.parse(sessionStorage.getItem(promptDraftKey)||'null');
  return Array.isArray(saved?.base)&&Array.isArray(saved?.values)&&saved.base.every((v:unknown)=>typeof v==='string')&&saved.values.every((v:unknown)=>typeof v==='string')?saved as {base:string[];values:string[]}:undefined;
 }catch{return undefined}});
 const promptBase=useRef(promptRecovery?.base??store.personal[user.id]?.courseTeachingPrompts?.[String(course.id)]??[]);
 const [customTeachingPrompts,setCustomTeachingPrompts]=useState<string[]>(()=>promptRecovery?.values??promptBase.current);
 const rememberPromptDraft=(values:string[])=>{if(promptDraftKey)try{sessionStorage.setItem(promptDraftKey,JSON.stringify({base:promptBase.current,values}))}catch{/* current editor still retains the values */}};
 const forgetPromptDraft=()=>{if(promptDraftKey)try{sessionStorage.removeItem(promptDraftKey)}catch{}};
 const [historyLimit,setHistoryLimit]=useState(20);
 const [question,setQuestion]=useState(initial.question),[busy,setBusy]=useState(false),[backgroundGenerating,setBackgroundGenerating]=useState(false),[pendingTurn,setPendingTurn]=useState<{question:string;mode:string}|null>(null),[preview,setPreview]=useState<{name:string;label?:string}|null>(null);
 const [qaPreview,setQAPreview]=useState<{time:number;source:string;rows:{question:string;answer:string;selected:boolean}[]}|null>(null);
 const [qaScopeDialog,setQAScopeDialog]=useState<{items:{question:string;answer:string}[];source:string;scope:'class'|'course'}|null>(null);
 const qaScopeDialogRef=useDialogKeyboard(!!qaScopeDialog,()=>setQAScopeDialog(null));
 const qaSharedAllowed=canManageSharedCourseQA(store,user,course.id),qaClassName=store.classes.find(c=>c.id===course.classId)?.name||course.classId;
 const teacherGroupKey=(c:Course)=>JSON.stringify([c.courseGroupId?'group:'+c.courseGroupId:'course:'+c.id,c.academicYear??'',c.semester??'']);
 const authorizedCourseIds=new Set(courseIds(store,user));
 const campusCourseIds=store.school?new Set(store.school.courses.map(c=>c.id)):undefined;
 const canSeeCourse=(c:Course)=>authorizedCourseIds.has(c.id)&&(!campusCourseIds||campusCourseIds.has(c.id));
 const qaSharedClassNames=scopedState(store,user).courses.filter(c=>canSeeCourse(c)&&teacherGroupKey(c)===teacherGroupKey(course)).map(c=>store.classes.find(k=>k.id===c.classId)?.name||c.classId);
 const [studentMaterialPreviewId,setStudentMaterialPreviewId]=useState<string|null>(null),[continuationTime,setContinuationTime]=useState<number|null>(null);
 const overLimit=studioContinuation?question.length>500:teachingQuestionTooLong(mode,question);
 const [studyInsightDraft,setStudyInsightDraft]=useState<StudyInsightDraft|undefined>(initial.studyInsightDraft),[studyInsightRefreshNeeded,setStudyInsightRefreshNeeded]=useState(initial.studyInsightRefreshNeeded);
 const [citation,setCitation]=useState<DocumentHit|undefined>(initial.citation);const questionRef=useRef<HTMLTextAreaElement>(null);
 const avatarKnowledgeDialog=useDialogKeyboard(avatarKnowledgeOpen,()=>setAvatarKnowledgeOpen(false)),studyInsightDialog=useDialogKeyboard(studyInsightOpen,()=>setStudyInsightOpen(false)),interventionDialog=useDialogKeyboard(!!interventionDraft,()=>setInterventionDraft(null));
 const ordinaryRooms=(store.schoolRooms||[]).filter(r=>r.ownerId===user.id&&!r.isGroup&&!r.archivedAt&&!r.courseId&&!r.personalAvatarId&&r.participants.length===1&&r.participants[0]===user.id);
 useSchoolRooms(workspaceMode==='自由模式'?store.school:undefined,freeConversationId?'general:'+freeConversationId:'',setStore);
 const freeChat=generalChats(store,user).find(item=>item.id===freeConversationId&&!item.archivedAt&&(!store.school||ordinaryRooms.some(r=>r.conversationId===item.id)));
 const freeHistory=useChatWindow(store,freeChat);
 const freeReader=useReplyReadAloud(freeHistory.playback,{scope:'teacher-free:'+ (freeConversationId||'new'),preferenceKey:user.id});
 const [studentMaterialPreviewPosition,setStudentMaterialPreviewPosition]=useState<{left:number;top:number}|null>(null),[studentMaterialPreviewLocked,setStudentMaterialPreviewLocked]=useState(false);
 const studentMaterialPreviewDialog=useRef<HTMLDivElement>(null),studentMaterialPreviewDrag=useRef<{pointerId:number;x:number;y:number;left:number;top:number}|null>(null);
 const closeStudentMaterialPreview=()=>{if(studentMaterialPreviewLocked)return;setStudentMaterialPreviewId(null);setStudentMaterialPreviewPosition(null)};
 const openStudentMaterialPreview=(id:string)=>{setStudentMaterialPreviewPosition(null);setStudentMaterialPreviewLocked(false);setStudentMaterialPreviewId(id)};
 function beginStudentMaterialPreviewDrag(event:ReactPointerEvent<HTMLElement>){if(event.button!==0||(event.target instanceof HTMLElement&&event.target.closest('button')))return;const rect=studentMaterialPreviewDialog.current?.getBoundingClientRect();if(!rect)return;studentMaterialPreviewDrag.current={pointerId:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top};setStudentMaterialPreviewPosition({left:rect.left,top:rect.top});event.currentTarget.setPointerCapture(event.pointerId)}
 function moveStudentMaterialPreview(event:ReactPointerEvent<HTMLElement>){const drag=studentMaterialPreviewDrag.current,dialog=studentMaterialPreviewDialog.current;if(!drag||drag.pointerId!==event.pointerId||!dialog)return;const left=Math.max(8,Math.min(window.innerWidth-dialog.offsetWidth-8,drag.left+event.clientX-drag.x)),top=Math.max(8,Math.min(window.innerHeight-dialog.offsetHeight-8,drag.top+event.clientY-drag.y));setStudentMaterialPreviewPosition({left,top})}
 function endStudentMaterialPreviewDrag(event:ReactPointerEvent<HTMLElement>){if(studentMaterialPreviewDrag.current?.pointerId===event.pointerId)studentMaterialPreviewDrag.current=null}
 useEffect(()=>{if(!studentMaterialPreviewId)return;const closeOnEscape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!studentMaterialPreviewLocked){event.preventDefault();setStudentMaterialPreviewId(null);setStudentMaterialPreviewPosition(null)}};document.addEventListener('keydown',closeOnEscape);return()=>document.removeEventListener('keydown',closeOnEscape)},[studentMaterialPreviewId,studentMaterialPreviewLocked]);

 const [progress,setProgress]=useState<{done:number;total:number}|null>(null);
 const [reviewSend,setReviewSend]=useState<{sourceTime:number;recipient:string;material:string;message:string;sources:string[];sourceVersions:Record<string,string>;published?:boolean;recipientCount?:number}|null>(null);
 const operation=useRef(0),activeOperation=useRef(false),historyAnchor=useRef<{height:number;top:number}|null>(null),prepDraftContextRef=useRef<PrepDraftContext|undefined>(undefined),continuationContextRef=useRef<TeachingContinuationContext|undefined>(undefined);
 const quizBatchStopRef=useRef(false),quizBatchRunningRef=useRef(false);
 const quizBatchScope=JSON.stringify([store.school?.school,user.id,course.id,workspaceMode,mode,
  [...selectedClassIds].sort(),sources.map(name=>[name,course.materialAssets?.[name]?.id,course.materialAssets?.[name]?.school?.revision])]);
 const quizBatchScopeRef=useRef(quizBatchScope);quizBatchScopeRef.current=quizBatchScope;
 const schoolPrepSelection=useRef<SchoolPrepSelection|undefined>(undefined);
 const [schoolPrepReady,setSchoolPrepReady]=useState<{scope:string;review?:PrepReference;lesson?:PrepReference}>();
 const prepOrderedSources=[...sources].sort((a,b)=>(course.materialAssets?.[a]?.school?.resourceId||a).localeCompare(course.materialAssets?.[b]?.school?.resourceId||b));
 const selectedPrepSources=prepOrderedSources.map(name=>{const source=course.materialAssets?.[name]?.school;
  return source?.file&&source.courseId===course.id?{edition:source.resourceId,revision:source.revision,fileId:source.file.fileId}:undefined});
 const sourceSignature=(items:{edition:string;revision:number;fileId:string}[])=>JSON.stringify(items.map(x=>[x.edition,x.revision,x.fileId]));
 const prepSourceSignature=selectedPrepSources.length&&selectedPrepSources.every(Boolean)?sourceSignature(selectedPrepSources.filter((x):x is NonNullable<typeof x>=>!!x)):'';
 const prepModelId=store.school?resolveModelRoute(store,user,teachingScenes['备课'],course.id,true).modelId:undefined;
 const prepScope=JSON.stringify([store.school?.school,user.id,course.id,prepModelId,prepSourceSignature]);
 const currentPrepScope=useRef(prepScope);currentPrepScope.current=prepScope;
 const prepReady=schoolPrepReady?.scope===prepScope?schoolPrepReady:undefined;
 useEffect(()=>{
  const me=store.school;if(!me||mode!=='备课'||!prepSourceSignature||prepModelId===undefined)return;
  let controller:AbortController|undefined;
  const refresh=async()=>{
   controller?.abort();const request=controller=new AbortController();
   setSchoolPrepReady(undefined);
   try{
    // All three stages use the same deterministic coverage sample and
    // preserve its source order (including when a large selection is sampled).
    const loaded=await searchCourseFiles(store,user,course.id,prepOrderedSources,modeGuides['备课'].prompts[0],{
     context:prepContextLimits,coverage:true,check:()=>request.signal.throwIfAborted()
    });
    const ordered=new Map<string,NonNullable<typeof selectedPrepSources[number]>>();
    for(const hit of loaded.hits){const ref=selectedPrepSources[prepOrderedSources.indexOf(hit.material)];
     if(!ref||ref.fileId!==hit.assetId)return;ordered.set(ref.edition,ref)}
    if(!ordered.size)return;
    const effectiveSources=sourceSignature([...ordered.values()]);
    const config=await courseAIConfig(prepModelId,request.signal);
    if(!config?.enabled)return;
    const tasks=await readTeacherTasks(me,course.id,request.signal);
    const ready:{scope:string;review?:PrepReference;lesson?:PrepReference}={scope:prepScope};
    for(const row of tasks.items as PrepTaskRow[]){
     if(request.signal.aborted)return;
     const phase=row.prepStage==='review'?'review':(row.prepStage===undefined||row.prepStage==='supplement'||row.prepStage==='guide')?'lesson':undefined;
     if(!phase||ready[phase]||row.mode!=='备课'||row.expired||row.modelId!==prepModelId||row.revision!==config.revision||sourceSignature(row.sources)!==effectiveSources)continue;
     try{
      const receipt=await readTeacherReceipt(me,course.id,row,request.signal);
      if(receipt.state!=='complete')continue;
      const data=JSON.parse(receipt.result.text);
      if(typeof data?.[phase]!=='string'||!data[phase].trim())continue;
      ready[phase]={id:row.id,modelId:row.modelId,revision:row.revision,digest:row.digest,phase};
     }catch{if(request.signal.aborted)return;continue}
     if(ready.review&&ready.lesson)break;
    }
    if(!request.signal.aborted)setSchoolPrepReady(ready);
   }catch{if(!request.signal.aborted)setSchoolPrepReady({scope:prepScope})}
  };
  void refresh();
  window.addEventListener('school-teacher-tasks',refresh);
  return()=>{controller?.abort();window.removeEventListener('school-teacher-tasks',refresh)};
 },[store.school?.school,user.id,course.id,mode,prepSourceSignature,prepScope,prepModelId]);
 const selectedNames=useMemo(()=>new Set(sources),[sources]);
 const studyInsightContextRef=useRef<{data:Record<string,unknown>;target:NonNullable<import('./identity').CourseChat['studyInsightTarget']>}|undefined>(undefined);
 const abortRef=useRef<AbortController|null>(null),keepTurnRunning=useRef(false),latestStore=useRef(store);latestStore.current=store;
 const [promptPublishing,setPromptPublishing]=useState(false),promptWrite=useRef(false),blockedPromptDraft=useRef<string|undefined>(undefined);
 const teachingPromptKey=String(course.id),defaultAnswerPrompts=defaultClassroomPrompts.map(item=>`${item.label}|||${item.prompt}`),storedAnswerPrompts=customTeachingPrompts,answerPrompts=defaultAnswerPrompts.map((fallback,index)=>storedAnswerPrompts[index]||fallback),classroomPromptsReady=answerPrompts.length===3&&answerPrompts.every((value,index)=>{const item=classroomPromptParts(value,index);return !!item.label&&!!item.prompt});
 const samePrompts=(a:string[],b:string[])=>JSON.stringify(a)===JSON.stringify(b);
 const currentPrompts=(s:Store)=>s.personal[user.id]?.courseTeachingPrompts?.[teachingPromptKey]??[];
 // Only this course's entry is editable here. The durable peer version
 // of every other course remains untouched by the local draft.
 const mergePromptDraft=(s:Store,values:string[])=>{
  const actual=currentPrompts(s),personal=s.personal[user.id];
  if(!personal||!courseIds(s,user).includes(course.id)||!samePrompts(actual,promptBase.current)&&!samePrompts(actual,values))
   throw Error('本课程快捷问题草稿已在其他窗口更新，当前编辑内容已保留，请核对后重试。');
  if(samePrompts(actual,values))return s;
  return {...s,personal:{...s.personal,[user.id]:{...personal,courseTeachingPrompts:{...personal.courseTeachingPrompts,[teachingPromptKey]:values}}}};
 };
 useEffect(()=>{
  const actual=currentPrompts(store);
  if(samePrompts(customTeachingPrompts,promptBase.current)&&!samePrompts(actual,promptBase.current)){
   promptBase.current=actual;setCustomTeachingPrompts(actual)
  }
 },[store,user.id,teachingPromptKey]);
 useEffect(()=>{
  if(promptPublishing||samePrompts(customTeachingPrompts,promptBase.current)||blockedPromptDraft.current===JSON.stringify(customTeachingPrompts))return;
  const timer=window.setTimeout(async()=>{
   if(promptWrite.current)return;
   promptWrite.current=true;setPromptPublishing(true);
   try{
    await flushLearningWrites();
    const previous=currentProject(),next=mergePromptDraft(previous,customTeachingPrompts);
    const saved=next===previous?previous:await persistResourceEdit(next,previous);
    promptBase.current=customTeachingPrompts;forgetPromptDraft();latestStore.current=saved;setStore(saved);
   }catch(error){blockedPromptDraft.current=JSON.stringify(customTeachingPrompts);if(mounted.current)setFeedback(error instanceof Error?error.message:'指令暂未保存，请稍后重试。')}
   finally{promptWrite.current=false;if(mounted.current)setPromptPublishing(false)}
  },350);
  return()=>window.clearTimeout(timer)
 },[customTeachingPrompts,user.id,teachingPromptKey,promptPublishing]);
 useEffect(()=>{if(!classPickerOpen)return;const outside=(event:PointerEvent)=>{if(!classPickerRef.current?.contains(event.target as Node))setClassPickerOpen(false)},escape=(event:KeyboardEvent)=>{if(event.key==='Escape')setClassPickerOpen(false)};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)}},[classPickerOpen]);
 const recovery=useTeachingRecovery(user,course.id,latestStore,setStore);
 useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify({sources:sources.filter(m=>materialNames.has(m)),mode,question,citation,aiReviewModeV2:aiReviewMode,studyInsightDraft,studyInsightRefreshNeeded}))}catch{}},[storageKey,sources,mode,question,citation,aiReviewMode,materialNames,studyInsightDraft,studyInsightRefreshNeeded]);
 useEffect(()=>{try{sessionStorage.setItem(clearedPageKey,JSON.stringify(clearedPageAt))}catch{}},[clearedPageKey,clearedPageAt]);
 useEffect(()=>{try{if(freeConversationId)sessionStorage.setItem(freeConversationKey,freeConversationId);else sessionStorage.removeItem(freeConversationKey)}catch{}},[freeConversationKey,freeConversationId]);
 useEffect(()=>{try{sessionStorage.setItem('teacher-workspace-mode:'+user.id,workspaceMode)}catch{}},[user.id,workspaceMode]);
 useEffect(()=>{if(citation&&(!selectedNames.has(citation.material)||course.materialAssets?.[citation.material]?.id!==citation.assetId))setCitation(undefined)},[citation,sources,course.materialAssets]);
 useEffect(()=>{setSources(old=>old.every(m=>materialNames.has(m)&&!!course.materialAssets?.[m])?old:old.filter(m=>materialNames.has(m)&&!!course.materialAssets?.[m]))},[course.materials,course.materialAssets]);
 const draftKey=storageKey+':outline';
  const [savedDraft,setSavedDraft]=useState<{title:string;content:string;sources:string[];versions:Record<string,string>;sourceId?:string;chatTime?:number;contentKind?:'reply'|'review'|'lesson'|'prompts'|'studio';studioOutput?:StudioOutput;lessonContent?:string;promptDraft?:TeachingPrompt[];noteId?:string;wasPublished?:boolean;classIds?:string[];studentIds?:string[];studentScene?:import('./identity').LearningMode;studentPrompts?:StudentPrepPrompt[]}|null>(()=>{try{const d=JSON.parse(localStorage.getItem(draftKey)||sessionStorage.getItem(draftKey)||'null'),sourceChat=typeof d?.chatTime==='number'?store.personal[user.id]?.courseChats?.find(item=>item.courseId===course.id&&item.time===d.chatTime):undefined;return d&&typeof d.title==='string'&&typeof d.content==='string'&&Array.isArray(d.sources)&&d.sources.every((m:string)=>course.materials.includes(m)&&(!d.versions?.[m]||course.materialAssets?.[m]?.id===d.versions[m]))?{...d,...(sourceChat?.mode===scene['备课']&&d.contentKind==='reply'&&typeof sourceChat.teachingResult?.lesson==='string'?{contentKind:'lesson',content:typeof d.lessonContent==='string'?d.lessonContent:sourceChat.teachingResult.lesson,lessonContent:undefined}:d.contentKind==='reply'&&typeof sourceChat?.teachingResult?.lesson==='string'&&d.lessonContent===undefined?{lessonContent:sourceChat.teachingResult.lesson}:{})}:null}catch{return null}});
  const [draft,setDraft]=useState<{title:string;content:string}|null>(()=>savedDraft?{title:savedDraft.title,content:savedDraft.content}:null),[draftSources,setDraftSources]=useState<string[]>(()=>savedDraft?.sources||[]),[editingLessonChatTime,setEditingLessonChatTime]=useState<number|null>(null);
 useEffect(()=>{try{if(savedDraft)localStorage.setItem(draftKey,JSON.stringify(savedDraft));else localStorage.removeItem(draftKey);sessionStorage.removeItem(draftKey)}catch{}},[draftKey,savedDraft]);
  useEffect(()=>{
   if(savedDraft?.chatTime===undefined&&savedDraft&&savedDraft.sources.some(m=>!course.materials.includes(m)||!!savedDraft.versions?.[m]&&course.materialAssets?.[m]?.id!==savedDraft.versions?.[m])){
   setDraft(null);setSavedDraft(null);setDraftSources([]);setFeedback('教案草稿的资料授权或版本已变化，请重新整理提纲。');
  }
 },[savedDraft,course.materials,course.materialAssets]);
   const messagesRef=useRef<HTMLDivElement>(null),quizReviewPanelRef=useRef<HTMLElement|null>(null),teachingReplyEditorRef=useRef<HTMLDivElement>(null),teachingReviewEditorRef=useRef<HTMLDivElement>(null),teachingLessonEditorRef=useRef<HTMLDivElement>(null),savedDraftEditorRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
   if(savedDraft?.chatTime!==undefined||!draft)return;
   const frame=requestAnimationFrame(()=>savedDraftEditorRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'}));
   return()=>cancelAnimationFrame(frame);
  },[savedDraft?.chatTime,!!draft]);

  useEffect(()=>{
   if(savedDraft?.chatTime===undefined||!draft)return;
    const editor=savedDraft.contentKind==='lesson'?teachingLessonEditorRef.current:savedDraft.contentKind==='review'?teachingReviewEditorRef.current:teachingReplyEditorRef.current;
   if(!editor)return;
   const frame=requestAnimationFrame(()=>{editor.scrollIntoView({behavior:'smooth',block:'center'});editor.focus({preventScroll:true})});
   return()=>cancelAnimationFrame(frame);
  },[savedDraft?.chatTime,savedDraft?.contentKind,!!draft]);
 const quizSaving=useRef<AbortController|null>(null);
 useEffect(()=>()=>{quizSaving.current?.abort();quizSaving.current=null},[store.school?.school,user.id,course.id]);
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;if(!keepTurnRunning.current)abortRef.current?.abort()}},[]);
 const messages=useMemo(()=>visibleCourseChats(store,user,course.id,{includeStudyInsight:true}),[store,user,course.id]),notes=notesFor(store,user).filter(n=>!n.publishedForStudents&&n.courseId===course.id&&noteSourceAllowed(store,user,n)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,5),publishedStudentNotes=notesFor(store,user).filter(n=>n.courseId===course.id&&n.publishedForStudents===true).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)),studentPreview=useNoteBody(store,user,publishedStudentNotes.find(n=>n.id===studentMaterialPreviewId)),studentMaterialPreview=studentPreview.item,prepBody=useNoteBody(store,user,prepPromptPickerOpen?notesFor(store,user).find(n=>n.courseId===course.id&&n.publishedForStudents&&n.origin==='课程对话'&&learningNoteScene(n)==='课前预习'&&(!n.sourceMaterials?.length||n.sourceMaterials.some(material=>sources.includes(material)))):undefined),latestPublishedPrepNote=prepBody.item,latestPrepDraftMessage=[...messages].reverse().find(m=>m.mode===scene['备课']&&m.teachingResult?.lesson&&(isStudentLearningGuide(m.q)||m.q.startsWith('根据上一条核查报告'))&&m.sources.length===sources.length&&m.sources.every(material=>sources.includes(material))),latestPrepCheckMessage=[...messages].reverse().find(m=>m.mode===scene['备课']&&m.teachingResult?.review&&/检查已选资料|AI补齐并复查/.test(m.q)&&m.sources.length===sources.length&&m.sources.every(material=>sources.includes(material)));
 const generatedQuizRows=messages.filter(m=>!studyInsightOnly(m)).flatMap(m=>(m.teachingResult?.quizzes||[]).map((q:TeachingQuiz,i:number)=>({key:String(m.time)+':'+i,q,source:m.sources[0]||''})));
 const pendingQARequests=teacherCourseQARequests(store,user,course.id,false);
 const quizMaterials=useMemo(()=>sharedQuizMaterials(store,course.id),[store,course.id]);
 const savedQuizRows=teacherQuestions(store,user,course.id),savedQuizTexts=new Set(savedQuizRows.map(q=>normalizedQuizQuestion(q.question)));
 function parseTextQuizPack(raw:string,material:string):TeachingQuiz[]{
  const text=raw.replace(/\r\n?/g,'\n');
  const sections=new Map<string,string>(),lines=text.split('\n');let active='',groupType:QuizType|undefined;
  const header=/^\s*(?:#{1,6}\s*)?(问题|题目|题干|试题|正确答案|参考答案|答案|分项评分要点|评分要点|评分标准|评分细则|命题说明|命题依据|解析|背景材料|材料)\s*[：:]\s*(.*)$/i;
  for(const line of lines){const cleaned=line.replace(/\*\*/g,'').trim(),match=cleaned.match(header);if(match){active=match[1].toLowerCase();sections.set(active,(sections.get(active)||'')+(match[2]?match[2]+'\n':''));continue}
   const typeHeading=cleaned.match(/^(?:#{1,6}\s*)?(?:(?:\d+[、.．)]\s*)?)(单选题|多选题|判断题|填空题|简答题|论述题|案例分析题|材料分析题|排序题|连线题|计算题)(?:\s*[（(]\d+\s*分[）)])?\s*$/);if(typeHeading){groupType=typeHeading[1] as QuizType;if(['问题','题目','试题'].includes(active))sections.set(active,(sections.get(active)||'')+`[[题型:${groupType}]]\n`);continue}
   if(active)sections.set(active,(sections.get(active)||'')+line+'\n');
  }
  let questionText=sections.get('问题')||sections.get('题目')||sections.get('题干')||sections.get('试题')||'';
  if(!questionText.trim()){
   const firstQuestion=text.search(/^\s*1\s*[.、．:：)）]\s*\S/m),answerStart=text.search(/^\s*(?:正确答案|参考答案|答案|解析|分项评分要点|评分要点|评分标准|评分细则)\s*[：:]/m);
   if(firstQuestion>=0&&(answerStart<0||firstQuestion<answerStart))questionText=text.slice(firstQuestion,answerStart<0?undefined:answerStart);
  }
  if(!questionText.trim())return [];
  const numbered=(block:string)=>{const rows:{number:number;text:string;type?:QuizType}[]=[];let current:{number:number;text:string;type?:QuizType}|undefined,currentType:QuizType|undefined;for(const rawLine of block.split('\n')){const line=rawLine.trim();if(!line)continue;const typeTag=line.match(/^\[\[题型:(.+)\]\]$/);if(typeTag){currentType=typeTag[1] as QuizType;continue}const item=line.match(/^(\d+)\s*[.、．:：)）]\s*(.*)$/);if(item){current={number:Number(item[1]),text:item[2].trim(),type:currentType};rows.push(current)}else if(current)current.text+=' '+line}return rows};
  const parsedRows=numbered(questionText),plainQuestion=questionText.replace(/^\s*\[\[题型:[^\]]+\]\]\s*/gm,'').trim(),questionRows=parsedRows.length?parsedRows:plainQuestion?[{number:1,text:plainQuestion,type:groupType}]:[],answerBlock=sections.get('正确答案')||sections.get('参考答案')||sections.get('答案')||'',answerRows=numbered(answerBlock),rubricBlock=sections.get('分项评分要点')||sections.get('评分要点')||sections.get('评分标准')||sections.get('评分细则')||'',explanationBlock=sections.get('解析')||'',rubricRows=new Map<number,string>();
  for(const line of rubricBlock.split('\n')){const item=line.trim().match(/^(?:[-*•]\s*)?(?:问题\s*)?(\d+)\s*[.、．)）:：]\s*(.*)$/);if(item)rubricRows.set(Number(item[1]),item[2].trim());else{const labeled=line.trim().match(/^(?:[-*•]\s*)?问题\s*(\d+)\s*[：:]\s*(.*)$/);if(labeled)rubricRows.set(Number(labeled[1]),labeled[2].trim())}}
  return questionRows.map((row,index)=>{
   const rawQuestion=row.text,explicit=rawQuestion.match(/^\s*[【\[（(]?\s*(单选题|多选题|判断题|填空题|简答题|论述题|案例分析题|材料分析题|排序题|连线题|计算题)\s*[】\]）)]?\s*/),choiceMarkers=[...rawQuestion.matchAll(/(?:^|\s)([A-F])\s*[.、．)）]\s*/g)],options=choiceMarkers.map((match,i)=>rawQuestion.slice((match.index||0)+match[0].length,choiceMarkers[i+1]?.index??rawQuestion.length).trim()).filter(Boolean),stem=choiceMarkers.length?rawQuestion.slice(0,choiceMarkers[0].index||0):rawQuestion,prompt=stem.replace(/^\s*[【\[（(]?\s*(?:单选题|多选题|判断题|填空题|简答题|论述题|案例分析题|材料分析题|排序题|连线题|计算题)\s*[】\]）)]?\s*/,'').replace(/\s*[（(]\s*\d+\s*分\s*[）)]\s*$/,'').trim(),answer=answerRows.find(item=>item.number===row.number)?.text||answerRows[index]?.text||(questionRows.length===1?answerBlock.replace(/^\s*\d+\s*[.、．:：)）]\s*/,'').trim():''),rubric=rubricRows.get(row.number)||rubricRows.get(index+1)||explanationBlock.trim()||'';
   let type:QuizType=explicit?.[1] as QuizType||row.type||groupType||'简答题';
   if(!explicit&&!row.type&&!groupType){if(options.length>=2)type=/多选|哪些|所有正确/.test(prompt)?'多选题':'单选题';else if(/判断|正误|正确还是错误/.test(prompt))type='判断题';else if(/_{2,}|（\s*）|\(\s*\)/.test(prompt))type='填空题';else if(/论述|评价并说明/.test(prompt))type='论述题';else if(/案例|材料/.test(prompt)||sections.has('背景材料')||sections.has('材料'))type=/案例/.test(prompt)?'案例分析题':'材料分析题';else if(/计算|求出|求得/.test(prompt))type='计算题'}
   const answerLabels=[...answer.matchAll(/\b([A-H])\b/gi)].map(match=>match[1].toUpperCase()),correct=answerLabels[0]?answerLabels[0].charCodeAt(0)-65:answer.trim()?/错误|不正确/.test(answer)?1:0:-1,correctAnswers=answerLabels.map(label=>label.charCodeAt(0)-65),points=rawQuestion.match(/[（(]\s*(\d+)\s*分\s*[）)]/),materialText=[sections.get('背景材料'),sections.get('材料')].filter(Boolean).join('\n').trim(),question=type==='材料分析题'&&materialText?`材料：\n${materialText}\n\n${prompt}`:prompt;
   const usableOptions=type==='判断题'?['正确','错误']:options;
   return {type,point:rubric.match(/(?:答出|说明|解释|分析)[“「]?([^”」,，。；;]{2,24})/)?.[1]||'课程资料重点',question,options:usableOptions,matchingLeft:[],matchingRight:[],blankAnswers:[],tolerance:0,correct,correctAnswers:type==='多选题'?correctAnswers:[],answer,explanation:rubric||'请教师核对参考答案与评分要点。'+(points?'（'+points[1]+'分）':''),material} satisfies TeachingQuiz;
  }).filter(row=>row.question.trim());
 }
 function openQuizReview(sourceTime:number,extra?:{key:string;q:TeachingQuiz;source:string}){
  const toDraft=(key:string,q:TeachingQuiz,source:string):QuizReviewDraft=>{const type=quizType(q),question=typeof q.question==='string'?q.question:'',options=type==='判断题'?['正确','错误']:Array.isArray(q.options)?q.options.filter((option):option is string=>typeof option==='string').slice(0,10):[];if(type==='单选题')while(options.length<2)options.push('');const material=typeof q.material==='string'&&quizMaterials.includes(q.material)?q.material:quizMaterials.includes(source)?source:'';const alreadySaved=savedQuizTexts.has(normalizedQuizQuestion(question));return {key,type,materialText:q.materialText,point:typeof q.point==='string'?q.point:'',question,options,matchingLeft:q.matchingLeft||[],matchingRight:q.matchingRight||[],blankAnswers:q.blankAnswers||[],tolerance:q.tolerance||0,correct:Number.isInteger(q.correct)&&q.correct>=0&&q.correct<(type==='判断题'?2:options.length)?q.correct:-1,correctAnswers:Array.isArray(q.correctAnswers)?q.correctAnswers:[],answer:typeof q.answer==='string'?q.answer:'',explanation:typeof q.explanation==='string'?q.explanation:'',material,selected:!alreadySaved,alreadySaved}};
  const message=messages.find(item=>item.time===sourceTime),generated=generatedQuizRows.filter(row=>row.key.startsWith(String(sourceTime)+':'));
  const rows=(generated.length?generated:message?.mode===scene['出题']?parseTextQuizPack(message.a,message.sources.find(source=>course.materials.includes(source))||'').map((q,index)=>({key:`text:${sourceTime}:${index}`,q,source:q.material})):[]).map(row=>toDraft(row.key,row.q,row.source));
  if(extra&&!rows.some(row=>row.key===extra.key))rows.push(toDraft(extra.key,extra.q,extra.source));
  setQuizReviewError('');
  setQuizReviewRows(rows);
  setQuizReviewSourceTime(sourceTime);
 }
 useLayoutEffect(()=>{if(quizReviewSourceTime===undefined)return;const frame=window.requestAnimationFrame(()=>{quizReviewPanelRef.current?.scrollIntoView({block:'nearest',behavior:'smooth'})});return()=>window.cancelAnimationFrame(frame)},[quizReviewSourceTime,quizReviewRows.length]);
 function updateQuizReview(key:string,patch:Partial<QuizReviewDraft>){setQuizReviewRows(rows=>rows.map(row=>row.key===key?{...row,...patch}:row))}
 async function saveQuizReview(){
  const selected=quizReviewRows.filter(row=>row.selected&&!row.alreadySaved);
  if(!selected.length){setQuizReviewError('请先勾选需要整理的题目。');return}
  const issue=selected.map(row=>quizReviewIssue(row,quizMaterials)).find(Boolean);
  if(issue){setQuizReviewError(issue);return}
  const schoolRows:{index:number;question:import('./course-quiz').QuizQuestion}[]=[];
  let next=store,added=0,duplicates=0;const seen=new Set(teacherQuestions(store,user,course.id).map(q=>normalizedQuizQuestion(q.question)));
  for(const row of selected){const question=row.question.trim(),normalized=normalizedQuizQuestion(question);if(seen.has(normalized)){duplicates++;continue}const input:QuizInput={type:row.type,materialText:row.type==='材料分析题'?row.materialText:undefined,point:row.point.trim(),question,options:row.options.map(option=>option.trim()),matchingLeft:row.matchingLeft.map(x=>x.trim()),matchingRight:row.matchingRight.map(x=>x.trim()),blankAnswers:row.blankAnswers, tolerance:row.tolerance,correct:row.correct,correctAnswers:row.correctAnswers,answer:row.answer.trim(),explanation:row.explanation.trim(),material:row.material||undefined,enabled:false};const updated=saveQuestion(next,user,course.id,input);if(updated===next){setQuizReviewError('保存未完成，请检查题目内容或当前课程权限。');return}if(store.school){const item=updated.quizQuestions?.find(x=>!next.quizQuestions?.some(y=>y.id===x.id));if(!item){setQuizReviewError('未生成有效的试题草稿。');return}schoolRows.push({index:quizReviewRows.indexOf(row),question:item})}next=updated;seen.add(normalized);added++}
  if(added&&store.school){
   const original=messages.find(x=>x.time===quizReviewSourceTime)?.teachingRequestId;
   if(!original){setQuizReviewError('未找到原教学任务，请从正式生成记录整理题目。');return}
   if(quizSaving.current)return;
   const controller=quizSaving.current=new AbortController();
   try{const created=await saveSchoolQuizDrafts(store.school,course.id,original,schoolRows,controller.signal);if(controller.signal.aborted)return;duplicates+=added-created;added=created}
   catch(e){if(!controller.signal.aborted)setQuizReviewError(qaErrorMessage(e));return}finally{if(quizSaving.current===controller)quizSaving.current=null}
  }else if(added&&!saveStore(next))return;
  setQuizReviewSourceTime(undefined);
  setQuizReviewError('');
  notify(added?`${added} 道题已加入课程题库，均为未发布${duplicates?`；另有 ${duplicates} 道重复题已跳过`:''}。`:'所选题目已存在于课程题库。');
 }
 const allModeMessages=messages.filter(message=>{const messageMode=modes.find(candidate=>scene[candidate]===message.mode)||'学情分析';return message.time>(clearedPageAt[messageMode]||0)}),modeMessages=allModeMessages.filter(message=>message.mode===scene[mode]),displayMessages=showAllModeHistory?allModeMessages:modeMessages,shownMessages=displayMessages.slice(-historyLimit);
 useEffect(()=>{setHistoryLimit(20);historyAnchor.current=null},[mode]);
 useEffect(()=>{const el=messagesRef.current;if(el)el.scrollTop=el.scrollHeight},[displayMessages.length,mode,showAllModeHistory,pendingTurn]);
 useLayoutEffect(()=>{const el=messagesRef.current,anchor=historyAnchor.current;if(el&&anchor){el.scrollTop=anchor.top+el.scrollHeight-anchor.height;historyAnchor.current=null}},[historyLimit,displayMessages.length]);
 function moreHistory(){const el=messagesRef.current;if(el)historyAnchor.current={height:el.scrollHeight,top:el.scrollTop};setHistoryLimit(n=>n+20)}
 function clearCurrentModePage(){const clearedAt=Math.max(Date.now(),...messages.filter(message=>message.mode===scene[mode]).map(message=>message.time));startFreshTeachingTask();setClearedPageAt(current=>({...current,[mode]:clearedAt}));setHistoryLimit(20);historyAnchor.current=null;setFeedback(`「${mode}」页面已清空，已保存的历史记录仍保留。`)}
 const courseOptions=[...new Map(courses.filter(canSeeCourse).map(c=>[teacherGroupKey(c),teacherGroupKey(c)===teacherGroupKey(course)&&canSeeCourse(course)?course:c] as const)).values()];
 const relatedCourses=courses.filter(c=>canSeeCourse(c)&&teacherGroupKey(c)===teacherGroupKey(course));
 const selectedCourses=relatedCourses.filter(c=>selectedClassIds.includes(c.classId));
 const selectedCoursesForScope=selectedCourses.length?selectedCourses:canSeeCourse(course)?[course]:[];
 const selectedScopeIds=new Set(selectedCoursesForScope.map(c=>c.id));
 const selectedClasses=selectedCoursesForScope.map(c=>store.classes.find(x=>x.id===c.classId)).filter((c):c is NonNullable<typeof c>=>!!c);
 const activeStudents=[...new Set(selectedCoursesForScope.flatMap(item=>studyInterventionStudentIds(store,user,item.id)))];
 const recipientsAvailable=activeStudents.length>0&&(!reviewSend||reviewSend.recipient==='全部'||activeStudents.includes(reviewSend.recipient));
 useEffect(()=>{
  if(reviewSend&&!reviewSend.published&&!recipientsAvailable){
   setReviewSend(null);
   setFeedback(translate('课程关联或接收范围已变化，未发布教学干预。'));
  }
 },[reviewSend,recipientsAvailable]);
 const insightDays=studyInsightDraft?.days??initialStudyInsightDays??7;
 // Reuse the display snapshot only. Opening and sending a draft still check
 // the latest store and clock independently of the editor's render cycle.
 const today=useStudyDay();
 const studyInsight=useMemo(()=>teacherAIStudyInsightPrompt(store,user,course,insightDays),
  [store,user,course.id,course.classId,insightDays,today]);
 const insightOutdated=!!studyInsightDraft&&(mode!=='学情分析'||!studyInsight.hasData||studyInsightDraft.courseId!==course.id||studyInsightDraft.classId!==course.classId||studyInsightDraft.prompt!==studyInsight.prompt||question.trim()!==studyInsightDraft.prompt);
 const insightOpened=useRef(false);
 useEffect(()=>{if(initialStudyInsightDays!==undefined&&!insightOpened.current){insightOpened.current=true;openSummary(initialStudyInsightDays)}},[initialStudyInsightDays]);
 const interventionCourse=relatedCourses.find(item=>item.id===interventionDraft?.courseId),interventionClass=store.classes.find(item=>item.id===interventionCourse?.classId),interventionStudents=interventionCourse?studyInterventionStudentIds(store,user,interventionCourse.id):[];
 const scopeInsight=teacherAIStudyInsightMultiScopePrompt(store,user,course,selectedCoursesForScope);
 const courseWorks=scopedState(store,user).works.filter(w=>selectedScopeIds.has(w.courseId));
 const pendingWorkRows=courseWorks.filter(w=>w.courseId===course.id&&w.status==='待批阅'),pendingWorks=pendingWorkRows.length;
 const reviewQueueRows=courseWorks.filter(w=>w.courseId===course.id&&(w.status==='待批阅'||w.status==='待发布'));
 const reviewQueueMessages=visibleCourseChats(store,user,course.id).filter(message=>message.mode===scene['批阅']&&message.homeworkWorkId!==undefined);
 const reviewMessageByWork=new Map<number,import('./identity').CourseChat>();for(const message of reviewQueueMessages)reviewMessageByWork.set(message.homeworkWorkId!,message);
 const reviewQueueSuggested=reviewQueueRows.filter(work=>reviewMessageByWork.has(work.id)).length,reviewQueueReady=reviewQueueRows.filter(work=>work.status==='待发布').length,reviewQueueTodo=reviewQueueRows.filter(work=>work.status==='待批阅'&&!reviewMessageByWork.has(work.id));
 const reviewWork=pendingWorkRows.find(w=>w.id===reviewWorkId)||pendingWorkRows[0];
 const {books,unassigned}=useMemo(()=>materialSections(course),[course]);
 const toggle=(name:string)=>setSources(old=>old.includes(name)?old.filter(x=>x!==name):[...old,name]);
 const matchesSource=(name:string)=>!sourceQuery.trim()||[name,course.materialOutline?.[name]?.book,course.materialOutline?.[name]?.chapter].some(v=>v?.toLowerCase().includes(sourceQuery.trim().toLowerCase()));
 const filteredBooks=books.map(b=>({...b,chapters:b.chapters.map(ch=>({...ch,files:ch.files.filter(matchesSource)})).filter(ch=>ch.files.length)})).filter(b=>b.chapters.length);
 const filteredOther=unassigned.filter(matchesSource);
 const availableSources=course.materials.filter(m=>!!course.materialAssets?.[m]);
 const visibleSources=availableSources.filter(matchesSource);
 function selectVisible(){setSources(old=>[...new Set([...old,...visibleSources])])}
 function changeDraft(next:{title:string;content:string}){setDraft(next);setSavedDraft(old=>old?{...old,...next}:old)}
 async function loadSelected(token:number,q:string,context?:ContextLimits,coverage=false,snapshot=store,materials=sources){
  setProgress({done:0,total:sources.length});
  return searchCourseFiles(snapshot,user,course.id,materials,q,{context,coverage,
   check:()=>{if(operation.current!==token)throw new DOMException('Cancelled','AbortError')},
   progress:done=>{if(operation.current===token&&mounted.current)setProgress({done,total:sources.length})}
  });
 }
 async function generateStudioInConversation(parent?:StudioRecord){
  const selected=[...new Set(sources.filter(name=>course.materials.includes(name)))],instruction=(parent?question:studioInstructions).trim(),kind=parent?.plan.kind??studioKind;
  const refs=parent?.plan.sourceRefs;
  if(parent&&(!parent.artifact||parent.plan.courseId!==course.id||parent.plan.deckMode!==teachingScenes[mode]||!refs?.every(ref=>{
   const asset=course.materialAssets?.[ref.material],school=asset?.school;
   return selected.includes(ref.material)&&asset?.id===ref.fileId&&school?.resourceId===ref.edition&&school?.revision===ref.revision;
  }))){setFeedback('原资料授权、版本或勾选已变化，不能继续使用原回复。请核对原件或取消续作。');return}
  if(parent&&(!instruction||instruction.length>500)){setFeedback('请输入下一步处理要求（最多 500 字）。');return}
  if(activeOperation.current||busy)return;
  if(!selected.length){setFeedback('请先在左侧勾选课程资料，再生成 Studio 学习资源。');return}
  const prompt=`请根据当前选中的课程资料制作${kind==='知识卡片与学习笔记'?'知识卡片':kind}${instruction?`。补充要求：${instruction}`:''}`;
  if(contentBlocked(latestStore.current,prompt,'对话输入')){setFeedback('补充要求未通过内容安全规则，请调整后再试。');return}
  setStudioPickerOpen(false);setStudioBackground({kind,mode,status:'running',message:'正在核对当前课程原件并提交生成任务。'});
  const token=++operation.current;activeOperation.current=true;keepTurnRunning.current=true;setBusy(true);setPendingTurn({question:prompt,mode:'Studio 创作'});setFeedback('正在依据已选资料生成并核对结构化成果…');
  const controller=new AbortController();abortRef.current=controller;
  try{
   const me=store.school;if(!me)throw Error('请使用已接入校园服务的教师账号生成并保存正式学习资源。');
   const modelId=resolveModelRoute(store,user,teachingScenes[mode],course.id,true).modelId;
   if(!modelId)throw Error('当前课程尚未配置教学模型。');
   const config=await courseAIConfig(modelId,controller.signal);
   if(!config?.enabled||config.modelId!==modelId)throw Error('当前课程教学模型不可用。');
   const loaded=await loadSelected(token,prompt,{maxChars:9600,maxHits:12,excerptChars:800},true,store,selected);
   if(loaded.unavailable.length)throw Error('部分所选原件无法读取，未发起本次生成。');
   const assertCurrent=()=>{const current=latestStore.current;if(operation.current!==token||!mounted.current||current.school!==me||!exactSelectedSources(current)||resolveModelRoute(current,user,teachingScenes[mode],course.id,true).modelId!==modelId)throw Error('课程、账户或所选原件已变化，本次未发送。')};
   const view=await submitTeacherStudio(me,course,teachingScenes[mode],kind as TeacherStudioKind,instruction,selected,loaded.hits,modelId,config.revision,controller.signal,assertCurrent,parent,kind==='记忆闪卡'?(parent?parent.plan.teacherConversation?.cardCount??6:studioCardCount):undefined);
   assertCurrent();setStudioBackground({kind,mode,status:'complete',receipt:view.id,message:view.state==='completed'?'原成果已恢复。':'已取得学校任务回执，生成进度可在当前会话查看。'});setStudioPickerOpen(false);setStudioInstructions('');if(parent){setStudioContinuation(undefined);setQuestion('')}setFeedback(view.state==='completed'?'已从原会话恢复成果，未重复生成。':'已提交当前会话，生成完成后可直接在此查看。');
  }catch(error){if(operation.current===token&&mounted.current){const message=error instanceof Error?error.message:'生成失败，请检查资料后重试。';setStudioBackground({kind,mode,status:'failed',message});setFeedback(message)}}
  finally{window.dispatchEvent(new Event('school-teacher-studio-changed'));if(abortRef.current===controller)abortRef.current=null;if(operation.current===token){keepTurnRunning.current=false;activeOperation.current=false;if(mounted.current){setBusy(false);setPendingTurn(null);setProgress(null)}}}
 }
 function cancelReading(){stopCourseObservation(store.school,course.id,abortRef.current?.signal);if(quizBatchRunningRef.current)quizBatchStopRef.current=true;operation.current++;keepTurnRunning.current=false;abortRef.current?.abort();activeOperation.current=false;setBusy(false);setBackgroundGenerating(false);setPendingTurn(null);setProgress(null);recovery.refresh();setFeedback('已停止等待。模型服务可能已处理请求，请核对上次请求。')}
 function citeSection(name:string,section?:{label:string;text:string}){
  const asset=course.materialAssets?.[name];if(!asset||!section?.text.trim())return;
  setCitation({material:name,assetId:asset.id,label:section.label,excerpt:section.text.trim().slice(0,800)});
  setSources(old=>old.includes(name)?old:[...old,name]);setQuestion((old:string)=>old.trim()?old:'请解释所引用原文的核心概念');setPreview(null);
  requestAnimationFrame(()=>questionRef.current?.focus());
 }
 async function sendLocal(){
  const q=question.trim();if(activeOperation.current||!q||!sources.length)return;
  const token=++operation.current;activeOperation.current=true;keepTurnRunning.current=true;setBusy(true);setFeedback('');
  try{
   const direct=citation&&selectedNames.has(citation.material)&&course.materialAssets?.[citation.material]?.id===citation.assetId?citation:undefined;
   const qa=direct?undefined:resolvePublishedCourseQA(store,user,course.id,q),loaded=qa||direct?{files:[],unavailable:[],hit:undefined}:await loadSelected(token,q),files=loaded.files;
   if(operation.current!==token)return;
   if(!qa&&!direct&&!files.length){setFeedback('所选资料原文无法读取，请预览检查或重新上传。问题已保留。');return}
   const hit=direct||loaded.hit,input={courseId:course.id,q,mode:scene[mode],sources:qa?sources:direct?[direct.material]:files,documentHit:hit,preferDocument:!!direct};
   if(operation.current!==token)return;
   const next=recordCourseChat(store,user,input);if(next===store){setFeedback('未发送，请检查课程授权和所选资料。');return}
   setStore(s=>recordCourseChat(s,user,input));if(mounted.current){setQuestion('');setCitation(undefined);setHistoryLimit(20);if(loaded.unavailable.length)setFeedback('部分资料无法读取，已使用其余资料。');else if(!qa&&!hit)setFeedback('未匹配到资料原文，可补充章节名称或更具体的问题。');else setFeedback('当前暂无可用模型，已展示本地资料检索结果。')}
  }catch{if(mounted.current&&operation.current===token)setFeedback('发送失败，请检查资料后重试。问题已保留。')}finally{if(operation.current===token){keepTurnRunning.current=false;activeOperation.current=false;if(mounted.current){setBusy(false);setProgress(null)}}}
 }
 async function syncClassroomPrompts(values=answerPrompts){
  if(promptWrite.current)return;
  const prompts=values.slice(0,3).map(classroomPromptParts);
  if(prompts.length!==3||prompts.some(item=>!item.label||!item.prompt)){setFeedback('请为三条学生快捷问题填写名称和内容。');return}
  promptWrite.current=true;setPromptPublishing(true);
  try{
   await flushLearningWrites();
   const current=currentProject(),title=(course.name+' · 课堂答疑快捷问题').slice(0,120);
   const existing=notesFor(current,user).filter(note=>note.courseId===course.id&&(note.studentShortcutTemplate||note.title.endsWith(' · 课堂答疑快捷问题')||note.title===title)&&note.origin==='课程对话'&&note.studentPrompts?.length===3&&note.classIds?.length===1&&note.classIds[0]===course.classId&&!note.studentIds?.length);
   if(existing.length>1){setFeedback('发现多份已发布快捷问题，请先撤回重复资料。');return}
   const encoded=prompts.map(item=>`${item.label}|||${item.prompt}`);
   const draftState=mergePromptDraft(current,encoded);
   const next=saveLearningNote(draftState,user,{id:existing[0]?.id,title,content:classroomPromptContent(prompts),courseId:course.id,classIds:[course.classId],origin:'课程对话',publishedForStudents:true,studentScene:'课堂答疑',studentDisplayMode:'supplement',studentPrompts:prompts,studentShortcutTemplate:true});
   if(next===draftState){setFeedback('同步失败，请检查当前课程和班级授权后重试。');return}
   const saved=await persistResourceEdit(next,current);promptBase.current=encoded;forgetPromptDraft();latestStore.current=saved;setStore(saved);if(mounted.current){setCustomTeachingPrompts(encoded);setFeedback('三条快捷问题已同步到当前课程学生端的课堂答疑。');notify('课堂答疑快捷问题已更新到学生端。')}
  }catch(error){if(mounted.current)setFeedback(error instanceof Error?error.message:'同步暂未保存，请稍后重试。')}
  finally{promptWrite.current=false;if(mounted.current)setPromptPublishing(false)}
 }
 function updateClassroomPrompt(index:number,field:'label'|'prompt',value:string){
  if(promptWrite.current)return;
  setCustomTeachingPrompts(current=>{const stored=current,rows=defaultAnswerPrompts.map((fallback,i)=>classroomPromptParts(stored[i]||fallback,i));const next=rows.map((row,i)=>i===index?{...row,[field]:value}:row);const values=next.map(row=>`${row.label}|||${row.prompt}`);rememberPromptDraft(values);return values });
 }
 function applyGeneratedClassroomPrompts(value:string,structured?:StudentPrepPrompt[]){
  if(promptWrite.current)return;
  const prompts=(structured?.length===3?structured:parseGeneratedClassroomPrompts(value)).map(item=>({label:item.label.trim(),...splitClassroomPromptAnswer(item.prompt)}));
  if(prompts.length!==3){setFeedback('这次回复没有按三条快捷问题格式返回，请继续手动编辑右侧内容或重新生成。');return}
  const values=prompts.map(item=>`${item.label}|||${item.prompt}`);rememberPromptDraft(values);setCustomTeachingPrompts(values);
  setFeedback('三条问题已填入草稿，可在右侧修改并点击同步到学生端。');
 }
 function exactSelectedSources(snapshot:Store){
  const active=snapshot.courses.find(c=>c.id===course.id&&c.classId===course.classId);
  return !!active&&snapshot.school?.school===store.school?.school&&courseIds(snapshot,user).includes(course.id)&&sources.every(name=>{
   const before=course.materialAssets?.[name],current=active.materialAssets?.[name];
   return !!before&&!!current&&active.materials.includes(name)&&before.id===current.id&&
    before.school?.resourceId===current.school?.resourceId&&before.school?.revision===current.school?.revision&&
    before.school?.file?.fileId===current.school?.file?.fileId;
  });
 }
 function replaceQuestion(text:string){setStudioContinuation(undefined);schoolPrepSelection.current=undefined;studyInsightContextRef.current=undefined;setQuestion(text);setStudyInsightDraft(undefined);setStudyInsightRefreshNeeded(false)}
 function verifyStudyInsight(q:string,turnMode:typeof modes[number],draft?:StudyInsightDraft,needsRefresh=false){
  if(!draft&&!needsRefresh&&!isGeneratedStudyInsight(q))return true;
  if(!needsRefresh&&draft&&q===draft.prompt&&turnMode==='学情分析'&&studyInsightDraftCurrent(latestStore.current,user,course,draft))return true;
  setStudyInsightRefreshNeeded(true);setFeedback(translate('匿名学情汇总已过期或范围已变化，未发送。请重新生成并核对当前数据。'));return false;
 }
 // A check never starts generation. A send may retry an unknown request
 // only after confirmation and a second comparison of the exact payload.
 async function checkPrevious(sending:boolean):Promise<PendingTeachingRequest|false|null>{
  if(activeOperation.current)return false;
  const controller=new AbortController(),token=++operation.current;
  activeOperation.current=true;abortRef.current=controller;
  try{
   if(!recovery.read())return null;
   setBusy(true);setFeedback('');
   const previous=await recovery.reconcile(controller.signal);
   if(operation.current!==token||!mounted.current||previous.state==='empty')return false;
   if(previous.request.mode==='实验验收'){
    setFeedback(previous.state==='complete'?translate('验收建议已恢复，请在对应实验的教师初验中查看。'):
     previous.state==='pending'?translate('上次请求仍在处理中，请稍后再次核对。'):translate('暂未查到验收回执，请在原实验的教师初验中核对。'));
    return false;
   }
   if(previous.state==='complete'){
    setHistoryLimit(20);
    if(!previous.request.qaRequest&&questionRef.current?.value.trim()===previous.request.prompt)replaceQuestion('');
    setFeedback('已恢复上次教学回答，本次未发起新的模型调用。');return false;
   }
   if(previous.state==='pending'){setFeedback('上次请求仍在处理中，请稍后再次核对。');return false}
   if(sending)return previous.request;
   if(!questionRef.current?.value.trim()&&!previous.request.qaRequest&&previous.request.studyInsightKind!=='summary'){
    setMode(previous.request.mode);replaceQuestion(previous.request.prompt);
   }
   setFeedback('暂未查到回执。核对积分用量后，可按原内容重试。');return false;
  }catch(e){
   if(mounted.current&&operation.current===token)setFeedback(e instanceof Error?e.message:'核对失败，请稍后再试。');
   return false;
  }finally{
   if(operation.current===token){activeOperation.current=false;abortRef.current=null;if(mounted.current){setBusy(false);recovery.refresh()}}
  }
 }
 async function send(inputQuestion?:string,inputMode?:typeof modes[number],qaRequest?:{question:string;requestIds:string[]},prepDraft?:PrepDraftContext,homeworkWorkId?:number,batchSend=false):Promise<TeachingResult|undefined>{
  const store=latestStore.current;
  if(!mounted.current||quizBatchRunningRef.current&&!batchSend)return;
  setStudioContinuation(undefined);
  const turnMode=inputMode||mode,q=(inputQuestion??question).trim(),insightDraft=inputQuestion===undefined?studyInsightDraft:undefined;
  if(marketMediaIntent(q)==='image-generation'){
   if(activeOperation.current||!q||teachingQuestionTooLong(turnMode,q))return;
   if(store.school){setFeedback('校园课程图片尚未接入所选资料与班级的授权发布。未发送生成请求，也未扣费。');return}
   if(contentBlocked(store,q,'对话输入')){setFeedback('图片要求未通过内容安全规则，请调整后重试。');return}
   if(!sources.length){setFeedback('课程模式下生成图片需要先选择课程资料。');return}
   const token=++operation.current;activeOperation.current=true;keepTurnRunning.current=true;setBusy(true);setFeedback('正在检查图片要求与所选课程资料的关联…');
   try{
    const loaded=await loadSelected(token,q,{maxChars:6500,maxHits:8,excerptChars:700,maxPerSection:3});if(operation.current!==token)return;
    const hits=loaded.hits;
    if(!hits.length||!teachingImageTopicMatches(q,hits)){setFeedback('课程模式只允许生成与当前课程资料相关的图片。所选资料没有找到这项图片内容的依据；请改成课程内主题，或切换到“自由对话”生成其他主题。');return}
    const requestText=marketMediaInput(q)||q,evidence=hits.map(hit=>`【${hit.material} · ${hit.label}】${hit.excerpt}`).join('\n'),evidenceBudget=Math.max(0,1980-requestText.length),billingPrompt=`用户要求：${requestText}${evidenceBudget?`\n课程资料依据：\n${evidence.slice(0,evidenceBudget)}`:''}`;
    setCourseImageRequest({id:crypto.randomUUID(),question:q,prompt:marketMediaInput(q)||q,billingPrompt,hits,mode:scene[turnMode]});setFeedback(loaded.unavailable.length?`已找到课程依据；另有 ${loaded.unavailable.length} 份资料无法读取。正在生成图片。`:'课程资料已匹配，正在生成图片…');
   }catch(reason){if(mounted.current&&operation.current===token)setFeedback(reason instanceof Error?reason.message:'读取课程资料失败，请重试。')}
   finally{if(operation.current===token){keepTurnRunning.current=false;activeOperation.current=false;if(mounted.current)setBusy(false)}}
   return;
  }
  const insightNeedsRefresh=inputQuestion===undefined&&studyInsightRefreshNeeded;
  let schoolPrep=store.school&&turnMode==='备课'&&inputQuestion===undefined?schoolPrepSelection.current:undefined;
  if(store.school&&turnMode==='备课'&&!schoolPrep){
   // A reload retains the visible draft, not a hidden reference. Rebuild
   // only a canonical stage from current, verified school receipts.
   const index=modeGuides['备课'].prompts.indexOf(q);
   if(index!==-1){
    const stage:PrepStage=index===0?'review':index===1?'supplement':'guide',reference=index===1?prepReady?.review:index===2?prepReady?.lesson:undefined;
    if(index>0&&!reference){setFeedback('请先核对前序已完成的正式备课回执，再选择此步骤。');return}
    schoolPrep={prepStage:stage,prepRef:reference,scope:prepScope};
   }
  }
  if((schoolPrep&&schoolPrep.scope!==currentPrepScope.current)||((schoolPrep||batchSend)&&!exactSelectedSources(store))){setFeedback('课程原件已变化，请重新核对本次任务。');return}
  const isReviewTurn=isStudyReviewPlan(turnMode,q),draftContext=prepDraft||(turnMode==='备课'&&!schoolPrep?prepDraftContextRef.current:undefined);
  const studyInsightContext=turnMode==='学情分析'&&!isReviewTurn&&!insightDraft?studyInsightContextRef.current:undefined,studyInsightData=studyInsightContext?.data;
  function verifyScope(){
   if(!studyInsightContext)return;
   const {target,data}=studyInsightContext;
   const current=latestStore.current;
   const rows=selectedCoursesForScope.map(item=>current.courses.find(c=>c.id===item.id&&c.classId===item.classId&&teacherGroupKey(c)===teacherGroupKey(course)&&courseIds(current,user).includes(c.id)&&(!current.school||current.school.courses.some(row=>row.id===c.id))));
   if(rows.some(item=>!item)||target.type==='student'&&!rows.some(item=>item?.id===target.courseId&&studyInterventionStudentIds(current,user,item.id).includes(target.studentId))||
     target.type==='class'&&JSON.stringify(target.classIds)!==JSON.stringify([...new Set(rows.map(item=>item?.classId))]))throw new StudyInsightDraftStaleError();
   const check=teacherAIStudyInsightMultiScopePrompt(current,user,course,rows as Course[],target.type==='student'?{kind:'student',studentId:target.studentId}:{kind:'class'});
   if(!check.hasData||JSON.stringify(check.data)!==JSON.stringify(data))throw new StudyInsightDraftStaleError();
  }
  if(teachingQuestionTooLong(turnMode,inputQuestion??question)){
   if(inputQuestion!==undefined)setFeedback(translate('教学问题过长，请缩短后发送。'));
   return;
  }
  if(!q||!verifyStudyInsight(q,turnMode,insightDraft,insightNeedsRefresh))return;
  const schoolReview=store.school&&qaRequest;
  const formalTeaching=!!store.school&&['备课','出题','批阅','答疑'].includes(turnMode);
  const retry=formalTeaching?null:await checkPrevious(true);
  if(retry===false||!mounted.current)return;
  if(retry&&(retry.mode!==turnMode||retry.prompt!==q)){setFeedback('上次教学请求尚未确认，请先核对记录。');return}
  const turnRoute=resolveModelRoute(store,user,teachingScenes[turnMode],course.id,true);
  if(turnRoute.modelId===undefined){if(store.school||retry||inputQuestion||turnMode==='学情分析'||continuationContextRef.current||turnMode==='批阅'){setFeedback(turnRoute.error||'当前没有可用的教学模型，请检查模型配置。');return}await sendLocal();return}
  const selectedModel=store.models.find(m=>m.id===turnRoute.modelId),connection=selectedModel&&modelConnection(selectedModel);
  const rates=selectedModel&&modelPointRates(store,selectedModel.id);

  const modelError=turnRoute.error||(!selectedModel||!connection?'暂无可用模型':!rates?'模型尚未配置输入和输出积分费率':'');
  if(activeOperation.current||!q||((turnMode!=='学情分析'||isReviewTurn)&&!sources.length))return;
  if(modelError||!selectedModel||!connection||!rates){setFeedback(modelError||'模型配置不可用。');return}

  if(contentBlocked(store,q,'对话输入')){setFeedback('问题未通过内容安全规则。');return}
  const token=++operation.current,controller=new AbortController();abortRef.current=controller;
  activeOperation.current=true;keepTurnRunning.current=true;setBusy(true);setFeedback('');
  try{
   const contextLimits=turnMode==='出题'?{maxChars:6000,maxHits:10,excerptChars:700,maxPerSection:3}:turnMode==='批阅'?{maxChars:5000,maxHits:8,excerptChars:700,maxPerSection:2}:turnMode==='答疑'?{maxChars:5500,maxHits:8,excerptChars:700,maxPerSection:2}:prepContextLimits;
   const isCoverageCheck=turnMode==='备课'&&isTeachingCoverageQuestion(q),isStudentGuide=turnMode==='备课'&&isStudentLearningGuide(q),isContinuation=!!continuationContextRef.current;
   const isStudentPrompts=(turnMode==='答疑'||turnMode==='备课')&&isStudentPromptRequest(turnMode,q),isMaterialRevision=turnMode==='备课'&&teachingIntent('备课',q)==='material-revision';
   const loaded=turnMode==='学情分析'&&!isReviewTurn?{hits:[],unavailable:[],coverageScope:undefined}:await loadSelected(token,q,contextLimits,!!schoolPrep||isCoverageCheck||isStudentGuide||isStudentPrompts||isMaterialRevision||turnMode==='备课'&&isContinuation,store,schoolPrep?prepOrderedSources:sources);
   if(operation.current!==token)return;
   const {hits,coverageScope}=loaded;
   if(!hits.length&&(turnMode!=='学情分析'||isReviewTurn)){setFeedback('所选资料没有可读取的原文，请检查文件。');return}
   verifyScope();
   const publishedQA=turnMode==='答疑'&&!citation?resolvePublishedCourseQA(store,user,course.id,q):undefined;
   const messages=teachingMessages(turnMode,q,hits,store.school||turnMode==='学情分析'||turnMode==='批阅'?[]:visibleCourseChats(store,user,course.id).filter(h=>h.mode===scene[turnMode]&&h.time>(clearedPageAt[turnMode]||0)&&h.sources.every(s=>selectedNames.has(s))),publishedQA?{question:publishedQA.qaRef.question,answer:publishedQA.answer}:undefined,draftContext,coverageScope,turnMode==='学情分析'||turnMode==='批阅'?undefined:continuationContextRef.current,studyInsightData);
   const estimate=teachingQuote(messages,rates),wallet=store.personal[user.id];
   const available=wallet?Math.min(wallet.points,spendablePoints(wallet.ledger)):0;
   if(!formalTeaching&&available<estimate){setFeedback('可用积分不足，预计需 '+estimate.toFixed(4)+' 积分。');return}
   const coveragePurpose=isStudentGuide?'将按章节整理课程资料片段，用于生成学生自学讲解。':isStudentPrompts?'将结合已选资料生成学生端快捷问题。':isMaterialRevision?'将结合上一条核查报告和已选资料修订内容。':isContinuation?'将把原课程资料和上一条 AI 回复一并交给模型继续处理。':'本次将检查';
   const coverageNotice=coverageScope?`${coveragePurpose} ${coverageScope.fileCount} 份可读取资料、${coverageScope.sectionCount} 个章节，发送 ${coverageScope.sentChunks}/${coverageScope.totalChunks} 个文本片段。${coverageScope.exhaustive?'本次已覆盖提取出的全部文本。':'资料较长，本次为均匀抽样，生成内容只能覆盖本次已提取的部分。'}${loaded.unavailable.length?`另有 ${loaded.unavailable.length} 份资料无法读取，未纳入本次生成。`:''}`:'';
   const confirmation=coverageNotice|| (studyInsightData?'将当前教学范围内的统计数据发送至教学模型，请核对分析范围。':insightDraft?'将匿名课程汇总数据发送至当前教学模型进行分析，不包含学生姓名、个人记录或对话。':turnMode==='学情分析'&&!isReviewTurn?'将手工输入的问题发送至教学模型，请先移除个人信息。':'生成教学内容？所选原文将发送至平台模型服务。');
    if((schoolReview||retry||!qaRequest)&&!window.confirm((retry?'上次请求暂无回执，将使用原编号重试。':'')+confirmation+' 预估 '+estimate.toFixed(4)+' 积分，实际按返回用量结算。继续吗？'))return;
    // Recheck the same draft immediately before external handoff as well as
    // before model selection. A changed roster/permissions/date needs review.
    if(!verifyStudyInsight(q,turnMode,insightDraft,insightNeedsRefresh))return;
    if(!batchSend)setQuestionPromptPickerOpen(false);if(!qaRequest)replaceQuestion('');setCitation(undefined);setProgress(null);setPendingTurn({question:qaRequest?.question||q,mode:isReviewTurn?'AI 复习':turnMode});setBackgroundGenerating(true);setFeedback('');
   const current=latestStore.current,linkedWork=turnMode==='批阅'?(homeworkWorkId!==undefined&&scopedState(current,user).works.some(w=>w.id===homeworkWorkId&&w.courseId===course.id&&w.status==='待批阅')?homeworkWorkId:reviewWorkId!==undefined&&q===reviewContextQuestion&&scopedState(current,user).works.some(w=>w.id===reviewWorkId&&w.courseId===course.id&&w.status==='待批阅')?reviewWorkId:undefined):undefined;
   const request:TeachingRequest={id:schoolReview?await qaDraftId(schoolReview.requestIds):retry?.id??crypto.randomUUID(),userId:user.id,courseId:course.id,mode:turnMode,
    question:qaRequest?.question||q,prompt:q,hits,modelId:selectedModel.id,modelFingerprint:JSON.stringify(selectedModel),qaRequest,
    prepDraft:draftContext,...(schoolPrep?{prepStage:schoolPrep.prepStage,...(schoolPrep.prepRef?{prepRef:schoolPrep.prepRef}:{})}:{}),coverageScope,studyInsightData,homeworkWorkId:linkedWork,studyInsightTarget:studyInsightContext?.target,
    studyInsightKind:turnMode==='学情分析'&&!isReviewTurn?(insightDraft?'summary':'manual'):undefined};
   const result=await requestTeachingAI(store,user,selectedModel,request,messages,controller.signal,retry,()=>{
    verifyScope();
    if(insightDraft&&(!mounted.current||!studyInsightDraftCurrent(latestStore.current,user,course,insightDraft)))throw new StudyInsightDraftStaleError();
    const current=latestStore.current;
    // Campus refreshes may replace the outer Store just to refresh assignments.
    // For a stage or typed batch keep the original school authority, exact
    // selected material versions, route, model and price; ignore only a
    // semantically unrelated Store copy. The gateway still rechecks access.
    const boundSchoolTask=!!store.school&&(!!schoolPrep||batchSend);
    const unchangedSchoolTask=boundSchoolTask&&current.school===store.school&&
     (schoolPrep?schoolPrep.scope===currentPrepScope.current:quizBatchScopeRef.current===quizBatchScope)&&
     exactSelectedSources(current)&&JSON.stringify(resolveModelRoute(current,user,teachingScenes[turnMode],course.id,true))===JSON.stringify(turnRoute)&&
     JSON.stringify(current.models.find(model=>model.id===selectedModel.id))===JSON.stringify(selectedModel)&&
     JSON.stringify(modelPointRates(current,selectedModel.id))===JSON.stringify(rates)&&!contentBlocked(current,q,'对话输入');
    if(!mounted.current||operation.current!==token||(boundSchoolTask?!unchangedSchoolTask:current!==store))throw Error('课程或数据已变化，本次未发送。请重新核对。');
   });
   if(operation.current!==token)return;
   if(store.school&&formalTeaching){
    creditsChanged();
    if(schoolReview)await verifyQAQueue(store.school,course.id,schoolReview.requestIds,schoolReview.question,controller.signal);
    const current=latestStore.current;
    if(!mounted.current||current.school!==store.school||operation.current!==token)return;
    if(!isTeachingTurnCommitted(current,user,request)){
     const next=commitTeachingTurn(current,user,{...request,result},{remoteAccountCredits:true});
     if(next===current)throw Error('课程、原件或模型已变更，请核对用量及原请求。');
     latestStore.current=next;
     setStore(next);
    }
    setHistoryLimit(20);
    forgetCourseTurn(store.school,course.id,request.id);
    setFeedback(schoolReview?'已生成答疑草稿，请核对后再启用。':'教学内容已生成，可通过原任务核对用量与结果。');
    return latestStore.current.personal[user.id].courseChats?.find(m=>m.teachingRequestId===request.id)?.teachingResult;
   }
   const answer=await recovery.finish(request,result);
   if(turnMode==='备课'&&draftContext===prepDraftContextRef.current)prepDraftContextRef.current=undefined;
   if(continuationContextRef.current){continuationContextRef.current=undefined;setContinuationTime(null)}
   setHistoryLimit(20);
   if(mounted.current)setFeedback(loaded.unavailable.length?'已生成，部分资料无法读取。':'教学内容已生成，已保存到课程对话。');
   return answer;
  }catch(e){if(mounted.current&&operation.current===token){if(!qaRequest&&!questionRef.current?.value.trim()){studyInsightContextRef.current=studyInsightContext;schoolPrepSelection.current=schoolPrep;setQuestion(q);setStudyInsightDraft(insightDraft);if(e instanceof StudyInsightDraftStaleError)setStudyInsightRefreshNeeded(true)}setFeedback(controller.signal.aborted?'已停止等待。模型服务可能已处理请求。':e instanceof StudyInsightDraftStaleError?translate(e.message):e instanceof Error?e.message:'生成失败，请重试。')}}
  finally{if(operation.current===token){keepTurnRunning.current=false;activeOperation.current=false;if(mounted.current){recovery.refresh();setBusy(false);setBackgroundGenerating(false);setPendingTurn(null);setProgress(null)}abortRef.current=null}}
 }
 function aiDraftStudentQuestion(studentQuestion:string,requestIds:string[]){
  setToolsOpen(false);setMode('答疑');setAIReviewMode(false);
  const prompt=teacherQAPrompt(studentQuestion);
  void send(prompt,'答疑',{question:studentQuestion,requestIds});
 }
 async function publishReviewedQuestion(m:{time:number;qaRequest?:{question:string;requestIds:string[]};teachingResult?:TeachingResult;a:string}){
  if(!m.qaRequest)return;
  const answer=(qaReviewAnswers[m.time]??m.teachingResult?.answer??m.a).trim(),questionText=m.qaRequest.question.trim();
  if(!questionText||!answer){setFeedback('请补全标准答案后再启用。');return}
  if(store.school){
   try{
    await publishReviewedQA(store,course.id,m.qaRequest.requestIds,questionText,answer);
    setFeedback('审核通过：标准答案已启用，关联学生疑问已处理。');
    notify('标准答案已启用，关联学生疑问已处理。');
   }catch(e){setFeedback(qaErrorMessage(e))}
   return;
  }
  const scope=canManageSharedCourseQA(store,user,course.id)?'course':'class',normalized=normalizeCourseQAQuestion(questionText);
  const existing=teacherCourseQA(store,user,course.id).find(row=>(row.scope==='course'?'course':'class')===scope&&normalizeCourseQAQuestion(row.question)===normalized);
  let next=saveCourseQA(store,user,course.id,{id:existing?.id,scope,question:questionText,answer,tags:existing?.tags||[],enabled:true});
  if(next===store){setFeedback('标准答案未能启用，请检查问答权限或重复问题。');return}
  const idsByCourse=new Map<number,string[]>();
  for(const id of m.qaRequest.requestIds){const row=(next.courseQARequests||[]).find(item=>item.id===id&&!item.handledAt);if(row)idsByCourse.set(row.courseId,[...(idsByCourse.get(row.courseId)||[]),id])}
  for(const [linkedCourseId,ids] of idsByCourse)next=handleCourseQARequests(next,user,linkedCourseId,ids);
  const previous=latestStore.current;persistEditorStore(next,previous);latestStore.current=next;setStore(next);setFeedback('审核通过：标准答案已启用，关联学生疑问已处理。');notify('标准答案已启用，关联学生疑问已处理。');
 }
 async function markReviewedQuestionHandled(m:{qaRequest?:{requestIds:string[]}}){
  if(!m.qaRequest)return;
  if(store.school){
   try{
    await saveSchoolQARequest(store.school,course.id,{action:'handle',ids:m.qaRequest.requestIds});
    notify('已标记为处理，不会发布课程标准答案。');
   }catch(e){setFeedback(qaErrorMessage(e))}
   return;
  }
  const idsByCourse=new Map<number,string[]>();
  for(const id of m.qaRequest.requestIds){const row=(store.courseQARequests||[]).find(item=>item.id===id&&!item.handledAt);if(row)idsByCourse.set(row.courseId,[...(idsByCourse.get(row.courseId)||[]),id])}
  let next=store;for(const [linkedCourseId,ids] of idsByCourse)next=handleCourseQARequests(next,user,linkedCourseId,ids);
  if(next===store){setFeedback('没有可处理的疑问，可能已经被处理。');return}
  persistEditorStore(next,store);latestStore.current=next;setStore(next);notify('已标记为处理，不会发布课程标准答案。');
 }
 function saveDraft(destination:'note'|'product'|'knowledge'|'publish'='note',settings?:{studentPrompts:StudentPrepPrompt[]}){
  if(!draft)return;
  if(store.school){notify('未保存。当前笔记、分身知识库和学生发布不能保留这笔教学任务的原件授权；请在「核对教学任务」中查看原回复。');return}
  const editablePrompts=settings?.studentPrompts||savedDraft?.studentPrompts,promptOnly=savedDraft?.studentScene==='课堂答疑'&&editablePrompts?.length===3,saveContent=promptOnly&&editablePrompts?classroomPromptContent(editablePrompts):draft.content;
  if(destination==='product'||destination==='knowledge'){
   if(destination==='knowledge'&&!selectedAvatarKnowledgeBase){setAvatarKnowledgeTargetId(String(savedKnowledgeAvatarId??courseAvatarId??''));setAvatarKnowledgeBaseId('');setAvatarKnowledgeOpen(true);notify('先选择目标分身和知识库，关闭后再点“保存为分身知识库”即可直接保存。');return}
   const artifactType=savedDraft?.contentKind==='studio'?'教学内容':savedDraft?.studentScene==='课堂答疑'?'课堂方案':savedDraft?.studentScene==='课前预习'?'教案':'教学内容',sourceId=savedDraft?.sourceId||'outline:'+crypto.randomUUID();
   const next=saveTeachingArtifact(store,user,{sourceId,artifactType,title:draft.title,content:saveContent,courseId:course.id,materials:draftSources,sourceVersions:savedDraft?.versions,...(savedDraft?.studioOutput?{studio:savedDraft.studioOutput}:{})});
   const item=artifactsFor(next,user).find(a=>a.kind==='教学产物'&&a.sourceId===sourceId&&a.courseId===course.id&&a.artifactType===artifactType);
   if(!item){notify('保存失败，请检查内容与课程资料授权。');return}
   if(destination==='knowledge'){
    const base=selectedAvatarKnowledgeBase!;
    const previous=base.entries.find(entry=>entry.sourceType==='学习产物'&&entry.sourceId===item.id),needsRefresh=!!previous&&!!knowledgeRefreshSource(next,user,base.id,previous.id),included=previous?(needsRefresh?refreshKnowledgeEntry(next,user,base.id,previous.id,previous.updatedAt):next):addKnowledgeEntry(next,user,base.id,{sourceType:'学习产物',sourceId:item.id});
    if(included===next&&(!previous||needsRefresh)){persistEditorStore(next,store);latestStore.current=next;setStore(next);notify('教学产物已保存，但未能纳入分身知识库，请检查知识库授权。');return}
    persistEditorStore(included,store);latestStore.current=included;setStore(included);setDraft(null);setSavedDraft(null);notify(previous?(needsRefresh?'教学产物已更新到分身知识库。':'教学产物已在分身知识库中。'):'已保存为教学产物并纳入分身知识库。');return;
   }
   persistEditorStore(next,store);latestStore.current=next;setStore(next);setDraft(null);setSavedDraft(null);notify('已保存为教学产物。');return;
  }
  const next=saveLearningNote(store,user,{...draft,content:saveContent,id:destination==='publish'?savedDraft?.noteId:undefined,courseId:course.id,classIds:destination==='publish'?savedDraft?.classIds||[course.classId]:[course.classId],studentIds:destination==='publish'?savedDraft?.studentIds:undefined,origin:'课程对话',sourceMaterials:draftSources,sourceVersions:savedDraft?.versions,studioOutput:savedDraft?.contentKind==='studio'?savedDraft.studioOutput:undefined,publishedForStudents:destination==='publish',studentScene:savedDraft?.studentScene||'课前预习',studentDisplayMode:'supplement',studentPrompts:editablePrompts});
  if(next===store){notify('保存失败，请检查内容与课程资料授权。');return}
  setStore(next);setDraft(null);setSavedDraft(null);notify(destination==='publish'?`已发布给当前班级，学生${savedDraft?.studentScene||'课前预习'}场景可查看。`:'已保存为教师备课笔记，尚未发布给学生。');
 }
  function saveTeachingChatEdit(){
   if(!draft||savedDraft?.chatTime===undefined)return;
   if(store.school){notify('正式教学回执不可覆盖；原回复仍可在「核对教学任务」查看。');return}
   const personal=store.personal[user.id],chat=personal?.courseChats?.find(item=>item.courseId===course.id&&item.time===savedDraft.chatTime);
   if(!personal||!chat){notify('原回答已不可用，请刷新后重试。');return}
   const activeEditor=savedDraft.contentKind==='lesson'?teachingLessonEditorRef.current:savedDraft.contentKind==='review'?teachingReviewEditorRef.current:teachingReplyEditorRef.current;
   const editedContent=activeEditor?editableHtmlToMarkdown(activeEditor):draft.content;
   if(!editedContent.trim()){notify('内容不能为空，请先填写后再保存。');return}
   const teachingResult=chat.teachingResult;
    if(savedDraft.contentKind==='studio'){
     const output=savedDraft.studioOutput;if(!output?.cards?.length){notify('Studio 成果内容为空，请重新生成后再保存。');return}
     const title=draft.title.trim().slice(0,120),content=studioOutputText(output),materials=draftSources.filter(name=>course.materials.includes(name)),sourceVersions=Object.fromEntries(materials.map(name=>[name,savedDraft.versions[name]]));
     const updatedChat:import('./identity').CourseChat={...chat,a:`已生成 ${output.kind==='知识卡片与学习笔记'?'知识卡片':output.kind}，共 ${output.cards.length} 项。`,studioOutput:output};
     let next:Store={...store,personal:{...store.personal,[user.id]:{...personal,courseChats:personal.courseChats!.map(item=>item.courseId===course.id&&item.time===savedDraft.chatTime?updatedChat:item)}}};
     next=saveTeachingArtifact(next,user,{sourceId:'reply:'+chat.time,artifactType:'教学内容',title,content,courseId:course.id,materials,sourceVersions,studio:output});
     if(!artifactsFor(next,user).some(item=>item.kind==='教学产物'&&item.sourceId==='reply:'+chat.time&&item.courseId===course.id&&item.studio?.kind===output.kind)){notify('成果未能同步到教学产物，请检查课程资料后重试。');return}
     try{persistEditorStore(next,store);latestStore.current=next;setStore(next);setDraft(null);setSavedDraft(null);notify('Studio 成果已保存到教学产物，并同步更新会话。')}catch(error){notify(error instanceof Error?error.message:'Studio 成果保存失败，请重试。')}
     return;
    }
   if(savedDraft.contentKind==='prompts'){
    const promptDraft=savedDraft.promptDraft||[];
    if(!teachingResult||promptDraft.length!==3||promptDraft.some(row=>!row.label.trim()||!row.prompt.trim()||!row.answer?.trim())){notify('请补全三条快捷问题及各自的教师参考答案。');return}
    const updated:import('./identity').CourseChat={...chat,teachingResult:{...teachingResult,studentPrompts:promptDraft.map(row=>({label:row.label.trim(),prompt:row.prompt.trim(),answer:row.answer!.trim()}))}};
    const next={...store,personal:{...store.personal,[user.id]:{...personal,courseChats:personal.courseChats!.map(item=>item.courseId===course.id&&item.time===savedDraft.chatTime?updated:item)}}};
    try{persistEditorStore(next,store);latestStore.current=next;setStore(next);setDraft(null);setSavedDraft(null);notify('三条快捷问题和参考答案已更新到原回复。')}catch(error){notify(error instanceof Error?error.message:'原回复保存失败，请重试。')}
    return;
   }
   const editedLesson=savedDraft.contentKind==='reply'&&savedDraft.lessonContent!==undefined&&teachingLessonEditorRef.current?editableHtmlToMarkdown(teachingLessonEditorRef.current):savedDraft.lessonContent;
   if(savedDraft.lessonContent!==undefined&&!editedLesson?.trim()){notify('学生学习资料正文不能为空，请填写后再保存。');return}
    const isCoverageEdit=savedDraft.contentKind==='review'&&teachingIntent('备课',chat.q)==='coverage';
    const updated:import('./identity').CourseChat={...chat,...(savedDraft.contentKind==='review'&&teachingResult?{...(isCoverageEdit?{a:editedContent}:{}),teachingResult:{...teachingResult,review:editedContent,...(isCoverageEdit?{answer:editedContent}:{})}}:savedDraft.contentKind==='lesson'&&teachingResult?{...(teachingResult.lesson===chat.a?{a:editedContent}:{}),teachingResult:{...teachingResult,lesson:editedContent}}:{a:editedContent,...(teachingResult?{teachingResult:{...teachingResult,answer:editedContent,...(editedLesson!==undefined?{lesson:editedLesson}:{})}}:{})})};
   const next={...store,personal:{...store.personal,[user.id]:{...personal,courseChats:personal.courseChats!.map(item=>item.courseId===course.id&&item.time===savedDraft.chatTime?updated:item)}}};
   try{persistEditorStore(next,store);latestStore.current=next;setStore(next);setDraft(null);setSavedDraft(null);notify('已直接更新原 AI 回答。')}catch(error){notify(error instanceof Error?error.message:'原回答保存失败，请重试。')}
  }
  function deleteEditedDraft(){
  const chatTime=savedDraft?.chatTime,publishedNoteId=savedDraft?.wasPublished?savedDraft.noteId:undefined;
  if(store.school&&!publishedNoteId){setDraft(null);setSavedDraft(null);notify('已关闭编辑，原教学回执未删除。');return}
  if(publishedNoteId){const note=notesFor(store,user).find(item=>item.id===publishedNoteId);if(!note)return;void deletePublishedStudentNote(note).then(()=>{if(mounted.current&&!notesFor(latestStore.current,user).some(item=>item.id===publishedNoteId)){setDraft(null);setSavedDraft(null)}});return}
  if(!window.confirm(chatTime?'确定删除这条教学对话？它会从当前课程会话中移除；已单独保存的笔记或教学产物不会删除。':'确定删除这份未保存草稿？'))return;
  if(chatTime){const personal=store.personal[user.id];if(personal){const next={...store,personal:{...store.personal,[user.id]:{...personal,courseChats:(personal.courseChats||[]).filter(item=>item.courseId!==course.id||item.time!==chatTime)}}};persistEditorStore(next,store);latestStore.current=next;setStore(next)}}
  setDraft(null);setSavedDraft(null);notify(chatTime?'已删除这条教学对话。':'已删除草稿。');
 }
 async function deletePublishedStudentNote(note:import('./learning-notes').LearningNote){
  if(promptWrite.current||!window.confirm(`确定撤回并删除「${note.title}」？删除后学生将无法再查看。`))return;
  const previous=latestStore.current;
  const next=removeLearningNote(previous,user,note.id);if(next===previous){notify('删除失败，请检查课程权限。');return}
  promptWrite.current=true;setPromptPublishing(true);
  try{
   const saved=await persistResourceEdit(next,previous);latestStore.current=saved;setStore(saved);
   if(mounted.current){setStudentMaterialPreviewId(id=>id===note.id?null:id);notify('已撤回并删除转发资料。')}
   // The attachment may be referenced from other records; withdrawal itself
   // only removes the publication, not shared durable media.
  }catch(e){if(mounted.current)notify(e instanceof Error?e.message:'保存失败，请重试')}
  finally{promptWrite.current=false;if(mounted.current)setPromptPublishing(false)}
 }
 async function forwardGeneratedImage(message:CourseChat){
  if(latestStore.current.school){notify('校园课程尚未开放图片转发。');return}
  const source=message.imageAttachment;if(!source)return;
  const current=latestStore.current,existing=notesFor(current,user).find(note=>note.courseId===course.id&&note.publishedForStudents===true&&note.chatSnapshot?.time===message.time&&note.attachments?.some(attachment=>attachment.name===source.name));
  if(existing){notify('这张图片已经转发给学生。');return}
  let attachment:ChatAttachment|undefined;
  try{
   attachment=await copyChatAttachment(source);
   if(!mounted.current||current!==latestStore.current){await removeChatAttachment(attachment.id);notify('课程或会话已变化，图片未转发。');return}
   const classIds=[...new Set(selectedCoursesForScope.map(item=>item.classId))],studentScene:import('./identity').LearningMode=message.mode===scene['备课']?'课前预习':message.mode===scene['答疑']?'课堂答疑':message.mode===scene['批阅']?'作业辅导':message.mode===scene['出题']?'考前冲刺':'课后复习';
   const topic=message.q.replace(/^帮我生成一张\s*/,'').replace(/的学习图片\s*$/,'').trim(),title=(course.name+' · '+(topic?topic+'学习图片':'课程学习图片')).slice(0,120);
   const next=saveLearningNote(current,user,{title,content:'教师生成的课程学习图片。',courseId:course.id,classIds,attachments:[attachment],origin:'课程对话',chatSnapshot:message,publishedForStudents:true,studentScene,studentDisplayMode:'supplement'});
   if(next===current){await removeChatAttachment(attachment.id);notify('转发失败，请检查课程与班级权限后重试。');return}
   persistEditorStore(next,current);latestStore.current=next;setStore(next);notify(`图片已转发给${classIds.map(id=>store.classes.find(item=>item.id===id)?.name||id).join('、')}学生。`);
  }catch(error){if(attachment)void removeChatAttachment(attachment.id);notify(error instanceof Error?error.message:'图片转发失败，请重试。')}
 }
 function findDraftSourceChat(content:string,sourceId?:string,chatSnapshot?:import('./identity').CourseChat){
  const chats=store.personal[user.id]?.courseChats?.filter(item=>item.courseId===course.id)||[];
  if(chatSnapshot){const current=chats.find(item=>item.time===chatSnapshot.time);if(current)return current}
  const sourceTime=sourceId?.match(/^reply:(\d+)$/)?.[1];
  if(sourceTime){const current=chats.find(item=>item.time===Number(sourceTime));if(current)return current}
  const normalize=(value:string)=>value.toLowerCase().replace(/[`*_#>\[\]{}()\s，。；：、？！,.!?…·—-]/g,'');
  const similarity=(left:string,right:string)=>{const a=normalize(left),b=normalize(right);if(a===b)return 1;if(Math.min(a.length,b.length)<80)return 0;const grams=(value:string)=>new Set(Array.from({length:value.length-1},(_,index)=>value.slice(index,index+2)));const aa=grams(a),bb=grams(b);let common=0;for(const gram of aa)if(bb.has(gram))common++;return 2*common/(aa.size+bb.size)};
  const target=content.trim(),candidates=chats.flatMap(chat=>[chat.teachingResult?.lesson,chat.teachingResult?.review,chat.teachingResult?.answer,chat.a].filter((value):value is string=>!!value).map(value=>({chat,score:similarity(target,value)}))).sort((a,b)=>b.score-a.score||b.chat.time-a.chat.time);
  return candidates[0]?.score>=0.68?candidates[0].chat:undefined;
 }
 function draftKindForChat(chat:import('./identity').CourseChat,content:string):'reply'|'review'|'lesson'{
  const normalize=(value:string)=>value.toLowerCase().replace(/[`*_#>\[\]{}()\s，。；：、？！,.!?…·—-]/g,'');
  const similarity=(value:string)=>{const a=normalize(content),b=normalize(value);if(a===b)return 1;if(Math.min(a.length,b.length)<80)return 0;const grams=(text:string)=>new Set(Array.from({length:text.length-1},(_,index)=>text.slice(index,index+2)));const aa=grams(a),bb=grams(b);let common=0;for(const gram of aa)if(bb.has(gram))common++;return 2*common/(aa.size+bb.size)};
  if(chat.teachingResult?.lesson&&similarity(chat.teachingResult.lesson)>=0.55)return 'lesson';
  if(chat.teachingResult?.review&&similarity(chat.teachingResult.review)>=0.55)return 'review';
  return 'reply';
 }
 function revealDraftSourceChat(chat:import('./identity').CourseChat){const index=messages.findIndex(item=>item.time===chat.time);if(index>=0)setHistoryLimit(current=>Math.max(current,messages.length-index))}
 async function editPublishedStudentNote(note:import('./learning-notes').LearningNote){
  try{note=await loadNoteBody(store,user,note)}catch{notify('笔记已变更或无法读取，请刷新后重试。');return}
  if(!mounted.current||latestStore.current!==store)return;
  const materials=(note.sourceMaterials||[note.material||'']).filter(name=>name&&course.materials.includes(name)),content=note.attachments?.some(attachment=>/\.(png|jpe?g|gif|webp|bmp)$/i.test(attachment.name))&&note.content.startsWith('教师生成的课程学习图片。')?note.content.replace(/\n\s*生成请求：[\s\S]*$/,'').trim():note.content,title=note.title,sourceChat=findDraftSourceChat(content,undefined,note.chatSnapshot);
  if(sourceChat)revealDraftSourceChat(sourceChat);
  setDraftSources(materials);setSavedDraft({title,content,sources:materials,versions:note.sourceVersions||{},sourceId:'published-note:'+note.id,noteId:note.id,wasPublished:true,classIds:note.classIds,studentIds:note.studentIds,studentScene:learningNoteScene(note),studentPrompts:note.studentPrompts,...(note.studioOutput?{contentKind:'studio' as const,studioOutput:note.studioOutput,...(sourceChat?{chatTime:sourceChat.time}:{})}:sourceChat?{chatTime:sourceChat.time,contentKind:draftKindForChat(sourceChat,content)}:{})});setDraft({title,content});
 }
  function openTeachingMessageDraft(m:import('./identity').CourseChat){
  setReviewSend(null);
  if(m.studioOutput){const content=studioOutputText(m.studioOutput),title=course.name+' · '+(m.studioOutput.kind==='知识卡片与学习笔记'?'知识卡片':m.studioOutput.kind);const materials=m.sources.filter(name=>course.materials.includes(name));setDraftSources(materials);setSavedDraft({title,content,contentKind:'studio',studioOutput:m.studioOutput,sources:materials,versions:m.sourceVersions||{},sourceId:'reply:'+m.time,chatTime:m.time,studentScene:'课后复习'});setDraft({title,content});return}
  const isPromptReply=m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q),promptDraft=isPromptReply?classroomPromptDetailsForReply(m.teachingResult,m.a):undefined;
  if(promptDraft?.length===3){const content=m.teachingResult?.answer||m.a,title=course.name+' · 学生端快捷问题';setDraftSources(m.sources.filter(name=>course.materials.includes(name)));setSavedDraft({title,content,contentKind:'prompts',promptDraft,sources:m.sources.filter(name=>course.materials.includes(name)),versions:m.sourceVersions||{},sourceId:'reply:'+m.time,chatTime:m.time,studentScene:'课堂答疑'});setDraft({title,content});return}
    const coverageEdit=m.mode===scene['备课']&&teachingIntent('备课',m.q)==='coverage',lessonEdit=m.mode===scene['备课']&&!!m.teachingResult?.lesson,contentKind=lessonEdit?'lesson':m.mode===scene['备课']&&m.teachingResult?.review&&!m.teachingResult?.lesson?'review':'reply',content=contentKind==='lesson'?m.teachingResult!.lesson!:contentKind==='review'?(coverageEdit?sanitizeCoverageReview(m.teachingResult?.answer||m.a):m.teachingResult!.review!):m.a,title=teachingOutlineTitle(content,course.name),materials=m.sources.filter(name=>course.materials.includes(name)),versions=m.sourceVersions||{};
   setDraftSources(materials);setSavedDraft({title,content,contentKind,...(contentKind==='reply'&&m.teachingResult?.lesson?{lessonContent:m.teachingResult.lesson}:{}),sources:materials,versions,sourceId:'reply:'+m.time,chatTime:m.time,studentScene:(Object.values(scene).includes(m.mode as typeof scene[keyof typeof scene])?m.mode:'课后复习') as import('./identity').LearningMode});setDraft({title,content});
 }
 function openTeachingQAReview(m:import('./identity').CourseChat){
  const structured=m.teachingResult?.studentPrompts;
  const raw=m.q.includes(classroomPromptGenerationPrefix)?parseGeneratedClassroomPrompts(m.a):[];
  const rows=structured?.length===3?structured.map(p=>({question:p.prompt,answer:p.answer||'',selected:true})):
   raw.length===3?raw.map(p=>({question:p.prompt,answer:'',selected:true})):[{question:m.q.slice(0,300),answer:m.teachingResult?.answer||m.a,selected:true}];
  setQAPreview({time:m.time,source:m.teachingResult?.citations.map(hit=>hit.material+' · '+hit.label).join('；')||m.sources.join('；')||'教学工作台 AI 答疑',rows});
 }
 function saveTeachingQAPreview(){
  if(!qaPreview)return;
  const items=qaPreview.rows.filter(r=>r.selected).map(r=>({question:r.question.trim(),answer:r.answer.trim()}));
  if(!items.length||items.some(r=>!r.question||!r.answer))return;
  setQAScopeDialog({source:qaPreview.source,items,scope:'class'});setQAPreview(null);
 }
 function addClassroomPromptsToQA(m:import('./identity').CourseChat){
  const promptRows=savedDraft?.chatTime===m.time&&savedDraft.contentKind==='prompts'?savedDraft.promptDraft:classroomPromptDetailsForReply(m.teachingResult,m.a);
  if(promptRows?.length!==3||promptRows.some(row=>!row.prompt.trim()||!row.answer?.trim())){notify('请先补全三条快捷问题的教师参考答案，再加入问答库。');return}
  const items=promptRows.map(row=>({question:row.prompt.trim(),answer:row.answer!.trim()}));
  setQAScopeDialog({items,source:m.teachingResult?.citations.map(hit=>hit.material+' · '+hit.label).join('；')||m.sources.join('；')||'教学工作台 AI 答疑',scope:'class'});
 }
 function confirmClassroomPromptsQAJoin(){
  if(!qaScopeDialog||qaScopeDialog.scope==='course'&&!qaSharedAllowed)return;
  const {items,source,scope}=qaScopeDialog;onCreateQA({...items[0],items,source,scope,courseId:course.id});setQAScopeDialog(null);
 }
 function startFreshTeachingTask(){setStudioContinuation(undefined);schoolPrepSelection.current=undefined;continuationContextRef.current=undefined;setContinuationTime(null);prepDraftContextRef.current=undefined}
 function continueFromStudio(r:StudioRecord){
  if(activeOperation.current||quizBatchRunningRef.current||!r.artifact||!store.school)return;
  const refs=r.plan.sourceRefs??[];
  if(!refs.length||!refs.every(ref=>{
   const asset=course.materialAssets?.[ref.material],school=asset?.school;
   return course.materials.includes(ref.material)&&asset?.id===ref.fileId&&school?.resourceId===ref.edition&&school?.revision===ref.revision;
  })){setFeedback('原资料已更新或不可用，不能带入旧成果；请核对当前资料。');return}
  const nextMode=modes.find(m=>teachingScenes[m]===r.plan.deckMode);
  if(!nextMode){setFeedback('原教学场景不可用。');return}
  startFreshTeachingTask();setStudioContinuation(r);setMode(nextMode);setAIReviewMode(false);setQuestionPromptPickerOpen(false);
  setPrepPromptPickerOpen(false);setStudyInsightDraft(undefined);setStudyInsightRefreshNeeded(false);studyInsightContextRef.current=undefined;
  setSources(refs.map(ref=>ref.material));setCitation(undefined);setStudioPickerOpen(false);
  setFeedback(question.trim()?'已带入原 Studio 回复及资料版本，保留输入框中的指令。':'已带入原 Studio 回复及资料版本，请输入下一步处理要求。');
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function continueFromTeachingMessage(m:import('./identity').CourseChat){
  if(quizBatchRunningRef.current)return;
  setStudioContinuation(undefined);
  const nextMode=modes.find(item=>scene[item]===m.mode)||mode,materialNames=m.sources.filter(name=>course.materials.includes(name)&&!!course.materialAssets?.[name]),changedMaterials=materialNames.filter(name=>m.sourceVersions?.[name]&&m.sourceVersions[name]!==course.materialAssets?.[name]?.id);
  if(nextMode!=='学情分析'&&m.sources.length&&!materialNames.length){setFeedback('这条回复使用的课程资料当前不可用，请先恢复资料授权或选择仍可读取的原资料。');return}
  if(m.sources.length&&materialNames.length!==m.sources.length)setFeedback('部分原资料当前不可用；继续处理时会带入仍可读取的资料。');else if(changedMaterials.length)setFeedback(`原资料有 ${changedMaterials.length} 份已更新，继续处理将使用当前版本和这条回复。`);else setFeedback(question.trim()?'已带入这条回复和原资料，保留了输入框中已有的指令。':'已带入这条回复和它使用的原资料，请在输入框写下一步处理要求。');
  continuationContextRef.current={question:m.q,answer:m.a,...(m.teachingResult?.review?{review:m.teachingResult.review}:{}),...(m.teachingResult?.lesson?{lesson:m.teachingResult.lesson}:{})};
  setContinuationTime(m.time);setMode(nextMode);setAIReviewMode(nextMode==='学情分析'&&isStudyReviewPlan(m.mode,m.q));setSources(materialNames);setCitation(undefined);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function cancelTeachingContinuation(){continuationContextRef.current=undefined;setContinuationTime(null);setFeedback('已取消继续处理。')}
 function resumeSavedDraft(){if(!savedDraft)return;setDraftSources(savedDraft.sources);setDraft({title:savedDraft.title,content:savedDraft.content})}
 const sourceRow=(name:string)=><div className={'teach-source-row'+(selectedNames.has(name)?' is-selected':'')} key={name}><label><input type="checkbox" checked={selectedNames.has(name)} disabled={busy||quizBatchProgress?.running||!course.materialAssets?.[name]} onChange={()=>toggle(name)}/><span><FileText size={15} aria-hidden="true"/> <span>{name}{!course.materialAssets?.[name]&&<small className="teach-missing-source">未上传原文</small>}</span></span></label><button type="button" aria-label={'预览 '+name} disabled={busy||quizBatchProgress?.running||!course.materialAssets?.[name]} onClick={()=>setPreview({name})}><Eye size={14} aria-hidden="true"/> 预览</button></div>;
 function editQuestion(q:string){if(quizBatchRunningRef.current)return;if(question.trim()&&question!==q&&!window.confirm('用此问题替换当前未发送的内容？'))return;replaceQuestion(q);setFeedback('');requestAnimationFrame(()=>questionRef.current?.focus())}
 function openAIQuestionReview(){
  startFreshTeachingTask();
  setMode('出题');setAIReviewMode(false);replaceQuestion('');setQuestionPromptPickerOpen(true);setQuizSelectedTypes(['单选题']);setQuizCountPerType(1);setQuizDifficulty('进阶');setQuizGenerationScope('教材与实际应用');setQuizOptionCount(4);setQuizSubQuestionCount(2);setQuizCalculationSteps(true);setQuizBatchProgress(null);quizBatchStopRef.current=false;setQuizReviewSourceTime(undefined);setFeedback('选择题型和范围，再点击“生成题目”；其他要求可以写在下方。');setToolsOpen(false);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 // The ordinal is part of the actual teacher request. Repeated equal-size
 // chunks otherwise have the same school business digest and replay the
 // first receipt. A lost reply keeps its exact ordinal and attempt number.
 function batchPrompt(type:QuizType,config:QuizBatchConfig,offset:number,attempt:number){
  const count=Math.min(3,config.count-offset);
  return composeQuizGenerationPrompt([type],{...config,count})+
   `\n本批${type}第 ${offset+1} 至 ${offset+count} 道（共 ${config.count} 道）；补充次序 ${attempt+1}；批次标识 ${config.batchId}。不要重复本批其他题目，不在题干中列出批次标识。`;
 }
 async function runQuizBatch(types:QuizType[],config:QuizBatchConfig,previousCounts:Partial<Record<QuizType,number>>={},attempts:Partial<Record<QuizType,number>>={},originalScope=quizBatchScope){
  if(!types.length||quizBatchRunningRef.current||activeOperation.current||!sources.length)return;
  if(originalScope!==quizBatchScopeRef.current){setFeedback('课程、班级或资料已变化，请重新配置出题范围。');return}
  if(!Number.isInteger(config.count)||config.count<1||config.count*types.length>20){setFeedback('每批最多生成 20 道题。');return}
  if(types.some(type=>teachingQuestionTooLong('出题',batchPrompt(type,config,previousCounts[type]||0,attempts[type]||0)))){setFeedback('出题要求过长，请缩短补充要求后再生成。');return}
  quizBatchRunningRef.current=true;quizBatchStopRef.current=false;
  const returnedByType={...previousCounts},attemptByType={...attempts},failed:QuizType[]=[];
  const snapshot={config,scope:originalScope,attemptByType};
  let done=0,halted=false;
  const current=()=>mounted.current&&!quizBatchStopRef.current&&quizBatchScopeRef.current===originalScope;
  setQuizBatchProgress({total:types.length,done:0,running:true,failedTypes:[],returnedByType,...snapshot});
  try{
   for(let index=0;index<types.length;index++){
    const type=types[index];
    if(!current()){failed.push(...types.slice(index));halted=true;break}
    setQuizBatchProgress(old=>old?{...old,activeType:type}:old);
    while((returnedByType[type]||0)<config.count){
     if(!current()){halted=true;break}
     if(!latestStore.current.school){
      try{await flushLearningWrites();if(!current()){halted=true;break}latestStore.current=currentProject()}
      catch(e){setFeedback(e instanceof Error?e.message:'教学记录尚未保存，请先核对原回执。');halted=true;break}
     }
     const prompt=batchPrompt(type,config,returnedByType[type]||0,attemptByType[type]||0);
     const recovered=()=>visibleCourseChats(latestStore.current,user,course.id).find(m=>m.mode===scene['出题']&&m.q===prompt&&!!m.teachingRequestId)?.teachingResult;
     const result=recovered()??await send(prompt,'出题',undefined,undefined,undefined,true)??recovered();
     if(!current()||!result){halted=true;break}
     const returned=result.quizzes.filter(item=>quizType(item)===type).length;
     if(!returned){attemptByType[type]=(attemptByType[type]||0)+1;break}
     returnedByType[type]=Math.min(config.count,(returnedByType[type]||0)+returned);
     attemptByType[type]=0;
     setQuizBatchProgress(old=>old?{...old,returnedByType:{...returnedByType},attemptByType:{...attemptByType}}:old);
    }
    if((returnedByType[type]||0)<config.count)failed.push(type);else done++;
    if(halted){failed.push(...types.slice(index+1));break}
    setQuizBatchProgress(old=>old?{...old,done,failedTypes:[...failed]}:old);
   }
  }catch(e){
   halted=true;failed.push(...types.filter(type=>(returnedByType[type]||0)<config.count));
   if(mounted.current)setFeedback(e instanceof Error?e.message:'生成失败，请重试。');
  }finally{
   quizBatchRunningRef.current=false;
   if(mounted.current){
    setQuizBatchProgress(old=>old?{...old,running:false,activeType:undefined,done,failedTypes:[...new Set(failed)],returnedByType:{...returnedByType},attemptByType:{...attemptByType}}:old);
    if(quizBatchScopeRef.current!==originalScope){setFeedback('课程、班级或资料已变化，批量生成已停止。')}
    else{replaceQuestion(config.extra);setQuestionPromptPickerOpen(true);
    if(!halted)setFeedback(failed.length?`本批完成；${failed.length} 种题型未完整返回，已成功生成的内容仍保留。可点击“重试未完成题型”。`:`本批 ${types.length} 种题型已完成并分别保存到会话，可逐项审核后加入题库。`);}
   }
  }
 }
 function selectQuizTypes(next:QuizType[]){setQuizSelectedTypes(next);setQuizCountPerType(current=>Math.min(current,Math.max(1,Math.floor(20/Math.max(next.length,1)))))}
 function submitComposer(){
  if(quizBatchRunningRef.current||activeOperation.current||overLimit)return;
  if(studioContinuation){void generateStudioInConversation(studioContinuation);return}
  if(mode==='出题'&&questionPromptPickerOpen&&!continuationContextRef.current){
   if(isNaturalQuizRequest(question.trim())){setQuestionPromptPickerOpen(false);setQuizBatchProgress(null);void send(question.trim(),'出题');return}
   if(!quizSelectedTypes.length){setFeedback('请至少选择一种题型。');return}
   const config:QuizBatchConfig={batchId:crypto.randomUUID(),count:Math.min(quizCountPerType,quizPerTypeLimit),difficulty:quizDifficulty,scope:quizGenerationScope,extra:question,optionCount:quizOptionCount,subQuestionCount:quizSubQuestionCount,calculationSteps:quizCalculationSteps};
   // Incomplete receipts are recovered via the explicit retry affordance,
   // rather than discarding the batch and inventing a fresh request.
   if(quizBatchProgress?.failedTypes.length){setFeedback('请先重试未完成题型，或重新打开 AI 出题以配置新任务。');return}
   void runQuizBatch([...quizSelectedTypes],config);return;
  }
  void send();
 }
 function openSummary(days:ClassStudyDays=insightDays){
  const current=teacherAIStudyInsightPrompt(latestStore.current,user,course,days);
  if(!current.hasData){setFeedback('当前课程还没有可分析的自测、成绩或复习记录。');return}
  if(question.trim()&&question!==current.prompt&&!window.confirm('会话输入框中已有内容。用当前课程的匿名学情摘要替换它吗？'))return;
  studyInsightContextRef.current=undefined;setMode('学情分析');setQuestion(current.prompt);setStudyInsightDraft({courseId:course.id,classId:course.classId,days,prompt:current.prompt});setStudyInsightRefreshNeeded(false);setFeedback('已将匿名课程汇总数据放入会话输入框，核对内容后发送即可。');setToolsOpen(false);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function openStudyInsight(){
  if(!scopeInsight.hasData){setFeedback('当前课程还没有可分析的自测、成绩或复习记录。');return}
  setStudyInsightTarget('class');setStudyInsightStudentId(activeStudents[0]||'');setStudyInsightOpen(true);
 }
 function applyStudyInsightTarget(){
  const target=studyInsightTarget==='student'?{kind:'student' as const,studentId:studyInsightStudentId}:{kind:'class' as const};
  const insight=teacherAIStudyInsightMultiScopePrompt(store,user,course,selectedCoursesForScope,target);
  if(!insight.hasData){setStudyInsightOpen(false);setFeedback(studyInsightTarget==='student'?'这位学生目前没有可分析的自测、成绩或复习记录。':'当前班级没有可分析的学习记录。');return}
  const classNames=selectedCoursesForScope.map(item=>store.classes.find(row=>row.id===item.classId)?.name||item.classId);
  const studentCourse=studyInsightTarget==='student'?selectedCoursesForScope.find(item=>store.classes.find(row=>row.id===item.classId)?.studentIds.includes(studyInsightStudentId))||course:undefined;
  const targetMeta=studyInsightTarget==='student'?{type:'student' as const,studentId:studyInsightStudentId,studentName:store.users.find(item=>item.id===studyInsightStudentId)?.name||studyInsightStudentId,className:store.classes.find(row=>row.id===studentCourse?.classId)?.name||studentCourse?.classId||classNames[0]||course.classId,courseId:studentCourse?.id||course.id}:{type:'class' as const,classNames,classIds:[...new Set(selectedCoursesForScope.map(item=>item.classId))]};
  setStudyInsightDraft(undefined);setStudyInsightRefreshNeeded(false);studyInsightContextRef.current={data:insight.data,target:targetMeta};setMode('学情分析');setAIReviewMode(false);setQuestion(insight.prompt);setFeedback(`已填入${studyInsightTarget==='student'?'个人':'班级'}学情分析要求；匿名统计会随请求单独提交，不会堆在输入框里。检查指令后发送即可。`);setToolsOpen(false);setStudyInsightOpen(false);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function reviewInput(work:Work){
  const student={id:work.studentId,name:store.users.find(u=>u.id===work.studentId)?.name??''};
  if(!work.items?.length)return {student,input:'',snapshot:''};
  const items=assignmentReviewItems({studentId:student.id,studentName:student.name,items:work.items});
  return {student,...localAssignmentReviewSelection(items),snapshot:JSON.stringify({items})};
 }
 function buildWorkReviewPrompt(work:Work){
  const {student,input}=reviewInput(work);
  if(input)return assignmentReviewSystem+'\n将上述 JSON 文本放在回复的 answer 字段中。\n'+input;
  if(work.items?.length||!maskTeachingText(work.answer||'',student).replaceAll(redaction,'').trim())return '';
  // Legacy unstructured responses remain read-only suggestions for a teacher.
  return maskTeachingText('请给出人工复核用的批阅意见，不自动填分。\n题目：'+work.question+'\n参考答案：'+(work.referenceAnswer||'未提供')+'\n学生作答：'+(work.answer||'（未作答）'),student);
 }
 function loadWorkForAIReview(work:Work|undefined,autoSend=false){
  if(store.school){onTool('作业与测验',course.id);return}
  if(!work){setFeedback('当前课程没有待批阅的作业。');return}
  const context=buildWorkReviewPrompt(work);
  if(!context){setFeedback('本份作业没有可供 AI 核对的作答，请人工批阅。');return}
  const reviewQuestion=context;
  setReviewWorkId(work.id);setReviewContextQuestion(reviewQuestion);setMode('批阅');setAIReviewMode(false);replaceQuestion(reviewQuestion);setFeedback('');setToolsOpen(false);requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});if(autoSend)void send(reviewQuestion,'批阅',undefined,undefined,work.id);else questionRef.current?.focus()});
 }
 async function runReviewBatch(){
  if(store.school){onTool('作业与测验',course.id);return}
  if(busy||reviewBatch.status==='running')return;
  const todo=reviewQueueTodo.map(work=>work.id);
  if(!todo.length){setFeedback('当前没有尚未生成 AI 建议的提交。');return}
  reviewBatchStopRef.current=false;setMode('批阅');setAIReviewMode(false);setReviewQueueOpen(true);setToolsOpen(false);setReviewBatch({status:'running',total:todo.length,completed:0});
  let completed=0,skipped=0;
  for(const workId of todo){
   if(!mounted.current)return;
   if(reviewBatchStopRef.current){setReviewBatch({status:'paused',total:todo.length,completed});setFeedback('批阅已暂停；已完成的建议已保留，可继续处理剩余提交。');return}
   const latest=latestStore.current,work=scopedState(latest,user).works.find(item=>item.id===workId&&item.courseId===course.id&&item.status==='待批阅'),alreadyGenerated=(latest.personal[user.id]?.courseChats||[]).some(message=>message.courseId===course.id&&message.homeworkWorkId===workId&&message.mode===scene['批阅']);
   if(!work||alreadyGenerated){completed++;setReviewBatch({status:'running',total:todo.length,completed,currentWorkId:todo[completed]});continue}
   const prompt=buildWorkReviewPrompt(work);
   if(!prompt){completed++;skipped++;setReviewBatch({status:'running',total:todo.length,completed,currentWorkId:todo[completed]});continue}
   setReviewWorkId(workId);setReviewContextQuestion(prompt);replaceQuestion(prompt);setReviewBatch({status:'running',total:todo.length,completed,currentWorkId:workId});setFeedback(`正在为 ${store.users.find(item=>item.id===work.studentId)?.name||work.studentId} 生成批阅建议（${completed+1}/${todo.length}）。`);
   const result=await send(prompt,'批阅',undefined,undefined,workId);
   if(!result){setReviewBatch({status:'paused',total:todo.length,completed,currentWorkId:workId});return}
   completed++;setReviewBatch({status:'running',total:todo.length,completed,currentWorkId:todo[completed]});
   if(reviewBatchStopRef.current){setReviewBatch({status:'paused',total:todo.length,completed});setFeedback('已在当前提交完成后暂停；建议已保留，可继续处理剩余提交。');return}
  }
  setReviewBatch({status:'done',total:todo.length,completed});setFeedback(`批阅建议已生成：${completed-skipped}/${todo.length} 份。${skipped?`${skipped} 份没有可核对作答，需人工批阅。`:''}请逐份复核，再提交批阅。`);
 }
 function pauseReviewBatch(){reviewBatchStopRef.current=true;setFeedback(busy?'当前学生的批阅完成后暂停。':'正在暂停批阅队列。')}
 function submitAIReview(message:import('./identity').CourseChat){
  const workId=message.homeworkWorkId,work=workId===undefined?undefined:scopedState(store,user).works.find(item=>item.id===workId&&item.courseId===course.id&&item.status==='待批阅');
  if(!work){const current=workId===undefined?undefined:store.works.find(item=>item.id===workId);setFeedback(current?.status==='待发布'?'这份作业的批阅已提交，成绩请到「作业与测验」发布。':'这份作业已不在待批阅状态，请到「作业与测验」查看最新记录。');return}
  const {rows}=reviewSuggestions(work,message.teachingResult?.answer||message.a,message.q);
  const draft:Record<string,{score:string;comment:string}>={};
  for(const {item,score,comment} of rows){
   draft[item.id]={score:score!==''&&Number(score)>=0&&Number(score)<=item.max?score:'',comment:comment.slice(0,2000)};
  }
  setAIReviewDraft({workId:work.id,sourceTime:message.time,input:reviewInput(work).snapshot,grades:draft,overallComment:''});
  setFeedback('已在当前页面载入逐题批阅草稿。核对分数与评语后保存，学生端仍不会立即看到成绩。');
 }
 function saveAIReviewDraft(){
  if(!aiReviewDraft)return;
  const work=scopedState(store,user).works.find(item=>item.id===aiReviewDraft.workId&&item.courseId===course.id&&item.status==='待批阅');
  if(!work?.items?.length||reviewInput(work).snapshot!==aiReviewDraft.input){setAIReviewDraft(null);notify('这份作业已变化，请刷新批阅记录后重试。');return}
  const grades:Record<string,ItemGrade>={};
  for(const item of work.items){
   const row=aiReviewDraft.grades[item.id];
   grades[item.id]={awarded:row?.score.trim()?Number(row.score):NaN,comment:row?.comment.trim()??'',releaseAnswer:false};
  }
  const next=gradeAssignmentItems(store,user,work.id,grades,aiReviewDraft.overallComment.trim());
  if(next===store){notify('批阅保存失败，请检查作业状态、分值与精度，并为未满分的题目填写扣分评语。');return}
  try{persistEditorStore(next,store);latestStore.current=next;setStore(next);setAIReviewDraft(null);setFeedback('批阅已保存，已进入「待发布」状态。可在作业与测验中发布成绩给学生。');notify('批阅已保存，等待教师发布成绩。')}catch(error){notify(error instanceof Error?error.message:'保存批阅失败，请重试。')}
 }
 function reviewSuggestions(work:Work,answer:string,sent:string){
  const items=work.items??[],{input}=reviewInput(work);
  // Only the exact, still-current structured prompt may populate a draft.
  // Old prose, altered questions and stale scores stay available for reading.
  const advice=input&&sent===buildWorkReviewPrompt(work)?parseLocalAssignmentAdvice(answer,input):null;
  const byId=new Map(advice?.items.map(row=>[row.itemId,row]));
  const rows=items.map((item,index)=>{
   const row=byId.get(item.id);
   return {item,index,studentAnswer:row?.evidence??'',score:row?.score!=null?String(row.score):'',
    rationale:row?.reason??'',issue:'',comment:row?.feedback??''};
  });
  const total=advice&&rows.every(row=>row.score!=='')?rows.reduce((n,row)=>n+Math.round(Number(row.score)*100),0)/100:undefined;
  return {items,rows,overall:total===undefined?'':String(total),verify:!advice?'请核对原始回复，本次未自动填分。':''};
 }
 function renderAIWorkReview(message:import('./identity').CourseChat){
  const answer=message.teachingResult?.answer||message.a;
  const work=message.homeworkWorkId===undefined?undefined:scopedState(store,user).works.find(item=>item.id===message.homeworkWorkId);
  if(!work)return <ModelTestResponse text={answer} organize/>;
  const {items,rows,overall,verify}=reviewSuggestions(work,answer,message.q);
  const student=store.users.find(person=>person.id===work.studentId)?.name||work.studentId;
  return <div className="teach-ai-review-result">
   <header className="teach-ai-review-summary"><div><span>作业批阅建议</span><b>{work.title}</b><small>{student} · {items.length||1} 道题 · 请教师核对后提交</small></div>{overall&&<strong>建议总分 <em>{overall}</em></strong>}</header>
   {!!items.length&&<div className="teach-ai-review-items">{rows.map(({item,index,studentAnswer,score,rationale,issue,comment})=><section className="teach-ai-review-item" key={item.id}><header><b>第 {index+1} 题</b><span>{item.type||'题目'}</span><strong>{score?`${score} / ${item.max} 分`:`满分 ${item.max} 分`}</strong></header><p className="teach-ai-review-question">{item.question}</p><div className="teach-ai-review-fields">{studentAnswer&&<div><b>学生作答</b><p>{studentAnswer}</p></div>}{rationale&&<div><b>评分依据</b><p>{rationale}</p></div>}{issue&&<div><b>遗漏或错误</b><p>{issue}</p></div>}{comment&&<div><b>评语草稿</b><p>{comment}</p></div>}{!rationale&&!issue&&!comment&&<div><b>批阅说明</b><p>本题的结构化建议未能识别，请展开原始回复核对。</p></div>}</div></section>)}</div>}
   {verify&&<aside className="teach-ai-review-verify"><b>需要教师核实</b><p>{verify}</p></aside>}
   <details className="teach-ai-review-raw"><summary>查看本次批阅指令与完整回复</summary><div><b>批阅指令与作答</b><p>{message.q}</p><b>模型完整回复</b><ModelTestResponse text={answer} organize/></div></details>
  </div>;
 }
 function prepareReviewPrompt(){
  const prompt=studyReviewPrefix+'请只根据已选课程资料，为学生整理一份课后复习计划：列出复习重点及建议顺序，说明容易混淆的概念，并设计一个自查任务。每个课程知识点都要能在资料中找到依据；资料未说明的内容不要补充或猜测。';
  setMode('学情分析');setAIReviewMode(true);replaceQuestion(prompt);setFeedback('计划只依据已选课程资料生成；教师可编辑指令后发送。');setToolsOpen(false);requestAnimationFrame(()=>questionRef.current?.focus());
 }
 function openAIReview(){
  startFreshTeachingTask();
  setMode('学情分析');setAIReviewMode(true);replaceQuestion('');setFeedback('已切换到 AI 复习。点击输入框上方的快捷指令填入复习计划，再检查并发送。');setToolsOpen(false);requestAnimationFrame(()=>questionRef.current?.focus());
 }
 function openAIPrep(){
  startFreshTeachingTask();
  setMode('备课');setAIReviewMode(false);setPrepPromptPickerOpen(true);setQuestionPromptPickerOpen(false);setFeedback('');setToolsOpen(false);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function openAITeaching(){
  startFreshTeachingTask();
  setMode('答疑');setAIReviewMode(false);setPrepPromptPickerOpen(false);setQuestionPromptPickerOpen(false);setAITeachingCommandsOpen(true);setFeedback('点击左侧指令，生成三条学生端课堂答疑问题；可在右侧修改后同步。');setToolsOpen(false);
 }
 function openReviewSend(message:{time:number;a:string;sources:string[];sourceVersions?:Record<string,string>}){
  const material=message.sources.find(name=>course.materials.includes(name))||'';
  setReviewSend({sourceTime:message.time,recipient:'全部',material,message:message.a.slice(0,6000),sources:message.sources.filter(name=>course.materials.includes(name)),sourceVersions:message.sourceVersions||{}});
 }
 function openStudyIntervention(target:{courseId:number;studentId:string;point:string;message:string;materials?:string[]}){
  const targetCourse=relatedCourses.find(item=>item.id===target.courseId);
  if(!targetCourse){notify('当前教学工作台未关联这门课程，无法从这里发起干预。');return}
  const classroom=store.classes.find(item=>item.id===targetCourse.classId),validStudent=target.studentId==='全部'||!!classroom?.studentIds.includes(target.studentId);
  const validMaterials=(target.materials||[]).filter(name=>targetCourse.materials.includes(name)),selectedMaterials=sources.filter(name=>targetCourse.materials.includes(name)),mentionedMaterial=targetCourse.materials.find(name=>(target.point+'\n'+target.message).includes(name));
  const material=validMaterials[0]||mentionedMaterial||selectedMaterials[0]||(targetCourse.materials.length===1?targetCourse.materials[0]:'');
  setInterventionDraft({courseId:targetCourse.id,studentId:validStudent?target.studentId:'全部',kind:'复习资料',material,message:studyInsightNextSteps(target.message),point:target.point});
 }
 function publishStudyIntervention(){
  if(!interventionDraft)return;
  const targetCourse=relatedCourses.find(item=>item.id===interventionDraft.courseId),classroom=store.classes.find(item=>item.id===targetCourse?.classId),students=(classroom?.studentIds||[]).filter(id=>store.users.some(person=>person.id===id&&person.role==='学生端'&&person.status==='启用'));
  if(!targetCourse||!classroom||interventionDraft.studentId!=='全部'&&!students.includes(interventionDraft.studentId)){notify('课程或接收学生已变化，请重新选择。');return}
  const next=sendStudyIntervention(store,user,{courseId:targetCourse.id,studentId:interventionDraft.studentId,kind:interventionDraft.kind,message:interventionDraft.message,material:interventionDraft.material&&targetCourse.materials.includes(interventionDraft.material)?interventionDraft.material:undefined});
  if(next===store){notify('干预发布失败，请检查课程关联、接收范围和建议内容。');return}
  try{persistEditorStore(next,store);latestStore.current=next;setStore(next);setInterventionDraft(null);notify(`学习建议已关联「${targetCourse.name}」，发送给${interventionDraft.studentId==='全部'?`全班 ${students.length} 位学生`:store.users.find(person=>person.id===interventionDraft.studentId)?.name||'指定学生'}。`)}catch(error){notify(error instanceof Error?error.message:'学习建议发布失败，请重试。')}
 }
 function publishReviewSend(){
  if(!reviewSend||reviewSend.published)return;
  if(reviewSend.recipient==='全部'&&!window.confirm(`将这段复习建议发送给已选 ${selectedClasses.length} 个班级、共 ${activeStudents.length} 位学生，确认发布？`))return;
  const targets=reviewSend.recipient==='全部'?selectedCoursesForScope:selectedCoursesForScope.filter(c=>store.classes.find(x=>x.id===c.classId)?.studentIds.includes(reviewSend.recipient));
  let next=store;
  for(const target of targets){
   const targetClass=store.classes.find(item=>item.id===target.classId);
   if(!targetClass||reviewSend.recipient!=='全部'&&!targetClass.studentIds.includes(reviewSend.recipient))continue;
   const materials=reviewSend.sources.filter(name=>target.materials.includes(name)&&!!reviewSend.sourceVersions[name]&&target.materialAssets?.[name]?.id===reviewSend.sourceVersions[name]);
   next=saveLearningNote(next,user,{title:(target.name+' · 定向复习').slice(0,120),content:reviewSend.message,courseId:target.id,classIds:[target.classId],studentIds:reviewSend.recipient==='全部'?undefined:[reviewSend.recipient],origin:'课程对话',sourceMaterials:materials,sourceVersions:Object.fromEntries(materials.map(name=>[name,reviewSend.sourceVersions[name]])),publishedForStudents:true,studentScene:'课后复习',studentDisplayMode:'supplement'});
  }
  for(const target of targets){const targetClass=store.classes.find(x=>x.id===target.classId),studentId=reviewSend.recipient==='全部'?'全部':reviewSend.recipient;
   if(!targetClass||reviewSend.recipient!=='全部'&&!targetClass.studentIds.includes(reviewSend.recipient))continue;
   const result=sendStudyIntervention(next,user,{courseId:target.id,studentId,kind:'复习资料',message:reviewSend.message,material:reviewSend.material&&target.materials.includes(reviewSend.material)?reviewSend.material:undefined});
   if(result===next){setFeedback('发送失败，请检查已选班级授权、接收学生和内容。');return}next=result;
  }
  if(next===store||!targets.length){setFeedback('没有可接收该建议的已选班级。');return}
  if(!saveStore(next))return;
  latestStore.current=next;
  setReviewSend({...reviewSend,published:true,recipientCount:reviewSend.recipient==='全部'?activeStudents.length:1});
  notify(`定向复习资料已发送给${reviewSend.recipient==='全部'?' '+selectedClasses.length+' 个班级、'+activeStudents.length+' 位学生':'指定学生'}。`);
 }
 function toggleGroup(names:string[]){
  const group=new Set(names);
  setSources(old=>{
   const before=new Set(old);
   return names.every(n=>before.has(n))?old.filter(n=>!group.has(n)):[...new Set([...old,...names])];
  });
 }
 const availableKnowledgeAvatars=(store.personal[user.id]?.avatars||[]).filter(avatar=>!avatarBlocked(store,user.id,avatar.id));
 const linkedCourseAvatar=[course,...relatedCourses].map(item=>item.courseAvatar).find(link=>link?.ownerId===user.id&&availableKnowledgeAvatars.some(avatar=>avatar.id===link.avatarId));
 const courseAvatarId=linkedCourseAvatar?.avatarId;
 const savedKnowledgeAvatarId=availableKnowledgeAvatars.some(avatar=>avatar.id===store.personal[user.id]?.defaultCourseAvatarId)?store.personal[user.id]?.defaultCourseAvatarId:undefined;
 const teachingAvatarId=savedKnowledgeAvatarId??courseAvatarId;
 const teachingAvatar=availableKnowledgeAvatars.find(avatar=>avatar.id===teachingAvatarId);
 const knowledgeTargetId=availableKnowledgeAvatars.some(avatar=>avatar.id===Number(avatarKnowledgeTargetId))?Number(avatarKnowledgeTargetId):savedKnowledgeAvatarId??courseAvatarId;
 const knowledgeTargetAvatar=availableKnowledgeAvatars.find(avatar=>avatar.id===knowledgeTargetId);
 const avatarKnowledgeBases=knowledgeTargetAvatar?knowledgeFor(store,user).filter(base=>knowledgeAvatarIds(store,user,base.id).includes(knowledgeTargetAvatar.id)):[];
 const selectedAvatarKnowledgeBase=avatarKnowledgeBases.find(base=>base.id===avatarKnowledgeBaseId)||avatarKnowledgeBases[0];
 useEffect(()=>{if(initialTeacherStudioId)setWorkspaceMode('教学模式')},[initialTeacherStudioId,course.id]);
 useEffect(()=>{if(initialFreeAvatarId===undefined)return;setWorkspaceMode('自由模式');setAvatarKnowledgeTargetId(String(initialFreeAvatarId));const base=knowledgeFor(store,user).find(item=>knowledgeAvatarIds(store,user,item.id).includes(initialFreeAvatarId));setAvatarKnowledgeBaseId(base?.id||'')},[initialFreeAvatarId,initialFreeConversationKey,user.id]);
 const freeSaveController=useRef<AbortController|null>(null);
 useEffect(()=>()=>{freeSaveController.current?.abort()},[user.id,store.school?.school,freeConversationId,knowledgeTargetAvatar?.id]);
 async function saveSchoolFree(kind:'memory'|'knowledge',prompt:string,value:string,messageId:string){
  const latest=latestStore.current,me=latest.school,avatar=knowledgeTargetAvatar,chat=freeChat,pos=freeHistory.messages.findIndex(m=>m.id===messageId&&m.role==='assistant');
  if(!me||me.role!=='教师端'||me.userId!==user.id||!chat||!freeHistory.ready||!avatar?.school||!value||contentBlocked(latest,value,'对话输出')||pos<1||freeHistory.messages[pos-1]?.role!=='user'){
   notify('请核对校园登录、原会话及目标分身后再保存。');return false;
  }
  if(freeSaveController.current)return false;
  const ctl=freeSaveController.current=new AbortController();
  try{
   const source=exactReply(chat.id,messageId,avatar.school.avatarId);
   if(kind==='knowledge'){
    const library=latest.schoolAssets?.libraries.find(l=>l.libraryId===selectedAvatarKnowledgeBase?.id&&l.scope==='personal'&&l.canEdit&&l.enabled);
    if(!library)throw Error('请选择该分身已关联的私人知识库。');
    await saveFreeKnowledge(me,source,library,prompt,value,ctl.signal);
    if(!ctl.signal.aborted){window.dispatchEvent(new Event('school-assets-refresh'));notify('已保存到分身知识库，原对话保持不变。')}
   }else{
    if(sensitiveMemory(value))throw Error('请先移除敏感信息。');
    await saveFreeMemory(user,source,avatar.id,value,ctl.signal);
    if(!ctl.signal.aborted)notify('已保存到该分身的个人记忆，原对话保持不变。');
   }
   return !ctl.signal.aborted;
  }catch(e){if(!ctl.signal.aborted)notify(e instanceof Error?e.message:'保存未确认，请核对原记录。');return false}
  finally{if(freeSaveController.current===ctl)freeSaveController.current=null}
 }
 async function saveFreeResponse(prompt:string,answer:string,messageId:string):Promise<boolean>{
  if(store.school)return saveSchoolFree('knowledge',prompt,answer.trim(),messageId);
  const base=selectedAvatarKnowledgeBase,value=answer.trim(),previous=latestStore.current;
  if(!base||!knowledgeTargetAvatar||!knowledgeAvatarIds(previous,user,base.id).includes(knowledgeTargetAvatar.id)){
   notify('请先选择已关联到目标分身的知识库。');return false
  }
  if(!value||contentBlocked(previous,value,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return false}
  const chat=generalChats(previous,user).find(item=>item.id===freeConversationId&&!item.archivedAt);
  const messageIndex=freeHistory.messages.findIndex(item=>item.id===messageId&&item.role==='assistant');
  if(!chat||!freeHistory.ready||messageIndex<=0||freeHistory.messages[messageIndex-1]?.role!=='user'){
   notify('会话已变化，请重新打开后再保存。');return false
  }
  try{
   checkChatRevision(store,previous,user.id,freeChat,chat);
   const next=addKnowledgeEntry(previous,user,base.id,{sourceType:'手工文本',title:(prompt.trim().slice(0,72)||'自由对话整理')+' · 自由对话',content:`问题：\n${prompt.trim()}\n\n整理后的回复：\n${value}`});
   if(next===previous){notify('内容与知识库现有条目重复，或目标知识库已不可用。');return false}
   const saved=await persistResourceEdit(next,previous);latestStore.current=saved;setStore(saved);
   if(mounted.current)notify('整理后的回复已保存到分身知识库，原聊天记录未修改。');return true;
  }catch(error){if(mounted.current)notify(error instanceof Error?error.message:'保存失败，请重试');return false}
 }
// Free-mode memory is saved against the authenticated original, never by editing the conversation.
 function prepareFreePersonalMemory(prompt:string,answer:string,messageId:string){
  if(store.school)return saveSchoolFree('memory',prompt,answer.trim(),messageId);
  if(!knowledgeTargetAvatar){notify('请先选择要关联的个人分身。');return false}
  const content=answer.trim(),title=(prompt.trim()||'自由对话要点').slice(0,120);
  if(!content||contentBlocked(latestStore.current,content,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return false}
  if(content.length>4000){notify('个人记忆最多 4000 字，请先在原回复中精简内容。');return false}
  if(sensitiveMemory(title+' '+content)){notify('内容可能包含敏感信息，请先在原回复中移除密码、验证码等内容。');return false}
  if(!freeConversationId||!freeHistory.ready||!freeHistory.messages.some(m=>m.id===messageId&&m.role==='assistant')){notify('会话已变化，请重新打开后再保存。');return false}
  const latest=latestStore.current,edited=latest,enabled=avatarMemoryEnabled(edited,user,knowledgeTargetAvatar.id),withEnabled=enabled?edited:setAvatarMemoryEnabled(edited,user,knowledgeTargetAvatar.id,true);
  const next=saveMemory(withEnabled,user,{scope:'分身级',avatarId:knowledgeTargetAvatar.id,title,content,enabled:true});
  if(next===withEnabled){notify('记忆未保存，请检查是否与已有记录重复。');return false}
  try{persistEditorStore(next,latest);latestStore.current=next;setStore(next);notify(enabled?'已保存到个人记忆。':'已开启该分身记忆并保存；只有你本人可以使用。');return true}catch(error){notify(error instanceof Error?error.message:'保存失败，请重试');return false}
 }
 async function saveFreeTeachingNote(prompt:string,answer:string,messageId:string):Promise<boolean>{
  const value=answer.trim(),previous=latestStore.current,chat=freeChat,pos=freeHistory.messages.findIndex(m=>m.id===messageId&&m.role==='assistant');
  if(!value||!prompt.trim()||contentBlocked(previous,prompt+' '+value,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return false}
  if(!chat||!freeHistory.ready||pos<1||freeHistory.messages[pos-1]?.role!=='user'){notify('会话已变化，请重新打开后再保存。');return false}
  if(previous.school){
   if(freeSaveController.current)return false;
   const ctl=freeSaveController.current=new AbortController();
   try{await saveSchoolConversationNote(previous.school,chat.id,messageId,prompt,value,ctl.signal);if(!ctl.signal.aborted)notify('已另存为私人教学笔记，原对话保持不变。');return !ctl.signal.aborted}
   catch(error){if(!ctl.signal.aborted)notify(error instanceof Error?error.message:'笔记保存未确认，请核对原记录。');return false}
   finally{if(freeSaveController.current===ctl)freeSaveController.current=null}
  }
  try{
   const current=generalChats(previous,user).find(item=>item.id===chat.id&&!item.archivedAt);
   if(!current)throw Error('会话已变化，请重新打开后再保存。');
   checkChatRevision(store,previous,user.id,chat,current);
   const next=saveLearningNote(previous,user,{title:(prompt.trim().slice(0,90)||'自由对话整理')+' · 教学笔记',content:'问题：\n'+prompt.trim()+'\n\n整理后的回复：\n'+value,origin:'自由对话'});
   if(next===previous)throw Error('笔记未保存，请检查内容后重试。');
   persistEditorStore(next,previous);latestStore.current=next;setStore(next);notify('已保存到教学笔记，原对话保持不变。');return true;
  }catch(error){notify(error instanceof Error?error.message:'保存失败，请重试。');return false}
 }
 return <div className={'teach-workspace'+(workspaceMode==='教学模式'&&aiTeachingCommandsOpen&&mode==='答疑'?' is-ai-teaching':'')+(workspaceMode==='教学模式'&&focusTeaching?' is-focus-teaching':'')}>
  <header className="teach-heading"><div className="teach-heading-title"><span className="teach-heading-icon"><TeachIcon name="book"/></span><div className="teach-heading-copy"><div><h1>教学工作台</h1><p>围绕授权课程备课、整理问答与开展教学辅助。</p></div><div className="teach-workspace-mode" role="group" aria-label="工作模式"><button type="button" aria-pressed={workspaceMode==='教学模式'} disabled={freeBusy||quizBatchProgress?.running} onClick={()=>{setWorkspaceMode('教学模式');setToolsOpen(false)}}>教学模式</button><button type="button" aria-pressed={workspaceMode==='自由模式'} disabled={freeBusy||quizBatchProgress?.running} onClick={()=>{setWorkspaceMode('自由模式');setToolsOpen(false);setAvatarKnowledgeTargetId(String(savedKnowledgeAvatarId??courseAvatarId??''));setAvatarKnowledgeBaseId('')}}>自由模式</button></div></div></div>
   {workspaceMode==='教学模式'&&<div className="teach-course-context"><label><span>授课课程</span><select aria-label="教学工作台课程" disabled={busy||quizBatchProgress?.running} value={course.id} onChange={e=>onCourse(Number(e.target.value))}>{courseOptions.map(c=><option key={teacherGroupKey(c)} value={c.id}>{courseDisplayLabel(store,c)}</option>)}</select></label>
   <div className="teach-class-picker" ref={classPickerRef}><span>关联班级</span><button type="button" className="teach-class" aria-label="选择关联班级" aria-expanded={classPickerOpen} disabled={busy||quizBatchProgress?.running||!relatedCourses.length} onClick={()=>setClassPickerOpen(open=>!open)}><span className="teach-class-summary">{selectedCoursesForScope.map(c=>store.classes.find(x=>x.id===c.classId)?.name||c.classId).join('、')}</span><span aria-hidden="true">⌄</span></button>{classPickerOpen&&<div className="teach-class-options" role="group" aria-label="选择关联班级">{relatedCourses.map(c=>{const classroom=store.classes.find(x=>x.id===c.classId),checked=selectedClassIds.includes(c.classId);return <label key={c.id}><input type="checkbox" checked={checked} disabled={busy||quizBatchProgress?.running||checked&&selectedClassIds.length===1} onChange={()=>setSelectedClassIds(old=>checked?old.filter(id=>id!==c.classId):[...old,c.classId])}/><span>{classroom?.name||c.classId}<small>{classroom?.id}</small></span></label>})}<small className="teach-class-options-help">学情数据、待批阅作业与定向复习按所选班级；备课资料取当前课程。</small></div>}</div></div>}</header>
   <div className={'teach-grid'+(workspaceMode==='自由模式'?' teach-grid-free':'')+(toolsOpen?' teach-tools-open':'')}>
   {workspaceMode==='自由模式'?<section className="teach-panel teach-free-settings"><div className="teach-free-kicker">不受课程资料限制</div><h2>自由对话</h2><p className="teach-hint">直接与平台模型交流。每条回复可保存到分身知识库供服务检索，或保存到个人记忆仅供自己使用。</p>{store.school&&<label>历史自由对话<select aria-label="历史自由对话" value={freeChat?.id||''} disabled={freeBusy} onChange={e=>{setFreeConversationId(e.target.value||undefined);setFreeDraft('');setFreeFile(null)}}><option value="">新对话</option>{ordinaryRooms.map(r=><option key={r.conversationId} value={r.conversationId}>{r.title}</option>)}</select></label>}<label>目标分身<select value={knowledgeTargetAvatar?.id||''} onChange={event=>{setAvatarKnowledgeTargetId(event.target.value);setAvatarKnowledgeBaseId('')}}><option value="">选择目标分身</option>{availableKnowledgeAvatars.map(avatar=><option key={avatar.id} value={avatar.id}>{avatar.name}</option>)}</select></label><label>保存到知识库<select value={selectedAvatarKnowledgeBase?.id||''} onChange={event=>setAvatarKnowledgeBaseId(event.target.value)} disabled={!avatarKnowledgeBases.length}><option value="">{avatarKnowledgeBases.length?'选择知识库':'该分身暂无关联知识库'}</option>{avatarKnowledgeBases.map(base=><option key={base.id} value={base.id}>{base.name}</option>)}</select></label>{!availableKnowledgeAvatars.length?<div className="teach-free-help">当前没有可用分身，请先创建个人分身。</div>:!avatarKnowledgeBases.length?<div className="teach-free-help">先为分身关联个人知识库，之后即可把整理好的回复保存进去。</div>:<div className="teach-free-help">编辑后可另存到选定的知识库或个人记忆，原对话保持不变。平台模型和积分规则沿用普通对话。</div>}</section>:<section className="teach-panel teach-sources"><div className="kg-source-head"><h2>课程与资料</h2><KnowledgeGraphButton leaveGuard={leaveGuard} commitGraph={next=>{commitGraph(next);latestStore.current=next}} scope="course" store={store} user={user} courseId={course.id} onSource={name=>setPreview({name})}/></div><p className="teach-hint">勾选本次使用的资料 · 已选 {sources.length} / 可用 {availableSources.length}</p>
    {!!course.materials.length&&<><input className="teach-source-search" aria-label="搜索课程资料" placeholder="搜索资料、书名或章节" value={sourceQuery} onChange={e=>setSourceQuery(e.target.value)}/><div className="teach-source-actions"><button disabled={busy||quizBatchProgress?.running||!visibleSources.some(m=>!sources.includes(m))} onClick={selectVisible}>{sourceQuery.trim()?'全选结果':'全选'}</button><button disabled={busy||quizBatchProgress?.running||!sources.length} onClick={()=>setSources([])}>清空选择</button>{sourceQuery&&<button onClick={()=>setSourceQuery('')}>清除搜索</button>}</div></>}
    <div className="teach-source-list">
    {filteredBooks.map(b=><div className="teach-book" key={b.book}><h3>{b.book}</h3>{b.chapters.map(ch=>{const files=(books.find(x=>x.book===b.book)?.chapters.find(x=>x.chapter===ch.chapter)?.files||[]).filter(n=>!!course.materialAssets?.[n]);return <div key={ch.chapter}><div className="teach-chapter-head"><h4>{ch.chapter}</h4>{files.length>1&&<button disabled={busy||quizBatchProgress?.running} onClick={()=>toggleGroup(files)}>{files.every(n=>sources.includes(n))?'取消本章':'选择本章'}</button>}</div>{ch.files.map(sourceRow)}</div>})}</div>)}
    {!!filteredOther.length&&<div className="teach-book"><h3>其他资料</h3>{filteredOther.map(sourceRow)}</div>}
    {!!course.materials.length&&!filteredBooks.length&&!filteredOther.length&&<p className="teach-hint">没有匹配的资料，请调整搜索词。</p>}
    {!course.materials.length&&<p className="teach-hint">暂无课程资料，请先管理教材与资料并发布文件。</p>}
    {publishedStudentNotes.filter(note=>!isClassroomPromptShortcut(note)).length>0&&<div className="teach-published-material-list" tabIndex={0} aria-label="已发布学习资料">{publishedStudentNotes.filter(note=>!isClassroomPromptShortcut(note)).map(note=>{const audience=note.studentIds?.length?`定向 ${note.studentIds.length} 人`:'当前班级 · 全班';return <article key={note.id}><span className="teach-published-material-icon"><FileText size={16} aria-hidden="true"/></span><div className="teach-published-material-copy"><b title={note.title}>{note.title}</b><small><span>{learningNoteScene(note)}</span><i>·</i>{audience}<i>·</i>{new Date(note.updatedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}</small></div><div className="teach-published-material-actions"><button type="button" onClick={()=>openStudentMaterialPreview(note.id)}>预览</button><button type="button" onClick={()=>editPublishedStudentNote(note)}>编辑</button><button type="button" className="is-danger" onClick={()=>deletePublishedStudentNote(note)}>删除</button></div></article>})}</div>}
    </div>
    <button type="button" onClick={()=>onTool('教材与资料',course.id)}>管理教材与资料 →</button>
   </section>}
    {workspaceMode==='自由模式'?<section className="teach-panel teach-chat teach-free-chat"><div className="teach-panel-heading"><span className="teach-section-icon"><TeachIcon name="chat"/></span><h2>自由对话</h2><span className="teach-free-chat-spacer"/>{knowledgeTargetAvatar&&<span className="teach-free-avatar-name" title="当前目标分身">{knowledgeTargetAvatar.name}</span>}<button type="button" aria-pressed={freeStudioOpen} onClick={()=>setFreeStudioOpen(value=>!value)}>{freeStudioOpen?'收起创作':'Studio 创作'}</button><button type="button" onClick={()=>{setFreeConversationId(undefined);setFreeDraft('');setFreeFile(null)}} disabled={freeBusy}>新对话</button></div>{store.school&&freeConversationId&&(!freeChat||freeChat.schoolRevision===undefined)?<p role="status">正在核对原会话，不会重复发送。可选择其他历史会话或开始新对话。</p>:<GeneralConversationPane key={'teacher-free-'+(freeConversationId||'new')} store={store} user={user} setStore={setStore} history={freeHistory} id={freeChat?.id} onBusyChange={setFreeBusy} onCreated={id=>setFreeConversationId(id)} draft={freeDraft} setDraft={setFreeDraft} file={freeFile} setFile={setFreeFile} listening={freeListening} setListening={setFreeListening} reader={freeReader} onSaveResponse={saveFreeResponse} onSaveMemory={prepareFreePersonalMemory} onSaveNote={saveFreeTeachingNote}/>}{freeStudioOpen&&<section className="teach-free-studio" aria-label="自由模式 Studio 创作"><button type="button" className="teach-free-studio-close" aria-label="收起 Studio 创作" onClick={()=>setFreeStudioOpen(false)}>×</button><StudioWorkbench onNote={onNote} store={store} user={user} setStore={setStore} notify={notify} mode="自由创作" personalOnly/></section>}</section>:<section className="teach-panel teach-chat"><div className="teach-panel-heading"><span className="teach-section-icon"><TeachIcon name="chat"/></span><h2>AI教学助手</h2><small className="teach-current-mode">会话模式 · {mode==='学情分析'&&aiReviewMode?'AI 复习':mode}</small><button type="button" className="teach-history-scope" aria-pressed={showAllModeHistory} onClick={()=>{setShowAllModeHistory(value=>!value);setHistoryLimit(20)}}>{showAllModeHistory?'只看当前模式':'查看全部模式'}</button><button type="button" className="teach-avatar-knowledge-trigger" onClick={()=>{if(teachingAvatarId){setAvatarKnowledgeTargetId(String(teachingAvatarId));setAvatarKnowledgeBaseId('');setAvatarKnowledgeOpen(true)}else onTool('课程管理',course.id)}}>{teachingAvatar?.name||'关联分身'}</button><button type="button" className="teach-focus-toggle" aria-pressed={focusTeaching} onClick={()=>setFocusTeaching(value=>!value)}>{focusTeaching?'退出专注':'专注教学'}</button><button type="button" className="teach-clear-page" title={`只清空当前「${mode}」页面，已保存历史保留`} disabled={busy||!modeMessages.length} onClick={clearCurrentModePage}>清空页面</button><button type="button" className="teach-tools-toggle" aria-expanded={toolsOpen} disabled={quizBatchProgress?.running} onClick={()=>setToolsOpen(v=>!v)}>{toolsOpen?'收起工具':'教学工具'}</button></div>
    {savedDraft&&!draft&&<div className="teach-draft-resume"><div><b>有一份未完成的教案草稿</b><small>{savedDraft.title} · 已暂存于此浏览器</small></div><button type="button" onClick={resumeSavedDraft}>继续编辑</button></div>}
     {draft&&savedDraft?.chatTime===undefined&&<div ref={savedDraftEditorRef} className="teach-saved-draft-editor"><TeachingDraftEditor draft={draft} onChange={changeDraft} onClose={()=>setDraft(null)} onDiscard={deleteEditedDraft} onSave={saveDraft} className={store.classes.find(c=>c.id===course.classId)?.name||'当前班级'} studentScene={savedDraft?.studentScene||'课前预习'} studentPrompts={savedDraft?.studentPrompts}/></div>}
    <div className="teach-messages" ref={messagesRef} role="log" aria-label={`教学对话 · ${showAllModeHistory?'全部模式':mode}`}>{!store.school&&!displayMessages.length&&(!pendingTurn||!showAllModeHistory&&pendingTurn.mode!==mode&&pendingTurn.mode!=='Studio 创作')&&<div className="teach-chat-empty"><p>{showAllModeHistory?'当前课程还没有可显示的会话。':`当前暂无「${mode}」会话，可点“查看全部模式”找回其他模式的内容。`}</p></div>}
     {displayMessages.length>historyLimit&&<button onClick={moreHistory}>查看更多{showAllModeHistory?'全部模式':'「'+mode+'」'}历史对话</button>}
     {store.school&&<SchoolTeacherStudioTurns key={JSON.stringify([store.school.school,user.id,course.id])} me={store.school} store={store} user={user} setStore={setStore} notify={notify} courseId={course.id} initialId={initialTeacherStudioId} onContinue={continueFromStudio}/>}
     {shownMessages.map(m=><article key={m.time} id={'teacher-chat-'+m.time}>
      <small className="teach-message-meta">{isStudyReviewPlan(m.mode,m.q)?'AI 复习':modes.find(x=>scene[x]===m.mode)||m.mode} · {new Date(m.time).toLocaleString('zh-CN')}</small>
        {m.homeworkWorkId!==undefined?<div className="teach-work-review-prompt"><span>{scopedState(store,user).works.find(work=>work.id===m.homeworkWorkId)?.title||'作业批阅'}</span><details><summary>查看批阅指令与学生作答</summary><pre>{m.q}</pre></details></div>:!m.qaRequest&&<p className="teach-question">{m.q}</p>}<div className={'teach-answer'+(m.homeworkWorkId!==undefined?' is-work-review':'')} style={{display:editingLessonChatTime===m.time?'none':undefined}}>{savedDraft?.chatTime===m.time&&draft&&savedDraft.contentKind==='prompts'?<section className="teach-classroom-prompt-result is-editing" aria-label="编辑快捷问题与答案"><header><b>编辑学生端快捷问题</b><span>保存后更新原回复</span></header><div>{(savedDraft.promptDraft||[]).map((item,index)=><article key={index}><span>{String(index+1).padStart(2,'0')}</span><div><label>按钮名称<input maxLength={20} value={item.label} onChange={e=>setSavedDraft(current=>current?.chatTime===m.time?{...current,promptDraft:(current.promptDraft||[]).map((row,i)=>i===index?{...row,label:e.target.value}:row)}:current)}/></label><label>学生看到的问题<textarea rows={2} maxLength={300} value={item.prompt} onChange={e=>setSavedDraft(current=>current?.chatTime===m.time?{...current,promptDraft:(current.promptDraft||[]).map((row,i)=>i===index?{...row,prompt:e.target.value}:row)}:current)}/></label><label>教师参考答案<textarea rows={3} maxLength={3000} value={item.answer||''} onChange={e=>setSavedDraft(current=>current?.chatTime===m.time?{...current,promptDraft:(current.promptDraft||[]).map((row,i)=>i===index?{...row,answer:e.target.value}:row)}:current)}/></label></div></article>)}</div></section>:savedDraft?.chatTime===m.time&&draft&&savedDraft.contentKind==='reply'?<ModelTestResponse editorElement={element=>{teachingReplyEditorRef.current=element}} className="teach-answer-editable" editable onEdit={element=>changeDraft({...draft,content:editableHtmlToMarkdown(element)})} text={draft.content} organize/>:m.studioOutput?<StudioArtifactView item={{id:'conversation-studio-'+m.time,kind:m.studioOutput.kind,sourceId:'reply:'+m.time,title:course.name+' · '+m.studioOutput.kind,content:studioOutputText(m.studioOutput),courseId:course.id,courseName:course.name,materials:m.sources,sourceVersions:m.sourceVersions,createdAt:new Date(m.time).toISOString(),studio:(savedDraft?.chatTime===m.time&&savedDraft.studioOutput?savedDraft.studioOutput:m.studioOutput)}} store={store} user={user} setStore={setStore} notify={notify} preview editable={savedDraft?.chatTime===m.time&&savedDraft.contentKind==='studio'} onOutputChange={output=>{const content=studioOutputText(output);setSavedDraft(current=>current?.chatTime===m.time?{...current,studioOutput:output,content}:current);setDraft(current=>current?{...current,content}:current)}}/>:reviewSend?.sourceTime===m.time?reviewSend.published?<ModelTestResponse text={reviewSend.message} organize/>:<><div className="teach-review-inline-edit-hint">审核复习内容 · 点击正文直接修改</div><ModelTestResponse className="teach-answer-editable" editable onEdit={element=>setReviewSend(current=>current?.sourceTime===m.time?{...current,message:editableHtmlToMarkdown(element).slice(0,6000)}:current)} text={reviewSend.message} organize/></>:m.qaRequest?<><div className="teach-review-inline-edit-hint">标准答案 · 点击正文直接修改</div><ModelTestResponse className="teach-answer-editable" editable onEdit={element=>setQaReviewAnswers(old=>({...old,[m.time]:editableHtmlToMarkdown(element).slice(0,5000)}))} text={qaReviewAnswers[m.time]??m.teachingResult?.answer??m.a} organize/></>:m.homeworkWorkId!==undefined?renderAIWorkReview(m):m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q)&&classroomPromptDetailsForReply(m.teachingResult,m.a).length===3?<section className="teach-classroom-prompt-result" aria-label="学生端快捷问题与参考答案"><header><b>学生端快捷问题</b><span>已生成 3 条 · 含参考答案</span></header><div>{classroomPromptDetailsForReply(m.teachingResult,m.a).map((item,index)=><article key={index}><span>{String(index+1).padStart(2,'0')}</span><div><b>{item.label}</b><p>{item.prompt}</p><small>教师参考答案</small><p className="teach-classroom-prompt-answer">{item.answer||'本次生成未附参考答案，可重新生成以补齐。'}</p></div></article>)}</div></section>:m.mode===scene['备课']&&m.teachingResult?.review&&teachingIntent('备课',m.q)==='coverage'?null:<ModelTestResponse text={teachingAnswer(m)} organize/>}
         {!studyInsightOnly(m)&&m.teachingResult?.lesson&&(savedDraft?.chatTime===m.time&&draft&&(savedDraft.contentKind==='lesson'||savedDraft.contentKind==='reply'&&savedDraft.lessonContent!==undefined)?<details className="teach-outline-details learning-document-content" open><summary>{m.mode===scene['备课']&&teachingIntent('备课',m.q)==='material-revision'?'修订后的完整资料':'学生学习资料 · 学生预览'}</summary><ModelTestResponse editorElement={element=>{teachingLessonEditorRef.current=element}} className="teach-inline-rich-editable" editable onEdit={element=>{const lessonContent=editableHtmlToMarkdown(element);if(savedDraft.contentKind==='lesson')changeDraft({...draft,content:lessonContent});else setSavedDraft(current=>current?.chatTime===m.time?{...current,lessonContent}:current)}} text={savedDraft.contentKind==='lesson'?draft.content:savedDraft.lessonContent||''} organize studyHeadings/></details>:m.teachingResult.lesson!==m.a?<details className="teach-outline-details learning-document-content" open={m.mode===scene['备课']&&(isStudentLearningGuide(m.q)||m.q.includes('设计学生预习指令')||teachingIntent('备课',m.q)==='material-revision'||isCoverageReviewOnly(m.q))}><summary>{m.mode===scene['备课']&&isCoverageReviewOnly(m.q)?'学生学习资料 · 学生预览':m.mode===scene['备课']&&(isStudentLearningGuide(m.q)||m.q.includes('设计学生预习指令'))?'学生学习资料 · 学生预览':m.mode===scene['备课']&&teachingIntent('备课',m.q)==='material-revision'?'修订后的完整资料':'查看教案草稿'}</summary><ModelTestResponse text={m.teachingResult.lesson} organize studyHeadings/></details>:null)}
         {m.mode===scene['备课']&&m.teachingResult?.review&&<section className="teach-prep-review"><header><div><b>备课核查</b><span className={m.teachingResult.coverageComplete===false?'teach-prep-review-status is-pending':'teach-prep-review-status'}>{m.teachingResult.coverageComplete===false?'发现待完善项':'核查完成'}</span></div><small>仅核查本轮实际发送的资料，不会自动补齐</small></header><p className="teach-prep-review-summary">{coverageReviewSummary(m.teachingResult.answer||m.a,m.teachingResult.coverageComplete)}</p>{savedDraft?.chatTime===m.time&&draft&&savedDraft.contentKind==='review'?<details className="teach-prep-review-details" open><summary>编辑详细回答</summary><div ref={teachingReviewEditorRef} className="teach-prep-review-editable" contentEditable suppressContentEditableWarning role="textbox" aria-label="可直接编辑的备课核查详细回答" aria-multiline="true" onBlur={e=>changeDraft({...draft,content:editableHtmlToMarkdown(e.currentTarget)})}><ModelTestResponse text={draft.content} organize/></div></details>:<details className="teach-prep-review-details"><summary>查看详细回答与资料依据</summary><ModelTestResponse text={sanitizeCoverageReview(m.teachingResult.answer||m.teachingResult.review)} organize/></details>}</section>}
        {!studyInsightOnly(m)&&m.mode!==scene['备课']&&!!m.teachingResult?.quizzes.length&&<div className="teach-generated-list"><div className="teach-generated-head"><b>生成题目 · {m.teachingResult.quizzes.length} 道</b><button type="button" onClick={()=>openQuizReview(m.time)}>审核题目</button></div>{m.teachingResult.quizzes.map((q:TeachingQuiz,i:number)=><div className="teach-generated-item" key={i}><span><small>{q.type}</small>{i+1}. {q.question}</span><small>{savedQuizTexts.has(normalizedQuizQuestion(q.question))?'已加入题库':'待整理'}</small></div>)}</div>}
        {m.qaRequest&&<section className="teach-qa-review-inline"><header><div><b>学生疑问 · 审核后处理</b><small>核对上方标准答案和课程资料来源，确认后再向学生提供。</small></div></header><div className="teach-qa-student-question"><span>学生疑问</span><p>{m.qaRequest.question}</p></div>{m.qaRequest.requestIds.some(id=>store.courseQARequests?.some(row=>row.id===id&&!row.handledAt))?<div className="teach-qa-review-actions"><button type="button" onClick={()=>markReviewedQuestionHandled(m)}>只标记已处理</button><button type="button" className="primary" onClick={()=>publishReviewedQuestion(m)}>审核通过并启用答案</button></div>:<small className="teach-qa-review-done">{store.school?'疑问已处理、已撤回或不可见':'此疑问已处理'}</small>}</section>}
       {!store.school&&m.imageAttachment&&<><AttachmentView attachment={m.imageAttachment}/>{user.role==='教师端'&&<div className="teach-image-share-actions"><button type="button" className="primary" disabled={publishedStudentNotes.some(note=>note.chatSnapshot?.time===m.time&&note.attachments?.some(attachment=>attachment.id!==m.imageAttachment!.id&&attachment.name===m.imageAttachment!.name))} onClick={()=>void forwardGeneratedImage(m)}>{publishedStudentNotes.some(note=>note.chatSnapshot?.time===m.time)?'已转发给学生':'转发给学生'}</button><small>发布到当前选择的班级，学生可在学习来源中预览图片。</small></div>}</>}
       <div className="teach-answer-actions">
        {m.teachingResult&&<>
         {m.teachingResult.citations.map((h,i)=><button key={i} onClick={()=>setPreview({name:h.material,label:h.label})}>来源 {i+1} · {h.label}</button>)}
          {m.mode==='学情分析'&&(()=>{const target=studyInsightInterventionTarget(m,store,relatedCourses);return target?<button type="button" className="primary" onClick={()=>openStudyIntervention({courseId:target.courseId,studentId:target.studentId,point:'本课程重点与待复习内容',message:m.a,materials:[...m.sources,...(m.teachingResult?.citations||[]).map(hit=>hit.material)]})}>发起干预</button>:null})()}
          {!studyInsightOnly(m)&&savedDraft?.chatTime!==m.time&&<button type="button" onClick={()=>openTeachingMessageDraft(m)}>{m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q)?'编辑快捷问题与答案':m.mode===scene['备课']&&m.teachingResult?.lesson?'编辑学生学习资料':m.mode===scene['备课']&&m.teachingResult?.review&&!m.teachingResult?.lesson?(teachingIntent('备课',m.q)==='coverage'?'编辑详细核查回答':'编辑备课核查报告'):'编辑这条 AI 回答'}</button>}
         {m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q)&&<button type="button" disabled={promptPublishing} onClick={()=>applyGeneratedClassroomPrompts(m.teachingResult?.answer||m.a,m.teachingResult?.studentPrompts)}>填入右侧三条问题</button>}
         {m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q)?<button type="button" onClick={()=>addClassroomPromptsToQA(m)}>加入问答库</button>:m.mode===scene['答疑']&&<button type="button" onClick={()=>qaPreview?.time===m.time?setQAPreview(null):openTeachingQAReview(m)}>{qaPreview?.time===m.time?'收起问答预览':'预览并加入问答库'}</button>}
         {m.mode===scene['出题']&&!m.teachingResult.quizzes.length&&<button type="button" onClick={()=>openQuizReview(m.time)}>整理题目并加入题库</button>}
         {m.mode===scene['批阅']&&m.homeworkWorkId!==undefined&&(()=>{const status=scopedState(store,user).works.find(work=>work.id===m.homeworkWorkId)?.status,submitted=status==='待发布'||status==='已发布';return <button type="button" className="primary" disabled={submitted} onClick={()=>aiReviewDraft?.sourceTime===m.time?setAIReviewDraft(null):submitAIReview(m)}>{submitted?'已提交批阅':aiReviewDraft?.sourceTime===m.time?'收起批阅草稿':'提交批阅'}</button>})()}
         {!studyInsightOnly(m)&&m.homeworkWorkId===undefined&&<button type="button" onClick={()=>continueFromTeachingMessage(m)}>继续处理</button>}
        </>}
        {m.studioOutput&&<><button type="button" onClick={()=>openTeachingMessageDraft(m)}>{savedDraft?.chatTime===m.time?'正在编辑成果':'编辑 Studio 成果'}</button><button type="button" onClick={()=>continueFromTeachingMessage(m)}>继续处理</button></>}
        {m.documentRef&&<button onClick={()=>setPreview({name:m.documentRef!.material,label:m.documentRef!.label})}>查看来源 · {m.documentRef.label}</button>}
        {m.qaRef&&<button onClick={()=>onQA(m.qaRef!.id,m.qaRef!.version)}>查看课程问答 · V{m.qaRef.version}</button>}
         {isStudyReviewPlan(m.mode,m.q)&&savedDraft?.chatTime!==m.time&&<button type="button" onClick={()=>openReviewSend(m)}>审核并发送复习资料</button>}
         {m.documentRef&&<><button onClick={()=>openQuizReview(m.time,{key:'document:'+m.time,q:{type:'单选题',point:m.documentRef!.label.slice(0,100),question:m.q.slice(0,500),options:['',''],matchingLeft:[],matchingRight:[],blankAnswers:[],tolerance:0,correct:0,correctAnswers:[],answer:'',explanation:m.documentRef!.excerpt.slice(0,1000),material:m.documentRef!.material},source:m.documentRef!.material})}>整理为课程题目</button>
         <button onClick={()=>onCreateQA({question:m.q.slice(0,300),answer:m.documentRef!.excerpt,source:m.documentRef!.material+' · '+m.documentRef!.label})}>整理为课程问答</button></>}
        {!m.teachingResult&&(m.documentRef||m.qaRef)&&<button disabled={notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)} onClick={()=>{const next=saveLearningNote(store,user,{title:(course.name+' · 备课记录').slice(0,120),content:m.q+'\n\n'+teachingAnswer(m),courseId:course.id,classIds:[course.classId],chatSnapshot:m,origin:'课程对话',sourceMaterials:m.sources,sourceVersions:m.sourceVersions});if(next===store){setFeedback('保存失败，请检查资料授权。');return}setStore(next);setFeedback('已保存至备课笔记。')}}>{notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)?'已保存备课笔记':'保存备课笔记'}</button>}
       </div>
        {aiReviewDraft?.sourceTime===m.time&&(()=>{const work=scopedState(store,user).works.find(item=>item.id===aiReviewDraft.workId);return work?.items?.length?<section className="teach-inline-ai-grade"><header><div><b>核对并提交批阅</b><small>检查每题建议分和评语；保存后进入待发布，不会立即通知学生。</small></div><button type="button" aria-label="关闭批阅草稿" onClick={()=>setAIReviewDraft(null)}>×</button></header><div className="teach-inline-ai-grade-items">{work.items.map((item,index)=><article key={item.id}><div><b>第 {index+1} 题 · {item.type}</b><small>满分 {item.max} 分</small></div><label>得分<input type="number" min="0" max={item.max} step="0.01" value={aiReviewDraft.grades[item.id]?.score||''} onChange={event=>setAIReviewDraft(current=>current?.sourceTime===m.time?{...current,grades:{...current.grades,[item.id]:{...current.grades[item.id],score:event.target.value,comment:current.grades[item.id]?.comment||''}}}:current)}/></label><label className="teach-inline-ai-grade-comment">评语<textarea rows={2} maxLength={2000} placeholder="未满分时请写明扣分原因" value={aiReviewDraft.grades[item.id]?.comment||''} onChange={event=>setAIReviewDraft(current=>current?.sourceTime===m.time?{...current,grades:{...current.grades,[item.id]:{...current.grades[item.id],score:current.grades[item.id]?.score||'',comment:event.target.value}}}:current)}/></label></article>)}</div><label className="teach-inline-ai-grade-overall">总体评语（选填）<textarea rows={2} maxLength={3000} value={aiReviewDraft.overallComment} onChange={event=>setAIReviewDraft(current=>current?.sourceTime===m.time?{...current,overallComment:event.target.value}:current)}/></label><footer><button type="button" onClick={()=>setAIReviewDraft(null)}>取消</button><button type="button" className="primary" onClick={saveAIReviewDraft}>保存批阅</button></footer></section>:<section className="teach-inline-ai-grade"><b>这份作业不含逐题结构，暂不能在此保存批阅。</b><p>请将该作业整理为逐题形式后再使用 AI 批阅。</p></section>})()}
        {savedDraft?.chatTime===m.time&&draft&&<section className="teach-inline-draft-actions"><header><div><b>{savedDraft.contentKind==='studio'?'编辑 Studio 成果':savedDraft.contentKind==='review'?'整理并保存核查报告':savedDraft.contentKind==='lesson'?'编辑并保存学生学习资料':'整理并保存这条回复'}</b><small>{savedDraft.contentKind==='studio'?'会保留学生端 Studio 的成果样式与资料出处':savedDraft.contentKind==='lesson'?'内容已在上方学生资料正文中直接编辑':'内容已在上方回复卡片中编辑'}</small></div><button type="button" onClick={()=>{setDraft(null);setSavedDraft(null);setEditingLessonChatTime(null)}}>取消</button></header><label>标题<input maxLength={120} value={draft.title} onChange={e=>changeDraft({...draft,title:e.target.value})}/></label><div className="teach-inline-draft-buttons"><button type="button" className="primary" disabled={!draft.content.trim()} onClick={saveTeachingChatEdit}>{savedDraft.contentKind==='studio'?'保存修改到教学产物':'保存修改'}</button>{savedDraft.contentKind==='studio'?<button type="button" disabled={!draft.title.trim()||!draft.content.trim()} onClick={()=>saveDraft('publish')}>转发给学生</button>:<><button type="button" disabled={!draft.title.trim()||!draft.content.trim()} onClick={()=>saveDraft('note')}>另存为教师笔记</button><button type="button" disabled={!draft.title.trim()||!draft.content.trim()} onClick={()=>saveDraft('publish')}>转发给学生</button></>}</div></section>}
        {reviewSend?.sourceTime===m.time&&<div className="teach-review-send"><div className="teach-review-send-heading"><b>{reviewSend.published?'复习资料已发送':'发送为定向复习资料'}</b><button type="button" onClick={()=>setReviewSend(null)} aria-label="关闭复习资料审核">×</button></div>{reviewSend.published?<p>已发送给 {reviewSend.recipientCount} 位学生，可在「教学干预」中查看反馈。</p>:<><div className="teach-review-send-fields"><label>接收对象<select value={reviewSend.recipient} onChange={e=>setReviewSend({...reviewSend,recipient:e.target.value})}><option value="全部">全班（{activeStudents.length} 人）</option>{activeStudents.map(id=><option key={id} value={id}>{store.users.find(u=>u.id===id)?.name||id}</option>)}</select></label><label>关联资料<select value={reviewSend.material} onChange={e=>setReviewSend({...reviewSend,material:e.target.value})}><option value="">不指定资料</option>{course.materials.map(name=><option key={name} value={name}>{name}</option>)}</select></label></div><div className="teach-review-send-footer"><small>修改会直接保存在上方 AI 回复中。</small><button type="button" className="primary" disabled={!reviewSend.message.trim()} onClick={publishReviewSend}>确认发送</button></div></>}</div>}
        {quizReviewSourceTime===m.time&&<section ref={quizReviewPanelRef} className="teach-quiz-inline-review" aria-label="题目审校"><header><div><span>题目审校</span><b>核对后加入课程题库</b><small>系统检查题型、答案格式与重复风险；请结合课程资料核实答案正确性。</small></div><button type="button" aria-label="关闭题目审校" onClick={()=>setQuizReviewSourceTime(undefined)}>×</button></header>{quizReviewRows.length?<><div className="teach-quiz-batch-toolbar"><label><input type="checkbox" checked={quizReviewRows.filter(row=>!row.alreadySaved).length>0&&quizReviewRows.filter(row=>!row.alreadySaved).every(row=>row.selected)} onChange={e=>setQuizReviewRows(rows=>rows.map(row=>row.alreadySaved?row:{...row,selected:e.target.checked}))}/>选择全部待审校题目</label><span>{quizReviewRows.filter(row=>row.selected&&!row.alreadySaved).length} 道待加入 · {quizReviewRows.filter(row=>row.alreadySaved).length} 道已在题库</span></div>{quizReviewError&&<p className="teach-quiz-review-error" role="status">{quizReviewError}</p>}<div className="teach-quiz-inline-list">{quizReviewRows.map((row,index)=>{const sibling=quizReviewRows.findIndex((other,otherIndex)=>otherIndex!==index&&quizQuestionSimilarity(row.question,other.question)>=.84),saved=savedQuizRows.find(other=>normalizedQuizQuestion(other.question)!==normalizedQuizQuestion(row.question)&&quizQuestionSimilarity(row.question,other.question)>=.84);return <article className={'teach-quiz-review'+(row.alreadySaved?' is-saved':'')} key={row.key}><div className="teach-quiz-review-summary"><label><input type="checkbox" disabled={row.alreadySaved} checked={row.selected} onChange={e=>updateQuizReview(row.key,{selected:e.target.checked})}/><span><b>{index+1}. {row.question||'未填写题目'}</b><small>{row.type} · {row.point||'未填写知识点'}{row.material?' · '+row.material:''}</small></span></label><span className="teach-quiz-status">{row.alreadySaved?'已在题库':row.selected?'待加入':'未选择'}</span></div>{sibling>=0&&<small className="teach-quiz-similarity-warning">与第 {sibling+1} 题表述相近，建议检查是否重复。</small>}{saved&&<small className="teach-quiz-similarity-warning">与题库已有题目表述相近，建议先核对题意。</small>}<QuizReviewFields row={row} materials={quizMaterials} onChange={patch=>updateQuizReview(row.key,patch)}/></article>})}</div><div className="teach-quiz-inline-footer"><small>仅保存所选题目，不会自动发布给学生。</small><div><button type="button" onClick={()=>setQuizReviewSourceTime(undefined)}>取消</button><button type="button" className="primary" onClick={saveQuizReview}>加入课程题库</button></div></div></>:<div className="teach-quiz-batch-empty"><b>还没识别到可整理的题目</b><p>支持“题目：”单题格式和编号题目；选项按 A.、B. 等标注，答案用“正确答案：”或“答案：”标明。若回复是自由说明，可先编辑整理后再审校。</p><button type="button" onClick={()=>setQuizReviewSourceTime(undefined)}>关闭</button></div>}</section>}
      </div>
     </article>)}
     {qaPreview&&<section className="teach-qa-review-inline teach-qa-add-preview" aria-label="问答库内容预览"><header><div><b>加入课程问答库前预览</b><small>像会话消息一样逐条核对并编辑问题和答案，再确认加入问答库。</small></div><button type="button" onClick={()=>setQAPreview(null)}>关闭预览</button></header><div className="teach-qa-preview-list">{qaPreview.rows.map((row,index)=><article key={index}>
      <div className="teach-qa-preview-card-head"><label><input type="checkbox" checked={row.selected} onChange={e=>setQAPreview(current=>current?{...current,rows:current.rows.map((item,i)=>i===index?{...item,selected:e.target.checked}:item)}:current)}/><span>加入第 {index+1} 条</span></label></div>
      <label className="teach-qa-preview-question">问题<textarea rows={5} maxLength={300} value={row.question} onChange={e=>setQAPreview(current=>current?{...current,rows:current.rows.map((item,i)=>i===index?{...item,question:e.target.value}:item)}:current)}/></label>
      <div className="teach-qa-preview-answer"><span>教师回答 · 点击正文直接编辑</span><ModelTestResponse className="teach-answer teach-answer-editable" editable onEdit={element=>setQAPreview(current=>current?{...current,rows:current.rows.map((item,i)=>i===index?{...item,answer:editableHtmlToMarkdown(element).slice(0,store.school?2000:5000)}:item)}:current)} text={row.answer} organize/></div>
     </article>)}</div><footer><small>来源：{qaPreview.source}</small><div><button type="button" onClick={()=>setQAPreview(null)}>取消</button><button type="button" className="primary" disabled={!qaPreview.rows.some(row=>row.selected&&row.question.trim()&&row.answer.trim())||qaPreview.rows.some(row=>row.selected&&(!row.question.trim()||!row.answer.trim()))} onClick={saveTeachingQAPreview}>确认加入问答库</button></div></footer></section>}
     {studioBackground&&<aside className={'teach-studio-background-status is-'+studioBackground.status} role="status" aria-live="polite"><div><b>{studioBackground.status==='running'?'Studio 后台生成中':studioBackground.status==='complete'?'Studio 已提交':'Studio 生成失败'} · {studioBackground.kind}</b><span>{studioBackground.message}</span></div>{studioBackground.status==='complete'?<button type="button" onClick={()=>{setMode(studioBackground.mode);setShowAllModeHistory(false);setHistoryLimit(20);const id=studioBackground.receipt;if(id)requestAnimationFrame(()=>document.getElementById('teacher-studio:'+id)?.scrollIntoView({block:'center'}));setStudioBackground(null)}}>查看生成进度</button>:studioBackground.status==='failed'?<button type="button" onClick={()=>{setStudioBackground(null);setStudioPickerOpen(true)}}>返回设置重试</button>:null}</aside>}
     {pendingTurn&&(showAllModeHistory||pendingTurn.mode===mode||pendingTurn.mode==='Studio 创作')&&<article className="teach-pending-turn" aria-live="polite"><small className="teach-message-meta">{pendingTurn.mode} · 已发送</small><p className="teach-question">{pendingTurn.question}</p><div className="teach-pending-answer">正在生成回复…</div></article>}
    </div>
    {qaScopeDialog&&<div className="teach-avatar-knowledge-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setQAScopeDialog(null)}}><section className="teach-qa-scope-dialog" role="dialog" aria-modal="true" aria-label="选择问答适用范围" ref={qaScopeDialogRef}>
     <header><div><span>加入课程问答库</span><h2>选择适用范围</h2><p>将选中的 {qaScopeDialog.items.length} 条问答加入待保存草稿。请选择学生实际可以使用的范围。</p></div><button type="button" aria-label="关闭范围选择" onClick={()=>setQAScopeDialog(null)}>×</button></header>
     <div className="teach-qa-scope-options">
      <button type="button" className={qaScopeDialog.scope==='class'?'is-selected':''} aria-pressed={qaScopeDialog.scope==='class'} onClick={()=>setQAScopeDialog(current=>current?{...current,scope:'class'}:current)}><span className="teach-qa-scope-radio" aria-hidden="true"/><span><b>仅当前班级</b><small>只供「{qaClassName}」学生使用</small><em>覆盖范围 · {qaClassName}</em></span><i>{qaScopeDialog.scope==='class'?'已选择':'选择'}</i></button>
      <button type="button" className={qaScopeDialog.scope==='course'?'is-selected':''} aria-pressed={qaScopeDialog.scope==='course'} disabled={!qaSharedAllowed} title={!qaSharedAllowed?'需要拥有全部关联班级的课程管理权限':''} onClick={()=>qaSharedAllowed&&setQAScopeDialog(current=>current?{...current,scope:'course'}:current)}><span className="teach-qa-scope-radio" aria-hidden="true"/><span><b>课程共享</b><small>{course.courseGroupId?'同一课程组内的关联班级都可以使用':'当前课程关联的班级可以使用'}</small><em>覆盖范围 · {qaSharedClassNames.join('、')||'当前关联班级'}</em>{!qaSharedAllowed&&<small className="teach-qa-scope-disabled-note">需要拥有全部关联班级的课程管理权限</small>}</span><i>{!qaSharedAllowed?'无权限':qaScopeDialog.scope==='course'?'已选择':'选择'}</i></button>
     </div>
     <footer><small>默认仅当前班级；选择课程共享后，覆盖范围内的其他班级也能引用。</small><div><button type="button" onClick={()=>setQAScopeDialog(null)}>取消</button><button type="button" className="primary" onClick={confirmClassroomPromptsQAJoin}>确认加入</button></div></footer>
    </section></div>}
    {citation&&<div className="teach-citation-context"><span>引用原文 · {citation.material} / {citation.label}</span><button disabled={busy} onClick={()=>setCitation(undefined)}>移除引用</button></div>}
    {busy&&<div className="teach-read-progress" role="status">{progress?<><span>读取资料 {progress.done}/{progress.total}</span><progress value={progress.done} max={progress.total}/></>:<span>{backgroundGenerating?'已发送 · 正在后台生成，可继续输入':'正在准备教学内容'}</span>}<button onClick={cancelReading}>{progress?'取消读取':'停止等待'}</button></div>}
    {feedback&&<p className="teach-feedback" role="status">{feedback}</p>}
    {overLimit&&<p className="teach-feedback" id="teaching-question-limit" role="alert">{translate('教学问题过长，请缩短后发送。')} {question.length}/{studioContinuation?500:teachingQuestionLimit(mode)}</p>}
    {store.school&&<SchoolTeacherReceipts key={JSON.stringify([store.school.school,store.school.userId,course.id])} me={store.school} courseId={course.id}/>}
    {(!store.school||mode==='学情分析')&&recovery.pending&&!busy&&<div className="teach-study-insight-refresh">
     <p>有一笔教学请求待核对。查询回执不会再次调用模型。</p>
     <button type="button" onClick={()=>void checkPrevious(false)}>核对上次请求</button>
     {recovery.reviewed&&<button type="button" onClick={()=>void recovery.dismiss().catch(e=>setFeedback(e.message))}>清除已核对记录</button>}
    </div>}
    {(insightOutdated||studyInsightRefreshNeeded)&&<div className="teach-study-insight-refresh"><p role="status">自动汇总需要重新生成并核对，旧汇总不会发送。也可以清空输入后手工提问。</p><button type="button" disabled={busy||!studyInsight.hasData} onClick={()=>openSummary()}>重新生成匿名摘要</button></div>}
    {mode==='批阅'&&reviewQueueOpen&&<section className="teach-review-queue" aria-label="作业批阅队列"><header><div><b>本课程批阅队列</b><small>逐份独立评分，支持暂停和继续；已生成的建议会保留，教师可先审核。</small></div><button type="button" onClick={()=>setReviewQueueOpen(false)} aria-label="收起批阅队列">收起</button></header><div className="teach-review-batch-actions"><button type="button" className="primary" disabled={busy||reviewBatch.status==='running'||!reviewQueueTodo.length} onClick={()=>void runReviewBatch()}>{reviewBatch.status==='paused'?'继续处理剩余提交':`批量生成建议（${reviewQueueTodo.length}）`}</button>{reviewBatch.status==='running'&&<button type="button" onClick={pauseReviewBatch}>当前这份完成后暂停</button>}<span>{reviewBatch.status==='running'?`本批次 ${reviewBatch.completed}/${reviewBatch.total}，正在处理 ${store.users.find(item=>item.id===reviewQueueRows.find(work=>work.id===reviewBatch.currentWorkId)?.studentId)?.name||'下一位学生'}`:reviewBatch.status==='paused'?`已完成 ${reviewBatch.completed}/${reviewBatch.total}，可继续`:reviewBatch.status==='done'?`本批次完成 ${reviewBatch.completed}/${reviewBatch.total}`:'只处理尚未生成建议的提交'}</span></div>{reviewBatch.total>0&&<progress className="teach-review-batch-progress" max={reviewBatch.total} value={reviewBatch.completed}/>}<div className="teach-review-queue-summary"><span>队列提交 <b>{reviewQueueRows.length}</b></span><span>待生成建议 <b>{reviewQueueTodo.length}</b></span><span>建议已生成 <b>{reviewQueueSuggested}</b></span><span>待发布 <b>{reviewQueueReady}</b></span></div><div className="teach-review-queue-list">{reviewQueueRows.map(work=>{const suggestion=reviewMessageByWork.get(work.id),processing=reviewBatch.status==='running'&&reviewBatch.currentWorkId===work.id||busy&&reviewWorkId===work.id,className=store.classes.find(item=>item.id===courses.find(c=>c.id===work.courseId)?.classId)?.name||'班级',studentName=store.users.find(item=>item.id===work.studentId)?.name||work.studentId;return <article key={work.id}><div><b>{studentName}</b><small>{className} · {work.title}</small></div><span className={'teach-review-queue-status'+(work.status==='待发布'?' is-ready':'')}>{work.status==='待发布'?'待发布':processing?'批阅中':suggestion?'建议已生成':'待批阅'}</span>{suggestion&&work.status==='待批阅'?<button type="button" onClick={()=>document.getElementById('teacher-chat-'+suggestion.time)?.scrollIntoView({behavior:'smooth',block:'center'})}>查看建议</button>:work.status==='待批阅'?<button type="button" disabled={busy||reviewBatch.status==='running'} onClick={()=>loadWorkForAIReview(work,true)}>开始 AI 批阅</button>:<small className="teach-review-queue-wait">到「作业与测验」发布</small>}</article>})}{!reviewQueueRows.length&&<p>当前课程没有待处理的学生提交。</p>}</div></section>}
    {mode==='批阅'&&<div className="teach-review-work-picker"><label>待批阅作业<select aria-label="选择待批阅作业" value={reviewWork?.id||''} onChange={e=>setReviewWorkId(Number(e.target.value)||undefined)}><option value="" disabled>请选择待批阅作业</option>{pendingWorkRows.map(work=><option key={work.id} value={work.id}>{store.classes.find(c=>c.id===courses.find(x=>x.id===work.courseId)?.classId)?.name||'班级'} · {work.title} · {store.users.find(u=>u.id===work.studentId)?.name||work.studentId}</option>)}</select></label><button type="button" disabled={!reviewWork||busy} onClick={()=>loadWorkForAIReview(reviewWork)}>{store.school?'到原答卷批阅':'载入到对话框'}</button><button type="button" onClick={()=>setReviewQueueOpen(open=>!open)} aria-expanded={reviewQueueOpen}>批阅队列（{reviewQueueRows.length}）</button></div>}
    {!studioContinuation&&mode==='备课'&&<section className={'teach-question-prompt-picker'+(prepPromptPickerOpen?'':' is-collapsed')} aria-label="AI 备课指令"><div className="teach-question-prompt-heading"><div><span>AI 备课</span><b>按需使用备课指令</b><small>教材用于核对课程知识；例子、讲解方式和课堂活动可灵活设计。也可以直接输入自己的教学需求。</small></div><button type="button" className="teach-question-prompt-toggle" aria-expanded={prepPromptPickerOpen} aria-controls="teach-prep-prompt-options" onClick={()=>setPrepPromptPickerOpen(value=>!value)}><span>{prepPromptPickerOpen?'收起':'展开'}</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="m3.5 5.75 4.5 4.5 4.5-4.5"/></svg></button></div><div className="teach-question-prompt-options" id="teach-prep-prompt-options" hidden={!prepPromptPickerOpen}>{modeGuides['备课'].prompts.map((prompt,index)=>{const needsReview=index===1&&(store.school?!prepReady?.review:!latestPrepCheckMessage),needsLesson=index===2&&(store.school?!prepReady?.lesson:!latestPublishedPrepNote&&!latestPrepDraftMessage);return <button type="button" className={'teach-question-prompt-option'+(question===prompt?' is-selected':'')} key={prompt} disabled={busy||needsReview||needsLesson} aria-pressed={question===prompt} title={needsReview?'先完成第一条资料核查，再使用这条补齐指令。':needsLesson?(store.school?'先生成一份教学文档并取得当前原件版本的正式回执，再设计学生预习指令。':'先生成一份教学文档，再设计学生预习指令。'):undefined} onClick={()=>{if(store.school){
       prepDraftContextRef.current=undefined;continuationContextRef.current=undefined;setContinuationTime(null);
       const stage:PrepStage=index===0?'review':index===1?'supplement':'guide',reference=index===1?prepReady?.review:index===2?prepReady?.lesson:undefined;
       if(index>0&&!reference)return;
       replaceQuestion(prompt);schoolPrepSelection.current={prepStage:stage,prepRef:reference,scope:prepScope};
       setFeedback(index===0?'':index===1?'将使用上次已结算的核查回执。':'将使用最近已结算的完整教学文档。');requestAnimationFrame(()=>questionRef.current?.focus());return;
      }if(index===2){const lesson=latestPrepDraftMessage?.teachingResult?.lesson||latestPublishedPrepNote?.content||'';const review=latestPrepDraftMessage?.teachingResult?.review||'教师确认的教学文档。';if(lesson)prepDraftContextRef.current={lessonDraft:lesson,review}}else if(index===1&&latestPrepCheckMessage?.teachingResult?.review){prepDraftContextRef.current={review:latestPrepCheckMessage.teachingResult.review}}else prepDraftContextRef.current=undefined;replaceQuestion(prompt);setFeedback(index===2?'将结合最近生成或发布的教学文档设计学生预习指令。':'');requestAnimationFrame(()=>questionRef.current?.focus())}}><span>{String(index+1).padStart(2,'0')}</span><b>{prompt}</b><i aria-hidden="true">{question===prompt?'✓':'＋'}</i></button>})}</div></section>}
    {mode==='出题'&&<section className={'teach-question-prompt-picker teach-quiz-builder'+(questionPromptPickerOpen?'':' is-collapsed')} aria-label="题型与出题范围">
     <div className="teach-question-prompt-heading"><div><span>AI 出题</span><b>选择题型与出题范围</b><small>可点选题型批量生成；也可以在下方直接写完整出题要求，明确的自然语言条件优先。</small></div><button type="button" className="teach-question-prompt-toggle" aria-label={questionPromptPickerOpen?'收起题型设置':'展开题型设置'} aria-expanded={questionPromptPickerOpen} disabled={quizBatchProgress?.running} onClick={()=>setQuestionPromptPickerOpen(open=>!open)}><span>{questionPromptPickerOpen?'收起':'展开'}</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="m3.5 5.75 4.5 4.5 4.5-4.5"/></svg></button></div>
     {questionPromptPickerOpen?<>
     <div className="teach-quiz-builder-selection-actions"><small>已选 {quizSelectedTypes.length} 种题型 · 批量最多 20 道</small><button type="button" disabled={busy||quizBatchProgress?.running||quizSelectedTypes.length===quizTypes.length} onClick={()=>selectQuizTypes([...quizTypes])}>全选</button><button type="button" disabled={busy||quizBatchProgress?.running||!quizSelectedTypes.length} onClick={()=>selectQuizTypes([])}>清空</button></div>
     <div className="teach-quiz-builder-types" role="group" aria-label="选择题型">{quizTypes.map(type=>{const selected=quizSelectedTypes.includes(type);return <button type="button" key={type} className={selected?'is-selected':''} aria-pressed={selected} disabled={busy||quizBatchProgress?.running} onClick={()=>selectQuizTypes(selected?quizSelectedTypes.filter(item=>item!==type):[...quizSelectedTypes,type])}><span aria-hidden="true">{selected?'✓':'＋'}</span>{type}</button>})}</div>
     <div className="teach-quiz-builder-settings"><label>每种题型<select value={Math.min(quizCountPerType,quizPerTypeLimit)} disabled={busy||quizBatchProgress?.running} onChange={event=>setQuizCountPerType(Number(event.target.value))}>{Array.from({length:quizPerTypeLimit},(_,index)=>index+1).map(count=><option key={count} value={count}>{count} 道</option>)}</select></label><label>难度<select value={quizDifficulty} disabled={busy||quizBatchProgress?.running} onChange={event=>setQuizDifficulty(event.target.value as QuizGenerationDifficulty)}><option>基础</option><option>进阶</option><option>挑战</option></select></label><label>出题范围<select value={quizGenerationScope} disabled={busy||quizBatchProgress?.running} onChange={event=>setQuizGenerationScope(event.target.value as QuizGenerationScope)}><option>教材重点</option><option>教材与实际应用</option><option>综合拓展</option></select></label>
      {quizSelectedTypes.some(type=>['单选题','多选题'].includes(type))&&<label>选择题选项数<select value={quizOptionCount} disabled={busy||quizBatchProgress?.running} onChange={event=>setQuizOptionCount(Number(event.target.value))}>{[3,4,5,6].map(count=><option key={count} value={count}>{count} 个</option>)}</select></label>}
      {quizSelectedTypes.some(type=>['案例分析题','材料分析题'].includes(type))&&<label>案例/材料小问<select value={quizSubQuestionCount} disabled={busy||quizBatchProgress?.running} onChange={event=>setQuizSubQuestionCount(Number(event.target.value))}>{[1,2,3,4].map(count=><option key={count} value={count}>{count} 个</option>)}</select></label>}
      {quizSelectedTypes.includes('计算题')&&<label className="teach-quiz-builder-checkbox"><input type="checkbox" checked={quizCalculationSteps} disabled={busy||quizBatchProgress?.running} onChange={event=>setQuizCalculationSteps(event.target.checked)}/>要求列出计算步骤</label>}
      <span className="teach-quiz-builder-total">预计生成 <b>{quizSelectedTypes.length*Math.min(quizCountPerType,quizPerTypeLimit)}</b> 道 · 按实际用量结算</span></div>
     </>:<div className="teach-quiz-builder-collapsed"><small>{quizSelectedTypes.length} 种题型 · 每种 {Math.min(quizCountPerType,quizPerTypeLimit)} 道 · {quizDifficulty} · {quizGenerationScope} · 预计 {quizSelectedTypes.length*Math.min(quizCountPerType,quizPerTypeLimit)} 道</small></div>}
    </section>}
    {quizBatchProgress&&mode==='出题'&&<section className="teach-quiz-batch-status" role="status" aria-label="题目生成进度"><div><div><b>{quizBatchProgress.running?'按题型分别生成':'本批生成已结束'}</b><small>{quizBatchProgress.running?`正在处理第 ${Math.min(quizBatchProgress.done+1,quizBatchProgress.total)} / ${quizBatchProgress.total} 种：${quizBatchProgress.activeType||'准备中'}`:`完成 ${quizBatchProgress.done} / ${quizBatchProgress.total} 种题型`}</small></div>{quizBatchProgress.running&&<button type="button" onClick={cancelReading}>暂停批量生成</button>}</div><progress max={quizBatchProgress.total} value={quizBatchProgress.done}/>{!!quizBatchProgress.failedTypes.length&&<footer><small>未完整返回：{quizBatchProgress.failedTypes.map(type=>`${type} ${quizBatchProgress.returnedByType[type]||0}/${quizBatchProgress.config.count}`).join('、')}。已成功内容保留在会话中。</small>{!quizBatchProgress.running&&<button type="button" disabled={busy} onClick={()=>void runQuizBatch(quizBatchProgress.failedTypes,quizBatchProgress.config,quizBatchProgress.returnedByType,quizBatchProgress.attemptByType,quizBatchProgress.scope)}>重试未完成题型</button>}</footer>}</section>}
    {!studioContinuation&&aiTeachingCommandsOpen&&mode==='答疑'&&<div className="teach-ai-teaching-strip" aria-label="AI 教学操作"><section className="teach-ai-command-rail" aria-label="快捷生成三条课堂答疑问题"><header><div><span className="teach-ai-command-mark" aria-hidden="true">AI</span><div><b>AI 教学指令</b><small>结合已选课程资料，一键生成学生快捷问题</small></div></div><button type="button" aria-label="收起 AI 教学指令" onClick={()=>setAITeachingCommandsOpen(false)}>×</button></header><button className="teach-ai-command-single" type="button" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={()=>{setFeedback('正在生成三条课堂答疑问题…');void send(classroomPromptGenerationInstruction,'答疑')}}><span>✦</span><b>生成三条课堂答疑问题</b><i aria-hidden="true">→</i></button>{!sources.length&&<small className="teach-ai-command-hint">请先勾选课程资料，再使用指令。</small>}</section><section className="teach-student-prompt-settings" aria-label="教师设置学生端快捷问题"><header><div><b>学生端快捷问题</b><small>教师可修改；完整填写并同步后才发布到学生端“试试这样问”</small></div><button type="button" disabled={busy||promptPublishing||!classroomPromptsReady} onClick={()=>void syncClassroomPrompts(answerPrompts)}>同步到学生端</button></header><div className="teach-student-prompt-rows">{answerPrompts.slice(0,3).map((value,index)=>{const item=classroomPromptParts(value,index);return <div className="teach-student-prompt-row" key={index}><span>{String(index+1).padStart(2,'0')}</span><input type="text" disabled={promptPublishing} aria-label={`学生快捷问题名称 ${index+1}`} placeholder="按钮名称" maxLength={20} value={item.label} onChange={event=>updateClassroomPrompt(index,'label',event.target.value)}/><input type="text" disabled={promptPublishing} aria-label={`学生快捷问题内容 ${index+1}`} placeholder="学生看到的问题内容" maxLength={500} value={item.prompt} onChange={event=>updateClassroomPrompt(index,'prompt',event.target.value)}/></div>})}</div><small className="teach-student-prompt-footnote" role="status">学生点击后会直接发起课堂答疑；编辑仅保存草稿，点击同步后学生才能看到更新。</small></section></div>}
    {studioContinuation&&<div className="teach-continue-context" role="region" aria-label="继续处理原Studio成果"><div><b>继续处理这条 AI 回复 · {studioContinuation.plan.kind}</b><span>已带入原生成回复和资料版本。请写下下一步要求后发送；这里不会自动生成。</span><small>原资料：{studioContinuation.plan.sourceRefs?.map(ref=>ref.material).join('、')}</small></div><button type="button" disabled={busy} onClick={()=>{setStudioContinuation(undefined);setFeedback('已取消继续处理。')}}>取消</button></div>}
    {continuationTime!==null&&<div className="teach-continue-context"><div><b>继续处理这条 AI 回复</b><span>已带入该回复与它使用的原资料。输入下一步要求后发送；你仍可调整左侧资料勾选。</span></div><button type="button" disabled={busy} onClick={cancelTeachingContinuation}>取消</button></div>}
    {aiReviewMode&&mode==='学情分析'&&<div className="teach-review-quickbar" aria-label="AI 复习快捷指令"><div><span>快捷指令</span><small>填入后可在输入框中继续修改，再发送给 AI</small></div><button type="button" disabled={busy||quizBatchProgress?.running||!sources.length} aria-pressed={isStudyReviewPlan(mode,question)} onClick={prepareReviewPrompt}><span className="teach-review-quick-icon" aria-hidden="true">AI</span><b>生成学生课后复习计划</b><small>仅依据已选课程资料</small><i aria-hidden="true">{isStudyReviewPlan(mode,question)?'✓':'＋'}</i></button></div>}
    <form onSubmit={e=>{e.preventDefault();submitComposer()}}><textarea ref={questionRef} aria-label="教学问题" placeholder={studioContinuation?'输入下一步 Studio 处理要求':mode==='出题'&&questionPromptPickerOpen?'补充主题/场景，或直接写完整出题要求':backgroundGenerating?'可继续输入下一条教学问题':'输入教学问题或备课要求'} aria-invalid={overLimit} aria-describedby={overLimit?'teaching-question-limit':undefined} disabled={busy&&!backgroundGenerating||!!quizBatchProgress?.running} value={question} onChange={e=>{const text=e.target.value;setQuestion(text);setFeedback('');if(!text.trim()){schoolPrepSelection.current=undefined;studyInsightContextRef.current=undefined;}if(!text.trim()||!studyInsightDraft&&!isGeneratedStudyInsight(text)){setStudyInsightDraft(undefined);setStudyInsightRefreshNeeded(false)}}} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();submitComposer()}}}/>
     <div className="teach-compose-actions"><small>{mode==='出题'&&questionPromptPickerOpen?(question.trim()&&isNaturalQuizRequest(question.trim())?'已识别自然语言出题要求 · 将按完整指令生成':`${quizSelectedTypes.length} 种题型 · 每种 ${Math.min(quizCountPerType,quizPerTypeLimit)} 道 · 可补充主题，或直接写完整出题要求`):backgroundGenerating?'当前内容已发送 · 可继续输入，完成后发送下一条':isStudyReviewPlan(mode,question)?'仅依据所选课程资料 · Ctrl/⌘ + Enter 发送':mode==='学情分析'?'学情分析 · Ctrl/⌘ + Enter 发送':sources.length?'结合所选课程资料 · Ctrl/⌘ + Enter 发送':'请先勾选课程资料'}</small><div className="teach-compose-buttons"><button type="button" className="teach-generate-image-button" disabled={busy||overLimit||!!studioContinuation||!!quizBatchProgress?.running||!question.trim()||!sources.length} onClick={()=>{const text=question.trim();if(!text)return;const prompt=marketMediaIntent(text)==='image-generation'?text:'帮我生成一张'+text+'的学习图片';void send(prompt,mode)}}>生成图片</button><button className="primary" disabled={busy||overLimit||!!quizBatchProgress?.running||(mode==='出题'&&questionPromptPickerOpen?(!quizSelectedTypes.length&&!isNaturalQuizRequest(question.trim())):!question.trim())||((mode!=='学情分析'||isStudyReviewPlan(mode,question))&&!sources.length)}>{backgroundGenerating?'生成中…':quizBatchProgress?.running?'分题型生成中…':busy?'处理中…':mode==='出题'&&questionPromptPickerOpen?'生成题目':'发送'}</button></div></div></form>
    </section>}
     {workspaceMode==='教学模式'&&<section className="teach-panel teach-tools" aria-label="教学工具"><div className="teach-tools-heading"><h2>教学工具</h2><button type="button" onClick={()=>setToolsOpen(false)} aria-label="收起教学工具">×</button></div>
      <div className="teach-tool-section"><div className="teach-tool-section-heading"><h3>AI 教学辅助</h3><span>生成后在会话中处理</span></div>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={openAIPrep}><span className="teach-tool-icon"><TeachIcon name="outline"/></span><span><b>AI 备课</b><small>{sources.length?'结合已选课程资料生成教学内容':'请先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={openAITeaching}><span className="teach-tool-icon"><TeachIcon name="chat"/></span><span><b>AI 教学</b><small>{sources.length?'一键生成三条问题，右侧可编辑同步':'请先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={openAIQuestionReview}><span className="teach-tool-icon"><TeachIcon name="quiz"/></span><span><b>AI 出题</b><small>{sources.length?'选择题型、难度与范围，生成后直接审校':'请先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={openAIReview}><span className="teach-tool-icon"><TeachIcon name="outline"/></span><span><b>AI 复习</b><small>仅根据已选课程资料生成复习计划</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={!pendingQARequests.length||busy||quizBatchProgress?.running||!sources.length} onClick={()=>setQaReviewLaunch(value=>value+1)} aria-label={pendingQARequests.length?`AI 学生疑问整理，${pendingQARequests.length} 组待处理`:'当前没有待处理的学生疑问'}><span className="teach-tool-icon"><TeachIcon name="qa"/></span><span><b>AI 学生疑问整理{pendingQARequests.length?' · '+pendingQARequests.length+' 组待处理':''}</b><small>{!pendingQARequests.length?'当前课程暂无待处理问题':!sources.length?'请先勾选课程资料':'结合已选资料拟答，审核后加入问答库'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={!pendingWorks||quizBatchProgress?.running} onClick={()=>{setMode('批阅');setAIReviewMode(false);setReviewQueueOpen(true);setToolsOpen(false);if(!question.trim())loadWorkForAIReview(reviewWork);setFeedback('打开本课程的待批阅队列；逐份载入作答并发送后，可从回复中提交批阅。')}} aria-label={pendingWorks?`AI 辅助批阅，${pendingWorks} 份待批阅作业`:'当前没有待批阅作业'}><span className="teach-tool-icon"><TeachIcon name="check"/></span><span><b>AI 辅助批阅{pendingWorks>0?' · '+pendingWorks+' 份待批阅':''}</b><small>{pendingWorks?'打开队列，逐份处理并查看进度':'当前课程暂无待批阅作业'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
     <button type="button" className="teach-tool teach-tool-link" disabled={!scopeInsight.hasData||busy||quizBatchProgress?.running} onClick={openStudyInsight} aria-label={scopeInsight.hasData?'AI 学情分析，选择个人或班级分析范围':'暂无课程学习记录可分析'}><span className="teach-tool-icon"><TeachIcon name="chart"/></span><span><b>AI 学情分析</b><small>{scopeInsight.hasData?scopeInsight.summary:'暂无自测、成绩或复习记录'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    </div>
    <div className="teach-tool-section teach-studio-tools"><div className="teach-tool-section-heading"><h3>Studio 创作</h3><span>成果直接显示在会话</span></div>{teacherStudioKinds.map(kind=><button key={kind} type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={()=>{setStudioKind(kind);setStudioInstructions('');setStudioCardCount(6);setStudioPickerOpen(true)}}><span className="teach-tool-icon" aria-hidden="true">{studioIconGlyph[kind]}</span><span><b>{kind}</b><small>{sources.length?teacherStudioDescriptions[kind]:'先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>)}</div>
    <CourseQARequestPanel store={store} user={user} courseId={course.id} setStore={setStore} notify={notify} onAIDraft={aiDraftStudentQuestion} disabled={busy||quizBatchProgress?.running||!sources.length} launchToken={qaReviewLaunch}/>
    <h2 className="teach-recent-title">最近备课笔记</h2>
    {notes.length?notes.map(n=><button key={n.id} className="teach-note" onClick={()=>onNote(n.id)}>{n.title}</button>):<p className="teach-hint">暂无本课程备课笔记。</p>}
    {!!notes.length&&<button onClick={()=>onTool('学习笔记',course.id)}>查看备课笔记 →</button>}
   </section>}
  </div>
  {!store.school&&courseImageRequest&&<ChatImageGeneration key={courseImageRequest.id} store={store} user={user} setStore={setStore} courseId={course.id} prompt={courseImageRequest.prompt} billingPrompt={courseImageRequest.billingPrompt} onCancel={()=>setCourseImageRequest(null)} onGenerated={(attachment,settledStore)=>{const current=latestStore.current;if(!mounted.current||current.school){throw Error('课程会话已切换，请核对原任务回执。')}const canLink=courseIds(current,user).includes(course.id)&&exactSelectedSources(current);const next=canLink?commitCourseImageTurn(settledStore,user,{courseId:course.id,mode:courseImageRequest.mode,question:courseImageRequest.question,hits:courseImageRequest.hits,attachment}):settledStore;persistEditorStore(next,current);latestStore.current=next;setStore(next);if(next===settledStore){setFeedback('图片已生成，已保留原结算记录；未再次加入课程会话。');return}setQuestion('');setFeedback('课程图片已加入当前会话。')}}/>}
  <TeacherStudioPicker open={studioPickerOpen} busy={busy||studioBackground?.status==='running'} courseName={course.name} mode={mode} selectedMaterials={sources.filter(name=>course.materials.includes(name))} kind={studioKind} cardCount={studioCardCount} onCardCount={setStudioCardCount} instructions={studioInstructions} onInstructions={setStudioInstructions} onClose={()=>setStudioPickerOpen(false)} onGenerate={()=>void generateStudioInConversation()}/>
  {studyInsightOpen&&<div className="teach-avatar-knowledge-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setStudyInsightOpen(false)}}><div className="teach-study-insight-dialog" role="dialog" aria-modal="true" aria-label="选择 AI 学情分析范围" ref={studyInsightDialog}><header><div><span>AI 教学辅助</span><h2>选择分析范围</h2><p>分析结果会带入会话输入框，发送前可以检查或修改。</p></div><button type="button" aria-label="关闭学情分析范围选择" onClick={()=>setStudyInsightOpen(false)}>×</button></header><div className="teach-study-insight-options"><button type="button" className={studyInsightTarget==='class'?'is-selected':''} aria-pressed={studyInsightTarget==='class'} onClick={()=>setStudyInsightTarget('class')}><span className="teach-study-insight-option-icon"><TeachIcon name="chart"/></span><span><b>班级分析</b><small>汇总当前已选班级的自测、成绩和复习记录</small></span><i>{studyInsightTarget==='class'?'已选择':'选择'}</i></button><button type="button" className={studyInsightTarget==='student'?'is-selected':''} aria-pressed={studyInsightTarget==='student'} onClick={()=>setStudyInsightTarget('student')}><span className="teach-study-insight-option-icon"><TeachIcon name="target"/></span><span><b>个人分析</b><small>仅分析一位学生的个人学习记录，不向模型发送姓名或学号</small></span><i>{studyInsightTarget==='student'?'已选择':'选择'}</i></button></div>{studyInsightTarget==='student'&&<label className="teach-study-insight-student-picker">选择学生<select value={studyInsightStudentId} onChange={event=>setStudyInsightStudentId(event.target.value)}><option value="">请选择学生</option>{activeStudents.map(id=>{const student=store.users.find(row=>row.id===id);return student?<option key={id} value={id}>{student.name}{student.studentNumber?` · ${student.studentNumber}`:''}</option>:null})}</select></label>}<div className="teach-study-insight-scope"><span>课程范围</span><b>{course.name}</b><span>班级范围</span><b>{selectedClasses.map(row=>row.name).join('、')||'当前课程授权班级'}</b></div><footer><small>分析只依据当前课程已有记录；样本不足时会标明证据有限。</small><button type="button" className="primary" disabled={studyInsightTarget==='student'&&!studyInsightStudentId} onClick={applyStudyInsightTarget}>带入会话</button></footer></div></div>}
  {avatarKnowledgeOpen&&<div className="teach-avatar-knowledge-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setAvatarKnowledgeOpen(false)}}><div className="teach-avatar-knowledge-dialog" role="dialog" aria-modal="true" aria-label="选择分身知识库" ref={avatarKnowledgeDialog}><header><div><span>知识沉淀目标</span><h2>选择分身知识库</h2><p>设置保存目标后，教学内容可以直接写入对应知识库，无需再从列表中二次纳入。</p></div><button type="button" aria-label="关闭知识库选择" onClick={()=>setAvatarKnowledgeOpen(false)}>×</button></header>
   <div className="teach-avatar-knowledge-context"><span>当前课程</span><b>{course.name}</b><span>知识沉淀目标</span><b>{knowledgeTargetAvatar?.name||'尚未选择'}</b></div>
   {!!availableKnowledgeAvatars.length&&<label className="teach-avatar-knowledge-avatar-picker">目标分身<select disabled={freeBusy} value={knowledgeTargetAvatar?.id||''} onChange={event=>{setAvatarKnowledgeTargetId(event.target.value);setAvatarKnowledgeBaseId('')}}><option value="">选择一个个人分身</option>{availableKnowledgeAvatars.map(avatar=><option key={avatar.id} value={avatar.id}>{avatar.name}</option>)}</select></label>}
   {!availableKnowledgeAvatars.length?<div className="teach-avatar-knowledge-empty"><b>还没有可用的个人分身</b><p>分身知识可以独立于班级关联进行整理；创建分身后再选择知识沉淀目标。</p><button type="button" onClick={()=>onTool('我的分身',course.id)}>前往我的分身</button></div>:!knowledgeTargetAvatar?<div className="teach-avatar-knowledge-empty"><b>请选择知识沉淀目标</b><p>选好后，点击教学内容编辑器中的“保存为分身知识库”即可直接写入。</p></div>:!avatarKnowledgeBases.length?<div className="teach-avatar-knowledge-empty"><b>这个分身还没有关联知识库</b><p>先在分身能力配置中关联个人知识库，再回来保存教学内容。此操作不要求课程关联分身。</p><button type="button" onClick={()=>onTool('我的分身',course.id)}>前往分身能力配置</button></div>:<div className="teach-avatar-knowledge-ready"><b>已选择保存目标</b><p><strong>{knowledgeTargetAvatar.name}</strong> · {selectedAvatarKnowledgeBase?.name||avatarKnowledgeBases[0].name}</p><small>之后保存教学内容时会直接写入此知识库。</small></div>}
   <footer><small>只设置保存目标；确认后的教学内容由你主动点击保存，不会自动写入。</small><button type="button" onClick={()=>setAvatarKnowledgeOpen(false)}>完成</button></footer>
  </div></div>}
  {interventionDraft&&<div className="teach-avatar-knowledge-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setInterventionDraft(null)}}><section className="teach-intervention-dialog" role="dialog" aria-modal="true" aria-label="发起教学干预" ref={interventionDialog}><header><div><span>AI 学情分析 · 定向支持</span><h2>发起教学干预</h2><p>确认课程和接收对象，只把下面的学习建议发给学生。</p></div><button type="button" aria-label="关闭干预窗口" onClick={()=>setInterventionDraft(null)}>×</button></header><div className="teach-intervention-fields"><label>关联课程<select value={interventionDraft.courseId} onChange={event=>{const nextCourse=relatedCourses.find(item=>item.id===Number(event.target.value));if(!nextCourse)return;const nextClass=store.classes.find(item=>item.id===nextCourse.classId),nextMaterial=sources.find(name=>nextCourse.materials.includes(name))||(nextCourse.materials.length===1?nextCourse.materials[0]:'');setInterventionDraft(current=>current?{...current,courseId:nextCourse.id,studentId:nextClass?.studentIds.includes(current.studentId)?current.studentId:'全部',material:nextMaterial}:current)}}>{relatedCourses.map(item=><option key={item.id} value={item.id}>{item.name}{item.academicYear||item.semester?' · '+[item.academicYear,item.semester].filter(Boolean).join(' '):''}</option>)}</select></label><label>授课班级<input value={interventionClass?.name||'未关联班级'} readOnly/></label><label>接收学生<select value={interventionDraft.studentId} onChange={event=>setInterventionDraft(current=>current?{...current,studentId:event.target.value}:current)}><option value="全部">全班（{interventionStudents.length} 人）</option>{interventionStudents.map(id=><option key={id} value={id}>{store.users.find(person=>person.id===id)?.name||id}</option>)}</select></label><label>干预方式<select value={interventionDraft.kind} onChange={event=>setInterventionDraft(current=>current?{...current,kind:event.target.value as '复习资料'|'定向答疑'}:current)}><option value="复习资料">复习资料</option><option value="定向答疑">定向答疑</option></select></label><label className="teach-intervention-material">关联资料（选填）<select value={interventionDraft.material} onChange={event=>setInterventionDraft(current=>current?{...current,material:event.target.value}:current)}><option value="">不指定资料</option>{interventionCourse?.materials.map(material=><option key={material} value={material}>{material}</option>)}</select></label></div><label className="teach-intervention-message">学习建议<textarea maxLength={3000} value={interventionDraft.message} onChange={event=>setInterventionDraft(current=>current?{...current,message:event.target.value}:current)}/><small>这里只填写学生接下来可以做什么，不包含成绩统计或给教师的处理建议。</small></label><footer><button type="button" onClick={()=>setInterventionDraft(null)}>取消</button><button type="button" className="primary" disabled={!interventionDraft.message.trim()||!interventionCourse||interventionDraft.studentId==='全部'&&!interventionStudents.length} onClick={publishStudyIntervention}>发布建议</button></footer></section></div>}
  {preview&&<CourseDocumentPreview course={course} name={preview.name} initialLabel={preview.label} onClose={()=>setPreview(null)} studyLabel="引用本页提问" onStudy={section=>citeSection(preview.name,section)}/>}
  <ArtifactReadStatus {...studentPreview}/>
  {studentMaterialPreview&&<div className="overlay teach-student-material-preview-overlay"><div className="modal teach-student-material-preview" ref={studentMaterialPreviewDialog} style={studentMaterialPreviewPosition?{left:studentMaterialPreviewPosition.left,top:studentMaterialPreviewPosition.top,transform:"none"}:undefined} role="dialog" aria-modal="false" aria-label="预览已转发给学生的资料"><header onPointerDown={beginStudentMaterialPreviewDrag} onPointerMove={moveStudentMaterialPreview} onPointerUp={endStudentMaterialPreviewDrag} onPointerCancel={endStudentMaterialPreviewDrag}><div><span>{learningNoteScene(studentMaterialPreview)} · 已转发</span><h2>{studentMaterialPreview.title}</h2><small>更新于 {new Date(studentMaterialPreview.updatedAt).toLocaleString('zh-CN')}</small></div><div className="teach-student-preview-window-actions"><button type="button" className="teach-preview-lock" aria-pressed={studentMaterialPreviewLocked} onClick={()=>setStudentMaterialPreviewLocked(locked=>!locked)}>{studentMaterialPreviewLocked?"已锁定":"锁定窗口"}</button><button type="button" aria-label={studentMaterialPreviewLocked?"请先解锁预览":"关闭预览"} disabled={studentMaterialPreviewLocked} onClick={closeStudentMaterialPreview}>×</button></div></header><div className="teach-student-material-preview-content learning-document-content"><PublishedLearningNoteView note={studentMaterialPreview} store={store} user={user} setStore={setStore} notify={notify}/></div><footer><span>{studentMaterialPreview.studentIds?.length?`定向发送给 ${studentMaterialPreview.studentIds.length} 位学生`:'已发送给当前班级学生'}</span><button type="button" className="is-danger" onClick={()=>deletePublishedStudentNote(studentMaterialPreview)}>删除资料</button></footer></div></div>}
 </div>;
}

function TeacherStudioPicker({open,busy,courseName,mode,selectedMaterials,kind,cardCount,onCardCount,instructions,onInstructions,onClose,onGenerate}:{open:boolean;busy:boolean;courseName:string;mode:string;selectedMaterials:string[];kind:StudioKind;cardCount:number;onCardCount:(value:number)=>void;instructions:string;onInstructions:(value:string)=>void;onClose:()=>void;onGenerate:()=>void}){
 const dialog=useDialogKeyboard(open,onClose);if(!open)return null;
 return <div className="teach-avatar-knowledge-backdrop teach-studio-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)onClose()}}><section className="modal study-generation-dialog teach-studio-dialog" role="dialog" aria-modal="true" aria-label="生成学习资源" ref={dialog}>
  <div className="modal-head"><div><small className="studio-dialog-eyebrow">STUDIO · 教学创作</small><h2>生成{kind==='知识卡片与学习笔记'?'知识卡片':kind}</h2><p>使用已选课程资料生成，结果会直接加入当前会话。</p></div><button type="button" aria-label="关闭生成" disabled={busy} onClick={onClose}>×</button></div>
  <section className="studio-dialog-context"><div className="studio-dialog-context-top"><div><small>成果归属</small><b>{courseName}</b></div><span>{mode}</span></div><div className="studio-dialog-source-head"><span>已选学习来源</span><b>{selectedMaterials.length} 份</b></div><div className="studio-dialog-source-list">{selectedMaterials.length?selectedMaterials.map(material=><span key={material}>{material}</span>):<span className="is-empty">尚未选择资料</span>}</div></section>
  {kind==='记忆闪卡'&&<div className="quiz-count-field teach-studio-card-count"><label htmlFor="teacher-studio-card-count">闪卡数量</label><div className="quiz-count-stepper"><button type="button" aria-label="减少闪卡数量" disabled={cardCount<=1} onClick={()=>onCardCount(Math.max(1,cardCount-1))}>−</button><input id="teacher-studio-card-count" type="number" min={1} max={20} value={cardCount} onChange={event=>{const value=Number(event.target.value);if(Number.isInteger(value)&&value>=1&&value<=20)onCardCount(value)}}/><button type="button" aria-label="增加闪卡数量" disabled={cardCount>=20} onClick={()=>onCardCount(Math.min(20,cardCount+1))}>+</button><span>张</span></div><small>支持 1–20 张；按已选资料生成并附出处。</small></div>}
  <label className="teach-studio-instructions">补充要求 <small>选填 · 最多 500 字</small><textarea maxLength={500} rows={3} value={instructions} onChange={event=>onInstructions(event.target.value)} placeholder="例如：面向初学者，突出概念之间的区别。"/></label>
  <footer className="modal-actions"><small>按模型实际用量扣除积分 · 生成后可在会话中查看</small><button type="button" className="primary" disabled={busy||!selectedMaterials.length} onClick={onGenerate}>{busy?'正在生成…':'生成并放入会话'}</button></footer>
 </section></div>;
}

function AutoGrowTextarea({maxAutoHeight,...props}:TextareaHTMLAttributes<HTMLTextAreaElement>&{maxAutoHeight?:number}){
 const ref=useRef<HTMLTextAreaElement>(null),value=props.value;
 useLayoutEffect(()=>{const textarea=ref.current;if(!textarea)return;textarea.style.height='auto';const height=maxAutoHeight?Math.min(textarea.scrollHeight,maxAutoHeight):textarea.scrollHeight;textarea.style.height=`${height}px`;textarea.style.overflowY=textarea.scrollHeight>height?'auto':'hidden'},[value,maxAutoHeight]);
 return <textarea {...props} ref={ref} className={`${props.className||''} teach-quiz-auto-grow`} style={{...props.style,minHeight:0,boxSizing:'border-box',resize:'vertical'}}/>;
}
function QuizReviewFields({row,materials,onChange}:{row:QuizReviewDraft;materials:string[];onChange:(patch:Partial<QuizReviewDraft>)=>void}){
 const hasOptions=['单选题','多选题','判断题'].includes(row.type),hasAnswer=['填空题','简答题','论述题','案例分析题','计算题','材料分析题'].includes(row.type);
 function changeType(type:QuizType){onChange({type,options:type==='判断题'?['正确','错误']:['单选题','多选题','排序题'].includes(type)?(row.options.length?row.options:['','','','']):[],matchingLeft:row.matchingLeft.length?row.matchingLeft:['','',''],matchingRight:row.matchingRight.length?row.matchingRight:['','',''],blankAnswers:[],tolerance:0,correct:0,correctAnswers:type==='排序题'?(row.options.length?row.options:['','','','']).map((_,i)=>i):type==='连线题'?(row.matchingLeft.length?row.matchingLeft:['','','']).map((_,i)=>i):[],answer:''})}
 function toggleCorrect(index:number){onChange({correctAnswers:row.correctAnswers.includes(index)?row.correctAnswers.filter(i=>i!==index):[...row.correctAnswers,index]})}
 return <div className="teach-quiz-edit-grid">
  <label className="field">题型<select value={row.type} onChange={e=>changeType(e.target.value as QuizType)}>{quizTypes.map(type=><option key={type}>{type}</option>)}</select></label>
  <label className="field">知识点<input maxLength={100} value={row.point} onChange={e=>onChange({point:e.target.value})}/></label>
  <label className="field">关联资料<select value={row.material} onChange={e=>onChange({material:e.target.value})}><option value="">不指定</option>{materials.map(material=><option key={material} value={material}>{material}</option>)}</select></label>
  {row.type==='材料分析题'&&<label className="field teach-quiz-question-field">材料原文<AutoGrowTextarea rows={3} maxLength={6000} value={row.materialText||''} onChange={e=>onChange({materialText:e.target.value})}/></label>}
  <label className="field teach-quiz-question-field">题干<AutoGrowTextarea rows={2} maxLength={row.type==='材料分析题'?6000:500} value={row.question} onChange={e=>onChange({question:e.target.value})}/></label>
  {hasOptions&&<><div className="teach-quiz-option-fields teach-quiz-question-field">{row.options.map((option,index)=><div className="teach-quiz-option-edit" key={index}><label className="field">选项 {String.fromCharCode(65+index)}<input maxLength={200} readOnly={row.type==='判断题'} value={option} onChange={e=>onChange({options:row.options.map((old,i)=>i===index?e.target.value:old)})}/></label>{row.type==='多选题'?<label className="teach-quiz-correct-toggle"><input type="checkbox" checked={row.correctAnswers.includes(index)} onChange={()=>toggleCorrect(index)}/>正确答案</label>:<label className="teach-quiz-correct-toggle"><input type="radio" name={'quiz-correct-'+row.key} checked={row.correct===index} onChange={()=>onChange({correct:index})}/>正确答案</label>}{row.type!=='判断题'&&row.options.length>2&&<button type="button" onClick={()=>onChange({options:row.options.filter((_,i)=>i!==index),correct:Math.max(0,row.correct>=index?row.correct-1:row.correct),correctAnswers:row.correctAnswers.filter(i=>i!==index).map(i=>i>index?i-1:i)})}>移除</button>}</div>)}{row.type!=='判断题'&&row.options.length<6&&<button type="button" onClick={()=>onChange({options:[...row.options,'']})}>＋ 添加选项</button>}</div>
   {row.type==='多选题'&&<p className="teach-quiz-field-hint teach-quiz-question-field">勾选全部正确选项。</p>}
  </>}
  {row.type==='排序题'&&<label className="field teach-quiz-question-field">待排序条目（每行一项，按正确顺序填写）<AutoGrowTextarea rows={4} value={row.options.join('\n')} onChange={e=>{const options=e.target.value.split(/\r?\n/).slice(0,10);onChange({options,correctAnswers:options.map((_,i)=>i)})}}/></label>}
  {row.type==='连线题'&&<div className="teach-quiz-question-field"><label className="field">左侧项目（每行一项）<AutoGrowTextarea rows={4} value={row.matchingLeft.join('\n')} onChange={e=>{const matchingLeft=e.target.value.split(/\r?\n/).slice(0,10);onChange({matchingLeft,correctAnswers:matchingLeft.map((_,i)=>Math.min(i,Math.max(0,row.matchingRight.length-1)))})}}/></label><label className="field">右侧答案（每行一项）<AutoGrowTextarea rows={4} value={row.matchingRight.join('\n')} onChange={e=>{const matchingRight=e.target.value.split(/\r?\n/).slice(0,10);onChange({matchingRight,correctAnswers:row.matchingLeft.map((_,i)=>Math.min(i,Math.max(0,matchingRight.length-1)))})}}/></label>{row.matchingLeft.map((left,i)=><label className="field" key={i}>{left||`左侧 ${i+1} 对应`}<select value={row.correctAnswers[i]??''} onChange={e=>onChange({correctAnswers:row.matchingLeft.map((_,j)=>j===i?Number(e.target.value):row.correctAnswers[j]??0)})}><option value="">选择对应项</option>{row.matchingRight.map((right,j)=><option key={j} value={j}>{right||`右侧 ${j+1}`}</option>)}</select></label>)}</div>}
  {row.type==='计算题'&&<label className="field teach-quiz-question-field">允许误差（数值答案）<input type="number" min="0" max="1000000" step="any" value={row.tolerance} onChange={e=>onChange({tolerance:Number(e.target.value)||0})}/></label>}
  {row.type==='填空题'&&<label className="field teach-quiz-question-field">多空答案（每行一个空，多个可接受写法用 | 分隔）<AutoGrowTextarea rows={3} value={row.blankAnswers.map(values=>values.join(' | ')).join('\n')} onChange={e=>onChange({blankAnswers:e.target.value.split(/\r?\n/).filter(line=>line.trim()).map(line=>line.split('|').map(value=>value.trim()).filter(Boolean))})}/></label>}
  {hasAnswer&&<label className="field teach-quiz-question-field">{row.type==='填空题'?'标准答案（每行一种可接受写法）':'参考答案与评分要点'}<AutoGrowTextarea rows={4} maxLength={6000} value={row.answer} placeholder={row.type==='填空题'?'例如：公共物品\n公共品':'填写参考答案，并说明得分要点。'} onChange={e=>onChange({answer:e.target.value})}/></label>}
  <label className="field teach-quiz-question-field">{hasAnswer?'解析 / 评分标准':'答案解析'}<AutoGrowTextarea rows={2} maxLength={2000} value={row.explanation} onChange={e=>onChange({explanation:e.target.value})}/></label>
 </div>;
}

function teachingOutlineTitle(content:string,courseName:string){
 const heading=content.replace(/\r\n?/g,'\n').match(/^\s*#{1,3}\s+(.+?)\s*$/m)?.[1]?.replace(/\*\*(.*?)\*\*/g,'$1').replace(/__(.*?)__/g,'$1').trim();
 return (heading||`${courseName} · 学生学习资料`).slice(0,120);
}

function classroomPromptContent(prompts:StudentPrepPrompt[]){return '课堂答疑快捷问题\n\n'+prompts.map((item,index)=>`${index+1}. ${item.label}：${item.prompt}`).join('\n')}

function TeachingDraftEditor({draft,onChange,onClose,onDiscard,onSave,className,studentScene='课前预习',studentPrompts:initialPrompts=[]}:{draft:{title:string;content:string};onChange:(d:{title:string;content:string})=>void;onClose:()=>void;onDiscard:()=>void;onSave:(destination:'note'|'product'|'knowledge'|'publish',settings?:{studentPrompts:StudentPrepPrompt[]})=>void;className:string;studentScene?:import('./identity').LearningMode;studentPrompts?:StudentPrepPrompt[]}){
 const [studentPrompts,setStudentPrompts]=useState<StudentPrepPrompt[]>(initialPrompts);
 const promptOnly=studentScene==='课堂答疑'&&studentPrompts.length===3;
  const close=()=>onClose();
  return <section className={'teach-draft-modal teach-draft-inline'+(promptOnly?' teach-draft-modal-prompt-only':'')} role="region" aria-label={promptOnly?'编辑学生答疑问题':'编辑教学内容'}>
   <div className="teach-draft-head"><div><span>AI 教学辅助 · 教师审核</span><h2>编辑教学内容</h2><p>编辑完成后，可保存为教师笔记、教学产物或分身知识，也可转发给当前班级学生。</p></div><div className="teach-draft-head-actions"><button onClick={close} aria-label="关闭编辑区">×</button></div></div>
  {promptOnly?<section className="teach-draft-publish-options teach-draft-prompt-only"><header><div><b>学生端“试试这样问”</b><small>课堂答疑 · 编辑后同步到当前班级</small></div><span>{className}</span></header><div className="teach-draft-student-prompts">{studentPrompts.map((item,index)=><div key={index}><input aria-label={'问题'+(index+1)+'名称'} maxLength={60} value={item.label} onChange={e=>setStudentPrompts(rows=>rows.map((row,i)=>i===index?{...row,label:e.target.value}:row))}/><textarea aria-label={'问题'+(index+1)+'内容'} maxLength={500} value={item.prompt} onChange={e=>setStudentPrompts(rows=>rows.map((row,i)=>i===index?{...row,prompt:e.target.value}:row))}/></div>)}</div></section>:<><label className="field teach-draft-title">标题<input maxLength={120} value={draft.title} onChange={e=>onChange({...draft,title:e.target.value})}/></label>
  <section className="teach-draft-document" aria-label="可编辑教学内容"><header><b>{studentScene==='课堂答疑'?'课堂讲义':studentScene==='课前预习'?'学生学习资料':'教学内容'}</b><small>点击正文即可编辑 · 标题与列表格式会保留</small></header><div className="teach-draft-document-content teach-draft-editable" contentEditable suppressContentEditableWarning role="textbox" aria-label="可编辑教学内容正文" aria-multiline="true" dangerouslySetInnerHTML={{__html:markdownToEditableHtml(draft.content||'')}} onBlur={event=>{const content=editableHtmlToMarkdown(event.currentTarget);if(content!==draft.content)onChange({...draft,content})}}/></section>
  <section className="teach-draft-publish-options"><header><div><b>发布给学生</b><small>当前班级 · {studentScene}</small></div><span>{className}</span></header><p className="teach-draft-publish-description">发布后会显示在学生端“学习来源”下方，作为可展开的补充资料；默认工作台内容会保留。</p>{studentPrompts.length===3?<div className="teach-draft-student-prompts"><b>{studentScene==='课堂答疑'?'课堂答疑问题 · 可编辑':'学生预习指令 · 可编辑'}</b>{studentPrompts.map((item,index)=><div key={index}><input aria-label={'指令'+(index+1)+'标题'} maxLength={60} value={item.label} onChange={e=>setStudentPrompts(rows=>rows.map((row,i)=>i===index?{...row,label:e.target.value}:row))}/><textarea aria-label={'指令'+(index+1)+'内容'} maxLength={500} value={item.prompt} onChange={e=>setStudentPrompts(rows=>rows.map((row,i)=>i===index?{...row,prompt:e.target.value}:row))}/></div>)}</div>:<p className="teach-draft-prompt-hint">学生端“试试这样问”尚未设置；可先生成三条课堂答疑问题再发布。</p>}</section></>}
  {promptOnly?<div className="teach-draft-footer"><span className="teach-hint">这三条问题会作为学生端快捷提问，不发布整篇 AI 回复。</span><div className="teach-draft-footer-actions"><button onClick={close}>取消</button><button className="primary" disabled={studentPrompts.some(item=>!item.label.trim()||!item.prompt.trim())} onClick={()=>onSave('publish',{studentPrompts})}>保存并同步到学生端</button></div></div>:<div className="teach-draft-footer"><div className="teach-draft-footer-note"><p className="teach-hint">教师笔记仅自己可见；转发会发送给当前班级，请先核对内容。</p></div><div className="teach-draft-footer-actions"><button className="teach-draft-discard" onClick={onDiscard}>删除</button><button disabled={!draft.title.trim()||!draft.content.trim()} onClick={()=>onSave('note',{studentPrompts})}>保存为教师笔记</button><button className="primary" disabled={!draft.title.trim()||!draft.content.trim()} onClick={()=>onSave('publish',{studentPrompts})}>转发给学生</button></div></div>}
  </section>;
}
