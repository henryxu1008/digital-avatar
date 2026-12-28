import type {Course,Store,User} from './identity.ts';
import {chatCourseReferenced} from './chat-references.ts';
import {commerceCourseReferenced} from './commerce-index.ts';
import {quizReferenceCount} from './quiz-index.ts';
import {storedLedgerIndex} from './ledger-index.ts';
import {hiddenCatalogReferences} from './catalog-references.ts';
import {activeUser,courseIds,audit} from './identity.ts';

import {hiddenResourceCourse} from './resource-records.ts';
const labels:Record<string,string>={works:'作业与测验',courseQA:'课程问答',courseQARequests:'学生答疑建议',quizQuestions:'题库',quizAttempts:'作答记录',experimentAssignments:'实验安排',experimentRuns:'实验记录',studyInterventions:'教学干预',courseMaterialArchive:'资料归档',personal:'个人学习、商品或积分记录',serviceUsage:'商品使用记录',courseGrantBudgets:'课程积分预算',trainingTransactions:'商品订单',marketConversations:'会话记录'};
const ignored=new Set(['courses','archivedCourses','archivedDemoCourses','audits','users','orgs','classes','models']);

function referencesCourse(value:unknown,id:number,key=''):boolean{
 if(typeof value==='number')return /courseids?$/i.test(key)&&value===id;
 if(Array.isArray(value))return value.some(v=>referencesCourse(v,id,key));
 if(value&&typeof value==='object')return Object.entries(value).some(([k,v])=>referencesCourse(v,id,k));
 return false;
}

export function courseReferenceLabels(s:Store,id:number){
 // Keep visible and legacy fields on the original recursive check. Compact
 // ledgers and unmounted owners' catalogs carry only their course keys.
 const found=new Set(Object.entries(s).filter(([key,value])=>{
  if(key==='quizAttempts'||ignored.has(key))return false;
  if(key==='personal'&&(hiddenCatalogReferences(s,id)||
   Object.values(s.personal).some(p=>storedLedgerIndex(p.ledger)?.courses[id])))return true;
  return referencesCourse(value,id);
 }).map(([key])=>labels[key]||'其他关联记录'));
 if(hiddenResourceCourse(s,id)||chatCourseReferenced(s,id))found.add(labels.personal);
 if(commerceCourseReferenced(s,id))found.add(labels.serviceUsage);
 if(quizReferenceCount(s,id))found.add(labels.quizAttempts);
 return [...found];
}

export function courseDeletionIssue(s:Store,u:User,id:number):string|undefined{
 const actor=activeUser(s,u.id),course=s.courses.find(c=>c.id===id);
 if(!actor||actor.role!=='教师端'||!course||!courseIds(s,actor).includes(id))return '课程不存在或无权删除。';
 const linked=courseReferenceLabels(s,id);
 return linked.length?'课程已有'+[...new Set(linked)].join('、')+'，需保留历史记录。'+(course.teachingStatus==='未开始'?'可取消本班安排以停止学生访问，或调整日期、关闭提醒。':'进行中的课程可通过结课检查结束教学。'):undefined;
}

export function deleteCourse(s:Store,u:User,id:number):Store{
 if(courseDeletionIssue(s,u,id))return s;
 const actor=activeUser(s,u.id)!,course=s.courses.find(c=>c.id===id)!;
 return audit({...s,courses:s.courses.filter(c=>c.id!==id),archivedCourses:[...(s.archivedCourses||[]),course]},actor,'删除课程 '+course.name+' · '+id);
}
