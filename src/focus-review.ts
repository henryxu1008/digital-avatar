import type {Store,User} from './identity';
import {reviewRows} from './study-review.ts';
import {studentQuestions} from './course-quiz.ts';

export type FocusReview={id:string;point:string;material?:string;question:string;answer?:string;hasPublished?:boolean;canGenerate?:boolean;testIds:string[];studioArtifactId?:string;quizId?:string;status:import("./study-review").ReviewStatus};
export function focusReviews(store:Store,user:User,courseId:number,selected:string[]):FocusReview[]{
 const seen=new Set<string>(),published=studentQuestions(store,user,courseId),course=store.courses.find(c=>c.id===courseId);
 return reviewRows(store,user,user.id,[courseId]).flatMap(row=>{
  if(row.status==='已通过自测'||row.material&&!selected.includes(row.material))return [];
  const point=(row.point||row.title).trim().slice(0,100),key=row.id;
  if(!point||seen.has(key))return [];seen.add(key);
  return [{id:row.id,point,material:row.material,question:row.title.slice(0,300),answer:row.answer.slice(0,250),hasPublished:published.some(q=>(row.quizId||row.testIds.length?row.testIds.includes(q.id):q.point===point)&&(!q.material||selected.includes(q.material))&&(!row.material||q.material===row.material)),canGenerate:(row.material?[row.material]:selected).length>0&&(row.material?[row.material]:selected).every(m=>!!course?.materialAssets?.[m]),testIds:row.testIds,studioArtifactId:row.studioArtifactId,quizId:row.quizId,status:row.status}];
 });
}
