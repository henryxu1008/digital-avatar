import type {Store,User} from './identity.ts';
import {activeUser,courseIds,visibleCourseChats,audit,normalizeCourseQAQuestion} from './identity.ts';
import {contentBlocked} from './content-safety.ts';

export type CourseQARequest={id:string;turnId?:string;canShare?:boolean;courseId:number;studentId:string;turnTime:number;question:string;createdAt:string;handledAt?:string;published?:{id:string;version:number;question:string;answer?:string}};
export const normalizeCourseQuestion=normalizeCourseQAQuestion;

export function submitCourseQARequest(s:Store,u:User,courseId:number,turnTime:number,question:string):Store{
 const actor=activeUser(s,u.id),q=question.trim();
 if(actor?.role!=='学生端'||!courseIds(s,actor).includes(courseId)||!normalizeCourseQuestion(q)||q.length>300||contentBlocked(s,q,'对话输入')||
    !visibleCourseChats(s,actor,courseId).some(m=>m.time===turnTime))return s;
 const all=s.courseQARequests||[];
 if(all.some(r=>r.courseId===courseId&&r.studentId===actor.id&&!r.handledAt&&(r.turnTime===turnTime||normalizeCourseQuestion(r.question)===normalizeCourseQuestion(q))))return s;
 const row:CourseQARequest={id:crypto.randomUUID(),courseId,studentId:actor.id,turnTime,question:q,createdAt:new Date().toISOString()};
 return {...s,courseQARequests:[row,...all]};
}

export function ownCourseQARequest(s:Store,u:User,courseId:number,turnTime:number){
 const actor=activeUser(s,u.id);
 if(actor?.role!=='学生端'||!courseIds(s,actor).includes(courseId))return undefined;
 return (s.courseQARequests||[]).find(r=>r.studentId===actor.id&&r.courseId===courseId&&r.turnTime===turnTime);
}

export function withdrawCourseQARequest(s:Store,u:User,id:string):Store{
 const actor=activeUser(s,u.id),row=(s.courseQARequests||[]).find(r=>r.id===id);
 if(actor?.role!=='学生端'||!row||row.studentId!==actor.id||row.handledAt)return s;
 return {...s,courseQARequests:(s.courseQARequests||[]).filter(r=>r.id!==id)};
}

export type CourseQARequestGroup={question:string;count:number;classCount:number;lastAt:string;ids:string[]};
export function teacherCourseQARequests(s:Store,u:User,courseId:number,linked=false):CourseQARequestGroup[]{
 const actor=activeUser(s,u.id);
 if(actor?.role!=='教师端')return [];
 const allowed=new Set(courseIds(s,actor)),course=s.courses.find(c=>c.id===courseId);
 if(!course||!allowed.has(courseId))return [];
 const ids=new Set(s.courses.filter(c=>allowed.has(c.id)&&(c.id===courseId||linked&&!!course.courseGroupId&&c.courseGroupId===course.courseGroupId&&(!s.school||c.semester===course.semester))).map(c=>c.id));
 const groups=new Map<string,CourseQARequestGroup&{students:Set<string>;classes:Set<number>}>();
 for(const row of s.courseQARequests||[]){
  if(row.handledAt||!ids.has(row.courseId))continue;
  const key=normalizeCourseQuestion(row.question);
  let group=groups.get(key);
  if(!group){group={question:row.question,count:0,classCount:0,lastAt:row.createdAt,ids:[],students:new Set(),classes:new Set()};groups.set(key,group)}
  group.ids.push(row.id);group.students.add(row.studentId);group.classes.add(row.courseId);
  if(row.createdAt>group.lastAt)group.lastAt=row.createdAt;
  group.count=group.students.size;group.classCount=group.classes.size;
 }
 return [...groups.values()].map(({students,classes,...g})=>g).sort((a,b)=>b.count-a.count||b.lastAt.localeCompare(a.lastAt));
}

export function handleCourseQARequests(s:Store,u:User,courseId:number,ids:string[]):Store{
 const actor=activeUser(s,u.id);
 if(actor?.role!=='教师端')return s;
 const allowed=new Set(teacherCourseQARequests(s,actor,courseId,true).flatMap(g=>g.ids));
 if(!ids.length||ids.some(id=>!allowed.has(id)))return s;
 const selected=new Set(ids),time=new Date().toISOString();
 return audit({...s,courseQARequests:(s.courseQARequests||[]).map(r=>selected.has(r.id)?{...r,handledAt:time}:r)},actor,'处理课程答疑建议');
}
