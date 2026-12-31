import {activityCount} from './activity-records.ts';
import {ledgerTotals} from './ledger-index.ts';
import type {Store,User} from './identity.ts';
import {activeUser,audit,isFull} from './identity.ts';
import {chatCourseReferenced,hiddenChatCount,withoutChatReferences} from './chat-references.ts';
import {quizReferenceCount,withoutQuizReferences} from './quiz-index.ts';

/** Course-only reset for the local testing workspace. Financial records remain intact. */
export function courseResetSummary(s:Store){
 const courses=s.courses.length;
 return {courses,archived:(s.archivedCourses||[]).length+(s.archivedDemoCourses||[]).length,works:s.works.length,questions:(s.quizQuestions||[]).length,attempts:quizReferenceCount(s),
  materials:s.courses.reduce((n,c)=>n+c.materials.length,0),qa:(s.courseQA||[]).length+(s.courseQARequests||[]).length,
  experiments:activityCount(s,'experimentAssignments'),
  chats:hiddenChatCount(s)+Object.values(s.personal).reduce((n,p)=>n+(p.courseChats||[]).length,0),
  personal:Object.values(s.personal).reduce((n,p)=>n+(p.learningNotes||[]).filter(x=>x.courseId!==undefined||x.chatSnapshot).length+(p.publishedStudentMaterials||[]).filter(x=>x.courseId!==undefined).length+(p.learningArtifacts||[]).filter(x=>x.courseId!==undefined).length+(p.studioTasks||[]).filter(x=>x.courseId!==undefined).length+(p.memories||[]).filter(x=>x.courseId!==undefined).length,0)};
}

export function hasCourseTestData(s:Store){
 return !!(s.courses.length||s.archivedCourses?.length||s.archivedDemoCourses?.length||s.works.length||s.courseQA?.length||s.courseQARequests?.length||s.quizQuestions?.length||quizReferenceCount(s)||chatCourseReferenced(s)||s.courseMaterialArchive?.length||s.courseGrantBudgets?.length||s.studyInterventions?.length||activityCount(s,'experimentAssignments')||activityCount(s,'experimentRuns')||s.experimentTemplates?.some(t=>t.courseId!==undefined)||Object.values(s.personal).some(p=>p.courseChats?.length||p.courseSummaryTasks?.length||Object.keys(p.reviewRecords||{}).length||p.learningNotes?.some(n=>n.courseId!==undefined||n.chatSnapshot)||p.publishedStudentMaterials?.some(n=>n.courseId!==undefined)||p.learningArtifacts?.some(a=>a.courseId!==undefined)||p.studioTasks?.some(t=>t.courseId!==undefined)||p.memories?.some(m=>m.courseId!==undefined)||Object.values(p.agentChats||{}).some(rows=>rows.some(r=>r.courseId!==undefined))));
}

export function resetCourseTestData(s:Store,user:User,confirmation:string):Store{
 const actor=activeUser(s,user.id);
 if(!actor||!isFull(actor)||confirmation!=='重置课程'||!hasCourseTestData(s))return s;
 // Reserve all previous IDs so historical financial references cannot point at a new course.
 const ids=new Set<number>([...(s.retiredCourseIds||[]),...(s.archivedCourses||[]).map(c=>c.id),...(s.archivedDemoCourses||[]).map(c=>c.id),...s.courses.map(c=>c.id)]);
 for(const p of Object.values(s.personal))for(const id of ledgerTotals(p.ledger).courseIds)ids.add(id);
 const personal=Object.fromEntries(Object.entries(s.personal).map(([id,p])=>[id,{
  ...p,courseChats:[],courseSummaryTasks:[],reviewRecords:{},
  learningNotes:(p.learningNotes||[]).filter(n=>n.courseId===undefined&&!n.chatSnapshot),
  publishedStudentMaterials:(p.publishedStudentMaterials||[]).filter(n=>n.courseId===undefined),
  learningArtifacts:(p.learningArtifacts||[]).filter(a=>a.courseId===undefined),
  studioTasks:(p.studioTasks||[]).filter(t=>t.courseId===undefined),
  memories:(p.memories||[]).filter(m=>m.courseId===undefined),
  memorySettings:p.memorySettings?{...p.memorySettings,enabledCourseIds:[]}:undefined,
  agentChats:Object.fromEntries(Object.entries(p.agentChats||{}).map(([key,rows])=>[key,rows.filter(r=>r.courseId===undefined)])),
  trainingProducts:p.trainingProducts?.map(product=>product.policy&&(product.policy.courseId!==undefined||product.policy.freeCourseIds.length>0)&&['已发布','待审核'].includes(product.status)?{...product,status:'已下架' as const,updatedAt:new Date().toISOString()}:product),
  demoLearningNotesSeeded:true,demoArtifactsSeeded:true,demoMemoryFixturesV1:true
 }]));
 return audit({...withoutQuizReferences(withoutChatReferences(s)),courses:[],archivedCourses:[],archivedDemoCourses:[],retiredCourseIds:[...ids],works:[],courseQA:[],courseQARequests:[],quizQuestions:[],quizAttempts:[],
  courseMaterialArchive:[],courseGrantBudgets:[],studyInterventions:[],experimentAssignments:[],experimentRuns:[],
  experimentTemplates:s.experimentTemplates?.filter(t=>t.courseId===undefined),demoExperimentsSeeded:true,personal},actor,
  '测试数据重置 · 课程 '+s.courses.length+' 门');
}
