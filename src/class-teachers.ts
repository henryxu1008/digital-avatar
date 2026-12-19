import type {Classroom,Store} from './identity.ts';

// Existing records may contain only teacherId. An explicit empty list means unassigned.
export function classTeacherIds(cls:Pick<Classroom,'teacherId'|'teacherIds'>):string[]{
 return [...new Set((cls.teacherIds??(cls.teacherId?[cls.teacherId]:[])).filter(Boolean))];
}
export function classHasTeacher(cls:Pick<Classroom,'teacherId'|'teacherIds'>,id:string){
 return classTeacherIds(cls).includes(id);
}
export function classTeacherNames(store:Store,cls:Pick<Classroom,'teacherId'|'teacherIds'>){
 return classTeacherIds(cls).map(id=>store.users.find(u=>u.id===id)?.name||'教师资料不可用');
}
