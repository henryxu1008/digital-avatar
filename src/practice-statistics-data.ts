import type {Course,Classroom} from './identity';
import type {ExperimentAssignment,ExperimentRun} from './experiments';

export type PracticeCounts={assignments:number;assigned:number;participants:number;submitted:number;accepted:number;twice:number;pending:number;attachments:number;questions:number};
export type PracticeClass={course:Course;classroom?:Classroom;counts:PracticeCounts};
export type PracticeGroup={key:string;name:string;year:string;classes:PracticeClass[];counts:PracticeCounts;records:ExperimentRun[];assignments:ExperimentAssignment[]};
export const yearOf=(value?:string)=>value?.trim().replace(/[-—]/g,'–')||'';
export function practiceGroupKey(course:Pick<Course,'id'|'academicYear'|'courseGroupId'>){
 return JSON.stringify([yearOf(course.academicYear),course.courseGroupId?'group:'+course.courseGroupId:'course:'+course.id]);
}
export function practiceCourses(assignment:ExperimentAssignment):(number|undefined)[]{
 return assignment.courseIds?.length?assignment.courseIds:[assignment.courseId];
}
export function hasPracticeEvidence(r:ExperimentRun){return !!r.evidence?.length||!!r.attachments?.length||!!r.submissions?.some(s=>!!s.evidence?.length||!!s.attachments?.length)}
export function countPractice(assignments:ExperimentAssignment[],runs:ExperimentRun[]):PracticeCounts{
 const ids=new Set(assignments.filter(a=>!a.demo).map(a=>a.id));
 const seen=new Set<string>();
 const records=runs.filter(r=>{const key=JSON.stringify([r.assignmentId,r.studentId]);if(!ids.has(r.assignmentId)||seen.has(key))return false;seen.add(key);return true});
 const started=records.filter(r=>r.status!=='待开始'||!!r.startedAt||!!r.submittedAt);
 const accepted=records.filter(r=>r.status==='已验收');
 const perStudent=new Map<string,number>();
 for(const r of accepted)perStudent.set(r.studentId,(perStudent.get(r.studentId)||0)+1);
 return {assignments:ids.size,assigned:new Set(records.map(r=>r.studentId)).size,
  participants:new Set(started.map(r=>r.studentId)).size,
  submitted:records.filter(r=>!!r.submittedAt||['待验收','待平台终验','需补充','已验收'].includes(r.status)).length,
  accepted:accepted.length,twice:[...perStudent.values()].filter(n=>n>=2).length,
  pending:records.filter(r=>r.status==='待验收'||r.status==='待平台终验').length,
  attachments:records.filter(hasPracticeEvidence).length,
  questions:records.reduce((n,r)=>n+(r.questions?.length||0),0)};
}
export function buildPracticeGroups(courses:Course[],classes:Classroom[],assignments:ExperimentAssignment[],runs:ExperimentRun[],school=false):PracticeGroup[]{
 const groups=new Map<string,PracticeGroup>();
 for(const course of courses){
  const year=yearOf(course.academicYear);
  // A school term is opaque. Without an explicit academic year, do not
  // merge runs from separate terms or infer a year from local dates.
  const key=school&&!year?JSON.stringify([practiceGroupKey(course),course.semester]):practiceGroupKey(course);
  let group=groups.get(key);
  if(!group){group={key,name:course.name,year,classes:[],counts:countPractice([],[]),records:[],assignments:[]};groups.set(key,group)}
  const own=assignments.filter(a=>practiceCourses(a).includes(course.id)&&!a.demo);
  const ownIds=new Set(own.map(a=>a.id)),records=runs.filter(r=>r.courseId===course.id&&ownIds.has(r.assignmentId));
  group.classes.push({course,classroom:classes.find(c=>c.id===course.classId),counts:countPractice(own,records)});
  group.assignments.push(...own);group.records.push(...records);
 }
 const independent=assignments.filter(a=>practiceCourses(a).includes(undefined)&&!a.demo);
 if(independent.length){const ids=new Set(independent.map(a=>a.id)),records=runs.filter(r=>r.courseId===undefined&&ids.has(r.assignmentId));
  groups.set('__independent',{key:'__independent',name:'未关联课程',year:'',classes:[],assignments:independent,records,counts:countPractice(independent,records)});
 }
 for(const group of groups.values()){
  group.counts=countPractice(group.assignments,group.records);
  group.classes.sort((a,b)=>(a.classroom?.name||a.course.classId).localeCompare(b.classroom?.name||b.course.classId,'zh-CN'));
 }
 return [...groups.values()].sort((a,b)=>b.year.localeCompare(a.year)||a.name.localeCompare(b.name,'zh-CN')||a.key.localeCompare(b.key));
}
