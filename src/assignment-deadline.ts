import type {Store,User,Work} from './identity.ts';
import {activeUser,classesFor,courseIds,audit} from './identity.ts';
import {canPublishCourseWork} from './course-lifecycle.ts';

export function pendingAssignmentGroup(s:Store,u:User,id:number):Work[]{
 const actor=activeUser(s,u.id),work=s.works.find(w=>w.id===id);
 if(actor?.role!=='教师端'||!work||!courseIds(s,actor).includes(work.courseId)||!canPublishCourseWork(s.courses.find(c=>c.id===work.courseId)))return [];
 const course=s.courses.find(c=>c.id===work.courseId),cls=classesFor(s,actor).find(c=>c.id===course?.classId);
 if(!cls||!cls.studentIds.includes(work.studentId))return [];
 return s.works.filter(w=>w.courseId===work.courseId&&cls.studentIds.includes(w.studentId)&&w.status==='待提交'&&(work.assignmentId?w.assignmentId===work.assignmentId:w.id===work.id));
}

export function updateAssignmentDeadline(s:Store,u:User,id:number,dueAt:string):Store{
 const group=pendingAssignmentGroup(s,u,id),actor=activeUser(s,u.id);
 if(!actor||!group.length||dueAt&&!Number.isFinite(Date.parse(dueAt))||dueAt&&Date.parse(dueAt)<=Date.now())return s;
 const normalized=dueAt?new Date(dueAt).toISOString():undefined;
 if(group.every(w=>w.dueAt===normalized))return s;
 const ids=new Set(group.map(w=>w.id));
 return audit({...s,works:s.works.map(w=>ids.has(w.id)?{...w,dueAt:normalized}:w)},actor,'调整任务截止时间 '+group[0].title+' · '+[...new Set(group.map(w=>w.dueAt||'无截止时间'))].join('、')+' → '+(normalized||'无截止时间'));
}

export function localDateTime(value?:string){
 if(!value||!Number.isFinite(Date.parse(value)))return '';
 const d=new Date(value),pad=(n:number)=>String(n).padStart(2,'0');
 return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());
}
