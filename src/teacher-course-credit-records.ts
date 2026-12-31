import type {Store,User,Ledger} from './identity.ts';
import {activeUser} from './identity.ts';

export type TeacherGrantRecord={id:string;ledger:Ledger;courseId?:number;classId?:string;courseName:string;className:string;recipients:{id:string;name:string;number:string;amount:number}[]};

// Only the teacher's own debit entries can open a recipient list.
export function teacherGrantRecords(s:Store,u:User):TeacherGrantRecord[]{
 const actor=activeUser(s,u.id);
 if(actor?.role!=='教师端')return [];
 const debits=(s.personal[actor.id]?.ledger||[]).filter(l=>l.amount<0&&l.allocationId&&l.reason.startsWith('教师分配学生积分'));
 const rows=new Map<string,TeacherGrantRecord>();
 for(const l of debits){
  const id=l.allocationId!,courseId=l.grantCourseId??l.courseId;
  rows.set(id,{id,ledger:l,courseId,classId:l.classId,
   courseName:s.courses.find(c=>c.id===courseId)?.name||l.reason.replace('教师分配学生积分 · ','')||'历史课程',
   className:s.classes.find(c=>c.id===l.classId)?.name||'历史班级',recipients:[]});
 }
 for(const student of s.users){
  if(student.role!=='学生端')continue;
  for(const l of s.personal[student.id]?.ledger||[]){
   const row=l.grantId?rows.get(l.grantId):undefined;
   if(row&&l.amount>0&&(!row.classId||!l.classId||row.classId===l.classId)&&(!row.courseId||!l.courseId||row.courseId===l.courseId))
    row.recipients.push({id:student.id,name:student.name,number:student.studentNumber||student.id,amount:l.amount});
  }
 }
 return [...rows.values()].sort((a,b)=>b.ledger.id-a.ledger.id);
}

export function schoolGrantRecords(store:Store,records:import('./account-credits-client.ts').CourseReceipt[]):TeacherGrantRecord[]{
 const users=new Map(store.users.map(u=>[u.id,u]));
 const courses=new Map(store.courses.map(c=>[c.id,c]));
 const classes=new Map(store.classes.map(c=>[c.id,c]));
 return records.flatMap(row=>{
  const course=courses.get(row.courseId),cls=course&&classes.get(course.classId);
  if(!course||!cls)return [];
  const active=new Set(cls.studentIds);
  const recipients=row.ids.flatMap(id=>{
   const user=users.get(id);
   return user?.status==='启用'&&active.has(id)?[{id,name:user.name,number:user.studentNumber||id,amount:row.each}]:[];
  });
  return [{id:row.id,courseId:row.courseId,classId:cls.id,courseName:course.name,className:cls.name,recipients,
   ledger:{id:Date.parse(row.time),amount:-row.amount,reason:'课程积分发放',grantTime:row.time,allocationId:row.id}}];
 });
}
