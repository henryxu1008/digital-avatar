import {ModelTestResponse} from './model-test-response';
import {CourseQARequestPanel} from './course-qa-request-ui';
import {teacherCourseQARequests} from './course-qa-requests';
import {handleCourseQARequests} from './course-qa-requests';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent,type TextareaHTMLAttributes} from 'react';
import type {Dispatch,SetStateAction} from 'react';
import type {Course,CourseChat,Store,User,Work} from './identity';
import {recordCourseChat,resolvePublishedCourseQA,visibleCourseChats,scopedState,sendStudyIntervention,canManageSharedCourseQA,normalizeCourseQAQuestion,saveCourseQA,teacherCourseQA} from './identity';
import {loadCourseFile} from './course-files';
import {matchDocumentSections} from './course-file-meta';
import type {DocumentHit} from './course-file-meta';
import {materialSections} from './course-materials';
import {CourseDocumentPreview} from './course-document-ui';
import {notesFor,noteSourceAllowed,saveLearningNote,removeLearningNote,learningNoteScene,publishedMaterialsForTeacher,isClassroomPromptShortcut} from './learning-notes';
import type {StudentPrepPrompt} from './learning-notes';
import {artifactsFor,saveTeachingArtifact} from './learning-artifacts';
import {knowledgeFor,knowledgeAvatarIds,addKnowledgeEntry,knowledgeRefreshSource,refreshKnowledgeEntry} from './personal-knowledge';
import {avatarBlocked} from './avatar-moderation';
import {useDialogKeyboard} from './use-dialog-keyboard';
import {teachingScenes,teachingContext,teachingImageTopicMatches,teachingCoverageContext,isTeachingCoverageQuestion,teachingMessages,teachingQuote,commitTeachingTurn,commitTeachingStudioTurn,commitCourseImageTurn} from './teaching-intelligence';
import {isStudentPromptRequest,sanitizeCoverageReview,teachingIntent} from '../shared/teaching-format.mjs';
import type {PrepDraftContext,TeachingContinuationContext,TeachingCoverageScope,TeachingPrompt,TeachingQuiz,TeachingResult} from './teaching-intelligence';
import {teacherQuestions,saveQuestion} from './course-quiz';
import {gradeAssignmentItems} from './assignment-items';
import {quizTypes,quizType} from './course-quiz';
import type {QuizInput,QuizType} from './course-quiz';
import {resolveModelRoute} from './model-routing';
import {isLocalConnection,modelConnection} from './model-connection';
import {modelPointRates} from './model-point-pricing';
import {GeneralConversationPane} from './general-conversation-pane';
import {generalChats,editGeneralAssistantMessage} from './general-conversation';
import {useReplyReadAloud} from './reply-read-aloud';
import {generateStudentStudio} from './student-studio-ai';
import {StudioArtifactView,StudioWorkbench,studioIconGlyph} from './studio-workbench';
import {PublishedLearningNoteView} from './published-learning-note-view';
import type {StudioKind,StudioOutput} from './studio-tasks';

import {spendablePoints} from './wallet-allocation';
import {persistEditorStore} from './local-persistence';
import {contentBlocked} from './content-safety';
import {copyChatAttachment,removeChatAttachment} from './chat-attachments';
import {AttachmentView} from './chat-attachments';
import type {ChatAttachment} from './chat-attachments';
import {ChatImageGeneration} from './chat-image-generation';
import {marketMediaIntent,marketMediaInput} from './market-media';
import {requestTeachingAI} from './teaching-ai-client';
import {teacherAIStudyInsightMultiScopePrompt as teacherAIStudyInsightPrompt} from './teacher-ai-study-insight';
import {markdownToEditableHtml,editableHtmlToMarkdown} from './editable-markdown';
import {Eye,FileText} from 'lucide-react';
import './teacher-teaching-workspace.css';
import './studio-dialog.css';

