import {courseOrder} from '../shared/studio-course.mjs';
import {studioDigestInput,studioPlanInput,studioRequest} from '../shared/studio-batch.mjs';
import {checkStudioRecord,studioHash} from '../src/studio-record.ts';
import {publicationPlan} from '../src/remote-teaching/published-record.ts';
import {publishedSample} from '../src/studio-publication.ts';
import {lessonBrowserCase} from './studio-lesson-browser-case.mjs';
import {config,me} from './studio-revision-cases.mjs';

const map=(values,fn)=>Object.fromEntries(Object.entries(values).map(([key,v])=>[key,fn(v)]));
export function layeredTexts(plan,{title,objective,modules,lessons}){
 const {course}=plan.document.coverage;
 return [
  JSON.stringify({title,objective,modules:map(modules,m=>m.heading),themes:map(lessons,l=>l.theme)}),
  ...courseOrder(course).map(n=>{
   const {theme,...chapter}=lessons[plan.sources[course.ids.indexOf(n)].id];
   return JSON.stringify(chapter);
  }),
  JSON.stringify({modules:map(modules,({heading,...check})=>check)})
 ];
}

export async function layeredBrowserCase(priorCase){
 const orig=priorCase??await lessonBrowserCase(),{source,record}=orig;
 const plan=publicationPlan(me,source,publishedSample(source),'分层讲解',config,undefined,record.plan.goal);
 const {id}=plan,prior=[],steps=[];
 for(const text of layeredTexts(plan,JSON.parse(record.steps[0].text))){
  const digest=await studioHash(studioDigestInput(studioRequest(plan,prior)));
  steps.push({...record.steps[0],digest,text});
  prior.push(text);
 }
 return {...orig,record:await checkStudioRecord({...record,id,plan,digest:await studioHash(studioPlanInput(plan)),
  steps,artifact:{id,output:record.artifact.output}},id,plan.courseId)};
}
