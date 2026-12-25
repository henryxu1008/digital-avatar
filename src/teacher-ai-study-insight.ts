import type {Course,Store,User} from './identity.ts';
import {isCurrentStudyInsightText,studyInsightPromptPrefix,studyInsightPromptSeparator} from './identity.ts';
import {classStudyReport,classStudyWindows} from './class-study-analysis.ts';
import type {ClassStudyDays} from './class-study-analysis.ts';

const insightSeparator=studyInsightPromptSeparator;
const currentPrefix=studyInsightPromptPrefix;
const legacyPrefix='请基于以下匿名汇总数据，分析本课程学情并给教师可执行的教学建议。';
export const isGeneratedStudyInsight=(text:string)=>isCurrentStudyInsightText(text.trimStart())||text.trimStart().startsWith(legacyPrefix)&&text.includes(insightSeparator);
export class StudyInsightDraftStaleError extends Error{constructor(){super('匿名学情汇总已过期或范围已变化，未发送。请重新生成并核对当前数据。')}}
export type StudyInsightDraft={courseId:number;classId:string;days:ClassStudyDays;prompt:string};
export function validStudyInsightDraft(value:unknown):value is StudyInsightDraft{
 if(!value||typeof value!=='object')return false;
 const draft=value as Partial<StudyInsightDraft>;
 return typeof draft.courseId==='number'&&Number.isSafeInteger(draft.courseId)&&typeof draft.classId==='string'&&!!draft.classId&&classStudyWindows.includes(draft.days as ClassStudyDays)&&typeof draft.prompt==='string'&&draft.prompt.length<=2000&&draft.prompt.startsWith(currentPrefix)&&isGeneratedStudyInsight(draft.prompt);
}
export function studyInsightDraftCurrent(store:Store,user:User,course:Course,draft:StudyInsightDraft,now=new Date()){
 if(!validStudyInsightDraft(draft)||draft.courseId!==course.id||draft.classId!==course.classId)return false;
 const current=teacherAIStudyInsightPrompt(store,user,course,draft.days,now);
 return current.hasData&&current.prompt===draft.prompt;
}

// The same aggregate powers the class panel and the teaching-model draft.
// Do not include roster, user IDs, personal chat, answers, free-text student
// focus, materials or even class/course names in the automatically filled text.
export function teacherAIStudyInsightPrompt(store:Store,user:User,course:Course,days:ClassStudyDays=7,now=new Date()){
 const r=classStudyReport(store,user,course.classId,course.id,days,now);
 if(!r||!r.hasData)return {hasData:false,summary:'暂无可分析的授权课程学习记录',prompt:''};
 const report={scope:'单个授权班级课程｜当前工作台可见记录（可能仅本浏览器）',
  studentCount:r.total,activity:{days,from:r.from,to:r.to,activeStudents:r.active,dayActive:r.trend.map(d=>d.active),questions:r.trend.reduce((n,d)=>n+d.questions,0),quizEvents:r.trend.reduce((n,d)=>n+d.quizzes,0),resources:r.trend.reduce((n,d)=>n+d.resources,0),submissionEvents:r.trend.reduce((n,d)=>n+d.submissions,0)},
  history:{submission:r.submission,quiz:r.quiz,publishedGrades:{...r.grades,average:r.grades.average===null?null:Number(r.grades.average.toFixed(1))},pendingReview:r.pending},
  knowledgePoints:r.knowledge.slice(0,6).map((p,i)=>({index:i+1,recognized:p.recognized,answered:p.answered,correct:p.correct,accuracy:p.accuracy,studentCoverage:p.studentCoverage,enough:p.enough})),otherKnowledgePointCount:Math.max(0,r.knowledge.length-6)};
 const instruction=currentPrefix+'，按「数据观察」「教学建议」「建议操作」分节。明确数据仅来自当前工作台可见的一个班级课程，学习行为按指定日期统计，作业、自测及已发布成绩为全部可见历史；自测是每位学生每题最近作答。只描述数据与样本量，不推断个人能力、未掌握人数、排名或原因，不把无记录当作低表现。知识点编号对应班级学情页观察条目，不猜名称；样本不足或未关联题库只建议继续观察。建议由教师复核，不能直接更改成绩或发布干预。';
 let prompt=instruction+insightSeparator+JSON.stringify(report);
 while(prompt.length>2000&&report.knowledgePoints.length){report.knowledgePoints.pop();report.otherKnowledgePointCount++;prompt=instruction+insightSeparator+JSON.stringify(report)}
 if(prompt.length>2000)return {hasData:false,summary:'当前课程匿名汇总超出教学问题长度限制',prompt:''};
 return {hasData:true,summary:r.total+' 位学生 · '+r.active+' 人近 '+days+' 天活跃 · '+r.quiz.answered+' 道最近自测作答 · '+r.grades.published+' 项已发布成绩 · '+r.pending+' 项待复习',prompt};
}
