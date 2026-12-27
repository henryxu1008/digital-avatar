import {legacySeedStore} from './legacy-demo-store.ts';
import {activeUser} from '../src/identity.ts';
import {saveQuestion,studentQuestions,submitQuiz} from '../src/course-quiz.ts';

export const now=new Date(2026,11,25,12);
export function activityFixture(){
 let store=legacySeedStore();
 const teacher=activeUser(store,'T001'),shared={...teacher,id:'T101',name:'跨班教师'};
 store.users.push(shared);
 store.personal[shared.id]=structuredClone(store.personal.T001);
 const group=store.courses[0].courseGroupId;
 store.classes[0].teacherIds=[teacher.id,shared.id];
 store.classes[1].teacherIds=[shared.id];
 store.courses[1].courseGroupId=group;
 store.courses[1].name=store.courses[0].name;
 store.courses[1].materials=[...store.courses[0].materials];
 store.classes[0].studentIds=['S001'];
 for(const [id,name] of [['S101','自测同学'],['S102','历史提交'],['S103','暂无活动'],['S104','其他班同学']]){
  store.users.push({...activeUser(store,'S001'),id,name});
  store.personal[id]=structuredClone(store.personal.S001);
  store.classes[id==='S104'?1:0].studentIds.push(id);
 }
 for(const p of Object.values(store.personal))Object.assign(p,{demoArtifactsSeeded:true,demoLearningNotesSeeded:true,demoMemoryFixturesV1:true});
 const work=store.works[0];
 store.works=[
  {...work,id:101,status:'待批阅',submittedAt:new Date(2026,11,25,8,35).toISOString()},
  {...work,id:102,studentId:'S102',status:'待发布',submittedAt:undefined},
  {...work,id:103,studentId:'S103',status:'待提交'},
 ];
 store=saveQuestion(store,shared,1,{question:'COURSE_QUESTION',options:['A','B'],correct:0,explanation:'TEACHER_EXPLANATION',point:'跨班知识点',material:store.courses[0].materials[0],enabled:true});
 const student=activeUser(store,'S101'),q=studentQuestions(store,student,1).find(q=>q.question==='COURSE_QUESTION');
 store=submitQuiz(store,student,1,q.id,q.version,1,'attempt-1');
 const attempt=store.quizAttempts[0],time=new Date(2026,11,24,23,59).toISOString();
 store.quizAttempts=[
  {...attempt,createdAt:time,point:'PRIVATE_ANSWER_SNAPSHOT'},
  {...attempt,id:'studio-1',questionId:'studio:personal:0',point:'PRIVATE_STUDIO_FOCUS',selected:0,createdAt:time},
  {...attempt,id:'future',studentId:'S103',createdAt:new Date(now.getTime()+60000).toISOString()},
  {...attempt,id:'invalid',studentId:'S103',createdAt:time,selected:999},
  {...attempt,id:'other',studentId:'S104',courseId:2,createdAt:time},
 ];
 return {store,teacher,shared,q};
}

export function matchingLabelsFixture(){
 let {store,teacher,shared}=activityFixture();
 const student=activeUser(store,'S101');
 const time=store.quizAttempts[0].createdAt;
 const [first,second]=store.courses[0].materials;
 const unknown='其他自测（未关联课程题库）';
 // A private incorrect answer and an official correct answer share a label.
 // A second official question shares the first point but belongs to file B.
 store.quizAttempts=store.quizAttempts.map(a=>a.id==='studio-1'?{...a,selected:1}:a);
 for(const [question,point,material] of [['SECOND_FILE','跨班知识点',second],['LITERAL_UNKNOWN_LABEL',unknown,undefined]]){
  store=saveQuestion(store,shared,1,{question,options:['A','B'],correct:0,explanation:'TEACHER_EXPLANATION',point,material,enabled:true});
  const q=studentQuestions(store,student,1).find(q=>q.question===question);
  store=submitQuiz(store,student,1,q.id,q.version,0,'attempt-'+question);
  store.quizAttempts[0].createdAt=time;
 }
 return {store,teacher,first,second,unknown};
}
