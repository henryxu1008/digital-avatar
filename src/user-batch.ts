import type {Store,User} from './identity.ts';
import {organizationDescendants,saveClass,saveCourseTeachers,saveUser,courseTeacherIds} from './identity.ts';
import {classTeacherIds} from './class-teachers.ts';

export type Role='学生端'|'教师端';
export type Entry={name:string;phone:string;studentNumber?:string;admissionYear?:number;major?:string;employeeNumber?:string;professionalTitle?:string;line:number;issue:string};
function randomAccountId(role:Role,users:User[]){let id='';do{id=(role==='教师端'?'T-':'S-')+crypto.randomUUID().slice(0,8).toUpperCase()}while(users.some(user=>user.id===id));return id}
export function saveImportedUsers(store:Store,actor:User,role:Role,orgId:string,entries:Entry[],classIds:string[],credentials?:import('./account-credentials.ts').AccountCredential[]){
 if(store.school||credentials&&credentials.length!==entries.length||!entries.length||entries.some(entry=>entry.issue)||!['学生端','教师端'].includes(role))return store;
 const scope=new Set([orgId,...organizationDescendants(store,orgId)]);
 if(classIds.some(id=>!store.classes.some(c=>c.id===id&&scope.has(c.orgId)&&store.orgs.some(o=>o.id===c.orgId&&o.status!=='停用'))))return store;
 let next=store;const created:string[]=[];
 for(const [index,entry] of entries.entries()){const id=randomAccountId(role,next.users);
  const account:User={id,name:entry.name.trim(),phone:entry.phone.trim(),role,orgId,status:'启用',access:'普通',...(role==='学生端'?{studentNumber:entry.studentNumber,admissionYear:entry.admissionYear,major:entry.major}:{employeeNumber:entry.employeeNumber,professionalTitle:entry.professionalTitle})};
  const saved=saveUser(next,actor,account);if(saved===next)return store;next=credentials?{...saved,accountCredentials:{...saved.accountCredentials,[id]:credentials[index]}}:saved;created.push(id);
 }
 for(const classId of classIds){const cls=next.classes.find(row=>row.id===classId);if(!cls)return store;
  const updated=role==='学生端'?{...cls,studentIds:[...new Set([...cls.studentIds,...created])]}:{...cls,teacherIds:[...new Set([...classTeacherIds(cls),...created])]};
  const saved=saveClass(next,actor,updated);if(saved===next)return store;next=saved;
  if(role==='教师端')for(const course of next.courses.filter(row=>row.classId===classId)){const current=courseTeacherIds(next,course),savedCourse=saveCourseTeachers(next,actor,course.id,[...new Set([...current,...created])]);if(savedCourse===next)return store;next=savedCourse}
 }
 return next;
}
