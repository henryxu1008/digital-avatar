import type {Course,Store} from './identity.ts';
import {classTeacherIds} from './class-teachers.ts';

// Preserve a pristine, unassigned built-in example outside the active course catalog.
function canonical(value:unknown):string{
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
 return JSON.stringify(value)??'undefined';
}
function references(value:unknown,course:Course,key=''):boolean{
 if(typeof value==='string')return value.includes(course.name);
 if(typeof value==='number')return /courseids?$/i.test(key)&&value===course.id;
 if(Array.isArray(value))return value.some(v=>references(v,course,key));
 if(value&&typeof value==='object')return Object.entries(value).some(([k,v])=>references(v,course,k));
 return false;
}
export function archiveUnassignedDemoCourse(s:Store,example:Course|undefined):Store{
 if(!example||example.id!==2||example.classId!=='C02'||example.teacher!=='未分配教师')return s;
 const course=s.courses.find(c=>c.id===example.id),cls=s.classes.find(c=>c.id===example.classId);
 if(!course||!cls||classTeacherIds(cls).length||canonical(course)!==canonical(example))return s;
 const {courses:_courses,archivedDemoCourses:_archive,...other}=s;
 if(references(other,course))return s;
 return {...s,courses:s.courses.filter(c=>c.id!==course.id),archivedDemoCourses:[...(s.archivedDemoCourses||[]),course]};
}