type Props={store:Store;user:User;course:Course;courses:Course[];onCourse:(id:number)=>void;setStore:Dispatch<SetStateAction<Store>>;notify:(s:string)=>void;onTool:(page:string,id:number)=>void;onQA:(id:string,version:number)=>void;onCreateQA:(draft:{question:string;answer:string;source:string;requestIds?:string[];courseId?:number;scope?:'course'|'class';items?:{question:string;answer:string}[]})=>void;onCreateQuiz:(draft:{question:string;material:string;explanation:string;point?:string;options?:string[];correct?:number})=>void;initialFreeAvatarId?:number;initialFreeConversationKey?:number};
const modes=['备课','出题','答疑','批阅','学情分析'] as const;
const reviewPromptPrefix='请基于已选课程资料整理定向复习建议：';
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
const classroomPromptGenerationPrefix='为学生端生成三条课堂答疑快捷问题：';
const classroomPromptGenerationInstruction=classroomPromptGenerationPrefix+'结合已选课程资料，生成三条学生能看懂的课堂答疑问题：了解本章、攻克难点、检查掌握。每条附一句教师参考答案。';
const teacherStudioKinds=['记忆闪卡','思维导图','课件PPT','知识信息图'] as const satisfies readonly StudioKind[];
const teacherStudioDescriptions:Record<(typeof teacherStudioKinds)[number],string>={'记忆闪卡':'重点概念与问答卡片','思维导图':'梳理知识层级与关联','课件PPT':'生成课堂讲授幻灯片','知识信息图':'用图文结构呈现知识'};
const studioOutputText=(output:StudioOutput)=>output.cards.map((card,index)=>`${index+1}. ${card.heading}\n${card.text}\n来源：${card.source} · ${card.label}`).join('\n\n');
type QuizGenerationScope='教材重点'|'教材与实际应用'|'综合拓展';
type QuizGenerationDifficulty='基础'|'进阶'|'挑战';
type QuizBatchConfig={count:number;difficulty:QuizGenerationDifficulty;scope:QuizGenerationScope;extra:string;optionCount:number;subQuestionCount:number;calculationSteps:boolean};
type QuizBatchProgress={total:number;done:number;activeType?:QuizType;running:boolean;failedTypes:QuizType[];returnedByType:Partial<Record<QuizType,number>>;config:QuizBatchConfig};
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
 const inline=[...value.matchAll(/(了解本章|弄懂难点|检查掌握)\s*\|\|\|\s*([\s\S]*?)(?=\s*(?:了解本章|弄懂难点|检查掌握)\s*\|\|\||$)/g)].map(match=>({label:match[1],prompt:match[2].replace(/^[\s|；;，,]+|[\s|；;，,]+$/g,'').trim()})).filter(item=>item.prompt);
 if(inline.length===3)return inline;
 return value.replace(/<br\s*\/?\s*>/gi,'\n').split(/\r?\n/).map(line=>line.trim().replace(/^[-*+\d.、)）\s]+/,'' )).filter(Boolean).map(line=>{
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
type QuizReviewDraft={key:string;type:QuizType;point:string;question:string;options:string[];matchingLeft:string[];matchingRight:string[];blankAnswers:string[][];tolerance:number;correct:number;correctAnswers:number[];answer:string;explanation:string;material:string;sourceUnverified:boolean;selected:boolean;alreadySaved:boolean};
function normalizedQuizQuestion(value:string){return value.toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'')}
function quizQuestionSimilarity(left:string,right:string){const a=[...normalizedQuizQuestion(left)],b=[...normalizedQuizQuestion(right)];if(a.length<14||b.length<14)return 0;const pairs=(chars:string[])=>new Set(chars.slice(0,-1).map((char,index)=>char+chars[index+1])),pa=pairs(a),pb=pairs(b);let shared=0;for(const pair of pa)if(pb.has(pair))shared++;return pa.size+pb.size?2*shared/(pa.size+pb.size):0}
function quizReviewIssue(row:QuizReviewDraft,courseMaterials:string[]){
 if(row.sourceUnverified)return '请先核对并选择关联资料，或确认这道题属于“AI补充（资料未覆盖）”。';if(row.material==='AI补充（资料未覆盖）'&&!row.explanation.trim().startsWith('AI补充（资料未覆盖）'))return 'AI 补充题目的解析需要标明“AI补充（资料未覆盖）”。';if(!row.point.trim())return '请补充考查知识点。';if(!row.question.trim())return '请补充题干。';if(!row.explanation.trim())return '请补充答案解析或评分要点。';if(row.material&&row.material!=='AI补充（资料未覆盖）'&&!courseMaterials.includes(row.material))return '关联资料已不可用，请重新选择。';
  if(['单选题','多选题','排序题'].includes(row.type)){const max=row.type==='排序题'?10:6;if(row.options.length<2)return '至少需要 2 个选项。';if(row.options.length>max)return `${row.type}最多 ${max} 个选项，请移除多余选项。`;if(row.options.some(option=>!option.trim()))return '请补全所有选项，或移除空选项。';if(new Set(row.options.map(option=>option.trim())).size!==row.options.length)return '选项内容重复，请修改后再保存。'}
  if(['单选题','多选题'].includes(row.type)){const missing=row.options.map((_,index)=>String.fromCharCode(65+index)).filter(letter=>!new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:选项\\s*${letter}|${letter}\\s*(?:项|选项|[.、．:：]))`,'iu').test(row.explanation));if(missing.length)return `解析未逐项说明 ${missing.join('、')} 项；请补充每个选项正确或错误的原因。`}
 if(['单选题','判断题'].includes(row.type)&&(!Number.isInteger(row.correct)||row.correct<0||row.correct>=(row.type==='判断题'?2:row.options.length)))return '请核对并选择一个有效的正确答案。';
 if(row.type==='多选题'&&(!row.correctAnswers.length||row.correctAnswers.some(index=>index<0||index>=row.options.length)))return '请选择至少一个有效的正确答案。';
 if(row.type==='排序题'&&(row.correctAnswers.length!==row.options.length||new Set(row.correctAnswers).size!==row.options.length||row.correctAnswers.some(index=>index<0||index>=row.options.length)))return '请设置完整且不重复的正确顺序。';
 if(row.type==='连线题'&&(row.matchingLeft.length<2||row.matchingLeft.length!==row.matchingRight.length||row.correctAnswers.length!==row.matchingLeft.length||row.correctAnswers.some(index=>index<0||index>=row.matchingRight.length)))return '请补全左右项目，并为每项设置有效对应答案。';
 if(['案例分析题','材料分析题'].includes(row.type)){const expected=[...row.question.matchAll(/第[一二三四五六七八九十\d]+问/g)].length;if(expected){const answerCount=[...row.answer.matchAll(/第[一二三四五六七八九十\d]+问/g)].length,scoringCount=[...row.explanation.matchAll(/第[一二三四五六七八九十\d]+问/g)].length;if(answerCount<expected)return `题干有 ${expected} 个小问，请在参考答案中逐问作答并标明“第1问”等编号。`;if(scoringCount<expected)return `请在解析/评分标准中为 ${expected} 个小问分别列出评分点。`}}
 if(row.type==='填空题'){const blankCount=[...row.question.matchAll(/_{2,}|[（(]\s*[）)]/g)].length,answerCount=row.blankAnswers.length||row.answer.split(/\r?\n/).map(value=>value.trim()).filter(Boolean).length;if(!blankCount)return '请在题干中用“______”标出每个空。';if(!answerCount)return '请逐空填写标准答案。';if(blankCount!==answerCount)return `题干有 ${blankCount} 个空，标准答案需要逐空填写 ${blankCount} 项。`}if(row.type==='计算题'&&!row.answer.trim())return '请填写计算题参考答案。';if(['简答题','论述题','案例分析题','材料分析题'].includes(row.type)&&(!row.answer.trim()||/^(?:见(?:上方|上文|以上|前文).{0,18}(?:示范答案|参考答案|答案)|详见(?:上方|上文|解析)|同上|略|答案见上文)[。！!：:\s]*$/i.test(row.answer.trim())))return '请填写完整、可直接阅读的参考答案，不要使用“见上方示范答案”等占位文字。';return '';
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
export function TeacherTeachingWorkspace({store,user,course,courses,onCourse,setStore,notify,onTool,onQA,onCreateQA,onCreateQuiz,initialFreeAvatarId,initialFreeConversationKey}:Props){
 const storageKey='teacher-workspace:'+user.id+':'+course.id;
 const classSelectionKey='teacher-workspace-classes:'+user.id+':'+(course.courseGroupId||course.id),availableClassIds=useMemo(()=>[...new Set(courses.filter(item=>course.courseGroupId?item.courseGroupId===course.courseGroupId:item.id===course.id).map(item=>item.classId))],[courses,course.courseGroupId,course.id]);
 const [initial]=useState(()=>{
  try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved)return {
   sources:course.materials.filter(m=>!!course.materialAssets?.[m]&&(!Array.isArray(saved.sources)||saved.sources.includes(m))),
   mode:modes.find(m=>m===saved.mode)||'备课' as const,
   question:typeof saved.question==='string'?saved.question.slice(0,2000):'',
   aiReviewMode:typeof saved.aiReviewModeV2==='boolean'?saved.aiReviewModeV2:undefined,
   citation:saved.citation&&course.materialAssets?.[saved.citation.material]?.id===saved.citation.assetId&&typeof saved.citation.label==='string'&&typeof saved.citation.excerpt==='string'&&saved.citation.excerpt.length<=800?saved.citation as DocumentHit:undefined
  }}catch{}
  return {sources:course.materials.filter(m=>!!course.materialAssets?.[m]),mode:'备课' as const,question:'',citation:undefined,aiReviewMode:undefined};
 });
 const [sources,setSources]=useState(initial.sources),[mode,setMode]=useState<typeof modes[number]>(initial.mode),[showAllModeHistory,setShowAllModeHistory]=useState(false);
 const [workspaceMode,setWorkspaceMode]=useState<'教学模式'|'自由模式'>(()=>{try{return sessionStorage.getItem('teacher-workspace-mode:'+user.id)==='自由模式'?'自由模式':'教学模式'}catch{return '教学模式'}});
 const clearedPageKey=storageKey+':cleared-pages';
 const [clearedPageAt,setClearedPageAt]=useState<Record<string,number>>(()=>{try{const value=JSON.parse(sessionStorage.getItem(clearedPageKey)||'{}');return value&&typeof value==='object'?value:{}}catch{return {}}});
 const freeConversationKey='teacher-free-conversation:'+user.id;
 const [freeConversationId,setFreeConversationId]=useState<string|undefined>(()=>{try{return sessionStorage.getItem(freeConversationKey)||undefined}catch{return undefined}});
 const [freeDraft,setFreeDraft]=useState(''),[freeFile,setFreeFile]=useState<File|null>(null),[freeListening,setFreeListening]=useState(false),[freeBusy,setFreeBusy]=useState(false);
 const [sourceQuery,setSourceQuery]=useState('');
 const [selectedClassIds,setSelectedClassIds]=useState<string[]>(()=>{try{const saved=JSON.parse(sessionStorage.getItem(classSelectionKey)||'null');if(Array.isArray(saved)){const valid=[...new Set(saved.filter((id):id is string=>typeof id==='string'&&availableClassIds.includes(id)))];if(valid.length)return valid}}catch{}return [course.classId]});
 const [classPickerOpen,setClassPickerOpen]=useState(false);
 const classPickerRef=useRef<HTMLDivElement>(null);
 const [feedback,setFeedback]=useState('');
 const [courseImageRequest,setCourseImageRequest]=useState<{id:string;question:string;prompt:string;billingPrompt:string;hits:DocumentHit[];mode:string}|null>(null);
 const [reviewWorkId,setReviewWorkId]=useState<number|undefined>(),[reviewQueueOpen,setReviewQueueOpen]=useState(false);
 const [aiReviewDraft,setAIReviewDraft]=useState<{workId:number;sourceTime:number;grades:Record<string,{score:string;comment:string}>;overallComment:string}|null>(null);
 const [reviewBatch,setReviewBatch]=useState<{status:'idle'|'running'|'paused'|'done';total:number;completed:number;currentWorkId?:number}>({status:'idle',total:0,completed:0});
 const [interventionDraft,setInterventionDraft]=useState<{courseId:number;studentId:string;kind:'复习资料'|'定向答疑';material:string;message:string;point:string}|null>(null);
 const reviewBatchStopRef=useRef(false);
 const [toolsOpen,setToolsOpen]=useState(false),[focusTeaching,setFocusTeaching]=useState(false),[recentNoteId,setRecentNoteId]=useState<string|null>(null);
 const [studioPickerOpen,setStudioPickerOpen]=useState(false),[studioKind,setStudioKind]=useState<StudioKind>('记忆闪卡'),[studioInstructions,setStudioInstructions]=useState(''),[studioBackground,setStudioBackground]=useState<{kind:StudioKind;mode:typeof modes[number];status:'running'|'complete'|'failed';message:string}|null>(null);
 const [studioCardCount,setStudioCardCount]=useState(6);
 const studioBackgroundRunning=useRef(false);
 const [freeStudioOpen,setFreeStudioOpen]=useState(false);
 const [avatarKnowledgeOpen,setAvatarKnowledgeOpen]=useState(false),[avatarKnowledgeTargetId,setAvatarKnowledgeTargetId]=useState(''),[avatarKnowledgeBaseId,setAvatarKnowledgeBaseId]=useState('');
 const [qaReviewLaunch,setQaReviewLaunch]=useState(0);
 const [qaReviewAnswers,setQaReviewAnswers]=useState<Record<number,string>>({});
 const [qaPreview,setQAPreview]=useState<{time:number;source:string;rows:{question:string;answer:string;selected:boolean}[]}|null>(null);
 const [qaScopeDialog,setQAScopeDialog]=useState<{time:number;source:string;items:{question:string;answer:string}[];scope:'course'|'class'}|null>(null);
 const [quizReviewSourceTime,setQuizReviewSourceTime]=useState<number|undefined>(),[quizReviewRows,setQuizReviewRows]=useState<QuizReviewDraft[]>([]),[quizReviewError,setQuizReviewError]=useState('');
 const [questionPromptPickerOpen,setQuestionPromptPickerOpen]=useState(false),[quizSelectedTypes,setQuizSelectedTypes]=useState<QuizType[]>(['单选题']),[quizCountPerType,setQuizCountPerType]=useState(1),[quizDifficulty,setQuizDifficulty]=useState<QuizGenerationDifficulty>('进阶'),[quizGenerationScope,setQuizGenerationScope]=useState<QuizGenerationScope>('教材与实际应用'),[quizOptionCount,setQuizOptionCount]=useState(4),[quizSubQuestionCount,setQuizSubQuestionCount]=useState(2),[quizCalculationSteps,setQuizCalculationSteps]=useState(true),[quizBatchProgress,setQuizBatchProgress]=useState<QuizBatchProgress|null>(null);
 const quizPerTypeLimit=Math.max(1,Math.floor(20/Math.max(quizSelectedTypes.length,1)));
 const [prepPromptPickerOpen,setPrepPromptPickerOpen]=useState(false);
 const [aiTeachingCommandsOpen,setAITeachingCommandsOpen]=useState(false);
 const [aiTeachingCommandExpanded,setAITeachingCommandExpanded]=useState(true);
 const [aiReviewMode,setAIReviewMode]=useState(()=>initial.aiReviewMode??(()=>{const latestStudyChat=[...(store.personal[user.id]?.courseChats||[])].filter(item=>item.courseId===course.id&&item.mode===scene['学情分析']).sort((a,b)=>b.time-a.time)[0];return !!latestStudyChat?.q.startsWith(reviewPromptPrefix)})());
  const [studyInsightOpen,setStudyInsightOpen]=useState(false),[studyInsightTarget,setStudyInsightTarget]=useState<'class'|'student'>('class'),[studyInsightStudentId,setStudyInsightStudentId]=useState('');
 const [customTeachingPrompts,setCustomTeachingPrompts]=useState<Record<string,string[]>>(()=>store.personal[user.id]?.courseTeachingPrompts||{});
 const [historyLimit,setHistoryLimit]=useState(20);
 const [question,setQuestion]=useState(initial.question),[busy,setBusy]=useState(false),[backgroundGenerating,setBackgroundGenerating]=useState(false),[pendingTurn,setPendingTurn]=useState<{question:string;mode:string}|null>(null),[preview,setPreview]=useState<{name:string;label?:string}|null>(null);
 const [studentMaterialPreviewId,setStudentMaterialPreviewId]=useState<string|null>(null),[studentMaterialPreviewLocked,setStudentMaterialPreviewLocked]=useState(false),[studentMaterialPreviewPosition,setStudentMaterialPreviewPosition]=useState<{left:number;top:number}|null>(null),[continuationTime,setContinuationTime]=useState<number|null>(null);
 const [citation,setCitation]=useState<DocumentHit|undefined>(initial.citation);const questionRef=useRef<HTMLTextAreaElement>(null);
 const avatarKnowledgeDialog=useDialogKeyboard(avatarKnowledgeOpen,()=>setAvatarKnowledgeOpen(false)),studyInsightDialog=useDialogKeyboard(studyInsightOpen,()=>setStudyInsightOpen(false)),interventionDialog=useDialogKeyboard(!!interventionDraft,()=>setInterventionDraft(null)),qaScopeDialogRef=useDialogKeyboard(!!qaScopeDialog,()=>setQAScopeDialog(null));
 const freeChat=generalChats(store,user).find(item=>item.id===freeConversationId&&!item.archivedAt);
 const freeReader=useReplyReadAloud(freeChat?.messages||[],{scope:'teacher-free:'+ (freeConversationId||'new'),preferenceKey:user.id});
 const studentMaterialPreviewDialog=useRef<HTMLDivElement>(null),studentMaterialPreviewDrag=useRef<{pointerId:number;x:number;y:number;left:number;top:number}|null>(null);
 const closeStudentMaterialPreview=()=>{if(studentMaterialPreviewLocked)return;setStudentMaterialPreviewId(null);setStudentMaterialPreviewPosition(null)};
 const openStudentMaterialPreview=(id:string)=>{setStudentMaterialPreviewPosition(null);setStudentMaterialPreviewLocked(false);setStudentMaterialPreviewId(id)};
 function beginStudentMaterialPreviewDrag(event:ReactPointerEvent<HTMLElement>){if(event.button!==0||(event.target instanceof HTMLElement&&event.target.closest('button')))return;const rect=studentMaterialPreviewDialog.current?.getBoundingClientRect();if(!rect)return;studentMaterialPreviewDrag.current={pointerId:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top};setStudentMaterialPreviewPosition({left:rect.left,top:rect.top});event.currentTarget.setPointerCapture(event.pointerId)}
 function moveStudentMaterialPreview(event:ReactPointerEvent<HTMLElement>){const drag=studentMaterialPreviewDrag.current,dialog=studentMaterialPreviewDialog.current;if(!drag||drag.pointerId!==event.pointerId||!dialog)return;const left=Math.max(8,Math.min(window.innerWidth-dialog.offsetWidth-8,drag.left+event.clientX-drag.x)),top=Math.max(8,Math.min(window.innerHeight-dialog.offsetHeight-8,drag.top+event.clientY-drag.y));setStudentMaterialPreviewPosition({left,top})}
 function endStudentMaterialPreviewDrag(event:ReactPointerEvent<HTMLElement>){if(studentMaterialPreviewDrag.current?.pointerId===event.pointerId)studentMaterialPreviewDrag.current=null}
 useEffect(()=>{if(!studentMaterialPreviewId)return;const closeOnEscape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!studentMaterialPreviewLocked){event.preventDefault();setStudentMaterialPreviewId(null);setStudentMaterialPreviewPosition(null)}};document.addEventListener('keydown',closeOnEscape);return()=>document.removeEventListener('keydown',closeOnEscape)},[studentMaterialPreviewId,studentMaterialPreviewLocked]);
 const [progress,setProgress]=useState<{done:number;total:number}|null>(null);
 const turnRecoveryKey='digital-avatar:pending-teacher-chat:'+user.id+':'+course.id,turnRecoveryStarted=useRef(false);
 const [reviewSend,setReviewSend]=useState<{sourceTime:number;recipient:string;material:string;message:string;sources:string[];sourceVersions:Record<string,string>;published?:boolean;recipientCount?:number}|null>(null);
 const operation=useRef(0),activeOperation=useRef(false),historyAnchor=useRef<{height:number;top:number}|null>(null),prepDraftContextRef=useRef<PrepDraftContext|undefined>(undefined),continuationContextRef=useRef<TeachingContinuationContext|undefined>(undefined),fileCache=useRef(new Map<string,Promise<Awaited<ReturnType<typeof loadCourseFile>>['sections']>>());
  const studyInsightContextRef=useRef<{data:Record<string,unknown>;target:NonNullable<import('./identity').CourseChat['studyInsightTarget']>}|undefined>(undefined);
  const quizBatchStopRef=useRef(false),quizBatchRunningRef=useRef(false);
 const abortRef=useRef<AbortController|null>(null),keepTurnRunning=useRef(false),latestStore=useRef(store);latestStore.current=store;
 const teachingPromptKey=String(course.id),defaultAnswerPrompts=defaultClassroomPrompts.map(item=>`${item.label}|||${item.prompt}`),storedAnswerPrompts=customTeachingPrompts[teachingPromptKey]||[],answerPrompts=defaultAnswerPrompts.map((fallback,index)=>storedAnswerPrompts[index]||fallback),classroomPromptsReady=answerPrompts.length===3&&answerPrompts.every((value,index)=>{const item=classroomPromptParts(value,index);return !!item.label&&!!item.prompt});
 useEffect(()=>setCustomTeachingPrompts(store.personal[user.id]?.courseTeachingPrompts||{}),[user.id]);
 useEffect(()=>{const timer=window.setTimeout(()=>{const previous=latestStore.current,personal=previous.personal[user.id];if(!personal)return;const next={...previous,personal:{...previous.personal,[user.id]:{...personal,courseTeachingPrompts:customTeachingPrompts}}};try{persistEditorStore(next,previous);latestStore.current=next;setStore(next)}catch{setFeedback('指令暂未保存，请稍后重试。')}},350);return()=>window.clearTimeout(timer)},[customTeachingPrompts,user.id,setStore]);
 useEffect(()=>{if(!customTeachingPrompts[teachingPromptKey])return;const timer=window.setTimeout(()=>syncClassroomPrompts(customTeachingPrompts[teachingPromptKey],false),700);return()=>window.clearTimeout(timer)},[customTeachingPrompts,teachingPromptKey]);
 useEffect(()=>{if(!classPickerOpen)return;const outside=(event:PointerEvent)=>{if(!classPickerRef.current?.contains(event.target as Node))setClassPickerOpen(false)},escape=(event:KeyboardEvent)=>{if(event.key==='Escape')setClassPickerOpen(false)};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)}},[classPickerOpen]);
 useEffect(()=>{try{sessionStorage.setItem(storageKey,JSON.stringify({sources:sources.filter(m=>course.materials.includes(m)),mode,question,citation,aiReviewModeV2:aiReviewMode}))}catch{}},[storageKey,sources,mode,question,citation,aiReviewMode,course.materials]);
 useEffect(()=>{try{sessionStorage.setItem(clearedPageKey,JSON.stringify(clearedPageAt))}catch{}},[clearedPageKey,clearedPageAt]);
  useEffect(()=>{try{const valid=[...new Set(selectedClassIds.filter(id=>availableClassIds.includes(id)))];sessionStorage.setItem(classSelectionKey,JSON.stringify(valid.length?valid:[course.classId]))}catch{}},[classSelectionKey,course.classId,selectedClassIds,availableClassIds]);
 useEffect(()=>{try{if(freeConversationId)sessionStorage.setItem(freeConversationKey,freeConversationId);else sessionStorage.removeItem(freeConversationKey)}catch{}},[freeConversationKey,freeConversationId]);
 useEffect(()=>{try{sessionStorage.setItem('teacher-workspace-mode:'+user.id,workspaceMode)}catch{}},[user.id,workspaceMode]);
 useEffect(()=>{if(citation&&(!sources.includes(citation.material)||course.materialAssets?.[citation.material]?.id!==citation.assetId))setCitation(undefined)},[citation,sources,course.materialAssets]);
 useEffect(()=>{setSources(old=>old.every(m=>course.materials.includes(m)&&!!course.materialAssets?.[m])?old:old.filter(m=>course.materials.includes(m)&&!!course.materialAssets?.[m]))},[course.materials,course.materialAssets]);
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
   const frame=requestAnimationFrame(()=>{const target=editor||document.getElementById('teacher-chat-'+savedDraft.chatTime);target?.scrollIntoView({behavior:'smooth',block:'center'});editor?.focus({preventScroll:true})});
   return()=>cancelAnimationFrame(frame);
  },[savedDraft?.chatTime,savedDraft?.contentKind,!!draft]);
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;if(!keepTurnRunning.current)abortRef.current?.abort()}},[]);
  const messages=visibleCourseChats(store,user,course.id,{includeStudyInsight:true}),notes=notesFor(store,user).filter(n=>n.courseId===course.id&&noteSourceAllowed(store,user,n)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,5),publishedStudentNotes=publishedMaterialsForTeacher(store,user,course.id),studentMaterialPreview=publishedStudentNotes.find(n=>n.id===studentMaterialPreviewId),matchesCurrentSources=(message:import('./identity').CourseChat)=>message.sources.length===sources.length&&message.sources.every(material=>sources.includes(material)&&!!course.materialAssets?.[material]&&(!message.sourceVersions?.[material]||message.sourceVersions[material]===course.materialAssets[material].id)),matchesCurrentPrepNote=(note:import('./learning-notes').LearningNote)=>{const names=note.sourceMaterials||[];return (!names.length||names.length===sources.length&&names.every(material=>sources.includes(material)))&&(!note.sourceVersions||Object.entries(note.sourceVersions).every(([material,id])=>course.materialAssets?.[material]?.id===id))},latestPublishedPrepNote=publishedStudentNotes.find(n=>n.origin==='课程对话'&&learningNoteScene(n)==='课前预习'&&matchesCurrentPrepNote(n)),latestPrepDraftMessage=[...messages].reverse().find(m=>m.mode===scene['备课']&&m.teachingResult?.lesson&&(isStudentLearningGuide(m.q)||teachingIntent('备课',m.q)==='material-revision')&&matchesCurrentSources(m)),latestPrepCheckMessage=[...messages].reverse().find(m=>m.mode===scene['备课']&&m.teachingResult?.review&&teachingIntent('备课',m.q)==='coverage'&&matchesCurrentSources(m));
 const recentNote=notes.find(note=>note.id===recentNoteId);
 const generatedQuizRows=messages.flatMap(m=>(m.teachingResult?.quizzes||[]).map((q:TeachingQuiz,i:number)=>({key:String(m.time)+':'+i,q,source:m.sources[0]||''})));
 const pendingQARequests=teacherCourseQARequests(store,user,course.id,false);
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
  const toDraft=(key:string,q:TeachingQuiz,source:string):QuizReviewDraft=>{const type=quizType(q),question=typeof q.question==='string'?q.question:'',options=Array.isArray(q.options)?q.options.filter((option):option is string=>typeof option==='string').slice(0,10):[];if(type==='判断题')options.splice(0,options.length,'正确','错误');else if(type==='单选题')while(options.length<2)options.push('');const material=q.material==='AI补充（资料未覆盖）'?q.material:typeof q.material==='string'&&course.materials.includes(q.material)?q.material:course.materials.includes(source)?source:'';const alreadySaved=savedQuizTexts.has(normalizedQuizQuestion(question));return {key,type,point:typeof q.point==='string'?q.point:'',question,options,matchingLeft:q.matchingLeft||[],matchingRight:q.matchingRight||[],blankAnswers:q.blankAnswers||[],tolerance:q.tolerance||0,correct:Number.isInteger(q.correct)&&q.correct>=0&&q.correct<(type==='判断题'?2:options.length)?q.correct:-1,correctAnswers:Array.isArray(q.correctAnswers)?q.correctAnswers:[],answer:typeof q.answer==='string'?q.answer:'',explanation:typeof q.explanation==='string'?q.explanation:'',material,sourceUnverified:q.sourceUnverified===true,selected:!alreadySaved,alreadySaved}};
  const message=messages.find(item=>item.time===sourceTime),generated=generatedQuizRows.filter(row=>row.key.startsWith(String(sourceTime)+':'));
  const rows=(generated.length?generated:message?.mode===scene['出题']?parseTextQuizPack(message.a,message.sources.find(source=>course.materials.includes(source))||'').map((q,index)=>({key:`text:${sourceTime}:${index}`,q,source:q.material})):[]).map(row=>toDraft(row.key,row.q,row.source));
  if(extra&&!rows.some(row=>row.key===extra.key))rows.push(toDraft(extra.key,extra.q,extra.source));
  setQuizReviewError('');
  setQuizReviewRows(rows);
  setQuizReviewSourceTime(sourceTime);
 }
 useLayoutEffect(()=>{if(quizReviewSourceTime===undefined)return;const frame=window.requestAnimationFrame(()=>{quizReviewPanelRef.current?.scrollIntoView({block:'nearest',behavior:'smooth'})});return()=>window.cancelAnimationFrame(frame)},[quizReviewSourceTime,quizReviewRows.length]);
 function updateQuizReview(key:string,patch:Partial<QuizReviewDraft>){setQuizReviewRows(rows=>rows.map(row=>row.key===key?{...row,...patch}:row))}
 function saveQuizReview(){
  const selected=quizReviewRows.filter(row=>row.selected&&!row.alreadySaved);
  if(!selected.length){setQuizReviewError('请先勾选需要整理的题目。');return}
  const issue=selected.map(row=>quizReviewIssue(row,course.materials)).find(Boolean);
  if(issue){setQuizReviewError(issue);return}
  let next=store,added=0,duplicates=0;const seen=new Set(teacherQuestions(store,user,course.id).map(q=>normalizedQuizQuestion(q.question)));
  for(const row of selected){const question=row.question.trim(),normalized=normalizedQuizQuestion(question);if(seen.has(normalized)){duplicates++;continue}const input:QuizInput={type:row.type,point:row.point.trim(),question,options:row.options.map(option=>option.trim()),matchingLeft:row.matchingLeft.map(x=>x.trim()),matchingRight:row.matchingRight.map(x=>x.trim()),blankAnswers:row.blankAnswers, tolerance:row.tolerance,correct:row.correct,correctAnswers:row.correctAnswers,answer:row.answer.trim(),explanation:row.explanation.trim(),material:row.material&&row.material!=='AI补充（资料未覆盖）'?row.material:undefined,enabled:false};const updated=saveQuestion(next,user,course.id,input);if(updated===next){setQuizReviewError('保存未完成，请检查题目内容或当前课程权限。');return}next=updated;seen.add(normalized);added++}
  if(added)setStore(next);
  setQuizReviewSourceTime(undefined);
  setQuizReviewError('');
  notify(added?`${added} 道题已加入课程题库，均为未发布${duplicates?`；另有 ${duplicates} 道重复题已跳过`:''}。`:'所选题目已存在于课程题库。');
 }
 const allModeMessages=messages.filter(message=>{const messageMode=modes.find(candidate=>scene[candidate]===message.mode)||'学情分析';return message.time>(clearedPageAt[messageMode]||0)}),modeMessages=allModeMessages.filter(message=>message.mode===scene[mode]),displayMessages=showAllModeHistory?allModeMessages:modeMessages,shownMessages=displayMessages.slice(-historyLimit);
 useEffect(()=>{setHistoryLimit(20);historyAnchor.current=null},[mode]);
 useEffect(()=>{const el=messagesRef.current;if(el)el.scrollTop=el.scrollHeight},[displayMessages.length,mode,showAllModeHistory,pendingTurn]);
 useLayoutEffect(()=>{const el=messagesRef.current,anchor=historyAnchor.current;if(el&&anchor){el.scrollTop=anchor.top+el.scrollHeight-anchor.height;historyAnchor.current=null}},[historyLimit,displayMessages.length]);
 function moreHistory(){const el=messagesRef.current;if(el)historyAnchor.current={height:el.scrollHeight,top:el.scrollTop};setHistoryLimit(n=>n+20)}
 function clearCurrentModePage(){const clearedAt=Math.max(Date.now(),...messages.filter(message=>message.mode===scene[mode]).map(message=>message.time));continuationContextRef.current=undefined;setContinuationTime(null);prepDraftContextRef.current=undefined;setClearedPageAt(current=>({...current,[mode]:clearedAt}));setHistoryLimit(20);historyAnchor.current=null;setFeedback(`「${mode}」页面已清空，已保存的历史记录仍保留。`)}
 const courseOptions=[...new Map(courses.map(c=>[c.courseGroupId||'course:'+c.id,c] as const)).values()];
 const relatedCourses=courses.filter(c=>course.courseGroupId?c.courseGroupId===course.courseGroupId:c.id===course.id);
 const selectedCourses=relatedCourses.filter(c=>selectedClassIds.includes(c.classId));
 const selectedCoursesForScope=selectedCourses.length?selectedCourses:[course];
 const selectedScopeIds=new Set(selectedCoursesForScope.map(c=>c.id));
 const selectedClasses=selectedCoursesForScope.map(c=>store.classes.find(x=>x.id===c.classId)).filter((c):c is NonNullable<typeof c>=>!!c);
 const activeStudents=[...new Set(selectedClasses.flatMap(c=>c.studentIds))].filter(id=>store.users.some(u=>u.id===id&&u.role==='学生端'&&u.status==='启用'));
 const interventionCourse=relatedCourses.find(item=>item.id===interventionDraft?.courseId),interventionClass=store.classes.find(item=>item.id===interventionCourse?.classId),interventionStudents=(interventionClass?.studentIds||[]).filter(id=>store.users.some(person=>person.id===id&&person.role==='学生端'&&person.status==='启用'));
 const studyInsight=teacherAIStudyInsightPrompt(store,user,course,selectedCoursesForScope);
 const courseWorks=scopedState(store,user).works.filter(w=>selectedScopeIds.has(w.courseId));
 const pendingWorkRows=courseWorks.filter(w=>w.courseId===course.id&&w.status==='待批阅'),pendingWorks=pendingWorkRows.length;
 const reviewQueueRows=courseWorks.filter(w=>w.courseId===course.id&&(w.status==='待批阅'||w.status==='待发布'));
 const reviewQueueMessages=visibleCourseChats(store,user,course.id).filter(message=>message.mode===scene['批阅']&&message.homeworkWorkId!==undefined);
 const reviewMessageByWork=new Map<number,import('./identity').CourseChat>();for(const message of reviewQueueMessages)reviewMessageByWork.set(message.homeworkWorkId!,message);
 const reviewQueueSuggested=reviewQueueRows.filter(work=>reviewMessageByWork.has(work.id)).length,reviewQueueReady=reviewQueueRows.filter(work=>work.status==='待发布').length,reviewQueueTodo=reviewQueueRows.filter(work=>work.status==='待批阅'&&!reviewMessageByWork.has(work.id));
 const {books,unassigned}=materialSections(course);
 const toggle=(name:string)=>setSources(old=>old.includes(name)?old.filter(x=>x!==name):[...old,name]);
 const matchesSource=(name:string)=>!sourceQuery.trim()||[name,course.materialOutline?.[name]?.book,course.materialOutline?.[name]?.chapter].some(v=>v?.toLowerCase().includes(sourceQuery.trim().toLowerCase()));
 const filteredBooks=books.map(b=>({...b,chapters:b.chapters.map(ch=>({...ch,files:ch.files.filter(matchesSource)})).filter(ch=>ch.files.length)})).filter(b=>b.chapters.length);
 const filteredOther=unassigned.filter(matchesSource);
 const availableSources=course.materials.filter(m=>!!course.materialAssets?.[m]);
 const visibleSources=availableSources.filter(matchesSource);
 function selectVisible(){setSources(old=>[...new Set([...old,...visibleSources])])}
 function changeDraft(next:{title:string;content:string}){setDraft(next);setSavedDraft(old=>old?{...old,...next}:old)}
 async function loadSelected(token:number,selected=sources){
  const files:({material:string;assetId:string;sections:Awaited<ReturnType<typeof loadCourseFile>>['sections']}|null)[]=Array(selected.length).fill(null);
  let cursor=0,done=0;setProgress({done:0,total:selected.length});
  async function worker(){while(cursor<selected.length&&operation.current===token){const i=cursor++,material=selected[i],asset=course.materialAssets?.[material];
   if(asset)try{let pending=fileCache.current.get(asset.id);if(!pending){pending=loadCourseFile(asset).then(d=>d.sections).catch(e=>{fileCache.current.delete(asset.id);throw e});if(fileCache.current.size>=40){const oldest=fileCache.current.keys().next().value;if(oldest)fileCache.current.delete(oldest)}fileCache.current.set(asset.id,pending)}files[i]={material,assetId:asset.id,sections:await pending}}catch{}
   done++;if(operation.current===token&&mounted.current)setProgress({done,total:selected.length});
  }}
  await Promise.all(Array.from({length:Math.min(4,selected.length)},()=>worker()));
  return {files:files.filter((f):f is NonNullable<typeof f>=>!!f),unavailable:selected.filter(m=>!files.some(f=>f?.material===m))};
 }
 async function generateStudioInConversation(){
  const selected=[...new Set(sources.filter(name=>course.materials.includes(name)))],instruction=studioInstructions.trim(),kind=studioKind,modeForResult=mode,cardCount=studioCardCount,courseForResult=course;
  if(activeOperation.current||busy||studioBackgroundRunning.current)return;
  if(!selected.length){setFeedback('请先在左侧勾选课程资料，再生成 Studio 学习资源。');return}
  const prompt=`请根据当前选中的课程资料制作${kind==='知识卡片与学习笔记'?'知识卡片':kind}${instruction?`。补充要求：${instruction}`:''}`;
  if(contentBlocked(latestStore.current,prompt,'对话输入')){setFeedback('补充要求未通过内容安全规则，请调整后再试。');return}
  studioBackgroundRunning.current=true;setStudioBackground({kind,mode:modeForResult,status:'running',message:'已提交后台生成；你可以关闭此弹窗继续操作，完成后会自动保存到会话和教学产物。'});setStudioPickerOpen(false);setFeedback('');
  try{
   const results=await Promise.all(selected.map(async material=>{const asset=courseForResult.materialAssets?.[material];if(!asset)return null;try{return {material,assetId:asset.id,sections:(await loadCourseFile(asset)).sections}}catch{return null}})),loadedFiles=results.filter((file):file is NonNullable<typeof file>=>!!file),unavailable=selected.filter(material=>!loadedFiles.some(file=>file.material===material));
   const loaded={files:loadedFiles,unavailable};
   if(!loaded.files.length)throw Error('所选课程资料无法读取，请检查文件后重试。');
    const current=latestStore.current,studioFiles=loaded.files.map(file=>({name:file.material,assetId:file.assetId,sections:file.sections})),generated=await generateStudentStudio(current,user,courseForResult.id,teachingScenes[modeForResult],kind,studioFiles,crypto.randomUUID(),cardCount,[],instruction);
   const hits:DocumentHit[]=[];for(const card of generated.output.cards){const source=loaded.files.find(file=>file.material===card.source);if(!source)continue;const label=card.label||source.sections[0]?.label||'课程资料';if(!hits.some(hit=>hit.material===card.source&&hit.label===label))hits.push({material:card.source,assetId:source.assetId,label,excerpt:(card.evidence||card.text).slice(0,800)})}
    const latest=latestStore.current,turnId=crypto.randomUUID();let next=commitTeachingStudioTurn(latest,user,{id:turnId,courseId:courseForResult.id,mode:modeForResult,question:prompt,hits,modelId:generated.model.id,modelFingerprint:JSON.stringify(generated.model),result:generated.result,studioOutput:generated.output});
    if(next===latest)throw Error('成果已生成，但课程权限、资料版本、模型配置或积分状态已变化，本次未保存。请核对后重试。');
    const chat=next.personal[user.id]?.courseChats?.at(-1),artifactTitle=(courseForResult.name+' · '+(generated.output.kind==='知识卡片与学习笔记'?'知识卡片':generated.output.kind)).slice(0,120),artifactContent=studioOutputText(generated.output),artifactMaterials=[...new Set(hits.map(hit=>hit.material))],artifactVersions=Object.fromEntries(hits.map(hit=>[hit.material,hit.assetId]));
    if(!chat)throw Error('成果已生成，但无法创建会话记录；本次未保存。请重试。');
    next=saveTeachingArtifact(next,user,{sourceId:'reply:'+chat.time,artifactType:'教学内容',title:artifactTitle,content:artifactContent,courseId:courseForResult.id,materials:artifactMaterials,sourceVersions:artifactVersions,studio:generated.output});
    if(!artifactsFor(next,user).some(item=>item.kind==='教学产物'&&item.sourceId==='reply:'+chat.time&&item.courseId===courseForResult.id&&item.studio?.kind===generated.output.kind))throw Error('成果已生成，但未能自动保存到教学产物；本次未保存，请检查资料后重试。');
    persistEditorStore(next,latest);latestStore.current=next;setStore(next);setStudioInstructions('');setHistoryLimit(20);const message=loaded.unavailable.length?`已完成并保存到当前会话和教学产物；${loaded.unavailable.length} 份资料无法读取，未纳入生成。`:'已完成并保存到当前会话和教学产物。';if(mounted.current){setStudioBackground({kind,mode:modeForResult,status:'complete',message});setFeedback('')}
  }catch(error){if(mounted.current)setStudioBackground({kind,mode:modeForResult,status:'failed',message:error instanceof Error?error.message:'生成失败，请检查资料后重试。'})}
  finally{studioBackgroundRunning.current=false}
 }
 function cancelReading(){try{sessionStorage.removeItem(turnRecoveryKey)}catch{}if(quizBatchProgress?.running)quizBatchStopRef.current=true;operation.current++;keepTurnRunning.current=false;abortRef.current?.abort();activeOperation.current=false;setBusy(false);setBackgroundGenerating(false);setPendingTurn(null);setProgress(null);setFeedback(quizBatchProgress?.running?'已暂停本轮批量生成；未完成题型可单独重试。':'已停止等待，输入内容已保留。模型服务可能已处理请求。')}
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
   const direct=citation&&sources.includes(citation.material)&&course.materialAssets?.[citation.material]?.id===citation.assetId?citation:undefined;
   const qa=direct?undefined:resolvePublishedCourseQA(store,user,course.id,q),loaded=qa||direct?{files:[],unavailable:[]}:await loadSelected(token),files=loaded.files;
   if(operation.current!==token)return;
   if(!qa&&!direct&&!files.length){setFeedback('所选资料原文无法读取，请预览检查或重新上传。问题已保留。');return}
   const hit=direct||matchDocumentSections(files,q),input={courseId:course.id,q,mode:scene[mode],sources:qa?sources:direct?[direct.material]:files.map(f=>f.material),documentHit:hit,preferDocument:!!direct};
   const next=recordCourseChat(store,user,input);if(next===store){setFeedback('未发送，请检查课程授权和所选资料。');return}
   setStore(s=>recordCourseChat(s,user,input));if(mounted.current){setQuestion('');setCitation(undefined);setHistoryLimit(20);if(loaded.unavailable.length)setFeedback('部分资料无法读取，已使用其余资料。');else if(!qa&&!hit)setFeedback('未匹配到资料原文，可补充章节名称或更具体的问题。');else setFeedback('当前暂无可用模型，已展示本地资料检索结果。')}
  }catch{if(mounted.current&&operation.current===token)setFeedback('发送失败，请检查资料后重试。问题已保留。')}finally{if(operation.current===token){keepTurnRunning.current=false;activeOperation.current=false;if(mounted.current){setBusy(false);setProgress(null)}}}
 }
 function syncClassroomPrompts(values=answerPrompts,announce=true){
  const prompts=values.slice(0,3).map(classroomPromptParts);
  if(prompts.length!==3||prompts.some(item=>!item.label||!item.prompt)){if(announce)setFeedback('请为三条学生快捷问题填写名称和内容。');return}
  const current=latestStore.current,title=(course.name+' · 课堂答疑快捷问题').slice(0,120),existing=publishedMaterialsForTeacher(current,user,course.id).filter(note=>note.title===title&&note.origin==='课程对话'&&note.studentPrompts?.length===3),base=existing.reduce((next,note)=>removeLearningNote(next,user,note.id),current);
  const next=saveLearningNote(base,user,{title,content:classroomPromptContent(prompts),courseId:course.id,classIds:[course.classId],origin:'课程对话',publishedForStudents:true,studentScene:'课堂答疑',studentDisplayMode:'supplement',studentPrompts:prompts});
  if(next===base){if(announce)setFeedback('同步失败，请检查当前课程和班级授权后重试。');return}
  try{persistEditorStore(next,current);latestStore.current=next;setStore(next);if(announce){setFeedback('三条快捷问题已同步到当前课程学生端的课堂答疑。');notify('课堂答疑快捷问题已更新到学生端。')}else setFeedback('三条快捷问题已自动同步到学生端。')}
  catch{if(announce)setFeedback('同步暂未保存，请稍后重试。')}
 }
 function updateClassroomPrompt(index:number,field:'label'|'prompt',value:string){
  setCustomTeachingPrompts(current=>{const stored=current[teachingPromptKey]||[],rows=defaultAnswerPrompts.map((fallback,i)=>classroomPromptParts(stored[i]||fallback,i));const next=rows.map((row,i)=>i===index?{...row,[field]:value}:row);return {...current,[teachingPromptKey]:next.map(row=>`${row.label}|||${row.prompt}`)}});
 }
 function applyGeneratedClassroomPrompts(value:string|ClassroomPromptDetails[]){
  const prompts=Array.isArray(value)?value.filter(item=>item&&typeof item.label==='string'&&typeof item.prompt==='string').map(item=>({label:item.label.trim(),...splitClassroomPromptAnswer(item.prompt,item.answer)})):parseGeneratedClassroomPrompts(value).map(item=>({label:item.label,...splitClassroomPromptAnswer(item.prompt)}));
  if(prompts.length!==3){setFeedback('这次回复没有按三条快捷问题格式返回，请继续手动编辑右侧内容或重新生成。');return}
  setCustomTeachingPrompts(current=>({...current,[teachingPromptKey]:prompts.map(item=>`${item.label}|||${item.prompt}`)}));
  setFeedback('三条问题已填入右侧，正在同步到学生端；你也可以先在右侧修改。');
 }
 async function send(inputQuestion?:string,inputMode?:typeof modes[number],qaRequest?:{question:string;requestIds:string[]},prepDraft?:PrepDraftContext,homeworkWorkId?:number):Promise<TeachingResult|undefined>{
  // Retrieve course material locally, then let the configured model compose
  // the response using those excerpts and any matching published answer.
   const currentStore=latestStore.current,turnMode=inputMode||mode,q=(inputQuestion??question).trim(),isReviewTurn=turnMode==='学情分析'&&q.startsWith(reviewPromptPrefix),quizRevisionTargetCount=turnMode==='出题'?continuationContextRef.current?.quizzes?.length||0:0,isQuizRevision=quizRevisionTargetCount>0,draftContext=prepDraft||(turnMode==='备课'?prepDraftContextRef.current:undefined);
  if(marketMediaIntent(q)==='image-generation'){
   if(activeOperation.current||!q)return;
   if(contentBlocked(currentStore,q,'对话输入')){setFeedback('图片要求未通过内容安全规则，请调整后重试。');return}
   if(!sources.length){setFeedback('课程模式下生成图片需要先选择课程资料。');return}
   const token=++operation.current;activeOperation.current=true;keepTurnRunning.current=true;setBusy(true);setFeedback('正在检查图片要求与所选课程资料的关联…');
   try{
    const loaded=await loadSelected(token);if(operation.current!==token)return;
    const hits=teachingContext(loaded.files,q,{maxChars:6500,maxHits:8,excerptChars:700,maxPerSection:3});
    if(!hits.length||!teachingImageTopicMatches(q,hits)){setFeedback('课程模式只允许生成与当前课程资料相关的图片。所选资料没有找到这项图片内容的依据；请改成课程内主题，或切换到“自由对话”生成其他主题。');return}
    const requestText=marketMediaInput(q)||q,evidence=hits.map(hit=>`【${hit.material} · ${hit.label}】${hit.excerpt}`).join('\n'),evidenceBudget=Math.max(0,1980-requestText.length),billingPrompt=`用户要求：${requestText}${evidenceBudget?`\n课程资料依据：\n${evidence.slice(0,evidenceBudget)}`:''}`;
    setCourseImageRequest({id:crypto.randomUUID(),question:q,prompt:marketMediaInput(q)||q,billingPrompt,hits,mode:scene[turnMode]});setFeedback(loaded.unavailable.length?`已找到课程依据；另有 ${loaded.unavailable.length} 份资料无法读取。正在生成图片。`:'课程资料已匹配，正在生成图片…');
   }catch(reason){if(mounted.current&&operation.current===token)setFeedback(reason instanceof Error?reason.message:'读取课程资料失败，请重试。')}
   finally{if(operation.current===token){keepTurnRunning.current=false;activeOperation.current=false;if(mounted.current)setBusy(false)}}
   return;
  }
  const turnRoute=resolveModelRoute(currentStore,user,teachingScenes[turnMode],course.id,true);
  if(turnRoute.modelId===undefined){if(inputQuestion||turnMode==='学情分析'||continuationContextRef.current){setFeedback(turnRoute.error||'当前没有可用的教学模型，请检查模型配置。');return}await sendLocal();return}
   const selectedModel=currentStore.models.find(m=>m.id===turnRoute.modelId),connection=selectedModel&&modelConnection(selectedModel);
   const rates=selectedModel&&modelPointRates(currentStore,selectedModel.id);

  const modelError=turnRoute.error||(!selectedModel||!connection?'暂无可用模型':!rates?'模型尚未配置输入和输出积分费率':'');
  if(activeOperation.current||!q||((turnMode!=='学情分析'||isReviewTurn)&&!sources.length))return;
  if(turnMode==='备课'&&draftContext===prepDraftContextRef.current)prepDraftContextRef.current=undefined;
  if(modelError||!selectedModel||!connection||!rates){setFeedback(modelError||'模型配置不可用。');return}

   if(contentBlocked(currentStore,q,'对话输入')){setFeedback('问题未通过内容安全规则。');return}
  const token=++operation.current,controller=new AbortController();abortRef.current=controller;
  activeOperation.current=true;keepTurnRunning.current=true;setBusy(true);setFeedback('');
  try{
   const loaded=turnMode==='学情分析'&&!isReviewTurn?{files:[],unavailable:[]}:await loadSelected(token);if(operation.current!==token)return;
   const isCoverageCheck=turnMode==='备课'&&isTeachingCoverageQuestion(q),isStudentGuide=turnMode==='备课'&&isStudentLearningGuide(q),isStudentPrompts=(turnMode==='答疑'||turnMode==='备课')&&isStudentPromptRequest(turnMode,q),isMaterialRevision=turnMode==='备课'&&teachingIntent('备课',q)==='material-revision',isContinuation=!!continuationContextRef.current,coverage=isCoverageCheck||isStudentGuide||isStudentPrompts||isMaterialRevision||turnMode==='备课'&&isContinuation||isReviewTurn?teachingCoverageContext(loaded.files):undefined,coverageScope:TeachingCoverageScope|undefined=turnMode==='备课'?coverage?.scope:undefined;
   const contextLimits=turnMode==='出题'?{maxChars:6000,maxHits:10,excerptChars:700,maxPerSection:3}:turnMode==='批阅'?{maxChars:5000,maxHits:8,excerptChars:700,maxPerSection:2}:turnMode==='答疑'?{maxChars:5500,maxHits:8,excerptChars:700,maxPerSection:2}:{maxChars:7500,maxHits:12,excerptChars:800,maxPerSection:4};
   const matchedHits=turnMode==='学情分析'&&!isReviewTurn?[]:coverage?.hits||teachingContext(loaded.files,q,contextLimits),hits=matchedHits.length?matchedHits:isContinuation?teachingCoverageContext(loaded.files,contextLimits).hits:matchedHits;if(!hits.length&&(turnMode!=='学情分析'||isReviewTurn)){const readable=loaded.files.some(file=>file.sections.some(section=>section.text.trim()));setFeedback(isReviewTurn?'已选资料没有可读取的正文，暂时无法按课程资料生成复习计划。':readable?'没有找到与当前要求匹配的资料段落；请写明要修改的具体内容。':'所选资料没有可读取的原文，请检查文件。');return}
    const publishedQA=turnMode==='答疑'&&!citation?resolvePublishedCourseQA(currentStore,user,course.id,q):undefined;
   const studyInsightContext=turnMode==='学情分析'?studyInsightContextRef.current:undefined,studyInsightData=studyInsightContext?.data;
    const messages=teachingMessages(turnMode,q,hits,turnMode==='学情分析'&&!isReviewTurn?[]:visibleCourseChats(currentStore,user,course.id).filter(h=>h.mode===scene[turnMode]&&h.time>(clearedPageAt[turnMode]||0)&&h.sources.every(s=>sources.includes(s))),publishedQA?{question:publishedQA.qaRef.question,answer:publishedQA.answer}:undefined,draftContext,coverageScope,continuationContextRef.current,studyInsightData);
   if(studyInsightData)studyInsightContextRef.current=undefined;
    const estimate=teachingQuote(messages,rates),wallet=currentStore.personal[user.id];
   const available=wallet?Math.min(wallet.points,spendablePoints(wallet.ledger)):0;
   if(available<estimate){setFeedback('可用积分不足，预计需 '+estimate.toFixed(4)+' 积分。');return}
   const coveragePurpose=isStudentGuide?'将按章节整理课程资料片段，用于生成学生自学讲解。':isStudentPrompts?'将结合已选资料生成学生端快捷问题。':isMaterialRevision?'将结合上一条核查报告和已选资料修订内容。':isContinuation?'将把原课程资料和上一条 AI 回复一并交给模型继续处理。':'本次将检查';
   const coverageNotice=coverageScope?`${coveragePurpose} ${coverageScope.fileCount} 份可读取资料、${coverageScope.sectionCount} 个章节，发送 ${coverageScope.sentChunks}/${coverageScope.totalChunks} 个文本片段。${coverageScope.exhaustive?'本次已覆盖提取出的全部文本。':'资料较长，本次为均匀抽样，生成内容只能覆盖本次已提取的部分。'}${loaded.unavailable.length?`另有 ${loaded.unavailable.length} 份资料无法读取，未纳入本次生成。`:''}`:'';
   setQuestionPromptPickerOpen(false);if(!qaRequest)setQuestion('');setCitation(undefined);setPendingTurn({question:qaRequest?.question||q,mode:isReviewTurn?'AI 复习':turnMode});setProgress(null);setBackgroundGenerating(true);setFeedback(`${coverageNotice?coverageNotice+' ':''}预计消耗 ${estimate.toFixed(4)} 积分，实际按模型返回用量结算。AI 正在整理回复；内容较长时会自动续写，完成后显示并保存完整回复。`);
    const managedTurn=!(import.meta.env.DEV&&isLocalConnection(connection));let recoveryId=crypto.randomUUID();
    if(managedTurn){try{const previous=JSON.parse(sessionStorage.getItem(turnRecoveryKey)||'null');if(previous?.question===q&&previous?.mode===turnMode&&typeof previous.requestId==='string')recoveryId=previous.requestId;sessionStorage.setItem(turnRecoveryKey,JSON.stringify({version:1,courseId:course.id,question:q,mode:turnMode,sources,requestId:recoveryId,qaRequest,prepDraft:draftContext,homeworkWorkId,studyInsightContext:studyInsightContextRef.current,continuation:continuationContextRef.current,createdAt:Date.now()}))}catch{setFeedback('浏览器无法暂存本轮恢复信息；若刷新页面，正在生成的回复可能无法自动接回。')}}
    const result=await requestTeachingAI(currentStore,user,course.id,selectedModel,turnMode,q,hits,messages,controller.signal,draftContext,coverageScope,studyInsightData,continuationContextRef.current,recoveryId);
   if(operation.current!==token)return;
   const current=latestStore.current,linkedWork=turnMode==='批阅'?(homeworkWorkId!==undefined&&scopedState(current,user).works.some(w=>w.id===homeworkWorkId&&w.courseId===course.id&&w.status==='待批阅')?homeworkWorkId:undefined):undefined;
   const next=commitTeachingTurn(current,user,{id:recoveryId,courseId:course.id,mode:turnMode,question:qaRequest?.question||q,hits,modelId:selectedModel.id,modelFingerprint:JSON.stringify(selectedModel),result,qaRequest,homeworkWorkId:linkedWork,studyInsightTarget:studyInsightContext?.target});
   if(next===current){if(mounted.current){if(!qaRequest&&!questionRef.current?.value.trim())setQuestion(q);setFeedback('课程权限、模型配置、余额或内容规则已变化，本轮未入账。请核对后重试。')}return}
   const savedMessage=next.personal[user.id].courseChats?.at(-1),revisedQuizCount=savedMessage?.teachingResult?.quizzes.length||0;
   persistEditorStore(next,current);latestStore.current=next;setStore(next);if(managedTurn)try{sessionStorage.removeItem(turnRecoveryKey)}catch{}if(continuationContextRef.current){continuationContextRef.current=undefined;setContinuationTime(null)}
   setHistoryLimit(20);
   if(mounted.current)setFeedback(isQuizRevision?revisedQuizCount===quizRevisionTargetCount?`已按修改条件整理 ${revisedQuizCount} 道题。请在这条新回复中点击“审核题目”，核对后再加入题库。`:`本次只识别到 ${revisedQuizCount}/${quizRevisionTargetCount} 道修订题；原题仍保留在上一条回复中。可继续处理并补充条件。`:turnMode==='出题'&&!revisedQuizCount?'这次回复没有识别出结构化题目。可点“整理题目并加入题库”尝试从文本中提取；若没有题目卡片，请点“继续处理”，补充题型、数量或格式后重试。':loaded.unavailable.length?'已生成，部分资料无法读取。':'教学内容已生成，已保存到课程对话。');
   return next.personal[user.id].courseChats?.at(-1)?.teachingResult;
  }catch(e){if(mounted.current&&operation.current===token){if(!qaRequest&&!questionRef.current?.value.trim())setQuestion(q);setFeedback(controller.signal.aborted?'已停止等待。模型服务可能已处理请求。':e instanceof Error?e.message:'生成失败，请重试。')}}
  finally{if(operation.current===token){keepTurnRunning.current=false;activeOperation.current=false;if(mounted.current){setBusy(false);setBackgroundGenerating(false);setPendingTurn(null);setProgress(null)}abortRef.current=null}}
 }
 useEffect(()=>{
  if(turnRecoveryStarted.current)return;
  let saved:{version?:number;courseId?:number;question?:string;mode?:typeof modes[number];sources?:string[];requestId?:string;qaRequest?:{question:string;requestIds:string[]};prepDraft?:PrepDraftContext;homeworkWorkId?:number;studyInsightContext?:typeof studyInsightContextRef.current;continuation?:TeachingContinuationContext;createdAt?:number}|null=null;
  try{saved=JSON.parse(sessionStorage.getItem(turnRecoveryKey)||'null')}catch{sessionStorage.removeItem(turnRecoveryKey)}
  if(!saved)return;
  if(saved.version!==1||saved.courseId!==course.id||typeof saved.question!=='string'||!saved.question.trim()||typeof saved.requestId!=='string'||Date.now()-(saved.createdAt||0)>24*60*60*1000){sessionStorage.removeItem(turnRecoveryKey);return}
  const validSources=course.materials.filter(material=>saved!.sources?.includes(material));
  if(mode!==saved.mode||JSON.stringify(sources)!==JSON.stringify(validSources)){setMode(saved.mode||'答疑');setSources(validSources);return}
  turnRecoveryStarted.current=true;prepDraftContextRef.current=saved.prepDraft;continuationContextRef.current=saved.continuation;studyInsightContextRef.current=saved.studyInsightContext;
  setQuestion(saved.question);setFeedback('正在接回上次未完成的教学回复…');
  void send(saved.question,saved.mode,saved.qaRequest,saved.prepDraft,saved.homeworkWorkId);
 },[turnRecoveryKey,course.id,course.materials,mode,sources]);
 function aiDraftStudentQuestion(studentQuestion:string,requestIds:string[]){
  startFreshTeachingTask();
  setMode('答疑');setAIReviewMode(false);
  const prompt='请根据本轮已选课程资料，为学生问题起草一条可复用的课程标准答案。先用课程资料回答；如果资料没有覆盖到回答所必需的定义或解释，请自动用可靠的通用知识补充，不要停下来要求教师再次点击。把资料明确支持的内容与“补充说明（通用知识，非课程资料）”分开写，不得把补充内容说成教材原文；对不确定或有争议的内容说明需要教师核对。语言准确、简洁、适合学生阅读，必要时用分点说明。只输出答案正文，不要重复问题，不要寒暄。学生问题：'+studentQuestion;
  void send(prompt,'答疑',{question:studentQuestion,requestIds});
 }
 function publishReviewedQuestion(m:{time:number;qaRequest?:{question:string;requestIds:string[]};teachingResult?:TeachingResult;a:string}){
  if(!m.qaRequest)return;
  const answer=(qaReviewAnswers[m.time]??m.teachingResult?.answer??m.a).trim(),questionText=m.qaRequest.question.trim();
  if(!questionText||!answer){setFeedback('请补全标准答案后再启用。');return}
  const scope=canManageSharedCourseQA(store,user,course.id)?'course':'class',normalized=normalizeCourseQAQuestion(questionText);
  const existing=teacherCourseQA(store,user,course.id).find(row=>(row.scope==='course'?'course':'class')===scope&&normalizeCourseQAQuestion(row.question)===normalized);
  let next=saveCourseQA(store,user,course.id,{id:existing?.id,scope,question:questionText,answer,tags:existing?.tags||[],enabled:true});
  if(next===store){setFeedback('标准答案未能启用，请检查问答权限或重复问题。');return}
  const idsByCourse=new Map<number,string[]>();
  for(const id of m.qaRequest.requestIds){const row=(next.courseQARequests||[]).find(item=>item.id===id&&!item.handledAt);if(row)idsByCourse.set(row.courseId,[...(idsByCourse.get(row.courseId)||[]),id])}
  for(const [linkedCourseId,ids] of idsByCourse)next=handleCourseQARequests(next,user,linkedCourseId,ids);
  const previous=latestStore.current;persistEditorStore(next,previous);latestStore.current=next;setStore(next);setFeedback('审核通过：标准答案已启用，关联学生疑问已处理。');notify('标准答案已启用，关联学生疑问已处理。');
 }
 function markReviewedQuestionHandled(m:{qaRequest?:{requestIds:string[]}}){
  if(!m.qaRequest)return;
  const idsByCourse=new Map<number,string[]>();
  for(const id of m.qaRequest.requestIds){const row=(store.courseQARequests||[]).find(item=>item.id===id&&!item.handledAt);if(row)idsByCourse.set(row.courseId,[...(idsByCourse.get(row.courseId)||[]),id])}
  let next=store;for(const [linkedCourseId,ids] of idsByCourse)next=handleCourseQARequests(next,user,linkedCourseId,ids);
  if(next===store){setFeedback('没有可处理的疑问，可能已经被处理。');return}
  persistEditorStore(next,store);latestStore.current=next;setStore(next);notify('已标记为处理，不会发布课程标准答案。');
 }
 function saveDraft(destination:'note'|'product'|'knowledge'|'publish'='note',settings?:{studentPrompts:StudentPrepPrompt[]}){
  if(!draft)return;
  const editablePrompts=settings?.studentPrompts||savedDraft?.studentPrompts,promptOnly=savedDraft?.studentScene==='课堂答疑'&&editablePrompts?.length===3,lessonContent=savedDraft?.contentKind==='reply'&&savedDraft.lessonContent!==undefined?(teachingLessonEditorRef.current?editableHtmlToMarkdown(teachingLessonEditorRef.current):savedDraft.lessonContent):undefined,saveContent=promptOnly&&editablePrompts?classroomPromptContent(editablePrompts):lessonContent!==undefined?lessonContent:draft.content;
  if(lessonContent!==undefined&&!saveContent.trim()){notify('学生学习资料正文不能为空，请先补全内容。');return}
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
  const sourceChat=savedDraft?.chatTime===undefined?undefined:store.personal[user.id]?.courseChats?.find(item=>item.courseId===course.id&&item.time===savedDraft.chatTime);
  const next=saveLearningNote(store,user,{...draft,content:saveContent,id:destination==='publish'?savedDraft?.noteId:undefined,courseId:course.id,classIds:destination==='publish'?savedDraft?.classIds||[course.classId]:[course.classId],studentIds:destination==='publish'?savedDraft?.studentIds:undefined,origin:'课程对话',sourceMaterials:draftSources,sourceVersions:savedDraft?.versions,chatSnapshot:sourceChat,studioOutput:savedDraft?.contentKind==='studio'?savedDraft.studioOutput:undefined,publishedForStudents:destination==='publish',studentScene:savedDraft?.studentScene||'课前预习',studentDisplayMode:'supplement',studentPrompts:editablePrompts});
  if(next===store){notify('保存失败，请检查内容与课程资料授权。');return}
  setStore(next);setDraft(null);setSavedDraft(null);notify(destination==='publish'?`已发布给当前班级，学生${savedDraft?.studentScene||'课前预习'}场景可查看。`:'已保存为教师备课笔记，尚未发布给学生。');
 }
  function saveTeachingChatEdit(){
   if(!draft||savedDraft?.chatTime===undefined)return;
   const activeEditor=savedDraft.contentKind==='lesson'?teachingLessonEditorRef.current:savedDraft.contentKind==='review'?teachingReviewEditorRef.current:teachingReplyEditorRef.current;
   const editedContent=activeEditor?editableHtmlToMarkdown(activeEditor):draft.content;
   if(!editedContent.trim()){notify('内容不能为空，请先填写后再保存。');return}
   const personal=store.personal[user.id],chat=personal?.courseChats?.find(item=>item.courseId===course.id&&item.time===savedDraft.chatTime);
   if(!personal||!chat){notify('原回答已不可用，请刷新后重试。');return}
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
   try{persistEditorStore(next,store);latestStore.current=next;setStore(next);setDraft(null);setSavedDraft(null);setEditingLessonChatTime(null);notify('已直接更新原 AI 回答。')}catch(error){notify(error instanceof Error?error.message:'原回答保存失败，请重试。')}
  }
  function deleteEditedDraft(){
  const chatTime=savedDraft?.chatTime,publishedNoteId=savedDraft?.wasPublished?savedDraft.noteId:undefined;
  if(publishedNoteId){const note=publishedMaterialsForTeacher(store,user,course.id).find(item=>item.id===publishedNoteId);if(!note||!window.confirm(`确定撤回并删除「${note.title}」？学生将无法再查看。`))return;const next=removeLearningNote(store,user,publishedNoteId);if(next===store){notify('删除失败，请检查课程权限。');return}persistEditorStore(next,store);latestStore.current=next;setStore(next);void Promise.all((note.attachments||[]).map(attachment=>removeChatAttachment(attachment.id)));setStudentMaterialPreviewId(id=>id===publishedNoteId?null:id);setDraft(null);setSavedDraft(null);notify('已撤回并删除转发资料。');return}
  if(!window.confirm(chatTime?'确定删除这条教学对话？它会从当前课程会话中移除；已单独保存的笔记或教学产物不会删除。':'确定删除这份未保存草稿？'))return;
  if(chatTime){const personal=store.personal[user.id];if(personal){const next={...store,personal:{...store.personal,[user.id]:{...personal,courseChats:(personal.courseChats||[]).filter(item=>item.courseId!==course.id||item.time!==chatTime)}}};persistEditorStore(next,store);latestStore.current=next;setStore(next)}}
  setDraft(null);setSavedDraft(null);notify(chatTime?'已删除这条教学对话。':'已删除草稿。');
 }
 function deletePublishedStudentNote(note:import('./learning-notes').LearningNote){
  if(!window.confirm(`确定撤回并删除「${note.title}」？删除后学生将无法再查看。`))return;
  const next=removeLearningNote(store,user,note.id);if(next===store){notify('删除失败，请检查课程权限。');return}
  try{persistEditorStore(next,store);latestStore.current=next;setStore(next);setStudentMaterialPreviewId(id=>id===note.id?null:id);void Promise.all((note.attachments||[]).map(attachment=>removeChatAttachment(attachment.id)));notify('已撤回并删除转发资料。')}catch(e){notify(e instanceof Error?e.message:'保存失败，请重试')}
 }
 async function forwardGeneratedImage(message:CourseChat){
  const source=message.imageAttachment;if(!source)return;
  const current=latestStore.current,existing=publishedMaterialsForTeacher(current,user,course.id).find(note=>note.chatSnapshot?.time===message.time&&note.attachments?.some(attachment=>attachment.id===source.id));
  if(existing){notify('这张图片已经转发给学生。');return}
  let attachment:ChatAttachment|undefined;
  try{
   attachment=await copyChatAttachment(source);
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
 function editPublishedStudentNote(note:import('./learning-notes').LearningNote){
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
  const isPromptReply=m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q),promptRows=isPromptReply?(savedDraft?.chatTime===m.time&&savedDraft.contentKind==='prompts'?savedDraft.promptDraft:classroomPromptDetailsForReply(m.teachingResult,m.a)):undefined;
  const rows=promptRows?.length===3?promptRows.map(item=>({question:item.prompt,answer:item.answer||'',selected:true})):[{question:m.q.trim().slice(0,300),answer:(qaReviewAnswers[m.time]??m.teachingResult?.answer??m.a).trim(),selected:true}];
  setQAPreview({time:m.time,source:m.teachingResult?.citations.map(hit=>hit.material+' · '+hit.label).join('；')||m.sources.join('；')||'教学工作台 AI 答疑',rows});
 }
 function saveTeachingQAPreview(){
  if(!qaPreview)return;
  const items=qaPreview.rows.filter(row=>row.selected).map(row=>({question:row.question.trim(),answer:row.answer.trim()}));
  if(!items.length||items.some(row=>!row.question||!row.answer)){notify('请至少选择一条，并补全问题和答案后再加入问答库。');return}
  onCreateQA({question:items[0].question,answer:items[0].answer,items,source:qaPreview.source,courseId:course.id});setQAPreview(null);
 }
 function addClassroomPromptsToQA(m:import('./identity').CourseChat){
  const promptRows=savedDraft?.chatTime===m.time&&savedDraft.contentKind==='prompts'?savedDraft.promptDraft:classroomPromptDetailsForReply(m.teachingResult,m.a);
  if(promptRows?.length!==3||promptRows.some(row=>!row.prompt.trim()||!row.answer?.trim())){notify('请先补全三条快捷问题的教师参考答案，再加入问答库。');return}
  const items=promptRows.map(row=>({question:row.prompt.trim(),answer:row.answer!.trim()}));
  setQAScopeDialog({time:m.time,items,source:m.teachingResult?.citations.map(hit=>hit.material+' · '+hit.label).join('；')||m.sources.join('；')||'教学工作台 AI 答疑',scope:'class'});
 }
 function confirmClassroomPromptsQAJoin(){
  if(!qaScopeDialog)return;
  onCreateQA({question:qaScopeDialog.items[0].question,answer:qaScopeDialog.items[0].answer,items:qaScopeDialog.items,source:qaScopeDialog.source,courseId:course.id,scope:qaScopeDialog.scope});
  setQAScopeDialog(null);
 }
 function continueFromTeachingMessage(m:import('./identity').CourseChat){
  const nextMode=modes.find(item=>scene[item]===m.mode)||mode,materialNames=m.sources.filter(name=>course.materials.includes(name)&&!!course.materialAssets?.[name]),changedMaterials=materialNames.filter(name=>m.sourceVersions?.[name]&&m.sourceVersions[name]!==course.materialAssets?.[name]?.id);
  if(nextMode!=='学情分析'&&m.sources.length&&!materialNames.length){setFeedback('这条回复使用的课程资料当前不可用，请先恢复资料授权或选择仍可读取的原资料。');return}
  if(m.sources.length&&materialNames.length!==m.sources.length)setFeedback('部分原资料当前不可用；继续处理时会带入仍可读取的资料。');else if(changedMaterials.length)setFeedback(`原资料有 ${changedMaterials.length} 份已更新，继续处理将使用当前版本和这条回复。`);else setFeedback(question.trim()?'已带入这条回复和原资料，保留了输入框中已有的指令。':'已带入这条回复和它使用的原资料，请在输入框写下一步处理要求。');
  continuationContextRef.current={question:m.q,answer:m.a,...(m.teachingResult?.review?{review:m.teachingResult.review}:{}),...(m.teachingResult?.lesson?{lesson:m.teachingResult.lesson}:{}),...(m.teachingResult?.quizzes?.length?{quizzes:m.teachingResult.quizzes}:{})};
  if(nextMode==='出题'){setQuestionPromptPickerOpen(false);setQuizBatchProgress(null)}
  setContinuationTime(m.time);setMode(nextMode);setAIReviewMode(nextMode==='学情分析'&&m.q.startsWith(reviewPromptPrefix));setSources(materialNames);setCitation(undefined);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function cancelTeachingContinuation(){continuationContextRef.current=undefined;setContinuationTime(null);setFeedback('已取消继续处理。')}
  function startFreshTeachingTask(){continuationContextRef.current=undefined;setContinuationTime(null);prepDraftContextRef.current=undefined}
 const sourceRow=(name:string)=><div className={'teach-source-row'+(sources.includes(name)?' is-selected':'')} key={name}><label><input type="checkbox" checked={sources.includes(name)} disabled={busy||!course.materialAssets?.[name]} onChange={()=>toggle(name)}/><span><FileText size={15} aria-hidden="true"/> <span>{name}{!course.materialAssets?.[name]&&<small className="teach-missing-source">未上传原文</small>}</span></span></label><button type="button" aria-label={'预览 '+name} disabled={busy||!course.materialAssets?.[name]} onClick={()=>setPreview({name})}><Eye size={14} aria-hidden="true"/> 预览</button></div>;
  function openAIQuestionReview(){
    startFreshTeachingTask();setMode('出题');setAIReviewMode(false);setQuestion('');setQuestionPromptPickerOpen(true);setQuizSelectedTypes(['单选题']);setQuizCountPerType(1);setQuizDifficulty('进阶');setQuizGenerationScope('教材与实际应用');setQuizOptionCount(4);setQuizSubQuestionCount(2);setQuizCalculationSteps(true);setQuizBatchProgress(null);quizBatchStopRef.current=false;setQuizReviewSourceTime(undefined);setFeedback('选择题型和范围，再点击“生成题目”；其他要求可以写在下方。');setToolsOpen(false);
   requestAnimationFrame(()=>questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'}));
 }
   async function runQuizBatch(types:QuizType[],config:QuizBatchConfig,previousCounts:Partial<Record<QuizType,number>>={}){
    if(!types.length||quizBatchRunningRef.current)return;
    quizBatchRunningRef.current=true;
    quizBatchStopRef.current=false;
    const returnedByType={...previousCounts};
    setQuizBatchProgress({total:types.length,done:0,running:true,failedTypes:[],returnedByType,config});
    const failed:QuizType[]=[];
    let done=0;
    for(let index=0;index<types.length;index++){
     const type=types[index];
     setQuizBatchProgress(current=>current?{...current,activeType:type}:current);
     let noProgress=false;
     while((returnedByType[type]||0)<config.count&&!quizBatchStopRef.current&&!noProgress){
      const needed=Math.min(3,config.count-(returnedByType[type]||0));
      const result=await send(composeQuizGenerationPrompt([type],{...config,count:needed}),'出题');
      const returned=result?.quizzes?.filter(item=>quizType(item)===type).length||0;
      returnedByType[type]=Math.min(config.count,(returnedByType[type]||0)+returned);
      noProgress=returned===0;
      setQuizBatchProgress(current=>current?{...current,failedTypes:[...failed],returnedByType:{...returnedByType}}:current);
     }
     if((returnedByType[type]||0)<config.count)failed.push(type);else done++;
     if(quizBatchStopRef.current){for(const pending of types.slice(index+1))failed.push(pending);break}
     setQuizBatchProgress(current=>current?{...current,done,failedTypes:[...failed],returnedByType:{...returnedByType}}:current);
    }
    quizBatchRunningRef.current=false;
    setQuizBatchProgress(current=>current?{...current,running:false,activeType:undefined,done,failedTypes:[...new Set(failed)],returnedByType:{...returnedByType}}:current);
    setQuestion(config.extra);setQuestionPromptPickerOpen(true);
    setFeedback(failed.length?`本批完成；${failed.length} 种题型未完整返回，已成功生成的内容仍保留。可点击“重试未完成题型”。`:`本批 ${types.length} 种题型已完成并分别保存到会话，可逐项审核后加入题库。`);
   }
   function selectQuizTypes(next:QuizType[]){setQuizSelectedTypes(next);setQuizCountPerType(current=>Math.min(current,Math.max(1,Math.floor(20/Math.max(next.length,1)))))}
   function submitComposer(){
    if(quizBatchProgress?.running)return;
   if(continuationContextRef.current?.quizzes?.length){void send(question,'出题');return}
   if(mode==='出题'&&questionPromptPickerOpen){
    if(isNaturalQuizRequest(question.trim())){const request=question.trim();setQuestionPromptPickerOpen(false);setQuizBatchProgress(null);setFeedback('识别到完整出题要求，将按你的自然语言条件生成；当前已选课程资料仍会作为依据。');void send(request,'出题');return}
    if(!quizSelectedTypes.length){setFeedback('请至少选择一种题型。');return}
     const config:QuizBatchConfig={count:Math.min(quizCountPerType,quizPerTypeLimit),difficulty:quizDifficulty,scope:quizGenerationScope,extra:question,optionCount:quizOptionCount,subQuestionCount:quizSubQuestionCount,calculationSteps:quizCalculationSteps};
     void runQuizBatch([...quizSelectedTypes],config);return;
   }
   void send();
  }
 function openStudyInsight(){
  if(!studyInsight.hasData){setFeedback('当前课程还没有可分析的自测、成绩或复习记录。');return}
  setStudyInsightTarget('class');setStudyInsightStudentId(activeStudents[0]||'');setStudyInsightOpen(true);
 }
 function applyStudyInsightTarget(){
  const target=studyInsightTarget==='student'?{kind:'student' as const,studentId:studyInsightStudentId}:{kind:'class' as const};
  const insight=teacherAIStudyInsightPrompt(store,user,course,selectedCoursesForScope,target);
  if(!insight.hasData){setStudyInsightOpen(false);setFeedback(studyInsightTarget==='student'?'这位学生目前没有可分析的自测、成绩或复习记录。':'当前班级没有可分析的学习记录。');return}
  const classNames=selectedCoursesForScope.map(item=>store.classes.find(row=>row.id===item.classId)?.name||item.classId);
  const studentCourse=studyInsightTarget==='student'?selectedCoursesForScope.find(item=>store.classes.find(row=>row.id===item.classId)?.studentIds.includes(studyInsightStudentId))||course:undefined;
  const targetMeta=studyInsightTarget==='student'?{type:'student' as const,studentId:studyInsightStudentId,studentName:store.users.find(item=>item.id===studyInsightStudentId)?.name||studyInsightStudentId,className:store.classes.find(row=>row.id===studentCourse?.classId)?.name||studentCourse?.classId||classNames[0]||course.classId,courseId:studentCourse?.id||course.id}:{type:'class' as const,classNames,classIds:[...new Set(selectedCoursesForScope.map(item=>item.classId))]};
   startFreshTeachingTask();studyInsightContextRef.current={data:insight.data,target:targetMeta};setMode('学情分析');setAIReviewMode(false);setQuestion(insight.prompt);setFeedback(`已填入${studyInsightTarget==='student'?'个人':'班级'}学情分析要求；匿名统计会随请求单独提交，不会堆在输入框里。检查指令后发送即可。`);setToolsOpen(false);setStudyInsightOpen(false);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function buildWorkReviewPrompt(work:Work){
  const student=store.users.find(u=>u.id===work.studentId)?.name||work.studentId;
  const answers=work.items?.length?work.items.map((item,index)=>[
   `【输入题目 ${index+1}】`,
   `题型：${item.type}`,
   `题目原文：${item.question}`,
   `满分：${item.max} 分`,
   item.options?.length?`选项：\n${item.options.map((option,optionIndex)=>`${String.fromCharCode(65+optionIndex)}. ${option}`).join('\n')}`:'',
   item.referenceAnswer?`教师参考答案：${item.referenceAnswer}`:'教师参考答案：未提供',
   `学生作答：${item.answer||'（未作答）'}`
  ].filter(Boolean).join('\n')).join('\n\n'):`【输入题目 1】\n题型：作答题\n题目原文：${work.question}\n满分：100 分\n教师参考答案：${work.referenceAnswer||'未提供'}\n学生作答：${work.answer||'（未作答）'}`;
  const workCourse=courses.find(c=>c.id===work.courseId),workClass=store.classes.find(c=>c.id===workCourse?.classId);
  return `你是教师的作业批阅助手。请依据每道题的题型、题目、满分、教师参考答案（若有）、学生作答以及已选课程资料，给出可供教师复核的批阅建议。

【输出格式必须严格遵守】
不要写开场白，不要把多题合并点评，不要把学生作答、参考答案和批阅建议混写。按输入顺序，一题一个区块；每个区块必须完整包含以下字段，字段各占一行：
【第 N 题】
题目：原样引用该题题干（可省略选项以外的冗长材料，但不得改题意）
学生作答：简要复述学生答案；空白作答写“未作答”
建议得分：数字 / 本题满分
评分依据：说明得分对应的正确点或扣分点
遗漏或错误：没有则写“无”
评语草稿：给学生看的简短、具体反馈

所有题目区块结束后，只输出以下汇总：
【批阅汇总】
建议总分：数字 / 总分
需要教师核实：没有则写“无”；若课程资料无法支持判断，明确指出具体题号和原因，不得猜测。

题号必须与输入顺序一致，不能漏题。选择、判断、填空、匹配和主观题都按各自题型判断；客观题核对答案，主观题按要点给分。分数不能超过本题满分。资料依据不足时该题写“待教师核实”，不要编造依据。仅提供建议，不保存成绩、不发布评语。

课程：${workCourse?.name||course.name}
班级：${workClass?.name||'未分班'}
作业：${work.title}
学生：${student}

${answers}`.slice(0,12000);
 }
 async function runReviewBatch(){
  if(busy||reviewBatch.status==='running')return;
  const todo=reviewQueueTodo.map(work=>work.id);
  if(!todo.length){setFeedback('当前没有尚未生成 AI 建议的提交。');return}
   startFreshTeachingTask();reviewBatchStopRef.current=false;setMode('批阅');setAIReviewMode(false);setReviewQueueOpen(true);setToolsOpen(false);setReviewBatch({status:'running',total:todo.length,completed:0});
  let completed=0;
  for(const workId of todo){
   if(reviewBatchStopRef.current){setReviewBatch({status:'paused',total:todo.length,completed});setFeedback('批阅已暂停；已完成的建议已保留，可继续处理剩余提交。');return}
   const latest=latestStore.current,work=scopedState(latest,user).works.find(item=>item.id===workId&&item.courseId===course.id&&item.status==='待批阅'),alreadyGenerated=(latest.personal[user.id]?.courseChats||[]).some(message=>message.courseId===course.id&&message.homeworkWorkId===workId&&message.mode===scene['批阅']);
   if(!work||alreadyGenerated){completed++;setReviewBatch({status:'running',total:todo.length,completed,currentWorkId:todo[completed]});continue}
   const prompt=buildWorkReviewPrompt(work);setReviewWorkId(workId);setQuestion(prompt);setReviewBatch({status:'running',total:todo.length,completed,currentWorkId:workId});setFeedback(`正在为 ${store.users.find(item=>item.id===work.studentId)?.name||work.studentId} 生成批阅建议（${completed+1}/${todo.length}）。`);
   const result=await send(prompt,'批阅',undefined,undefined,workId);
   if(!result){setReviewBatch({status:'paused',total:todo.length,completed,currentWorkId:workId});return}
   completed++;setReviewBatch({status:'running',total:todo.length,completed,currentWorkId:todo[completed]});
   if(reviewBatchStopRef.current){setReviewBatch({status:'paused',total:todo.length,completed});setFeedback('已在当前提交完成后暂停；建议已保留，可继续处理剩余提交。');return}
  }
  setReviewBatch({status:'done',total:todo.length,completed});setFeedback(`批阅建议已生成：${completed}/${todo.length} 份。请逐份复核，再提交批阅。`);
 }
 function pauseReviewBatch(){reviewBatchStopRef.current=true;setFeedback(busy?'当前学生的批阅完成后暂停。':'正在暂停批阅队列。')}
 function submitAIReview(message:import('./identity').CourseChat){
  const workId=message.homeworkWorkId,work=workId===undefined?undefined:scopedState(store,user).works.find(item=>item.id===workId&&item.courseId===course.id&&item.status==='待批阅');
  if(!work){const current=workId===undefined?undefined:store.works.find(item=>item.id===workId);setFeedback(current?.status==='待发布'?'这份作业的批阅已提交，成绩请到「作业与测验」发布。':'这份作业已不在待批阅状态，请到「作业与测验」查看最新记录。');return}
  const items=work.items||[],answer=message.teachingResult?.answer||message.a;
  const headings=[...answer.matchAll(/^\s*(?:#{1,6}\s*)?(?:【\s*)?(?:第\s*)?(\d+)\s*题(?:\s*】)?\s*$/gm)].map(match=>({number:Number(match[1]),start:match.index??0}));
  const starts=items.map((item,index)=>headings.find(heading=>heading.number===index+1)?.start??answer.indexOf(item.question));
  const draft:Record<string,{score:string;comment:string}>={};
  items.forEach((item,index)=>{
   const start=starts[index],next=starts.slice(index+1).find(position=>position>=0),summary=answer.search(/^\s*(?:#{1,6}\s*)?【?(?:批阅汇总|总体评价|建议总分)/m),ends=[next,summary>=0&&summary>start?summary:undefined].filter((position):position is number=>position!==undefined&&position>start),end=ends.length?Math.min(...ends):answer.length,segment=start>=0?answer.slice(start,end):'';
   const scoreText=segment.match(/(?:建议得分|建议分)\s*[:：]\s*(\d+(?:\.\d+)?)/i)?.[1],score=scoreText===undefined?NaN:Number(scoreText);
   const comment=segment.match(/评语(?:草稿)?\s*[:：]\s*([\s\S]*?)(?=\n\s*(?:#{1,6}\s*)?(?:【\s*)?(?:第\s*\d+\s*题|\d+[.、．])|\n\s*(?:【)?(?:批阅汇总|总体评价|建议总分)|$)/i)?.[1]?.trim()||'';
   draft[item.id]={score:Number.isFinite(score)&&score>=0&&score<=item.max?String(score):'',comment:comment.slice(0,2000)};
  });
  setAIReviewDraft({workId:work.id,sourceTime:message.time,grades:draft,overallComment:''});
  setFeedback('已在当前页面载入逐题批阅草稿。核对分数与评语后保存，学生端仍不会立即看到成绩。');
 }
 function saveAIReviewDraft(){
  if(!aiReviewDraft)return;
  const work=scopedState(store,user).works.find(item=>item.id===aiReviewDraft.workId&&item.courseId===course.id&&item.status==='待批阅');
  if(!work?.items?.length){setAIReviewDraft(null);notify('这份作业已变化，请刷新批阅记录后重试。');return}
  const grades:Record<string,{awarded:number;comment:string;releaseAnswer:boolean}>={};
  for(const item of work.items){const row=aiReviewDraft.grades[item.id],score=Number(row?.score);if(!row||row.score.trim()===''||!Number.isFinite(score)||score<0||score>item.max){notify(`请检查第 ${work.items.indexOf(item)+1} 题的得分，范围应为 0 到 ${item.max}。`);return}if(score<item.max&&!row.comment.trim()){notify(`第 ${work.items.indexOf(item)+1} 题未满分，请填写扣分评语。`);return}grades[item.id]={awarded:score,comment:row.comment.trim(),releaseAnswer:false}}
  const next=gradeAssignmentItems(store,user,work.id,grades,aiReviewDraft.overallComment.trim());
  if(next===store){notify('批阅保存失败，请检查作业状态和逐题得分。');return}
  try{persistEditorStore(next,store);latestStore.current=next;setStore(next);setAIReviewDraft(null);setFeedback('批阅已保存，已进入「待发布」状态。可在作业与测验中发布成绩给学生。');notify('批阅已保存，等待教师发布成绩。')}catch(error){notify(error instanceof Error?error.message:'保存批阅失败，请重试。')}
 }
 function renderAIWorkReview(message:import('./identity').CourseChat){
  const answer=message.teachingResult?.answer||message.a;
  const work=message.homeworkWorkId===undefined?undefined:scopedState(store,user).works.find(item=>item.id===message.homeworkWorkId);
  if(!work)return <ModelTestResponse text={answer} organize/>;
  const items=work.items||[];
  const questionHeadings=[...answer.matchAll(/^\s*(?:#{1,6}\s*)?(?:【\s*)?(?:第\s*)?(\d+)\s*题(?:\s*】)?\s*$/gm)].map(match=>({number:Number(match[1]),start:match.index??0}));
  const starts=items.map((item,index)=>questionHeadings.find(heading=>heading.number===index+1)?.start??answer.indexOf(item.question));
  const extract=(text:string,pattern:RegExp)=>text.match(pattern)?.[1]?.trim()||'';
  const rows=items.map((item,index)=>{
   const start=starts[index],next=starts.slice(index+1).find(position=>position>=0),summary=answer.search(/^\s*(?:#{1,6}\s*)?【?(?:批阅汇总|总体评价|建议总分)/m),endCandidates=[next,summary>=0&&summary>start?summary:undefined].filter((position):position is number=>position!==undefined&&position>start),end=endCandidates.length?Math.min(...endCandidates):answer.length;
   const segment=start>=0?answer.slice(start,end):'';
   const studentAnswer=extract(segment,/学生作答\s*[:：]\s*([\s\S]*?)(?=建议得分\s*[:：]|$)/i);
   const modelQuestion=extract(segment,/^\s*题目\s*[:：]\s*([^\r\n]*)/im);
   const score=extract(segment,/(?:建议得分|建议分)\s*[:：]\s*(\d+(?:\.\d+)?)/i);
   const rationale=extract(segment,/评分依据\s*[:：]\s*([\s\S]*?)(?=遗漏或错误\s*[:：]|评语(?:草稿)?\s*[:：]|$)/i);
   const issue=extract(segment,/遗漏或错误\s*[:：]\s*([\s\S]*?)(?=评语(?:草稿)?\s*[:：]|$)/i);
   const comment=extract(segment,/评语(?:草稿)?\s*[:：]\s*([\s\S]*?)(?=$)/i);
   return {item,index,studentAnswer,modelQuestion,score,rationale,issue,comment};
  });
  const overall=extract(answer,/建议总分\s*[:：]?\s*([\d.]+(?:\s*分)?)/i);
  const verifyRaw=extract(answer,/需要教师核实(?:的内容)?\s*[:：]\s*([\s\S]*?)(?=$)/i).replace(/^[-*#\s]+/,'').trim();
  const verify=/^(?:无|暂无|没有|不需要)(?:[。.!！\s]*)$/i.test(verifyRaw)?'':verifyRaw;
  const student=store.users.find(person=>person.id===work.studentId)?.name||work.studentId;
  return <div className="teach-ai-review-result">
   <header className="teach-ai-review-summary"><div><span>作业批阅建议</span><b>{work.title}</b><small>{student} · {items.length||1} 道题 · 请教师核对后提交</small></div>{overall&&<strong>建议总分 <em>{overall}</em></strong>}</header>
   {!!items.length&&<div className="teach-ai-review-items">{rows.map(({item,index,studentAnswer,score,rationale,issue,comment})=><section className="teach-ai-review-item" key={item.id}><header><b>第 {index+1} 题</b><span>{item.type||'题目'}</span><strong>{score?`${score} / ${item.max} 分`:`满分 ${item.max} 分`}</strong></header><p className="teach-ai-review-question">{item.question}</p><div className="teach-ai-review-fields">{studentAnswer&&<div><b>学生作答</b><p>{studentAnswer}</p></div>}{rationale&&<div><b>评分依据</b><p>{rationale}</p></div>}{issue&&<div><b>遗漏或错误</b><p>{issue}</p></div>}{comment&&<div><b>评语草稿</b><p>{comment}</p></div>}{!rationale&&!issue&&!comment&&<div><b>批阅说明</b><p>本题的结构化建议未能识别，请展开原始回复核对。</p></div>}</div></section>)}</div>}
   {rows.some(row=>!row.modelQuestion)&&<aside className="teach-ai-review-raw-warning"><b>原始回复核对提示</b><span>AI 回复没有完整复述题干；上方显示的是作业原题，可与左侧输入对照。</span></aside>}
   {verify&&<aside className="teach-ai-review-verify"><b>需要教师核实</b><p>{verify}</p></aside>}
   <details className="teach-ai-review-raw"><summary>查看完整批阅记录</summary><p className="teach-ai-review-raw-note">上方是整理后的批阅建议；这里可对照本次发给 AI 的内容和 AI 完整回复。</p><div className="teach-ai-review-raw-grid"><section className="teach-ai-review-raw-column"><header><b>发给 AI 的批阅内容</b><small>包含题目材料、评分要求与学生作答</small></header><pre>{message.q}</pre></section><section className="teach-ai-review-raw-column"><header><b>AI 完整回复</b><small>模型生成内容，供教师核对</small></header><ModelTestResponse text={answer} organize/></section></div></details>
  </div>;
 }
 function prepareReviewPrompt(){
  const prompt=reviewPromptPrefix+'请只根据已选课程资料，为学生整理一份课后复习计划：列出复习重点及建议顺序，说明容易混淆的概念，并设计一个自查任务。每个课程知识点都要能在资料中找到依据；资料未说明的内容不要补充或猜测。';
  setMode('学情分析');setAIReviewMode(true);setQuestion(prompt);setFeedback('计划只依据已选课程资料生成；教师可编辑指令后发送。');setToolsOpen(false);requestAnimationFrame(()=>questionRef.current?.focus());
 }
 function openAIReview(){
   startFreshTeachingTask();setMode('学情分析');setAIReviewMode(true);setQuestion('');setFeedback('已切换到 AI 复习。点击输入框上方的快捷指令填入复习计划，再检查并发送。');setToolsOpen(false);requestAnimationFrame(()=>questionRef.current?.focus());
 }
 function openAIPrep(){
   startFreshTeachingTask();setMode('备课');setAIReviewMode(false);setPrepPromptPickerOpen(true);setQuestionPromptPickerOpen(false);setQuestion('');setFeedback('');setToolsOpen(false);
  requestAnimationFrame(()=>{questionRef.current?.scrollIntoView({behavior:'smooth',block:'center'});questionRef.current?.focus()});
 }
 function openAITeaching(){
   startFreshTeachingTask();setMode('答疑');setAIReviewMode(false);setPrepPromptPickerOpen(false);setQuestionPromptPickerOpen(false);setAITeachingCommandsOpen(true);setAITeachingCommandExpanded(true);setQuestion('');setFeedback('点击左侧指令，生成三条学生端课堂答疑问题；可在右侧修改后同步。');setToolsOpen(false);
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
  persistEditorStore(next,store);latestStore.current=next;setStore(next);
  setReviewSend({...reviewSend,published:true,recipientCount:reviewSend.recipient==='全部'?activeStudents.length:1});
  notify(`定向复习资料已发送给${reviewSend.recipient==='全部'?' '+selectedClasses.length+' 个班级、'+activeStudents.length+' 位学生':'指定学生'}。`);
 }
 function toggleGroup(names:string[]){setSources(old=>names.every(n=>old.includes(n))?old.filter(n=>!names.includes(n)):[...new Set([...old,...names])])}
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
 useEffect(()=>{if(initialFreeAvatarId===undefined)return;setWorkspaceMode('自由模式');setAvatarKnowledgeTargetId(String(initialFreeAvatarId));const base=knowledgeFor(store,user).find(item=>knowledgeAvatarIds(store,user,item.id).includes(initialFreeAvatarId));setAvatarKnowledgeBaseId(base?.id||'')},[initialFreeAvatarId,initialFreeConversationKey,user.id]);
 const qaSharedAllowed=canManageSharedCourseQA(store,user,course.id),qaShareCourses=course.courseGroupId?store.courses.filter(item=>!item.teachingCancellation&&item.courseGroupId===course.courseGroupId):[course],qaClassName=store.classes.find(item=>item.id===course.classId)?.name||course.classId,qaSharedClassNames=[...new Set(qaShareCourses.map(item=>store.classes.find(row=>row.id===item.classId)?.name||item.classId))];
 function saveFreeResponse(prompt:string,answer:string,messageId:string){
  const base=selectedAvatarKnowledgeBase,value=answer.trim();
  if(!base){notify('请先选择已关联到目标分身的知识库。');return}
  if(!value||contentBlocked(latestStore.current,value,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return}
  const chat=generalChats(latestStore.current,user).find(item=>item.id===freeConversationId);
  if(!chat){notify('会话已变化，请重新打开后再保存。');return}
  let next=editGeneralAssistantMessage(latestStore.current,user,chat.id,messageId,value);
  next=addKnowledgeEntry(next,user,base.id,{sourceType:'手工文本',title:(prompt.trim().slice(0,72)||'自由对话整理')+' · 自由对话',content:`问题：\n${prompt.trim()}\n\n整理后的回复：\n${value}`});
  if(next===latestStore.current){notify('内容与知识库现有条目重复，或会话已不可编辑。');return}
  try{persistEditorStore(next,latestStore.current);latestStore.current=next;setStore(next);notify('回复已同步更新，并保存到分身知识库。')}catch(error){notify(error instanceof Error?error.message:'保存失败，请重试')}
 }
 function saveFreeTeachingNote(prompt:string,answer:string,messageId:string):boolean{
  const value=answer.trim();
  if(!value||contentBlocked(latestStore.current,value,'对话输出')){notify('回复为空或未通过内容安全检查，无法保存。');return false}
  const chat=generalChats(latestStore.current,user).find(item=>item.id===freeConversationId);
  if(!chat){notify('会话已变化，请重新打开后再保存。');return false}
  const edited=editGeneralAssistantMessage(latestStore.current,user,chat.id,messageId,value);
  const next=saveLearningNote(edited,user,{title:(prompt.trim().slice(0,90)||'自由对话整理')+' · 教学笔记',content:`问题：\n${prompt.trim()}\n\n整理后的回复：\n${value}`,origin:'自由对话'});
  if(next===edited){notify('保存失败，请检查笔记内容后重试。');return false}
  try{persistEditorStore(next,latestStore.current);latestStore.current=next;setStore(next);notify('回复已同步更新，并保存到教学笔记。');return true}catch(error){notify(error instanceof Error?error.message:'保存失败，请重试');return false}
 }
 return <div className={'teach-workspace'+(workspaceMode==='教学模式'&&aiTeachingCommandsOpen&&mode==='答疑'?' is-ai-teaching':'')+(workspaceMode==='教学模式'&&focusTeaching?' is-focus-teaching':'')}>
  <header className="teach-heading"><div className="teach-heading-title"><span className="teach-heading-icon"><TeachIcon name="book"/></span><div className="teach-heading-copy"><div><h1>教学工作台</h1><p>围绕授权课程备课、整理问答与开展教学辅助。</p></div><div className="teach-workspace-mode" role="group" aria-label="工作模式"><button type="button" disabled={quizBatchProgress?.running} aria-pressed={workspaceMode==='教学模式'} onClick={()=>{setWorkspaceMode('教学模式');setToolsOpen(false)}}>教学模式</button><button type="button" disabled={quizBatchProgress?.running} aria-pressed={workspaceMode==='自由模式'} onClick={()=>{setWorkspaceMode('自由模式');setToolsOpen(false);setAvatarKnowledgeTargetId(String(savedKnowledgeAvatarId??courseAvatarId??''));setAvatarKnowledgeBaseId('')}}>自由模式</button></div></div></div>
   {workspaceMode==='教学模式'&&<div className="teach-course-context"><label><span>授课课程</span><select aria-label="教学工作台课程" disabled={busy||quizBatchProgress?.running} value={course.courseGroupId||'course:'+course.id} onChange={e=>{const selected=courseOptions.find(c=>(c.courseGroupId||'course:'+c.id)===e.target.value);if(selected)onCourse(selected.id)}}>{courseOptions.map(c=><option key={c.courseGroupId||'course:'+c.id} value={c.courseGroupId||'course:'+c.id}>{c.name}{c.academicYear?' · '+c.academicYear:''}{c.semester?' · '+c.semester:''}</option>)}</select></label>
   <div className="teach-class-picker" ref={classPickerRef}><span>关联班级</span><button type="button" className="teach-class" aria-label="选择关联班级" aria-expanded={classPickerOpen} disabled={busy||quizBatchProgress?.running||!relatedCourses.length} onClick={()=>setClassPickerOpen(open=>!open)}><span className="teach-class-summary">{selectedCoursesForScope.map(c=>store.classes.find(x=>x.id===c.classId)?.name||c.classId).join('、')}</span><span aria-hidden="true">⌄</span></button>{classPickerOpen&&<div className="teach-class-options" role="group" aria-label="选择关联班级">{relatedCourses.map(c=>{const classroom=store.classes.find(x=>x.id===c.classId),checked=selectedClassIds.includes(c.classId);return <label key={c.id}><input type="checkbox" checked={checked} disabled={quizBatchProgress?.running||checked&&selectedClassIds.length===1} onChange={()=>setSelectedClassIds(old=>checked?old.filter(id=>id!==c.classId):[...old,c.classId])}/><span>{classroom?.name||c.classId}<small>{classroom?.id}</small></span></label>})}<small className="teach-class-options-help">学情数据、待批阅作业与定向复习按所选班级；备课资料取当前课程。</small></div>}</div></div>}</header>
   <div className={'teach-grid'+(workspaceMode==='自由模式'?' teach-grid-free':'')+(toolsOpen?' teach-tools-open':'')}>
   {workspaceMode==='自由模式'?<section className="teach-panel teach-free-settings"><div className="teach-free-kicker">不受课程资料限制</div><h2>自由对话</h2><p className="teach-hint">直接与平台模型交流；要让分身检索回复内容，可保存到已关联的知识库。</p><label>目标分身<select value={knowledgeTargetAvatar?.id||''} onChange={event=>{setAvatarKnowledgeTargetId(event.target.value);setAvatarKnowledgeBaseId('')}}><option value="">选择目标分身</option>{availableKnowledgeAvatars.map(avatar=><option key={avatar.id} value={avatar.id}>{avatar.name}</option>)}</select></label><label>保存到知识库<select value={selectedAvatarKnowledgeBase?.id||''} onChange={event=>setAvatarKnowledgeBaseId(event.target.value)} disabled={!avatarKnowledgeBases.length}><option value="">{avatarKnowledgeBases.length?'选择知识库':'该分身暂无关联知识库'}</option>{avatarKnowledgeBases.map(base=><option key={base.id} value={base.id}>{base.name}</option>)}</select></label>{!availableKnowledgeAvatars.length?<div className="teach-free-help">当前没有可用分身，请先创建个人分身。</div>:!avatarKnowledgeBases.length?<div className="teach-free-help">先为分身关联个人知识库，之后即可把整理好的回复保存进去。</div>:<div className="teach-free-help">编辑保存后，修改会同步到本次对话，并新增为分身知识库条目。平台模型和积分规则沿用普通对话。</div>}</section>:<section className="teach-panel teach-sources"><h2>课程与资料</h2><p className="teach-hint">勾选本次使用的资料 · 已选 {sources.length} / 可用 {availableSources.length}</p>
    {!!course.materials.length&&<><input className="teach-source-search" aria-label="搜索课程资料" placeholder="搜索资料、书名或章节" value={sourceQuery} onChange={e=>setSourceQuery(e.target.value)}/><div className="teach-source-actions"><button disabled={busy||!visibleSources.some(m=>!sources.includes(m))} onClick={selectVisible}>{sourceQuery.trim()?'全选结果':'全选'}</button><button disabled={busy||!sources.length} onClick={()=>setSources([])}>清空选择</button>{sourceQuery&&<button onClick={()=>setSourceQuery('')}>清除搜索</button>}</div></>}
    <div className="teach-source-list">
    {filteredBooks.map(b=><div className="teach-book" key={b.book}><h3>{b.book}</h3>{b.chapters.map(ch=>{const files=(books.find(x=>x.book===b.book)?.chapters.find(x=>x.chapter===ch.chapter)?.files||[]).filter(n=>!!course.materialAssets?.[n]);return <div key={ch.chapter}><div className="teach-chapter-head"><h4>{ch.chapter}</h4>{files.length>1&&<button disabled={busy} onClick={()=>toggleGroup(files)}>{files.every(n=>sources.includes(n))?'取消本章':'选择本章'}</button>}</div>{ch.files.map(sourceRow)}</div>})}</div>)}
    {!!filteredOther.length&&<div className="teach-book"><h3>其他资料</h3>{filteredOther.map(sourceRow)}</div>}
    {!!course.materials.length&&!filteredBooks.length&&!filteredOther.length&&<p className="teach-hint">没有匹配的资料，请调整搜索词。</p>}
    {!course.materials.length&&<p className="teach-hint">暂无课程资料，请先管理教材与资料并发布文件。</p>}
    {publishedStudentNotes.filter(note=>!isClassroomPromptShortcut(note)).length>0&&<div className="teach-published-material-list" tabIndex={0} aria-label="已发布学习资料">{publishedStudentNotes.filter(note=>!isClassroomPromptShortcut(note)).map(note=>{const audience=note.studentIds?.length?`定向 ${note.studentIds.length} 人`:'当前班级 · 全班';return <article key={note.id}><span className="teach-published-material-icon"><FileText size={16} aria-hidden="true"/></span><div className="teach-published-material-copy"><b title={note.title}>{note.title}</b><small><span>{learningNoteScene(note)}</span><i>·</i>{audience}<i>·</i>{new Date(note.updatedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}</small></div><div className="teach-published-material-actions"><button type="button" onClick={()=>openStudentMaterialPreview(note.id)}>预览</button><button type="button" onClick={()=>editPublishedStudentNote(note)}>编辑</button><button type="button" className="is-danger" onClick={()=>deletePublishedStudentNote(note)}>删除</button></div></article>})}</div>}
    </div>
    <button type="button" onClick={()=>onTool('教材与资料',course.id)}>管理教材与资料 →</button>
   </section>}
   {workspaceMode==='自由模式'?<section className="teach-panel teach-chat teach-free-chat"><div className="teach-panel-heading"><span className="teach-section-icon"><TeachIcon name="chat"/></span><h2>自由对话</h2><span className="teach-free-chat-spacer"/>{knowledgeTargetAvatar&&<span className="teach-free-avatar-name" title="当前目标分身">{knowledgeTargetAvatar.name}</span>}<button type="button" aria-pressed={freeStudioOpen} onClick={()=>setFreeStudioOpen(value=>!value)}>{freeStudioOpen?'收起创作':'Studio 创作'}</button><button type="button" onClick={()=>{setFreeConversationId(undefined);setFreeDraft('');setFreeFile(null)}} disabled={freeBusy}>新对话</button></div><GeneralConversationPane key={'teacher-free-'+(freeConversationId||'new')} store={store} user={user} setStore={setStore} id={generalChats(store,user).some(item=>item.id===freeConversationId&&!item.archivedAt)?freeConversationId:undefined} onBusyChange={setFreeBusy} onCreated={id=>setFreeConversationId(id)} draft={freeDraft} setDraft={setFreeDraft} file={freeFile} setFile={setFreeFile} listening={freeListening} setListening={setFreeListening} reader={freeReader} onSaveResponse={saveFreeResponse} onSaveNote={saveFreeTeachingNote}/>{freeStudioOpen&&<section className="teach-free-studio" aria-label="自由模式 Studio 创作"><button type="button" className="teach-free-studio-close" aria-label="收起 Studio 创作" onClick={()=>setFreeStudioOpen(false)}>×</button><StudioWorkbench store={store} user={user} setStore={setStore} notify={notify} mode="自由创作" personalOnly/></section>}</section>:<section className="teach-panel teach-chat"><div className="teach-panel-heading"><span className="teach-section-icon"><TeachIcon name="chat"/></span><h2>AI教学助手</h2><small className="teach-current-mode">会话模式 · {mode==='学情分析'&&aiReviewMode?'AI 复习':mode}</small><button type="button" className="teach-history-scope" aria-pressed={showAllModeHistory} onClick={()=>{setShowAllModeHistory(value=>!value);setHistoryLimit(20)}}>{showAllModeHistory?'只看当前模式':'查看全部模式'}</button><button type="button" className="teach-avatar-knowledge-trigger" onClick={()=>{if(teachingAvatarId){setAvatarKnowledgeTargetId(String(teachingAvatarId));setAvatarKnowledgeBaseId('');setAvatarKnowledgeOpen(true)}else onTool('课程管理',course.id)}}>{teachingAvatar?.name||'关联分身'}</button><button type="button" className="teach-focus-toggle" aria-pressed={focusTeaching} onClick={()=>setFocusTeaching(value=>!value)}>{focusTeaching?'退出专注':'专注教学'}</button><button type="button" className="teach-clear-page" title={`只清空当前「${mode}」页面，已保存历史保留`} disabled={busy||!modeMessages.length} onClick={clearCurrentModePage}>清空页面</button><button type="button" className="teach-tools-toggle" aria-expanded={toolsOpen} disabled={quizBatchProgress?.running} onClick={()=>setToolsOpen(v=>!v)}>{toolsOpen?'收起工具':'教学工具'}</button></div>
     {draft&&savedDraft?.chatTime===undefined&&<div ref={savedDraftEditorRef} className="teach-saved-draft-editor"><TeachingDraftEditor draft={draft} onChange={changeDraft} onClose={()=>setDraft(null)} onDiscard={deleteEditedDraft} onSave={saveDraft} className={store.classes.find(c=>c.id===course.classId)?.name||'当前班级'} studentScene={savedDraft?.studentScene||'课前预习'} studentPrompts={savedDraft?.studentPrompts}/></div>}
    <div className="teach-messages" ref={messagesRef} role="log" aria-label={`教学对话 · ${showAllModeHistory?'全部模式':mode}`}>{!displayMessages.length&&(!pendingTurn||!showAllModeHistory&&pendingTurn.mode!==mode&&pendingTurn.mode!=='Studio 创作')&&<div className="teach-chat-empty"><p>{showAllModeHistory?'当前课程还没有可显示的会话。':`当前暂无「${mode}」会话，可点“查看全部模式”找回其他模式的内容。`}</p></div>}
     {displayMessages.length>historyLimit&&<button onClick={moreHistory}>查看更多{showAllModeHistory?'全部模式':'「'+mode+'」'}历史对话</button>}
     {shownMessages.map(m=><article key={m.time} id={'teacher-chat-'+m.time}>
      <small className="teach-message-meta">{m.mode==='学情分析'&&m.q.startsWith(reviewPromptPrefix)?'AI 复习':modes.find(x=>scene[x]===m.mode)||m.mode} · {new Date(m.time).toLocaleString('zh-CN')}</small>
         {m.homeworkWorkId===undefined&&!m.qaRequest&&<p className="teach-question">{m.q}</p>}<div className={'teach-answer'+(m.homeworkWorkId!==undefined?' is-work-review':'')} style={{display:editingLessonChatTime===m.time?'none':undefined}}>{savedDraft?.chatTime===m.time&&draft&&savedDraft.contentKind==='prompts'?<section className="teach-classroom-prompt-result is-editing" aria-label="编辑快捷问题与答案"><header><b>编辑学生端快捷问题</b><span>保存后更新原回复</span></header><div>{(savedDraft.promptDraft||[]).map((item,index)=><article key={index}><span>{String(index+1).padStart(2,'0')}</span><div><label>按钮名称<input maxLength={20} value={item.label} onChange={e=>setSavedDraft(current=>current?.chatTime===m.time?{...current,promptDraft:(current.promptDraft||[]).map((row,i)=>i===index?{...row,label:e.target.value}:row)}:current)}/></label><label>学生看到的问题<textarea rows={2} maxLength={300} value={item.prompt} onChange={e=>setSavedDraft(current=>current?.chatTime===m.time?{...current,promptDraft:(current.promptDraft||[]).map((row,i)=>i===index?{...row,prompt:e.target.value}:row)}:current)}/></label><label>教师参考答案<textarea rows={3} maxLength={3000} value={item.answer||''} onChange={e=>setSavedDraft(current=>current?.chatTime===m.time?{...current,promptDraft:(current.promptDraft||[]).map((row,i)=>i===index?{...row,answer:e.target.value}:row)}:current)}/></label></div></article>)}</div></section>:savedDraft?.chatTime===m.time&&draft&&savedDraft.contentKind==='reply'?<ModelTestResponse editorElement={element=>{teachingReplyEditorRef.current=element}} className="teach-answer-editable" editable onEdit={element=>changeDraft({...draft,content:editableHtmlToMarkdown(element)})} text={draft.content} organize/>:m.studioOutput?<StudioArtifactView item={{id:'conversation-studio-'+m.time,kind:m.studioOutput.kind,sourceId:'reply:'+m.time,title:course.name+' · '+m.studioOutput.kind,content:studioOutputText(m.studioOutput),courseId:course.id,courseName:course.name,materials:m.sources,sourceVersions:m.sourceVersions,createdAt:new Date(m.time).toISOString(),studio:(savedDraft?.chatTime===m.time&&savedDraft.studioOutput?savedDraft.studioOutput:m.studioOutput)}} store={store} user={user} setStore={setStore} notify={notify} preview editable={savedDraft?.chatTime===m.time&&savedDraft.contentKind==='studio'} onOutputChange={output=>{const content=studioOutputText(output);setSavedDraft(current=>current?.chatTime===m.time?{...current,studioOutput:output,content}:current);setDraft(current=>current?{...current,content}:current)}}/>:reviewSend?.sourceTime===m.time?reviewSend.published?<ModelTestResponse text={reviewSend.message} organize/>:<><div className="teach-review-inline-edit-hint">审核复习内容 · 点击正文直接修改</div><ModelTestResponse className="teach-answer-editable" editable onEdit={element=>setReviewSend(current=>current?.sourceTime===m.time?{...current,message:editableHtmlToMarkdown(element).slice(0,6000)}:current)} text={reviewSend.message} organize/></>:m.qaRequest?<><div className="teach-review-inline-edit-hint">标准答案 · 点击正文直接修改</div><ModelTestResponse className="teach-answer-editable" editable onEdit={element=>setQaReviewAnswers(old=>({...old,[m.time]:editableHtmlToMarkdown(element).slice(0,5000)}))} text={qaReviewAnswers[m.time]??m.teachingResult?.answer??m.a} organize/></>:m.homeworkWorkId!==undefined?renderAIWorkReview(m):m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q)&&classroomPromptDetailsForReply(m.teachingResult,m.a).length===3?<section className="teach-classroom-prompt-result" aria-label="学生端快捷问题与参考答案"><header><b>学生端快捷问题</b><span>已生成 3 条 · 含参考答案</span></header><div>{classroomPromptDetailsForReply(m.teachingResult,m.a).map((item,index)=><article key={index}><span>{String(index+1).padStart(2,'0')}</span><div><b>{item.label}</b><p>{item.prompt}</p><small>教师参考答案</small><p className="teach-classroom-prompt-answer">{item.answer||'本次生成未附参考答案，可重新生成以补齐。'}</p></div></article>)}</div></section>:m.mode===scene['备课']&&m.teachingResult?.review&&teachingIntent('备课',m.q)==='coverage'?null:<ModelTestResponse text={teachingAnswer(m)} organize/>}
         {m.teachingResult?.lesson&&(savedDraft?.chatTime===m.time&&draft&&(savedDraft.contentKind==='lesson'||savedDraft.contentKind==='reply'&&savedDraft.lessonContent!==undefined)?<details className="teach-outline-details learning-document-content" open><summary>{m.mode===scene['备课']&&teachingIntent('备课',m.q)==='material-revision'?'修订后的完整资料':'学生学习资料 · 学生预览'}</summary><ModelTestResponse editorElement={element=>{teachingLessonEditorRef.current=element}} className="teach-inline-rich-editable" editable onEdit={element=>{const lessonContent=editableHtmlToMarkdown(element);if(savedDraft.contentKind==='lesson')changeDraft({...draft,content:lessonContent});else setSavedDraft(current=>current?.chatTime===m.time?{...current,lessonContent}:current)}} text={savedDraft.contentKind==='lesson'?draft.content:savedDraft.lessonContent||''} organize studyHeadings/></details>:m.teachingResult.lesson!==m.a?<details className="teach-outline-details learning-document-content" open={m.mode===scene['备课']&&(isStudentLearningGuide(m.q)||m.q.includes('设计学生预习指令')||teachingIntent('备课',m.q)==='material-revision'||isCoverageReviewOnly(m.q))}><summary>{m.mode===scene['备课']&&isCoverageReviewOnly(m.q)?'学生学习资料 · 学生预览':m.mode===scene['备课']&&(isStudentLearningGuide(m.q)||m.q.includes('设计学生预习指令'))?'学生学习资料 · 学生预览':m.mode===scene['备课']&&teachingIntent('备课',m.q)==='material-revision'?'修订后的完整资料':'查看教案草稿'}</summary><ModelTestResponse text={m.teachingResult.lesson} organize studyHeadings/></details>:null)}
         {m.mode===scene['备课']&&m.teachingResult?.review&&<section className="teach-prep-review"><header><div><b>备课核查</b><span className={m.teachingResult.coverageComplete===false?'teach-prep-review-status is-pending':'teach-prep-review-status'}>{m.teachingResult.coverageComplete===false?'发现待完善项':'核查完成'}</span></div><small>仅核查本轮实际发送的资料，不会自动补齐</small></header><p className="teach-prep-review-summary">{coverageReviewSummary(m.teachingResult.answer||m.a,m.teachingResult.coverageComplete)}</p>{savedDraft?.chatTime===m.time&&draft&&savedDraft.contentKind==='review'?<details className="teach-prep-review-details" open><summary>编辑详细回答</summary><div ref={teachingReviewEditorRef} className="teach-prep-review-editable" contentEditable suppressContentEditableWarning role="textbox" aria-label="可直接编辑的备课核查详细回答" aria-multiline="true" onBlur={e=>changeDraft({...draft,content:editableHtmlToMarkdown(e.currentTarget)})}><ModelTestResponse text={draft.content} organize/></div></details>:<details className="teach-prep-review-details"><summary>查看详细回答与资料依据</summary><ModelTestResponse text={sanitizeCoverageReview(m.teachingResult.answer||m.teachingResult.review)} organize/></details>}</section>}
        {m.mode!==scene['备课']&&!!m.teachingResult?.quizzes.length&&<div className="teach-generated-list"><div className="teach-generated-head"><b>生成题目 · {m.teachingResult.quizzes.length} 道</b><button type="button" onClick={()=>openQuizReview(m.time)}>审核题目</button></div>{m.teachingResult.quizzes.map((q:TeachingQuiz,i:number)=><div className="teach-generated-item" key={i}><span><small>{q.type}</small>{i+1}. {q.question}</span><small>{savedQuizTexts.has(normalizedQuizQuestion(q.question))?'已加入题库':'待整理'}</small></div>)}</div>}
        {m.qaRequest&&<section className="teach-qa-review-inline"><header><div><b>学生疑问 · 审核后处理</b><small>核对上方标准答案和课程资料来源，确认后再向学生提供。</small></div></header><div className="teach-qa-student-question"><span>学生疑问</span><p>{m.qaRequest.question}</p></div>{m.qaRequest.requestIds.some(id=>store.courseQARequests?.some(row=>row.id===id&&!row.handledAt))?<div className="teach-qa-review-actions"><button type="button" onClick={()=>markReviewedQuestionHandled(m)}>只标记已处理</button><button type="button" className="primary" onClick={()=>publishReviewedQuestion(m)}>审核通过并启用答案</button></div>:<small className="teach-qa-review-done">此疑问已处理</small>}</section>}
       {m.imageAttachment&&<><AttachmentView attachment={m.imageAttachment}/>{user.role==='教师端'&&<div className="teach-image-share-actions"><button type="button" className="primary" disabled={publishedStudentNotes.some(note=>note.chatSnapshot?.time===m.time&&note.attachments?.some(attachment=>attachment.id!==m.imageAttachment!.id&&attachment.name===m.imageAttachment!.name))} onClick={()=>void forwardGeneratedImage(m)}>{publishedStudentNotes.some(note=>note.chatSnapshot?.time===m.time)?'已转发给学生':'转发给学生'}</button><small>发布到当前选择的班级，学生可在学习来源中预览图片。</small></div>}</>}
       <div className="teach-answer-actions">
        {m.teachingResult&&<>
         {m.teachingResult.citations.map((h,i)=><button key={i} onClick={()=>setPreview({name:h.material,label:h.label})}>来源 {i+1} · {h.label}</button>)}
          {m.mode==='学情分析'&&(()=>{const target=studyInsightInterventionTarget(m,store,relatedCourses);return target?<button type="button" className="primary" onClick={()=>openStudyIntervention({courseId:target.courseId,studentId:target.studentId,point:'本课程重点与待复习内容',message:m.a,materials:[...m.sources,...(m.teachingResult?.citations||[]).map(hit=>hit.material)]})}>发起干预</button>:null})()}
          {savedDraft?.chatTime!==m.time&&<button type="button" onClick={()=>openTeachingMessageDraft(m)}>{m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q)?'编辑快捷问题与答案':m.mode===scene['备课']&&m.teachingResult?.lesson?'编辑学生学习资料':m.mode===scene['备课']&&m.teachingResult?.review&&!m.teachingResult?.lesson?(teachingIntent('备课',m.q)==='coverage'?'编辑详细核查回答':'编辑备课核查报告'):'编辑这条 AI 回答'}</button>}
         {m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q)&&<button type="button" onClick={()=>{const prompts=m.teachingResult?.studentPrompts;applyGeneratedClassroomPrompts(prompts?.length===3?prompts:m.teachingResult?.answer||m.a)}}>填入右侧三条问题</button>}
         {m.mode===scene['答疑']&&isStudentPromptRequest('答疑',m.q)?<button type="button" onClick={()=>addClassroomPromptsToQA(m)}>加入问答库</button>:m.mode===scene['答疑']&&<button type="button" onClick={()=>qaPreview?.time===m.time?setQAPreview(null):openTeachingQAReview(m)}>{qaPreview?.time===m.time?'收起问答预览':'预览并加入问答库'}</button>}
         {m.mode===scene['出题']&&!m.teachingResult.quizzes.length&&<button type="button" onClick={()=>openQuizReview(m.time)}>整理题目并加入题库</button>}
         {m.mode===scene['批阅']&&m.homeworkWorkId!==undefined&&(()=>{const status=scopedState(store,user).works.find(work=>work.id===m.homeworkWorkId)?.status,submitted=status==='待发布'||status==='已发布';return <button type="button" className="primary" disabled={submitted} onClick={()=>aiReviewDraft?.sourceTime===m.time?setAIReviewDraft(null):submitAIReview(m)}>{submitted?'已提交批阅':aiReviewDraft?.sourceTime===m.time?'收起批阅草稿':'提交批阅'}</button>})()}
         <button type="button" onClick={()=>continueFromTeachingMessage(m)}>继续处理</button>
        </>}
        {m.studioOutput&&<><button type="button" onClick={()=>openTeachingMessageDraft(m)}>{savedDraft?.chatTime===m.time?'正在编辑成果':'编辑 Studio 成果'}</button><button type="button" onClick={()=>continueFromTeachingMessage(m)}>继续处理</button></>}
        {m.documentRef&&<button onClick={()=>setPreview({name:m.documentRef!.material,label:m.documentRef!.label})}>查看来源 · {m.documentRef.label}</button>}
        {m.qaRef&&<button onClick={()=>onQA(m.qaRef!.id,m.qaRef!.version)}>查看课程问答 · V{m.qaRef.version}</button>}
         {m.q.startsWith(reviewPromptPrefix)&&savedDraft?.chatTime!==m.time&&<button type="button" onClick={()=>openReviewSend(m)}>审核并发送复习资料</button>}
         {m.documentRef&&<><button onClick={()=>openQuizReview(m.time,{key:'document:'+m.time,q:{type:'单选题',point:m.documentRef!.label.slice(0,100),question:m.q.slice(0,500),options:['',''],matchingLeft:[],matchingRight:[],blankAnswers:[],tolerance:0,correct:0,correctAnswers:[],answer:'',explanation:m.documentRef!.excerpt.slice(0,1000),material:m.documentRef!.material},source:m.documentRef!.material})}>整理为课程题目</button>
         <button onClick={()=>onCreateQA({question:m.q.slice(0,300),answer:m.documentRef!.excerpt,source:m.documentRef!.material+' · '+m.documentRef!.label})}>整理为课程问答</button></>}
        {!m.teachingResult&&(m.documentRef||m.qaRef)&&<button disabled={notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)} onClick={()=>{const next=saveLearningNote(store,user,{title:(course.name+' · 备课记录').slice(0,120),content:m.q+'\n\n'+teachingAnswer(m),courseId:course.id,classIds:[course.classId],chatSnapshot:m,origin:'课程对话',sourceMaterials:m.sources,sourceVersions:m.sourceVersions});if(next===store){setFeedback('保存失败，请检查资料授权。');return}setStore(next);setFeedback('已保存至备课笔记。')}}>{notesFor(store,user).some(n=>n.courseId===course.id&&n.chatSnapshot?.time===m.time)?'已保存备课笔记':'保存备课笔记'}</button>}
       </div>
        {aiReviewDraft?.sourceTime===m.time&&(()=>{const work=scopedState(store,user).works.find(item=>item.id===aiReviewDraft.workId);return work?.items?.length?<section className="teach-inline-ai-grade"><header><div><b>核对并提交批阅</b><small>检查每题建议分和评语；保存后进入待发布，不会立即通知学生。</small></div><button type="button" aria-label="关闭批阅草稿" onClick={()=>setAIReviewDraft(null)}>×</button></header><div className="teach-inline-ai-grade-items">{work.items.map((item,index)=><article key={item.id}><div><b>第 {index+1} 题 · {item.type}</b><small>满分 {item.max} 分</small></div><label>得分<input type="number" min="0" max={item.max} step="0.01" value={aiReviewDraft.grades[item.id]?.score||''} onChange={event=>setAIReviewDraft(current=>current?.sourceTime===m.time?{...current,grades:{...current.grades,[item.id]:{...current.grades[item.id],score:event.target.value,comment:current.grades[item.id]?.comment||''}}}:current)}/></label><label className="teach-inline-ai-grade-comment">评语<AutoGrowTextarea rows={2} maxLength={2000} placeholder="未满分时请写明扣分原因" value={aiReviewDraft.grades[item.id]?.comment||''} onChange={event=>setAIReviewDraft(current=>current?.sourceTime===m.time?{...current,grades:{...current.grades,[item.id]:{...current.grades[item.id],score:current.grades[item.id]?.score||'',comment:event.target.value}}}:current)}/></label></article>)}</div><label className="teach-inline-ai-grade-overall">总体评语（选填）<AutoGrowTextarea rows={2} maxLength={3000} value={aiReviewDraft.overallComment} onChange={event=>setAIReviewDraft(current=>current?.sourceTime===m.time?{...current,overallComment:event.target.value}:current)}/></label><footer><button type="button" onClick={()=>setAIReviewDraft(null)}>取消</button><button type="button" className="primary" onClick={saveAIReviewDraft}>保存批阅</button></footer></section>:<section className="teach-inline-ai-grade"><b>这份作业不含逐题结构，暂不能在此保存批阅。</b><p>请将该作业整理为逐题形式后再使用 AI 批阅。</p></section>})()}
        {savedDraft?.chatTime===m.time&&draft&&<section className="teach-inline-draft-actions"><header><div><b>{savedDraft.contentKind==='studio'?'编辑 Studio 成果':savedDraft.contentKind==='review'?'整理并保存核查报告':savedDraft.contentKind==='lesson'?'编辑并保存学生学习资料':'整理并保存这条回复'}</b><small>{savedDraft.contentKind==='studio'?'会保留学生端 Studio 的成果样式与资料出处':savedDraft.contentKind==='lesson'?'内容已在上方学生资料正文中直接编辑':'内容已在上方回复卡片中编辑'}</small></div><button type="button" onClick={()=>{setDraft(null);setSavedDraft(null);setEditingLessonChatTime(null)}}>取消</button></header><label>标题<input maxLength={120} value={draft.title} onChange={e=>changeDraft({...draft,title:e.target.value})}/></label><div className="teach-inline-draft-buttons"><button type="button" className="primary" disabled={!draft.content.trim()} onClick={saveTeachingChatEdit}>{savedDraft.contentKind==='studio'?'保存修改到教学产物':'保存修改'}</button>{savedDraft.contentKind==='studio'?<button type="button" disabled={!draft.title.trim()||!draft.content.trim()} onClick={()=>saveDraft('publish')}>转发给学生</button>:<><button type="button" disabled={!draft.title.trim()||!draft.content.trim()} onClick={()=>saveDraft('note')}>另存为教师笔记</button><button type="button" disabled={!draft.title.trim()||!draft.content.trim()} onClick={()=>saveDraft('publish')}>转发给学生</button></>}</div></section>}
        {reviewSend?.sourceTime===m.time&&<div className="teach-review-send"><div className="teach-review-send-heading"><b>{reviewSend.published?'复习资料已发送':'发送为定向复习资料'}</b><button type="button" onClick={()=>setReviewSend(null)} aria-label="关闭复习资料审核">×</button></div>{reviewSend.published?<p>已发送给 {reviewSend.recipientCount} 位学生，可在「教学干预」中查看反馈。</p>:<><div className="teach-review-send-fields"><label>接收对象<select value={reviewSend.recipient} onChange={e=>setReviewSend({...reviewSend,recipient:e.target.value})}><option value="全部">全班（{activeStudents.length} 人）</option>{activeStudents.map(id=><option key={id} value={id}>{store.users.find(u=>u.id===id)?.name||id}</option>)}</select></label><label>关联资料<select value={reviewSend.material} onChange={e=>setReviewSend({...reviewSend,material:e.target.value})}><option value="">不指定资料</option>{course.materials.map(name=><option key={name} value={name}>{name}</option>)}</select></label></div><div className="teach-review-send-footer"><small>修改会直接保存在上方 AI 回复中。</small><button type="button" className="primary" disabled={!reviewSend.message.trim()} onClick={publishReviewSend}>确认发送</button></div></>}</div>}
        {quizReviewSourceTime===m.time&&<section ref={quizReviewPanelRef} className="teach-quiz-inline-review" aria-label="题目审校"><header><div><span>题目审校</span><b>核对后加入课程题库</b><small>系统检查题型、答案格式与重复风险；请结合课程资料核实答案正确性。</small></div><button type="button" aria-label="关闭题目审校" onClick={()=>setQuizReviewSourceTime(undefined)}>×</button></header>{quizReviewRows.length?<><div className="teach-quiz-batch-toolbar"><label><input type="checkbox" checked={quizReviewRows.filter(row=>!row.alreadySaved).length>0&&quizReviewRows.filter(row=>!row.alreadySaved).every(row=>row.selected)} onChange={e=>setQuizReviewRows(rows=>rows.map(row=>row.alreadySaved?row:{...row,selected:e.target.checked}))}/>选择全部待审校题目</label><span>{quizReviewRows.filter(row=>row.selected&&!row.alreadySaved).length} 道待加入 · {quizReviewRows.filter(row=>row.alreadySaved).length} 道已在题库</span></div>{quizReviewError&&<p className="teach-quiz-review-error" role="status">{quizReviewError}</p>}<div className="teach-quiz-inline-list">{quizReviewRows.map((row,index)=>{const sibling=quizReviewRows.findIndex((other,otherIndex)=>otherIndex!==index&&quizQuestionSimilarity(row.question,other.question)>=.84),saved=savedQuizRows.find(other=>normalizedQuizQuestion(other.question)!==normalizedQuizQuestion(row.question)&&quizQuestionSimilarity(row.question,other.question)>=.84);return <article className={'teach-quiz-review'+(row.alreadySaved?' is-saved':'')} key={row.key}><div className="teach-quiz-review-summary"><label><input type="checkbox" disabled={row.alreadySaved} checked={row.selected} onChange={e=>updateQuizReview(row.key,{selected:e.target.checked})}/><span><b>{index+1}. {row.question||'未填写题目'}</b><small>{row.type} · {row.point||'未填写知识点'}{row.material?' · '+row.material:''}</small></span></label><span className="teach-quiz-status">{row.alreadySaved?'已在题库':row.selected?'待加入':'未选择'}</span></div>{sibling>=0&&<small className="teach-quiz-similarity-warning">与第 {sibling+1} 题表述相近，建议检查是否重复。</small>}{saved&&<small className="teach-quiz-similarity-warning">与题库已有题目表述相近，建议先核对题意。</small>}<QuizReviewFields row={row} materials={course.materials} onChange={patch=>updateQuizReview(row.key,patch)}/></article>})}</div><div className="teach-quiz-inline-footer"><small>仅保存所选题目，不会自动发布给学生。</small><div><button type="button" onClick={()=>setQuizReviewSourceTime(undefined)}>取消</button><button type="button" className="primary" onClick={saveQuizReview}>加入课程题库</button></div></div></>:<div className="teach-quiz-batch-empty"><b>还没识别到可整理的题目</b><p>支持“题目：”单题格式和编号题目；选项按 A.、B. 等标注，答案用“正确答案：”或“答案：”标明。若回复是自由说明，可先编辑整理后再审校。</p><button type="button" onClick={()=>setQuizReviewSourceTime(undefined)}>关闭</button></div>}</section>}
      </div>
     </article>)}
     {qaPreview&&<section className="teach-qa-review-inline teach-qa-add-preview" aria-label="问答库内容预览"><header><div><b>加入课程问答库前预览</b><small>像会话消息一样逐条核对并编辑问题和答案，再确认加入问答库。</small></div><button type="button" onClick={()=>setQAPreview(null)}>关闭预览</button></header><div className="teach-qa-preview-list">{qaPreview.rows.map((row,index)=><article key={index}>
      <div className="teach-qa-preview-card-head"><label><input type="checkbox" checked={row.selected} onChange={e=>setQAPreview(current=>current?{...current,rows:current.rows.map((item,i)=>i===index?{...item,selected:e.target.checked}:item)}:current)}/><span>加入第 {index+1} 条</span></label></div>
      <label className="teach-qa-preview-question">问题<textarea rows={5} maxLength={300} value={row.question} onChange={e=>setQAPreview(current=>current?{...current,rows:current.rows.map((item,i)=>i===index?{...item,question:e.target.value}:item)}:current)}/></label>
      <div className="teach-qa-preview-answer"><span>教师回答 · 点击正文直接编辑</span><ModelTestResponse className="teach-answer teach-answer-editable" editable onEdit={element=>setQAPreview(current=>current?{...current,rows:current.rows.map((item,i)=>i===index?{...item,answer:editableHtmlToMarkdown(element).slice(0,5000)}:item)}:current)} text={row.answer} organize/></div>
     </article>)}</div><footer><small>来源：{qaPreview.source}</small><div><button type="button" onClick={()=>setQAPreview(null)}>取消</button><button type="button" className="primary" disabled={!qaPreview.rows.some(row=>row.selected&&row.question.trim()&&row.answer.trim())||qaPreview.rows.some(row=>row.selected&&(!row.question.trim()||!row.answer.trim()))} onClick={saveTeachingQAPreview}>确认加入问答库</button></div></footer></section>}
     {studioBackground&&<aside className={'teach-studio-background-status is-'+studioBackground.status} role="status" aria-live="polite"><div><b>{studioBackground.status==='running'?'Studio 后台生成中':studioBackground.status==='complete'?'Studio 生成完成':'Studio 生成失败'} · {studioBackground.kind}</b><span>{studioBackground.message}</span></div>{studioBackground.status==='complete'?<button type="button" onClick={()=>{setMode(studioBackground.mode);setShowAllModeHistory(false);setHistoryLimit(20);setStudioBackground(null)}}>查看生成结果</button>:studioBackground.status==='failed'?<button type="button" onClick={()=>{setStudioBackground(null);setStudioPickerOpen(true)}}>返回设置重试</button>:null}</aside>}
     {pendingTurn&&(showAllModeHistory||pendingTurn.mode===mode||pendingTurn.mode==='Studio 创作')&&<article className="teach-pending-turn" aria-live="polite"><small className="teach-message-meta">{pendingTurn.mode} · 已发送</small><p className="teach-question">{pendingTurn.question}</p><div className="teach-pending-answer">正在生成回复…</div></article>}
    </div>
    {qaScopeDialog&&<div className="teach-avatar-knowledge-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setQAScopeDialog(null)}}><section className="teach-qa-scope-dialog" role="dialog" aria-modal="true" aria-label="选择问答适用范围" ref={qaScopeDialogRef}>
     <header><div><span>加入课程问答库</span><h2>选择适用范围</h2><p>将 3 条快捷问题及教师参考答案加入问答库。请选择学生实际可以使用的范围。</p></div><button type="button" aria-label="关闭范围选择" onClick={()=>setQAScopeDialog(null)}>×</button></header>
     <div className="teach-qa-scope-options">
      <button type="button" className={qaScopeDialog.scope==='class'?'is-selected':''} aria-pressed={qaScopeDialog.scope==='class'} onClick={()=>setQAScopeDialog(current=>current?{...current,scope:'class'}:current)}><span className="teach-qa-scope-radio" aria-hidden="true"/><span><b>仅当前班级</b><small>只供「{qaClassName}」学生使用</small><em>覆盖范围 · {qaClassName}</em></span><i>{qaScopeDialog.scope==='class'?'已选择':'选择'}</i></button>
      <button type="button" className={qaScopeDialog.scope==='course'?'is-selected':''} aria-pressed={qaScopeDialog.scope==='course'} disabled={!qaSharedAllowed} title={!qaSharedAllowed?'需要拥有全部关联班级的课程管理权限':''} onClick={()=>qaSharedAllowed&&setQAScopeDialog(current=>current?{...current,scope:'course'}:current)}><span className="teach-qa-scope-radio" aria-hidden="true"/><span><b>课程共享</b><small>{course.courseGroupId?'同一课程组内的关联班级都可以使用':'当前课程关联的班级可以使用'}</small><em>覆盖范围 · {qaSharedClassNames.join('、')||'当前关联班级'}</em>{!qaSharedAllowed&&<small className="teach-qa-scope-disabled-note">需要拥有全部关联班级的课程管理权限</small>}</span><i>{!qaSharedAllowed?'无权限':qaScopeDialog.scope==='course'?'已选择':'选择'}</i></button>
     </div>
     <footer><small>默认仅当前班级；选择课程共享后，覆盖范围内的其他班级也能引用。</small><div><button type="button" onClick={()=>setQAScopeDialog(null)}>取消</button><button type="button" className="primary" onClick={confirmClassroomPromptsQAJoin}>确认加入</button></div></footer>
    </section></div>}
    {citation&&<div className="teach-citation-context"><span>引用原文 · {citation.material} / {citation.label}</span><button disabled={busy} onClick={()=>setCitation(undefined)}>移除引用</button></div>}
    {busy&&<div className="teach-read-progress" role="status">{progress?<><span>读取资料 {progress.done}/{progress.total}</span><progress value={progress.done} max={progress.total}/></>:<span>{backgroundGenerating?'已发送 · 正在后台生成，可继续输入':'正在准备教学内容'}</span>}<button onClick={cancelReading}>{progress?'取消读取':'停止等待'}</button></div>}
    {feedback&&<p className="teach-feedback" role="status">{feedback}</p>}
    {mode==='批阅'&&<section className="teach-review-queue" aria-label="作业批阅队列"><header><div><b>本课程批阅队列</b><small>查看待批阅作业，生成建议后由教师审核并发布。</small></div><button type="button" onClick={()=>setReviewQueueOpen(open=>!open)} aria-expanded={reviewQueueOpen}>{reviewQueueOpen?'收起':'展开'}（{reviewQueueRows.length}）</button></header>{reviewQueueOpen&&<><div className="teach-review-batch-actions"><button type="button" className="primary" disabled={busy||reviewBatch.status==='running'||!reviewQueueTodo.length} onClick={()=>void runReviewBatch()}>{reviewBatch.status==='paused'?'继续批阅':reviewQueueTodo.length===1?'开始 AI 批阅':reviewQueueTodo.length>1?`批量 AI 批阅（${reviewQueueTodo.length}）`:'暂无待批阅作业'}</button>{reviewBatch.status==='running'&&<button type="button" onClick={pauseReviewBatch}>暂停</button>}<span>{reviewBatch.status==='running'?`正在处理 ${store.users.find(item=>item.id===reviewQueueRows.find(work=>work.id===reviewBatch.currentWorkId)?.studentId)?.name||'下一位学生'}（${reviewBatch.completed}/${reviewBatch.total}）`:reviewBatch.status==='paused'?`已完成 ${reviewBatch.completed}/${reviewBatch.total}，可继续`:reviewBatch.status==='done'?`本批次完成 ${reviewBatch.completed}/${reviewBatch.total}`:reviewQueueTodo.length?`还有 ${reviewQueueTodo.length} 份作业待批阅`:'建议已生成，请逐份审核'}</span></div>{reviewBatch.total>0&&<progress className="teach-review-batch-progress" max={reviewBatch.total} value={reviewBatch.completed}/>}<div className="teach-review-queue-summary"><span>待批阅 <b>{reviewQueueTodo.length}</b></span><span>建议已生成 <b>{reviewQueueSuggested}</b></span><span>待发布 <b>{reviewQueueReady}</b></span></div><div className="teach-review-queue-list">{reviewQueueRows.map(work=>{const suggestion=reviewMessageByWork.get(work.id),processing=reviewBatch.status==='running'&&reviewBatch.currentWorkId===work.id||busy&&reviewWorkId===work.id,className=store.classes.find(item=>item.id===courses.find(c=>c.id===work.courseId)?.classId)?.name||'班级',studentName=store.users.find(item=>item.id===work.studentId)?.name||work.studentId;return <article key={work.id}><div><b>{studentName}</b><small>{className} · {work.title}</small></div><span className={'teach-review-queue-status'+(work.status==='待发布'?' is-ready':'')}>{work.status==='待发布'?'待发布':processing?'批阅中':suggestion?'建议已生成':'待批阅'}</span>{suggestion&&work.status==='待批阅'?<button type="button" onClick={()=>document.getElementById('teacher-chat-'+suggestion.time)?.scrollIntoView({behavior:'smooth',block:'center'})}>查看建议</button>:work.status==='待批阅'?<small className="teach-review-queue-wait">等待批阅</small>:<small className="teach-review-queue-wait">到「作业与测验」发布</small>}</article>})}{!reviewQueueRows.length&&<p>当前课程没有待处理的学生提交。</p>}</div></>}</section>}
    {mode==='备课'&&<section className={'teach-question-prompt-picker'+(prepPromptPickerOpen?'':' is-collapsed')} aria-label="AI 备课指令"><div className="teach-question-prompt-heading"><div><span>AI 备课</span><b>按需使用备课指令</b><small>教材用于核对课程知识；例子、讲解方式和课堂活动可灵活设计。也可以直接输入自己的教学需求。</small></div><button type="button" className="teach-question-prompt-toggle" aria-expanded={prepPromptPickerOpen} aria-controls="teach-prep-prompt-options" onClick={()=>setPrepPromptPickerOpen(value=>!value)}><span>{prepPromptPickerOpen?'收起':'展开'}</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="m3.5 5.75 4.5 4.5 4.5-4.5"/></svg></button></div><div className="teach-question-prompt-options" id="teach-prep-prompt-options" hidden={!prepPromptPickerOpen}>{modeGuides['备课'].prompts.map((prompt,index)=>{const needsReview=index===1&&!latestPrepCheckMessage,needsLesson=index===2&&!latestPublishedPrepNote&&!latestPrepDraftMessage;return <button type="button" className={'teach-question-prompt-option'+(question===prompt?' is-selected':'')} key={prompt} disabled={busy||needsReview||needsLesson} aria-pressed={question===prompt} title={needsReview?'先完成第一条资料核查，再使用这条补齐指令。':needsLesson?'先生成一份教学文档，再设计学生预习指令。':undefined} onClick={()=>{if(index===2){const lesson=latestPrepDraftMessage?.teachingResult?.lesson||latestPublishedPrepNote?.content||'';const review=latestPrepDraftMessage?.teachingResult?.review||'教师确认的教学文档。';if(lesson)prepDraftContextRef.current={lessonDraft:lesson,review}}else if(index===1&&latestPrepCheckMessage?.teachingResult?.review){prepDraftContextRef.current={review:latestPrepCheckMessage.teachingResult.review}}else prepDraftContextRef.current=undefined;setQuestion(prompt);setFeedback(index===2?'将结合最近生成或发布的教学文档设计学生预习指令。':'');requestAnimationFrame(()=>questionRef.current?.focus())}}><span>{String(index+1).padStart(2,'0')}</span><b>{prompt}</b><i aria-hidden="true">{question===prompt?'✓':'＋'}</i></button>})}</div></section>}
    {mode==='出题'&&<section className={'teach-question-prompt-picker teach-quiz-builder'+(questionPromptPickerOpen?'':' is-collapsed')} aria-label="题型与出题范围">
     <div className="teach-question-prompt-heading"><div><span>AI 出题</span><b>选择题型与出题范围</b><small>可点选题型批量生成；也可以在下方直接写完整出题要求，明确的自然语言条件优先。</small></div><button type="button" className="teach-question-prompt-toggle" aria-label={questionPromptPickerOpen?'收起题型设置':'展开题型设置'} aria-expanded={questionPromptPickerOpen} onClick={()=>setQuestionPromptPickerOpen(open=>!open)}><span>{questionPromptPickerOpen?'收起':'展开'}</span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="m3.5 5.75 4.5 4.5 4.5-4.5"/></svg></button></div>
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
    {quizBatchProgress&&mode==='出题'&&<section className="teach-quiz-batch-status" role="status" aria-label="题目生成进度"><div><div><b>{quizBatchProgress.running?'按题型分别生成':'本批生成已结束'}</b><small>{quizBatchProgress.running?`正在处理第 ${Math.min(quizBatchProgress.done+1,quizBatchProgress.total)} / ${quizBatchProgress.total} 种：${quizBatchProgress.activeType||'准备中'}`:`完成 ${quizBatchProgress.done} / ${quizBatchProgress.total} 种题型`}</small></div>{quizBatchProgress.running&&<button type="button" onClick={cancelReading}>暂停批量生成</button>}</div><progress max={quizBatchProgress.total} value={quizBatchProgress.done}/>{!!quizBatchProgress.failedTypes.length&&<footer><small>未完整返回：{quizBatchProgress.failedTypes.map(type=>`${type} ${quizBatchProgress.returnedByType[type]||0}/${quizBatchProgress.config.count}`).join('、')}。已成功内容保留在会话中。</small>{!quizBatchProgress.running&&<button type="button" disabled={busy} onClick={()=>void runQuizBatch(quizBatchProgress.failedTypes,quizBatchProgress.config,quizBatchProgress.returnedByType)}>重试未完成题型</button>}</footer>}</section>}
    {aiTeachingCommandsOpen&&mode==='答疑'&&<div className="teach-ai-teaching-strip" aria-label="AI 教学操作">
     <section className="teach-ai-command-rail" aria-label="快捷生成三条课堂答疑问题">
      <header><div><span className="teach-ai-command-mark" aria-hidden="true">AI</span><div><b>AI 教学指令</b><small>填入下方输入框，确认后发送生成学生快捷问题</small></div></div></header>
      {aiTeachingCommandExpanded&&<><button id="teach-ai-teaching-content" className="teach-ai-command-single" type="button" disabled={busy||!sources.length} onClick={()=>{setQuestion(classroomPromptGenerationInstruction);setFeedback('快捷指令已填入输入框，可修改后点击发送。');requestAnimationFrame(()=>questionRef.current?.focus())}}><span>✦</span><b>填入快捷指令</b><i aria-hidden="true">→</i></button>{!sources.length&&<small className="teach-ai-command-hint">请先勾选课程资料，再使用指令。</small>}</>}
     </section>
     <section className="teach-student-prompt-settings" aria-label="教师设置学生端快捷问题">
      <header><div><b>学生端快捷问题</b><small>教师可修改；完整填写后自动同步到学生端“试试这样问”</small></div><div className="teach-student-prompt-header-actions"><button type="button" className="teach-panel-toggle" aria-expanded={aiTeachingCommandExpanded} aria-controls="teach-ai-teaching-content" onClick={()=>setAITeachingCommandExpanded(value=>!value)}>{aiTeachingCommandExpanded?'收起全部':'展开全部'} <span aria-hidden="true">{aiTeachingCommandExpanded?'⌃':'⌄'}</span></button>{aiTeachingCommandExpanded&&<button type="button" disabled={busy||!classroomPromptsReady} onClick={()=>syncClassroomPrompts(answerPrompts,true)}>同步到学生端</button>}</div></header>
      {aiTeachingCommandExpanded&&<><div className="teach-student-prompt-rows">{answerPrompts.slice(0,3).map((value,index)=>{const item=classroomPromptParts(value,index);return <div className="teach-student-prompt-row" key={index}><span>{String(index+1).padStart(2,'0')}</span><input type="text" aria-label={`学生快捷问题名称 ${index+1}`} placeholder="按钮名称" maxLength={20} value={item.label} onChange={event=>updateClassroomPrompt(index,'label',event.target.value)}/><input type="text" aria-label={`学生快捷问题内容 ${index+1}`} placeholder="学生看到的问题内容" maxLength={500} value={item.prompt} onChange={event=>updateClassroomPrompt(index,'prompt',event.target.value)}/></div>})}</div><small className="teach-student-prompt-footnote" role="status">学生点击后会直接发起课堂答疑；编辑后约一秒自动同步，未填完整时不会覆盖已发布内容。</small></>}
     </section>
    </div>}
    {continuationTime!==null&&<div className="teach-continue-context"><div><b>{continuationContextRef.current?.quizzes?.length?'继续修改这组题目':'继续处理这条 AI 回复'}</b><span>{continuationContextRef.current?.quizzes?.length?'已带入原题、答案和解析。直接在下方写修改条件，可点名题号；未点名的题会保留。':'已带入该回复与它使用的原资料。输入下一步要求后发送；你仍可调整左侧资料勾选。'}</span></div><button type="button" disabled={busy} onClick={cancelTeachingContinuation}>取消</button></div>}
    {aiReviewMode&&mode==='学情分析'&&<div className="teach-review-quickbar" aria-label="AI 复习快捷指令"><div><span>快捷指令</span><small>填入后可在输入框中继续修改，再发送给 AI</small></div><button type="button" disabled={busy||!sources.length} aria-pressed={question.startsWith(reviewPromptPrefix)} onClick={prepareReviewPrompt}><span className="teach-review-quick-icon" aria-hidden="true">AI</span><b>生成学生课后复习计划</b><small>仅依据已选课程资料</small><i aria-hidden="true">{question.startsWith(reviewPromptPrefix)?'✓':'＋'}</i></button></div>}
    <form onSubmit={e=>{e.preventDefault();submitComposer()}}><textarea ref={questionRef} aria-label="教学问题" placeholder={continuationContextRef.current?.quizzes?.length?'写下修改条件，可说明题号、难度、场景或答案要求':mode==='出题'&&questionPromptPickerOpen?'补充主题/场景，或直接写完整出题要求':backgroundGenerating?'可继续输入下一条教学问题':'输入教学问题或备课要求'} maxLength={mode==='批阅'?12000:2000} disabled={busy&&!backgroundGenerating||!!quizBatchProgress?.running} value={question} onChange={e=>{setQuestion(e.target.value);setFeedback('')}} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();submitComposer()}}}/>
     <div className="teach-compose-actions"><small>{mode==='出题'&&questionPromptPickerOpen?(question.trim()&&isNaturalQuizRequest(question.trim())?'已识别自然语言出题要求 · 将按完整指令生成':`${quizSelectedTypes.length} 种题型 · 每种 ${Math.min(quizCountPerType,quizPerTypeLimit)} 道 · 可补充主题，或直接写完整出题要求`):backgroundGenerating?'当前内容已发送 · 可继续输入，完成后发送下一条':mode==='学情分析'&&question.startsWith(reviewPromptPrefix)?'仅依据所选课程资料 · Ctrl/⌘ + Enter 发送':mode==='学情分析'?'学情分析 · Ctrl/⌘ + Enter 发送':sources.length?'结合所选课程资料 · Ctrl/⌘ + Enter 发送':'请先勾选课程资料'}</small><div className="teach-compose-buttons"><button type="button" className="teach-generate-image-button" disabled={busy||!!quizBatchProgress?.running||!question.trim()||!sources.length} onClick={()=>{const text=question.trim();if(!text)return;const prompt=marketMediaIntent(text)==='image-generation'?text:'帮我生成一张'+text+'的学习图片';void send(prompt,mode)}}>生成图片</button><button className="primary" disabled={busy||!!quizBatchProgress?.running||(mode==='出题'&&questionPromptPickerOpen?(!quizSelectedTypes.length&&!isNaturalQuizRequest(question.trim())):!question.trim())||(mode!=='学情分析'&&!sources.length)}>{backgroundGenerating?'生成中…':quizBatchProgress?.running?'分题型生成中…':busy?'处理中…':mode==='出题'&&questionPromptPickerOpen?'生成题目':'发送'}</button></div></div></form>
    </section>}
     {workspaceMode==='教学模式'&&<section className="teach-panel teach-tools" aria-label="教学工具"><div className="teach-tools-heading"><h2>教学工具</h2><button type="button" onClick={()=>setToolsOpen(false)} aria-label="收起教学工具">×</button></div>
      <div className="teach-tool-section"><div className="teach-tool-section-heading"><h3>AI 教学辅助</h3><span>生成后在会话中处理</span></div>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={openAIPrep}><span className="teach-tool-icon"><TeachIcon name="outline"/></span><span><b>AI 备课</b><small>{sources.length?'结合已选课程资料生成教学内容':'请先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={openAITeaching}><span className="teach-tool-icon"><TeachIcon name="chat"/></span><span><b>AI 教学</b><small>{sources.length?'一键生成三条问题，右侧可编辑同步':'请先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={openAIQuestionReview}><span className="teach-tool-icon"><TeachIcon name="quiz"/></span><span><b>AI 出题</b><small>{sources.length?'选择题型、难度与范围，生成后直接审校':'请先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={openAIReview}><span className="teach-tool-icon"><TeachIcon name="outline"/></span><span><b>AI 复习</b><small>仅根据已选课程资料生成复习计划</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={!pendingQARequests.length||busy||quizBatchProgress?.running||!sources.length} onClick={()=>setQaReviewLaunch(value=>value+1)} aria-label={pendingQARequests.length?`AI 学生疑问整理，${pendingQARequests.length} 组待处理`:'当前没有待处理的学生疑问'}><span className="teach-tool-icon"><TeachIcon name="qa"/></span><span><b>AI 学生疑问整理{pendingQARequests.length?' · '+pendingQARequests.length+' 组待处理':''}</b><small>{!pendingQARequests.length?'当前课程暂无待处理问题':!sources.length?'请先勾选课程资料':'结合已选资料拟答，审核后加入问答库'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={!pendingWorks||quizBatchProgress?.running} onClick={()=>{setMode('批阅');setAIReviewMode(false);setReviewQueueOpen(true);setToolsOpen(false);setFeedback('打开本课程的待批阅队列；逐份载入作答并发送后，可从回复中提交批阅。')}} aria-label={pendingWorks?`AI 辅助批阅，${pendingWorks} 份待批阅作业`:'当前没有待批阅作业'}><span className="teach-tool-icon"><TeachIcon name="check"/></span><span><b>AI 辅助批阅{pendingWorks>0?' · '+pendingWorks+' 份待批阅':''}</b><small>{pendingWorks?'打开队列，逐份处理并查看进度':'当前课程暂无待批阅作业'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    <button type="button" className="teach-tool teach-tool-link" disabled={!studyInsight.hasData||busy||quizBatchProgress?.running} onClick={openStudyInsight} aria-label={studyInsight.hasData?'AI 学情分析，选择个人或班级分析范围':'暂无课程学习记录可分析'}><span className="teach-tool-icon"><TeachIcon name="chart"/></span><span><b>AI 学情分析</b><small>{studyInsight.hasData?studyInsight.summary:'暂无自测、成绩或复习记录'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>
    </div>
    <div className="teach-tool-section teach-studio-tools"><div className="teach-tool-section-heading"><h3>Studio 创作</h3><span>成果直接显示在会话</span></div>{teacherStudioKinds.map(kind=><button key={kind} type="button" className="teach-tool teach-tool-link" disabled={busy||quizBatchProgress?.running||!sources.length} onClick={()=>{setStudioKind(kind);setStudioInstructions('');setStudioCardCount(6);setStudioPickerOpen(true)}}><span className="teach-tool-icon" aria-hidden="true">{studioIconGlyph[kind]}</span><span><b>{kind}</b><small>{sources.length?teacherStudioDescriptions[kind]:'先勾选课程资料'}</small></span><span className="teach-tool-arrow" aria-hidden="true">›</span></button>)}</div>
    <CourseQARequestPanel store={store} user={user} courseId={course.id} setStore={setStore} notify={notify} onAIDraft={aiDraftStudentQuestion} disabled={busy||!sources.length} launchToken={qaReviewLaunch}/>
    <h2 className="teach-recent-title">最近备课笔记</h2>
    {notes.length?notes.map(n=><button key={n.id} className="teach-note" onClick={()=>setRecentNoteId(n.id)}>{n.title}</button>):<p className="teach-hint">暂无本课程备课笔记。</p>}
    {!!notes.length&&<button onClick={()=>onTool('学习笔记',course.id)}>查看备课笔记 →</button>}
   </section>}
  </div>
  {courseImageRequest&&<ChatImageGeneration key={courseImageRequest.id} store={store} user={user} setStore={setStore} courseId={course.id} prompt={courseImageRequest.prompt} billingPrompt={courseImageRequest.billingPrompt} onCancel={()=>setCourseImageRequest(null)} onGenerated={(attachment,settledStore)=>{const current=latestStore.current,next=commitCourseImageTurn(settledStore,user,{courseId:course.id,mode:courseImageRequest.mode,question:courseImageRequest.question,hits:courseImageRequest.hits,attachment});if(next===settledStore){void removeChatAttachment(attachment.id);setFeedback('图片已生成并结算，但课程资料版本或会话授权已变化，图片没有加入课程会话。');return}persistEditorStore(next,current);latestStore.current=next;setStore(next);setQuestion('');setFeedback('课程图片已加入当前会话。')}}/>}
  <TeacherStudioPicker open={studioPickerOpen} busy={busy||studioBackground?.status==='running'} courseName={course.name} mode={mode} selectedMaterials={sources.filter(name=>course.materials.includes(name))} kind={studioKind} cardCount={studioCardCount} onCardCount={setStudioCardCount} instructions={studioInstructions} onInstructions={setStudioInstructions} onClose={()=>setStudioPickerOpen(false)} onGenerate={()=>void generateStudioInConversation()}/>
  {studyInsightOpen&&<div className="teach-avatar-knowledge-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setStudyInsightOpen(false)}}><div className="teach-study-insight-dialog" role="dialog" aria-modal="true" aria-label="选择 AI 学情分析范围" ref={studyInsightDialog}><header><div><span>AI 教学辅助</span><h2>选择分析范围</h2><p>分析结果会带入会话输入框，发送前可以检查或修改。</p></div><button type="button" aria-label="关闭学情分析范围选择" onClick={()=>setStudyInsightOpen(false)}>×</button></header><div className="teach-study-insight-options"><button type="button" className={studyInsightTarget==='class'?'is-selected':''} aria-pressed={studyInsightTarget==='class'} onClick={()=>setStudyInsightTarget('class')}><span className="teach-study-insight-option-icon"><TeachIcon name="chart"/></span><span><b>班级分析</b><small>汇总当前已选班级的自测、成绩和复习记录</small></span><i>{studyInsightTarget==='class'?'已选择':'选择'}</i></button><button type="button" className={studyInsightTarget==='student'?'is-selected':''} aria-pressed={studyInsightTarget==='student'} onClick={()=>setStudyInsightTarget('student')}><span className="teach-study-insight-option-icon"><TeachIcon name="target"/></span><span><b>个人分析</b><small>仅分析一位学生的个人学习记录，不向模型发送姓名或学号</small></span><i>{studyInsightTarget==='student'?'已选择':'选择'}</i></button></div>{studyInsightTarget==='student'&&<label className="teach-study-insight-student-picker">选择学生<select value={studyInsightStudentId} onChange={event=>setStudyInsightStudentId(event.target.value)}><option value="">请选择学生</option>{activeStudents.map(id=>{const student=store.users.find(row=>row.id===id);return student?<option key={id} value={id}>{student.name}{student.studentNumber?` · ${student.studentNumber}`:''}</option>:null})}</select></label>}<div className="teach-study-insight-scope"><span>课程范围</span><b>{course.name}</b><span>班级范围</span><b>{selectedClasses.map(row=>row.name).join('、')||'当前课程授权班级'}</b></div><footer><small>分析只依据当前课程已有记录；样本不足时会标明证据有限。</small><button type="button" className="primary" disabled={studyInsightTarget==='student'&&!studyInsightStudentId} onClick={applyStudyInsightTarget}>带入会话</button></footer></div></div>}
  {avatarKnowledgeOpen&&<div className="teach-avatar-knowledge-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setAvatarKnowledgeOpen(false)}}><div className="teach-avatar-knowledge-dialog" role="dialog" aria-modal="true" aria-label="选择分身知识库" ref={avatarKnowledgeDialog}><header><div><span>知识沉淀目标</span><h2>选择分身知识库</h2><p>设置保存目标后，教学内容可以直接写入对应知识库，无需再从列表中二次纳入。</p></div><button type="button" aria-label="关闭知识库选择" onClick={()=>setAvatarKnowledgeOpen(false)}>×</button></header>
   <div className="teach-avatar-knowledge-context"><span>当前课程</span><b>{course.name}</b><span>知识沉淀目标</span><b>{knowledgeTargetAvatar?.name||'尚未选择'}</b></div>
   {!!availableKnowledgeAvatars.length&&<label className="teach-avatar-knowledge-avatar-picker">目标分身<select value={knowledgeTargetAvatar?.id||''} onChange={event=>{setAvatarKnowledgeTargetId(event.target.value);setAvatarKnowledgeBaseId('')}}><option value="">选择一个个人分身</option>{availableKnowledgeAvatars.map(avatar=><option key={avatar.id} value={avatar.id}>{avatar.name}</option>)}</select></label>}
   {!availableKnowledgeAvatars.length?<div className="teach-avatar-knowledge-empty"><b>还没有可用的个人分身</b><p>分身知识可以独立于班级关联进行整理；创建分身后再选择知识沉淀目标。</p><button type="button" onClick={()=>onTool('我的分身',course.id)}>前往我的分身</button></div>:!knowledgeTargetAvatar?<div className="teach-avatar-knowledge-empty"><b>请选择知识沉淀目标</b><p>选好后，点击教学内容编辑器中的“保存为分身知识库”即可直接写入。</p></div>:!avatarKnowledgeBases.length?<div className="teach-avatar-knowledge-empty"><b>这个分身还没有关联知识库</b><p>先在分身能力配置中关联个人知识库，再回来保存教学内容。此操作不要求课程关联分身。</p><button type="button" onClick={()=>onTool('我的分身',course.id)}>前往分身能力配置</button></div>:<div className="teach-avatar-knowledge-ready"><b>已选择保存目标</b><p><strong>{knowledgeTargetAvatar.name}</strong> · {selectedAvatarKnowledgeBase?.name||avatarKnowledgeBases[0].name}</p><small>之后保存教学内容时会直接写入此知识库。</small></div>}
   <footer><small>只设置保存目标；确认后的教学内容由你主动点击保存，不会自动写入。</small><button type="button" onClick={()=>setAvatarKnowledgeOpen(false)}>完成</button></footer>
  </div></div>}
  {interventionDraft&&<div className="teach-avatar-knowledge-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setInterventionDraft(null)}}><section className="teach-intervention-dialog" role="dialog" aria-modal="true" aria-label="发起教学干预" ref={interventionDialog}><header><div><span>AI 学情分析 · 定向支持</span><h2>发起教学干预</h2><p>确认课程和接收对象，只把下面的学习建议发给学生。</p></div><button type="button" aria-label="关闭干预窗口" onClick={()=>setInterventionDraft(null)}>×</button></header><div className="teach-intervention-fields"><label>关联课程<select value={interventionDraft.courseId} onChange={event=>{const nextCourse=relatedCourses.find(item=>item.id===Number(event.target.value));if(!nextCourse)return;const nextClass=store.classes.find(item=>item.id===nextCourse.classId),nextMaterial=sources.find(name=>nextCourse.materials.includes(name))||(nextCourse.materials.length===1?nextCourse.materials[0]:'');setInterventionDraft(current=>current?{...current,courseId:nextCourse.id,studentId:nextClass?.studentIds.includes(current.studentId)?current.studentId:'全部',material:nextMaterial}:current)}}>{relatedCourses.map(item=><option key={item.id} value={item.id}>{item.name}{item.academicYear||item.semester?' · '+[item.academicYear,item.semester].filter(Boolean).join(' '):''}</option>)}</select></label><label>授课班级<input value={interventionClass?.name||'未关联班级'} readOnly/></label><label>接收学生<select value={interventionDraft.studentId} onChange={event=>setInterventionDraft(current=>current?{...current,studentId:event.target.value}:current)}><option value="全部">全班（{interventionStudents.length} 人）</option>{interventionStudents.map(id=><option key={id} value={id}>{store.users.find(person=>person.id===id)?.name||id}</option>)}</select></label><label>干预方式<select value={interventionDraft.kind} onChange={event=>setInterventionDraft(current=>current?{...current,kind:event.target.value as '复习资料'|'定向答疑'}:current)}><option value="复习资料">复习资料</option><option value="定向答疑">定向答疑</option></select></label><label className="teach-intervention-material">关联资料（选填）<select value={interventionDraft.material} onChange={event=>setInterventionDraft(current=>current?{...current,material:event.target.value}:current)}><option value="">不指定资料</option>{interventionCourse?.materials.map(material=><option key={material} value={material}>{material}</option>)}</select></label></div><label className="teach-intervention-message">学习建议<textarea maxLength={3000} value={interventionDraft.message} onChange={event=>setInterventionDraft(current=>current?{...current,message:event.target.value}:current)}/><small>这里只填写学生接下来可以做什么，不包含成绩统计或给教师的处理建议。</small></label><footer><button type="button" onClick={()=>setInterventionDraft(null)}>取消</button><button type="button" className="primary" disabled={!interventionDraft.message.trim()||!interventionCourse||interventionDraft.studentId==='全部'&&!interventionStudents.length} onClick={publishStudyIntervention}>发布建议</button></footer></section></div>}
  {recentNote&&<div className="teach-avatar-knowledge-backdrop teach-recent-note-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setRecentNoteId(null)}}><section className="teach-recent-note-dialog" role="dialog" aria-modal="true" aria-label="备课笔记" onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setRecentNoteId(null)}}}><header><div><span>最近备课笔记</span><h2>{recentNote.title}</h2><small>更新于 {new Date(recentNote.updatedAt).toLocaleDateString('zh-CN')}</small></div><button type="button" aria-label="关闭笔记" onClick={()=>setRecentNoteId(null)}>×</button></header><div className="teach-recent-note-content"><ModelTestResponse text={recentNote.content} organize/></div>{recentNote.sourceMaterials?.length&&<footer><span>学习资料 · {recentNote.sourceMaterials.join('、')}</span><button type="button" onClick={()=>setRecentNoteId(null)}>完成</button></footer>}</section></div>}
  {preview&&<CourseDocumentPreview course={course} name={preview.name} initialLabel={preview.label} onClose={()=>setPreview(null)} studyLabel="引用本页提问" onStudy={section=>citeSection(preview.name,section)}/>}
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
  <label className="field">关联资料<select value={row.material} onChange={e=>{const material=e.target.value,supplement=material==='AI补充（资料未覆盖）';onChange({material,sourceUnverified:row.sourceUnverified&&!material,explanation:supplement&&!row.explanation.startsWith('AI补充（资料未覆盖）')?'AI补充（资料未覆盖）'+(row.explanation?'；'+row.explanation:''):row.explanation})}}><option value="">不指定</option>{(row.sourceUnverified||row.material==='AI补充（资料未覆盖）')&&<option value="AI补充（资料未覆盖）">AI补充（资料未覆盖）</option>}{materials.map(material=><option key={material} value={material}>{material}</option>)}</select>{row.sourceUnverified&&<small className="teach-quiz-similarity-warning">模型未确认资料来源；请选择支持本题的资料，或标记为 AI 补充后再保存。</small>}</label>
  <label className="field teach-quiz-question-field">题干<AutoGrowTextarea rows={2} maxLength={['案例分析题','材料分析题'].includes(row.type)?6000:500} value={row.question} onChange={e=>onChange({question:e.target.value})}/></label>
  {hasOptions&&<><div className="teach-quiz-option-fields teach-quiz-question-field">{row.options.map((option,index)=><div className="teach-quiz-option-edit" key={index}><label className="field">选项 {String.fromCharCode(65+index)}<input maxLength={200} readOnly={row.type==='判断题'} value={option} onChange={e=>onChange({options:row.options.map((old,i)=>i===index?e.target.value:old)})}/></label><div className="teach-quiz-option-actions">{row.type==='多选题'?<label className="teach-quiz-correct-toggle"><input type="checkbox" checked={row.correctAnswers.includes(index)} onChange={()=>toggleCorrect(index)}/>正确答案</label>:<label className="teach-quiz-correct-toggle"><input type="radio" name={'quiz-correct-'+row.key} checked={row.correct===index} onChange={()=>onChange({correct:index})}/>正确答案</label>}{row.type!=='判断题'&&row.options.length>2&&<button type="button" onClick={()=>onChange({options:row.options.filter((_,i)=>i!==index),correct:Math.max(0,row.correct>=index?row.correct-1:row.correct),correctAnswers:row.correctAnswers.filter(i=>i!==index).map(i=>i>index?i-1:i)})}>移除</button>}</div></div>)}{row.type!=='判断题'&&row.options.length<6&&<button type="button" onClick={()=>onChange({options:[...row.options,'']})}>＋ 添加选项</button>}</div>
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
